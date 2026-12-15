/**
 * Store de express-session sobre Azure SQL (tabla dbo.Sesiones_Web, ver sql/setup_sesiones_web.sql).
 * Reemplaza al MemoryStore para que las sesiones sobrevivan a los reinicios del servidor.
 * Recibe getConnection y sql por inyección (db.js en producción, dobles en los tests).
 *
 * Respaldo en memoria: si la tabla no existe (al arrancar, o porque se eliminó después), el store pasa
 * a un MemoryStore y lo avisa en consola, en vez de responder 500 a todas las peticiones. En ese modo
 * las sesiones vuelven a perderse con cada reinicio; reiniciar el servidor tras crear la tabla lo corrige.
 * Un fallo de conexión no activa el respaldo: el error se devuelve y se reintenta en la siguiente petición.
 */
const { Store, MemoryStore } = require('express-session');

const UN_DIA_MS = 24 * 60 * 60 * 1000;
const ERROR_OBJETO_INEXISTENTE = 208; // SQL Server: Invalid object name

class MssqlSessionStore extends Store {
    constructor({ getConnection, sql, ttlMs = UN_DIA_MS, limpiezaMs = 15 * 60 * 1000, ahora = () => Date.now(), log = console } = {}) {
        super();
        if (typeof getConnection !== 'function' || !sql) throw new Error('MssqlSessionStore requiere getConnection y sql');
        this.getConnection = getConnection;
        this.sql = sql;
        this.ttlMs = ttlMs;
        this.ahora = ahora;
        this.log = log;
        this.modo = null;        // null (sin verificar) | 'sql' | 'memoria'
        this.verificando = null;
        this.memoria = null;
        if (limpiezaMs > 0) {
            this.timerLimpieza = setInterval(() => this.limpiar().catch(err => this.log.error('Sesiones_Web: error limpiando vencidas', err.message)), limpiezaMs);
            this.timerLimpieza.unref?.();
        }
        // Verificación temprana para que el aviso salga en los logs del arranque.
        this.asegurarModo().catch(err => this.log.error('Sesiones_Web: no se pudo verificar la tabla al arrancar (se reintentará):', err.message));
    }

    async pool() {
        const pool = await this.getConnection();
        if (!pool) throw new Error('Sin conexión a la base de datos (sesiones)');
        return pool;
    }

    /** Resuelve 'sql' o 'memoria'. Si falla la conexión, rechaza y la próxima llamada vuelve a intentar. */
    asegurarModo() {
        if (this.modo) return Promise.resolve(this.modo);
        if (!this.verificando) {
            this.verificando = (async () => {
                const pool = await this.pool();
                const r = await pool.request().query("SELECT OBJECT_ID('dbo.Sesiones_Web', 'U') AS id");
                if (this.modo) return this.modo;
                if (r.recordset?.[0]?.id == null) this.pasarAMemoria('la tabla dbo.Sesiones_Web no existe');
                else this.modo = 'sql';
                return this.modo;
            })().finally(() => { this.verificando = null; });
        }
        return this.verificando;
    }

    pasarAMemoria(motivo) {
        if (this.modo === 'memoria') return;
        this.modo = 'memoria';
        this.memoria = new MemoryStore();
        this.log.warn(`ADVERTENCIA: ${motivo}. Las sesiones se guardan en memoria y se perderán al reiniciar. `
            + 'Ejecute sql/setup_sesiones_web.sql en la base de la aplicación y reinicie el servidor.');
    }

    /** Fecha de expiración: la de la cookie si existe, si no el TTL por defecto. */
    expiracion(sess) {
        const expires = sess?.cookie?.expires;
        if (expires) {
            const fecha = new Date(expires);
            if (!Number.isNaN(fecha.getTime())) return fecha;
        }
        const maxAge = sess?.cookie?.maxAge;
        return new Date(this.ahora() + (Number.isFinite(maxAge) ? maxAge : this.ttlMs));
    }

    /**
     * Ejecuta la operación en SQL o en memoria según el modo. Si la tabla desaparece en pleno uso
     * (error 208), cambia a memoria y repite la operación ahí.
     */
    operar(metodo, args, enSql, callback, mapear = () => undefined) {
        const enMemoria = () => new Promise((resolve, reject) =>
            this.memoria[metodo](...args, (err, valor) => (err ? reject(err) : resolve(metodo === 'get' ? valor ?? null : valor))));
        (async () => {
            if (await this.asegurarModo() === 'memoria') return enMemoria();
            try {
                return mapear(await enSql());
            } catch (err) {
                if (err?.number !== ERROR_OBJETO_INEXISTENTE) throw err;
                this.pasarAMemoria('la tabla dbo.Sesiones_Web ya no existe');
                return enMemoria();
            }
        })().then(valor => callback?.(null, valor), err => callback?.(err));
    }

    get(sid, callback) {
        this.operar('get', [sid], async () => {
            const pool = await this.pool();
            return pool.request()
                .input('sid', this.sql.NVarChar(255), sid)
                .input('ahora', this.sql.DateTime2, new Date(this.ahora()))
                .query('SELECT sess FROM dbo.Sesiones_Web WHERE sid = @sid AND expira > @ahora');
        }, callback, r => {
            const fila = r.recordset?.[0];
            return fila ? JSON.parse(fila.sess) : null;
        });
    }

    set(sid, sess, callback) {
        this.operar('set', [sid, sess], async () => {
            const pool = await this.pool();
            await pool.request()
                .input('sid', this.sql.NVarChar(255), sid)
                .input('sess', this.sql.NVarChar(this.sql.MAX), JSON.stringify(sess))
                .input('expira', this.sql.DateTime2, this.expiracion(sess))
                .query(`MERGE dbo.Sesiones_Web WITH (HOLDLOCK) AS t
                        USING (SELECT @sid AS sid) AS s ON t.sid = s.sid
                        WHEN MATCHED THEN UPDATE SET sess = @sess, expira = @expira
                        WHEN NOT MATCHED THEN INSERT (sid, sess, expira) VALUES (@sid, @sess, @expira);`);
        }, callback);
    }

    touch(sid, sess, callback) {
        this.operar('touch', [sid, sess], async () => {
            const pool = await this.pool();
            await pool.request()
                .input('sid', this.sql.NVarChar(255), sid)
                .input('expira', this.sql.DateTime2, this.expiracion(sess))
                .query('UPDATE dbo.Sesiones_Web SET expira = @expira WHERE sid = @sid');
        }, callback);
    }

    destroy(sid, callback) {
        this.operar('destroy', [sid], async () => {
            const pool = await this.pool();
            await pool.request()
                .input('sid', this.sql.NVarChar(255), sid)
                .query('DELETE FROM dbo.Sesiones_Web WHERE sid = @sid');
        }, callback);
    }

    async limpiar() {
        if (await this.asegurarModo() !== 'sql') return; // el MemoryStore limpia por su cuenta al leer
        const pool = await this.pool();
        await pool.request()
            .input('ahora', this.sql.DateTime2, new Date(this.ahora()))
            .query('DELETE FROM dbo.Sesiones_Web WHERE expira < @ahora');
    }

    cerrar() {
        clearInterval(this.timerLimpieza);
    }
}

module.exports = { MssqlSessionStore };
