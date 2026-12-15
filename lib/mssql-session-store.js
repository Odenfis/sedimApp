/**
 * Store de express-session sobre Azure SQL (tabla dbo.Sesiones_Web, ver sql/setup_sesiones_web.sql).
 * Reemplaza al MemoryStore para que las sesiones sobrevivan a los reinicios del servidor.
 * Recibe getConnection y sql por inyección (db.js en producción, dobles en los tests).
 */
const { Store } = require('express-session');

const UN_DIA_MS = 24 * 60 * 60 * 1000;

class MssqlSessionStore extends Store {
    constructor({ getConnection, sql, ttlMs = UN_DIA_MS, limpiezaMs = 15 * 60 * 1000, ahora = () => Date.now() } = {}) {
        super();
        if (typeof getConnection !== 'function' || !sql) throw new Error('MssqlSessionStore requiere getConnection y sql');
        this.getConnection = getConnection;
        this.sql = sql;
        this.ttlMs = ttlMs;
        this.ahora = ahora;
        if (limpiezaMs > 0) {
            this.timerLimpieza = setInterval(() => this.limpiar().catch(err => console.error('Sesiones_Web: error limpiando vencidas', err.message)), limpiezaMs);
            this.timerLimpieza.unref?.();
        }
    }

    async pool() {
        const pool = await this.getConnection();
        if (!pool) throw new Error('Sin conexión a la base de datos (sesiones)');
        return pool;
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

    ejecutar(promesa, callback, mapear = () => undefined) {
        promesa.then(r => callback?.(null, mapear(r)), err => callback?.(err));
    }

    get(sid, callback) {
        this.ejecutar((async () => {
            const pool = await this.pool();
            const r = await pool.request()
                .input('sid', this.sql.NVarChar(255), sid)
                .input('ahora', this.sql.DateTime2, new Date(this.ahora()))
                .query('SELECT sess FROM dbo.Sesiones_Web WHERE sid = @sid AND expira > @ahora');
            const fila = r.recordset?.[0];
            return fila ? JSON.parse(fila.sess) : null;
        })(), callback, valor => valor);
    }

    set(sid, sess, callback) {
        this.ejecutar((async () => {
            const pool = await this.pool();
            await pool.request()
                .input('sid', this.sql.NVarChar(255), sid)
                .input('sess', this.sql.NVarChar(this.sql.MAX), JSON.stringify(sess))
                .input('expira', this.sql.DateTime2, this.expiracion(sess))
                .query(`MERGE dbo.Sesiones_Web WITH (HOLDLOCK) AS t
                        USING (SELECT @sid AS sid) AS s ON t.sid = s.sid
                        WHEN MATCHED THEN UPDATE SET sess = @sess, expira = @expira
                        WHEN NOT MATCHED THEN INSERT (sid, sess, expira) VALUES (@sid, @sess, @expira);`);
        })(), callback);
    }

    touch(sid, sess, callback) {
        this.ejecutar((async () => {
            const pool = await this.pool();
            await pool.request()
                .input('sid', this.sql.NVarChar(255), sid)
                .input('expira', this.sql.DateTime2, this.expiracion(sess))
                .query('UPDATE dbo.Sesiones_Web SET expira = @expira WHERE sid = @sid');
        })(), callback);
    }

    destroy(sid, callback) {
        this.ejecutar((async () => {
            const pool = await this.pool();
            await pool.request()
                .input('sid', this.sql.NVarChar(255), sid)
                .query('DELETE FROM dbo.Sesiones_Web WHERE sid = @sid');
        })(), callback);
    }

    async limpiar() {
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
