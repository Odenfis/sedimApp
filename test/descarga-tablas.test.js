const test = require('node:test');
const assert = require('node:assert/strict');
const { Writable, Readable } = require('node:stream');
const zlib = require('node:zlib');
const ExcelJS = require('exceljs');
const dt = require('../lib/descarga-tablas');

const catalogo = dt.armarCatalogo(
    [{ id: 1, tabla: 'Doccab', filas: '3', kb: 8 }, { id: 2, tabla: 'usuariosweb', filas: 1, kb: 8 }, { id: 3, tabla: 'Sesiones_Web', filas: 1, kb: 8 },
        { id: 4, tabla: 'Valores', filas: 41, kb: 8 }, { id: 5, tabla: 'Rara]; DROP', filas: 0, kb: 0 }],
    [[1, 'Numero', 'char', 6], [1, 'Total', 'money', 8], [1, 'Fecha', 'smalldatetime', 4], [1, 'Nota', 'varchar', 50], [1, 'Activo', 'bit', 1],
        [2, 'id', 'int', 4], [2, 'password', 'varchar', 100], [3, 'sess', 'nvarchar', -1], [4, 'c_valor', 'char', 20], [5, 'a]b', 'int', 4]]
        .map(([id, nombre, tipo, largo]) => ({ id, nombre, tipo, largo })));
const pedido = x => dt.validarPedido({ tabla: 'doccab', formato: 'csv', columnas: ['Numero', 'Total', 'Fecha', 'Nota', 'Activo'], ...x }, catalogo);
const FILAS = [
    ['00012 ', 10.5, new Date(Date.UTC(2026, 10, 9, 13, 54)), 'a,b "c"\nñ', true],
    ['  01  ', null, null, '', false],
    ['x', -0.0001, new Date(Date.UTC(1900, 0, 1)), '<&>\u0001 _x0041_ 😀', null]
];
function memoria() {
    const partes = [];
    const w = new Writable({ write(c, _, cb) { partes.push(c); cb(); } });
    w.datos = () => Buffer.concat(partes);
    return w;
}

test('nunca ofrece sesiones ni contraseñas, y oculta las claves de Valores', () => {
    assert.equal(catalogo.has('sesiones_web'), false);
    assert.deepEqual(catalogo.get('usuariosweb').columnas.map(c => c.nombre), ['id']);
    assert.throws(() => dt.validarPedido({ tabla: 'usuariosweb', formato: 'csv', columnas: ['password'] }, catalogo), { status: 400 });
    assert.throws(() => dt.validarPedido({ tabla: 'Sesiones_Web', formato: 'csv', columnas: ['sess'] }, catalogo), { status: 404 });
    const v = dt.validarPedido({ tabla: 'Valores', formato: 'csv', columnas: ['c_valor'] }, catalogo);
    assert.match(dt.consulta(v), /NOT LIKE 'Autoriza%'/);
    assert.match(dt.consultaConteo(v), /NOT LIKE 'Autoriza%'/);
});

test('arma el SQL con nombres del catálogo y fechas como parámetros', () => {
    const p = pedido({ columnas: ['TOTAL', 'numero'], fecha: 'fecha', desde: '2026-12-01', hasta: '2026-12-31' });
    assert.equal(dt.consulta(p), 'SELECT [Numero], [Total] FROM dbo.[Doccab] WHERE [Fecha] >= @desde AND [Fecha] < DATEADD(DAY, 1, CAST(@hasta AS datetime2))');
    const rara = dt.validarPedido({ tabla: 'rara]; drop', formato: 'xlsx', columnas: ['a]b'] }, catalogo);
    assert.equal(dt.consulta(rara), 'SELECT [a]]b] FROM dbo.[Rara]]; DROP]');
});

test('rechaza pedidos no válidos', () => {
    for (const x of [{ formato: 'pdf' }, { separador: 'constructor' }, { columnas: [] }, { columnas: ['Nada'] }, { fecha: 'Fecha', desde: '2026-02-30' },
        { fecha: 'Total', desde: '2026-01-01' }, { fecha: 'Fecha', desde: '2026-02-01', hasta: '2026-01-01' }]) {
        assert.throws(() => pedido(x), { status: 400 }, JSON.stringify(x));
    }
});

test('CSV: conserva ceros, escapa y distingue NULL de vacío', async () => {
    const w = memoria(); let n = 0;
    await dt.escribirCsv(Readable.from(FILAS), pedido(), w, x => { n = x; });
    assert.equal(n, 3);
    assert.equal(w.datos().toString('utf8'), '\uFEFFNumero,Total,Fecha,Nota,Activo\r\n'
        + '00012,10.5,2026-11-09 13:54:00,"a,b ""c""\nñ",1\r\n  01,,,"",0\r\nx,-0.0001,1900-01-01 00:00:00,<&>\u0001 _x0041_ 😀,\r\n');
    const pc = memoria();
    await dt.escribirCsv(Readable.from(FILAS.slice(0, 1)), pedido({ separador: 'puntoycoma', columnas: ['Numero', 'Total'] }), pc, null, true);
    assert.equal(zlib.gunzipSync(pc.datos()).toString('utf8'), '\uFEFFNumero;Total\r\n00012;10.5\r\n');
});

test('XLSX: se abre y devuelve los mismos valores', async () => {
    const w = memoria();
    await dt.escribirXlsx(Readable.from(FILAS), pedido({ formato: 'xlsx' }), w);
    const libro = new ExcelJS.Workbook();
    await libro.xlsx.load(w.datos());
    const h = libro.getWorksheet('Doccab');
    assert.equal(h.rowCount, 4);
    assert.deepEqual(h.getRow(1).values.slice(1), ['Numero', 'Total', 'Fecha', 'Nota', 'Activo']);
    assert.equal(h.getCell('A2').value, '00012');
    assert.equal(h.getCell('B2').value, 10.5);
    assert.ok(Math.abs(h.getCell('C2').value - FILAS[0][2]) <= 1);
    assert.equal(h.getCell('D2').value, 'a,b "c"\nñ');
    assert.equal(h.getCell('A3').value, '  01');
    assert.equal(h.getCell('B3').value, null);
    assert.equal(h.getCell('C4').value, '1900-01-01 00:00:00');
    assert.match(h.getCell('D4').value, /^<&> _x/);
});

test('XLSX: letras de columna y corte de textos largos', () => {
    assert.deepEqual([1, 26, 27, 52, 703].map(dt.letra), ['A', 'Z', 'AA', 'AZ', 'AAA']);
    const c = dt.celdaXlsx('a'.repeat(40000), { tipo: 'nvarchar' }, 'A1');
    assert.match(c, /texto cortado/);
});

test('un fallo al leer interrumpe el archivo en ambos formatos', async () => {
    async function* rota() { for (let i = 0; i < 1200; i++) yield FILAS[0]; throw new Error('corte'); }
    await assert.rejects(dt.escribirCsv(rota(), pedido(), memoria()), /corte/);
    await assert.rejects(dt.escribirXlsx(rota(), pedido({ formato: 'xlsx' }), memoria()));
});

test('si quien recibe se detiene, la lectura también', { timeout: 20000 }, async () => {
    for (const formato of ['csv', 'xlsx']) {
        let leidas = 0;
        async function* muchas() { for (; leidas < 400000; leidas++) yield [Math.random().toString(36), Math.random(), FILAS[0][2], Math.random().toString(36), true]; }
        const lento = new Writable({ write() { /* nunca confirma */ } });
        const fin = dt[formato === 'csv' ? 'escribirCsv' : 'escribirXlsx'](muchas(), pedido({ formato }), lento).catch(() => 'cortada');
        await new Promise(r => setTimeout(r, 1500));
        const antes = leidas;
        await new Promise(r => setTimeout(r, 300));
        assert.equal(leidas, antes, `${formato}: sigue leyendo`);
        assert.ok(leidas < 60000, `${formato}: leyó ${leidas}`);
        lento.destroy();
        assert.equal(await fin, 'cortada');
    }
});
