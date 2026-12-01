// Estado de Resultados — Restaurante (v1: Resumen de resultados).
// Fuente: sp_Estado_Resultados @empresa, @mes, @anio → tabla R_Estado_Resultado.
// Este módulo valida filtros, ordena/estructura las filas y genera las exportaciones.
const ExcelJS = require('exceljs');
const PDFDocument = require('pdfkit');
const PImage = require('pureimage');
const { chartHelpers, sanitizeFilename } = require('./ventas-estadistica-report');

const { registerChartFont, text, roundedRect, pngBuffer, money } = chartHelpers;

const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto',
    'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const ANIO_MINIMO = 2015;
const LIMA_OFFSET_MS = -5 * 60 * 60 * 1000;

const BRAND = {
    navy: '#1F2D4F', blue: '#2F5FC4', turquoise: '#3DDCC8', fog: '#F4F6FA',
    ink: '#1F2D4F', muted: '#5B6785', line: '#E3E8F1', green: '#15803D', red: '#DC2626'
};

// Orden y presentación de cada concepto. `codigo` identifica las cuentas del SP;
// los subtotales (codigo NULL) se reconocen por su descripción.
const CONCEPTOS = [
    { clave: 'ventas', codigo: '100000', etiqueta: 'Ventas netas', tipo: 'ingreso', signo: '+', icono: 'fa-cash-register', color: '#2F5FC4' },
    { clave: 'costo_ventas', codigo: '200000', etiqueta: 'Costo de ventas', tipo: 'costo', signo: '−', icono: 'fa-basket-shopping', color: '#F59E0B' },
    { clave: 'utilidad_bruta', descripcion: 'utilidad bruta', etiqueta: 'Utilidad bruta', tipo: 'subtotal', signo: '=', icono: 'fa-coins', color: '#1F2D4F' },
    { clave: 'gastos_operativos', codigo: '300000', etiqueta: 'Gastos operativos', tipo: 'costo', signo: '−', icono: 'fa-store', color: '#F97316' },
    { clave: 'utilidad_operativa', descripcion: 'utilidad operativa', etiqueta: 'Utilidad operativa', tipo: 'subtotal', signo: '=', icono: 'fa-gears', color: '#1F2D4F' },
    { clave: 'gastos_financieros', codigo: '400000', etiqueta: 'Gastos financieros', tipo: 'costo', signo: '−', icono: 'fa-building-columns', color: '#8B5CF6' },
    { clave: 'tributos', codigo: '500000', etiqueta: 'Tributos', tipo: 'costo', signo: '−', icono: 'fa-landmark', color: '#EF4444' },
    { clave: 'utilidad_neta', descripcion: 'utilidad neta', etiqueta: 'Utilidad neta', tipo: 'resultado', signo: '=', icono: 'fa-sack-dollar', color: '#15803D' }
];

function errorValidacion(message, status = 400) {
    const error = new Error(message);
    error.status = status;
    return error;
}

function round2(value) {
    return Math.round((Number(value) || 0) * 100) / 100;
}

function entero(value) {
    const n = Number(value);
    return Number.isInteger(n) ? n : NaN;
}

function ahoraLima(now = new Date()) {
    const d = new Date(now.getTime() + LIMA_OFFSET_MS);
    return { anio: d.getUTCFullYear(), mes: d.getUTCMonth() + 1 };
}

function validarFiltros(body = {}, now = new Date()) {
    const empresa = entero(body.empresa);
    const mes = entero(body.mes);
    const anio = entero(body.anio);
    if (!(empresa > 0 && empresa < 1000)) throw errorValidacion('Seleccione una empresa válida');
    if (!(mes >= 1 && mes <= 12)) throw errorValidacion('Seleccione un mes válido');
    const actual = ahoraLima(now);
    if (!(anio >= ANIO_MINIMO && anio <= actual.anio)) throw errorValidacion('Seleccione un año válido');
    if (anio === actual.anio && mes > actual.mes) throw errorValidacion('No se puede consultar un mes futuro');
    return { empresa, mes, anio };
}

function periodoLabel(mes, anio) {
    return `${MESES[mes - 1] || ''} ${anio}`.trim();
}

function normalizarTexto(value) {
    return String(value ?? '').trim().toLocaleLowerCase('es-PE').replace(/\s+/g, ' ');
}

function buscarConcepto(row) {
    const codigo = String(row.codigo ?? '').trim();
    if (codigo) return CONCEPTOS.find(c => c.codigo === codigo) || null;
    const desc = normalizarTexto(row.Descripcion ?? row.descripcion);
    return CONCEPTOS.find(c => c.descripcion && c.descripcion === desc) || null;
}

/**
 * Estructura las filas de R_Estado_Resultado en el orden del estado financiero.
 * Las filas no reconocidas se agregan al final como "otro" para no perder información.
 */
function buildResumen(rows = [], { empresa = '', empresaId = null, mes, anio, generadoPor = '' } = {}) {
    const encontrados = new Map();
    const otros = [];
    rows.forEach(row => {
        const concepto = buscarConcepto(row);
        const fila = {
            codigo: String(row.codigo ?? '').trim() || null,
            descripcionOriginal: String(row.Descripcion ?? row.descripcion ?? '').trim(),
            monto: round2(row.Monto ?? row.monto),
            porcentaje: round2(row.Porcentaje ?? row.porcentaje)
        };
        if (concepto && !encontrados.has(concepto.clave)) encontrados.set(concepto.clave, { concepto, fila });
        else otros.push(fila);
    });

    const filas = [];
    CONCEPTOS.forEach(concepto => {
        const item = encontrados.get(concepto.clave);
        if (!item) return;
        filas.push({
            clave: concepto.clave, codigo: item.fila.codigo,
            etiqueta: concepto.etiqueta, tipo: concepto.tipo, signo: concepto.signo,
            icono: concepto.icono, color: concepto.color,
            monto: item.fila.monto, porcentaje: item.fila.porcentaje
        });
    });
    otros.forEach((fila, i) => filas.push({
        clave: `otro_${i + 1}`, codigo: fila.codigo,
        etiqueta: fila.descripcionOriginal || 'Otro concepto', tipo: 'otro', signo: '',
        icono: 'fa-circle-info', color: '#64748B', monto: fila.monto, porcentaje: fila.porcentaje
    }));

    const valor = clave => filas.find(f => f.clave === clave) || { monto: 0, porcentaje: 0 };
    const kpi = clave => ({ monto: valor(clave).monto, porcentaje: valor(clave).porcentaje });
    const kpis = {
        ventas: kpi('ventas'),
        utilidadBruta: kpi('utilidad_bruta'),
        utilidadOperativa: kpi('utilidad_operativa'),
        utilidadNeta: kpi('utilidad_neta')
    };

    // Cascada: los costos descuentan del acumulado; ingresos/subtotales parten de 0.
    let acumulado = 0;
    const cascada = filas.filter(f => f.tipo !== 'otro').map(f => {
        if (f.tipo === 'costo') {
            const desde = acumulado;
            acumulado = round2(acumulado - f.monto);
            return { clave: f.clave, etiqueta: f.etiqueta, tipo: f.tipo, desde, hasta: acumulado, monto: f.monto, color: f.color };
        }
        acumulado = f.monto;
        return { clave: f.clave, etiqueta: f.etiqueta, tipo: f.tipo, desde: 0, hasta: f.monto, monto: f.monto, color: f.color };
    });

    // ¿A dónde va cada sol vendido? (costos + utilidad neta, sobre ventas)
    const distribucion = filas
        .filter(f => f.tipo === 'costo' || (f.tipo === 'resultado' && f.monto > 0))
        .map(f => ({ clave: f.clave, etiqueta: f.etiqueta, porcentaje: f.porcentaje, monto: f.monto, color: f.color }));

    return {
        titulo: 'Estado de Resultados – Restaurante',
        filtros: { empresa: String(empresa || '').trim(), empresaId, mes, anio, periodo: periodoLabel(mes, anio), moneda: 'Soles (S/)' },
        filas, kpis, cascada, distribucion,
        perdida: kpis.utilidadNeta.monto < 0,
        generadoPor: String(generadoPor || '').trim() || 'Usuario',
        generadoEn: new Date()
    };
}

function pct(value) {
    return `${Number(value || 0).toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} %`;
}

function compactMoney(value) {
    const n = Number(value) || 0;
    if (Math.abs(n) >= 1e6) return `S/ ${(n / 1e6).toFixed(2)}M`;
    if (Math.abs(n) >= 1e3) return `S/ ${(n / 1e3).toFixed(1)}k`;
    return `S/ ${n.toFixed(0)}`;
}

// ---------- Gráficas para exportación (pureimage) ----------
async function createWaterfallChart(report) {
    registerChartFont();
    const width = 1200, height = 560;
    const image = PImage.make(width, height);
    const ctx = image.getContext('2d');
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, width, height);
    text(ctx, 'De las ventas a la utilidad neta', 48, 50, 24, BRAND.navy);
    text(ctx, 'Las barras de color descuentan; las oscuras son subtotales y la verde es la utilidad neta', 48, 82, 15, '#64748b');
    const pasos = report.cascada;
    const left = 120, top = 115, chartW = 1040, chartH = 330;
    const valores = pasos.flatMap(p => [p.desde, p.hasta]);
    const max = Math.max(...valores, 1);
    const min = Math.min(...valores, 0);
    const rango = max - min || 1;
    const yDe = v => top + chartH * (max - v) / rango;
    for (let i = 0; i <= 4; i++) {
        const v = max - rango * i / 4;
        const y = yDe(v);
        ctx.strokeStyle = '#e2e8f0'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(left + chartW, y); ctx.stroke();
        text(ctx, compactMoney(v), left - 12, y + 5, 14, '#64748b', 'right');
    }
    if (!pasos.length) return pngBuffer(image);
    const slot = chartW / pasos.length;
    const barW = Math.min(84, slot * 0.62);
    pasos.forEach((p, i) => {
        const cx = left + slot * i + slot / 2;
        const y1 = yDe(Math.max(p.desde, p.hasta)), y2 = yDe(Math.min(p.desde, p.hasta));
        let color = p.color;
        if (p.tipo === 'subtotal') color = p.hasta < 0 ? BRAND.red : BRAND.navy;
        if (p.tipo === 'resultado') color = p.hasta < 0 ? BRAND.red : BRAND.green;
        roundedRect(ctx, cx - barW / 2, y1, barW, Math.max(y2 - y1, 2), 5, color);
        if (i < pasos.length - 1) {
            ctx.strokeStyle = '#94a3b8'; ctx.lineWidth = 1;
            const yc = yDe(p.hasta);
            ctx.beginPath(); ctx.moveTo(cx + barW / 2, yc); ctx.lineTo(cx + slot - barW / 2, yc); ctx.stroke();
        }
        const etiquetaValor = p.tipo === 'costo' ? `-${compactMoney(p.monto)}` : compactMoney(p.monto);
        text(ctx, etiquetaValor, cx, y1 - 10, 15, BRAND.navy, 'center');
        const palabras = p.etiqueta.split(' ');
        const lineas = palabras.length > 1 ? [palabras[0], palabras.slice(1).join(' ')] : [p.etiqueta];
        lineas.forEach((linea, j) => text(ctx, linea, cx, top + chartH + 34 + j * 22, 15, '#334155', 'center'));
    });
    return pngBuffer(image);
}

async function createDistributionChart(report) {
    registerChartFont();
    const width = 1200, height = 300;
    const image = PImage.make(width, height);
    const ctx = image.getContext('2d');
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, width, height);
    text(ctx, '¿A dónde va cada S/ 1 vendido?', 48, 50, 24, BRAND.navy);
    const neta = report.kpis.utilidadNeta;
    const sub = neta.monto >= 0
        ? `Por cada sol vendido quedan S/ ${(neta.porcentaje / 100).toFixed(2)} de utilidad neta`
        : `Por cada sol vendido se pierden S/ ${(Math.abs(neta.porcentaje) / 100).toFixed(2)}`;
    text(ctx, sub, 48, 82, 15, '#64748b');
    const left = 48, top = 110, barW = 1104, barH = 54;
    roundedRect(ctx, left, top, barW, barH, 8, '#eef2f7');
    const total = Math.max(report.distribucion.reduce((s, d) => s + Math.max(d.porcentaje, 0), 0), 100);
    let x = left;
    report.distribucion.forEach(d => {
        const w = barW * Math.max(d.porcentaje, 0) / total;
        if (w <= 0) return;
        ctx.fillStyle = d.clave === 'utilidad_neta' ? BRAND.green : d.color;
        ctx.fillRect(x, top, w, barH);
        if (w > 70) text(ctx, `${d.porcentaje.toFixed(1)}%`, x + w / 2, top + barH / 2 + 8, 17, '#ffffff', 'center');
        x += w;
    });
    let lx = left, ly = top + barH + 50;
    report.distribucion.forEach(d => {
        const etiqueta = `${d.etiqueta} ${d.porcentaje.toFixed(2)}%`;
        const w = 34 + etiqueta.length * 12;
        if (lx + w > left + barW) { lx = left; ly += 36; }
        roundedRect(ctx, lx, ly - 16, 20, 20, 4, d.clave === 'utilidad_neta' ? BRAND.green : d.color);
        text(ctx, etiqueta, lx + 28, ly, 15, '#334155');
        lx += w + 20;
    });
    return pngBuffer(image);
}

async function createCharts(report) {
    return { cascada: await createWaterfallChart(report), distribucion: await createDistributionChart(report) };
}

// ---------- Excel ----------
const MONEY_FMT = '"S/ "#,##0.00;[Red]-"S/ "#,##0.00';
const PCT_FMT = '0.00" %";[Red]-0.00" %"';
const FILL = argb => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
const argb = hex => `FF${hex.replace('#', '').toUpperCase()}`;

async function createExcelBuffer(report, charts) {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'sediApp';
    workbook.created = report.generadoEn;
    const sheet = workbook.addWorksheet('Estado de Resultados', { views: [{ showGridLines: false }] });
    sheet.pageSetup = { paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0,
        margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 } };
    // Columna A: código contable (oculta, referencia para futuras versiones).
    sheet.columns = [{ key: 'codigo', width: 10, hidden: true }, { width: 6 }, { width: 40 }, { width: 22 }, { width: 18 }];

    sheet.mergeCells('B1:E1');
    const titulo = sheet.getCell('B1');
    titulo.value = 'ESTADO DE RESULTADOS – RESTAURANTE';
    titulo.font = { size: 18, bold: true, color: { argb: 'FFFFFFFF' } };
    titulo.fill = FILL(argb(BRAND.navy));
    titulo.alignment = { horizontal: 'center', vertical: 'middle' };
    sheet.getRow(1).height = 36;
    const subtitulo = (row, value, size = 11) => {
        sheet.mergeCells(`B${row}:E${row}`);
        const cell = sheet.getCell(`B${row}`);
        cell.value = value;
        cell.font = { size, bold: row === 2, color: { argb: 'FFFFFFFF' } };
        cell.fill = FILL(argb(BRAND.blue));
        cell.alignment = { horizontal: 'center', vertical: 'middle' };
        sheet.getRow(row).height = 20;
    };
    subtitulo(2, report.filtros.empresa, 13);
    subtitulo(3, `Período: ${report.filtros.periodo}   |   Moneda: ${report.filtros.moneda}`);

    const header = sheet.getRow(5);
    header.values = ['CÓDIGO', '', 'RESUMEN DE RESULTADOS', 'IMPORTE (S/)', '% SOBRE VENTAS'];
    header.height = 24;
    ['B', 'C', 'D', 'E'].forEach(col => {
        const cell = sheet.getCell(`${col}5`);
        cell.fill = FILL(argb(BRAND.navy));
        cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
        cell.alignment = { vertical: 'middle', horizontal: col === 'C' || col === 'B' ? 'left' : 'right' };
    });

    report.filas.forEach((fila, i) => {
        const r = 6 + i;
        const row = sheet.getRow(r);
        row.values = [fila.codigo || '', fila.signo, fila.etiqueta, fila.monto, fila.porcentaje];
        row.height = 22;
        row.getCell(4).numFmt = MONEY_FMT;
        row.getCell(5).numFmt = PCT_FMT;
        row.getCell(2).alignment = { horizontal: 'center', vertical: 'middle' };
        [3, 4, 5].forEach(c => { row.getCell(c).alignment = { vertical: 'middle', horizontal: c === 3 ? 'left' : 'right', indent: c === 3 ? 1 : 0 }; });
        const bordes = { bottom: { style: 'thin', color: { argb: argb(BRAND.line) } } };
        [2, 3, 4, 5].forEach(c => { row.getCell(c).border = bordes; });
        if (fila.tipo === 'resultado') {
            const color = fila.monto < 0 ? BRAND.red : BRAND.green;
            [2, 3, 4, 5].forEach(c => {
                row.getCell(c).fill = FILL(argb(color));
                row.getCell(c).font = { bold: true, size: 13, color: { argb: 'FFFFFFFF' } };
            });
            row.getCell(4).numFmt = '"S/ "#,##0.00;-"S/ "#,##0.00';
            row.getCell(5).numFmt = '0.00" %";-0.00" %"';
            row.height = 26;
        } else if (fila.tipo === 'subtotal') {
            [2, 3, 4, 5].forEach(c => {
                row.getCell(c).fill = FILL('FFE8EDF7');
                row.getCell(c).font = { bold: true, color: { argb: argb(BRAND.navy) } };
            });
        } else {
            row.getCell(2).font = { bold: true, color: { argb: argb(fila.tipo === 'costo' ? BRAND.red : BRAND.blue) } };
        }
    });

    let r = 6 + report.filas.length + 1;
    sheet.mergeCells(`B${r}:E${r}`);
    const nota = sheet.getCell(`B${r}`);
    nota.value = `Fuente: sp_Estado_Resultados. Generado por ${report.generadoPor} — ${report.generadoEn.toLocaleString('es-PE')}`;
    nota.font = { italic: true, size: 9, color: { argb: argb(BRAND.muted) } };
    r += 2;
    if (charts) {
        const cascadaId = workbook.addImage({ buffer: charts.cascada, extension: 'png' });
        sheet.addImage(cascadaId, { tl: { col: 1, row: r - 1 }, ext: { width: 640, height: 299 } });
        r += 16;
        const distId = workbook.addImage({ buffer: charts.distribucion, extension: 'png' });
        sheet.addImage(distId, { tl: { col: 1, row: r - 1 }, ext: { width: 640, height: 160 } });
    }
    return workbook.xlsx.writeBuffer();
}

// ---------- PDF ----------
function dibujarCloche(doc, x, y, color) {
    // Campana de servicio (cloche) en vector, como en la referencia.
    doc.save();
    doc.lineWidth(2.2).strokeColor(color);
    doc.path(`M ${x} ${y + 26} A 22 22 0 0 1 ${x + 44} ${y + 26} Z`).stroke();
    doc.circle(x + 22, y + 1.5, 2.6).fill(color);
    doc.moveTo(x - 6, y + 31).lineTo(x + 50, y + 31).lineWidth(2.6).stroke();
    // Cubiertos dentro de la campana
    doc.lineWidth(1.6);
    [x + 14, x + 22, x + 30].forEach(cx => { doc.moveTo(cx, y + 11).lineTo(cx, y + 25).stroke(); });
    doc.restore();
}

function createPdfBuffer(report, charts) {
    return new Promise((resolve, reject) => {
        const doc = new PDFDocument({ size: 'A4', layout: 'portrait', margin: 34, bufferPages: true,
            info: { Title: 'Estado de Resultados – Restaurante', Author: 'sediApp' } });
        const chunks = [];
        doc.on('data', chunk => chunks.push(chunk));
        doc.on('end', () => resolve(Buffer.concat(chunks)));
        doc.on('error', reject);
        const M = 34;
        const pageWidth = doc.page.width - M * 2;

        // Encabezado
        doc.rect(0, 0, doc.page.width, 92).fill(BRAND.navy);
        doc.rect(0, 92, doc.page.width, 4).fill(BRAND.turquoise);
        dibujarCloche(doc, M + 6, 24, '#ffffff');
        doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(19)
            .text('ESTADO DE RESULTADOS – RESTAURANTE', M + 72, 22, { width: pageWidth - 72 });
        doc.font('Helvetica-Bold').fontSize(11).text(report.filtros.empresa, M + 72, 48, { width: pageWidth - 72 });
        doc.font('Helvetica').fontSize(9.5).fillColor('#DCE6FA')
            .text(`Período: ${report.filtros.periodo}   |   Moneda: ${report.filtros.moneda}`, M + 72, 66, { width: pageWidth - 72 });

        // KPIs
        const k = report.kpis;
        const cards = [
            ['VENTAS NETAS', k.ventas, BRAND.blue],
            ['UTILIDAD BRUTA', k.utilidadBruta, BRAND.navy],
            ['UTILIDAD OPERATIVA', k.utilidadOperativa, BRAND.navy],
            [report.perdida ? 'PÉRDIDA NETA' : 'UTILIDAD NETA', k.utilidadNeta, report.perdida ? BRAND.red : BRAND.green]
        ];
        const gap = 8, cardW = (pageWidth - gap * 3) / 4, cardY = 110;
        cards.forEach(([label, data, color], i) => {
            const x = M + i * (cardW + gap);
            doc.roundedRect(x, cardY, cardW, 60, 7).fillAndStroke(BRAND.fog, BRAND.line);
            doc.rect(x, cardY + 8, 3, 44).fill(color);
            doc.fillColor(BRAND.muted).font('Helvetica-Bold').fontSize(7.5).text(label, x + 11, cardY + 9, { width: cardW - 18 });
            doc.fillColor(color).font('Helvetica-Bold').fontSize(11.5).text(money(data.monto), x + 11, cardY + 24, { width: cardW - 16, lineBreak: false, ellipsis: true });
            doc.fillColor(BRAND.muted).font('Helvetica').fontSize(8).text(i === 0 ? 'Base 100 %' : `Margen ${pct(data.porcentaje)}`, x + 11, cardY + 43, { width: cardW - 16 });
        });

        // Tabla Resumen de resultados
        let y = 186;
        doc.roundedRect(M, y, pageWidth, 24, 5).fill(BRAND.blue);
        doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(10.5).text('RESUMEN DE RESULTADOS', M + 12, y + 7);
        doc.fontSize(8.5).text('IMPORTE (S/)', M + pageWidth * 0.52, y + 8, { width: pageWidth * 0.26, align: 'right' });
        doc.text('% SOBRE VENTAS', M + pageWidth * 0.78, y + 8, { width: pageWidth * 0.22 - 12, align: 'right' });
        y += 28;
        report.filas.forEach(fila => {
            const alto = fila.tipo === 'resultado' ? 28 : 22;
            const fondo = fila.tipo === 'resultado' ? (fila.monto < 0 ? BRAND.red : BRAND.green)
                : fila.tipo === 'subtotal' ? '#E8EDF7' : null;
            if (fondo) doc.roundedRect(M, y, pageWidth, alto, fila.tipo === 'resultado' ? 5 : 0).fill(fondo);
            else doc.moveTo(M, y + alto).lineTo(M + pageWidth, y + alto).lineWidth(0.6).strokeColor(BRAND.line).stroke();
            const claro = fila.tipo === 'resultado';
            const negrita = fila.tipo !== 'ingreso' && fila.tipo !== 'costo' && fila.tipo !== 'otro';
            const ty = y + (alto - 10) / 2;
            const signoColor = claro ? '#ffffff' : fila.tipo === 'costo' ? BRAND.red : fila.tipo === 'ingreso' ? BRAND.blue : BRAND.navy;
            doc.fillColor(signoColor).font('Helvetica-Bold').fontSize(10).text(fila.signo === '−' ? '-' : fila.signo, M + 10, ty, { width: 14, align: 'center' });
            doc.fillColor(claro ? '#ffffff' : BRAND.ink).font(negrita ? 'Helvetica-Bold' : 'Helvetica').fontSize(claro ? 11.5 : 10)
                .text(claro ? fila.etiqueta.toUpperCase() : fila.etiqueta, M + 30, ty, { width: pageWidth * 0.5 });
            doc.text(money(fila.monto), M + pageWidth * 0.52, ty, { width: pageWidth * 0.26, align: 'right' });
            doc.text(pct(fila.porcentaje), M + pageWidth * 0.78, ty, { width: pageWidth * 0.22 - 12, align: 'right' });
            y += alto + (fila.tipo === 'resultado' ? 0 : 2);
        });

        // Gráficas
        y += 16;
        if (charts) {
            doc.image(charts.cascada, M, y, { fit: [pageWidth, 245], align: 'center' });
            y += 250;
            doc.image(charts.distribucion, M, y, { fit: [pageWidth, 128], align: 'center' });
        }

        const range = doc.bufferedPageRange();
        for (let i = 0; i < range.count; i++) {
            doc.switchToPage(i);
            doc.page.margins.bottom = 0; // permite el pie bajo el margen sin crear página nueva
            doc.fillColor('#64748b').font('Helvetica').fontSize(8).text(
                `sediApp | Generado por ${report.generadoPor} - ${report.generadoEn.toLocaleString('es-PE')} | Página ${i + 1} de ${range.count}`,
                M, doc.page.height - 30, { width: pageWidth, height: 10, align: 'center', lineBreak: false });
        }
        doc.end();
    });
}

function reportFilename(report, extension) {
    const mes = String(report.filtros.mes).padStart(2, '0');
    return `Estado_Resultados_${sanitizeFilename(report.filtros.empresa)}_${report.filtros.anio}-${mes}.${extension}`;
}

module.exports = {
    CONCEPTOS, MESES, ANIO_MINIMO,
    validarFiltros, periodoLabel, buildResumen, createCharts, createExcelBuffer, createPdfBuffer, reportFilename
};
