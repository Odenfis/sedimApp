const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const realSql = require('mssql');
const { insumoQueFormaCiclo } = require('../lib/recetas');

// Ejecutar los manejadores del módulo sin iniciar el servidor ni conectar a Azure.
const source = fs.readFileSync(path.join(__dirname, '../server.js'), 'utf8');
const inicio = source.indexOf('const RECETAS_PREFIJO_COMPARTIDO');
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
        app, console: { error() {} }, isAuthenticated: null, checkRecetas: null, insumoQueFormaCiclo, empresaAutorizada,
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

test('el buscador trae platos de la empresa e Insumo - Producto propios y compartidos', async () => {
    for (const empresa of ['02', '04', '06']) {
        const { code, consultas } = await ejecutar(BUSCAR, { empresas: [empresa], query: { empresa, q: 'lomo' } });
        assert.equal(code, 200);
        assert.match(consultas[0].texto, /P\.Tipo IN \(2, 3\)/);
        assert.match(consultas[0].texto, /P\.CodPro LIKE @empresa \+ '%' OR \(P\.Tipo = 2 AND P\.CodPro LIKE @compartido/);
        assert.deepEqual({ ...consultas[0].params }, { empresa, compartido: '07', q: '%lomo%' });
    }
    assert.equal((await ejecutar(BUSCAR, { query: { empresa: '02', tipo: '2' } })).consultas[0].params.tipo, 2);
    assert.equal('tipo' in (await ejecutar(BUSCAR, { query: { empresa: '02', tipo: '1' } })).consultas[0].params, false);
    assert.equal((await ejecutar(BUSCAR, { query: { empresa: '04' } })).code, 403);
});

test('Mar Picante y Abruzzo reciben los tipo 2 compartidos; una receta 07 solo ofrece insumos 07', async () => {
    const mp = await ejecutar(INSUMOS, { empresas: ['04'], query: { empresa: '04', producto: '040001' } });
    assert.match(mp.consultas[0].texto, /LIKE @empresa \+ '%' OR \(P\.Tipo = 2 AND P\.CodPro LIKE '07%'\)/);
    const compartida = await ejecutar(INSUMOS, { empresas: ['04'], query: { empresa: '04', producto: '070179' } });
    assert.match(compartida.consultas[0].texto, /AND P\.CodPro LIKE '07%'/);
    assert.equal('empresa' in compartida.consultas[0].params, false);
});

test('abre recetas 07 desde cualquiera de las tres empresas y rechaza lo que no corresponde', async () => {
    const abrir = (codProd, o) => ejecutar(ABRIR, { params: { codProd }, ...o });
    for (const e of ['02', '04', '06']) assert.equal((await abrir('070179', { empresas: [e], producto: lomo })).code, 200);
    assert.equal((await abrir('070179', { empresas: [], producto: lomo })).code, 403);
    assert.equal((await abrir('040001', { empresas: ['02'] })).code, 403);
    assert.equal((await abrir('020001', {})).code, 404);
    assert.equal((await abrir('020001', { producto: { Tipo: 1 } })).code, 400);
    assert.equal((await abrir('070001', { producto: { Tipo: 3 } })).code, 400);
});

test('guarda en una transacción y revierte si falla', async () => {
    const body = { codProd: '070179', items: [{ codInsumo: '070001', cantidad: 0.2, unimed: 33 }] };
    const ok = await ejecutar(GUARDAR, { empresas: ['06'], producto: lomo, body });
    assert.equal(ok.code, 200);
    assert.deepEqual(ok.eventos, ['begin', 'commit']);
    assert.ok(ok.consultas.some(c => /^INSERT INTO Recetas/.test(c.texto) && c.params.ins === '070001'));
    const falla = await ejecutar(GUARDAR, { producto: lomo, body, fallaInsert: true });
    assert.equal(falla.code, 500);
    assert.deepEqual(falla.eventos, ['begin', 'rollback']);
});

test('rechaza sin tocar la receta: sin lista, insumo ajeno en una 07, o ciclo', async () => {
    const casos = [
        { items: undefined },
        { items: [{ codInsumo: '040010', cantidad: 1, unimed: 1 }] },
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

test('detecta ciclos indirectos y tolera ciclos ajenos ya existentes', () => {
    const filas = [
        { codProd: 'B', CodInsumo: 'C' }, { codProd: 'C', CodInsumo: 'A ' },
        { codProd: 'X', CodInsumo: 'Y' }, { codProd: 'Y', CodInsumo: 'X' }
    ];
    assert.equal(insumoQueFormaCiclo('A', ['Z', 'B'], filas), 'B');
    assert.equal(insumoQueFormaCiclo('A', ['X', 'Z'], filas), null);
});
