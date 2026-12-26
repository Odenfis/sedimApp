const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const ct = require('../lib/carga-tablas');

const col = (nombre, tipo, x = {}) => ({ nombre, tipo, largo: 4, prec: 10, esc: 0, nulo: true, identidad: false, calculada: false, colacion: null, defecto: false, ...x });
const doc = {
    id: 1, nombre: 'Doccab', padres: [2], unicas: [{ pk: true, columnas: ['Numero', 'Empresa'] }],
    columnas: [col('Numero', 'char', { largo: 5, nulo: false }), col('Empresa', 'int', { nulo: false, defecto: true }),
        col('Total', 'money', { nulo: false }), col('Lote', 'char', { largo: 5, nulo: false }), col('Fecha', 'smalldatetime')]
};
const caja = { id: 2, nombre: 'Caja', padres: [], unicas: [{ pk: true, columnas: ['Id'] }], columnas: [col('Id', 'int', { nulo: false, identidad: true }), col('Monto', 'money')] };
const usuarios = { id: 3, nombre: 'usuariosweb', padres: [], unicas: [], columnas: [col('id', 'int')] };
const catalogo = new Map([doc, caja, usuarios].map(t => [t.nombre.toLowerCase(), t]));

async function libro(hojas) {
    const w = new ExcelJS.Workbook();
    for (const [n, filas] of Object.entries(hojas)) w.addWorksheet(n).addRows(filas);
    return Buffer.from(await w.xlsx.writeBuffer());
}
const CAB = ['numero', 'EMPRESA', 'Total', 'Lote', 'Fecha'];

test('empareja hojas y columnas sin distinguir mayúsculas y convierte valores', async () => {
    const [h, x, u] = await ct.analizarArchivo(await libro({
        DOCCAB: [CAB, ['00012', 2, 10.5, null, new Date(Date.UTC(2026, 10, 9, 13, 54))]], Otra: [['a'], [1]], UsuariosWeb: [['id'], [1]]
    }), catalogo);
    assert.equal(h.estado, 'ok');
    assert.deepEqual(h.filas[0].valores, ['00012', '2', '10.5', '', '2026-11-09T13:54:00.000']);
    assert.match(h.avisos.join(), /texto vacío: Lote/);
    assert.equal(x.estado, 'sin_tabla');
    assert.equal(u.estado, 'bloqueada');
});

test('informa errores con fila y columna', async () => {
    const [h] = await ct.analizarArchivo(await libro({ Doccab: [[...CAB, 'Nada'], ['123456', 2, 'x', 'a', '31/02/2026'], [null, 1.5, 1, 'a', null]] }), catalogo);
    const e = h.errores.map(x => `${x.fila}:${x.columna}`);
    assert.deepEqual(e, ['1:Nada', '2:Numero', '2:Total', '2:Fecha', '3:Numero', '3:Empresa']);
});

test('exige las columnas clave aunque tengan valor por defecto', async () => {
    const [h] = await ct.analizarArchivo(await libro({ Doccab: [['Numero', 'Total', 'Lote'], ['1', 1, 'a']] }), catalogo);
    assert.match(h.errores[0].mensaje, /clave "Empresa"/);
});

test('la autonumérica se ignora por defecto y se conserva si se pide', async () => {
    const b = await libro({ Caja: [['Id', 'Monto'], [77, 5]] });
    assert.deepEqual((await ct.analizarArchivo(b, catalogo))[0].filas[0].valores, ['5']);
    assert.deepEqual((await ct.analizarArchivo(b, catalogo, { caja: { conservarIdentidad: true } }))[0].filas[0].valores, ['77', '5']);
    assert.deepEqual(ct.clavesComparables(caja, [caja.columnas[1]]), []);
    assert.deepEqual(ct.clavesComparables(caja, caja.columnas), [['Id']]);
});

test('convierte números, textos y fechas sin perder datos en silencio', () => {
    const cod = col('c', 'char', { largo: 10 });
    assert.deepEqual(ct.convertir(41964, cod, '000000'), { valor: '041964', aviso: undefined });
    assert.equal(ct.convertir(41964, cod).aviso, 'numeroEnTexto');
    assert.ok(ct.convertir('a😀', cod).error);
    assert.equal(ct.convertir('ÑANDÚ', cod).valor, 'ÑANDÚ');
    const dec = col('d', 'decimal', { prec: 9, esc: 2 });
    assert.deepEqual(ct.convertir(0.1 + 0.2, dec), { valor: '0.30', aviso: undefined });
    assert.equal(ct.convertir(1.239, dec).aviso, 'redondeo');
    assert.ok(ct.convertir(1e8, dec).error);
    assert.ok(ct.convertir('1,234.50', dec).error);
    assert.ok(ct.convertir(3e9, col('i', 'int')).error);
    assert.equal(ct.fechaIso('9/11/2026 13:54'), '2026-11-09T13:54:00.000');
    assert.ok(ct.convertir('2090-01-01', col('f', 'smalldatetime')).error);
});

test('carga primero las tablas referenciadas', () => {
    assert.deepEqual(ct.ordenarPorDependencia([{ tabla: 'Doccab' }, { tabla: 'Caja' }], catalogo).map(h => h.tabla), ['Caja', 'Doccab']);
});

test('la plantilla omite autonuméricas y se puede volver a leer', async () => {
    const w = new ExcelJS.Workbook();
    await w.xlsx.load(await ct.crearPlantilla([doc, caja]));
    assert.deepEqual(w.getWorksheet('Caja').getRow(1).values.slice(1), ['Monto']);
    assert.equal(w.getWorksheet('Doccab').getColumn(1).numFmt, '@');
});

test('rechaza archivos que no son xlsx', async () => {
    await assert.rejects(ct.analizarArchivo(Buffer.from('hola'), catalogo), { status: 400 });
});

const pagos = {
    id: 4, nombre: 'Pagos_Tickets', padres: [], unicas: [{ pk: true, columnas: ['Operacion'] }],
    regla: { documento: 'NroTicket', columnas: ['NroTicket'], montos: ['Soles'] },
    columnas: [col('Operacion', 'int', { nulo: false, identidad: true }), col('NroTicket', 'char', { largo: 20 }), col('Soles', 'money')]
};
const conPagos = new Map([['pagos_tickets', pagos]]);

test('con regla por documento exige sus columnas y el documento', async () => {
    const [a] = await ct.analizarArchivo(await libro({ Pagos_Tickets: [['Operacion', 'NroTicket'], [1, 'T1']] }), conPagos);
    assert.match(a.errores[0].mensaje, /"Soles", necesaria para saber si el documento ya existe/);
    const [b] = await ct.analizarArchivo(await libro({ Pagos_Tickets: [['NroTicket', 'Soles'], [null, 5]] }), conPagos);
    assert.equal(`${b.errores[0].fila}:${b.errores[0].columna}`, '2:NroTicket');
    const libre = new Map([['pagos_tickets', { ...pagos, regla: { ...pagos.regla, permiteVacio: true } }]]);
    const [c] = await ct.analizarArchivo(await libro({ Pagos_Tickets: [['NroTicket', 'Soles'], [null, 5]] }), libre);
    assert.equal(c.estado, 'ok');
});

test('avisa cuando unas hojas ya están en la base y otras no', () => {
    const hojas = [{ hoja: 'Doccab', tabla: 'Doccab' }, { hoja: 'Caja', tabla: 'Caja' }];
    const e = (total, nuevos) => ({ total, nuevos });
    assert.match(ct.avisoMezcla(hojas, { doccab: e(3, 0), caja: e(2, 2) }), /^Doccab ya está en la base, pero Caja tiene registros nuevos/);
    assert.equal(ct.avisoMezcla(hojas, { doccab: e(3, 0), caja: e(2, 0) }), null);
    assert.equal(ct.avisoMezcla(hojas, { doccab: e(3, 3), caja: e(2, 2) }), null);
});
