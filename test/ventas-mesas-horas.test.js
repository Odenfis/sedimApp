const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const horas = require('../lib/ventas-mesas-horas');
const ventasMesas = require('../lib/ventas-mesas-report');

// Filas como las devuelve SQL: diaOp ya viene con el corte de 05:00 aplicado.
const filas = [
    // Día 1, turno 2 (mañana): mesas 1 y 2 abren a las 12:00; la mesa 1 vuelve a abrir a las 14:30.
    { mesa: 1, mozo: 10, turno: 2, diaOp: '2026-11-01', hora: 12, media: 0, tickets: 1, total: 50 },
    { mesa: 2, mozo: 10, turno: 2, diaOp: '2026-11-01', hora: 12, media: 0, tickets: 2, total: 80 },
    { mesa: 1, mozo: 10, turno: 2, diaOp: '2026-11-01', hora: 14, media: 1, tickets: 1, total: 30 },
    // Día 1, turno 1 (noche): la mesa 3 abre a las 00:15, que pertenece a la noche del día 1.
    { mesa: 3, mozo: 11, turno: 1, diaOp: '2026-11-01', hora: 0, media: 0, tickets: 1, total: 40 },
    // Delivery (fuera de Atención normal)
    { mesa: 205, mozo: 12, turno: 2, diaOp: '2026-11-01', hora: 13, media: 0, tickets: 3, total: 90 },
    // Día 2: solo la mesa 1 a las 12:00
    { mesa: 1, mozo: 10, turno: 2, diaOp: '2026-11-02', hora: 12, media: 0, tickets: 1, total: 20 }
];

test('convierte entre hora de reloj y minuto operativo (corte 05:00)', () => {
    assert.equal(horas.aOperativo(5 * 60), 0);
    assert.equal(horas.aOperativo(0), 19 * 60);
    assert.equal(horas.aOperativo(4 * 60 + 59), 1439);
    assert.equal(horas.horaReloj(0), '05:00');
    assert.equal(horas.horaReloj(19 * 60), '00:00');
    assert.equal(horas.horaReloj(1440), '05:00');
});

test('valida franja y rango horario', () => {
    assert.deepEqual(horas.validarHorasFiltros({}), { franja: 60, horaDesde: 5, horaHasta: 5, desdeOp: 0, hastaOp: 1440 });
    const noche = horas.validarHorasFiltros({ franja: 30, horaDesde: 18, horaHasta: 2 });
    assert.equal(noche.desdeOp, 13 * 60);
    assert.equal(noche.hastaOp, 21 * 60);
    assert.throws(() => horas.validarHorasFiltros({ franja: 15 }), /30 o 60/);
    assert.throws(() => horas.validarHorasFiltros({ horaDesde: 18, horaHasta: 12 }), /posterior/);
    assert.throws(() => horas.validarHorasFiltros({ horaDesde: 'x' }), /no válido/);
});

test('mesas con y sin apertura por franja usan como universo las mesas con ticket del día', () => {
    const r = horas.buildHorasReport({ filas, seleccion: 'normal', filtrosHoras: horas.validarHorasFiltros({ franja: 60 }) });
    assert.equal(r.resumen.dias, 2);
    assert.equal(r.resumen.mesasPeriodo, 3);           // mesas 1, 2 y 3 (delivery excluido)
    assert.equal(r.resumen.mesasPorDia, 2);            // (3 + 1) / 2
    const f12 = r.franjas.find(f => f.inicio === '12:00');
    assert.equal(f12.mesasConApertura, 1.5);           // (2 + 1) / 2
    assert.equal(f12.mesasSinApertura, 0.5);
    assert.equal(f12.aperturas, 4);
    // Las franjas van de la primera a la última con datos, en orden operativo: 12:00 … 00:00
    assert.equal(r.franjas[0].inicio, '12:00');
    assert.equal(r.franjas.at(-1).inicio, '00:00');
    assert.equal(r.resumen.pico.inicio, '12:00');
});

test('última apertura por mesa y turno, % acumulado y mapa de calor', () => {
    const r = horas.buildHorasReport({ filas, seleccion: 'normal', filtrosHoras: horas.validarHorasFiltros({ franja: 60 }) });
    // mesa-turnos: d1 m1 (14:30), d1 m2 (12:00), d1 m3 noche (00:15), d2 m1 (12:00)
    assert.equal(r.resumen.mesaTurnos, 4);
    assert.equal(r.franjas.find(f => f.inicio === '12:00').ultimasAperturas, 2);
    assert.equal(r.franjas.find(f => f.inicio === '14:00').ultimasAperturas, 1);
    assert.equal(r.franjas.at(-1).pctAcumulado, 1);
    assert.equal(r.resumen.mitadSinReabrir.hora, '13:00');   // el 50% se alcanza en la franja 12:00–13:00
    const mesa1 = r.mesas.find(m => m.mesa === 1);
    assert.equal(mesa1.tickets, 3);
    assert.equal(mesa1.diasActivos, 2);
    assert.equal(mesa1.celdas.reduce((s, v) => s + v, 0), 3);
    assert.equal(r.maxCelda, 2);
});

test('filtra por tipo de mesa y por rango horario', () => {
    const delivery = horas.buildHorasReport({ filas, seleccion: 'delivery' });
    assert.equal(delivery.resumen.mesasPeriodo, 1);
    assert.equal(delivery.resumen.aperturas, 3);
    const noche = horas.buildHorasReport({ filas, seleccion: 'todos', filtrosHoras: horas.validarHorasFiltros({ horaDesde: 18, horaHasta: 5 }) });
    assert.equal(noche.resumen.aperturas, 1);
    assert.equal(noche.franjas.length, 1);
    assert.equal(noche.filtros.rangoEtiqueta, '18:00 a 05:00');
    const vacio = horas.buildHorasReport({ filas: [], seleccion: 'todos' });
    assert.equal(vacio.franjas.length, 0);
    assert.equal(vacio.resumen.pico, null);
});

test('agrega la hoja "Por horas" al Excel y una página al PDF', async () => {
    const report = ventasMesas.buildMesasReport({
        filas: filas.map(f => ({ mesa: f.mesa, mozo: f.mozo, dia: f.diaOp, tickets: f.tickets, total: f.total })),
        filtros: { empresa: 'Cocineria', turno: 0, fechaInicio: '2026-11-01', fechaFin: '2026-11-02' }, generadoPor: 'Prueba'
    });
    const h = horas.buildHorasReport({ filas, seleccion: 'todos', filtrosHoras: horas.validarHorasFiltros({ franja: 30 }), filtros: report.filtros });
    const charts = await ventasMesas.createCharts(report);
    const xlsx = await ventasMesas.createExcelBuffer(report, charts, null, h);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsx);
    const sheet = wb.getWorksheet('Por horas');
    assert.ok(sheet);
    assert.equal(sheet.getRow(13).getCell(1).value, `${h.franjas[0].inicio}–${h.franjas[0].fin}`);
    charts.horas = await horas.createHorasChart(h);
    const pdf = await ventasMesas.createPdfBuffer(report, charts, null, h);
    assert.equal(pdf.subarray(0, 4).toString(), '%PDF');
    assert.ok(pdf.length > 5000);
});
