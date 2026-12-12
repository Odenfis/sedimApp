// Estados Resultados — Ingresos VS Egresos.
// Fuente: sp_Balance_Calculo_anterior @empresa, @mes, @anio → tabla t_balance.
// Este módulo arma el reporte (con la agrupación elegida) y genera las exportaciones.
// La agrupación vive en ./ingresos-egresos-agrupacion (compartida con el navegador).
const ExcelJS = require('exceljs');
const PDFDocument = require('pdfkit');
const PImage = require('pureimage');
const A = require('./ingresos-egresos-agrupacion');
const { validarFiltros, periodoLabel } = require('./estado-resultados-report');
const { chartHelpers, sanitizeFilename } = require('./ventas-estadistica-report');

const { registerChartFont, text, roundedRect, pngBuffer } = chartHelpers;

const BRAND = {
    navy: '#1F2D4F', blue: '#2F5FC4', turquoise: '#3DDCC8', fog: '#F4F6FA',
    ink: '#1F2D4F', muted: '#5B6785', line: '#E3E8F1', green: '#15803D', red: '#DC2626'
};
// Colores por origen (mismos que la vista web): Caja = efectivo (ámbar), Banco = azul.
const ORIGEN = {
    CAJA: { etiqueta: 'Caja', color: '#D97706', fondo: '#FEF3C7', texto: '#92400E' },
    BANCO: { etiqueta: 'Banco', color: '#2F5FC4', fondo: '#DBEAFE', texto: '#1E40AF' }
};
const MODOS = {
    original: 'Original del ERP',
    automatica: 'Automática (Caja + Banco por categoría)',
    esquema: 'Personalizada'
};

function money(value) {
    const n = Number(value) || 0;
    const abs = Math.abs(n).toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return `${n < 0 ? '-' : ''}S/ ${abs}`;
}

function pct(value) {
    if (value == null) return '—';
    return `${Number(value).toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} %`;
}

function compactMoney(value) {
    const n = Math.abs(Number(value) || 0);
    if (n >= 1e6) return `S/ ${(n / 1e6).toFixed(2)}M`;
    if (n >= 1e3) return `S/ ${(n / 1e3).toFixed(1)}k`;
    return `S/ ${n.toFixed(0)}`;
}

function participacion(parte, total) {
    return total ? A.round2(parte / total * 100) : 0;
}

/**
 * Arma el reporte completo: líneas del SP, agrupación aplicada y metadatos.
 * `agrupacion` = { modo, reglas, nombre, sinGuardar }.
 */
function buildReporte(rows, agrupacion = {}, { empresa = '', empresaId = null, mes, anio, generadoPor = '' } = {}) {
    const lineas = A.construirBase(rows);
    const modo = ['original', 'automatica', 'esquema'].includes(agrupacion.modo) ? agrupacion.modo : 'automatica';
    const reglas = modo === 'esquema' ? (agrupacion.reglas || []) : [];
    const resultado = A.aplicarAgrupacion(lineas, { modo, reglas });
    const nombre = modo === 'esquema' ? (String(agrupacion.nombre || '').trim() || 'Esquema sin nombre') : MODOS[modo];
    return {
        titulo: 'Ingresos VS Egresos',
        filtros: { empresa: String(empresa || '').trim(), empresaId, mes, anio, periodo: periodoLabel(mes, anio), moneda: 'Soles (S/)' },
        agrupacion: {
            modo, nombre: nombre + (modo === 'esquema' && agrupacion.sinGuardar ? ' (cambios sin guardar)' : ''),
            reglas: reglas.map(r => ({ ...r, aplica: A.reglaAplicaA(r, lineas) }))
        },
        lineas, resultado, kpis: resultado.kpis,
        vacio: lineas.length === 0,
        generadoPor: String(generadoPor || '').trim() || 'Usuario',
        generadoEn: new Date()
    };
}

// Respuesta JSON de la vista: líneas base + KPIs. La agrupación se aplica en el navegador.
function respuestaVista(report) {
    return {
        titulo: report.titulo, filtros: report.filtros, vacio: report.vacio, kpis: report.kpis,
        lineas: report.lineas.map(l => ({ id: l.id, seccion: l.seccion, origen: l.origen, categoria: l.categoria,
            razon: l.razon, catKey: l.catKey, razKey: l.razKey, monto: l.monto, importe: l.importe }))
    };
}

// ---------- Gráficas para exportación (pureimage) ----------
async function createBalanceChart(report) {
    registerChartFont();
    const width = 1200, height = 340;
    const image = PImage.make(width, height);
    const ctx = image.getContext('2d');
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, width, height);
    const k = report.kpis;
    text(ctx, 'Balanza: Ingresos VS Egresos', 48, 50, 24, BRAND.navy);
    const resultadoTxt = `Resultado ${money(k.resultado)} · ${k.superavit ? 'Superávit' : 'Déficit'}`
        + (k.cobertura != null ? ` · Cobertura ${k.cobertura.toFixed(1)}%` : '');
    text(ctx, resultadoTxt, 48, 82, 16, k.superavit ? BRAND.green : BRAND.red);
    const left = 190, barW = 900, barH = 56;
    const max = Math.max(k.ingresos.total, k.egresos.total, 1);
    const filas = [
        { etiqueta: 'Ingresos', datos: k.ingresos, y: 120 },
        { etiqueta: 'Egresos', datos: k.egresos, y: 210 }
    ];
    filas.forEach(f => {
        text(ctx, f.etiqueta, left - 20, f.y + barH / 2 + 8, 18, BRAND.navy, 'right');
        roundedRect(ctx, left, f.y, barW, barH, 8, '#eef2f7');
        let x = left;
        [['CAJA', f.datos.caja], ['BANCO', f.datos.banco]].forEach(([origen, monto]) => {
            const w = barW * Math.max(monto, 0) / max;
            if (w <= 0) return;
            ctx.fillStyle = ORIGEN[origen].color;
            ctx.fillRect(x, f.y, w, barH);
            if (w > 120) text(ctx, `${ORIGEN[origen].etiqueta} ${compactMoney(monto)}`, x + w / 2, f.y + barH / 2 + 7, 15, '#ffffff', 'center');
            x += w;
        });
        text(ctx, compactMoney(f.datos.total), Math.min(x + 12, width - 90), f.y + barH / 2 + 7, 16, BRAND.navy);
    });
    let lx = left;
    ['CAJA', 'BANCO'].forEach(origen => {
        roundedRect(ctx, lx, 296, 18, 18, 4, ORIGEN[origen].color);
        text(ctx, ORIGEN[origen].etiqueta, lx + 26, 311, 15, '#334155');
        lx += 120;
    });
    return pngBuffer(image);
}

async function createTopChart(report) {
    registerChartFont();
    const grupos = report.resultado.egresos.grupos;
    const top = grupos.slice(0, 10).map(g => ({ etiqueta: g.grupo + (g.origen ? ` (${ORIGEN[g.origen].etiqueta})` : ''), caja: g.caja, banco: g.banco, total: g.total }));
    const resto = grupos.slice(10);
    if (resto.length) {
        top.push({ etiqueta: `Otros (${resto.length} grupos)`, caja: A.round2(resto.reduce((s, g) => s + g.caja, 0)),
            banco: A.round2(resto.reduce((s, g) => s + g.banco, 0)), total: A.round2(resto.reduce((s, g) => s + g.total, 0)) });
    }
    const rowH = 40;
    const width = 1200, height = 130 + Math.max(top.length, 1) * rowH;
    const image = PImage.make(width, height);
    const ctx = image.getContext('2d');
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, width, height);
    text(ctx, '¿En qué se va el dinero?', 48, 50, 24, BRAND.navy);
    text(ctx, `Principales grupos de egreso · agrupación: ${report.agrupacion.nombre}`.slice(0, 110), 48, 80, 15, '#64748b');
    const left = 330, barW = 740;
    const max = Math.max(...top.map(t => t.total), 1);
    top.forEach((t, i) => {
        const y = 110 + i * rowH;
        const etiqueta = t.etiqueta.length > 30 ? `${t.etiqueta.slice(0, 29)}…` : t.etiqueta;
        text(ctx, etiqueta, left - 16, y + 22, 15, '#334155', 'right');
        let x = left;
        [['CAJA', t.caja], ['BANCO', t.banco]].forEach(([origen, monto]) => {
            const w = barW * Math.max(monto, 0) / max;
            if (w <= 0) return;
            ctx.fillStyle = ORIGEN[origen].color;
            ctx.fillRect(x, y + 4, w, rowH - 14);
            x += w;
        });
        text(ctx, compactMoney(t.total), x + 10, y + 22, 14, BRAND.navy);
    });
    return pngBuffer(image);
}

async function createCharts(report) {
    return { balanza: await createBalanceChart(report), top: await createTopChart(report) };
}

// ---------- Excel ----------
const MONEY_FMT = '"S/ "#,##0.00;[Red]-"S/ "#,##0.00';
const PCT_FMT = '0.00" %"';
const FILL = argbColor => ({ type: 'pattern', pattern: 'solid', fgColor: { argb: argbColor } });
const argb = hex => `FF${hex.replace('#', '').toUpperCase()}`;

function textoOrigenes(origenes) {
    return (origenes || []).slice().sort().reverse().map(o => ORIGEN[o].etiqueta).join(' + ');
}

function textoProcedencia(c) {
    return c.procedencias.filter(p => p.reasignado)
        .map(p => `${ORIGEN[p.origen].etiqueta} · ${p.categoria} › ${p.razon}`).join('; ');
}

function encabezadoExcel(sheet, report, ultimaColumna) {
    sheet.mergeCells(`A1:${ultimaColumna}1`);
    const titulo = sheet.getCell('A1');
    titulo.value = 'INGRESOS VS EGRESOS';
    titulo.font = { size: 18, bold: true, color: { argb: 'FFFFFFFF' } };
    titulo.fill = FILL(argb(BRAND.navy));
    titulo.alignment = { horizontal: 'center', vertical: 'middle' };
    sheet.getRow(1).height = 34;
    [[2, report.filtros.empresa, 13], [3, `Período: ${report.filtros.periodo}   |   Moneda: ${report.filtros.moneda}   |   Agrupación: ${report.agrupacion.nombre}`, 11]]
        .forEach(([row, value, size]) => {
            sheet.mergeCells(`A${row}:${ultimaColumna}${row}`);
            const cell = sheet.getCell(`A${row}`);
            cell.value = value;
            cell.font = { size, bold: row === 2, color: { argb: 'FFFFFFFF' } };
            cell.fill = FILL(argb(BRAND.blue));
            cell.alignment = { horizontal: 'center', vertical: 'middle' };
            sheet.getRow(row).height = 20;
        });
}

function filaEstilo(row, columnas, { fill, font, height } = {}) {
    columnas.forEach(c => {
        const cell = row.getCell(c);
        if (fill) cell.fill = FILL(fill);
        if (font) cell.font = font;
        cell.border = { bottom: { style: 'thin', color: { argb: argb(BRAND.line) } } };
    });
    if (height) row.height = height;
}

async function createExcelBuffer(report, charts) {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'sediApp';
    workbook.created = report.generadoEn;
    const k = report.kpis;
    const res = report.resultado;

    // --- Hoja 1: Ingresos vs Egresos (resumen VS + tabla agrupada contraíble) ---
    const sheet = workbook.addWorksheet('Ingresos vs Egresos', {
        views: [{ showGridLines: false, state: 'frozen', ySplit: 3 }],
        properties: { outlineProperties: { summaryBelow: false } }
    });
    sheet.pageSetup = { paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0,
        margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 } };
    sheet.columns = [{ width: 46 }, { width: 15 }, { width: 18 }, { width: 18 }, { width: 18 }, { width: 13 }, { width: 50 }];
    const cols = [1, 2, 3, 4, 5, 6, 7];
    encabezadoExcel(sheet, report, 'G');

    // Bloque VS
    let r = 5;
    const vsHeader = sheet.getRow(r);
    vsHeader.values = ['RESUMEN VS', '', 'CAJA', 'BANCO', 'TOTAL', '% COBERTURA'];
    filaEstilo(vsHeader, [1, 2, 3, 4, 5, 6], { fill: argb(BRAND.navy), font: { bold: true, color: { argb: 'FFFFFFFF' } }, height: 22 });
    const vs = [
        ['Ingresos', k.ingresos, 'FFE7F6EC', BRAND.green],
        ['Egresos', k.egresos, 'FFFDECEC', BRAND.red]
    ];
    vs.forEach(([label, d, fondo, color]) => {
        r++;
        const row = sheet.getRow(r);
        row.values = [label, '', d.caja, d.banco, d.total];
        filaEstilo(row, [1, 2, 3, 4, 5, 6], { fill: fondo, font: { bold: true, color: { argb: argb(color) } }, height: 20 });
        [3, 4, 5].forEach(c => { row.getCell(c).numFmt = MONEY_FMT; });
    });
    r++;
    const neto = sheet.getRow(r);
    neto.values = [k.superavit ? 'Resultado (superávit)' : 'Resultado (déficit)', '', k.netoCaja, k.netoBanco, k.resultado, k.cobertura == null ? '—' : k.cobertura];
    filaEstilo(neto, [1, 2, 3, 4, 5, 6], { fill: argb(k.superavit ? BRAND.green : BRAND.red), font: { bold: true, size: 12, color: { argb: 'FFFFFFFF' } }, height: 24 });
    [3, 4, 5].forEach(c => { neto.getCell(c).numFmt = '"S/ "#,##0.00;-"S/ "#,##0.00'; });
    neto.getCell(6).numFmt = PCT_FMT;

    // Tabla agrupada
    r += 2;
    const header = sheet.getRow(r);
    header.values = ['GRUPO / CONCEPTO', 'ORIGEN', 'CAJA (S/)', 'BANCO (S/)', 'TOTAL (S/)', '% SECCIÓN', 'PROCEDENCIA (REASIGNADO DESDE)'];
    filaEstilo(header, cols, { fill: argb(BRAND.navy), font: { bold: true, color: { argb: 'FFFFFFFF' } }, height: 24 });
    sheet.autoFilter = undefined;

    const seccion = (titulo, datos, colorTitulo) => {
        r++;
        const t = sheet.getRow(r);
        t.values = [titulo];
        filaEstilo(t, cols, { fill: argb(colorTitulo), font: { bold: true, color: { argb: 'FFFFFFFF' } }, height: 22 });
        datos.grupos.forEach(g => {
            r++;
            const gr = sheet.getRow(r);
            const origenes = [...new Set(g.conceptos.flatMap(c => c.origenes))];
            gr.values = [g.grupo, g.origen ? ORIGEN[g.origen].etiqueta : textoOrigenes(origenes), g.caja, g.banco, g.total, g.pct,
                titulo === 'EGRESOS' && (g.categorias.length > 1 || g.reasignado) ? `Categorías ERP: ${g.categorias.join(', ')}` : ''];
            filaEstilo(gr, cols, { fill: 'FFE8EDF7', font: { bold: true, color: { argb: argb(BRAND.navy) } }, height: 20 });
            [3, 4, 5].forEach(c => { gr.getCell(c).numFmt = MONEY_FMT; });
            gr.getCell(6).numFmt = PCT_FMT;
            g.conceptos.forEach(c => {
                r++;
                const cr = sheet.getRow(r);
                cr.values = [c.concepto, textoOrigenes(c.origenes), c.caja || null, c.banco || null, c.total, c.pct, textoProcedencia(c)];
                cr.outlineLevel = 1;
                filaEstilo(cr, cols);
                cr.getCell(1).alignment = { indent: 2 };
                [3, 4, 5].forEach(col => { cr.getCell(col).numFmt = MONEY_FMT; });
                cr.getCell(6).numFmt = PCT_FMT;
                cr.getCell(7).font = { italic: true, size: 9, color: { argb: argb(BRAND.muted) } };
            });
        });
        r++;
        const tot = sheet.getRow(r);
        tot.values = [`Total ${titulo.toLowerCase()}`, '', datos.caja, datos.banco, datos.total, datos.total ? 100 : 0];
        filaEstilo(tot, cols, { font: { bold: true, color: { argb: argb(colorTitulo) } }, height: 22 });
        [3, 4, 5].forEach(c => { tot.getCell(c).numFmt = MONEY_FMT; });
        tot.getCell(6).numFmt = PCT_FMT;
    };
    seccion('INGRESOS', res.ingresos, BRAND.green);
    r++;
    seccion('EGRESOS', res.egresos, BRAND.red);
    r += 2;
    const final = sheet.getRow(r);
    final.values = ['RESULTADO (INGRESOS − EGRESOS)', '', k.netoCaja, k.netoBanco, k.resultado];
    filaEstilo(final, cols, { fill: argb(k.superavit ? BRAND.green : BRAND.red), font: { bold: true, size: 12, color: { argb: 'FFFFFFFF' } }, height: 26 });
    [3, 4, 5].forEach(c => { final.getCell(c).numFmt = '"S/ "#,##0.00;-"S/ "#,##0.00'; });
    r += 2;
    sheet.mergeCells(`A${r}:G${r}`);
    const nota = sheet.getCell(`A${r}`);
    nota.value = `Fuente: sp_Balance_Calculo_anterior. Use los botones 1/2 del margen izquierdo para contraer o expandir los grupos. Generado por ${report.generadoPor} — ${report.generadoEn.toLocaleString('es-PE')}`;
    nota.font = { italic: true, size: 9, color: { argb: argb(BRAND.muted) } };
    nota.alignment = { wrapText: true };
    sheet.getRow(r).height = 28;

    // --- Hoja 2: Gráficas ---
    if (charts) {
        const graf = workbook.addWorksheet('Gráficas', { views: [{ showGridLines: false }] });
        const balanzaId = workbook.addImage({ buffer: charts.balanza, extension: 'png' });
        graf.addImage(balanzaId, { tl: { col: 0.2, row: 0.5 }, ext: { width: 760, height: 215 } });
        const topId = workbook.addImage({ buffer: charts.top, extension: 'png' });
        const topAlto = Math.round(760 * (130 + Math.max(Math.min(res.egresos.grupos.length, 11), 1) * 40) / 1200);
        graf.addImage(topId, { tl: { col: 0.2, row: 13 }, ext: { width: 760, height: topAlto } });
    }

    // --- Hoja 3: Detalle plano (lista para tabla dinámica propia) ---
    const det = workbook.addWorksheet('Detalle', { views: [{ state: 'frozen', ySplit: 1 }] });
    det.columns = [
        { header: 'Sección', key: 'seccion', width: 11 }, { header: 'Origen', key: 'origen', width: 9 },
        { header: 'Categoría ERP', key: 'categoria', width: 24 }, { header: 'Razón ERP', key: 'razon', width: 32 },
        { header: 'Grupo', key: 'grupo', width: 24 }, { header: 'Concepto', key: 'concepto', width: 32 },
        { header: 'Reasignado', key: 'reasignado', width: 11 },
        { header: 'Importe (S/)', key: 'importe', width: 15, style: { numFmt: MONEY_FMT } },
        { header: 'Monto ERP (S/)', key: 'monto', width: 15, style: { numFmt: MONEY_FMT } }
    ];
    [['Ingreso', res.ingresos], ['Egreso', res.egresos]].forEach(([nombreSeccion, datos]) => {
        datos.grupos.forEach(g => g.conceptos.forEach(c => c.procedencias.forEach(p => {
            det.addRow({ seccion: nombreSeccion, origen: ORIGEN[p.origen].etiqueta, categoria: p.categoria, razon: p.razon,
                grupo: g.grupo, concepto: c.concepto, reasignado: p.reasignado ? 'Sí' : 'No',
                importe: p.importe, monto: nombreSeccion === 'Egreso' ? -p.importe : p.importe });
        })));
    });
    const detHeader = det.getRow(1);
    detHeader.eachCell(cell => { cell.fill = FILL(argb(BRAND.navy)); cell.font = { bold: true, color: { argb: 'FFFFFFFF' } }; });
    det.autoFilter = { from: { row: 1, column: 1 }, to: { row: Math.max(det.rowCount, 1), column: 9 } };

    // --- Hoja 4: Agrupación aplicada (trazabilidad) ---
    const ag = workbook.addWorksheet('Agrupación');
    ag.columns = [{ width: 14 }, { width: 24 }, { width: 32 }, { width: 24 }, { width: 30 }, { width: 18 }];
    ag.addRow(['Agrupación', report.agrupacion.nombre]).font = { bold: true };
    ag.addRow(['Modo', MODOS[report.agrupacion.modo]]);
    ag.addRow([]);
    const agHeader = ag.addRow(['Origen', 'Categoría ERP', 'Razón ERP', 'Grupo destino', 'Concepto destino', 'Movimientos este mes']);
    agHeader.eachCell(cell => { cell.fill = FILL(argb(BRAND.navy)); cell.font = { bold: true, color: { argb: 'FFFFFFFF' } }; });
    if (!report.agrupacion.reglas.length) ag.addRow(['—', report.agrupacion.modo === 'esquema' ? 'El esquema no tiene reglas' : 'Sin reglas personalizadas']);
    report.agrupacion.reglas.forEach(regla => {
        ag.addRow([A.describirRegla(regla).origen, regla.categoria, regla.razon || '(categoría completa)', regla.grupo, regla.concepto || '', regla.aplica ? 'Sí' : 'Sin movimientos']);
    });
    return workbook.xlsx.writeBuffer();
}

// ---------- PDF ----------
function dibujarBalanza(doc, x, y, color) {
    // Balanza en vector: poste, brazo y dos platillos.
    doc.save();
    doc.lineWidth(2.2).strokeColor(color).fillColor(color);
    doc.moveTo(x + 22, y + 2).lineTo(x + 22, y + 38).stroke();
    doc.moveTo(x + 10, y + 40).lineTo(x + 34, y + 40).stroke();
    doc.moveTo(x + 2, y + 10).lineTo(x + 42, y + 6).stroke();
    doc.circle(x + 22, y + 8, 2.6).fill();
    [[x + 2, y + 10], [x + 42, y + 6]].forEach(([px, py]) => {
        doc.moveTo(px, py).lineTo(px - 7, py + 15).stroke();
        doc.moveTo(px, py).lineTo(px + 7, py + 15).stroke();
        doc.path(`M ${px - 9} ${py + 15} A 9 5 0 0 0 ${px + 9} ${py + 15} Z`).fill();
    });
    doc.restore();
}

function pill(doc, x, y, origen) {
    const o = ORIGEN[origen];
    const w = origen === 'CAJA' ? 24 : 28;
    doc.roundedRect(x, y, w, 10, 5).fill(o.fondo);
    doc.fillColor(o.texto).font('Helvetica-Bold').fontSize(6).text(o.etiqueta, x, y + 2.3, { width: w, align: 'center', lineBreak: false });
    return w;
}

function createPdfBuffer(report, charts) {
    return new Promise((resolve, reject) => {
        const doc = new PDFDocument({ size: 'A4', layout: 'portrait', margin: 34, bufferPages: true,
            info: { Title: 'Ingresos VS Egresos', Author: 'sediApp' } });
        const chunks = [];
        doc.on('data', chunk => chunks.push(chunk));
        doc.on('end', () => resolve(Buffer.concat(chunks)));
        doc.on('error', reject);
        const M = 34;
        const W = doc.page.width - M * 2;
        const limiteY = doc.page.height - 52;
        const k = report.kpis;
        const res = report.resultado;

        // Encabezado
        doc.rect(0, 0, doc.page.width, 92).fill(BRAND.navy);
        doc.rect(0, 92, doc.page.width, 4).fill(BRAND.turquoise);
        dibujarBalanza(doc, M + 4, 24, '#ffffff');
        doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(19).text('INGRESOS VS EGRESOS', M + 72, 20, { width: W - 72 });
        doc.font('Helvetica-Bold').fontSize(11).text(report.filtros.empresa, M + 72, 46, { width: W - 72 });
        doc.font('Helvetica').fontSize(9).fillColor('#DCE6FA')
            .text(`Período: ${report.filtros.periodo}   |   Moneda: ${report.filtros.moneda}`, M + 72, 62, { width: W - 72 })
            .text(`Agrupación: ${report.agrupacion.nombre}`, M + 72, 75, { width: W - 72, lineBreak: false, ellipsis: true });

        // Marcador VS
        const y0 = 112, alto = 96, centroW = 132, ladoW = (W - centroW - 16) / 2;
        const tarjeta = (x, titulo, datos, color) => {
            doc.roundedRect(x, y0, ladoW, alto, 8).fillAndStroke(BRAND.fog, BRAND.line);
            doc.rect(x, y0 + 10, 3.5, alto - 20).fill(color);
            doc.fillColor(BRAND.muted).font('Helvetica-Bold').fontSize(8).text(titulo, x + 14, y0 + 10);
            doc.fillColor(color).font('Helvetica-Bold').fontSize(16).text(money(datos.total), x + 14, y0 + 22, { width: ladoW - 24, lineBreak: false });
            let ly = y0 + 48;
            ['CAJA', 'BANCO'].forEach(origen => {
                const monto = origen === 'CAJA' ? datos.caja : datos.banco;
                pill(doc, x + 14, ly, origen);
                doc.fillColor(BRAND.ink).font('Helvetica').fontSize(8.5)
                    .text(`${money(monto)}  (${participacion(monto, datos.total).toFixed(1)}%)`, x + 48, ly + 1, { width: ladoW - 60, lineBreak: false });
                ly += 15;
            });
            const bx = x + 14, bw = ladoW - 28, by = y0 + alto - 14;
            doc.roundedRect(bx, by, bw, 5, 2.5).fill('#E2E8F0');
            const wCaja = datos.total > 0 ? bw * Math.max(datos.caja, 0) / datos.total : 0;
            if (wCaja > 0) doc.rect(bx, by, Math.min(wCaja, bw), 5).fill(ORIGEN.CAJA.color);
            if (bw - wCaja > 0 && datos.banco > 0) doc.rect(bx + wCaja, by, bw - wCaja, 5).fill(ORIGEN.BANCO.color);
        };
        tarjeta(M, 'INGRESOS', k.ingresos, BRAND.green);
        tarjeta(M + ladoW + 16 + centroW, 'EGRESOS', k.egresos, BRAND.red);
        const cx = M + ladoW + 8;
        const colorRes = k.superavit ? BRAND.green : BRAND.red;
        doc.circle(cx + centroW / 2, y0 + 20, 15).fill(BRAND.navy);
        doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(11).text('VS', cx, y0 + 15, { width: centroW, align: 'center' });
        doc.roundedRect(cx, y0 + 42, centroW, alto - 42, 8).fill(colorRes);
        doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(7.5).text(k.superavit ? 'SUPERÁVIT' : 'DÉFICIT', cx, y0 + 49, { width: centroW, align: 'center' });
        doc.fontSize(12).text(money(k.resultado), cx, y0 + 61, { width: centroW, align: 'center', lineBreak: false });
        doc.font('Helvetica').fontSize(7.5).text(`Cobertura ${pct(k.cobertura)}`, cx, y0 + 79, { width: centroW, align: 'center' });

        let y = y0 + alto + 14;
        if (charts) {
            doc.image(charts.balanza, M, y, { fit: [W, 150], align: 'center' });
            y += 156;
            const topAlto = Math.min(limiteY - y, W * (130 + Math.max(Math.min(res.egresos.grupos.length, 11), 1) * 40) / 1200);
            doc.image(charts.top, M, y, { fit: [W, topAlto], align: 'center' });
        }

        // Tabla (desde la página 2)
        const col = { nombre: M + 8, origen: M + W * 0.46, caja: M + W * 0.58, banco: M + W * 0.72, total: M + W * 0.86 };
        const anchoMonto = W * 0.14 - 8;
        const encabezadoTabla = () => {
            doc.roundedRect(M, y, W, 22, 5).fill(BRAND.navy);
            doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(8.5);
            doc.text('GRUPO / CONCEPTO', col.nombre + 4, y + 7);
            doc.text('ORIGEN', col.origen, y + 7);
            doc.text('CAJA (S/)', col.caja, y + 7, { width: anchoMonto, align: 'right' });
            doc.text('BANCO (S/)', col.banco, y + 7, { width: anchoMonto, align: 'right' });
            doc.text('TOTAL (S/)', col.total, y + 7, { width: anchoMonto, align: 'right' });
            y += 26;
        };
        const nuevaPagina = () => { doc.addPage(); y = M; encabezadoTabla(); };
        const asegurar = altoFila => { if (y + altoFila > limiteY) nuevaPagina(); };
        const montos = (fila, color, negrita) => {
            doc.fillColor(color).font(negrita ? 'Helvetica-Bold' : 'Helvetica');
            [['caja', fila.caja], ['banco', fila.banco], ['total', fila.total]].forEach(([c, v]) => {
                doc.text(v ? money(v) : '—', col[c], y + 5, { width: anchoMonto, align: 'right', lineBreak: false });
            });
        };
        doc.addPage();
        y = M;
        encabezadoTabla();
        const seccion = (titulo, datos, color) => {
            asegurar(44);
            doc.roundedRect(M, y, W, 20, 4).fill(color);
            doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(9.5).text(titulo, col.nombre + 4, y + 6);
            y += 23;
            datos.grupos.forEach(g => {
                asegurar(38);
                doc.rect(M, y, W, 18).fill('#E8EDF7');
                const combinado = titulo === 'EGRESOS' && (g.reasignado || g.categorias.length > 1);
                const nombre = g.grupo + (combinado ? '  *' : '');
                doc.fillColor(BRAND.navy).font('Helvetica-Bold').fontSize(8.8)
                    .text(nombre, col.nombre + 4, y + 5, { width: col.origen - col.nombre - 10, lineBreak: false, ellipsis: true });
                if (g.origen) pill(doc, col.origen, y + 4, g.origen);
                doc.fontSize(8.8);
                montos(g, BRAND.navy, true);
                y += 20;
                g.conceptos.forEach(c => {
                    asegurar(16);
                    doc.fillColor(BRAND.ink).font('Helvetica').fontSize(8.3)
                        .text((c.reasignado ? '» ' : '') + c.concepto, col.nombre + 16, y + 5, { width: col.origen - col.nombre - 22, lineBreak: false, ellipsis: true });
                    let px = col.origen;
                    c.origenes.slice().sort().reverse().forEach(o => { px += pill(doc, px, y + 4, o) + 3; });
                    doc.fontSize(8.3);
                    montos(c, BRAND.ink, false);
                    doc.moveTo(M, y + 16).lineTo(M + W, y + 16).lineWidth(0.4).strokeColor(BRAND.line).stroke();
                    y += 16;
                });
            });
            asegurar(22);
            doc.fontSize(9);
            doc.fillColor(color).font('Helvetica-Bold').text(`Total ${titulo.toLowerCase()}`, col.nombre + 4, y + 6);
            montos({ caja: datos.caja, banco: datos.banco, total: datos.total }, color, true);
            y += 26;
        };
        seccion('INGRESOS', res.ingresos, BRAND.green);
        seccion('EGRESOS', res.egresos, BRAND.red);
        asegurar(28);
        doc.roundedRect(M, y, W, 24, 5).fill(k.superavit ? BRAND.green : BRAND.red);
        doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(10).text(`RESULTADO (${k.superavit ? 'SUPERÁVIT' : 'DÉFICIT'})`, col.nombre + 4, y + 8);
        doc.fontSize(10);
        [['caja', k.netoCaja], ['banco', k.netoBanco], ['total', k.resultado]].forEach(([c, v]) => {
            doc.text(money(v), col[c], y + 8, { width: anchoMonto, align: 'right', lineBreak: false });
        });
        y += 32;
        asegurar(24);
        doc.fillColor(BRAND.muted).font('Helvetica').fontSize(7.5)
            .text('» Concepto reasignado por la agrupación.  * Grupo que reúne varias categorías del ERP o conceptos reasignados. '
                + 'El detalle de procedencia y las reglas aplicadas están en la exportación a Excel.', M, y, { width: W });

        const range = doc.bufferedPageRange();
        for (let i = 0; i < range.count; i++) {
            doc.switchToPage(i);
            doc.page.margins.bottom = 0;
            doc.fillColor('#64748b').font('Helvetica').fontSize(7.5).text(
                `sediApp | ${report.agrupacion.nombre} | Generado por ${report.generadoPor} - ${report.generadoEn.toLocaleString('es-PE')} | Página ${i + 1} de ${range.count}`,
                M, doc.page.height - 28, { width: W, height: 10, align: 'center', lineBreak: false, ellipsis: true });
        }
        doc.end();
    });
}

function reportFilename(report, extension) {
    const mes = String(report.filtros.mes).padStart(2, '0');
    return `Ingresos_vs_Egresos_${sanitizeFilename(report.filtros.empresa)}_${report.filtros.anio}-${mes}.${extension}`;
}

module.exports = {
    ORIGEN, MODOS,
    validarFiltros, buildReporte, respuestaVista, createCharts, createExcelBuffer, createPdfBuffer, reportFilename
};
