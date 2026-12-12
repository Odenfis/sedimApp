const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const ive = require('../lib/ingresos-egresos-report');

const FILAS = require('./fixtures/t-balance-cocineria.json');
const META = { empresa: 'Cocineria', empresaId: 2, mes: 11, anio: 2026, generadoPor: 'Prueba' };
const REGLAS = [
    { origen: null, categoria: 'CtaBancos', razon: 'sueldos operativos', grupo: 'Sueldos', concepto: 'Sueldos Operativos' },
    { origen: null, categoria: 'CtaBancos', razon: 'Sunat Igv', grupo: 'Sunat', concepto: null },
    { origen: null, categoria: 'Gerardo', razon: null, grupo: 'Sueldos', concepto: null },
    { origen: null, categoria: 'Socios', razon: null, grupo: 'Socios', concepto: null }
];

test('arma el reporte con la agrupación elegida y marca las reglas sin movimientos', () => {
    const r = ive.buildReporte(FILAS, { modo: 'esquema', reglas: REGLAS, nombre: 'Gerencia', sinGuardar: true }, META);
    assert.equal(r.filtros.periodo, 'Noviembre 2026');
    assert.equal(r.agrupacion.nombre, 'Gerencia (cambios sin guardar)');
    assert.deepEqual(r.agrupacion.reglas.map(x => x.aplica), [true, true, true, false]);
    assert.equal(r.kpis.resultado, -2881.48);
    assert.equal(r.vacio, false);
    const automatica = ive.buildReporte(FILAS, { modo: 'automatica', reglas: REGLAS }, META);
    assert.equal(automatica.agrupacion.reglas.length, 0);
    assert.match(automatica.agrupacion.nombre, /Automática/);
});

test('la respuesta de la vista solo lleva líneas base y KPIs', () => {
    const r = ive.respuestaVista(ive.buildReporte(FILAS, { modo: 'automatica' }, META));
    assert.equal(r.lineas.length, 150);
    assert.deepEqual(Object.keys(r.lineas[0]).sort(), ['catKey', 'categoria', 'id', 'importe', 'monto', 'origen', 'razKey', 'razon', 'seccion']);
    assert.equal(r.kpis.egresos.total, 332732.08);
    assert.equal(r.resultado, undefined);
});

test('un mes sin movimientos genera un reporte vacío sin errores', async () => {
    const r = ive.buildReporte([
        { Estado: '1.Ingresos Caja', Categoria: 'Caja', Razon: 'Venta', Monto: null },
        { Estado: '2.Ingresos Banco', Categoria: 'Banco', Razon: 'Venta', Monto: null }
    ], { modo: 'automatica' }, META);
    assert.equal(r.vacio, true);
    assert.equal(r.kpis.cobertura, null);
    const charts = await ive.createCharts(r);
    assert.ok((await ive.createExcelBuffer(r, charts)).byteLength > 0);
    assert.ok((await ive.createPdfBuffer(r, charts)).length > 0);
});

test('Excel: VS, tabla contraíble, detalle plano y reglas aplicadas', async () => {
    const r = ive.buildReporte(FILAS, { modo: 'esquema', reglas: REGLAS, nombre: 'Gerencia' }, META);
    const buffer = await ive.createExcelBuffer(r, await ive.createCharts(r));
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer);
    assert.deepEqual(wb.worksheets.map(s => s.name), ['Ingresos vs Egresos', 'Gráficas', 'Detalle', 'Agrupación']);
    const hoja = wb.getWorksheet('Ingresos vs Egresos');
    const filas = [];
    hoja.eachRow(row => filas.push(row));
    const buscar = texto => filas.find(row => row.getCell(1).value === texto);
    assert.equal(buscar('Ingresos').getCell(5).value, 329850.6);
    assert.equal(buscar('Egresos').getCell(5).value, 332732.08);
    assert.equal(buscar('Resultado (déficit)').getCell(5).value, -2881.48);
    assert.equal(buscar('Total egresos').getCell(5).value, 332732.08);
    const conceptos = filas.filter(row => row.outlineLevel === 1);
    assert.ok(conceptos.length > 100);
    const operativos = conceptos.find(row => row.getCell(1).value === 'Sueldos Operativos');
    assert.equal(operativos.getCell(2).value, 'Caja + Banco');
    assert.equal(operativos.getCell(5).value, 44654.16);
    assert.match(operativos.getCell(7).value, /CtaBancos › sueldos operativos/);

    const detalle = wb.getWorksheet('Detalle');
    assert.equal(detalle.rowCount, 151);
    let suma = 0;
    detalle.eachRow((row, i) => { if (i > 1 && row.getCell(1).value === 'Egreso') suma += row.getCell(8).value; });
    assert.equal(Math.round(suma * 100) / 100, 332732.08);
    const agrupacion = wb.getWorksheet('Agrupación');
    assert.equal(agrupacion.getCell('B1').value, 'Gerencia');
    assert.equal(agrupacion.getRow(8).getCell(6).value, 'Sin movimientos');
});

test('PDF de varias páginas y nombre de archivo seguro', async () => {
    const r = ive.buildReporte(FILAS, { modo: 'esquema', reglas: REGLAS, nombre: 'Gerencia' }, META);
    const pdf = await ive.createPdfBuffer(r, await ive.createCharts(r));
    assert.equal(pdf.subarray(0, 4).toString(), '%PDF');
    const paginas = (pdf.toString('latin1').match(/\/Type \/Page\b/g) || []).length;
    assert.ok(paginas >= 3, `se esperaban al menos 3 páginas y hubo ${paginas}`);
    assert.equal(ive.reportFilename({ filtros: { empresa: 'Mar Picante', anio: 2026, mes: 3 } }, 'pdf'), 'Ingresos_vs_Egresos_Mar_Picante_2026-03.pdf');
});
