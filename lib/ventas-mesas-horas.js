// "Análisis por horas" del reporte Ventas por Tipo de Mesa.
// Ticket_c.Fecha es la HORA DE APERTURA de la mesa (confirmado por el usuario); no existe
// hora de cierre, así que todo se expresa como aperturas.
// Día operativo: las aperturas de 00:00 a 04:59 pertenecen a la noche anterior, porque el
// turno noche cruza la medianoche. El conjunto de tickets es el mismo del reporte principal
// (mismo filtro por fecha calendario), solo cambia el día al que se asigna cada apertura.
// Universo de mesas: las mesas con al menos un ticket en el día operativo (dentro del tipo de
// mesa, turno y rango horario elegidos).
const PImage = require('pureimage');
const { chartHelpers } = require('./ventas-estadistica-report');
const { clasificarMesa, perteneceSeleccion, etiquetaSeleccion } = require('./ventas-mesas-report');

const { registerChartFont, text, roundedRect, pngBuffer, money } = chartHelpers;

const CORTE_MIN = 5 * 60; // 05:00 inicia el día operativo
const FRANJAS = [30, 60];

function errorValidacion(message) {
    const error = new Error(message);
    error.status = 400;
    return error;
}

const round2 = value => Math.round((Number(value) || 0) * 100) / 100;

// Minuto de reloj (0–1439) → minuto operativo (0 = 05:00).
function aOperativo(minutoReloj) {
    return ((minutoReloj - CORTE_MIN) % 1440 + 1440) % 1440;
}

// Minuto operativo → "HH:MM" de reloj. 1440 equivale a las 05:00 del día siguiente.
function horaReloj(minutoOperativo) {
    const m = (Math.round(minutoOperativo) + CORTE_MIN) % 1440;
    return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

function enteroEn(value, defecto, min, max, campo) {
    if (value === undefined || value === null || value === '') return defecto;
    const n = Number(value);
    if (!Number.isInteger(n) || n < min || n > max) throw errorValidacion(`${campo} no válido`);
    return n;
}

// horaDesde / horaHasta son horas de reloj (0–23). Por defecto, el día operativo completo
// (05:00 → 05:00). "Hasta" es exclusivo; 05:00 como "hasta" significa fin del día operativo.
function validarHorasFiltros({ franja, horaDesde, horaHasta } = {}) {
    const franjaMin = enteroEn(franja, 60, 1, 1440, 'Franja');
    if (!FRANJAS.includes(franjaMin)) throw errorValidacion('La franja debe ser de 30 o 60 minutos');
    const desde = enteroEn(horaDesde, 5, 0, 23, 'Hora desde');
    const hasta = enteroEn(horaHasta, 5, 0, 23, 'Hora hasta');
    const desdeOp = aOperativo(desde * 60);
    const hastaOp = aOperativo(hasta * 60) || 1440;
    if (hastaOp <= desdeOp) throw errorValidacion('La hora hasta debe ser posterior a la hora desde (día operativo de 05:00 a 04:59)');
    return { franja: franjaMin, horaDesde: desde, horaHasta: hasta, desdeOp, hastaOp };
}

function mesaClave(mesa) {
    return mesa === null || mesa === undefined || mesa === '' ? 'S/N' : Number(mesa);
}

function compararMesas(a, b) {
    if (a === 'S/N') return 1;
    if (b === 'S/N') return -1;
    return a - b;
}

// filas: { mesa, mozo, turno, diaOp, hora, media, tickets, total } agrupadas por SQL.
function buildHorasReport({ filas = [], seleccion = 'todos', filtrosHoras, filtros = {} } = {}) {
    const fh = filtrosHoras || validarHorasFiltros();
    const { franja, desdeOp, hastaOp } = fh;
    const registros = [];
    filas.forEach(row => {
        const grupo = clasificarMesa(row.mesa, row.mozo);
        if (!perteneceSeleccion(grupo, seleccion)) return;
        const op = aOperativo(Number(row.hora) * 60 + Number(row.media) * 30);
        if (op < desdeOp || op >= hastaOp) return;
        registros.push({
            mesa: mesaClave(row.mesa), turno: row.turno === null || row.turno === undefined ? 0 : Number(row.turno),
            dia: String(row.diaOp || '').slice(0, 10), op, slot: Math.floor(op / franja),
            tickets: Number(row.tickets) || 0, total: Number(row.total) || 0
        });
    });

    const dias = new Map();       // dia → { universo:Set<mesa>, porSlot: Map<slot, Set<mesa>> }
    const ultimas = new Map();    // dia|turno|mesa → { mesa, op } con la última apertura
    const porSlot = new Map();    // slot → { tickets, total }
    const porMesa = new Map();    // mesa → { celdas: Map<slot,tickets>, tickets, total, dias:Set }
    registros.forEach(r => {
        const dia = dias.get(r.dia) || { universo: new Set(), porSlot: new Map() };
        dia.universo.add(r.mesa);
        if (!dia.porSlot.has(r.slot)) dia.porSlot.set(r.slot, new Set());
        dia.porSlot.get(r.slot).add(r.mesa);
        dias.set(r.dia, dia);
        const key = `${r.dia}|${r.turno}|${r.mesa}`;
        const previa = ultimas.get(key);
        if (!previa || r.op > previa.op) ultimas.set(key, { mesa: r.mesa, op: r.op });
        const s = porSlot.get(r.slot) || { tickets: 0, total: 0 };
        s.tickets += r.tickets; s.total += r.total; porSlot.set(r.slot, s);
        const m = porMesa.get(r.mesa) || { celdas: new Map(), tickets: 0, total: 0, dias: new Set(), ultimas: [] };
        m.celdas.set(r.slot, (m.celdas.get(r.slot) || 0) + r.tickets);
        m.tickets += r.tickets; m.total += r.total; m.dias.add(r.dia);
        porMesa.set(r.mesa, m);
    });
    ultimas.forEach(({ mesa, op }) => porMesa.get(mesa).ultimas.push(op));

    const nDias = dias.size;
    const slots = [...porSlot.keys()];
    const minSlot = slots.length ? Math.min(...slots) : 0;
    const maxSlot = slots.length ? Math.max(...slots) : -1;
    const universoSum = [...dias.values()].reduce((s, d) => s + d.universo.size, 0);
    const universoProm = nDias ? universoSum / nDias : 0;
    const ultimasPorSlot = new Map();
    ultimas.forEach(({ op }) => { const s = Math.floor(op / franja); ultimasPorSlot.set(s, (ultimasPorSlot.get(s) || 0) + 1); });
    const totalUltimas = ultimas.size;

    let acumulado = 0;
    const franjas = [];
    for (let s = minSlot; s <= maxSlot; s++) {
        const activasSum = [...dias.values()].reduce((sum, d) => sum + (d.porSlot.get(s)?.size || 0), 0);
        const activas = nDias ? activasSum / nDias : 0;
        const ult = ultimasPorSlot.get(s) || 0;
        acumulado += ult;
        const agg = porSlot.get(s) || { tickets: 0, total: 0 };
        franjas.push({
            slot: s,
            inicio: horaReloj(s * franja),
            fin: horaReloj((s + 1) * franja),
            etiqueta: horaReloj(s * franja),
            mesasConApertura: round2(activas),
            mesasSinApertura: round2(Math.max(0, universoProm - activas)),
            universo: round2(universoProm),
            pctSinApertura: universoProm ? Math.max(0, 1 - activas / universoProm) : 0,
            aperturas: agg.tickets,
            total: round2(agg.total),
            ultimasAperturas: ult,
            pctAcumulado: totalUltimas ? acumulado / totalUltimas : 0
        });
    }

    const pico = franjas.reduce((best, f) => (!best || f.mesasConApertura > best.mesasConApertura ? f : best), null);
    const mitad = franjas.find(f => f.pctAcumulado >= 0.5) || null;
    const promUltima = totalUltimas ? [...ultimas.values()].reduce((s, u) => s + u.op, 0) / totalUltimas : null;
    const indice = new Map(franjas.map((f, i) => [f.slot, i]));
    const mesas = [...porMesa.entries()].sort((a, b) => compararMesas(a[0], b[0])).map(([mesa, m]) => {
        const celdas = new Array(franjas.length).fill(0);
        m.celdas.forEach((tickets, slot) => { celdas[indice.get(slot)] = tickets; });
        const prom = m.ultimas.length ? m.ultimas.reduce((s, op) => s + op, 0) / m.ultimas.length : null;
        return {
            mesa, tickets: m.tickets, total: round2(m.total), diasActivos: m.dias.size, celdas,
            ultimaAperturaProm: prom === null ? null : horaReloj(prom)
        };
    });

    return {
        filtros: { ...filtros, seleccion, seleccionEtiqueta: etiquetaSeleccion(seleccion), franja, horaDesde: fh.horaDesde, horaHasta: fh.horaHasta, rangoEtiqueta: `${horaReloj(desdeOp)} a ${horaReloj(hastaOp)}` },
        resumen: {
            dias: nDias,
            mesasPeriodo: porMesa.size,
            mesasPorDia: round2(universoProm),
            aperturas: registros.reduce((s, r) => s + r.tickets, 0),
            total: round2(registros.reduce((s, r) => s + r.total, 0)),
            pico: pico && pico.mesasConApertura > 0 ? { inicio: pico.inicio, fin: pico.fin, mesas: pico.mesasConApertura } : null,
            mitadSinReabrir: mitad ? { hora: mitad.fin, franja: `${mitad.inicio}–${mitad.fin}` } : null,
            ultimaAperturaProm: promUltima === null ? null : horaReloj(promUltima),
            mesaTurnos: totalUltimas
        },
        franjas,
        mesas,
        maxCelda: mesas.reduce((max, m) => Math.max(max, ...m.celdas), 0),
        nota: 'Hora de apertura de mesa (Ticket_c.Fecha). Universo: mesas con al menos un ticket en el día. Las aperturas de 00:00 a 04:59 cuentan en la noche anterior.'
    };
}

// ---------- Gráfica para PDF (pureimage) ----------
async function createHorasChart(horas) {
    registerChartFont();
    const width = 1720, height = 400;
    const image = PImage.make(width, height);
    const ctx = image.getContext('2d');
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, width, height);
    text(ctx, 'Mesas con y sin apertura por franja (promedio por día)', 48, 42, 20, '#1F2D4F');
    const left = 80, top = 76, chartW = width - 120, chartH = 240;
    const franjas = horas.franjas;
    const max = Math.max(1, ...franjas.map(f => f.mesasConApertura + f.mesasSinApertura));
    for (let i = 0; i <= 4; i++) {
        const y = top + chartH * i / 4;
        ctx.strokeStyle = '#e2e8f0'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(left + chartW, y); ctx.stroke();
        text(ctx, (max * (4 - i) / 4).toFixed(1), left - 10, y + 5, 11, '#64748b', 'right');
    }
    if (!franjas.length) {
        text(ctx, 'Sin aperturas para los filtros seleccionados', left + chartW / 2, top + chartH / 2, 18, '#64748b', 'center');
        return pngBuffer(image);
    }
    const slot = chartW / franjas.length;
    const barW = Math.max(4, Math.min(56, slot * 0.6));
    const cadaEtiqueta = Math.ceil(franjas.length / 24);
    franjas.forEach((f, i) => {
        const x = left + slot * i + (slot - barW) / 2;
        const hA = chartH * f.mesasConApertura / max;
        const hS = chartH * f.mesasSinApertura / max;
        if (hS > 0) roundedRect(ctx, x, top + chartH - hA - hS, barW, Math.max(hS, 1), 2, '#cbd5e1');
        if (hA > 0) roundedRect(ctx, x, top + chartH - hA, barW, Math.max(hA, 1), 2, '#2F5FC4');
        if (i % cadaEtiqueta === 0) text(ctx, f.inicio, x + barW / 2, top + chartH + 20, 10, '#334155', 'center');
    });
    roundedRect(ctx, width - 380, 28, 14, 14, 3, '#2F5FC4'); text(ctx, 'Con apertura', width - 358, 41, 11, '#334155');
    roundedRect(ctx, width - 230, 28, 14, 14, 3, '#cbd5e1'); text(ctx, 'Sin apertura', width - 208, 41, 11, '#334155');
    text(ctx, horas.nota, 48, height - 22, 11, '#64748b');
    return pngBuffer(image);
}

// ---------- Excel: hoja "Por horas" ----------
const FILL = argb => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });

function colorCalor(valor, max) {
    if (!valor || !max) return null;
    const t = Math.min(1, valor / max);
    const mix = (a, b) => Math.round(a + (b - a) * (0.15 + 0.85 * t)).toString(16).padStart(2, '0').toUpperCase();
    return `FF${mix(255, 0x2F)}${mix(255, 0x5F)}${mix(255, 0xC4)}`;
}

function addHorasSheet(workbook, horas, descripcion) {
    const sheet = workbook.addWorksheet('Por horas', { views: [{ state: 'frozen', xSplit: 1 }] });
    sheet.pageSetup = { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
    sheet.mergeCells('A1:I1');
    const title = sheet.getCell('A1');
    title.value = 'ANÁLISIS POR HORAS — APERTURA DE MESAS';
    title.font = { size: 18, bold: true, color: { argb: 'FFFFFFFF' } };
    title.fill = FILL('FF1F2D4F');
    title.alignment = { horizontal: 'center', vertical: 'middle' };
    sheet.getRow(1).height = 32;
    sheet.getCell('A2').value = `${descripcion} | ${horas.filtros.seleccionEtiqueta} | Franja ${horas.filtros.franja} min | ${horas.filtros.rangoEtiqueta}`;
    sheet.getCell('A3').value = horas.nota;
    sheet.getCell('A3').font = { italic: true, color: { argb: 'FF64748B' } };

    const r = horas.resumen;
    const kpis = [
        ['Mesas con atención (periodo)', r.mesasPeriodo], ['Mesas por día (prom.)', r.mesasPorDia], ['Días con ventas', r.dias],
        ['Hora pico', r.pico ? `${r.pico.inicio}–${r.pico.fin} (${r.pico.mesas} mesas)` : '—'],
        ['50% de mesas ya no reabre desde', r.mitadSinReabrir ? r.mitadSinReabrir.hora : '—'],
        ['Última apertura promedio', r.ultimaAperturaProm || '—']
    ];
    kpis.forEach(([label, value], i) => {
        const row = sheet.getRow(5 + i);
        row.getCell(1).value = label; row.getCell(1).font = { bold: true };
        row.getCell(2).value = value;
    });

    const headerRow = 12;
    const headers = ['Franja', 'Mesas con apertura (prom./día)', 'Mesas sin apertura (prom./día)', '% sin apertura', 'Mesas con atención (prom./día)', 'Aperturas (tickets)', 'Total', 'Última apertura de la mesa en el turno', '% acumulado'];
    const hr = sheet.getRow(headerRow);
    hr.values = headers;
    hr.height = 32;
    hr.eachCell(cell => { cell.fill = FILL('FF2F5FC4'); cell.font = { bold: true, color: { argb: 'FFFFFFFF' } }; cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }; });
    horas.franjas.forEach((f, i) => {
        const row = sheet.getRow(headerRow + 1 + i);
        row.values = [`${f.inicio}–${f.fin}`, f.mesasConApertura, f.mesasSinApertura, f.pctSinApertura, f.universo, f.aperturas, f.total, f.ultimasAperturas, f.pctAcumulado];
        row.getCell(2).numFmt = row.getCell(3).numFmt = row.getCell(5).numFmt = '0.0';
        row.getCell(4).numFmt = row.getCell(9).numFmt = '0.0%';
        row.getCell(7).numFmt = '"S/ "#,##0.00';
    });
    if (!horas.franjas.length) sheet.getRow(headerRow + 1).getCell(1).value = 'Sin aperturas para los filtros seleccionados';
    [14, 16, 16, 12, 16, 14, 16, 20, 12].forEach((w, i) => { sheet.getColumn(i + 1).width = w; });

    // Mapa de calor mesa × franja (aperturas en el periodo)
    let y = headerRow + Math.max(1, horas.franjas.length) + 3;
    sheet.getCell(`A${y}`).value = 'Mapa de aperturas mesa × franja (cantidad de tickets abiertos en el periodo)';
    sheet.getCell(`A${y}`).font = { bold: true, size: 12, color: { argb: 'FF1F2D4F' } };
    y += 1;
    const mapHeader = sheet.getRow(y);
    mapHeader.values = ['Mesa', ...horas.franjas.map(f => f.inicio), 'Aperturas', 'Días', 'Última apertura prom.'];
    mapHeader.eachCell(cell => { cell.fill = FILL('FF2F5FC4'); cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 9 }; cell.alignment = { horizontal: 'center' }; });
    horas.mesas.forEach((m, i) => {
        const row = sheet.getRow(y + 1 + i);
        row.values = [m.mesa === 'S/N' ? 'S/N' : `Mesa ${m.mesa}`, ...m.celdas.map(v => v || null), m.tickets, m.diasActivos, m.ultimaAperturaProm || '—'];
        m.celdas.forEach((v, j) => {
            const color = colorCalor(v, horas.maxCelda);
            const cell = row.getCell(2 + j);
            cell.alignment = { horizontal: 'center' };
            if (color) { cell.fill = FILL(color); cell.font = { size: 9, color: { argb: v / horas.maxCelda > 0.55 ? 'FFFFFFFF' : 'FF1F2D4F' } }; }
        });
    });
    return sheet;
}

// ---------- PDF: página "Análisis por horas" ----------
function drawHorasPdf(doc, horas, chart, descripcion) {
    doc.addPage();
    const pageWidth = doc.page.width - 68;
    const bottomLimit = doc.page.height - 80;
    doc.fillColor('#1F2D4F').font('Helvetica-Bold').fontSize(18).text('ANÁLISIS POR HORAS — APERTURA DE MESAS', 34, 28);
    doc.fillColor('#5B6785').font('Helvetica').fontSize(9)
        .text(`${descripcion} | ${horas.filtros.seleccionEtiqueta} | Franja ${horas.filtros.franja} min | ${horas.filtros.rangoEtiqueta}`, 34, 52, { width: pageWidth });
    const r = horas.resumen;
    const cards = [
        ['MESAS CON ATENCIÓN', `${r.mesasPeriodo}`, `${r.mesasPorDia} por día · ${r.dias} días`],
        ['HORA PICO', r.pico ? `${r.pico.inicio}–${r.pico.fin}` : '—', r.pico ? `${r.pico.mesas} mesas con apertura` : 'Sin aperturas'],
        ['50% YA NO REABRE', r.mitadSinReabrir ? `desde ${r.mitadSinReabrir.hora}` : '—', 'Última apertura de mesa en el turno'],
        ['ÚLTIMA APERTURA PROM.', r.ultimaAperturaProm || '—', `${r.mesaTurnos} mesa-turnos`]
    ];
    const gap = 10, cardW = (pageWidth - gap * 3) / 4;
    cards.forEach((card, i) => {
        const x = 34 + i * (cardW + gap);
        doc.roundedRect(x, 70, cardW, 54, 7).fillAndStroke('#f8fafc', '#e2e8f0');
        doc.fillColor('#64748b').font('Helvetica-Bold').fontSize(7.5).text(card[0], x + 10, 79);
        doc.fillColor('#1F2D4F').fontSize(14).text(card[1], x + 10, 91, { width: cardW - 20, lineBreak: false, ellipsis: true });
        doc.fillColor('#64748b').font('Helvetica').fontSize(7.5).text(card[2], x + 10, 110, { width: cardW - 20, lineBreak: false, ellipsis: true });
    });
    doc.image(chart, 34, 132, { fit: [pageWidth, 182] });
    let y = 318;
    const cols = [['FRANJA', 0.14, 'left'], ['CON APERTURA', 0.12, 'right'], ['SIN APERTURA', 0.12, 'right'], ['% SIN', 0.09, 'right'], ['UNIVERSO', 0.1, 'right'], ['APERTURAS', 0.1, 'right'], ['TOTAL', 0.13, 'right'], ['ÚLT. APERTURA', 0.11, 'right'], ['% ACUM.', 0.09, 'right']];
    const drawRow = (values, rowY, opts = {}) => {
        let x = 34;
        if (opts.fill) doc.rect(34, rowY, pageWidth, 15).fill(opts.fill);
        doc.fillColor(opts.color || '#1F2D4F').font(opts.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8);
        cols.forEach(([, w, align], i) => {
            const width = pageWidth * w;
            doc.text(String(values[i] ?? ''), x + 5, rowY + 4, { width: width - 10, align, lineBreak: false, ellipsis: true });
            x += width;
        });
    };
    const header = () => { drawRow(cols.map(c => c[0]), y, { fill: '#2F5FC4', color: '#ffffff', bold: true }); y += 15; };
    header();
    const pct = v => `${(v * 100).toFixed(1)}%`;
    if (!horas.franjas.length) {
        doc.fillColor('#5B6785').font('Helvetica').fontSize(9).text('Sin aperturas para los filtros seleccionados.', 40, y + 6);
    }
    horas.franjas.forEach((f, i) => {
        if (y > bottomLimit) { doc.addPage(); y = 34; header(); }
        drawRow([`${f.inicio}–${f.fin}`, f.mesasConApertura.toFixed(1), f.mesasSinApertura.toFixed(1), pct(f.pctSinApertura), f.universo.toFixed(1), f.aperturas, money(f.total), f.ultimasAperturas, pct(f.pctAcumulado)], y, { fill: i % 2 ? '#F7F9FC' : null });
        y += 15;
    });
    if (y > bottomLimit - 20) { doc.addPage(); y = 34; }
    doc.fillColor('#64748b').font('Helvetica').fontSize(8)
        .text(`${horas.nota} El mapa de aperturas mesa × franja está en la exportación Excel (hoja "Por horas").`, 34, y + 8, { width: pageWidth });
}

module.exports = {
    CORTE_MIN, FRANJAS, aOperativo, horaReloj, validarHorasFiltros, buildHorasReport,
    createHorasChart, addHorasSheet, drawHorasPdf
};
