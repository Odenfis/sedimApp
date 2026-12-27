const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const sql = require('mssql');
const productos = require('../lib/productos');

// Ejecutar los manejadores del módulo sin iniciar el servidor ni conectar a Azure.
const source = fs.readFileSync(path.join(__dirname, '../server.js'), 'utf8');
const routes = source.slice(source.indexOf('const SQL_07_VISIBLE'), source.indexOf('function buildInsumosQuery'));

async function ejecutar(ruta, { stock, filas = 1, acceso = true, body = {}, id = '042281', empresa = '04', query = {}, actual = { Tipo: 1, EnRecetas: 0, InsumosReceta: 0 } } = {}) {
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
                    return { recordset: /AS InsumosReceta/.test(texto) && actual ? [actual] : [], rowsAffected: [filas] };
                }
            };
        }
    };
    const res = {
        code: 200,
        status(n) { this.code = n; return this; },
        json(x) { this.cuerpo = x; }, send() {}
    };
    vm.runInNewContext(routes, {
        app, sql, console, ...productos, isAuthenticated: null, checkOperaciones: null,
        getConnection: async () => pool, empresaDeProducto: async () => id.slice(0, 2),
        exigirEmpresa: (req, res, pedida) => {
            if (acceso && pedida === empresa) return true;
            res.status(403);
            return false;
        }
    });
    await handlers[ruta]({ params: { id }, query: { stock, empresa, ...query }, body: { CodPro: id, Tipo: 1, costoEditado: false, precioEditado: false, comisionEditada: false, ...body } }, res);
    return { code: res.code, consultas, cuerpo: res.cuerpo };
}

const sinConsultas = (r, code) => { assert.equal(r.code, code); assert.equal(r.consultas.length, 0); };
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
        sinConsultas(await ejecutar(baja, { stock }), 400);
    }
    sinConsultas(await ejecutar(baja, { stock: '0', acceso: false }), 403);
    assert.equal((await ejecutar(baja, { stock: '0', filas: 0 })).code, 409);
});

test('lista y detalle solo consultan productos activos', async () => {
    const lista = await ejecutar('get /api/productos/buscar');
    assert.match(lista.consultas[0].texto, /P\.Eliminado = 0/);
    assert.equal(lista.consultas[0].params.empresaLike, '04%');
    const detalle = await ejecutar('get /api/productos/:id');
    assert.match(detalle.consultas[0].texto, /CodPro = @id AND P\.Eliminado = 0/);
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
    sinConsultas(await ejecutar(ruta, { body: { CodPro: '062281' } }), 403);
});

const guardar = 'post /api/productos';
const de07 = { id: '070179', empresa: '02' };

test('Cocineria ve 02 y los 07 de tipo 1 y 2; las demás solo lo suyo', async () => {
    const buscar = 'get /api/productos/buscar';
    const coc = (await ejecutar(buscar, { empresa: '02', query: { tipo: '2' } })).consultas[0];
    assert.match(coc.texto, /AND \(P\.CodPro LIKE @empresaLike OR \(P\.Tipo IN \(1, 2\) AND P\.CodPro LIKE '07%'\)\)/);
    assert.equal(coc.params.tipo, 2);
    for (const empresa of ['04', '06']) {
        const { texto, params } = (await ejecutar(buscar, { empresa, query: { tipo: 'x' } })).consultas[0];
        assert.doesNotMatch(texto, /07/);
        assert.equal('tipo' in params, false);
    }
});

test('los 07 se abren, editan y dan de baja solo con acceso a Cocineria y solo tipos 1 y 2', async () => {
    const filtro = /CodPro NOT LIKE '07%' OR (P\.)?Tipo IN \(1, 2\)/;
    for (const ruta of ['get /api/productos/:id', guardar, baja]) {
        const r = await ejecutar(ruta, { ...de07, stock: '0' });
        assert.notEqual(r.code, 403);
        assert.match(r.consultas[0].texto, filtro);
        sinConsultas(await ejecutar(ruta, { ...de07, empresa: '04', stock: '0' }), 403);
    }
    assert.equal((await ejecutar(guardar, { ...de07, actual: null })).code, 404);
});

test('no se crean productos 07; los nuevos de Cocineria llevan 02', async () => {
    sinConsultas(await ejecutar(guardar, { ...de07, body: { isNew: true } }), 400);
    const alta = await ejecutar(guardar, { id: '021564', empresa: '02', body: { isNew: true, CosReal: '0.161', Costo: '0.14' } });
    assert.equal(alta.code, 200);
    assert.match(alta.consultas.at(-1).texto, /INSERT INTO Productos/);
    assert.equal(alta.consultas.at(-1).params.cos, 0.161);
});

test('costo, precio y comisión solo se graban si el usuario los cambió', async () => {
    const sin = (await ejecutar(guardar, { body: { Nombre: 'X', Costo: 1, CosReal: 1 } })).consultas.at(-1);
    assert.doesNotMatch(sin.texto, /Costo|CosReal|Pventa|Comision/);
    const con = (await ejecutar(guardar, { body: { costoEditado: true, Costo: 8.47, CosReal: '10' } })).consultas.at(-1);
    assert.match(con.texto, /Costo=@cos, CosReal=@cre\s+WHERE/);
    assert.deepEqual([con.params.cos, con.params.cre], [10, 10]);
    const plato = await ejecutar(guardar, {
        actual: { Tipo: 3, EnRecetas: 0, InsumosReceta: 5 }, body: { Tipo: 3, costoEditado: true, Costo: '8.47', CosReal: '10' }
    });
    assert.deepEqual([plato.consultas.at(-1).params.cos, plato.consultas.at(-1).params.cre], [8.47, 10]);
    sinConsultas(await ejecutar(guardar, { body: { costoEditado: true, CosReal: '-1' } }), 400);
    sinConsultas(await ejecutar(guardar, { body: { costoEditado: undefined } }), 409);
});

test('rechaza cambios de tipo que dejan una receta inválida', async () => {
    const casos = [
        [{ Tipo: 1, EnRecetas: 3, InsumosReceta: 0 }, 3, 409], [{ Tipo: 1, EnRecetas: 3, InsumosReceta: 0 }, 2, 200],
        [{ Tipo: 2, EnRecetas: 0, InsumosReceta: 4 }, 1, 409], [{ Tipo: 2, EnRecetas: 0, InsumosReceta: 4 }, 3, 200],
        [{ Tipo: 1, EnRecetas: 0, InsumosReceta: 4 }, 1, 200], [{ Tipo: 1, EnRecetas: 0, InsumosReceta: 0 }, 9, 409]
    ];
    for (const [actual, Tipo, code] of casos) assert.equal((await ejecutar(guardar, { actual, body: { Tipo } })).code, code);
    assert.equal((await ejecutar(guardar, { ...de07, body: { Tipo: 3 } })).code, 409);
});
