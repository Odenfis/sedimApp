const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const sql = require('mssql');

// Ejecutar los manejadores del módulo sin iniciar el servidor ni conectar a Azure.
const source = fs.readFileSync(path.join(__dirname, '../server.js'), 'utf8');
const routes = source.slice(source.indexOf("app.get('/api/productos/buscar'"), source.indexOf('function buildInsumosQuery'));

async function ejecutar(ruta, { stock, filas = 1, acceso = true, body = {} } = {}) {
    const handlers = {};
    const consultas = [];
    const app = {};
    for (const metodo of ['get', 'post', 'delete']) {
        app[metodo] = (url, ...args) => { handlers[metodo + ' ' + url] = args.at(-1); };
    }
    const pool = {
        request() {
            const params = {};
            return {
                input(nombre, tipo, valor) { params[nombre] = valor; return this; },
                async query(texto) {
                    consultas.push({ texto, params });
                    return { recordset: [], rowsAffected: [filas] };
                }
            };
        }
    };
    const res = {
        code: 200,
        status(n) { this.code = n; return this; },
        json() {}, send() {}
    };
    vm.runInNewContext(routes, {
        app, sql, console, isAuthenticated: null, checkOperaciones: null,
        getConnection: async () => pool, empresaDeProducto: async () => '04',
        exigirEmpresa: (req, res, empresa) => {
            if (acceso && empresa === '04') return true;
            res.status(403);
            return false;
        }
    });
    await handlers[ruta]({ params: { id: '042281' }, query: { stock, empresa: '04' }, body: { CodPro: '042281', ...body } }, res);
    return { code: res.code, consultas };
}

const baja = 'delete /api/productos/:id';
test('baja lógica condicionada al saldo confirmado, sin borrar la fila ni ajustar existencias', async () => {
    for (const stock of ['14.25', '-59', '0']) {
        const { code, consultas } = await ejecutar(baja, { stock });
        assert.equal(code, 200);
        assert.equal(consultas.length, 1);
        const { texto, params } = consultas[0];
        assert.match(texto, /UPDATE Productos SET Eliminado = 1\s+WHERE CodPro = @id AND Eliminado = 0 AND COALESCE\(Stock, 0\) = @stock/);
        assert.deepEqual(params, { id: '042281', stock: Number(stock) });
    }
});

test('rechaza bajas sin saldo, de otra empresa o con ficha desactualizada', async () => {
    for (const stock of [undefined, '', 'abc']) {
        assert.deepEqual(await ejecutar(baja, { stock }), { code: 400, consultas: [] });
    }
    assert.deepEqual(await ejecutar(baja, { stock: '0', acceso: false }), { code: 403, consultas: [] });
    assert.equal((await ejecutar(baja, { stock: '0', filas: 0 })).code, 409);
});

test('lista y detalle solo consultan productos activos', async () => {
    const lista = await ejecutar('get /api/productos/buscar');
    assert.match(lista.consultas[0].texto, /P.Eliminado = 0/);
    assert.equal(lista.consultas[0].params.empresaLike, '04%');
    const detalle = await ejecutar('get /api/productos/:id');
    assert.match(detalle.consultas[0].texto, /CodPro = @id AND Eliminado = 0/);
    assert.equal(detalle.code, 404);
});

test('edición conserva campos ajenos al formulario y respeta temperatura máxima y empresa', async () => {
    const ruta = 'post /api/productos';
    const body = { TemMax: 8, TemMin: -2, Stock: 0, Minimo: 0, RegSanit: '' };
    const { code, consultas } = await ejecutar(ruta, { body });
    assert.equal(code, 200);
    const { texto, params } = consultas.at(-1);
    assert.doesNotMatch(texto, /Stock|Minimo|RegSanit/i);
    assert.match(texto, /WHERE CodPro=@cod AND Eliminado = 0/);
    assert.equal(params.tem, 8);
    assert.equal(params.tmi, -2);
    assert.equal((await ejecutar(ruta, { body, filas: 0 })).code, 404);
    assert.deepEqual(await ejecutar(ruta, { body: { CodPro: '062281' } }), { code: 403, consultas: [] });
});
