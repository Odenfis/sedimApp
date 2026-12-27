const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const realSql = require('mssql');
const { insumoQueFormaCiclo } = require('../lib/recetas');
const { PREFIJO_07, empresaDePrefijo } = require('../lib/productos');

// Ejecutar los manejadores del módulo sin iniciar el servidor ni conectar a Azure.
const source = fs.readFileSync(path.join(__dirname, '../server.js'), 'utf8');
const inicio = source.indexOf('// Devuelve el producto si el usuario puede ver/editar su receta');
const rutas = source.slice(inicio, source.indexOf('//  MÓDULO: AUDITORÍA', inicio));

async function ejecutar(ruta, { empresas = ['02'], query = {}, params = {}, body = {}, producto, subrecetas = [], fallaInsert = false } = {}) {
    const handlers = {};
    const consultas = [];
    const eventos = [];
    const app = {};
    for (const m of ['get', 'post']) app[m] = (url, ...args) => { handlers[`${m} ${url}`] = args.at(-1); };
    class Request {
        constructor() { this.params = {}; }
        input(n, t, v) { this.params[n] = v; return this; }
        async query(texto) {
            consultas.push({ texto, params: this.params });
            if (/^SELECT CodPro, Nombre, Tipo FROM/.test(texto)) return { recordset: producto ? [producto] : [] };
            if (/SELECT R\.codProd, R\.CodInsumo/.test(texto)) return { recordset: subrecetas };
            if (fallaInsert && /^INSERT/.test(texto)) throw new Error('fallo');
            return { recordset: [] };
        }
    }
    class Transaction {
        async begin() { eventos.push('begin'); }
        async commit() { eventos.push('commit'); }
        async rollback() { eventos.push('rollback'); }
    }
    const res = {
        code: 200, cuerpo: null,
        status(n) { this.code = n; return this; },
        json(x) { this.cuerpo = x; }, send(x) { this.cuerpo = x; }
    };
    const empresaAutorizada = (req, v) => empresas.includes(String(v || '').trim()) || null;
    vm.runInNewContext(rutas, {
        app, console: { error() {} }, isAuthenticated: null, checkRecetas: null, insumoQueFormaCiclo, empresaAutorizada, PREFIJO_07, empresaDePrefijo,
        sql: { ...realSql, Char: realSql.Char, Request, Transaction },
        getConnection: async () => ({ request: () => new Request() }),
        exigirEmpresa: (req, r, v) => empresaAutorizada(req, v) || (r.status(403).json({ message: 'No' }), null)
    });
    await handlers[ruta]({ query, params, body }, res);
    return { code: res.code, cuerpo: res.cuerpo, consultas, eventos };
}

const BUSCAR = 'get /api/recetas/productos/buscar';
const INSUMOS = 'get /api/recetas/insumos/buscar';
const ABRIR = 'get /api/recetas/:codProd';
const GUARDAR = 'post /api/recetas';
const lomo = { CodPro: '070179', Nombre: 'LOMO X PORCION', Tipo: 2 };

test('el buscador trae platos e Insumo - Producto propios; los 07 solo con Cocineria', async () => {
    for (const empresa of ['02', '04', '06']) {
        const { code, consultas } = await ejecutar(BUSCAR, { empresas: [empresa], query: { empresa, q: 'lomo' } });
        assert.equal(code, 200);
        assert.match(consultas[0].texto, /P\.Tipo IN \(2, 3\)/);
        assert.match(consultas[0].texto, empresa === '02'
            ? /AND \(P\.CodPro LIKE @empresa \+ '%' OR \(P\.Tipo = 2 AND P\.CodPro LIKE '07%'\)\)/
            : /AND \(P\.CodPro LIKE @empresa \+ '%'\)/);
        assert.equal(consultas[0].texto.includes('07'), empresa === '02');
        assert.deepEqual({ ...consultas[0].params }, { empresa, q: '%lomo%' });
    }
    assert.equal((await ejecutar(BUSCAR, { query: { empresa: '02', tipo: '2' } })).consultas[0].params.tipo, 2);
    assert.equal('tipo' in (await ejecutar(BUSCAR, { query: { empresa: '02', tipo: '1' } })).consultas[0].params, false);
    assert.equal((await ejecutar(BUSCAR, { query: { empresa: '04' } })).code, 403);
});

test('Mar Picante y Abruzzo solo reciben insumos propios; Cocineria, 02 y 07', async () => {
    for (const empresa of ['04', '06']) {
        const { consultas } = await ejecutar(INSUMOS, { empresas: [empresa], query: { empresa } });
        assert.match(consultas[0].texto, /AND P\.CodPro LIKE @empresa \+ '%'/);
        assert.equal(consultas[0].texto.includes('07'), false);
        assert.equal(consultas[0].params.empresa, empresa);
    }
    const cocineria = await ejecutar(INSUMOS, { query: { empresa: '02' } });
    assert.match(cocineria.consultas[0].texto, /LIKE '02%' OR P\.CodPro LIKE '07%'/);
});

test('abre recetas 07 solo con acceso a Cocineria y rechaza lo que no corresponde', async () => {
    const abrir = (codProd, o) => ejecutar(ABRIR, { params: { codProd }, ...o });
    assert.equal((await abrir('070179', { producto: lomo })).code, 200);
    assert.equal((await abrir('070179', { empresas: ['04', '06'], producto: lomo })).code, 403);
    assert.equal((await abrir('040001', { empresas: ['02'] })).code, 403);
    assert.equal((await abrir('020001', {})).code, 404);
    assert.equal((await abrir('020001', { producto: { Tipo: 1 } })).code, 400);
    assert.equal((await abrir('070001', { producto: { Tipo: 3 } })).code, 400);
});

test('guarda en una transacción y revierte si falla', async () => {
    const body = { codProd: '070179', items: [{ codInsumo: '070001', cantidad: 0.2, unimed: 33 }, { codInsumo: '020003', cantidad: 1, unimed: 1 }] };
    const ok = await ejecutar(GUARDAR, { producto: lomo, body });
    assert.equal(ok.code, 200);
    assert.deepEqual(ok.eventos, ['begin', 'commit']);
    assert.ok(ok.consultas.some(c => /^INSERT INTO Recetas/.test(c.texto) && c.params.ins === '070001'));
    assert.ok(ok.consultas.some(c => /^INSERT INTO Recetas/.test(c.texto) && c.params.ins === '020003'));
    const falla = await ejecutar(GUARDAR, { producto: lomo, body, fallaInsert: true });
    assert.equal(falla.code, 500);
    assert.deepEqual(falla.eventos, ['begin', 'rollback']);
});

test('rechaza sin tocar la receta: sin lista, insumo ajeno o sin código, o ciclo', async () => {
    const casos = [
        { items: undefined },
        { items: [{ codInsumo: '040010', cantidad: 1, unimed: 1 }] },
        { items: [{ cantidad: 1, unimed: 1 }] },
        { items: [{ codInsumo: '070179', cantidad: 1, unimed: 1 }] },
        { items: [{ codInsumo: '070200', cantidad: 1, unimed: 1 }], subrecetas: [{ codProd: '070200    ', CodInsumo: '070179    ' }] }
    ];
    for (const { items, subrecetas } of casos) {
        const r = await ejecutar(GUARDAR, { producto: lomo, subrecetas, body: { codProd: '070179', items } });
        assert.equal(r.code, 400);
        assert.deepEqual(r.eventos, []);
        assert.ok(r.cuerpo.message);
        assert.equal(r.consultas.some(c => /DELETE|INSERT/.test(c.texto)), false);
    }
});

test('guardar exige Cocineria para una 07 y que los insumos sean de la empresa del plato', async () => {
    const guardar = (empresa, codProd, codInsumo, Tipo = 3) => ejecutar(GUARDAR, {
        empresas: [empresa], producto: { Nombre: 'X', Tipo }, body: { codProd, items: [{ codInsumo, cantidad: 1, unimed: 1 }] }
    });
    const casos = [
        ['04', '070179', '070001', 403, 2], ['06', '070179', '070001', 403, 2],
        ['04', '040001', '070001', 400], ['06', '060001', '070001', 400], ['02', '020001', '040010', 400],
        ['04', '040001', '040010     ', 200], ['06', '060001', '060010', 200], ['02', '020001', '070001', 200], ['02', '020001', '020003', 200]
    ];
    for (const [empresa, prod, ins, code, tipo] of casos) {
        const r = await guardar(empresa, prod, ins, tipo);
        assert.equal(r.code, code, `${prod} con ${ins}`);
        assert.deepEqual(r.eventos, code === 200 ? ['begin', 'commit'] : []);
    }
});

test('detecta ciclos indirectos y tolera ciclos ajenos ya existentes', () => {
    const filas = [
        { codProd: 'B', CodInsumo: 'C' }, { codProd: 'C', CodInsumo: 'A ' },
        { codProd: 'X', CodInsumo: 'Y' }, { codProd: 'Y', CodInsumo: 'X' }
    ];
    assert.equal(insumoQueFormaCiclo('A', ['Z', 'B'], filas), 'B');
    assert.equal(insumoQueFormaCiclo('A', ['X', 'Z'], filas), null);
});
