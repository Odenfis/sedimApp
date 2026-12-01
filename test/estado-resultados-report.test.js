const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const er = require('../lib/estado-resultados-report');

// Salida real de sp_Estado_Resultados (R_Estado_Resultado), en orden aleatorio.
function filasEjemplo() {
    return [
        { codigo: '500000', Descripcion: 'Tributos', Monto: 20901.38, Porcentaje: 7.69 },
        { codigo: null, Descripcion: 'Utilidad Neta', Monto: 69211.6059, Porcentaje: 25.48 },
        { codigo: '100000', Descripcion: 'Total Ventas Netas', Monto: 271628.74, Porcentaje: 100 },
        { codigo: '300000', Descripcion: 'Gastos Operativos', Monto: 100844.76, Porcentaje: 37.12 },
        { codigo: null, Descripcion: ' utilidad  bruta ', Monto: 197929.8559, Porcentaje: 72.86 },
        { codigo: '200000 ', Descripcion: 'Costo de Ventas', Monto: 73698.8841, Porcentaje: 27.13 },
        { codigo: null, Descripcion: 'Utilidad Operativa', Monto: 97085.0959, Porcentaje: 35.74 },
        { codigo: '400000', Descripcion: 'Gastos Financieros', Monto: 6972.11, Porcentaje: 2.56 }
    ];
}
const opciones = { empresa: 'Cocineria', empresaId: 2, mes: 11, anio: 2026, generadoPor: 'Prueba' };
const AHORA = new Date('2026-11-30T15:00:00Z');

test('valida empresa, mes, año y rechaza meses futuros', () => {
    assert.deepEqual(er.validarFiltros({ empresa: '2', mes: '11', anio: '2026' }, AHORA), { empresa: 2, mes: 11, anio: 2026 });
    assert.throws(() => er.validarFiltros({ empresa: 'x', mes: 1, anio: 2026 }, AHORA), e => e.status === 400);
    assert.throws(() => er.validarFiltros({ empresa: 2, mes: 13, anio: 2026 }, AHORA), e => e.status === 400);
    assert.throws(() => er.validarFiltros({ empresa: 2, mes: 1, anio: 2014 }, AHORA), e => e.status === 400);
    assert.throws(() => er.validarFiltros({ empresa: 2, mes: 12, anio: 2026 }, AHORA), /mes futuro/);
    assert.throws(() => er.validarFiltros({ empresa: 2, mes: 1, anio: 2027 }, AHORA), e => e.status === 400);
});

test('ordena los conceptos como estado financiero aunque el SP los entregue desordenados', () => {
    const r = er.buildResumen(filasEjemplo(), opciones);
    assert.deepEqual(r.filas.map(f => f.clave), [
        'ventas', 'costo_ventas', 'utilidad_bruta', 'gastos_operativos',
        'utilidad_operativa', 'gastos_financieros', 'tributos', 'utilidad_neta'
    ]);
    assert.equal(r.filas[1].codigo, '200000');
    assert.equal(r.filas[2].codigo, null);
    assert.equal(r.filas[1].monto, 73698.88);
    assert.equal(r.filtros.periodo, 'Noviembre 2026');
    assert.equal(r.perdida, false);
});

test('KPIs, cascada y distribución se derivan de los montos del SP', () => {
    const r = er.buildResumen(filasEjemplo(), opciones);
    assert.deepEqual(r.kpis.utilidadNeta, { monto: 69211.61, porcentaje: 25.48 });
    assert.deepEqual(r.kpis.utilidadBruta, { monto: 197929.86, porcentaje: 72.86 });
    const costo = r.cascada.find(p => p.clave === 'costo_ventas');
    assert.deepEqual([costo.desde, costo.hasta], [271628.74, 197929.86]);
    const tributos = r.cascada.find(p => p.clave === 'tributos');
    assert.equal(tributos.hasta, 69211.61);
    assert.deepEqual(r.distribucion.map(d => d.clave), ['costo_ventas', 'gastos_operativos', 'gastos_financieros', 'tributos', 'utilidad_neta']);
});

test('caso de pérdida, montos nulos y filas desconocidas', () => {
    const filas = filasEjemplo().map(f => f.Descripcion === 'Utilidad Neta' ? { ...f, Monto: -1500, Porcentaje: -0.55 } : f);
    filas.find(f => f.codigo === '400000').Monto = null;
    filas.push({ codigo: '600000', Descripcion: 'Otros ingresos', Monto: 10, Porcentaje: 0 });
    const r = er.buildResumen(filas, opciones);
    assert.equal(r.perdida, true);
    assert.equal(r.filas.find(f => f.clave === 'gastos_financieros').monto, 0);
    assert.equal(r.filas.at(-1).etiqueta, 'Otros ingresos');
    assert.equal(r.filas.at(-1).tipo, 'otro');
    assert.ok(!r.distribucion.some(d => d.clave === 'utilidad_neta'));
});

test('nombre de archivo sin caracteres especiales', () => {
    const r = er.buildResumen(filasEjemplo(), { ...opciones, empresa: 'Mar Picante', mes: 3 });
    assert.equal(er.reportFilename(r, 'pdf'), 'Estado_Resultados_Mar_Picante_2026-03.pdf');
});

test('genera Excel con códigos ocultos y PDF válido', async () => {
    const r = er.buildResumen(filasEjemplo(), opciones);
    const charts = await er.createCharts(r);
    const xlsx = await er.createExcelBuffer(r, charts);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(xlsx);
    const sheet = workbook.getWorksheet('Estado de Resultados');
    assert.equal(sheet.getColumn(1).hidden, true);
    assert.equal(sheet.getCell('C6').value, 'Ventas netas');
    assert.equal(sheet.getCell('A6').value, '100000');
    assert.equal(sheet.getCell('D13').value, 69211.61);
    assert.equal(sheet.getCell('E13').value, 25.48);
    const pdf = await er.createPdfBuffer(r, charts);
    assert.equal(pdf.subarray(0, 4).toString(), '%PDF');
});
