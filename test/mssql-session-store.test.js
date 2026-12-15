const test = require('node:test');
const assert = require('node:assert/strict');
const { promisify } = require('node:util');
const { MssqlSessionStore } = require('../lib/mssql-session-store');

/** Doble de mssql: guarda las filas en un Map e interpreta las consultas del store. */
function crearBaseFalsa({ tablaExiste = true } = {}) {
    const filas = new Map();
    const estado = { tablaExiste, consultas: 0 };
    const sql = { NVarChar: () => 'nvarchar', DateTime2: 'datetime2', MAX: 'max' };
    const pool = {
        request() {
            const p = {};
            return {
                input(nombre, _tipo, valor) { p[nombre] = valor; return this; },
                async query(texto) {
                    estado.consultas++;
                    if (texto.startsWith("SELECT OBJECT_ID")) return { recordset: [{ id: estado.tablaExiste ? 12345 : null }] };
                    if (!estado.tablaExiste) {
                        const e = new Error("Invalid object name 'dbo.Sesiones_Web'."); e.number = 208; throw e;
                    }
                    if (texto.startsWith('SELECT sess')) {
                        const f = filas.get(p.sid);
                        return { recordset: f && f.expira > p.ahora ? [{ sess: f.sess }] : [] };
                    }
                    if (texto.startsWith('MERGE')) { filas.set(p.sid, { sess: p.sess, expira: p.expira }); return {}; }
                    if (texto.startsWith('UPDATE')) { const f = filas.get(p.sid); if (f) f.expira = p.expira; return {}; }
                    if (texto.startsWith('DELETE FROM dbo.Sesiones_Web WHERE sid')) { filas.delete(p.sid); return {}; }
                    if (texto.startsWith('DELETE FROM dbo.Sesiones_Web WHERE expira')) {
                        for (const [sid, f] of filas) if (f.expira < p.ahora) filas.delete(sid);
                        return {};
                    }
                    throw new Error(`Consulta no esperada: ${texto}`);
                }
            };
        }
    };
    return { filas, sql, estado, getConnection: async () => pool };
}

/** Log que guarda los avisos en vez de imprimirlos. */
function crearLog() {
    const avisos = [];
    return { avisos, warn: m => avisos.push(m), error: m => avisos.push(m) };
}

function crearStore(base, opciones = {}) {
    const store = new MssqlSessionStore({ getConnection: base.getConnection, sql: base.sql, limpiezaMs: 0, log: crearLog(), ...opciones });
    return {
        store,
        get: promisify(store.get.bind(store)),
        set: promisify(store.set.bind(store)),
        touch: promisify(store.touch.bind(store)),
        destroy: promisify(store.destroy.bind(store))
    };
}

const futuro = () => new Date(Date.now() + 60 * 60 * 1000).toISOString();

test('set y get devuelven la misma sesión', async () => {
    const base = crearBaseFalsa();
    const s = crearStore(base);
    const sess = { cookie: { expires: futuro(), maxAge: 3600000 }, user: { id: 7, usuario: 'ana' } };
    await s.set('abc', sess);
    assert.deepEqual(await s.get('abc'), sess);
    assert.equal(await s.get('no-existe'), null);
});

test('una sesión vencida no se devuelve', async () => {
    const base = crearBaseFalsa();
    const s = crearStore(base);
    await s.set('viejo', { cookie: { expires: new Date(Date.now() - 1000).toISOString() }, user: { id: 1 } });
    assert.equal(await s.get('viejo'), null);
});

test('sin cookie.expires usa el maxAge o el TTL por defecto', () => {
    const base = crearBaseFalsa();
    const { store } = crearStore(base, { ttlMs: 5000, ahora: () => 1_000_000 });
    assert.equal(store.expiracion({ cookie: { maxAge: 2000 } }).getTime(), 1_002_000);
    assert.equal(store.expiracion({}).getTime(), 1_005_000);
});

test('touch solo actualiza la expiración', async () => {
    const base = crearBaseFalsa();
    const s = crearStore(base);
    const sess = { cookie: { expires: futuro() }, user: { id: 2 } };
    await s.set('t1', sess);
    const nueva = new Date(Date.now() + 8 * 60 * 60 * 1000);
    await s.touch('t1', { cookie: { expires: nueva.toISOString() }, user: { id: 999 } });
    const fila = base.filas.get('t1');
    assert.equal(fila.expira.getTime(), nueva.getTime());
    assert.deepEqual(JSON.parse(fila.sess).user, { id: 2 });
});

test('destroy borra la sesión', async () => {
    const base = crearBaseFalsa();
    const s = crearStore(base);
    await s.set('d1', { cookie: { expires: futuro() } });
    await s.destroy('d1');
    assert.equal(base.filas.has('d1'), false);
    assert.equal(await s.get('d1'), null);
});

test('limpiar elimina solo las vencidas', async () => {
    const base = crearBaseFalsa();
    const s = crearStore(base);
    await s.set('vigente', { cookie: { expires: futuro() } });
    await s.set('vencida', { cookie: { expires: new Date(Date.now() - 1000).toISOString() } });
    await s.store.limpiar();
    assert.deepEqual([...base.filas.keys()], ['vigente']);
});

test('sin conexión el error llega al callback sin lanzar', async () => {
    const store = new MssqlSessionStore({ getConnection: async () => undefined, sql: crearBaseFalsa().sql, limpiezaMs: 0, log: crearLog() });
    await assert.rejects(promisify(store.get.bind(store))('x'), /Sin conexión/);
    await assert.rejects(promisify(store.set.bind(store))('x', {}), /Sin conexión/);
});

test('la limpieza periódica no bloquea la salida del proceso', () => {
    const base = crearBaseFalsa();
    const store = new MssqlSessionStore({ getConnection: base.getConnection, sql: base.sql, limpiezaMs: 60_000, log: crearLog() });
    assert.equal(store.timerLimpieza.hasRef(), false);
    store.cerrar();
});

test('sin la tabla al arrancar usa sesiones en memoria y lo avisa', async () => {
    const base = crearBaseFalsa({ tablaExiste: false });
    const log = crearLog();
    const s = crearStore(base, { log });
    const sess = { cookie: { expires: futuro() }, user: { id: 3 } };
    await s.set('m1', sess);
    assert.deepEqual((await s.get('m1')).user, { id: 3 });
    await s.touch('m1', sess);
    await s.destroy('m1');
    assert.equal(await s.get('m1'), null);
    assert.equal(s.store.modo, 'memoria');
    assert.equal(base.filas.size, 0);
    assert.equal(log.avisos.filter(a => /sql\/setup_sesiones_web\.sql/.test(a)).length, 1, 'un solo aviso');
    await s.store.limpiar(); // no consulta SQL en modo memoria
    assert.equal(base.estado.consultas, 1, 'solo la verificación de la tabla');
});

test('si la tabla desaparece en uso pasa a memoria sin devolver error', async () => {
    const base = crearBaseFalsa();
    const log = crearLog();
    const s = crearStore(base, { log });
    await s.set('a', { cookie: { expires: futuro() }, user: { id: 1 } });
    base.estado.tablaExiste = false;
    await s.set('b', { cookie: { expires: futuro() }, user: { id: 2 } });
    assert.deepEqual((await s.get('b')).user, { id: 2 });
    assert.equal(s.store.modo, 'memoria');
    assert.equal(log.avisos.length, 1);
});

test('un fallo de conexión no activa la memoria y se reintenta', async () => {
    const base = crearBaseFalsa();
    let conectado = false;
    const log = crearLog();
    const store = new MssqlSessionStore({ getConnection: async () => (conectado ? base.getConnection() : undefined), sql: base.sql, limpiezaMs: 0, log });
    const get = promisify(store.get.bind(store));
    await assert.rejects(get('x'), /Sin conexión/);
    assert.equal(store.modo, null);
    conectado = true;
    assert.equal(await get('x'), null);
    assert.equal(store.modo, 'sql');
});
