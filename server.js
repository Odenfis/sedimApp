const express = require('express');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const path = require('path');
const fs = require('fs');
const ExcelJS = require('exceljs');
const { getConnection, sql } = require('./db');
const {
    normalizeReport, createCharts, createExcelBuffer, createPdfBuffer, reportFilename, etiquetaTipoCobro
} = require('./lib/ventas-estadistica-report');
const bancoComparativo = require('./lib/cargos-banco-comparativo-report');
const { resolveComparativoEmpresa, displayComparativoEmpresa } = require('./lib/cargos-banco-comparativo-scope');
const { isCargoDetalleMes } = require('./lib/cargo-resultado-validation');
const {
    firmarAccessToken, firmarRefreshToken,
    verificarAccessToken, verificarRefreshToken, AlmacenRefreshTokens
} = require('./lib/auth-jwt');
const { parseOffsetCliente, metadatosTimezone, etiquetaUtc } = require('./lib/timezone');
const { crearLimitador } = require('./lib/rate-limiter');
const { MssqlSessionStore } = require('./lib/mssql-session-store');
const cargaTablas = require('./lib/carga-tablas');
const descargaTablas = require('./lib/descarga-tablas');
const { randomUUID } = require('crypto');
const { insumoQueFormaCiclo } = require('./lib/recetas');
const { PREFIJO_07, empresaDePrefijo, esInsumo, rechazoCambioTipo } = require('./lib/productos');

const app = express();
const PORT = process.env.PORT || 3000;

// Render sirve detrás de un proxy inverso: permite a Express leer la IP real
// del cliente (X-Forwarded-For). Solo afecta a req.ip (rate limiting);
// la sesión web por cookies no cambia.
if (process.env.NODE_ENV === 'production' || process.env.RENDER) {
    app.set('trust proxy', 1);
}

app.use(express.json());
app.use(express.static('public'));
// Sesiones en Azure SQL (dbo.Sesiones_Web): sobreviven a reinicios y despliegues.
// rolling: cada petición renueva la cookie, así que maxAge cuenta horas de inactividad.
if (!process.env.SESSION_SECRET) {
    console.warn('ADVERTENCIA: SESSION_SECRET no está definido; se usa un valor por defecto inseguro.');
}
app.use(session({
    store: new MssqlSessionStore({ getConnection, sql }),
    secret: process.env.SESSION_SECRET || 'secret',
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: { secure: false, httpOnly: true, sameSite: 'lax', maxAge: 1000 * 60 * 60 * 8 }
}));

// ==========================================
//  AUTENTICACIÓN HÍBRIDA (SESIÓN WEB + JWT MÓVIL)
//  - La web sigue usando cookies de sesión (express-session).
//  - La móvil puede usar header: Authorization: Bearer <accessToken>
// ==========================================
const refreshTokens = new AlmacenRefreshTokens({ maxPorUsuario: 5 });

// Límite de velocidad para endpoints de autenticación (anti fuerza bruta)
const limitarLogin = crearLimitador({ ventanaMs: 15 * 60 * 1000, max: 10 });
const limitarRefresh = crearLimitador({ ventanaMs: 15 * 60 * 1000, max: 60 });

/**
 * Extrae el usuario de un header Authorization: Bearer <token> (si existe y es válido).
 */
function obtenerUsuarioToken(req) {
    const header = req.headers['authorization'] || '';
    if (!header.startsWith('Bearer ')) return null;
    const payload = verificarAccessToken(header.slice(7).trim());
    return payload?.user || null;
}

/**
 * Usuario de la petición: sesión web primero, luego token Bearer.
 * Unifica los 38 accesos que antes leían req.session.user directamente.
 */
function usuarioActual(req) {
    if (req.session?.user) return req.session.user;
    if (req.usuarioToken) return req.usuarioToken;
    req.usuarioToken = obtenerUsuarioToken(req);
    return req.usuarioToken;
}

function isAuthenticated(req, res, next) {
    if (req.session.user) return next();
    if (req.usuarioToken || obtenerUsuarioToken(req)) return next();
    res.status(401).json({ message: 'No autorizado' });
}

function normalizarRol(rol) {
    return String(rol || '').trim().toLocaleLowerCase('es-PE');
}

function esAdministrador(user) {
    return normalizarRol(user?.rol) === 'administrador';
}

function tienePermiso(req, permiso) {
    return Boolean(usuarioActual(req) && usuarioActual(req).permisos?.includes(permiso));
}

function requierePermiso(permiso) {
    return (req, res, next) => {
        if (tienePermiso(req, permiso)) return next();
        res.status(403).json({ message: 'Sin permisos' });
    };
}

// NEW: Mobile Admin Check (usado en endpoints móviles)
function isMobileAdmin(user) {
    const rolNormalizado = String(user?.rol || '').trim().toLowerCase('es-PE');
    return rolNormalizado === 'administrador';
}

function empresaAutorizada(req, valor, campo) {
    const empresas = usuarioActual(req)?.empresas || [];
    return empresas.find(empresa => String(empresa[campo]).trim() === String(valor || '').trim()) || null;
}

function exigirEmpresa(req, res, valor, campo) {
    const empresa = empresaAutorizada(req, valor, campo);
    if (empresa) return empresa;
    res.status(403).json({ message: 'No tiene acceso a la empresa solicitada' });
    return null;
}

async function empresaDeProducto(codigo) {
    const pool = await getConnection();
    const result = await pool.request().input('codigo', sql.Char(10), codigo)
        .query("SELECT TOP 1 LEFT(CodPro, 2) AS codigo_producto FROM Productos WHERE CodPro = @codigo");
    return result.recordset[0]?.codigo_producto || null;
}

app.get('/', (req, res) => res.redirect('/login.html'));

// ==========================================
//  LOGIN Y SESIÓN
// ==========================================
app.post('/api/login', limitarLogin, async (req, res) => {
    const { usuario, password } = req.body;
    try {
        const pool = await getConnection();
        const result = await pool.request().input('usuario', sql.NVarChar, usuario)
            .query('SELECT u.*, r.nombre as rol_nombre FROM usuariosweb u LEFT JOIN Roles r ON u.rol_id = r.id WHERE u.usuario = @usuario');

        if (result.recordset.length === 0) return res.status(400).json({ message: 'Usuario no encontrado' });
        const user = result.recordset[0];
        const validPassword = await bcrypt.compare(password, user.password);
        if (!validPassword) return res.status(400).json({ message: 'Contraseña incorrecta' });

        const permisosResult = await pool.request().input('rol_id', sql.Int, user.rol_id)
            .query('SELECT m.clave FROM Roles_Permisos rp JOIN Modulos m ON rp.modulo_id = m.id WHERE rp.rol_id = @rol_id');

        const rol = user.rol_nombre;
        const empresasResult = await pool.request().input('usuario_id', sql.Int, user.id)
            .input('es_admin', sql.Bit, normalizarRol(rol) === 'administrador')
            .query(`SELECT ea.id, ea.tabla200_numero, ea.codigo_producto, ea.nombre_ventas, ea.nombre_visible
                    FROM dbo.Empresas_Acceso ea
                    WHERE ea.activo = 1 AND (@es_admin = 1 OR EXISTS (
                        SELECT 1 FROM dbo.Usuarios_Empresas ue
                        WHERE ue.usuario_id = @usuario_id AND ue.empresa_id = ea.id AND ue.activo = 1
                    ))
                    ORDER BY ea.tabla200_numero`);

        if (!esAdministrador({ rol }) && empresasResult.recordset.length === 0) {
            return res.status(403).json({ message: 'Usuario sin empresas activas asignadas' });
        }

        const sesionUsuario = {
            id: user.id, usuario: user.usuario, nombre: user.nombre,
            rol, permisos: permisosResult.recordset.map(row => row.clave), empresas: empresasResult.recordset
        };
        req.session.user = sesionUsuario;

        // JWT para la app móvil (la web ignora estos campos)
        const accessToken = firmarAccessToken(sesionUsuario);
        const refresh = firmarRefreshToken(sesionUsuario);
        refreshTokens.registrar(user.id, refresh.jti, refresh.expiraEn);

        req.session.save(() => res.json({
            message: 'Login exitoso',
            user: sesionUsuario,
            accessToken,
            refreshToken: refresh.token,
            tokenType: 'Bearer',
            expiresIn: 24 * 60 * 60
        }));
    } catch (error) { res.status(500).send(error.message); }
});

// ==========================================
//  REFRESH TOKEN (MÓVIL)
//  Intercambia un refreshToken válido por un nuevo accessToken.
// ==========================================
app.post('/api/token/refresh', limitarRefresh, async (req, res) => {
    const { refreshToken } = req.body || {};
    if (!refreshToken) return res.status(400).json({ message: 'refreshToken requerido' });

    const payload = verificarRefreshToken(refreshToken);
    if (!payload) return res.status(401).json({ message: 'Refresh token inválido o expirado' });

    // El jti debe estar registrado (no revocado) y vigente
    if (!refreshTokens.validar(payload.sub, payload.jti)) {
        return res.status(401).json({ message: 'Refresh token revocado' });
    }

    // Reconsultar datos vigentes del usuario (permisos/empresas actualizados)
    try {
        const pool = await getConnection();
        const result = await pool.request().input('id', sql.Int, payload.sub)
            .query('SELECT u.*, r.nombre as rol_nombre FROM usuariosweb u LEFT JOIN Roles r ON u.rol_id = r.id WHERE u.id = @id');
        if (result.recordset.length === 0) return res.status(401).json({ message: 'Usuario no encontrado' });

        const user = result.recordset[0];
        const permisosResult = await pool.request().input('rol_id', sql.Int, user.rol_id)
            .query('SELECT m.clave FROM Roles_Permisos rp JOIN Modulos m ON rp.modulo_id = m.id WHERE rp.rol_id = @rol_id');
        const empresasResult = await pool.request().input('usuario_id', sql.Int, user.id)
            .input('es_admin', sql.Bit, normalizarRol(user.rol_nombre) === 'administrador')
            .query(`SELECT ea.id, ea.tabla200_numero, ea.codigo_producto, ea.nombre_ventas, ea.nombre_visible
                    FROM dbo.Empresas_Acceso ea
                    WHERE ea.activo = 1 AND (@es_admin = 1 OR EXISTS (
                        SELECT 1 FROM dbo.Usuarios_Empresas ue
                        WHERE ue.usuario_id = @usuario_id AND ue.empresa_id = ea.id AND ue.activo = 1
                    ))
                    ORDER BY ea.tabla200_numero`);

        const sesionUsuario = {
            id: user.id, usuario: user.usuario, nombre: user.nombre,
            rol: user.rol_nombre,
            permisos: permisosResult.recordset.map(row => row.clave),
            empresas: empresasResult.recordset
        };
        const accessToken = firmarAccessToken(sesionUsuario);
        res.json({ accessToken, tokenType: 'Bearer', expiresIn: 24 * 60 * 60, user: sesionUsuario });
    } catch (error) {
        console.error('Error en /api/token/refresh:', error);
        res.status(500).json({ message: 'Error refrescando token' });
    }
});

app.post('/api/logout', (req, res) => {
    // Revocar refresh tokens del usuario (sesión web o token móvil)
    const user = usuarioActual(req);
    if (user?.id) refreshTokens.revocar(user.id);
    req.session.destroy();
    res.json({ message: 'Sesión cerrada' });
});
app.get('/api/session', (req, res) => { usuarioActual(req) ? res.json({ user: usuarioActual(req) }) : res.status(401).send(); });
app.get('/api/roles', isAuthenticated, (req, res, next) => {
    if (!esAdministrador(usuarioActual(req))) return res.status(403).json({ message: 'Solo Administrador' });
    next();
}, async (req, res) => {
    try { const pool = await getConnection(); const result = await pool.request().query("SELECT id, nombre FROM Roles WHERE LOWER(LTRIM(RTRIM(nombre))) IN ('administrador', 'operador', 'supervisor') ORDER BY nombre"); res.json(result.recordset); } catch (e) { res.status(500).send(e.message); }
});

app.get('/api/empresas-permitidas', isAuthenticated, (req, res) => res.json(usuarioActual(req).empresas || []));

// ==========================================
//  ZONA HORARIA DEL CLIENTE
//  El cliente envía su offset en minutos (convención JS getTimezoneOffset):
//  header X-Timezone-Offset: 300  => UTC-5 (Perú)
//  Sin header => responde con el offset del servidor.
// ==========================================
app.get('/api/timezone/client', isAuthenticated, (req, res) => {
    const offsetCliente = parseOffsetCliente(req.headers['x-timezone-offset']);
    if (offsetCliente === null) {
        return res.status(400).json({
            message: 'Header X-Timezone-Offset requerido (minutos, ej: 300 para UTC-5)'
        });
    }
    const meta = metadatosTimezone(offsetCliente);
    res.json({
        zoneOffset: offsetCliente,
        ...meta,
        serverTimezoneLabel: etiquetaUtc(meta.serverOffset),
        clientTimezoneLabel: etiquetaUtc(meta.clientOffset)
    });
});

// ==========================================
//  USUARIOS
// ==========================================
app.get('/api/users', isAuthenticated, async (req, res) => {
    if (!esAdministrador(usuarioActual(req))) return res.status(403).json({ message: 'Solo Administrador' });
    const pool = await getConnection();
    const result = await pool.request().query(`SELECT u.id, u.usuario, u.nombre, r.nombre as rol,
        ISNULL(STRING_AGG(CASE WHEN ue.activo = 1 THEN ea.nombre_visible END, ', '), '') AS empresas,
        ISNULL(STRING_AGG(ea.nombre_visible, ', '), '') AS empresas_asignadas,
        CASE WHEN LOWER(LTRIM(RTRIM(r.nombre))) = 'administrador' THEN CAST(1 AS bit)
             WHEN MAX(CASE WHEN ue.activo = 1 THEN 1 ELSE 0 END) = 1 THEN CAST(1 AS bit)
             ELSE CAST(0 AS bit) END AS activo
        FROM usuariosweb u LEFT JOIN Roles r ON u.rol_id = r.id
        LEFT JOIN Usuarios_Empresas ue ON ue.usuario_id = u.id
        LEFT JOIN Empresas_Acceso ea ON ea.id = ue.empresa_id
        GROUP BY u.id, u.usuario, u.nombre, r.nombre ORDER BY u.usuario`);
    res.json(result.recordset);
});
app.patch('/api/users/:id/estado', isAuthenticated, async (req, res) => {
    if (!esAdministrador(usuarioActual(req))) return res.status(403).json({ message: 'Solo Administrador' });
    const usuarioId = Number(req.params.id);
    const activo = Boolean(req.body.activo);
    if (!Number.isInteger(usuarioId)) return res.status(400).json({ message: 'Usuario no válido' });
    try {
        const pool = await getConnection();
        const target = await pool.request().input('id', sql.Int, usuarioId)
            .query('SELECT r.nombre AS rol FROM usuariosweb u JOIN Roles r ON r.id = u.rol_id WHERE u.id = @id');
        if (!target.recordset.length) return res.status(404).json({ message: 'Usuario no encontrado' });
        if (esAdministrador({ rol: target.recordset[0].rol })) return res.status(400).json({ message: 'El Administrador no se desactiva mediante alcance empresarial' });
        const result = await pool.request().input('id', sql.Int, usuarioId).input('activo', sql.Bit, activo)
            .query('UPDATE Usuarios_Empresas SET activo = @activo WHERE usuario_id = @id');
        if (!result.rowsAffected[0]) return res.status(400).json({ message: 'El usuario no tiene empresas asignadas' });
        res.json({ message: activo ? 'Usuario reactivado' : 'Usuario desactivado' });
    } catch (error) { res.status(500).json({ message: 'Error actualizando estado' }); }
});
app.post('/api/users', isAuthenticated, async (req, res) => {
    if (!esAdministrador(usuarioActual(req))) return res.status(403).json({ message: 'Solo Administrador' });
    const { usuario, password, nombre, rol_id, empresa_ids = [] } = req.body;
    const hashedPassword = await bcrypt.hash(password, 10);
    try {
        const pool = await getConnection();
        const roleResult = await pool.request().input('rol_id', sql.Int, rol_id).query('SELECT nombre FROM Roles WHERE id = @rol_id');
        const rol = roleResult.recordset[0]?.nombre;
        if (!rol || !['administrador', 'operador', 'supervisor'].includes(normalizarRol(rol))) return res.status(400).json({ message: 'Rol no válido' });
        const ids = [...new Set(empresa_ids.map(Number).filter(Number.isInteger))];
        if (!esAdministrador({ rol }) && ids.length === 0) return res.status(400).json({ message: 'Operador y Supervisor requieren al menos una empresa' });
        const transaction = new sql.Transaction(pool);
        await transaction.begin();
        try {
            const insertUser = new sql.Request(transaction);
            const created = await insertUser.input('u', sql.NVarChar, usuario).input('p', sql.NVarChar, hashedPassword).input('n', sql.NVarChar, nombre).input('r', sql.Int, rol_id)
                .query('INSERT INTO usuariosweb (usuario, password, nombre, rol_id) OUTPUT INSERTED.id VALUES (@u, @p, @n, @r)');
            for (const empresaId of ids) {
                const assign = new sql.Request(transaction);
                const valid = await assign.input('empresa_id', sql.Int, empresaId).query('SELECT id FROM Empresas_Acceso WHERE id = @empresa_id AND activo = 1');
                if (!valid.recordset.length) throw new Error('Empresa no válida');
                await new sql.Request(transaction).input('usuario_id', sql.Int, created.recordset[0].id).input('empresa_id', sql.Int, empresaId).input('asignado_por', sql.NVarChar, usuarioActual(req).usuario)
                    .query('INSERT INTO Usuarios_Empresas(usuario_id, empresa_id, asignado_por) VALUES (@usuario_id, @empresa_id, @asignado_por)');
            }
            await transaction.commit();
        } catch (error) { await transaction.rollback(); throw error; }
        res.json({ message: 'Creado' });
    } catch (err) { res.status(500).json({ message: 'Error' }); }
});
app.patch('/api/users/:id', isAuthenticated, async (req, res) => {
    if (!esAdministrador(usuarioActual(req))) return res.status(403).json({ message: 'Solo Administrador' });
    const { nombre, rol_id, empresa_ids = [], activo = true } = req.body;
    const usuarioId = Number(req.params.id);
    if (!Number.isInteger(usuarioId)) return res.status(400).json({ message: 'Usuario no válido' });
    try {
        const pool = await getConnection();
        const roleResult = await pool.request().input('rol_id', sql.Int, rol_id).query('SELECT nombre FROM Roles WHERE id = @rol_id');
        const rol = roleResult.recordset[0]?.nombre;
        const ids = [...new Set(empresa_ids.map(Number).filter(Number.isInteger))];
        if (!rol || !['administrador', 'operador', 'supervisor'].includes(normalizarRol(rol))) return res.status(400).json({ message: 'Rol no válido' });
        if (!esAdministrador({ rol }) && ids.length === 0) return res.status(400).json({ message: 'Operador y Supervisor requieren al menos una empresa' });
        if (ids.length) {
            const validas = await pool.request().query(`SELECT COUNT(*) AS total FROM Empresas_Acceso WHERE activo = 1 AND id IN (${ids.join(',')})`);
            if (validas.recordset[0].total !== ids.length) return res.status(400).json({ message: 'Una o más empresas no son válidas' });
        }
        const transaction = new sql.Transaction(pool); await transaction.begin();
        try {
            await new sql.Request(transaction).input('id', sql.Int, usuarioId).input('nombre', sql.NVarChar, nombre).input('rol_id', sql.Int, rol_id)
                .query('UPDATE usuariosweb SET nombre = @nombre, rol_id = @rol_id WHERE id = @id');
            await new sql.Request(transaction).input('id', sql.Int, usuarioId).query('DELETE FROM Usuarios_Empresas WHERE usuario_id = @id');
            for (const empresaId of ids) await new sql.Request(transaction).input('usuario_id', sql.Int, usuarioId).input('empresa_id', sql.Int, empresaId).input('activo', sql.Bit, Boolean(activo)).input('asignado_por', sql.NVarChar, usuarioActual(req).usuario)
                .query('INSERT INTO Usuarios_Empresas(usuario_id, empresa_id, activo, asignado_por) VALUES (@usuario_id, @empresa_id, @activo, @asignado_por)');
            await transaction.commit();
        } catch (error) { await transaction.rollback(); throw error; }
        res.json({ message: 'Actualizado' });
    } catch (error) { res.status(500).json({ message: error.message || 'Error actualizando usuario' }); }
});
app.delete('/api/users/:id', isAuthenticated, async (req, res) => {
    if (!esAdministrador(usuarioActual(req))) return res.status(403).json({ message: 'Solo Administrador' });
    if (Number(req.params.id) === usuarioActual(req).id) return res.status(400).json({ message: 'No puede eliminar su propio usuario' });
    const pool = await getConnection();
    const target = await pool.request().input('id', sql.Int, req.params.id)
        .query('SELECT r.nombre AS rol FROM usuariosweb u JOIN Roles r ON r.id = u.rol_id WHERE u.id = @id');
    if (!target.recordset.length) return res.status(404).json({ message: 'Usuario no encontrado' });
    if (normalizarRol(target.recordset[0].rol) === 'administrador') {
        const admins = await pool.request().query("SELECT COUNT(*) AS total FROM usuariosweb u JOIN Roles r ON r.id = u.rol_id WHERE LOWER(LTRIM(RTRIM(r.nombre))) = 'administrador'");
        if (admins.recordset[0].total <= 1) return res.status(400).json({ message: 'Debe conservar al menos un Administrador' });
    }
    await pool.request().input('id', sql.Int, req.params.id).query('DELETE FROM usuariosweb WHERE id = @id'); res.json({ message: 'Eliminado' });
});

// ==========================================
//  CONTROL DE EQUIPOS
// ==========================================
// --- EQUIPOS (CONTROL DE EQUIPOS) ---
app.get('/api/structure', isAuthenticated, async (req, res) => {
    try {
        const pool = await getConnection();
        const areas = (await pool.request().query("SELECT * FROM Equipos_Areas ORDER BY id")).recordset;
        const sedes = (await pool.request().query("SELECT * FROM Equipos_Sedes WHERE eliminado=0 ORDER BY id")).recordset;
        const equipos = (await pool.request().query("SELECT * FROM Equipos_Computadoras WHERE eliminado=0 ORDER BY id")).recordset;

        const structure = areas.map(area => ({
            id: area.id,
            name: area.nombre || area.Nombre, // Aseguramos que lea el nombre
            locations: sedes.filter(s => s.id_area === area.id).map(sede => ({
                id: sede.id,
                name: sede.nombre || sede.Nombre, // Aseguramos que lea el nombre
                computers: equipos.filter(e => e.id_sede === sede.id).map(eq => ({
                    id: eq.id,
                    // AQUÍ ESTÁ EL CAMBIO IMPORTANTE:
                    name: eq.nombre || eq.Nombre || '',
                    hostname: eq.hostname || eq.Hostname || '',
                    type: eq.tipo || eq.Tipo || 'desktop',
                    status: eq.status
                }))
            }))
        }));
        res.json({ areas: structure });
    } catch (error) {
        console.error("Error structure:", error); // Log para ver errores en consola
        res.status(500).send("Error");
    }
});

app.post('/api/equipos', isAuthenticated, async (req, res) => {
    const { name, hostname, type, status, sede_id } = req.body;
    try { const pool = await getConnection(); await pool.request().input('n', sql.NVarChar, name).input('h', sql.NVarChar, hostname).input('t', sql.NVarChar, type).input('s', sql.Bit, status).input('sid', sql.Int, sede_id).query("INSERT INTO Equipos_Computadoras (nombre, hostname, tipo, status, id_sede) VALUES (@n, @h, @t, @s, @sid)"); res.json({ message: 'Ok' }); } catch (e) { res.status(500).send(e.message); }
});
app.put('/api/equipos/:id', isAuthenticated, async (req, res) => {
    const { name, hostname, type, status } = req.body;
    try { const pool = await getConnection(); await pool.request().input('id', sql.Int, req.params.id).input('n', sql.NVarChar, name).input('h', sql.NVarChar, hostname).input('t', sql.NVarChar, type).input('s', sql.Bit, status).query("UPDATE Equipos_Computadoras SET nombre=@n, hostname=@h, tipo=@t, status=@s WHERE id=@id"); res.json({ message: 'Ok' }); } catch (e) { res.status(500).send(e.message); }
});
app.delete('/api/equipos/:id', isAuthenticated, async (req, res) => {
    try { const pool = await getConnection(); await pool.request().input('id', sql.Int, req.params.id).query("UPDATE Equipos_Computadoras SET eliminado=1 WHERE id=@id"); res.json({ message: 'Ok' }); } catch (e) { res.status(500).send(e.message); }
});
app.post('/api/sedes', isAuthenticated, async (req, res) => {
    const { name, area_id } = req.body; try { const pool = await getConnection(); await pool.request().input('n', sql.NVarChar, name).input('aid', sql.Int, area_id).query("INSERT INTO Equipos_Sedes (nombre, id_area) VALUES (@n, @aid)"); res.json({ message: 'Ok' }); } catch (e) { res.status(500).send(e.message); }
});
app.put('/api/sedes/:id', isAuthenticated, async (req, res) => { try { const pool = await getConnection(); await pool.request().input('id', sql.Int, req.params.id).input('n', sql.NVarChar, req.body.name).query("UPDATE Equipos_Sedes SET nombre=@n WHERE id=@id"); res.json({ message: 'Ok' }); } catch (e) { res.status(500).send(e.message); } });
app.delete('/api/sedes/:id', isAuthenticated, async (req, res) => { try { const pool = await getConnection(); await pool.request().input('id', sql.Int, req.params.id).query("UPDATE Equipos_Sedes SET eliminado=1 WHERE id=@id; UPDATE Equipos_Computadoras SET eliminado=1 WHERE id_sede=@id"); res.json({ message: 'Ok' }); } catch (e) { res.status(500).send(e.message); } });

// ==========================================
//  CAMBIO DE PRECIOS
// ==========================================
app.get('/api/precios/:empresa', isAuthenticated, requierePermiso('herramientas'), async (req, res) => {
    const { empresa } = req.params;
    if (!['02', '04', '06'].includes(empresa)) return res.status(400).json({ message: 'Empresa no válida' });
    if (!exigirEmpresa(req, res, empresa, 'codigo_producto')) return;

    try {
        const pool = await getConnection();

        // 1. Obtener el factor IGVV (Ej: 10.50)
        const valResult = await pool.request().query("SELECT TOP 1 n_valor FROM Valores WHERE c_valor = 'Igvv'");
        let igvvPct = 10.00; // Default por seguridad
        if (valResult.recordset.length > 0) igvvPct = valResult.recordset[0].n_valor;

        // Factor matemático (Ej: 1.105)
        const factor = 1 + (igvvPct / 100);

        // 2. Consulta principal con cálculo en caliente
        // Si es Afecto, multiplicamos por el factor. Si no, mostramos tal cual.
        // Usamos ROUND(x, 4) para visualización precisa.
        const query = `
            DECLARE @factor DECIMAL(10, 4) = ${factor};
            
            SELECT 
                p.CodPro, 
                p.Nombre, 
                p.Afecto,
                ROUND(ISNULL(pr.PreTema1, 0) * (CASE WHEN p.Afecto = 1 THEN @factor ELSE 1 END), 4) as PreTema1,
                ROUND(ISNULL(pr.PreTema2, 0) * (CASE WHEN p.Afecto = 1 THEN @factor ELSE 1 END), 4) as PreTema2,
                ROUND(ISNULL(pr.PreTema3, 0) * (CASE WHEN p.Afecto = 1 THEN @factor ELSE 1 END), 4) as PreTema3,
                ROUND(ISNULL(pr.PreTema4, 0) * (CASE WHEN p.Afecto = 1 THEN @factor ELSE 1 END), 4) as PreTema4,
                ROUND(ISNULL(pr.PreTema5, 0) * (CASE WHEN p.Afecto = 1 THEN @factor ELSE 1 END), 4) as PreTema5,
                ROUND(ISNULL(pr.PreTema6, 0) * (CASE WHEN p.Afecto = 1 THEN @factor ELSE 1 END), 4) as PreTema6
            FROM Productos p 
            LEFT JOIN Precios pr ON p.CodPro = pr.Codpro 
            WHERE p.Tipo = 3 
              AND p.CodPro LIKE @prefix + '%' 
              AND p.Eliminado = 0 
            ORDER BY p.Nombre ASC
        `;

        const result = await pool.request().input('prefix', sql.VarChar, empresa).query(query);

        // Timezone adaptativo: si el cliente envía X-Timezone-Offset se responde
        // un objeto enriquecido { productos, serverOffset, clientOffset, diff, ... }.
        // Sin header se mantiene el array plano original (compatibilidad con la web).
        const offsetCliente = parseOffsetCliente(req.headers['x-timezone-offset']);
        if (offsetCliente !== null) {
            return res.json({
                productos: result.recordset,
                ...metadatosTimezone(offsetCliente),
                serverTimezoneLabel: etiquetaUtc(metadatosTimezone(offsetCliente).serverOffset),
                clientTimezoneLabel: etiquetaUtc(offsetCliente)
            });
        }
        res.json(result.recordset);
    } catch (e) {
        console.error(e);
        res.status(500).json({ message: 'Error BD' });
    }
});

app.put('/api/precios/:codpro', isAuthenticated, requierePermiso('herramientas'), async (req, res) => {
    const { codpro } = req.params;
    // Los precios que llegan aquí (p1...p6) son los que vio el usuario (CON IGVV)
    const { p1, p2, p3, p4, p5, p6 } = req.body;

    try {
        const codigoEmpresa = await empresaDeProducto(codpro);
        if (!exigirEmpresa(req, res, codigoEmpresa, 'codigo_producto')) return;
        const pool = await getConnection();

        // 1. Obtener Factor IGVV y Estado Afecto del Producto
        const datosPrevios = await pool.request()
            .input('cod', sql.Char(10), codpro)
            .query(`
                SELECT TOP 1 
                    (SELECT TOP 1 n_valor FROM Valores WHERE c_valor = 'Igvv') as Igvv,
                    p.Afecto
                FROM Productos p
                WHERE p.CodPro = @cod
            `);

        let factor = 1;
        if (datosPrevios.recordset.length > 0) {
            const row = datosPrevios.recordset[0];
            // Solo aplicamos la división si el producto es Afecto
            if (row.Afecto) {
                const igvv = row.Igvv || 10.00;
                factor = 1 + (igvv / 100);
            }
        }

        // 2. Calcular precios BASE (Sin IGVV) para guardar
        // Dividimos el input del usuario entre el factor
        const v1 = parseFloat(p1 || 0) / factor;
        const v2 = parseFloat(p2 || 0) / factor;
        const v3 = parseFloat(p3 || 0) / factor;
        const v4 = parseFloat(p4 || 0) / factor;
        const v5 = parseFloat(p5 || 0) / factor;
        const v6 = parseFloat(p6 || 0) / factor;

        // 3. Guardar en Base de Datos (Insert o Update)
        const check = await pool.request().input('cod', sql.Char(10), codpro).query("SELECT Codpro FROM Precios WHERE Codpro = @cod");

        const request = pool.request()
            .input('cod', sql.Char(10), codpro)
            // Usamos Decimal(19, 4) para asegurar los 4 decimales pedidos
            .input('p1', sql.Decimal(19, 4), v1)
            .input('p2', sql.Decimal(19, 4), v2)
            .input('p3', sql.Decimal(19, 4), v3)
            .input('p4', sql.Decimal(19, 4), v4)
            .input('p5', sql.Decimal(19, 4), v5)
            .input('p6', sql.Decimal(19, 4), v6);

        if (check.recordset.length === 0) {
            await request.query(`INSERT INTO Precios (Codpro, PreTema1, PreTema2, PreTema3, PreTema4, PreTema5, PreTema6) VALUES (@cod, @p1, @p2, @p3, @p4, @p5, @p6)`);
        } else {
            await request.query(`UPDATE Precios SET PreTema1=@p1, PreTema2=@p2, PreTema3=@p3, PreTema4=@p4, PreTema5=@p5, PreTema6=@p6 WHERE Codpro=@cod`);
        }

        res.json({ message: 'Ok' });
    } catch (e) {
        console.error(e);
        res.status(500).json({ message: 'Error' });
    }
});
/*
endpoint anterior
app.get('/api/precios/:empresa', isAuthenticated, async (req, res) => {
    const { empresa } = req.params; if (!['02', '04', '06'].includes(empresa)) return res.status(400).json({ message: 'Empresa no válida' });
    try { const pool = await getConnection(); const result = await pool.request().input('prefix', sql.VarChar, empresa).query(`SELECT p.CodPro, p.Nombre, pr.PreTema1, pr.PreTema2, pr.PreTema3, pr.PreTema4, pr.PreTema5, pr.PreTema6 FROM Productos p LEFT JOIN Precios pr ON p.CodPro = pr.Codpro WHERE p.Tipo = 3 AND p.CodPro LIKE @prefix + '%' AND p.Eliminado = 0 ORDER BY p.Nombre ASC`); res.json(result.recordset); } catch (e) { res.status(500).json({ message: 'Error BD' }); }
});
app.put('/api/precios/:codpro', isAuthenticated, async (req, res) => {
    const { codpro } = req.params; const { p1, p2, p3, p4, p5, p6 } = req.body;
    try {
        const pool = await getConnection(); const check = await pool.request().input('cod', sql.Char(10), codpro).query("SELECT Codpro FROM Precios WHERE Codpro = @cod");
        if (check.recordset.length === 0) await pool.request().input('cod', sql.Char(10), codpro).input('p1', sql.Money, p1).input('p2', sql.Money, p2).input('p3', sql.Money, p3).input('p4', sql.Money, p4).input('p5', sql.Money, p5).input('p6', sql.Money, p6).query(`INSERT INTO Precios (Codpro, PreTema1, PreTema2, PreTema3, PreTema4, PreTema5, PreTema6) VALUES (@cod, @p1, @p2, @p3, @p4, @p5, @p6)`);
        else await pool.request().input('cod', sql.Char(10), codpro).input('p1', sql.Money, p1).input('p2', sql.Money, p2).input('p3', sql.Money, p3).input('p4', sql.Money, p4).input('p5', sql.Money, p5).input('p6', sql.Money, p6).query(`UPDATE Precios SET PreTema1=@p1, PreTema2=@p2, PreTema3=@p3, PreTema4=@p4, PreTema5=@p5, PreTema6=@p6 WHERE Codpro=@cod`);
        res.json({ message: 'Ok' });
    } catch (e) { res.status(500).json({ message: 'Error' }); }
});*/

// ═════════════════════════════════════════════════════════════════
//  MÓDULO: ENDPOINTS EXCLUSIVOS PARA MÓVIL
//  ESTOS ENDPOINTS NO ACOMPANAN con la web existente (/api/*)
// ═════════════════════════════════════════════════════════════════

// --- 1. Timezone Client Handler ---
app.get('/api/mobile/timezone/client', isAuthenticated, (req, res) => {
    try {
        const offsetCliente = parseOffsetCliente(req.headers['x-timezone-offset']);
        if (offsetCliente === null) {
            return res.status(400).json({
                message: 'Header X-Timezone-Offset requerido (minutos, ej: 300 para UTC-5)'
            });
        }
        const meta = metadatosTimezone(offsetCliente);
        res.json({
            serverTimezone: meta.serverOffset,
            clientTimezone: meta.clientOffset,
            diff: meta.diff,
            serverTime: meta.serverTime,
            clientTime: meta.clientTime,
            message: 'TIMEZONE SUCCESS'
        });
    } catch (error) {
        res.status(500).json({ message: 'TIMEZONE ERROR' });
    }
});

// --- 2. Mobile Prices Handler (tiene timezone adaptive) ---
app.get('/api/mobile/prices/:empresa', isAuthenticated, async (req, res) => {
    const { empresa } = req.params;

    // Validar empresa
    if (!['02', '04', '06'].includes(empresa)) {
        return res.status(400).json({ message: 'Empresa no válida' });
    }

    // Seguridad: el usuario solo consulta empresas a las que tiene acceso
    if (!exigirEmpresa(req, res, empresa, 'codigo_producto')) return;

    // Offset del cliente en minutos (convención JS): null si no envió header
    const clientOffset = parseOffsetCliente(req.headers['x-timezone-offset']);
    const meta = metadatosTimezone(clientOffset);

    try {
        const pool = await getConnection();

        // Factor IGVV REAL desde la tabla Valores (antes estaba hardcodeado 10.5)
        const valResult = await pool.request().query("SELECT TOP 1 n_valor FROM Valores WHERE c_valor = 'Igvv'");
        const igvvPct = valResult.recordset.length > 0 ? Number(valResult.recordset[0].n_valor) || 10.00 : 10.00;
        const factor = 1 + (igvvPct / 100);

        // Query con timezone adaptive (offset saneado por parseOffsetCliente)
        const query = `
            DECLARE @factor DECIMAL(10, 4) = ${factor};
            DECLARE @timezoneDiff INT = ${meta.diff};

            SELECT
                p.CodPro,
                p.Nombre,
                ROUND((
                    CASE
                        WHEN p.Afecto = 1 THEN @factor
                        ELSE 1
                    END
                ) * ISNULL(pr.PreTema1, 0), 4) as PreTema1,
                ROUND((
                    CASE
                        WHEN p.Afecto = 1 THEN @factor
                        ELSE 1
                    END
                ) * ISNULL(pr.PreTema2, 0), 4) as PreTema2,
                ROUND((
                    CASE
                        WHEN p.Afecto = 1 THEN @factor
                        ELSE 1
                    END
                ) * ISNULL(pr.PreTema3, 0), 4) as PreTema3,
                ROUND((
                    CASE
                        WHEN p.Afecto = 1 THEN @factor
                        ELSE 1
                    END
                ) * ISNULL(pr.PreTema4, 0), 4) as PreTema4,
                ROUND((
                    CASE
                        WHEN p.Afecto = 1 THEN @factor
                        ELSE 1
                    END
                ) * ISNULL(pr.PreTema5, 0), 4) as PreTema5,
                ROUND((
                    CASE
                        WHEN p.Afecto = 1 THEN @factor
                        ELSE 1
                    END
                ) * ISNULL(pr.PreTema6, 0), 4) as PreTema6
            FROM Productos p
            LEFT JOIN Precios pr ON p.CodPro = pr.Codpro
            WHERE p.Tipo = 3
              AND p.CodPro LIKE @prefix + '%'
              AND p.Eliminado = 0
            ORDER BY p.Nombre ASC
        `;

        const result = await pool.request()
            .input('prefix', sql.VarChar, empresa)
            .query(query);

        // Respuesta con timezone data
        res.json({
            serverTimezone: meta.serverOffset,
            clientTimezone: meta.clientOffset,
            diff: meta.diff,
            serverTime: meta.serverTime,
            clientTime: meta.clientTime,
            productos: result.recordset,
            message: 'TIMEZONE PRICING RETRIEVED'
        });
    } catch (e) {
        console.error(e);
        res.status(500).json({ message: 'TIMEZONE ERROR' });
    }
});

// --- 3. Mobile Keys Handler (Admin Only - Security Improved) ---
app.get('/api/mobile/keys', isAuthenticated, async (req, res) => {
    // Security: Solo Administradores tienen acceso
    if (!isMobileAdmin(usuarioActual(req))) {
        return res.status(403).json({
            message: 'SOLO ADMINISTRADOR PUEDE ACCEDER'
        });
    }

    try {
        const pool = await getConnection();
        const result = await pool.request()
            .query("SELECT n_numero, c_describe, conversion FROM Tablas WHERE n_codtabla = 603 ORDER BY n_numero");

        res.json({
            keys: result.recordset,
            message: 'ADMIN KEYS RETRIEVED'
        });
    } catch (e) {
        console.error(e);
        res.status(500).json({ message: 'ADMIN KEYS ERROR' });
    }
});

// --- 4. Mobile Keys Update Handler (Admin Only - With Validation) ---
app.put('/api/mobile/keys/:id', isAuthenticated, async (req, res) => {
    const { id } = req.params;
    const { valor } = req.body; // Valor como string

    // Security check
    if (!isMobileAdmin(usuarioActual(req))) {
        return res.status(403).json({
            message: 'SOLO ADMINISTRADOR PUEDE ACCEDER'
        });
    }

    // Data validation
    const idNum = Number(id);
    if (!Number.isInteger(idNum) || idNum <= 0) {
        return res.status(400).json({
            message: 'ID de clave válida requerido'
        });
    }

    try {
        const pool = await getConnection();

        // Convertir valor a float
        const valorFloat = parseFloat(valor);
        if (isNaN(valorFloat)) {
            return res.status(400).json({
                message: 'Valor numérico inválido'
            });
        }

        const result = await pool.request()
            .input('id', sql.Int, id)
            .input('val', sql.Float, valorFloat)
            .query("UPDATE Tablas SET conversion = @val WHERE n_codtabla = 603 AND n_numero = @id");

        if (result.rowsAffected[0] === 0) {
            return res.status(404).json({
                message: 'No se encontró la clave solicitada'
            });
        }

        res.json({
            message: 'CLAVE ACTUALIZADA EXITOSAMENTE',
            clave: id,
            nuevoValor: valorFloat
        });
    } catch (e) {
        console.error(e);
        res.status(500).json({ message: 'ERROR AL ACTUALIZAR CLAVE' });
    }
});

// ==========================================
//  MÓDULO: GESTIÓN DE TABLAS (CRUD completo)
//  Requiere permiso 'herramientas'
//  Tabla: dbo.Tablas (PK compuesta: n_codtabla + n_numero)
// ==========================================

// GET /api/mobile/tablas - Listado con paginación y búsqueda por texto
// en c_descripcion y c_describe
app.get('/api/mobile/tablas', isAuthenticated, requierePermiso('herramientas'), async (req, res) => {
    const { page = 1, pageSize = 50, q } = req.query;
    const pageNum = Math.max(1, parseInt(page) || 1);
    const size = Math.max(1, Math.min(parseInt(pageSize) || 50, 200));
    const offset = (pageNum - 1) * size;

    try {
        const pool = await getConnection();
        const request = pool.request();

        let query = `
            SELECT n_codtabla, c_descripcion, n_numero, c_describe, conversion, Afecto
            FROM Tablas
            WHERE 1=1
        `;

        if (q && q.trim() !== '') {
            // Búsqueda insensible a mayúsculas/minúsculas (COLLATE ..._CI_AS)
            query += " AND (c_descripcion COLLATE SQL_Latin1_General_CP1_CI_AS LIKE @q OR c_describe COLLATE SQL_Latin1_General_CP1_CI_AS LIKE @q)";
            request.input('q', sql.VarChar, `%${q.trim()}%`);
        }

        query += " ORDER BY n_codtabla, n_numero OFFSET @offset ROWS FETCH NEXT @size ROWS ONLY";
        request.input('offset', sql.Int, offset);
        request.input('size', sql.Int, size);

        const result = await request.query(query);
        res.json({
            data: result.recordset,
            page: pageNum,
            pageSize: size
        });
    } catch (e) {
        console.error('Error listando tablas:', e);
        res.status(500).json({ message: 'Error al listar tablas' });
    }
});

// GET /api/mobile/tablas/correlativo?n_codtabla=X - Siguiente n_numero para un código de tabla
app.get('/api/mobile/tablas/correlativo', isAuthenticated, requierePermiso('herramientas'), async (req, res) => {
    const nCodtabla = Number(req.query.n_codtabla);
    if (!Number.isInteger(nCodtabla) || nCodtabla <= 0) {
        return res.status(400).json({ message: 'n_codtabla inválido' });
    }

    try {
        const pool = await getConnection();
        const result = await pool.request()
            .input('n_codtabla', sql.Int, nCodtabla)
            .query("SELECT ISNULL(MAX(n_numero), 0) AS maximo FROM Tablas WHERE n_codtabla = @n_codtabla");

        const maximo = result.recordset[0]?.maximo || 0;
        res.json({ n_codtabla, siguienteNumero: maximo + 1 });
    } catch (e) {
        console.error('Error obteniendo correlativo de tabla:', e);
        res.status(500).json({ message: 'Error al obtener correlativo' });
    }
});

// GET /api/mobile/tablas/:n_codtabla/:n_numero - Obtener por PK compuesta
app.get('/api/mobile/tablas/:n_codtabla/:n_numero', isAuthenticated, requierePermiso('herramientas'), async (req, res) => {
    const nCodtabla = Number(req.params.n_codtabla);
    const nNumero = Number(req.params.n_numero);

    if (!Number.isInteger(nCodtabla) || !Number.isInteger(nNumero)) {
        return res.status(400).json({ message: 'Claves no válidas' });
    }

    try {
        const pool = await getConnection();
        const result = await pool.request()
            .input('n_codtabla', sql.Int, nCodtabla)
            .input('n_numero', sql.Int, nNumero)
            .query("SELECT n_codtabla, c_descripcion, n_numero, c_describe, conversion, Afecto FROM Tablas WHERE n_codtabla = @n_codtabla AND n_numero = @n_numero");

        if (result.recordset.length === 0) {
            return res.status(404).json({ message: 'Registro no encontrado' });
        }
        res.json(result.recordset[0]);
    } catch (e) {
        console.error('Error obteniendo tabla:', e);
        res.status(500).json({ message: 'Error al obtener registro' });
    }
});

// POST /api/mobile/tablas - Crear registro
app.post('/api/mobile/tablas', isAuthenticated, requierePermiso('herramientas'), async (req, res) => {
    const { n_codtabla, c_descripcion, n_numero, c_describe, conversion, Afecto } = req.body;

    if (n_codtabla == null || !c_descripcion || n_numero == null || !c_describe || Afecto == null) {
        return res.status(400).json({ message: 'Campos requeridos faltantes' });
    }

    try {
        const pool = await getConnection();

        // Verificar duplicado de PK compuesta
        const check = await pool.request()
            .input('n_codtabla', sql.Int, n_codtabla)
            .input('n_numero', sql.Int, n_numero)
            .query("SELECT 1 FROM Tablas WHERE n_codtabla = @n_codtabla AND n_numero = @n_numero");

        if (check.recordset.length > 0) {
            return res.status(409).json({ message: 'Ya existe un registro con esas claves' });
        }

        await pool.request()
            .input('n_codtabla', sql.Int, n_codtabla)
            .input('c_descripcion', sql.Char(40), c_descripcion)
            .input('n_numero', sql.Int, n_numero)
            .input('c_describe', sql.Char(40), c_describe)
            .input('conversion', conversion == null ? null : sql.Decimal(9, 2), conversion == null ? null : conversion)
            .input('Afecto', sql.Int, Afecto)
            .query("INSERT INTO Tablas (n_codtabla, c_descripcion, n_numero, c_describe, conversion, Afecto) VALUES (@n_codtabla, @c_descripcion, @n_numero, @c_describe, @conversion, @Afecto)");

        res.status(201).json({ message: 'Registro creado', n_codtabla, n_numero });
    } catch (e) {
        console.error('Error creando tabla:', e);
        res.status(500).json({ message: 'Error al crear registro' });
    }
});

// PUT /api/mobile/tablas/:n_codtabla/:n_numero - Actualizar registro
app.put('/api/mobile/tablas/:n_codtabla/:n_numero', isAuthenticated, requierePermiso('herramientas'), async (req, res) => {
    const nCodtabla = Number(req.params.n_codtabla);
    const nNumero = Number(req.params.n_numero);
    const { c_descripcion, c_describe, conversion, Afecto } = req.body;

    if (!Number.isInteger(nCodtabla) || !Number.isInteger(nNumero)) {
        return res.status(400).json({ message: 'Claves no válidas' });
    }

    try {
        const pool = await getConnection();
        const result = await pool.request()
            .input('n_codtabla', sql.Int, nCodtabla)
            .input('n_numero', sql.Int, nNumero)
            .input('c_descripcion', sql.Char(40), c_descripcion)
            .input('c_describe', sql.Char(40), c_describe)
            .input('conversion', conversion == null ? null : sql.Decimal(9, 2), conversion == null ? null : conversion)
            .input('Afecto', sql.Int, Afecto)
            .query("UPDATE Tablas SET c_descripcion = @c_descripcion, c_describe = @c_describe, conversion = @conversion, Afecto = @Afecto WHERE n_codtabla = @n_codtabla AND n_numero = @n_numero");

        if (result.rowsAffected[0] === 0) {
            return res.status(404).json({ message: 'Registro no encontrado' });
        }

        res.json({ message: 'Registro actualizado' });
    } catch (e) {
        console.error('Error actualizando tabla:', e);
        res.status(500).json({ message: 'Error al actualizar registro' });
    }
});

// DELETE /api/mobile/tablas/:n_codtabla/:n_numero - Eliminar registro
app.delete('/api/mobile/tablas/:n_codtabla/:n_numero', isAuthenticated, requierePermiso('herramientas'), async (req, res) => {
    const nCodtabla = Number(req.params.n_codtabla);
    const nNumero = Number(req.params.n_numero);

    if (!Number.isInteger(nCodtabla) || !Number.isInteger(nNumero)) {
        return res.status(400).json({ message: 'Claves no válidas' });
    }

    try {
        const pool = await getConnection();
        const result = await pool.request()
            .input('n_codtabla', sql.Int, nCodtabla)
            .input('n_numero', sql.Int, nNumero)
            .query("DELETE FROM Tablas WHERE n_codtabla = @n_codtabla AND n_numero = @n_numero");

        if (result.rowsAffected[0] === 0) {
            return res.status(404).json({ message: 'Registro no encontrado' });
        }

        res.json({ message: 'Registro eliminado' });
    } catch (e) {
        console.error('Error eliminando tabla:', e);
        res.status(500).json({ message: 'Error al eliminar registro' });
    }
});

// ==========================================
//  MÓDULO: GESTIÓN DE SALDOS (CRUD completo)
//  Requiere permiso 'saldos'
//  Tabla: MPRestaurante.dbo.Saldos (PK compuesta: codpro + almacen + lote)
//  FK: codpro → MPRestaurante.dbo.Productos(CodPro)
// ==========================================

// GET /api/mobile/saldos - Listado con paginación y filtro opcional por codpro
app.get('/api/mobile/saldos', isAuthenticated, requierePermiso('saldos'), async (req, res) => {
    const { page = 1, pageSize = 50, codpro } = req.query;
    const pageNum = Math.max(1, parseInt(page) || 1);
    const size = Math.max(1, Math.min(parseInt(pageSize) || 50, 200));
    const offset = (pageNum - 1) * size;

    try {
        const pool = await getConnection();
        const request = pool.request();

        let query = `
            SELECT
                s.codpro,
                s.almacen,
                s.lote,
                s.vencimiento,
                s.saldo,
                s.protocolo,
                LTRIM(RTRIM(p.Nombre)) AS nombre,
                COUNT(*) OVER() AS totalRegistros
            FROM MPRestaurante.dbo.Saldos s
            LEFT JOIN MPRestaurante.dbo.Productos p
                ON p.CodPro = s.codpro
            WHERE 1=1
        `;

        if (codpro && codpro.trim() !== '') {
            // Búsqueda por prefijo, insensible a mayúsculas/minúsculas.
            // IMPORTANTE: `codpro` es CHAR(10) y el padding heredado del
            // sistema es irregular (algunos códigos vienen con espacios a la
            // izquierda: '  0001    '). Por eso se recorta ANTES de comparar;
            // sin el LTRIM/RTRIM la búsqueda no encuentra nada.
            query += " AND LTRIM(RTRIM(s.codpro)) COLLATE SQL_Latin1_General_CP1_CI_AS LIKE @codpro + '%'";
            request.input('codpro', sql.VarChar, codpro.trim());
        }

        query += " ORDER BY s.codpro, s.almacen, s.lote OFFSET @offset ROWS FETCH NEXT @size ROWS ONLY";
        request.input('offset', sql.Int, offset);
        request.input('size', sql.Int, size);

        const result = await request.query(query);
        const filas = result.recordset || [];
        // `totalRegistros` solo se usa para el contador: no se envía en cada fila.
        const total = filas.length > 0 ? filas[0].totalRegistros : 0;
        const data = filas.map(({ totalRegistros, ...fila }) => fila);
        res.json({
            data,
            page: pageNum,
            pageSize: size,
            total
        });
    } catch (e) {
        console.error('Error listando saldos:', e);
        res.status(500).json({ message: 'Error al listar saldos' });
    }
});

// GET /api/mobile/saldos/:codpro/:almacen/:lote - Obtener por PK compuesta
app.get('/api/mobile/saldos/:codpro/:almacen/:lote', isAuthenticated, requierePermiso('saldos'), async (req, res) => {
    const { codpro, almacen, lote } = req.params;
    const almacenNum = Number(almacen);

    if (!almacen || !Number.isInteger(almacenNum) || almacenNum <= 0) {
        return res.status(400).json({ message: 'Almacén no válido' });
    }

    try {
        const pool = await getConnection();
        const result = await pool.request()
            .input('codpro', sql.VarChar, String(codpro).trim())
            .input('almacen', sql.Int, almacenNum)
            .input('lote', sql.VarChar, String(lote).trim())
            .query(`
                SELECT
                    s.codpro,
                    s.almacen,
                    s.lote,
                    s.vencimiento,
                    s.saldo,
                    s.protocolo,
                    LTRIM(RTRIM(p.Nombre)) AS nombre
                FROM MPRestaurante.dbo.Saldos s
                LEFT JOIN MPRestaurante.dbo.Productos p
                    ON p.CodPro = s.codpro
                WHERE LTRIM(RTRIM(s.codpro)) = LTRIM(RTRIM(@codpro))
                  AND s.almacen = @almacen
                  AND LTRIM(RTRIM(s.lote)) = LTRIM(RTRIM(@lote))
            `);

        if (result.recordset.length === 0) {
            return res.status(404).json({ message: 'Registro no encontrado' });
        }
        res.json(result.recordset[0]);
    } catch (e) {
        console.error('Error obteniendo saldo:', e);
        res.status(500).json({ message: 'Error al obtener registro' });
    }
});

// POST /api/mobile/saldos - Crear registro
app.post('/api/mobile/saldos', isAuthenticated, requierePermiso('saldos'), async (req, res) => {
    const { codpro, almacen, lote, vencimiento, saldo, protocolo } = req.body;

    if (!codpro || almacen == null || lote == null || saldo == null) {
        return res.status(400).json({ message: 'Campos requeridos faltantes (codpro, almacen, lote, saldo)' });
    }

    const almacenNum = Number(almacen);
    if (!Number.isInteger(almacenNum) || almacenNum <= 0) {
        return res.status(400).json({ message: 'Almacén no válido' });
    }

    const saldoNum = parseFloat(saldo);
    if (isNaN(saldoNum)) {
        return res.status(400).json({ message: 'Saldo no válido' });
    }

    try {
        const pool = await getConnection();

        // Verificar que el producto exista (FK) y recuperar su CodPro EXACTO.
        // `CodPro` es CHAR(10) con un padding heredado irregular (ej. '  0001    '),
        // así que se busca por el valor recortado y se inserta el valor real
        // de la tabla Productos: de otro modo la FK fallaría al insertar
        // un codpro sin el relleno original.
        const productoCheck = await pool.request()
            .input('codpro', sql.VarChar, String(codpro).trim())
            .query(`
                SELECT TOP 1 CodPro AS codproReal
                FROM MPRestaurante.dbo.Productos
                WHERE LTRIM(RTRIM(CodPro)) = LTRIM(RTRIM(@codpro))
            `);
        if (productoCheck.recordset.length === 0) {
            return res.status(400).json({ message: 'El código de producto no existe' });
        }
        const codproReal = productoCheck.recordset[0].codproReal;

        // Verificar duplicado de PK compuesta
        const check = await pool.request()
            .input('codpro', sql.VarChar, String(codpro).trim())
            .input('almacen', sql.Int, almacenNum)
            .input('lote', sql.VarChar, String(lote).trim())
            .query(`
                SELECT 1 FROM MPRestaurante.dbo.Saldos
                WHERE LTRIM(RTRIM(codpro)) = LTRIM(RTRIM(@codpro))
                  AND almacen = @almacen
                  AND LTRIM(RTRIM(lote)) = LTRIM(RTRIM(@lote))
            `);

        if (check.recordset.length > 0) {
            return res.status(409).json({ message: 'Ya existe un saldo con esas claves' });
        }

        await pool.request()
            .input('codpro', sql.VarChar, codproReal)
            .input('almacen', sql.Int, almacenNum)
            .input('lote', sql.Char(15), lote || 'LOTE')
            .input('vencimiento', vencimiento ? sql.SmallDateTime : null, vencimiento || null)
            .input('saldo', sql.Decimal(9, 2), saldoNum)
            .input('protocolo', sql.Bit, protocolo === true || protocolo === 1 || protocolo === '1' ? 1 : 0)
            .query("INSERT INTO MPRestaurante.dbo.Saldos (codpro, almacen, lote, vencimiento, saldo, protocolo) VALUES (@codpro, @almacen, @lote, @vencimiento, @saldo, @protocolo)");

        res.status(201).json({
            message: 'Saldo creado',
            codpro: String(codpro).trim(),
            almacen: almacenNum,
            lote: String(lote).trim()
        });
    } catch (e) {
        console.error('Error creando saldo:', e);
        res.status(500).json({ message: 'Error al crear registro' });
    }
});

// PUT /api/mobile/saldos/:codpro/:almacen/:lote - Actualizar registro
app.put('/api/mobile/saldos/:codpro/:almacen/:lote', isAuthenticated, requierePermiso('saldos'), async (req, res) => {
    const { codpro, almacen, lote } = req.params;
    const { vencimiento, saldo, protocolo } = req.body;
    const almacenNum = Number(almacen);

    if (!almacen || !Number.isInteger(almacenNum) || almacenNum <= 0) {
        return res.status(400).json({ message: 'Almacén no válido' });
    }

    if (saldo == null) {
        return res.status(400).json({ message: 'Saldo es requerido' });
    }

    const saldoNum = parseFloat(saldo);
    if (isNaN(saldoNum)) {
        return res.status(400).json({ message: 'Saldo no válido' });
    }

    try {
        const pool = await getConnection();
        const result = await pool.request()
            .input('codpro', sql.VarChar, String(codpro).trim())
            .input('almacen', sql.Int, almacenNum)
            .input('lote', sql.VarChar, String(lote).trim())
            .input('vencimiento', vencimiento ? sql.SmallDateTime : null, vencimiento || null)
            .input('saldo', sql.Decimal(9, 2), saldoNum)
            .input('protocolo', sql.Bit, protocolo === true || protocolo === 1 || protocolo === '1' ? 1 : 0)
            .query(`
                UPDATE MPRestaurante.dbo.Saldos
                SET vencimiento = @vencimiento, saldo = @saldo, protocolo = @protocolo
                WHERE LTRIM(RTRIM(codpro)) = LTRIM(RTRIM(@codpro))
                  AND almacen = @almacen
                  AND LTRIM(RTRIM(lote)) = LTRIM(RTRIM(@lote))
            `);

        if (result.rowsAffected[0] === 0) {
            return res.status(404).json({ message: 'Registro no encontrado' });
        }

        res.json({ message: 'Saldo actualizado' });
    } catch (e) {
        console.error('Error actualizando saldo:', e);
        res.status(500).json({ message: 'Error al actualizar registro' });
    }
});

// DELETE /api/mobile/saldos/:codpro/:almacen/:lote - Eliminar registro
app.delete('/api/mobile/saldos/:codpro/:almacen/:lote', isAuthenticated, requierePermiso('saldos'), async (req, res) => {
    const { codpro, almacen, lote } = req.params;
    const almacenNum = Number(almacen);

    if (!almacen || !Number.isInteger(almacenNum) || almacenNum <= 0) {
        return res.status(400).json({ message: 'Almacén no válido' });
    }

    try {
        const pool = await getConnection();
        const result = await pool.request()
            .input('codpro', sql.VarChar, String(codpro).trim())
            .input('almacen', sql.Int, almacenNum)
            .input('lote', sql.VarChar, String(lote).trim())
            .query(`
                DELETE FROM MPRestaurante.dbo.Saldos
                WHERE LTRIM(RTRIM(codpro)) = LTRIM(RTRIM(@codpro))
                  AND almacen = @almacen
                  AND LTRIM(RTRIM(lote)) = LTRIM(RTRIM(@lote))
            `);

        if (result.rowsAffected[0] === 0) {
            return res.status(404).json({ message: 'Registro no encontrado' });
        }

        res.json({ message: 'Saldo eliminado' });
    } catch (e) {
        console.error('Error eliminando saldo:', e);
        res.status(500).json({ message: 'Error al eliminar registro' });
    }
});

// ==============================================================
//  REVISIÓN DE DATOS EN LA NUBE (CÓDIGO DE RENDER RESTAURADO)
// ==============================================================
app.post('/api/revision-nube', isAuthenticated, requierePermiso('herramientas'), async (req, res) => {
    const { empresa, turno, fechaInicio, fechaFin } = req.body;
    if (!exigirEmpresa(req, res, empresa, 'codigo_producto')) return;
    let idEmpresa, idCajero, prefixTicket;
    if (empresa === '02') { idEmpresa = 2; idCajero = 2; prefixTicket = 'T001'; }
    else if (empresa === '04') { idEmpresa = 4; idCajero = 4; prefixTicket = 'T002'; }
    else if (empresa === '06') { idEmpresa = 6; idCajero = 6; prefixTicket = 'T005'; }
    else { return res.status(400).json({ message: 'Empresa no válida' }); }

    const idTurno = parseInt(turno);
    try {
        const pool = await getConnection();
        // Consultas
        const qDoccab = await pool.request().input('emp', sql.Int, idEmpresa).input('turno', sql.Int, idTurno).input('f1', sql.VarChar, fechaInicio).input('f2', sql.VarChar, fechaFin)
            .query(`SELECT MIN(Numero) as First, MAX(Numero) as Last, COUNT(*) as Total FROM Doccab WHERE Empresa = @emp AND Turno = @turno AND Eliminado = 0 AND CAST(Fecha AS DATE) BETWEEN @f1 AND @f2`);

        const qDocdet = await pool.request().input('emp', sql.Int, idEmpresa).input('turno', sql.Int, idTurno).input('f1', sql.VarChar, fechaInicio).input('f2', sql.VarChar, fechaFin)
            .query(`SELECT MIN(Numero) as First, MAX(Numero) as Last, COUNT(*) as Total FROM Docdet WHERE Empresa = @emp AND Turno = @turno AND Numero IN (SELECT Numero FROM Doccab WHERE Empresa=@emp AND Turno=@turno AND CAST(Fecha AS DATE) BETWEEN @f1 AND @f2)`);

        const qCaja = await pool.request().input('cajero', sql.Int, idCajero).input('tipoCaja', sql.Int, idTurno).input('f1', sql.VarChar, fechaInicio).input('f2', sql.VarChar, fechaFin)
            .query(`SELECT MIN(Numero) as First, MAX(Numero) as Last, COUNT(*) as Total FROM Caja WHERE Cajero = @cajero AND TipoCaja = @tipoCaja AND Tipo = 2 AND Eliminado = 0 AND CAST(Fecha AS DATE) BETWEEN @f1 AND @f2`);

        const qTicketC = await pool.request().input('prefix', sql.VarChar, prefixTicket + '%').input('turno', sql.Int, idTurno).input('f1', sql.VarChar, fechaInicio).input('f2', sql.VarChar, fechaFin)
            .query(`SELECT MIN(NroTicket) as First, MAX(NroTicket) as Last, COUNT(*) as Total FROM Ticket_c WHERE NroTicket LIKE @prefix AND Turno = @turno AND CAST(Fecha AS DATE) BETWEEN @f1 AND @f2`);

        const rangeTickets = qTicketC.recordset[0];
        let qTicketD = { recordset: [{ First: null, Last: null, Total: 0 }] };
        let qPagos = { recordset: [{ First: null, Last: null, Total: 0 }] };

        if (rangeTickets.Total > 0) {
            qTicketD = await pool.request().input('minT', sql.VarChar, rangeTickets.First).input('maxT', sql.VarChar, rangeTickets.Last)
                .query(`SELECT MIN(NroTicket) as First, MAX(NroTicket) as Last, COUNT(*) as Total FROM Ticket_d WHERE NroTicket >= @minT AND NroTicket <= @maxT`);
            qPagos = await pool.request().input('minT', sql.VarChar, rangeTickets.First).input('maxT', sql.VarChar, rangeTickets.Last)
                .query(`SELECT MIN(NroTicket) as First, MAX(NroTicket) as Last, COUNT(*) as Total FROM Pagos_Tickets WHERE NroTicket >= @minT AND NroTicket <= @maxT`);
        }
        res.json({ doccab: qDoccab.recordset[0], docdet: qDocdet.recordset[0], caja: qCaja.recordset[0], ticket_c: rangeTickets, ticket_d: qTicketD.recordset[0], pagos: qPagos.recordset[0] });
    } catch (error) { res.status(500).json({ message: 'Error' }); }
});

// ==========================================
//  CONFIGURADOR DE ACTUALIZACIONES ERP (ADMIN)
// ==========================================

// Valores por defecto (migrados del .bat original) si no hay configuración en BD
const ACTUALIZACION_DEFAULTS = {
    drive_id: '1LFzUE6xf3kwR2QlfwsJ2qOZY0OGxBR_J',
    zip_name: 'actualizacionSedim.zip',
    sha256: 'aaf342cb0cdb1fa5d0e021a2750bd127ece3138d813e54dc53b4e62a79b38cc4'
};

function requiereConfigActualizaciones(req, res, next) {
    if (!usuarioActual(req).permisos.includes('config_actualizaciones')) return res.status(403).json({ message: 'Sin permisos' });
    next();
}

// Extrae el ID de archivo de un enlace de Google Drive
// Soporta: /file/d/ID/view..., ?id=ID, uc?id=ID, /d/ID
function extraerDriveId(url) {
    const m = String(url || '').match(/(?:\/file\/d\/|[?&]id=|\/d\/)([A-Za-z0-9_-]{10,})/);
    return m ? m[1] : null;
}

app.get('/api/admin/config-actualizaciones', isAuthenticated, requiereConfigActualizaciones, async (req, res) => {
    try {
        const pool = await getConnection();
        const activo = await pool.request()
            .query('SELECT TOP 1 * FROM Actualizaciones_ERP WHERE activo = 1 ORDER BY fecha_creacion DESC');
        const historial = await pool.request()
            .query('SELECT TOP 20 id, drive_url, zip_name, sha256, nota, creado_por, fecha_creacion FROM Actualizaciones_ERP ORDER BY fecha_creacion DESC');
        res.json({ activo: activo.recordset[0] || null, historial: historial.recordset });
    } catch (e) {
        console.error(e);
        res.status(500).json({ message: 'Error al obtener la configuración' });
    }
});

app.post('/api/admin/config-actualizaciones', isAuthenticated, requiereConfigActualizaciones, async (req, res) => {
    try {
        const { drive_url, sha256, nota } = req.body;
        const driveId = extraerDriveId(drive_url);
        if (!driveId) return res.status(400).json({ message: 'El enlace de Google Drive no es válido' });

        let hash = null;
        if (sha256 && String(sha256).trim() !== '') {
            hash = String(sha256).trim().toLowerCase();
            if (!/^[a-f0-9]{64}$/.test(hash)) return res.status(400).json({ message: 'El SHA256 debe ser un valor hexadecimal de 64 caracteres' });
        }

        const pool = await getConnection();
        const transaccion = new sql.Transaction(pool);
        await transaccion.begin();
        try {
            await new sql.Request(transaccion).query('UPDATE Actualizaciones_ERP SET activo = 0 WHERE activo = 1');
            await new sql.Request(transaccion)
                .input('drive_id', sql.VarChar, driveId)
                .input('drive_url', sql.VarChar, String(drive_url).substring(0, 500))
                .input('zip_name', sql.VarChar, ACTUALIZACION_DEFAULTS.zip_name)
                .input('sha256', sql.VarChar, hash)
                .input('nota', sql.VarChar, nota && String(nota).trim() !== '' ? String(nota).trim().substring(0, 300) : null)
                .input('creado_por', sql.VarChar, usuarioActual(req).usuario)
                .query(`INSERT INTO Actualizaciones_ERP (drive_id, drive_url, zip_name, sha256, nota, activo, creado_por)
                        VALUES (@drive_id, @drive_url, @zip_name, @sha256, @nota, 1, @creado_por)`);
            await transaccion.commit();
        } catch (errTx) {
            await transaccion.rollback();
            throw errTx;
        }
        res.json({ message: 'Configuración guardada. El instalador .BAT se generará con este enlace.', drive_id: driveId });
    } catch (e) {
        console.error(e);
        res.status(500).json({ message: 'Error al guardar la configuración' });
    }
});

// ==========================================
//  DESCARGA INSTALADOR ACTUALIZACION ERP NUBE
//  Genera el .bat dinámicamente con la config activa de BD
// ==========================================
app.get('/api/herramientas/actualizar-erp', isAuthenticated, async (req, res) => {
    if (!usuarioActual(req).permisos.includes('herramientas')) return res.status(403).json({ message: 'Sin permisos' });
    try {
        const cfg = { ...ACTUALIZACION_DEFAULTS };
        try {
            const pool = await getConnection();
            const r = await pool.request()
                .query('SELECT TOP 1 drive_id, zip_name, sha256 FROM Actualizaciones_ERP WHERE activo = 1 ORDER BY fecha_creacion DESC');
            if (r.recordset.length > 0) {
                cfg.drive_id = r.recordset[0].drive_id;
                cfg.zip_name = r.recordset[0].zip_name || ACTUALIZACION_DEFAULTS.zip_name;
                cfg.sha256 = r.recordset[0].sha256 || '';
            }
        } catch (dbErr) { console.error('Config de actualización no disponible en BD, usando valores por defecto:', dbErr.message); }

        const plantilla = fs.readFileSync(path.join(__dirname, 'updates', 'Actualizar_ERP_Nube.bat'), 'utf8');
        const contenido = plantilla
            .replace(/@@DRIVE_ID@@/g, cfg.drive_id)
            .replace(/@@ZIP_NAME@@/g, cfg.zip_name)
            .replace(/@@ZIP_SHA256@@/g, cfg.sha256 || '');

        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('Content-Disposition', 'attachment; filename="Actualizar_ERP_Nube.bat"');
        res.send(contenido);
    } catch (e) {
        console.error(e);
        // Fallback: servir el archivo original si la generación falla
        res.download(path.join(__dirname, 'updates', 'Actualizar_ERP_Nube.bat'), 'Actualizar_ERP_Nube.bat');
    }
});

// ==========================================
//  VALIDACIONES DE SEGURIDAD (NUEVO)
// ==========================================
app.post('/api/validate-password', isAuthenticated, async (req, res) => {
    const { clave, tipo } = req.body; // tipo='COMISION'
    try {
        const pool = await getConnection();

        // Buscamos la clave en la tabla Tablas (n_codtabla 603)
        // Asumimos que la clave numérica está en 'conversion' como 1302.00
        const result = await pool.request()
            .input('nombreClave', sql.VarChar, 'CLAVE' + tipo) // Ej: CLAVECOMISION
            .query("SELECT conversion FROM Tablas WHERE n_codtabla = 603 AND c_describe = @nombreClave");

        if (result.recordset.length === 0) {
            return res.json({ success: false, message: 'Configuración no encontrada' });
        }

        const claveCorrecta = result.recordset[0].conversion; // 1302

        // Comparamos (convertimos a string para asegurar)
        if (parseFloat(clave) === parseFloat(claveCorrecta)) {
            res.json({ success: true });
        } else {
            res.json({ success: false, message: 'Contraseña incorrecta' });
        }
    } catch (e) {
        console.error(e);
        res.status(500).json({ success: false, message: 'Error de servidor' });
    }
});

// ==============================================
//  NUEVO: MÓDULO PRODUCTOS ALMACÉN (Operaciones)
// ==============================================

//Middleware o validación de rutas
const checkOperaciones = (req, res, next) => {
    // Permitir si tiene permiso 'operaciones' O 'equipos' (por si acaso) o es admin
    // En tu lógica actual:
    if (usuarioActual(req) && usuarioActual(req).permisos.includes('operaciones')) {
        next();
    } else {
        res.status(403).send('Sin permisos de Operaciones');
    }
};


// De los 07 solo se manejan Insumo e Insumo - Producto.
const SQL_07_VISIBLE = "(P.CodPro NOT LIKE '07%' OR P.Tipo IN (1, 2))";
// Productos activos cuya receta usa el producto P.
const SQL_EN_RECETAS = `(SELECT COUNT(DISTINCT R.codProd) FROM Recetas R
                    INNER JOIN Productos D ON D.CodPro = R.codProd AND D.Eliminado = 0 WHERE R.CodInsumo = P.CodPro)`;

// 1. Cargar Listas Auxiliares (ACTUALIZADO CON VALORES)
app.get('/api/productos/listas', isAuthenticated, checkOperaciones, async (req, res) => {
    try {
        const pool = await getConnection();

        // Consultas paralelas
        const pLineas = pool.request().query("SELECT CodLinea, Descripcion FROM Lineas ORDER BY Descripcion");
        const pProveedores = pool.request().query("SELECT CodProv, Razon FROM Proveedores WHERE Eliminado = 0 ORDER BY Razon");
        const pUnidades = pool.request().query("SELECT n_numero, c_describe FROM Tablas WHERE n_codtabla = 536 ORDER BY c_describe");
        // NUEVO: Consultar tabla Valores
        const pValores = pool.request().query("SELECT c_valor, n_valor FROM Valores WHERE c_valor IN ('Igv', 'Igvv')");

        const [lineas, proveedores, unidades, valores] = await Promise.all([pLineas, pProveedores, pUnidades, pValores]);

        const tiposProducto = [{ id: 1, nombre: 'Insumo' }, { id: 2, nombre: 'Insumo - Producto' }, { id: 3, nombre: 'Producto' }, { id: 4, nombre: 'Servicio' }];

        res.json({
            lineas: lineas.recordset,
            proveedores: proveedores.recordset,
            unidades: unidades.recordset,
            tipos: tiposProducto,
            valores: valores.recordset // Enviamos los porcentajes al front
        });
    } catch (e) { res.status(500).send('Error listas'); }
});

// 2. Clases
app.get('/api/productos/clases/:codLinea', isAuthenticated, checkOperaciones, async (req, res) => {
    try {
        const pool = await getConnection();
        const result = await pool.request().input('linea', sql.Int, req.params.codLinea).query("SELECT CodClase, Descripcion FROM Clases WHERE CodLinea = @linea ORDER BY Descripcion");
        res.json(result.recordset);
    } catch (e) { res.status(500).send('Error clases'); }
});

// 3. Nuevo Código
app.get('/api/productos/nuevo-codigo/:empresa', isAuthenticated, checkOperaciones, async (req, res) => {
    const { empresa } = req.params;
    if (!exigirEmpresa(req, res, empresa, 'codigo_producto')) return;
    try {
        const pool = await getConnection();
        const result = await pool.request().input('prefijo', sql.VarChar, empresa + '%').query("SELECT TOP 1 CodPro FROM Productos WHERE CodPro LIKE @prefijo ORDER BY CodPro DESC");
        let nuevoCodigo = result.recordset.length === 0 ? `${empresa}0000` : (() => {
            const numero = parseInt(result.recordset[0].CodPro.substring(2), 10) + 1;
            return empresa + String(numero).padStart(4, '0');
        })();
        res.json({ codigo: nuevoCodigo });
    } catch (e) { res.status(500).send('Error código'); }
});

// 4. Buscar Productos. En Cocineria también salen los 07, solo de tipo Insumo e Insumo - Producto.
app.get('/api/productos/buscar', isAuthenticated, checkOperaciones, async (req, res) => {
    const { q, empresa, page, tipo } = req.query; // tipo opcional: 1 a 4
    if (!exigirEmpresa(req, res, empresa, 'codigo_producto')) return;
    const pageNum = Math.max(1, parseInt(page) || 1);
    const pageSize = 50;
    const offset = (pageNum - 1) * pageSize;

    try {
        const pool = await getConnection();
        const request = pool.request();

        let query = `
            SELECT P.CodPro, P.Nombre, P.Tipo, L.Descripcion as Linea, P.Unimed, T.c_describe as UnidadNombre,
                   P.Stock, P.Costo, P.PventaMa, ${SQL_EN_RECETAS} AS EnRecetas
            FROM Productos P
            LEFT JOIN Lineas L ON P.Clinea = L.CodLinea
            LEFT JOIN Tablas T ON T.n_codtabla = 536 AND T.n_numero = P.Unimed
            WHERE P.Eliminado = 0 
              AND (P.CodPro LIKE @empresaLike${empresa === '02' ? " OR (P.Tipo IN (1, 2) AND P.CodPro LIKE '07%')" : ''})
        `;
        request.input('empresaLike', sql.VarChar, `${empresa}%`);

        if (['1', '2', '3', '4'].includes(tipo)) {
            query += " AND P.Tipo = @tipo";
            request.input('tipo', sql.Int, Number(tipo));
        }

        if (q && q !== 'undefined' && q.trim() !== '') {
            query += " AND (P.Nombre LIKE @qLike OR P.CodPro LIKE @qLike)";
            request.input('qLike', sql.VarChar, `%${q}%`);
        }

        query += " ORDER BY P.Nombre ASC, P.CodPro ASC OFFSET @offset ROWS FETCH NEXT @pageSize ROWS ONLY";
        request.input('offset', sql.Int, offset);
        request.input('pageSize', sql.Int, pageSize);

        const result = await request.query(query);
        res.json(result.recordset);
    } catch (e) {
        console.error("Error búsqueda:", e);
        res.status(500).send('Error buscar');
    }
});

// 5. Obtener Producto por ID
app.get('/api/productos/:id', isAuthenticated, checkOperaciones, async (req, res) => {
    try {
        const codigoEmpresa = empresaDePrefijo(await empresaDeProducto(req.params.id));
        if (!exigirEmpresa(req, res, codigoEmpresa, 'codigo_producto')) return;
        const pool = await getConnection();
        const result = await pool.request().input('id', sql.Char(10), req.params.id).query(`
            SELECT P.*, (SELECT TOP 1 C.Descripcion FROM Clases C WHERE C.CodClase = P.Clase) AS ClaseNombre,
                   ${SQL_EN_RECETAS} AS EnRecetas
            FROM Productos P WHERE P.CodPro = @id AND P.Eliminado = 0 AND ${SQL_07_VISIBLE}`);
        if (result.recordset.length > 0) res.json(result.recordset[0]);
        else res.status(404).send('No encontrado');
    } catch (e) { res.status(500).send('Error producto'); }
});

// 6. Guardar/Editar Producto (CON LÓGICA DE PRECIOS Y COMISIONES)
app.post('/api/productos', isAuthenticated, checkOperaciones, async (req, res) => {
    const p = req.body;
    try {
        const prefijo = String(p.CodPro || '').slice(0, 2);
        if (!exigirEmpresa(req, res, empresaDePrefijo(prefijo), 'codigo_producto')) return;
        if (p.isNew && prefijo === PREFIJO_07) {
            return res.status(400).json({ message: 'Los productos nuevos de Cocineria llevan código 02.' });
        }
        // Al editar, costo, precio y comisión solo se graban si el usuario los cambió: la ficha los muestra redondeados.
        if (!p.isNew && [p.costoEditado, p.precioEditado, p.comisionEditada].some(v => typeof v !== 'boolean')) {
            return res.status(409).json({ message: 'La página está desactualizada. Recárguela y vuelva a editar el producto.' });
        }
        // El costo de los insumos se ingresa sin IGV y va igual en Costo y CosReal, como en el ERP.
        const costoReal = Number(p.CosReal || 0);
        const costo = esInsumo(p.Tipo) ? costoReal : Number(p.Costo || 0);
        if ((p.isNew || p.costoEditado) && !(costoReal >= 0 && costo >= 0)) {
            return res.status(400).json({ message: 'Ingrese un costo válido.' });
        }
        const pool = await getConnection();

        if (!p.isNew) {
            const previo = await pool.request().input('id', sql.Char(10), p.CodPro).query(`
                SELECT P.Tipo, ${SQL_EN_RECETAS} AS EnRecetas,
                       (SELECT COUNT(*) FROM Recetas R WHERE R.codProd = P.CodPro) AS InsumosReceta
                FROM Productos P WHERE P.CodPro = @id AND P.Eliminado = 0 AND ${SQL_07_VISIBLE}`);
            const actual = previo.recordset[0];
            if (!actual) return res.status(404).json({ message: 'El producto ya no está activo.' });
            const rechazo = rechazoCambioTipo({
                prefijo, tipo: actual.Tipo, enRecetas: actual.EnRecetas, insumosReceta: actual.InsumosReceta
            }, p.Tipo);
            if (rechazo) return res.status(409).json({ message: rechazo });
        }

        // --- PASO 1: OBTENER FACTOR IGVV DE LA BD ---
        // Consultamos el porcentaje actual (Ej: 10.50)
        const valResult = await pool.request()
            .query("SELECT TOP 1 n_valor FROM Valores WHERE c_valor = 'Igvv'");

        let igvvPct = 10.50; // Valor de respaldo por seguridad
        if (valResult.recordset.length > 0) {
            igvvPct = valResult.recordset[0].n_valor;
        }

        // Calculamos el factor (Ej: 1 + 10.5/100 = 1.105)
        const factor = 1 + (igvvPct / 100);

        // --- REGLA 2: CÁLCULO DE PRECIOS ---
        const precioFinal = parseFloat(p.PventaMa) || 0;

        // Calculamos la base dividiendo por el factor dinámico
        let valorVentaBase = precioFinal;

        // Solo dividimos si el producto es Afecto al impuesto
        if (p.Afecto) {
            valorVentaBase = precioFinal / factor;
        }

        // --- REGLA 3: COMISIONES ---
        const comision = parseFloat(p.Comision) || 0;
        let comH = 0, comV = 0, comR = 0; // Inicializar en 0 por defecto

        // Si hay comisión, replicamos el valor (o 0 si así se requiere)
        if (comision !== 0) {
            comH = comision; comV = comision; comR = comision;
        }

        const request = pool.request()
            .input('cod', sql.Char(10), p.CodPro)
            .input('nom', sql.VarChar(70), p.Nombre)
            .input('bar', sql.Char(15), p.CodBar || '')
            .input('lin', sql.Int, p.Clinea)
            .input('cla', sql.Int, p.Clase)
            .input('pro', sql.Char(4), p.CodProv)
            .input('pes', sql.Decimal(9, 3), p.Peso || 0)
            .input('min', sql.Decimal(9, 2), p.Minimo || 0)
            .input('stk', sql.Decimal(9, 2), p.Stock || 0)
            .input('afe', sql.Bit, p.Afecto)
            .input('tip', sql.Int, p.Tipo)
            .input('cos', sql.Money, costo)

            // USAMOS EL VALOR CALCULADO DINÁMICAMENTE
            .input('pvm', sql.Money, valorVentaBase)
            .input('pvi', sql.Money, valorVentaBase)

            .input('uni', sql.Int, p.Unimed)
            .input('com', sql.Float, comision)

            // COMISIONES
            .input('comH', sql.Decimal(9, 2), comH)
            .input('comV', sql.Decimal(9, 2), comV)
            .input('comR', sql.Decimal(9, 2), comR)

            .input('reg', sql.Char(50), p.RegSanit || '')
            .input('tem', sql.Int, p.TemMax ?? p.TempMax ?? 0)
            .input('tmi', sql.Int, p.TemMin || 0)
            .input('cre', sql.Money, costoReal);

        if (p.isNew) {
            await request.query(`
                INSERT INTO Productos (CodPro, Nombre, CodBar, Clinea, Clase, CodProv, Peso, Minimo, Stock, Afecto, Tipo, Costo, PventaMa, PventaMi, Unimed, Comision, ComisionH, ComisionV, ComisionR, RegSanit, TemMax, TemMin, CosReal, Eliminado) 
                VALUES (@cod, @nom, @bar, @lin, @cla, @pro, @pes, @min, @stk, @afe, @tip, @cos, @pvm, @pvi, @uni, @com, @comH, @comV, @comR, @reg, @tem, @tmi, @cre, 0)
            `);
        } else {
            const importes = (p.costoEditado ? ', Costo=@cos, CosReal=@cre' : '')
                + (p.precioEditado ? ', PventaMa=@pvm, PventaMi=@pvi' : '')
                + (p.comisionEditada ? ', Comision=@com, ComisionH=@comH, ComisionV=@comV, ComisionR=@comR' : '');
            const result = await request.query(`
                UPDATE Productos SET
                Nombre=@nom, CodBar=@bar, Clinea=@lin, Clase=@cla, CodProv=@pro, Peso=@pes, Afecto=@afe, Tipo=@tip,
                Unimed=@uni, TemMax=@tem, TemMin=@tmi${importes}
                WHERE CodPro=@cod AND Eliminado = 0
            `);
            if (!result.rowsAffected[0]) return res.status(404).json({ message: 'El producto ya no está activo.' });
        }
        res.json({ message: 'Guardado' });
    } catch (e) { console.error(e); res.status(500).send('Error guardando'); }
});

// Eliminar Producto (Lógico)
app.delete('/api/productos/:id', isAuthenticated, checkOperaciones, async (req, res) => {
    try {
        const codigoEmpresa = empresaDePrefijo(await empresaDeProducto(req.params.id));
        if (!exigirEmpresa(req, res, codigoEmpresa, 'codigo_producto')) return;
        const pool = await getConnection();

        // Si hubo movimientos desde la confirmación, volver a mostrar el saldo.
        const stock = req.query.stock;
        if (typeof stock !== 'string' || !stock.trim() || !Number.isFinite(Number(stock))) {
            return res.status(400).json({ message: 'Confirme el stock actual del producto.' });
        }
        const result = await pool.request()
            .input('id', sql.Char(10), req.params.id)
            .input('stock', sql.Decimal(9, 2), Number(stock))
            .query(`UPDATE Productos SET Eliminado = 1
                    WHERE CodPro = @id AND Eliminado = 0 AND COALESCE(Stock, 0) = @stock
                      AND (CodPro NOT LIKE '07%' OR Tipo IN (1, 2))`);
        if (!result.rowsAffected[0]) {
            return res.status(409).json({ message: 'El stock cambió o el producto ya no está activo. Revise el listado actualizado.' });
        }
        res.json({ message: 'Eliminado correctamente' });
    } catch (e) {
        console.error("Error eliminando producto:", e); // Para depuración
        res.status(500).send('Error eliminando producto');
    }
});

// ==========================================
//  REPORTES (SALIDA INSUMOS)
// ==========================================
function buildInsumosQuery(empresa, year, month, filters) {
    let whereClause = "WHERE (YEAR(T.fecha) = @year) AND (P.tipo < 3) AND (T.tipo = 2) AND (T.clase <> 2)";
    let almacenId = parseInt(empresa); whereClause += ` AND (T.Almacen = ${almacenId})`;
    if (month && month !== '0') whereClause += ` AND MONTH(T.fecha) = ${month}`;
    if (filters) {
        if (filters.linea) whereClause += ` AND L.Descripcion LIKE '%${filters.linea}%'`;
        if (filters.documento) whereClause += ` AND T.Documento LIKE '%${filters.documento}%'`;
        if (filters.codpro) whereClause += ` AND T.codpro LIKE '%${filters.codpro}%'`;
        if (filters.nombre) whereClause += ` AND P.Nombre LIKE '%${filters.nombre}%'`;
        if (filters.razon) whereClause += ` AND TB.c_describe LIKE '%${filters.razon}%'`;
    }
    return whereClause;
}

app.post('/api/reports/salida-insumos', isAuthenticated, async (req, res) => {
    if (!tienePermiso(req, 'reportes')) return res.status(403).json({ message: 'Sin permisos' });
    const { empresa, year, month, filters, page, pageSize } = req.body;
    if (!exigirEmpresa(req, res, empresa, 'codigo_producto')) return;
    const offset = (page - 1) * pageSize;
    try {
        const pool = await getConnection();
        const whereClause = buildInsumosQuery(empresa, year, month, filters);
        const dataQuery = `SELECT L.Descripcion AS Linea, T.Documento, FORMAT(T.Fecha, 'dd/MM/yyyy HH:mm') as Fecha, T.Almacen, T.codpro, P.Nombre, TB.c_describe AS Razon, T.Cantidad, ROUND(T.Cantidad * P.Costo, 2) AS Costo, 0 AS Total FROM dbo.Transacciones AS T INNER JOIN dbo.Productos AS P ON P.codpro = T.codpro INNER JOIN dbo.Tablas AS TB ON TB.n_codtabla = 9 AND TB.n_numero = T.clase INNER JOIN dbo.Lineas AS L ON L.CodLinea = P.Clinea ${whereClause} ORDER BY T.Fecha DESC OFFSET ${offset} ROWS FETCH NEXT ${pageSize} ROWS ONLY`;
        const totalsQuery = `SELECT COUNT(*) as TotalRegistros, SUM(T.Cantidad) as SumCantidad, SUM(ROUND(T.Cantidad * P.Costo, 2)) as SumCosto FROM dbo.Transacciones AS T INNER JOIN dbo.Productos AS P ON P.codpro = T.codpro INNER JOIN dbo.Tablas AS TB ON TB.n_codtabla = 9 AND TB.n_numero = T.clase INNER JOIN dbo.Lineas AS L ON L.CodLinea = P.Clinea ${whereClause}`;
        const dataResult = await pool.request().input('year', sql.Int, year).query(dataQuery);
        const totalsResult = await pool.request().input('year', sql.Int, year).query(totalsQuery);
        res.json({ data: dataResult.recordset, totals: totalsResult.recordset[0] });
    } catch (e) { res.status(500).json({ message: 'Error generando reporte' }); }
});

app.post('/api/reports/salida-insumos/export', isAuthenticated, async (req, res) => {
    if (!tienePermiso(req, 'reportes')) return res.status(403).send('Sin permisos');
    const { empresa, year, month, filters } = req.body;
    if (!exigirEmpresa(req, res, empresa, 'codigo_producto')) return;
    try {
        const pool = await getConnection();
        const whereClause = buildInsumosQuery(empresa, year, month, filters);
        const query = `SELECT L.Descripcion AS Linea, T.Documento, T.Fecha, T.Almacen, T.codpro, P.Nombre, TB.c_describe AS Razon, T.Cantidad, ROUND(T.Cantidad * P.Costo, 2) AS Costo FROM dbo.Transacciones AS T INNER JOIN dbo.Productos AS P ON P.codpro = T.codpro INNER JOIN dbo.Tablas AS TB ON TB.n_codtabla = 9 AND TB.n_numero = T.clase INNER JOIN dbo.Lineas AS L ON L.CodLinea = P.Clinea ${whereClause} ORDER BY T.Fecha DESC`;
        const result = await pool.request().input('year', sql.Int, year).query(query);
        const workbook = new ExcelJS.Workbook();
        const worksheet = workbook.addWorksheet('Salida Insumos');
        worksheet.columns = [{ header: 'Línea', key: 'Linea', width: 20 }, { header: 'Documento', key: 'Documento', width: 15 }, { header: 'Fecha', key: 'Fecha', width: 20 }, { header: 'Almacen', key: 'Almacen', width: 10 }, { header: 'CodPro', key: 'codpro', width: 10 }, { header: 'Nombre', key: 'Nombre', width: 30 }, { header: 'Razón', key: 'Razon', width: 25 }, { header: 'Cantidad', key: 'Cantidad', width: 10 }, { header: 'Costo', key: 'Costo', width: 10 }];
        worksheet.addRows(result.recordset);
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', 'attachment; filename=Reporte_Salidas.xlsx');
        await workbook.xlsx.write(res);
        res.end();
    } catch (e) { res.status(500).send('Error exportando'); }
});

//SECCION PARA APLICATIVO MÓVIL
//ESTOS SON SERVICIOS POR AHORA EXPLUSIVOS DE LA APP
// ==========================================
//  MÓDULO: GESTIÓN DE CLAVES (ADMIN)
// ==========================================

// 1. Obtener las claves (Solo tabla 603)
app.get('/api/admin/claves', isAuthenticated, async (req, res) => {
    // Seguridad: solo Administrador puede ver claves del sistema
    if (!esAdministrador(usuarioActual(req))) return res.status(403).json({ message: 'Acceso no autorizado' });

    try {
        const pool = await getConnection();
        // n_codtabla 603 son las claves del sistema
        const result = await pool.request()
            .query("SELECT n_numero, c_describe, conversion FROM Tablas WHERE n_codtabla = 603 ORDER BY n_numero");
        res.json(result.recordset);
    } catch (e) {
        console.error(e);
        res.status(500).send('Error al obtener claves');
    }
});

// 2. Actualizar una clave específica
app.put('/api/admin/claves/:id', isAuthenticated, async (req, res) => {
    // Seguridad: solo Administrador puede modificar claves del sistema
    if (!esAdministrador(usuarioActual(req))) return res.status(403).json({ message: 'Acceso no autorizado' });

    const { id } = req.params; // Esto será el n_numero
    const { valor } = req.body; // Nuevo valor de 'conversion'

    try {
        const pool = await getConnection();
        await pool.request()
            .input('id', sql.Int, id)
            .input('val', sql.Float, valor) // Float o Decimal según tu DB, Float suele servir para 1302.00
            .query("UPDATE Tablas SET conversion = @val WHERE n_codtabla = 603 AND n_numero = @id");

        res.json({ message: 'Clave actualizada' });
    } catch (e) {
        console.error(e);
        res.status(500).send('Error al actualizar');
    }
});


// Endpoint para llenar el combo de Empresas (Cajeros)
app.get('/api/reports/listas/empresas', isAuthenticated, async (req, res) => {
    res.json((usuarioActual(req).empresas || []).map(empresa => ({ n_numero: empresa.tabla200_numero, c_describe: empresa.nombre_visible })));
});


//nuevo modulo referente a cargo caja reporte
// ==========================================
//  MÓDULO: REPORTES -- actualizado a saldo de proveedores al crédito
// ==========================================

function buildSaldoProveedoresQuery(filters) {
    let where = " WHERE 1=1 ";

    if (filters.verSaldo === 'pendientes') {
        where += " AND cp.Saldo <> 0 ";
    } else if (filters.verSaldo === 'cero') {
        where += " AND cp.Saldo = 0 ";
    }

    if (filters.q && filters.q.trim() !== '') {
        where += " AND (prov.Razon LIKE @q OR cp.Documento LIKE @q) ";
    }

    if (filters.fInicio && filters.fFin && filters.fInicio !== "" && filters.fFin !== "") {
        where += " AND cp.FechaF >= @f1 AND cp.FechaF <= @f2 ";
    }

    return where;
}

app.post('/api/reports/saldo-proveedores', isAuthenticated, async (req, res) => {
    if (!esAdministrador(usuarioActual(req))) return res.status(403).json({ message: 'Reporte disponible solo para Administrador' });
    const { filters, page, pageSize } = req.body;
    const offset = (page - 1) * pageSize;

    try {
        const pool = await getConnection();
        const request = pool.request();

        request.input('offset', sql.Int, offset);
        request.input('limit', sql.Int, pageSize);

        if (filters.q && filters.q.trim() !== '') {
            request.input('q', sql.VarChar, `%${filters.q.trim()}%`);
        }

        if (filters.fInicio && filters.fFin && filters.fInicio !== "" && filters.fFin !== "") {
            request.input('f1', sql.VarChar, filters.fInicio);
            request.input('f2', sql.VarChar, filters.fFin + ' 23:59:59');
        }

        const whereClause = buildSaldoProveedoresQuery(filters);

        const query = `
            SELECT 
                    LTRIM(RTRIM(ISNULL(prov.Razon, cp.CodProv))) AS Proveedor,
                    LTRIM(RTRIM(cp.Documento)) AS Documento,
                    LTRIM(RTRIM(ISNULL(tab.c_describe, 'No Definido'))) AS TipoProveedor,
                    CONVERT(VARCHAR(10), cp.FechaF, 103) AS FechaF_Str, -- Formato dd/mm/yyyy
                    CONVERT(VARCHAR(10), cp.FechaV, 103) AS FechaV_Str, -- Formato dd/mm/yyyy
                    cp.FechaP,
                    cp.Importe,
                    cp.Saldo,
                    DATEDIFF(day, cp.FechaV, GETDATE()) AS DiasVencidos
            FROM dbo.CtaProveedor cp
            LEFT JOIN dbo.Proveedores prov ON LTRIM(RTRIM(cp.CodProv)) = LTRIM(RTRIM(prov.CodProv))
            LEFT JOIN dbo.Tablas tab ON tab.n_codtabla = 221 AND tab.n_numero = prov.TipoProv
            ${whereClause}
            ORDER BY cp.FechaF DESC
            OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY
        `;

        const result = await request.query(query);
        res.json({ data: result.recordset });
    } catch (e) {
        console.error(e);
        res.status(500).json({ message: "Error en servidor" });
    }
});

app.post('/api/reports/saldo-proveedores/export', isAuthenticated, async (req, res) => {
    if (!esAdministrador(usuarioActual(req))) return res.status(403).json({ message: 'Reporte disponible solo para Administrador' });
    const { filters } = req.body;
    try {
        const pool = await getConnection();
        const request = pool.request();

        if (filters.q && filters.q.trim() !== '') {
            request.input('q', sql.VarChar, `%${filters.q.trim()}%`);
        }

        if (filters.fInicio && filters.fFin && filters.fInicio !== "" && filters.fFin !== "") {
            request.input('f1', sql.VarChar, filters.fInicio);
            request.input('f2', sql.VarChar, filters.fFin + ' 23:59:59');
        }

        const whereClause = buildSaldoProveedoresQuery(filters);

        const query = `
            SELECT 
                LTRIM(RTRIM(ISNULL(prov.Razon, cp.CodProv))) AS Proveedor,
                LTRIM(RTRIM(cp.Documento)) AS Documento, 
                LTRIM(RTRIM(ISNULL(tab.c_describe, 'No Definido'))) AS TipoProveedor,
                cp.FechaF, cp.FechaV, cp.FechaP, cp.Importe, cp.Saldo,
                DATEDIFF(day, cp.FechaV, GETDATE()) AS DiasVencidos
            FROM dbo.CtaProveedor cp
            LEFT JOIN dbo.Proveedores prov ON LTRIM(RTRIM(cp.CodProv)) = LTRIM(RTRIM(prov.CodProv))
            LEFT JOIN dbo.Tablas tab ON tab.n_codtabla = 221 AND tab.n_numero = prov.TipoProv
            ${whereClause}
            ORDER BY cp.FechaF DESC
        `;

        const result = await request.query(query);
        const workbook = new ExcelJS.Workbook();
        const worksheet = workbook.addWorksheet('Saldos');

        worksheet.columns = [
            { header: 'PROVEEDOR', key: 'Proveedor', width: 40 },
            { header: 'DOCUMENTO', key: 'Documento', width: 20 },
            { header: 'TIPO', key: 'TipoProveedor', width: 15 },
            { header: 'EMISIÓN', key: 'FechaF', width: 12 },
            { header: 'VENCIMIENTO', key: 'FechaV', width: 12 },
            { header: 'DÍAS VENC.', key: 'DiasVencidos', width: 10 },
            { header: 'IMPORTE', key: 'Importe', width: 12 },
            { header: 'SALDO', key: 'Saldo', width: 12 },
            { header: 'ESTADO', key: 'Estado', width: 12 }
        ];

        result.recordset.forEach(row => {
            worksheet.addRow({
                ...row,
                Estado: row.Saldo <= 0 ? 'CANCELADO' : 'PENDIENTE',
                FechaF: row.FechaF ? new Date(row.FechaF).toLocaleDateString('es-PE') : '',
                FechaV: row.FechaV ? new Date(row.FechaV).toLocaleDateString('es-PE') : ''
            });
        });

        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', 'attachment; filename=ReporteSaldosProv.xlsx');
        await workbook.xlsx.write(res);
        res.end();
    } catch (e) { res.status(500).send('Error exportando'); }
});

// ---------

function buildCargosQuery(empresa, year, month, turno, filters) {
    // Mapeo: '02' -> 2, '04' -> 4, '06' -> 6 (Para el campo Cajero)
    let cajeroId = parseInt(empresa);

    // Base de la consulta (Replicando la lógica de VIEW v_CargosDeCaja)
    let whereClause = `
        WHERE (c.Tipo = 1) 
        AND (c.Eliminado = 0) 
        AND (c.Razon <> 61) 
        AND (c.Cajero = ${cajeroId})
        AND (YEAR(c.Fecha) = @year)
    `;

    if (month && month !== '0') whereClause += ` AND MONTH(c.Fecha) = ${month}`;

    if (turno && turno !== '0') whereClause += ` AND c.TipoCaja = ${turno}`;

    // Filtros dinámicos por columna
    if (filters) {
        if (filters.razon) whereClause += ` AND t1.c_describe LIKE '%${filters.razon}%'`;
        if (filters.documento) whereClause += ` AND c.Documento LIKE '%${filters.documento}%'`;
        if (filters.empresa) whereClause += ` AND c.Empresa LIKE '%${filters.empresa}%'`;
        // Se puede agregar mas filtros si es necesario
        //OdenfisNotes
    }
    return whereClause;
}

// Endpoint: Obtener Datos Cargos Caja
app.post('/api/reports/cargos-caja', isAuthenticated, async (req, res) => {
    // Validar Rol (Solo Admin, usa el permiso 'reportes')
    if (!tienePermiso(req, 'reportes')) return res.status(403).json({ message: 'Sin permisos' });

    const { empresa, year, month, turno, filters, page, pageSize } = req.body;
    if (!exigirEmpresa(req, res, empresa, 'tabla200_numero')) return;
    const offset = (page - 1) * pageSize;

    try {
        const pool = await getConnection();
        const whereClause = buildCargosQuery(empresa, year, month, turno, filters);

        // Query Principal (Datos)
        const dataQuery = `
            SELECT 
                t1.c_describe AS Razon,
                FORMAT(c.Fecha, 'dd/MM/yyyy HH:mm') as Fecha,
                c.Documento,
                c.Empresa AS DetalleEmpresa, -- Columna G del excel
                c.Monto,
                t3.c_describe AS Emp,
                c.TipoCaja AS Turno,
                YEAR(c.Fecha) AS Anio
            FROM dbo.Caja AS c 
            INNER JOIN dbo.Tablas AS t1 ON t1.n_codtabla = 15 AND t1.n_numero = c.Razon 
            INNER JOIN dbo.Tablas AS t2 ON t2.n_codtabla = 49 AND t2.n_numero = CONVERT(int, t1.conversion) 
            INNER JOIN dbo.Tablas AS t3 ON t3.n_codtabla = 200 AND t3.n_numero = c.Cajero
            ${whereClause}
            ORDER BY c.Fecha DESC
            OFFSET ${offset} ROWS FETCH NEXT ${pageSize} ROWS ONLY
        `;

        // Query Totales
        const totalsQuery = `
            SELECT 
                COUNT(*) as TotalRegistros,
                SUM(c.Monto) as SumMonto
            FROM dbo.Caja AS c 
            INNER JOIN dbo.Tablas AS t1 ON t1.n_codtabla = 15 AND t1.n_numero = c.Razon 
            INNER JOIN dbo.Tablas AS t2 ON t2.n_codtabla = 49 AND t2.n_numero = CONVERT(int, t1.conversion) 
            INNER JOIN dbo.Tablas AS t3 ON t3.n_codtabla = 200 AND t3.n_numero = c.Cajero
            ${whereClause}
        `;

        const dataResult = await pool.request().input('year', sql.Int, year).query(dataQuery);
        const totalsResult = await pool.request().input('year', sql.Int, year).query(totalsQuery);

        res.json({
            data: dataResult.recordset,
            totals: totalsResult.recordset[0]
        });

    } catch (e) {
        console.error("Error reporte cargos:", e);
        res.status(500).json({ message: 'Error generando reporte' });
    }
});

// Endpoint: Exportar Excel Cargos Caja
app.post('/api/reports/cargos-caja/export', isAuthenticated, async (req, res) => {
    if (!tienePermiso(req, 'reportes')) return res.status(403).send('Sin permisos');
    const { empresa, year, month, turno, filters } = req.body;
    if (!exigirEmpresa(req, res, empresa, 'tabla200_numero')) return;

    try {
        const pool = await getConnection();
        const whereClause = buildCargosQuery(empresa, year, month, turno, filters);

        const query = `
            SELECT t1.c_describe AS Razon, c.Fecha, c.Documento, c.Empresa AS DetalleEmpresa, c.Monto, t3.c_describe AS Emp, c.TipoCaja AS Turno
            FROM dbo.Caja AS c 
            INNER JOIN dbo.Tablas AS t1 ON t1.n_codtabla = 15 AND t1.n_numero = c.Razon 
            INNER JOIN dbo.Tablas AS t2 ON t2.n_codtabla = 49 AND t2.n_numero = CONVERT(int, t1.conversion) 
            INNER JOIN dbo.Tablas AS t3 ON t3.n_codtabla = 200 AND t3.n_numero = c.Cajero
            ${whereClause}
            ORDER BY c.Fecha DESC
        `;

        const result = await pool.request().input('year', sql.Int, year).query(query);

        const workbook = new ExcelJS.Workbook();
        const worksheet = workbook.addWorksheet('Cargos de Caja');

        worksheet.columns = [
            { header: 'Razón', key: 'Razon', width: 25 },
            { header: 'Fecha', key: 'Fecha', width: 20 },
            { header: 'Documento', key: 'Documento', width: 15 },
            { header: 'Empresa / Detalle', key: 'DetalleEmpresa', width: 40 },
            { header: 'Monto', key: 'Monto', width: 15 },
            { header: 'Sede', key: 'Emp', width: 15 },
            { header: 'Turno', key: 'Turno', width: 10 },
        ];

        worksheet.addRows(result.recordset);

        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', 'attachment; filename=Reporte_CargosCaja.xlsx');

        await workbook.xlsx.write(res);
        res.end();

    } catch (e) { console.error(e); res.status(500).send('Error exportando'); }
});

// ==========================================
//  MÓDULO: GESTIÓN DE RECETAS
// ==========================================

// Middleware de seguridad para recetas
const checkRecetas = (req, res, next) => {
    if (usuarioActual(req) && (usuarioActual(req).permisos.includes('recetas') || usuarioActual(req).permisos.includes('operaciones'))) {
        next();
    } else {
        res.status(403).send('Sin permisos de Recetas');
    }
};

// Devuelve el producto si el usuario puede ver/editar su receta; si no, responde el error y devuelve null.
async function productoDeReceta(req, res, codProd) {
    const cod = String(codProd || '').trim();
    const prefijo = cod.slice(0, 2);
    const empresa = empresaDePrefijo(prefijo);
    if (!exigirEmpresa(req, res, empresa, 'codigo_producto')) return null;

    const pool = await getConnection();
    const result = await pool.request().input('cod', sql.Char(10), cod)
        .query('SELECT CodPro, Nombre, Tipo FROM Productos WHERE CodPro = @cod AND Eliminado = 0');
    const producto = result.recordset[0];
    if (!producto) {
        res.status(404).json({ message: 'El producto no existe o está dado de baja' });
        return null;
    }
    const tipo = Number(producto.Tipo);
    if (tipo !== 2 && (tipo !== 3 || prefijo === PREFIJO_07)) {
        res.status(400).json({ message: 'Solo los platos y los Insumo - Producto tienen receta' });
        return null;
    }
    return { cod, nombre: String(producto.Nombre || '').trim(), tipo, empresa };
}

// 1. Buscar Productos para Recetas: platos (3) e Insumo - Producto (2) de la empresa; en Cocineria, también los tipo 2 del prefijo 07
app.get('/api/recetas/productos/buscar', isAuthenticated, checkRecetas, async (req, res) => {
    const { q, empresa, tipo } = req.query; // tipo opcional: 2 o 3
    if (!exigirEmpresa(req, res, empresa, 'codigo_producto')) return;
    try {
        const pool = await getConnection();

        const request = pool.request().input('empresa', sql.VarChar, empresa);
        const de07 = empresa === '02' ? " OR (P.Tipo = 2 AND P.CodPro LIKE '07%')" : '';

        let query = `
            SELECT TOP 20 P.CodPro, P.Nombre, P.Unimed, T.c_describe as UnidadNombre,
                   P.Tipo, TT.c_describe as TipoNombre
            FROM Productos P
            LEFT JOIN Tablas T ON T.n_codtabla = 536 AND T.n_numero = P.Unimed
            LEFT JOIN Tablas TT ON TT.n_codtabla = 10 AND TT.n_numero = P.Tipo
            WHERE P.Eliminado = 0 AND P.Tipo IN (2, 3)
              AND (P.CodPro LIKE @empresa + '%'${de07})
        `;

        if (tipo === '2' || tipo === '3') {
            query += " AND P.Tipo = @tipo";
            request.input('tipo', sql.Int, Number(tipo));
        }

        // Filtro por Texto
        if (q) {
            query += " AND (P.Nombre LIKE @q OR P.CodPro LIKE @q)";
            request.input('q', sql.VarChar, `%${q}%`);
        }

        const result = await request.query(query + " ORDER BY P.Nombre");
        res.json(result.recordset);
    } catch (e) {
        console.error(e);
        res.status(500).send('Error buscando productos');
    }
});

// 2. Buscar Insumos (Tipo 1 = Insumo, Tipo 2 = Insumo - Producto; ver Tablas n_codtabla = 10)
// Nota: Traemos la Unidad de Medida y el nombre del Tipo directamente aquí - CON FILTRO DE EMPRESA ESPECIAL
app.get('/api/recetas/insumos/buscar', isAuthenticated, checkRecetas, async (req, res) => {
    const { q, empresa } = req.query;
    if (!exigirEmpresa(req, res, empresa, 'codigo_producto')) return;
    try {
        const pool = await getConnection();
        const request = pool.request();

        let query = `
            SELECT TOP 20 P.CodPro, P.Nombre, P.Unimed, T.c_describe as UnidadNombre,
                   P.Tipo, TT.c_describe as TipoNombre
            FROM Productos P
            LEFT JOIN Tablas T ON T.n_codtabla = 536 AND T.n_numero = P.Unimed
            LEFT JOIN Tablas TT ON TT.n_codtabla = 10 AND TT.n_numero = P.Tipo
            WHERE P.Eliminado = 0 AND P.Tipo IN (1, 2)
        `;

        // LÓGICA DE FILTRADO POR EMPRESA
        if (empresa === '02') {
            // Caso Cocineria: Insumos 02 o 07
            query += " AND (P.CodPro LIKE '02%' OR P.CodPro LIKE '07%')";
        } else if (empresa) {
            // Casos Mar Picante (04) y Abruzzo (06): solo los propios
            query += " AND P.CodPro LIKE @empresa + '%'";
            request.input('empresa', sql.VarChar, empresa);
        }

        // Filtro por texto (Nombre o Código)
        if (q) {
            query += " AND (P.Nombre LIKE @q OR P.CodPro LIKE @q)";
            request.input('q', sql.VarChar, `%${q}%`);
        }

        const result = await request.query(query + " ORDER BY P.Nombre");
        res.json(result.recordset);
    } catch (e) {
        console.error(e);
        res.status(500).send('Error buscando insumos');
    }
});

// 3. Obtener Receta existente de un Producto
app.get('/api/recetas/:codProd', isAuthenticated, checkRecetas, async (req, res) => {
    const { codProd } = req.params;
    try {
        const producto = await productoDeReceta(req, res, codProd);
        if (!producto) return;
        const pool = await getConnection();
        // Join para traer nombre del insumo y nombre de la unidad
        const query = `
            SELECT R.CodInsumo, P.Nombre as InsumoNombre, R.Cantidad, R.unimed, T.c_describe as UnidadNombre,
                   P.Tipo, TT.c_describe as TipoNombre
            FROM Recetas R
            INNER JOIN Productos P ON P.CodPro = R.CodInsumo
            LEFT JOIN Tablas T ON T.n_codtabla = 536 AND T.n_numero = R.unimed
            LEFT JOIN Tablas TT ON TT.n_codtabla = 10 AND TT.n_numero = P.Tipo
            WHERE R.codProd = @cod
        `;
        const result = await pool.request().input('cod', sql.Char(10), producto.cod).query(query);
        res.json(result.recordset);
    } catch (e) { console.error(e); res.status(500).json({ message: 'Error cargando receta' }); }
});

// 4. Guardar Receta (Transacción: Borrar anteriores -> Insertar nuevas)
app.post('/api/recetas', isAuthenticated, checkRecetas, async (req, res) => {
    const { codProd, items } = req.body; // items es array: [{codInsumo, cantidad, unimed}, ...]

    if (!codProd) return res.status(400).json({ message: 'Falta código producto' });
    // Sin una lista explícita no se toca la receta: solo [] significa "dejarla vacía".
    if (!Array.isArray(items)) return res.status(400).json({ message: 'Falta la lista de insumos' });

    let transaction;
    let iniciada = false;

    try {
        const producto = await productoDeReceta(req, res, codProd);
        if (!producto) return;

        const codigos = items.map(i => String(i?.codInsumo || '').trim());
        const ajeno = codigos.find(c => empresaDePrefijo(c.slice(0, 2)) !== producto.empresa);
        if (ajeno !== undefined) {
            return res.status(400).json({ message: `El insumo ${ajeno || 'sin código'} no pertenece a la empresa de ${producto.cod} ${producto.nombre}` });
        }

        const pool = await getConnection();
        const subrecetas = await pool.request().query(`
            SELECT R.codProd, R.CodInsumo FROM Recetas R
            INNER JOIN Productos P ON P.CodPro = R.codProd WHERE P.Tipo = 2`);
        const causante = insumoQueFormaCiclo(producto.cod, codigos, subrecetas.recordset);
        if (causante) {
            const insumo = items[codigos.indexOf(causante)];
            const nombre = `${causante} ${String(insumo.nombreInsumo || '').trim()}`.trim();
            return res.status(400).json({
                message: causante === producto.cod
                    ? `${nombre} no puede ser insumo de sí mismo`
                    : `No se puede usar ${nombre}: su propia receta ya contiene ${producto.cod} ${producto.nombre}`
            });
        }

        transaction = new sql.Transaction(pool);
        await transaction.begin();
        iniciada = true;
        const request = new sql.Request(transaction);

        // A. Eliminar receta anterior de este producto (Limpieza)
        await request.input('prod', sql.Char(10), producto.cod)
            .query("DELETE FROM Recetas WHERE codProd = @prod");

        // B. Insertar nuevos ingredientes
        if (items.length > 0) {
            for (const item of items) {
                const reqItem = new sql.Request(transaction);
                await reqItem
                    .input('prod', sql.Char(10), producto.cod)
                    .input('ins', sql.Char(10), item.codInsumo)
                    .input('cant', sql.Decimal(9, 2), item.cantidad)
                    .input('uni', sql.Int, item.unimed)
                    .input('cost', sql.Money, 0) // Costo siempre 0 por ahora
                    .query("INSERT INTO Recetas (codProd, CodInsumo, Cantidad, unimed, Costo) VALUES (@prod, @ins, @cant, @uni, @cost)");
            }
        }

        await transaction.commit();
        res.json({ message: 'Receta guardada correctamente' });

    } catch (e) {
        console.error(e);
        if (iniciada) await transaction.rollback().catch(err => console.error(err));
        res.status(500).json({ message: 'Error al guardar receta' });
    }
});


// ==========================================
//  MÓDULO: AUDITORÍA
// ==========================================
app.get('/api/auditoria/tickets-no-pagados/:anio', isAuthenticated, async (req, res) => {
    // Verificación de permiso
    if (!usuarioActual(req).permisos.includes('auditoria')) {
        return res.status(403).json({ message: 'Sin permisos de Auditoría' });
    }

    const { anio } = req.params;
    try {
        const pool = await getConnection();
        const result = await pool.request()
            .input('anio', sql.Int, parseInt(anio))
            .execute('sp_aud_Tickets_NOpagados'); // Llamada al Store Procedure

        res.json(result.recordset);
    } catch (e) {
        console.error("Error en SP Auditoria:", e);
        res.status(500).json({ message: 'Error al ejecutar la auditoría' });
    }
});

// 1. Consulta de Documentos Sin Detalle
app.get('/api/auditoria/doc-sin-detalle', isAuthenticated, async (req, res) => {
    if (!usuarioActual(req).permisos.includes('auditoria')) return res.status(403).json({ message: 'Sin permisos' });

    const { emp, tur, anio } = req.query;
    try {
        const pool = await getConnection();
        const result = await pool.request()
            .input('emp', sql.Int, emp)
            .input('tur', sql.Int, tur)
            .input('anio', sql.Int, anio)
            .execute('sp_aud_Doc_sinDetalle');

        // Este SP devuelve múltiples recordsets (selects). Enviamos el primero que es el principal.
        res.json(result.recordsets[0]);
    } catch (e) {
        console.error(e);
        res.status(500).send('Error en sp_aud_Doc_sinDetalle');
    }
});

// 2. Ejecución de Corrección de Carga
app.post('/api/auditoria/corregir-carga', isAuthenticated, async (req, res) => {
    if (!usuarioActual(req).permisos.includes('auditoria')) return res.status(403).json({ message: 'Sin permisos' });

    const { emp, tur, anio } = req.body;
    try {
        const pool = await getConnection();
        await pool.request()
            .input('emp', sql.Int, emp)
            .input('tur', sql.Int, tur)
            .input('anio', sql.Int, anio)
            .execute('sp_aud_CorrigeCarga');

        res.json({ message: 'Proceso de corrección finalizado con éxito' });
    } catch (e) {
        console.error(e);
        res.status(500).send('Error ejecutando corrección');
    }
});

// 3. Auditoría de Subida a la Nube (sp_aud_NumFactura)
app.get('/api/auditoria/subida-nube', isAuthenticated, async (req, res) => {
    if (!usuarioActual(req).permisos.includes('auditoria')) return res.status(403).json({ message: 'Sin permisos' });

    const { emp, tur } = req.query;
    try {
        const pool = await getConnection();
        const lines = [];
        const request = pool.request()
            .input('empresa', sql.Int, parseInt(emp))
            .input('turno', sql.Int, parseInt(tur));

        // El SP usa PRINT; capturamos los mensajes para estructurarlos
        request.on('info', msg => {
            if (msg && msg.message) lines.push(String(msg.message).trim());
        });

        await request.execute('sp_aud_NumFactura');

        // Parsear "Ok en Facturas" / "Error en Boletas" ...
        const resultados = [];
        lines.forEach(line => {
            const m = line.match(/^(Ok|Error)\s+en\s+(.+)$/i);
            if (m) {
                const ok = m[1].toLowerCase() === 'ok';
                resultados.push({
                    documento: m[2].trim().replace(/^./, c => c.toUpperCase()),
                    estado: ok ? 'ok' : 'error',
                    ok
                });
            }
        });

        const ok = resultados.filter(r => r.ok).length;
        const errores = resultados.filter(r => !r.ok).length;

        res.json({
            resultados,
            resumen: { total: resultados.length, ok, errores, todoOk: errores === 0 }
        });
    } catch (e) {
        console.error(e);
        res.status(500).json({ message: 'Error en sp_aud_NumFactura' });
    }
});

// ==========================================
//  MÓDULO: CIERRE DE TURNOS
// ==========================================

// 1. Obtener estados de turnos (Tabla 201)
app.get('/api/operaciones/turnos', isAuthenticated, requierePermiso('operaciones'), async (req, res) => {
    try {
        const pool = await getConnection();
        const empresas = usuarioActual(req).empresas || [];
        if (empresas.length === 0) return res.json([]);

        const request = pool.request();
        const parametros = empresas.map((empresa, index) => {
            const nombre = `empresa${index}`;
            request.input(nombre, sql.Int, Number(empresa.tabla200_numero));
            return `@${nombre}`;
        });
        const result = await request.query(`SELECT n_numero, c_describe, conversion
            FROM Tablas
            WHERE n_codtabla = 201 AND n_numero IN (${parametros.join(', ')})
            ORDER BY n_numero`);
        res.json(result.recordset);
    } catch (e) { res.status(500).json({ message: 'Error al cargar los turnos' }); }
});

// 2. Validar Clave de Autorización (Desde Tabla Valores)
app.post('/api/operaciones/validar-clave-turno', isAuthenticated, requierePermiso('operaciones'), async (req, res) => {
    const { password } = req.body;
    try {
        const pool = await getConnection();
        const result = await pool.request()
            .input('clave', sql.VarChar, 'AutorizaTurnoWeb')
            .query("SELECT n_valor FROM Valores WHERE c_valor = @clave");

        if (result.recordset.length > 0) {
            const claveCorrecta = result.recordset[0].n_valor;
            if (parseFloat(password) === parseFloat(claveCorrecta)) {
                return res.json({ success: true });
            }
        }
        res.json({ success: false, message: 'Clave de autorización incorrecta' });
    } catch (e) { res.status(500).json({ message: 'Error al validar la autorización' }); }
});

// 3. Actualizar Turno
app.put('/api/operaciones/turnos/:id', isAuthenticated, requierePermiso('operaciones'), async (req, res) => {
    const { id } = req.params;
    const { nuevoTurno } = req.body;
    const empresaId = Number(id);
    const turno = Number(nuevoTurno);

    if (!Number.isInteger(empresaId)) return res.status(400).json({ message: 'Empresa no válida' });
    if (turno !== 1 && turno !== 2) return res.status(400).json({ message: 'El turno debe ser 1 o 2' });
    if (!exigirEmpresa(req, res, empresaId, 'tabla200_numero')) return;

    try {
        const pool = await getConnection();
        const result = await pool.request()
            .input('id', sql.Int, empresaId)
            .input('turno', sql.Decimal(9, 2), turno)
            .query("UPDATE Tablas SET conversion = @turno WHERE n_codtabla = 201 AND n_numero = @id");
        if (result.rowsAffected[0] !== 1) {
            return res.status(404).json({ message: 'No se encontró el turno de la empresa' });
        }
        res.json({ message: 'Turno actualizado correctamente' });
    } catch (e) {
        res.status(500).json({ message: 'Error al actualizar el turno' });
    }
});

// ==============================================================
//  MÓDULO: CARGO CAJA RESULTADO (Dashboard + Matriz tipo Dinamica)
// ==============================================================

// Replica del CASE de la vista v_CargosDeCaja para el TipoDoc
function tipoDocCase() {
    return `CASE
        WHEN LEFT(c.Documento, 2) = 'D0' THEN 'Mov Interno'
        WHEN LEFT(c.Documento, 2) = 'N0' THEN 'Nota Venta'
        WHEN LEFT(c.Documento, 2) = 'NI' THEN 'Nota Ingreso'
        WHEN LEFT(c.Documento, 2) = 'NP' THEN 'Nota Pedido'
        ELSE 'Factura'
    END`;
}

// Construye el WHERE comun del reporte (misma logica de v_CargosDeCaja)
function buildCargoResultadoWhere(f, empresas = []) {
    let where = ` WHERE (c.Tipo = 1) AND (c.Eliminado = 0) AND (c.Razon <> 61)`;
    const cajeros = empresas.map(e => parseInt(e.tabla200_numero)).filter(Number.isInteger);
    where += cajeros.length ? ` AND c.Cajero IN (${cajeros.join(',')})` : ' AND 1 = 0';

    if (f.anio) where += ` AND YEAR(c.Fecha) = ${parseInt(f.anio)}`;
    if (f.sede && f.sede !== 'all') where += ` AND c.Cajero = ${parseInt(f.sede)}`;
    if (f.turno && f.turno !== '0' && f.turno !== '') where += ` AND c.TipoCaja = ${parseInt(f.turno)}`;
    if (f.tipoDoc && f.tipoDoc !== '') where += ` AND ${tipoDocCase()} = @tipoDoc`;
    if (f.fInicio && f.fInicio !== '') where += ` AND CAST(c.Fecha AS DATE) >= @fInicio`;
    if (f.fFin && f.fFin !== '') where += ` AND CAST(c.Fecha AS DATE) <= @fFin`;
    return where;
}

// Bind de parametros de filtro (evita inyeccion SQL)
function bindCargoResultadoParams(request, f) {
    if (f.tipoDoc && f.tipoDoc !== '') request.input('tipoDoc', sql.VarChar, f.tipoDoc);
    if (f.fInicio && f.fInicio !== '') request.input('fInicio', sql.VarChar, f.fInicio);
    if (f.fFin && f.fFin !== '') request.input('fFin', sql.VarChar, f.fFin);
    return request;
}

const CARGO_BASE_JOINS = `
    FROM dbo.Caja AS c
    INNER JOIN dbo.Tablas AS t1 ON t1.n_codtabla = 15 AND t1.n_numero = c.Razon
    INNER JOIN dbo.Tablas AS t2 ON t2.n_codtabla = 49 AND t2.n_numero = CONVERT(int, t1.conversion)
    INNER JOIN dbo.Tablas AS t3 ON t3.n_codtabla = 200 AND t3.n_numero = c.Cajero`;

// 1. Dashboard: KPIs + Matriz (TipoCargo x Mes) + totales
app.post('/api/cargos/dashboard', isAuthenticated, async (req, res) => {
    if (!tienePermiso(req, 'reportes')) return res.status(403).json({ message: 'Sin permisos' });
    const f = req.body.filters || {};
    if (f.sede && f.sede !== 'all' && !exigirEmpresa(req, res, f.sede, 'tabla200_numero')) return;
    try {
        const pool = await getConnection();
        const where = buildCargoResultadoWhere(f, usuarioActual(req).empresas);

        // KPIs y total general
        const kpis = await bindCargoResultadoParams(pool.request(), f)
            .query(`SELECT COUNT(*) AS n, SUM(c.Monto) AS total ${CARGO_BASE_JOINS} ${where}`);

        // Totales por mes (para KPI de evolucion)
        const porMes = await bindCargoResultadoParams(pool.request(), f)
            .query(`SELECT MONTH(c.Fecha) AS mes, SUM(c.Monto) AS total, COUNT(*) AS n ${CARGO_BASE_JOINS} ${where} GROUP BY MONTH(c.Fecha)`);

        // Matriz: TipoCargo x Mes
        const matrix = await bindCargoResultadoParams(pool.request(), f)
            .query(`SELECT t2.c_describe AS tipoCargo, MONTH(c.Fecha) AS mes, SUM(c.Monto) AS monto ${CARGO_BASE_JOINS} ${where} GROUP BY t2.c_describe, MONTH(c.Fecha) ORDER BY t2.c_describe`);

        // Nombres de TipoCargo presentes en el periodo
        const categorias = await bindCargoResultadoParams(pool.request(), f)
            .query(`SELECT DISTINCT t2.c_describe AS tipoCargo ${CARGO_BASE_JOINS} ${where} ORDER BY tipoCargo`);

        const mesesArr = new Array(12).fill(0);
        const kpiRow = kpis.recordset[0] || { n: 0, total: 0 };
        porMes.recordset.forEach(r => { if (r.mes >= 1 && r.mes <= 12) mesesArr[r.mes - 1] = r.total; });

        const filas = categorias.recordset.map(row => {
            const celda = new Array(12).fill(0);
            let total = 0;
            matrix.recordset.forEach(m => {
                if (m.tipoCargo === row.tipoCargo && m.mes >= 1 && m.mes <= 12) {
                    celda[m.mes - 1] = m.monto;
                    total += m.monto;
                }
            });
            return { tipoCargo: row.tipoCargo, meses: celda, total: total };
        });

        res.json({
            kpis: { total: kpiRow.total || 0, registros: kpiRow.n || 0 },
            porMes: mesesArr,
            matrix: filas,
            totalGeneral: filas.reduce((acc, r) => acc + r.total, 0)
        });
    } catch (e) {
        console.error('Error dashboard cargos:', e);
        res.status(500).json({ message: 'Error generando dashboard' });
    }
});

// 2. Detalle (drill-down estilo FICO): Razones de un TipoCargo + mes
app.post('/api/cargos/detalle', isAuthenticated, async (req, res) => {
    if (!tienePermiso(req, 'reportes')) return res.status(403).json({ message: 'Sin permisos' });
    const { tipoCargo, mes, filters } = req.body;
    if (!tipoCargo || !isCargoDetalleMes(mes)) return res.status(400).json({ message: 'Tipo de cargo requerido y mes entero entre 0 y 12' });

    const f = Object.assign({}, filters || {}, { mes: 0, anio: filters && filters.anio ? filters.anio : new Date().getFullYear() });
    if (f.sede && f.sede !== 'all' && !exigirEmpresa(req, res, f.sede, 'tabla200_numero')) return;
    try {
        const pool = await getConnection();
        let where = buildCargoResultadoWhere(f, usuarioActual(req).empresas) + ` AND t2.c_describe = @tipoCargo`;
        if (parseInt(mes) > 0) where += ` AND MONTH(c.Fecha) = @mes`;

const razonesQuery = bindCargoResultadoParams(pool.request(), f)
    .input('tipoCargo', sql.VarChar, tipoCargo)
    .input('mes', sql.Int, parseInt(mes) > 0 ? parseInt(mes) : 0)
    .query(`SELECT t1.c_describe AS razon, SUM(c.Monto) AS monto, COUNT(*) AS n ${CARGO_BASE_JOINS} ${where} GROUP BY t1.c_describe ORDER BY monto DESC`);

const registrosQuery = bindCargoResultadoParams(pool.request(), f)
    .input('tipoCargo', sql.VarChar, tipoCargo)
    .input('mes', sql.Int, parseInt(mes) > 0 ? parseInt(mes) : 0)
    .query(`SELECT TOP 500 c.Documento, ${tipoDocCase()} AS tipoDoc, t1.c_describe AS razon, FORMAT(c.Fecha, 'dd/MM/yyyy HH:mm') AS fecha, LTRIM(RTRIM(ISNULL(c.Destinatario, ''))) AS destinatario, LTRIM(RTRIM(ISNULL(c.Empresa, ''))) AS empresa, t3.c_describe AS emp, c.Monto ${CARGO_BASE_JOINS} ${where} ORDER BY c.Fecha DESC`);

const [razonesRes, registrosRes] = await Promise.all([razonesQuery, registrosQuery]);

res.json({ razones: razonesRes.recordset, registros: registrosRes.recordset });
    } catch (e) {
        console.error('Error detalle cargos:', e);
        res.status(500).json({ message: 'Error generando detalle' });
    }
});

// 3. Exportar Matriz a Excel (misma forma que la hoja Dinamica)
app.post('/api/cargos/export', isAuthenticated, async (req, res) => {
    if (!tienePermiso(req, 'reportes')) return res.status(403).send('Sin permisos');
    const f = req.body.filters || {};
    if (f.sede && f.sede !== 'all' && !exigirEmpresa(req, res, f.sede, 'tabla200_numero')) return;
    try {
        const pool = await getConnection();
        const where = buildCargoResultadoWhere(f, usuarioActual(req).empresas);

        const matrix = await bindCargoResultadoParams(pool.request(), f)
            .query(`SELECT t2.c_describe AS tipoCargo, MONTH(c.Fecha) AS mes, SUM(c.Monto) AS monto ${CARGO_BASE_JOINS} ${where} GROUP BY t2.c_describe, MONTH(c.Fecha) ORDER BY t2.c_describe`);

        const categorias = await bindCargoResultadoParams(pool.request(), f)
            .query(`SELECT DISTINCT t2.c_describe AS tipoCargo ${CARGO_BASE_JOINS} ${where} ORDER BY tipoCargo`);

        const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];

        const filas = categorias.recordset.map(row => {
            const celda = new Array(12).fill(0);
            let total = 0;
            matrix.recordset.forEach(m => {
                if (m.tipoCargo === row.tipoCargo && m.mes >= 1 && m.mes <= 12) {
                    celda[m.mes - 1] = m.monto;
                    total += m.monto;
                }
            });
            return { tipoCargo: row.tipoCargo, meses: celda, total: total };
        });

        const workbook = new ExcelJS.Workbook();
        const worksheet = workbook.addWorksheet('Cargo Caja Resultado');
        worksheet.columns = [{ header: 'Tipo de Cargo', key: 'tipoCargo', width: 30 }, ...MESES.map(m => ({ header: m, key: m.toLowerCase(), width: 14 })), { header: 'Total general', key: 'total', width: 16 }];
        filas.forEach(row => {
            const fila = { tipoCargo: row.tipoCargo };
            MESES.forEach((m, i) => fila[m.toLowerCase()] = row.meses[i]);
            fila.total = row.total;
            worksheet.addRow(fila);
        });
        const totalRow = { tipoCargo: 'Total general', total: filas.reduce((a, r) => a + r.total, 0) };
        MESES.forEach((m, i) => totalRow[m.toLowerCase()] = filas.reduce((a, r) => a + r.meses[i], 0));
        worksheet.addRow(totalRow);

        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', 'attachment; filename=CargoCajaResultado.xlsx');
        await workbook.xlsx.write(res);
        res.end();
    } catch (e) {
        console.error('Error export cargos:', e);
        res.status(500).send('Error exportando');
    }
});

// =========== REPORTE: ESTADÍSTICA DE VENTA ===========
const SEDES_VENTAS_PERMITIDAS = ['Cocineria', 'Mar Picante 1', 'Inversiones Abruzzo Sac'];
const MAX_DIAS_ESTADISTICA_VENTA = 366;

function parseVentasFecha(value, campo) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) {
        const error = new Error(`${campo} debe tener formato AAAA-MM-DD`);
        error.status = 400;
        throw error;
    }
    const [anio, mes, dia] = value.split('-').map(Number);
    const fecha = new Date(Date.UTC(anio, mes - 1, dia));
    if (fecha.getUTCFullYear() !== anio || fecha.getUTCMonth() !== mes - 1 || fecha.getUTCDate() !== dia) {
        const error = new Error(`${campo} no es una fecha valida`);
        error.status = 400;
        throw error;
    }
    return fecha;
}

function validarVentasFiltros({ empresa, turno, fechaInicio, fechaFin }) {
    const empresaLimpia = String(empresa || '').trim();
    if (!SEDES_VENTAS_PERMITIDAS.includes(empresaLimpia)) {
        const error = new Error('Empresa no permitida'); error.status = 400; throw error;
    }
    const turnoInt = Number(turno);
    if (![0, 1, 2].includes(turnoInt)) {
        const error = new Error('Turno debe ser 0 (ambos), 1 o 2'); error.status = 400; throw error;
    }
    const inicio = parseVentasFecha(fechaInicio, 'fechaInicio');
    const fin = parseVentasFecha(fechaFin, 'fechaFin');
    if (fin < inicio) {
        const error = new Error('La fecha fin no puede ser menor que la fecha inicio'); error.status = 400; throw error;
    }
    const dias = Math.floor((fin - inicio) / 86400000) + 1;
    if (dias > MAX_DIAS_ESTADISTICA_VENTA) {
        const error = new Error(`El rango maximo permitido es de ${MAX_DIAS_ESTADISTICA_VENTA} dias`); error.status = 400; throw error;
    }
    return { empresa: empresaLimpia, turno: turnoInt, fechaInicio, fechaFin, inicio, fin };
}

async function obtenerEstadisticaVentas(filtros) {
    const f = validarVentasFiltros(filtros);
    const pool = await getConnection();
    const turnos = f.turno === 0 ? [1, 2] : [f.turno];
    const diario = [];
    const acumulado = new Map();
    for (let time = f.inicio.getTime(); time <= f.fin.getTime(); time += 86400000) {
        const fecha = new Date(time);
        const dia = fecha.getUTCDate(), mes = fecha.getUTCMonth() + 1, anio = fecha.getUTCFullYear();
        let totalDia = 0;
        for (const turno of turnos) {
            const result = await pool.request()
                .input('empresa', sql.Char(40), f.empresa)
                .input('turno', sql.Int, turno)
                .input('dia', sql.Int, dia)
                .input('mes', sql.Int, mes)
                .input('anio', sql.Int, anio)
                .execute('sp_Ventas_estadistica');
            result.recordset.forEach(row => {
                const soles = Number(row.Soles) || 0;
                totalDia += soles;
                const key = Number(row.tipo);
                const tDeposito = etiquetaTipoCobro(key, row.tDeposito);
                const current = acumulado.get(key) || { tipo: key, tDeposito, Soles: 0 };
                current.Soles += soles;
                if (!current.tDeposito && tDeposito) current.tDeposito = tDeposito;
                acumulado.set(key, current);
            });
        }
        diario.push({ fecha: `${String(dia).padStart(2, '0')}/${String(mes).padStart(2, '0')}/${anio}`, total: totalDia });
    }
    const data = Array.from(acumulado.values());
    return { data, diario, totalGeneral: diario.reduce((sum, row) => sum + row.total, 0) };
}

function ventasError(res, error, contexto) {
    console.error(contexto, error);
    res.status(error.status || 500).json({ message: error.status ? error.message : 'Error generando estadistica de venta' });
}

app.get('/api/reports/ventas-estadistica', isAuthenticated, async (req, res) => {
    if (!tienePermiso(req, 'reportes')) return res.status(403).json({ message: 'Sin permisos' });
    const { empresa, turno, dia, mes, anio } = req.query;
    if (!empresa || !turno || !dia || !mes || !anio) {
        return res.status(400).json({ message: 'Faltan parámetros: empresa, turno, dia, mes, anio' });
    }
    if (!exigirEmpresa(req, res, empresa, 'nombre_ventas')) return;
    try {
        const fecha = `${String(anio).padStart(4, '0')}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
        const result = await obtenerEstadisticaVentas({ empresa, turno, fechaInicio: fecha, fechaFin: fecha });
        res.json({ data: result.data });
    } catch (e) {
        ventasError(res, e, 'Error en estadistica de venta:');
    }
});

app.get('/api/reports/ventas-estadistica/rango', isAuthenticated, async (req, res) => {
    if (!tienePermiso(req, 'reportes')) return res.status(403).json({ message: 'Sin permisos' });
    const { empresa, turno, fInicio, fFin } = req.query;
    if (!empresa || !turno || !fInicio || !fFin) {
        return res.status(400).json({ message: 'Faltan parámetros: empresa, turno, fInicio, fFin' });
    }
    if (!exigirEmpresa(req, res, empresa, 'nombre_ventas')) return;
    try {
        res.json(await obtenerEstadisticaVentas({ empresa, turno, fechaInicio: fInicio, fechaFin: fFin }));
    } catch (e) {
        ventasError(res, e, 'Error en rango estadistica de venta:');
    }
});

async function exportarEstadisticaVentas(req, res, formato) {
    if (!tienePermiso(req, 'reportes')) return res.status(403).json({ message: 'Sin permisos' });
    const { empresa, turno, fInicio, fFin } = req.body || {};
    if (!empresa || turno === undefined || !fInicio || !fFin) return res.status(400).json({ message: 'Faltan parametros de exportacion' });
    if (!exigirEmpresa(req, res, empresa, 'nombre_ventas')) return;
    try {
        const result = await obtenerEstadisticaVentas({ empresa, turno, fechaInicio: fInicio, fechaFin: fFin });
        const report = normalizeReport({
            empresa, turno, fechaInicio: fInicio, fechaFin: fFin,
            tiposCobro: result.data, diario: result.diario,
            generadoPor: usuarioActual(req).nombre || usuarioActual(req).usuario
        });
        const charts = await createCharts(report);
        const isExcel = formato === 'excel';
        const buffer = isExcel ? await createExcelBuffer(report, charts) : await createPdfBuffer(report, charts);
        const extension = isExcel ? 'xlsx' : 'pdf';
        res.setHeader('Content-Type', isExcel
            ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
            : 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="${reportFilename(report, extension)}"`);
        res.setHeader('Content-Length', buffer.length);
        res.send(buffer);
    } catch (e) {
        ventasError(res, e, `Error exportando estadistica de venta a ${formato}:`);
    }
}

app.post('/api/reports/ventas-estadistica/export/excel', isAuthenticated, (req, res) => exportarEstadisticaVentas(req, res, 'excel'));
app.post('/api/reports/ventas-estadistica/export/pdf', isAuthenticated, (req, res) => exportarEstadisticaVentas(req, res, 'pdf'));

// =========== REPORTE: VENTAS POR TIPO DE MESA ===========
// Tickets pagados (Ticket_c.Estado = 4) agrupados por tipo de mesa. Las reglas de
// prefijo y clasificación viven en lib/ventas-mesas-report.js.
const ventasMesas = require('./lib/ventas-mesas-report');
const VM_MAX_TICKETS_DETALLE = 5000;
const VM_MAX_TICKETS_EXPORT = 50000;

function vmFiltroBase(request, f) {
    request
        .input('prefijo', sql.VarChar(10), ventasMesas.prefijoTicket(f.empresa) + '%')
        .input('turno', sql.Int, f.turno);
    return "NroTicket LIKE @prefijo AND Estado = 4 AND (@turno = 0 OR Turno = @turno)";
}

async function vmConsultarAgregado(pool, f, fechaInicio, fechaFin) {
    const request = pool.request();
    const where = vmFiltroBase(request, f);
    const result = await request
        .input('inicio', sql.Date, new Date(`${fechaInicio}T00:00:00Z`))
        .input('fin', sql.Date, new Date(`${fechaFin}T00:00:00Z`))
        .query(`SELECT NroMesa AS mesa, Mozo AS mozo, CONVERT(char(10), Fecha, 23) AS dia,
                       COUNT(*) AS tickets, SUM(Total) AS total
                FROM Ticket_c
                WHERE ${where} AND Fecha >= @inicio AND Fecha < DATEADD(day, 1, @fin)
                GROUP BY NroMesa, Mozo, CONVERT(char(10), Fecha, 23)`);
    return result.recordset;
}

async function obtenerVentasMesas(body, generadoPor) {
    const f = validarVentasFiltros(body);
    const pool = await getConnection();
    if (!pool) throw new Error('No se pudo conectar a la base de datos');
    const filas = await vmConsultarAgregado(pool, f, f.fechaInicio, f.fechaFin);
    let anterior = null;
    if (body.comparar === true || body.comparar === 'true') {
        const rango = ventasMesas.periodoAnterior(f.fechaInicio, f.fechaFin);
        anterior = { ...rango, filas: await vmConsultarAgregado(pool, f, rango.fechaInicio, rango.fechaFin) };
    }
    return { f, report: ventasMesas.buildMesasReport({ filas, filtros: f, anterior, generadoPor }) };
}

async function obtenerTicketsVentasMesas(f, seleccion, mesa, limite) {
    const pool = await getConnection();
    if (!pool) throw new Error('No se pudo conectar a la base de datos');
    const filtroMesa = mesa === null ? '' : ' AND NroMesa = @mesa';
    const bind = request => {
        const where = vmFiltroBase(request, f);
        request.input('inicio', sql.Date, f.inicio).input('fin', sql.Date, f.fin);
        if (mesa !== null) request.input('mesa', sql.Int, mesa);
        return `${where} AND Fecha >= @inicio AND Fecha < DATEADD(day, 1, @fin) AND ${ventasMesas.whereGrupo(seleccion)}${filtroMesa}`;
    };
    const detalleReq = pool.request();
    const whereDetalle = bind(detalleReq);
    const detalle = await detalleReq.input('limite', sql.Int, limite + 1).query(`
        SELECT TOP (@limite) NroTicket, NroMesa, Mozo, Fecha, Turno, Flete, Propina, Total
        FROM Ticket_c WHERE ${whereDetalle}
        ORDER BY Fecha, NroTicket`);
    const totalesReq = pool.request();
    const whereTotales = bind(totalesReq);
    const totales = await totalesReq.query(`
        SELECT COUNT(*) AS tickets, ISNULL(SUM(Total), 0) AS total,
               ISNULL(SUM(Flete), 0) AS flete, ISNULL(SUM(Propina), 0) AS propina
        FROM Ticket_c WHERE ${whereTotales}`);
    const rows = detalle.recordset;
    const t = totales.recordset[0] || {};
    return {
        seleccion,
        mesa,
        truncado: rows.length > limite,
        limite,
        tickets: rows.slice(0, limite).map(ventasMesas.normalizarTicket),
        totales: {
            tickets: Number(t.tickets) || 0,
            total: Math.round((Number(t.total) || 0) * 100) / 100,
            flete: Math.round((Number(t.flete) || 0) * 100) / 100,
            propina: Math.round((Number(t.propina) || 0) * 100) / 100
        }
    };
}

// Análisis por horas: aperturas (Ticket_c.Fecha = hora de apertura de mesa) agrupadas por
// mesa, mozo, turno, día operativo (corte 05:00) y media hora. Mismo conjunto de tickets que
// el reporte principal; la clasificación, el rango horario y las métricas viven en
// lib/ventas-mesas-horas.js.
const ventasMesasHoras = require('./lib/ventas-mesas-horas');

async function obtenerHorasVentasMesas(f, seleccion, filtrosHoras) {
    const pool = await getConnection();
    if (!pool) throw new Error('No se pudo conectar a la base de datos');
    const request = pool.request();
    const where = vmFiltroBase(request, f);
    const result = await request
        .input('inicio', sql.Date, f.inicio).input('fin', sql.Date, f.fin)
        .input('corte', sql.Int, ventasMesasHoras.CORTE_MIN)
        .query(`SELECT NroMesa AS mesa, Mozo AS mozo, Turno AS turno,
                       CONVERT(char(10), DATEADD(minute, -@corte, Fecha), 23) AS diaOp,
                       DATEPART(hour, Fecha) AS hora, DATEPART(minute, Fecha) / 30 AS media,
                       COUNT(*) AS tickets, SUM(Total) AS total
                FROM Ticket_c
                WHERE ${where} AND Fecha >= @inicio AND Fecha < DATEADD(day, 1, @fin)
                GROUP BY NroMesa, Mozo, Turno, CONVERT(char(10), DATEADD(minute, -@corte, Fecha), 23),
                         DATEPART(hour, Fecha), DATEPART(minute, Fecha) / 30`);
    return ventasMesasHoras.buildHorasReport({
        filas: result.recordset, seleccion, filtrosHoras,
        filtros: { empresa: f.empresa, turno: f.turno, fechaInicio: f.fechaInicio, fechaFin: f.fechaFin }
    });
}

function vmMesaParam(value) {
    if (value === undefined || value === null || value === '') return null;
    const mesa = Number(value);
    if (!Number.isInteger(mesa) || mesa < 0 || mesa > 100000) {
        const error = new Error('Mesa no válida'); error.status = 400; throw error;
    }
    return mesa;
}

function vmError(res, error, contexto) {
    console.error(contexto, error);
    res.status(error.status || 500).json({ message: error.status ? error.message : 'Error generando el reporte de ventas por tipo de mesa' });
}

function vmAutorizar(req, res) {
    if (!tienePermiso(req, 'reportes')) { res.status(403).json({ message: 'Sin permisos' }); return false; }
    const { empresa } = req.body || {};
    if (!empresa) { res.status(400).json({ message: 'Seleccione una empresa' }); return false; }
    return Boolean(exigirEmpresa(req, res, empresa, 'nombre_ventas'));
}

app.post('/api/reports/ventas-mesas', isAuthenticated, async (req, res) => {
    if (!vmAutorizar(req, res)) return;
    try {
        const { report } = await obtenerVentasMesas(req.body);
        delete report.generadoPor;
        res.json(report);
    } catch (e) {
        vmError(res, e, 'Error en ventas por tipo de mesa:');
    }
});

app.post('/api/reports/ventas-mesas/detalle', isAuthenticated, async (req, res) => {
    if (!vmAutorizar(req, res)) return;
    try {
        const f = validarVentasFiltros(req.body);
        const seleccion = ventasMesas.validarSeleccion(req.body.grupo);
        const mesa = vmMesaParam(req.body.mesa);
        res.json(await obtenerTicketsVentasMesas(f, seleccion, mesa, VM_MAX_TICKETS_DETALLE));
    } catch (e) {
        vmError(res, e, 'Error en detalle de ventas por tipo de mesa:');
    }
});

app.post('/api/reports/ventas-mesas/horas', isAuthenticated, async (req, res) => {
    if (!vmAutorizar(req, res)) return;
    try {
        const f = validarVentasFiltros(req.body);
        const seleccion = ventasMesas.validarSeleccion(req.body.grupo);
        const filtrosHoras = ventasMesasHoras.validarHorasFiltros(req.body);
        res.json(await obtenerHorasVentasMesas(f, seleccion, filtrosHoras));
    } catch (e) {
        vmError(res, e, 'Error en análisis por horas de ventas por tipo de mesa:');
    }
});

async function exportarVentasMesas(req, res, formato) {
    if (!vmAutorizar(req, res)) return;
    try {
        const user = usuarioActual(req);
        const { f, report } = await obtenerVentasMesas(req.body, user.nombre || user.usuario);
        const seleccion = ventasMesas.validarSeleccion(req.body.grupo);
        const isExcel = formato === 'excel';
        const limite = isExcel ? VM_MAX_TICKETS_EXPORT : ventasMesas.PDF_MAX_TICKETS;
        const filtrosHoras = ventasMesasHoras.validarHorasFiltros(req.body);
        const detalle = await obtenerTicketsVentasMesas(f, seleccion, null, limite);
        const horas = await obtenerHorasVentasMesas(f, seleccion, filtrosHoras);
        const charts = await ventasMesas.createCharts(report);
        if (!isExcel) charts.horas = await ventasMesasHoras.createHorasChart(horas);
        const buffer = isExcel
            ? await ventasMesas.createExcelBuffer(report, charts, detalle, horas)
            : await ventasMesas.createPdfBuffer(report, charts, detalle, horas);
        res.setHeader('Content-Type', isExcel
            ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
            : 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="${ventasMesas.reportFilename(report, isExcel ? 'xlsx' : 'pdf')}"`);
        res.setHeader('Content-Length', buffer.length);
        res.send(Buffer.from(buffer));
    } catch (e) {
        vmError(res, e, `Error exportando ventas por tipo de mesa a ${formato}:`);
    }
}

app.post('/api/reports/ventas-mesas/export/excel', isAuthenticated, (req, res) => exportarVentasMesas(req, res, 'excel'));
app.post('/api/reports/ventas-mesas/export/pdf', isAuthenticated, (req, res) => exportarVentasMesas(req, res, 'pdf'));

// =========== ESTADOS RESULTADOS: ESTADO RESULTADOS RESTAURANTE ===========
// sp_Estado_Resultados escribe en tablas globales (t_estadoResultados, Estado_Resultados,
// R_Estado_Resultado) sin clave de sesión. Por eso se ejecuta dentro de una transacción con
// un applock exclusivo, se lee el resumen y se hace ROLLBACK: la web obtiene el resultado sin
// dejar cambios en las tablas que usa el ERP ni mezclar datos entre usuarios concurrentes.
const estadoResultados = require('./lib/estado-resultados-report');

async function ejecutarEstadoResultados(f) {
    const pool = await getConnection();
    if (!pool) throw new Error('No se pudo conectar a la base de datos');
    const transaction = new sql.Transaction(pool);
    await transaction.begin();
    try {
        const lock = await new sql.Request(transaction).query(`DECLARE @r int;
            EXEC @r = sp_getapplock @Resource = 'sp_Estado_Resultados', @LockMode = 'Exclusive',
                @LockOwner = 'Transaction', @LockTimeout = 10000;
            SELECT @r AS resultado`);
        if (Number(lock.recordset[0]?.resultado) < 0) {
            const error = new Error('El reporte está siendo generado por otro usuario. Intente nuevamente en unos segundos.');
            error.status = 503; throw error;
        }
        await new sql.Request(transaction)
            .input('empresa', sql.Int, f.empresa).input('mes', sql.Int, f.mes).input('anio', sql.Int, f.anio)
            .execute('sp_Estado_Resultados');
        const result = await new sql.Request(transaction)
            .query('SELECT codigo, Descripcion, Monto, Porcentaje FROM R_Estado_Resultado');
        return result.recordset;
    } catch (e) {
        if (e.number === 8134) {
            const error = new Error('No hay ventas registradas en el período seleccionado.');
            error.status = 422; throw error;
        }
        throw e;
    } finally {
        try { await transaction.rollback(); } catch (rollbackError) { console.error('Rollback estado de resultados:', rollbackError.message); }
    }
}

function erAutorizar(req, res) {
    if (!tienePermiso(req, 'estados_resultados')) { res.status(403).json({ message: 'Sin permisos' }); return null; }
    const { empresa } = req.body || {};
    if (!empresa) { res.status(400).json({ message: 'Seleccione una empresa' }); return null; }
    return exigirEmpresa(req, res, empresa, 'tabla200_numero');
}

function erError(res, error, contexto) {
    if (!error.status) console.error(contexto, error);
    res.status(error.status || 500).json({ message: error.status ? error.message : 'Error generando el estado de resultados' });
}

async function obtenerEstadoResultados(req, empresa, generadoPor) {
    const f = estadoResultados.validarFiltros(req.body);
    const rows = await ejecutarEstadoResultados(f);
    return estadoResultados.buildResumen(rows, {
        empresa: empresa.nombre_visible || empresa.nombre_ventas, empresaId: f.empresa, mes: f.mes, anio: f.anio, generadoPor
    });
}

app.post('/api/reports/estado-resultados', isAuthenticated, async (req, res) => {
    const empresa = erAutorizar(req, res);
    if (!empresa) return;
    try {
        const report = await obtenerEstadoResultados(req, empresa);
        delete report.generadoPor;
        res.json(report);
    } catch (e) {
        erError(res, e, 'Error en estado de resultados:');
    }
});

async function exportarEstadoResultados(req, res, formato) {
    const empresa = erAutorizar(req, res);
    if (!empresa) return;
    try {
        const user = usuarioActual(req);
        const report = await obtenerEstadoResultados(req, empresa, user.nombre || user.usuario);
        const charts = await estadoResultados.createCharts(report);
        const isExcel = formato === 'excel';
        const buffer = isExcel
            ? await estadoResultados.createExcelBuffer(report, charts)
            : await estadoResultados.createPdfBuffer(report, charts);
        res.setHeader('Content-Type', isExcel
            ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
            : 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="${estadoResultados.reportFilename(report, isExcel ? 'xlsx' : 'pdf')}"`);
        res.setHeader('Content-Length', buffer.length);
        res.send(Buffer.from(buffer));
    } catch (e) {
        erError(res, e, `Error exportando estado de resultados a ${formato}:`);
    }
}

app.post('/api/reports/estado-resultados/export/excel', isAuthenticated, (req, res) => exportarEstadoResultados(req, res, 'excel'));
app.post('/api/reports/estado-resultados/export/pdf', isAuthenticated, (req, res) => exportarEstadoResultados(req, res, 'pdf'));

// =========== ESTADOS RESULTADOS: INGRESOS VS EGRESOS ===========
// sp_Balance_Calculo_anterior hace `delete t_balance` y vuelve a llenarla (tabla global, sin clave
// de sesión). Igual que con sp_Estado_Resultados: transacción + applock exclusivo + ROLLBACK.
// Las agrupaciones personalizadas (esquemas) se guardan por empresa en dbo.IvE_Esquemas.
const ingresosEgresos = require('./lib/ingresos-egresos-report');
const iveAgrupacion = require('./lib/ingresos-egresos-agrupacion');
const IVE_ERROR_SIN_TABLA = 208;          // Invalid object name: falta sql/setup_ingresos_egresos.sql
const IVE_ERRORES_DUPLICADO = [2601, 2627];
const IVE_SIN_TABLA_MSG = 'Para guardar agrupaciones, ejecute primero sql/setup_ingresos_egresos.sql en la base de datos.';

// La misma lógica de agrupación que usa el servidor, servida al navegador.
app.get('/js/ive-agrupacion.js', (req, res) => {
    res.type('application/javascript');
    res.sendFile(path.join(__dirname, 'lib', 'ingresos-egresos-agrupacion.js'));
});

async function ejecutarBalance(f) {
    const pool = await getConnection();
    if (!pool) throw new Error('No se pudo conectar a la base de datos');
    const transaction = new sql.Transaction(pool);
    await transaction.begin();
    try {
        const lock = await new sql.Request(transaction).query(`DECLARE @r int;
            EXEC @r = sp_getapplock @Resource = 'sp_Balance_Calculo_anterior', @LockMode = 'Exclusive',
                @LockOwner = 'Transaction', @LockTimeout = 10000;
            SELECT @r AS resultado`);
        if (Number(lock.recordset[0]?.resultado) < 0) {
            const error = new Error('El reporte está siendo generado por otro usuario. Intente nuevamente en unos segundos.');
            error.status = 503; throw error;
        }
        await new sql.Request(transaction)
            .input('empresa', sql.Int, f.empresa).input('mes', sql.Int, f.mes).input('anio', sql.Int, f.anio)
            .execute('sp_Balance_Calculo_anterior');
        const result = await new sql.Request(transaction).input('empresa', sql.Int, f.empresa)
            .query('SELECT Estado, Categoria, Razon, Monto FROM t_balance WHERE empresa = @empresa');
        return result.recordset;
    } finally {
        try { await transaction.rollback(); } catch (rollbackError) { console.error('Rollback ingresos vs egresos:', rollbackError.message); }
    }
}

function iveAutorizar(req, res, empresa) {
    if (!tienePermiso(req, 'estados_resultados')) { res.status(403).json({ message: 'Sin permisos' }); return null; }
    if (!empresa) { res.status(400).json({ message: 'Seleccione una empresa' }); return null; }
    return exigirEmpresa(req, res, empresa, 'tabla200_numero');
}

function iveError(res, error, contexto) {
    if (error.number === IVE_ERROR_SIN_TABLA) return res.status(503).json({ message: IVE_SIN_TABLA_MSG, sinTabla: true });
    if (IVE_ERRORES_DUPLICADO.includes(error.number)) return res.status(409).json({ message: 'Ya existe un esquema activo con ese nombre para esta empresa.' });
    if (!error.status) console.error(contexto, error);
    res.status(error.status || 500).json({ message: error.status ? error.message : 'Error en Ingresos VS Egresos' });
}

function iveNombreUsuario(req) {
    const user = usuarioActual(req) || {};
    return String(user.nombre || user.usuario || 'Usuario').slice(0, 100);
}

function iveNombreEsquema(value) {
    const nombre = iveAgrupacion.limpiar(value);
    if (!nombre) { const e = new Error('Escriba un nombre para el esquema'); e.status = 400; throw e; }
    if (nombre.length > 60) { const e = new Error('El nombre del esquema admite como máximo 60 caracteres'); e.status = 400; throw e; }
    return nombre;
}

function iveEsquemaDesdeFila(row) {
    let configuracion = { reglas: [], ignoradas: [] };
    try { configuracion = iveAgrupacion.validarConfiguracion(JSON.parse(row.reglas)); }
    catch (e) { console.error(`Esquema ${row.id} con reglas inválidas; se muestra vacío:`, e.message); }
    return {
        id: row.id, empresa: row.empresa, nombre: row.nombre, predeterminado: Boolean(row.es_predeterminado),
        version: row.version, reglas: configuracion.reglas, ignoradas: configuracion.ignoradas,
        creadoPor: row.creado_por, creadoEn: row.creado_en, actualizadoPor: row.actualizado_por, actualizadoEn: row.actualizado_en
    };
}

const IVE_COLUMNAS = 'id, empresa, nombre, reglas, es_predeterminado, version, creado_por, creado_en, actualizado_por, actualizado_en';

async function iveListarEsquemas(empresa) {
    const pool = await getConnection();
    try {
        const result = await pool.request().input('empresa', sql.Int, empresa)
            .query(`SELECT ${IVE_COLUMNAS} FROM dbo.IvE_Esquemas WHERE empresa = @empresa AND activo = 1
                    ORDER BY es_predeterminado DESC, nombre`);
        return { disponible: true, esquemas: result.recordset.map(iveEsquemaDesdeFila) };
    } catch (e) {
        if (e.number === IVE_ERROR_SIN_TABLA) return { disponible: false, esquemas: [] };
        throw e;
    }
}

// Carga un esquema activo y verifica que su empresa esté autorizada para el usuario.
async function iveEsquemaAutorizado(req, res, id) {
    const idNum = Number(id);
    if (!Number.isInteger(idNum) || idNum <= 0) { res.status(400).json({ message: 'Esquema no válido' }); return null; }
    if (!tienePermiso(req, 'estados_resultados')) { res.status(403).json({ message: 'Sin permisos' }); return null; }
    const pool = await getConnection();
    const result = await pool.request().input('id', sql.Int, idNum)
        .query(`SELECT ${IVE_COLUMNAS} FROM dbo.IvE_Esquemas WHERE id = @id AND activo = 1`);
    const row = result.recordset[0];
    if (!row) { res.status(404).json({ message: 'El esquema no existe o fue eliminado' }); return null; }
    if (!iveAutorizar(req, res, row.empresa)) return null;
    return row;
}

async function iveCatalogoGrupos() {
    try {
        const pool = await getConnection();
        const result = await pool.request()
            .query('SELECT RTRIM(c_describe) AS nombre FROM Tablas WHERE n_codtabla = 49 ORDER BY c_describe');
        return result.recordset.map(r => r.nombre).filter(Boolean);
    } catch (e) {
        console.error('No se pudo leer el catálogo de categorías (Tablas 49):', e.message);
        return [];
    }
}

app.post('/api/reports/ingresos-egresos', isAuthenticated, async (req, res) => {
    const empresa = iveAutorizar(req, res, req.body?.empresa);
    if (!empresa) return;
    try {
        const f = ingresosEgresos.validarFiltros(req.body);
        const [rows, esquemas, catalogo] = await Promise.all([ejecutarBalance(f), iveListarEsquemas(f.empresa), iveCatalogoGrupos()]);
        const report = ingresosEgresos.buildReporte(rows, { modo: 'automatica' }, {
            empresa: empresa.nombre_visible || empresa.nombre_ventas, empresaId: f.empresa, mes: f.mes, anio: f.anio
        });
        res.json({
            ...ingresosEgresos.respuestaVista(report),
            esquemas: esquemas.esquemas, esquemasDisponibles: esquemas.disponible,
            catalogo, puedeMarcarPredeterminado: esAdministrador(usuarioActual(req))
        });
    } catch (e) {
        iveError(res, e, 'Error en ingresos vs egresos:');
    }
});

app.get('/api/reports/ingresos-egresos/esquemas', isAuthenticated, async (req, res) => {
    const empresa = iveAutorizar(req, res, req.query.empresa);
    if (!empresa) return;
    try {
        const r = await iveListarEsquemas(Number(empresa.tabla200_numero));
        res.json({ esquemas: r.esquemas, esquemasDisponibles: r.disponible });
    } catch (e) {
        iveError(res, e, 'Error listando esquemas de ingresos vs egresos:');
    }
});

app.post('/api/reports/ingresos-egresos/esquemas', isAuthenticated, async (req, res) => {
    const empresa = iveAutorizar(req, res, req.body?.empresa);
    if (!empresa) return;
    try {
        const nombre = iveNombreEsquema(req.body.nombre);
        const configuracion = iveAgrupacion.validarConfiguracion(req.body);
        const pool = await getConnection();
        const result = await pool.request()
            .input('empresa', sql.Int, Number(empresa.tabla200_numero))
            .input('nombre', sql.NVarChar(60), nombre)
            .input('reglas', sql.NVarChar(sql.MAX), JSON.stringify(configuracion))
            .input('usuario', sql.NVarChar(100), iveNombreUsuario(req))
            .query(`INSERT INTO dbo.IvE_Esquemas (empresa, nombre, reglas, creado_por)
                    OUTPUT INSERTED.id, INSERTED.empresa, INSERTED.nombre, INSERTED.reglas, INSERTED.es_predeterminado,
                           INSERTED.version, INSERTED.creado_por, INSERTED.creado_en, INSERTED.actualizado_por, INSERTED.actualizado_en
                    VALUES (@empresa, @nombre, @reglas, @usuario)`);
        res.status(201).json(iveEsquemaDesdeFila(result.recordset[0]));
    } catch (e) {
        iveError(res, e, 'Error creando esquema de ingresos vs egresos:');
    }
});

app.put('/api/reports/ingresos-egresos/esquemas/:id', isAuthenticated, async (req, res) => {
    try {
        const actual = await iveEsquemaAutorizado(req, res, req.params.id);
        if (!actual) return;
        const nombre = iveNombreEsquema(req.body?.nombre ?? actual.nombre);
        const configuracion = iveAgrupacion.validarConfiguracion(req.body);
        const version = Number(req.body?.version);
        if (!Number.isInteger(version)) return res.status(400).json({ message: 'Falta la versión del esquema' });
        const pool = await getConnection();
        const result = await pool.request()
            .input('id', sql.Int, actual.id).input('version', sql.Int, version)
            .input('nombre', sql.NVarChar(60), nombre)
            .input('reglas', sql.NVarChar(sql.MAX), JSON.stringify(configuracion))
            .input('usuario', sql.NVarChar(100), iveNombreUsuario(req))
            .query(`UPDATE dbo.IvE_Esquemas
                    SET nombre = @nombre, reglas = @reglas, version = version + 1,
                        actualizado_por = @usuario, actualizado_en = SYSUTCDATETIME()
                    OUTPUT INSERTED.id, INSERTED.empresa, INSERTED.nombre, INSERTED.reglas, INSERTED.es_predeterminado,
                           INSERTED.version, INSERTED.creado_por, INSERTED.creado_en, INSERTED.actualizado_por, INSERTED.actualizado_en
                    WHERE id = @id AND activo = 1 AND version = @version`);
        if (!result.recordset.length) {
            return res.status(409).json({ message: `Otro usuario modificó este esquema (${actual.actualizado_por || actual.creado_por || 'otro usuario'}). Recargue para ver la última versión o guarde sus cambios con otro nombre.` });
        }
        res.json(iveEsquemaDesdeFila(result.recordset[0]));
    } catch (e) {
        iveError(res, e, 'Error actualizando esquema de ingresos vs egresos:');
    }
});

app.delete('/api/reports/ingresos-egresos/esquemas/:id', isAuthenticated, async (req, res) => {
    try {
        const actual = await iveEsquemaAutorizado(req, res, req.params.id);
        if (!actual) return;
        const pool = await getConnection();
        await pool.request().input('id', sql.Int, actual.id).input('usuario', sql.NVarChar(100), iveNombreUsuario(req))
            .query(`UPDATE dbo.IvE_Esquemas
                    SET activo = 0, es_predeterminado = 0, version = version + 1, actualizado_por = @usuario, actualizado_en = SYSUTCDATETIME()
                    WHERE id = @id AND activo = 1`);
        res.json({ ok: true });
    } catch (e) {
        iveError(res, e, 'Error eliminando esquema de ingresos vs egresos:');
    }
});

// Solo el Administrador decide qué esquema se abre por defecto en cada empresa.
app.put('/api/reports/ingresos-egresos/esquemas/:id/predeterminado', isAuthenticated, async (req, res) => {
    try {
        if (!esAdministrador(usuarioActual(req))) return res.status(403).json({ message: 'Solo el Administrador puede marcar el esquema predeterminado' });
        const actual = await iveEsquemaAutorizado(req, res, req.params.id);
        if (!actual) return;
        const valor = req.body?.valor !== false;
        const pool = await getConnection();
        const transaction = new sql.Transaction(pool);
        await transaction.begin();
        try {
            await new sql.Request(transaction).input('empresa', sql.Int, actual.empresa)
                .query('UPDATE dbo.IvE_Esquemas SET es_predeterminado = 0 WHERE empresa = @empresa AND es_predeterminado = 1');
            if (valor) {
                await new sql.Request(transaction).input('id', sql.Int, actual.id)
                    .query('UPDATE dbo.IvE_Esquemas SET es_predeterminado = 1 WHERE id = @id AND activo = 1');
            }
            await transaction.commit();
        } catch (e) {
            try { await transaction.rollback(); } catch (_) { /* la transacción ya terminó */ }
            throw e;
        }
        const r = await iveListarEsquemas(actual.empresa);
        res.json({ esquemas: r.esquemas });
    } catch (e) {
        iveError(res, e, 'Error marcando esquema predeterminado:');
    }
});

// La exportación vuelve a ejecutar el SP y aplica la agrupación en el servidor: la de un esquema
// guardado (esquemaId) o la que el usuario está editando y aún no guardó (reglas en el cuerpo).
async function iveAgrupacionExportacion(req, res, empresaId) {
    const body = req.body || {};
    const modo = ['original', 'automatica', 'esquema'].includes(body.modo) ? body.modo : 'automatica';
    if (modo !== 'esquema') return { modo };
    if (Array.isArray(body.reglas)) {
        const configuracion = iveAgrupacion.validarConfiguracion(body);
        const nombre = iveAgrupacion.limpiar(body.nombre).slice(0, 60) || 'Esquema sin nombre';
        return { modo, reglas: configuracion.reglas, nombre, sinGuardar: Boolean(body.sinGuardar) };
    }
    const fila = await iveEsquemaAutorizado(req, res, body.esquemaId);
    if (!fila) return null;
    if (Number(fila.empresa) !== Number(empresaId)) { res.status(400).json({ message: 'El esquema pertenece a otra empresa' }); return null; }
    const esquema = iveEsquemaDesdeFila(fila);
    return { modo, reglas: esquema.reglas, nombre: esquema.nombre };
}

async function exportarIngresosEgresos(req, res, formato) {
    const empresa = iveAutorizar(req, res, req.body?.empresa);
    if (!empresa) return;
    try {
        const f = ingresosEgresos.validarFiltros(req.body);
        const agrupacion = await iveAgrupacionExportacion(req, res, f.empresa);
        if (!agrupacion) return;
        const rows = await ejecutarBalance(f);
        const report = ingresosEgresos.buildReporte(rows, agrupacion, {
            empresa: empresa.nombre_visible || empresa.nombre_ventas, empresaId: f.empresa, mes: f.mes, anio: f.anio,
            generadoPor: iveNombreUsuario(req)
        });
        const charts = await ingresosEgresos.createCharts(report);
        const isExcel = formato === 'excel';
        const buffer = isExcel
            ? await ingresosEgresos.createExcelBuffer(report, charts)
            : await ingresosEgresos.createPdfBuffer(report, charts);
        res.setHeader('Content-Type', isExcel
            ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
            : 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="${ingresosEgresos.reportFilename(report, isExcel ? 'xlsx' : 'pdf')}"`);
        res.setHeader('Content-Length', buffer.length);
        res.send(Buffer.from(buffer));
    } catch (e) {
        iveError(res, e, `Error exportando ingresos vs egresos a ${formato}:`);
    }
}

app.post('/api/reports/ingresos-egresos/export/excel', isAuthenticated, (req, res) => exportarIngresosEgresos(req, res, 'excel'));
app.post('/api/reports/ingresos-egresos/export/pdf', isAuthenticated, (req, res) => exportarIngresosEgresos(req, res, 'pdf'));

// =========== REPORTE: COMPARATIVO BANCO VS EFECTIVO ===========
const CBC_MAX_DIAS = 366;
const CBC_TIPO_DOC = `CASE
    WHEN UPPER(LTRIM(RTRIM(v.Documento))) LIKE 'BAN%' THEN 'No declaradas'
    WHEN UPPER(LTRIM(RTRIM(v.Documento))) LIKE 'F%' THEN 'Facturas'
    WHEN UPPER(LTRIM(RTRIM(v.Documento))) LIKE 'B%' THEN 'Boletas'
    WHEN UPPER(LTRIM(RTRIM(v.Documento))) LIKE 'N%' THEN 'Notas de Venta'
    ELSE 'No declaradas' END`;
const CBC_ES_BANCO = `CASE WHEN RTRIM(v.Razon) LIKE '%(banco)' THEN 1 ELSE 0 END`;

function validarFiltrosComparativo(req, filters = {}) {
    const fInicio = String(filters.fInicio || ''), fFin = String(filters.fFin || '');
    const inicio = parseVentasFecha(fInicio, 'fInicio'), fin = parseVentasFecha(fFin, 'fFin');
    if (fin < inicio) { const error = new Error('La fecha fin no puede ser menor que la fecha inicio'); error.status = 400; throw error; }
    const dias = Math.floor((fin - inicio) / 86400000) + 1;
    if (dias > CBC_MAX_DIAS) { const error = new Error(`El rango máximo permitido es de ${CBC_MAX_DIAS} días`); error.status = 400; throw error; }
    const alcanceEmpresa = resolveComparativoEmpresa(filters.empresa, usuarioActual(req)?.empresas || []);
    const tiposDoc = ['', 'Facturas', 'Boletas', 'Notas de Venta', 'No declaradas'];
    if (!tiposDoc.includes(String(filters.tipoDoc || ''))) { const error = new Error('Tipo de documento no válido'); error.status = 400; throw error; }
    const estados = ['', 'TODOS', 'AMBOS', 'SOLO_BANCO', 'SOLO_EFECTIVO'];
    if (!estados.includes(String(filters.estado || ''))) { const error = new Error('Estado de comparación no válido'); error.status = 400; throw error; }
    const { granularidad, ...cleanFilters } = filters;
    return { ...cleanFilters, ...alcanceEmpresa, fInicio, fFin, inicio, fin };
}

function bindComparativoRequest(request, f) {
    request.input('fInicio', sql.Date, f.fInicio).input('fFin', sql.Date, f.fFin);
    f.nombresPermitidos.forEach((nombre, index) => request.input(`cbcEmp${index}`, sql.VarChar(80), nombre));
    if (f.empresa !== 'all') request.input('cbcEmpresa', sql.VarChar(80), f.empresa);
    if (f.tipoDoc) request.input('cbcTipoDoc', sql.VarChar(30), f.tipoDoc);
    if (f.tipoCargo) request.input('cbcTipoCargo', sql.VarChar(80), f.tipoCargo);
    if (f.razon) request.input('cbcRazon', sql.VarChar(120), String(f.razon).trim());
    return request;
}

function whereComparativo(f) {
    const allowed = f.nombresPermitidos.map((_, index) => `@cbcEmp${index}`).join(', ');
    let where = `WHERE CAST(v.Fecha AS date) BETWEEN @fInicio AND @fFin`;
    where += allowed ? ` AND LTRIM(RTRIM(v.Emp)) IN (${allowed})` : ' AND 1 = 0';
    if (f.empresa !== 'all') where += ' AND LTRIM(RTRIM(v.Emp)) = @cbcEmpresa';
    if (f.tipoDoc) where += ` AND ${CBC_TIPO_DOC} = @cbcTipoDoc`;
    if (f.tipoCargo) where += ' AND LTRIM(RTRIM(v.TipoCargo)) = @cbcTipoCargo';
    if (f.razon) where += ` AND LTRIM(RTRIM(REPLACE(v.Razon COLLATE Latin1_General_100_CI_AI, '(banco)', ''))) LIKE '%' + @cbcRazon + '%'`;
    return where;
}

async function cargarComparativoBanco(req, filters, includeDetail = false) {
    const f = validarFiltrosComparativo(req, filters);
    const pool = await getConnection();
    const fechaGrupo = `CONVERT(char(10), CAST(v.Fecha AS date), 23)`;
    const where = whereComparativo(f);
    const aggregate = await bindComparativoRequest(pool.request(), f).query(`
        SELECT LTRIM(RTRIM(v.Emp)) AS Emp, LTRIM(RTRIM(v.TipoCargo)) AS TipoCargo,
               LTRIM(RTRIM(v.Razon)) AS Razon, ${fechaGrupo} AS FechaGrupo,
               ${CBC_ES_BANCO} AS EsBanco, SUM(v.Monto) AS Monto, COUNT_BIG(*) AS Registros
        FROM dbo.v_CargosCajaBanco v
        ${where}
        GROUP BY LTRIM(RTRIM(v.Emp)), LTRIM(RTRIM(v.TipoCargo)), LTRIM(RTRIM(v.Razon)),
                 ${fechaGrupo}, ${CBC_ES_BANCO}`);
    const reportRows = aggregate.recordset.map(row => ({
        ...row,
        Emp: displayComparativoEmpresa(row.Emp, f.etiquetasEmpresa)
    }));
    const report = bancoComparativo.buildComparisonReport(reportRows, {
        empresa: f.empresaEtiqueta, fInicio: f.fInicio, fFin: f.fFin,
        tipoDoc: f.tipoDoc || '', tipoCargo: f.tipoCargo || '', estado: f.estado || 'TODOS', razon: f.razon || ''
    }, { generadoPor: usuarioActual(req).nombre || usuarioActual(req).usuario });
    let detail = [];
    if (includeDetail) {
        const details = await bindComparativoRequest(pool.request(), f).query(`
            SELECT v.Documento, ${CBC_TIPO_DOC} AS TipoDoc, LTRIM(RTRIM(v.TipoCargo)) AS TipoCargo,
                   LTRIM(RTRIM(v.Razon)) AS Razon, v.Fecha, LTRIM(RTRIM(ISNULL(v.Destinatario, ''))) AS Destinatario,
                   LTRIM(RTRIM(ISNULL(v.Empresa, ''))) AS Empresa, LTRIM(RTRIM(v.Emp)) AS Emp, v.Monto
            FROM dbo.v_CargosCajaBanco v ${where} ORDER BY v.Fecha DESC, v.Documento`);
        const detailRows = details.recordset.map(row => ({
            ...row,
            Emp: displayComparativoEmpresa(row.Emp, f.etiquetasEmpresa)
        }));
        const visible = new Set(report.comparison.map(row => `${row.empresa.toLocaleUpperCase('es-PE')}|${bancoComparativo.normalizeReason(row.razonBase)}`));
        detail = detailRows.filter(row => visible.has(`${String(row.Emp).toLocaleUpperCase('es-PE')}|${bancoComparativo.normalizeReason(row.Razon)}`));
    }
    return { report, detail, f };
}

app.post('/api/reports/cargos-banco-comparativo', isAuthenticated, async (req, res) => {
    if (!tienePermiso(req, 'reportes')) return res.status(403).json({ message: 'Sin permisos' });
    try {
        const { report } = await cargarComparativoBanco(req, req.body?.filters || {});
        res.json(report);
    } catch (error) {
        console.error('Error comparativo banco:', error);
        res.status(error.status || 500).json({ message: error.status ? error.message : 'Error generando comparativo' });
    }
});

app.post('/api/reports/cargos-banco-comparativo/detalle', isAuthenticated, async (req, res) => {
    if (!tienePermiso(req, 'reportes')) return res.status(403).json({ message: 'Sin permisos' });
    const razonBase = String(req.body?.razonBase || '').trim();
    const empresaDetalle = String(req.body?.empresa || req.body?.filters?.empresa || '').trim();
    if (!razonBase || !empresaDetalle) return res.status(400).json({ message: 'Faltan empresa o razón' });
    try {
        const { detail } = await cargarComparativoBanco(req, { ...(req.body?.filters || {}), empresa: empresaDetalle }, true);
        const reasonKey = bancoComparativo.normalizeReason(razonBase);
        const rows = detail.filter(row => bancoComparativo.normalizeReason(row.Razon) === reasonKey);
        const banco = rows.filter(row => bancoComparativo.isBankReason(row.Razon));
        const efectivo = rows.filter(row => !bancoComparativo.isBankReason(row.Razon));
        res.json({ banco, efectivo, totals: {
            montoBanco: banco.reduce((sum, row) => sum + Number(row.Monto || 0), 0),
            montoEfectivo: efectivo.reduce((sum, row) => sum + Number(row.Monto || 0), 0)
        } });
    } catch (error) {
        console.error('Error detalle comparativo banco:', error);
        res.status(error.status || 500).json({ message: error.status ? error.message : 'Error cargando detalle' });
    }
});

async function exportarComparativoBanco(req, res, format) {
    if (!tienePermiso(req, 'reportes')) return res.status(403).json({ message: 'Sin permisos' });
    try {
        const { report, detail } = await cargarComparativoBanco(req, req.body?.filters || {}, format === 'excel');
        const charts = await bancoComparativo.createCharts(report);
        const excel = format === 'excel';
        const buffer = excel ? await bancoComparativo.createExcel(report, detail, charts) : await bancoComparativo.createPdf(report, charts);
        const extension = excel ? 'xlsx' : 'pdf';
        res.setHeader('Content-Type', excel ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="${bancoComparativo.reportFilename(report, extension)}"`);
        res.setHeader('Content-Length', buffer.length); res.send(buffer);
    } catch (error) {
        console.error(`Error exportando comparativo ${format}:`, error);
        res.status(error.status || 500).json({ message: error.status ? error.message : 'Error generando archivo' });
    }
}

app.post('/api/reports/cargos-banco-comparativo/export/excel', isAuthenticated, (req, res) => exportarComparativoBanco(req, res, 'excel'));
app.post('/api/reports/cargos-banco-comparativo/export/pdf', isAuthenticated, (req, res) => exportarComparativoBanco(req, res, 'pdf'));

// Seguimiento de abonos: solo administradores pueden consultar datos bancarios.
const seguimientoAbonos = require('./lib/seguimiento-abonos');
async function cargarSeguimientoAbonos({ filtros, ids }) {
    const pool = await getConnection();
    if (!pool) throw new Error('No se pudo conectar a la base de datos');
    const selected = ids ? seguimientoAbonos.validarIds(ids) : null;
    const f = selected ? null : seguimientoAbonos.validarFiltros(filtros);
    const request = pool.request();
    let where;
    if (selected) {
        request.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(selected));
        where = 'cb.Numero IN (SELECT TRY_CONVERT(int, [value]) FROM OPENJSON(@ids))';
    } else {
        request.input('inicio', sql.Date, f.inicio).input('fin', sql.Date, f.fin)
            .input('cuenta', sql.VarChar(50), f.cuenta).input('documento', sql.VarChar(20), f.documento)
            .input('cuentaExacta', sql.VarChar(20), f.cuentaExacta || '').input('documentoExacto', sql.VarChar(20), f.documentoExacto || '');
        where = `cb.Fecha >= @inicio AND cb.Fecha < DATEADD(day, 1, @fin)
            AND ((@cuentaExacta <> '' AND LTRIM(RTRIM(cb.Cuenta)) = @cuentaExacta) OR (@cuentaExacta = '' AND (@cuenta = '' OR CHARINDEX(@cuenta, cb.Cuenta) > 0 OR CHARINDEX(@cuenta, b.Banco) > 0)))
            AND ((@documentoExacto <> '' AND LTRIM(RTRIM(cb.Documento)) = @documentoExacto) OR (@documentoExacto = '' AND (@documento = '' OR CHARINDEX(@documento, cb.Documento) > 0)))`;
    }
    const result = await request.query(`
        SELECT TOP (1001) cb.Numero, LTRIM(RTRIM(cb.Documento)) Documento, cb.Fecha,
            LTRIM(RTRIM(cb.Cuenta)) Cuenta, LTRIM(RTRIM(b.Banco)) Banco, b.Moneda, LTRIM(RTRIM(mon.c_describe)) MonedaNombre,
            cb.Monto, LTRIM(RTRIM(cb.Detalle)) Detalle
        FROM dbo.CtaBanco cb JOIN dbo.Bancos b ON b.Cuenta = cb.Cuenta
        OUTER APPLY (SELECT TOP (1) c_describe FROM dbo.Tablas WHERE n_codtabla = 4 AND n_numero = b.Moneda ORDER BY c_describe) mon
        WHERE cb.Tipo = 1 AND cb.Clase = 4 AND ${where}
        ORDER BY cb.Fecha DESC, cb.Numero DESC;
        SELECT DISTINCT c.Numero, LTRIM(RTRIM(c.Documento)) Documento, c.Fecha, c.Cajero,
            LTRIM(RTRIM(t.c_describe)) Sede, LTRIM(RTRIM(c.Empresa)) Empresa,
            LTRIM(RTRIM(c.Destinatario)) Destinatario, c.Moneda, LTRIM(RTRIM(mon.c_describe)) MonedaNombre, c.Monto
        FROM dbo.Caja c
        OUTER APPLY (SELECT TOP (1) c_describe FROM dbo.Tablas WHERE n_codtabla = 4 AND n_numero = c.Moneda ORDER BY c_describe) mon
        OUTER APPLY (SELECT TOP (1) c_describe FROM dbo.Tablas WHERE n_codtabla = 200 AND n_numero = c.Cajero ORDER BY c_describe) t
        WHERE c.Tipo = 2 AND c.Razon = 3 AND ISNULL(c.Eliminado, 0) = 0
          AND NULLIF(LTRIM(RTRIM(c.Documento)), '') IS NOT NULL
          AND EXISTS (SELECT 1 FROM dbo.CtaBanco cb JOIN dbo.Bancos b ON b.Cuenta = cb.Cuenta
              WHERE cb.Tipo = 1 AND cb.Clase = 4 AND ${where}
              AND NULLIF(LTRIM(RTRIM(cb.Documento)), '') IS NOT NULL
              AND LTRIM(RTRIM(cb.Documento)) = LTRIM(RTRIM(c.Documento)))
        ORDER BY c.Fecha, c.Numero;`);
    if (result.recordsets[0].length > 1000) throw Object.assign(new Error('Hay más de 1000 salidas; reduzca el rango o precise los filtros.'), { status: 400 });
    if (selected && result.recordsets[0].length !== selected.length) throw Object.assign(new Error('Algunas salidas seleccionadas ya no están disponibles. Vuelva a consultar.'), { status: 400 });
    return seguimientoAbonos.agrupar(result.recordsets[0], result.recordsets[1]);
}
function requiereAdminAbonos(req, res, next) {
    if (!esAdministrador(usuarioActual(req))) return res.status(403).json({ message: 'Reporte disponible solo para Administrador' });
    next();
}
app.post('/api/reports/seguimiento-abonos/sugerencias', isAuthenticated, requiereAdminAbonos, async (req, res) => {
    try {
        const { tipo, texto } = req.body || {};
        const q = typeof texto === 'string' ? texto.trim() : '';
        if (!['cuenta', 'documento'].includes(tipo) || q.length < 2 || q.length > 50) return res.status(400).json({ message: 'Búsqueda inválida' });
        const f = seguimientoAbonos.validarFiltros(req.body.filtros);
        const pool = await getConnection(); if (!pool) throw new Error('Sin conexión');
        const request = pool.request().input('q', sql.VarChar(50), q);
        let query;
        if (tipo === 'cuenta') query = `SELECT TOP (16) LTRIM(RTRIM(Cuenta)) valor, LTRIM(RTRIM(Banco)) banco FROM dbo.Bancos WHERE CHARINDEX(@q, Cuenta) > 0 OR CHARINDEX(@q, Banco) > 0 ORDER BY Banco, Cuenta`;
        else {
            request.input('inicio', sql.Date, f.inicio).input('fin', sql.Date, f.fin).input('exacta', sql.VarChar(20), f.cuentaExacta || '').input('cuenta', sql.VarChar(50), f.cuenta);
            query = `SELECT DISTINCT TOP (16) LTRIM(RTRIM(cb.Documento)) valor FROM dbo.CtaBanco cb JOIN dbo.Bancos b ON b.Cuenta = cb.Cuenta
                WHERE cb.Tipo = 1 AND cb.Clase = 4 AND cb.Fecha >= @inicio AND cb.Fecha < DATEADD(day, 1, @fin)
                AND CHARINDEX(@q, cb.Documento) > 0
                AND ((@exacta <> '' AND LTRIM(RTRIM(cb.Cuenta)) = @exacta) OR (@exacta = '' AND (@cuenta = '' OR CHARINDEX(@cuenta, cb.Cuenta) > 0 OR CHARINDEX(@cuenta, b.Banco) > 0))) ORDER BY valor`;
        }
        const { recordset } = await request.query(query);
        res.json({ opciones: recordset.slice(0, 15), hayMas: recordset.length > 15 });
    } catch (error) { res.status(error.status || 500).json({ message: error.status ? error.message : 'No se pudieron cargar sugerencias' }); }
});
app.post('/api/reports/seguimiento-abonos', isAuthenticated, requiereAdminAbonos, async (req, res) => {
    try { res.json({ grupos: await cargarSeguimientoAbonos({ filtros: req.body?.filtros }) }); }
    catch (error) { console.error('Error seguimiento abonos:', error); res.status(error.status || 500).json({ message: error.status ? error.message : 'Error al consultar movimientos' }); }
});
app.post('/api/reports/seguimiento-abonos/export/:formato', isAuthenticated, requiereAdminAbonos, async (req, res) => {
    const formato = req.params.formato;
    if (!['excel', 'pdf'].includes(formato)) return res.status(400).json({ message: 'Formato no válido' });
    try {
        const grupos = await cargarSeguimientoAbonos({ ids: req.body?.ids });
        const buffer = await seguimientoAbonos[formato](grupos);
        const extension = formato === 'excel' ? 'xlsx' : 'pdf';
        res.setHeader('Content-Type', formato === 'excel' ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="seguimiento-abonos-banco.${extension}"`);
        res.send(buffer);
    } catch (error) { console.error('Error exportación abonos:', error); res.status(error.status || 500).json({ message: error.status ? error.message : 'Error al exportar movimientos' }); }
});

// =========== COSTEO DE PLATOS: COSTO VS VENTA ===========
// Lee Productos (tipo 3 platos, 1/2 insumos), Recetas, Lineas, Clases, Tablas 536 y las ventas con la
// misma lógica que dbo.v_ventas100 (Power BI "Ventas_top"). Escribe solo en sus tablas propias
// (dbo.CP_CostosExtra, dbo.CP_Parametros; ver sql/setup_costeo_platos.sql).
const costeoPlatos = require('./lib/costeo-platos-report');
const CP_ERROR_SIN_TABLA = 208;
const CP_SIN_TABLA_MSG = 'Para guardar costos personalizados, ejecute primero sql/setup_costeo_platos.sql en la base de datos.';

// Ventas por plato (réplica de v_ventas100: día operativo hasta las 6 a. m., sin anulados ni tickets no cancelados).
// vt agrega la tasa de IGV vigente en la fecha de la venta: agrupar siempre también por igvPct.
const CP_VENTAS_CTE = `
    WITH v AS (
        SELECT d.Codpro, d.Cantidad, d.Subtotal, d.Costo,
               CASE WHEN DATEPART(HOUR, t.Fecha) < 6 THEN CAST(DATEADD(DAY, -1, t.Fecha) AS DATE) ELSE CAST(t.Fecha AS DATE) END AS Fecha
        FROM dbo.Docdet d
        INNER JOIN dbo.Doccab c ON c.numero = d.numero AND c.Empresa = d.empresa AND c.Turno = d.turno
        INNER JOIN dbo.Ticket_c t ON t.NroTicket = c.NroPedido
        INNER JOIN dbo.Empleados e ON e.Codemp = t.Mozo
        WHERE c.Eliminado = 0 AND c.Total > 0 AND c.Empresa = @empresa
          AND t.NroTicket NOT IN (SELECT Nro FROM dbo.v_Tickets_no_Cancelados)
          AND c.Fecha >= DATEADD(DAY, -2, @inicio) AND c.Fecha < DATEADD(DAY, 2, @fin)
          AND (@codpro IS NULL OR d.Codpro = @codpro)
    ), vt AS (
        SELECT v.*, ${costeoPlatos.sqlTasaIgv('v.Fecha')} AS igvPct FROM v
    )`;

function cpAutorizar(req, res, empresaValor) {
    if (!tienePermiso(req, 'costeo_platos')) { res.status(403).json({ message: 'Sin permisos de Costeo de Platos' }); return null; }
    if (!empresaValor) { res.status(400).json({ message: 'Seleccione una empresa' }); return null; }
    return exigirEmpresa(req, res, empresaValor, 'tabla200_numero');
}

function cpError(res, error, contexto) {
    if (error.number === CP_ERROR_SIN_TABLA) return res.status(503).json({ message: CP_SIN_TABLA_MSG });
    if (!error.status) console.error(contexto, error);
    res.status(error.status || 500).json({ message: error.status ? error.message : 'Error en el estudio Costo VS Venta' });
}

async function cpConsultaOpcional(promesa) {
    try { return { disponible: true, recordset: (await promesa).recordset }; }
    catch (e) {
        if (e.number === CP_ERROR_SIN_TABLA) return { disponible: false, recordset: [] };
        throw e;
    }
}

async function cpCargarDatos(f, empresa, codpro = null) {
    const pool = await getConnection();
    if (!pool) throw new Error('No se pudo conectar a la base de datos');
    const prefijo = String(empresa.codigo_producto || '').trim();
    if (!/^\d{2}$/.test(prefijo)) { const e = new Error('Empresa sin código de producto configurado'); e.status = 400; throw e; }
    const req = () => pool.request().input('prefijo', sql.VarChar(4), prefijo).input('codpro', sql.Char(10), codpro);
    const filtroPlato = codpro ? 'AND P.CodPro = @codpro' : '';
    const ventasReq = () => req().input('empresa', sql.Int, f.empresa).input('inicio', sql.Date, f.fechaInicio).input('fin', sql.Date, f.fechaFin);

    const pPlatos = req().query(`
        SELECT P.CodPro, P.Nombre, P.Clinea, L.Descripcion AS Linea, P.Clase AS CodClase, C.Descripcion AS Clase,
               P.Afecto, P.Costo, P.PventaMa, P.Eliminado
        FROM dbo.Productos P
        LEFT JOIN dbo.Lineas L ON L.CodLinea = P.Clinea
        LEFT JOIN dbo.Clases C ON C.CodClase = P.Clase
        WHERE P.Tipo = 3 AND P.CodPro LIKE @prefijo + '%' ${filtroPlato}`);
    // Recetas de los platos de la empresa y de todos los insumos tipo 2 (subrecetas; en Cocineria vienen de 07).
    const pRecetas = req().query(`
        SELECT R.codProd, R.CodInsumo, R.Cantidad, R.unimed
        FROM dbo.Recetas R
        WHERE ${codpro ? 'R.codProd = @codpro' : "R.codProd LIKE @prefijo + '%'"}
           OR R.codProd IN (SELECT CodPro FROM dbo.Productos WHERE Tipo = 2)`);
    const pInsumos = pool.request().query(`
        SELECT P.CodPro, P.Nombre, P.Tipo, P.Unimed, P.Costo, P.CosReal, P.Eliminado
        FROM dbo.Productos P WHERE P.CodPro IN (SELECT CodInsumo FROM dbo.Recetas)`);
    const pUnidades = pool.request().query('SELECT n_numero, c_describe, conversion FROM dbo.Tablas WHERE n_codtabla = 536');
    const pIgv = pool.request().query("SELECT TOP 1 n_valor FROM dbo.Valores WHERE c_valor = 'Igvv'");
    const pVentas = ventasReq().query(`${CP_VENTAS_CTE}
        SELECT Codpro, igvPct, SUM(Cantidad) AS unidades, SUM(Subtotal) AS ventaTotal, SUM(Costo * Cantidad) AS costoErp
        FROM vt WHERE Fecha BETWEEN @inicio AND @fin GROUP BY Codpro, igvPct`);
    const pExtras = cpConsultaOpcional(req().query(`
        SELECT Id, CodPro, Concepto, Tipo, Valor, Icono FROM dbo.CP_CostosExtra
        WHERE Activo = 1 AND ${codpro ? 'CodPro = @codpro' : "CodPro LIKE @prefijo + '%'"} ORDER BY Id`));
    const pParametros = cpConsultaOpcional(pool.request().input('empresa', sql.Int, f.empresa)
        .query('SELECT FoodCostObjetivo, FoodCostAlerta, CostoIndirectoPct FROM dbo.CP_Parametros WHERE Empresa = @empresa'));

    const [platos, recetas, insumos, unidades, igv, ventas, extras, parametros] =
        await Promise.all([pPlatos, pRecetas, pInsumos, pUnidades, pIgv, pVentas, pExtras, pParametros]);
    return {
        platos: platos.recordset, recetas: recetas.recordset, insumos: insumos.recordset, unidades: unidades.recordset,
        igvvPct: igv.recordset[0] ? Number(igv.recordset[0].n_valor) : 10.5, ventas: ventas.recordset,
        extras: extras.recordset, parametros: costeoPlatos.normalizarParametros(parametros.recordset[0]),
        tablasDisponibles: extras.disponible && parametros.disponible
    };
}

async function cpObtenerReporte(req, empresa, generadoPor) {
    const f = costeoPlatos.validarFiltros(req.body);
    const data = await cpCargarDatos(f, empresa);
    return costeoPlatos.buildReport(data, { filtros: f, empresa: empresa.nombre_visible || empresa.nombre_ventas, generadoPor });
}

// Empresa del plato (prefijo del código) y verificación de que sea un plato (tipo 3) autorizado.
async function cpPlatoAutorizado(req, res, codpro) {
    if (!tienePermiso(req, 'costeo_platos')) { res.status(403).json({ message: 'Sin permisos de Costeo de Platos' }); return null; }
    const cod = String(codpro || '').trim();
    if (!/^[0-9A-Za-z]{1,10}$/.test(cod)) { res.status(400).json({ message: 'Código de plato no válido' }); return null; }
    if (!exigirEmpresa(req, res, cod.slice(0, 2), 'codigo_producto')) return null;
    const pool = await getConnection();
    const result = await pool.request().input('cod', sql.Char(10), cod).query('SELECT TOP 1 Tipo FROM dbo.Productos WHERE CodPro = @cod');
    if (!result.recordset[0]) { res.status(404).json({ message: 'Plato no encontrado' }); return null; }
    if (Number(result.recordset[0].Tipo) !== 3) { res.status(400).json({ message: 'El producto no es un plato (tipo 3)' }); return null; }
    return cod;
}

app.post('/api/costeo/costo-venta', isAuthenticated, async (req, res) => {
    const empresa = cpAutorizar(req, res, req.body?.empresa);
    if (!empresa) return;
    try {
        const report = await cpObtenerReporte(req, empresa);
        delete report.generadoPor;
        res.json(report);
    } catch (e) { cpError(res, e, 'Error en Costo VS Venta:'); }
});

app.post('/api/costeo/costo-venta/plato', isAuthenticated, async (req, res) => {
    const empresa = cpAutorizar(req, res, req.body?.empresa);
    if (!empresa) return;
    try {
        const f = costeoPlatos.validarFiltros(req.body);
        const codpro = String(req.body?.codpro || '').trim();
        if (!codpro || codpro.slice(0, 2) !== String(empresa.codigo_producto).trim()) return res.status(400).json({ message: 'El plato no pertenece a la empresa seleccionada' });
        const data = await cpCargarDatos(f, empresa, codpro);
        // Tendencia mensual de los últimos 12 meses hasta la fecha final.
        const fin = new Date(`${f.fechaFin}T00:00:00Z`);
        let inicio = new Date(Date.UTC(fin.getUTCFullYear(), fin.getUTCMonth() - 11, 1)).toISOString().slice(0, 10);
        if (inicio < '2025-01-01') inicio = '2025-01-01';
        const pool = await getConnection();
        const tendencia = await pool.request().input('empresa', sql.Int, f.empresa).input('inicio', sql.Date, inicio)
            .input('fin', sql.Date, f.fechaFin).input('codpro', sql.Char(10), codpro)
            .query(`${CP_VENTAS_CTE}
                SELECT YEAR(Fecha) AS anio, MONTH(Fecha) AS mes, igvPct, SUM(Cantidad) AS unidades, SUM(Subtotal) AS ventaTotal,
                       SUM(Costo * Cantidad) AS costoErp
                FROM vt WHERE Fecha BETWEEN @inicio AND @fin GROUP BY YEAR(Fecha), MONTH(Fecha), igvPct`);
        data.tendencia = tendencia.recordset;
        res.json(costeoPlatos.buildDetalle(data, { filtros: f, codPro: codpro }));
    } catch (e) { cpError(res, e, 'Error en detalle Costo VS Venta:'); }
});

async function cpExportar(req, res, formato) {
    const empresa = cpAutorizar(req, res, req.body?.empresa);
    if (!empresa) return;
    try {
        const user = usuarioActual(req);
        const report = await cpObtenerReporte(req, empresa, user.nombre || user.usuario);
        const isExcel = formato === 'excel';
        const buffer = isExcel ? await costeoPlatos.createExcelBuffer(report) : await costeoPlatos.createPdfBuffer(report);
        res.setHeader('Content-Type', isExcel ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="${costeoPlatos.reportFilename(report, isExcel ? 'xlsx' : 'pdf')}"`);
        res.setHeader('Content-Length', buffer.length);
        res.send(Buffer.from(buffer));
    } catch (e) { cpError(res, e, `Error exportando Costo VS Venta a ${formato}:`); }
}
app.post('/api/costeo/costo-venta/export/excel', isAuthenticated, (req, res) => cpExportar(req, res, 'excel'));
app.post('/api/costeo/costo-venta/export/pdf', isAuthenticated, (req, res) => cpExportar(req, res, 'pdf'));

// Costos personalizados por plato (dbo.CP_CostosExtra). El borrado es lógico (Activo = 0).
app.post('/api/costeo/extras', isAuthenticated, async (req, res) => {
    try {
        const cod = await cpPlatoAutorizado(req, res, req.body?.codpro);
        if (!cod) return;
        const x = costeoPlatos.validarExtra(req.body);
        const user = usuarioActual(req);
        const pool = await getConnection();
        const result = await pool.request().input('cod', sql.Char(10), cod).input('concepto', sql.NVarChar(80), x.concepto)
            .input('tipo', sql.VarChar(5), x.tipo).input('valor', sql.Decimal(12, 4), x.valor).input('icono', sql.VarChar(40), x.icono)
            .input('usuario', sql.NVarChar(100), user.nombre || user.usuario)
            .query(`INSERT INTO dbo.CP_CostosExtra (CodPro, Concepto, Tipo, Valor, Icono, UsuarioCrea)
                    OUTPUT INSERTED.Id VALUES (@cod, @concepto, @tipo, @valor, @icono, @usuario)`);
        res.status(201).json({ id: result.recordset[0].Id, message: 'Costo agregado' });
    } catch (e) { cpError(res, e, 'Error guardando costo personalizado:'); }
});

async function cpExtraAutorizado(req, res) {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) { res.status(400).json({ message: 'Costo no válido' }); return null; }
    if (!tienePermiso(req, 'costeo_platos')) { res.status(403).json({ message: 'Sin permisos de Costeo de Platos' }); return null; }
    const pool = await getConnection();
    const result = await pool.request().input('id', sql.Int, id).query('SELECT Id, CodPro FROM dbo.CP_CostosExtra WHERE Id = @id AND Activo = 1');
    const row = result.recordset[0];
    if (!row) { res.status(404).json({ message: 'El costo no existe o fue eliminado' }); return null; }
    if (!exigirEmpresa(req, res, String(row.CodPro).trim().slice(0, 2), 'codigo_producto')) return null;
    return row;
}

app.put('/api/costeo/extras/:id', isAuthenticated, async (req, res) => {
    try {
        const row = await cpExtraAutorizado(req, res);
        if (!row) return;
        const x = costeoPlatos.validarExtra(req.body);
        const user = usuarioActual(req);
        const pool = await getConnection();
        await pool.request().input('id', sql.Int, row.Id).input('concepto', sql.NVarChar(80), x.concepto)
            .input('tipo', sql.VarChar(5), x.tipo).input('valor', sql.Decimal(12, 4), x.valor).input('icono', sql.VarChar(40), x.icono)
            .input('usuario', sql.NVarChar(100), user.nombre || user.usuario)
            .query(`UPDATE dbo.CP_CostosExtra SET Concepto = @concepto, Tipo = @tipo, Valor = @valor, Icono = @icono,
                    UsuarioMod = @usuario, FechaMod = SYSUTCDATETIME() WHERE Id = @id`);
        res.json({ message: 'Costo actualizado' });
    } catch (e) { cpError(res, e, 'Error actualizando costo personalizado:'); }
});

app.delete('/api/costeo/extras/:id', isAuthenticated, async (req, res) => {
    try {
        const row = await cpExtraAutorizado(req, res);
        if (!row) return;
        const user = usuarioActual(req);
        const pool = await getConnection();
        await pool.request().input('id', sql.Int, row.Id).input('usuario', sql.NVarChar(100), user.nombre || user.usuario)
            .query('UPDATE dbo.CP_CostosExtra SET Activo = 0, UsuarioMod = @usuario, FechaMod = SYSUTCDATETIME() WHERE Id = @id');
        res.json({ message: 'Costo eliminado' });
    } catch (e) { cpError(res, e, 'Error eliminando costo personalizado:'); }
});

// Parámetros del estudio por empresa (dbo.CP_Parametros).
app.put('/api/costeo/parametros', isAuthenticated, async (req, res) => {
    const empresa = cpAutorizar(req, res, req.body?.empresa);
    if (!empresa) return;
    try {
        const p = costeoPlatos.validarParametros(req.body);
        const user = usuarioActual(req);
        const pool = await getConnection();
        await pool.request().input('empresa', sql.Int, Number(empresa.tabla200_numero))
            .input('fo', sql.Decimal(5, 2), p.foodCostObjetivo).input('fa', sql.Decimal(5, 2), p.foodCostAlerta)
            .input('ci', sql.Decimal(5, 2), p.costoIndirectoPct).input('usuario', sql.NVarChar(100), user.nombre || user.usuario)
            .query(`MERGE dbo.CP_Parametros AS t USING (SELECT @empresa AS Empresa) AS s ON t.Empresa = s.Empresa
                    WHEN MATCHED THEN UPDATE SET FoodCostObjetivo = @fo, FoodCostAlerta = @fa, CostoIndirectoPct = @ci,
                        Usuario = @usuario, FechaMod = SYSUTCDATETIME()
                    WHEN NOT MATCHED THEN INSERT (Empresa, FoodCostObjetivo, FoodCostAlerta, CostoIndirectoPct, Usuario)
                        VALUES (@empresa, @fo, @fa, @ci, @usuario);`);
        res.json({ message: 'Parámetros guardados', parametros: { ...p, personalizados: true } });
    } catch (e) { cpError(res, e, 'Error guardando parámetros de costeo:'); }
});

// ==========================================
//  AUDITORÍA › SUBIR A TABLAS DOCUMENTOS (solo Administrador)
//  Ver lib/carga-tablas.js. Requiere sql/setup_carga_tablas.sql.
// ==========================================
let ctOcupado = false;

// Conexión propia y limpia por carga: necesita más tiempo de espera que el resto de la app, y las tablas
// temporales e IDENTITY_INSERT quedan vivos en la conexión, así que no se puede reutilizar.
function ctConexionCarga() {
    return new sql.ConnectionPool({
        user: process.env.DB_USER, password: process.env.DB_PASS, server: process.env.DB_SERVER, database: process.env.DB_NAME,
        requestTimeout: 180000, pool: { max: 1, min: 0 }, options: { encrypt: true, trustServerCertificate: false }
    }).connect();
}

function ctSoloAdmin(req, res, next) {
    if (esAdministrador(usuarioActual(req))) return next();
    res.status(403).json({ message: 'Solo Administrador' });
}

const ctLeerArchivo = express.raw({
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', limit: cargaTablas.MAX_BYTES
});
function ctArchivo(req, res, next) {
    ctLeerArchivo(req, res, err => {
        if (!err) return next();
        const grande = err.type === 'entity.too.large';
        res.status(grande ? 413 : 400).json({ message: grande ? 'El archivo supera el máximo de 10 MB.' : 'No se pudo recibir el archivo.' });
    });
}

function ctError(res, e, contexto) {
    if (!e.status || e.causa) console.error(contexto, e.causa || e);
    res.status(e.status || 500).json({ message: e.status ? e.message : 'No se pudo completar la operación. No se grabó nada.' });
}

app.get('/api/auditoria/carga-tablas/tablas', isAuthenticated, ctSoloAdmin, async (req, res) => {
    try {
        const catalogo = await cargaTablas.leerCatalogo(await getConnection());
        res.json([...catalogo.values()].map(t => t.nombre).filter(n => !cargaTablas.tablaBloqueada(n)));
    } catch (e) { ctError(res, e, 'Error listando tablas:'); }
});

app.get('/api/auditoria/carga-tablas/plantilla', isAuthenticated, ctSoloAdmin, async (req, res) => {
    try {
        const nombres = [...new Set(String(req.query.tablas || '').split(',').map(cargaTablas.clave).filter(Boolean))];
        if (!nombres.length || nombres.length > 30) return res.status(400).json({ message: 'Elige entre 1 y 30 tablas.' });
        const catalogo = await cargaTablas.leerCatalogo(await getConnection());
        const tablas = nombres.map(n => catalogo.get(n));
        if (tablas.some(t => !t || cargaTablas.tablaBloqueada(t.nombre))) return res.status(400).json({ message: 'Una de las tablas no existe o no está permitida.' });
        const buffer = await cargaTablas.crearPlantilla(tablas);
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', 'attachment; filename="Plantilla_Tablas.xlsx"');
        res.send(buffer);
    } catch (e) { ctError(res, e, 'Error creando plantilla:'); }
});

app.post('/api/auditoria/carga-tablas/analizar', isAuthenticated, ctSoloAdmin, ctArchivo, async (req, res) => {
    let pool = null;
    try {
        const catalogo = await cargaTablas.leerCatalogo(await getConnection());
        const hojas = await cargaTablas.analizarArchivo(req.body, catalogo);
        // Si esta consulta falla, el análisis sigue: Probar y Subir repiten el control.
        let existencia = null;
        if (hojas.some(h => h.estado === 'ok')) {
            try {
                pool = await ctConexionCarga();
                existencia = await cargaTablas.revisarExistencia({ pool, sql, hojas, catalogo });
            } catch (e) { console.error('Error revisando existentes:', e); }
        }
        res.json({
            hash: cargaTablas.hashArchivo(req.body), revisado: Boolean(existencia),
            aviso: existencia && cargaTablas.avisoMezcla(hojas, existencia),
            hojas: hojas.map(h => ({
                ...cargaTablas.resumenHoja(h, h.tabla && catalogo.get(cargaTablas.clave(h.tabla))),
                existencia: existencia?.[cargaTablas.clave(h.hoja)] || null
            }))
        });
    } catch (e) { ctError(res, e, 'Error analizando Excel:'); } finally { await pool?.close().catch(() => {}); }
});

// Query: modo=probar|subir, hash (del análisis), archivo, hojas = JSON [{ hoja, repetidas, conservarIdentidad }]
app.post('/api/auditoria/carga-tablas/ejecutar', isAuthenticated, ctSoloAdmin, ctArchivo, async (req, res) => {
    if (ctOcupado) return res.status(409).json({ message: 'Hay otra carga en curso. Espera a que termine.' });
    ctOcupado = true;
    let pool = null;
    try {
        const { modo } = req.query;
        if (!['probar', 'subir'].includes(modo)) throw cargaTablas.errorCarga(400, 'Modo no válido.');
        let elegidas;
        try { elegidas = JSON.parse(req.query.hojas); } catch { elegidas = null; }
        if (!Array.isArray(elegidas) || !elegidas.length
            || elegidas.some(h => !h || typeof h.hoja !== 'string' || !['bloquear', 'omitir', 'insertar'].includes(h.repetidas))) {
            throw cargaTablas.errorCarga(400, 'Marca al menos una hoja para subir.');
        }
        if (!Buffer.isBuffer(req.body)) throw cargaTablas.errorCarga(400, 'No se recibió el archivo Excel.');
        const hash = cargaTablas.hashArchivo(req.body);
        if (hash !== req.query.hash) throw cargaTablas.errorCarga(409, 'El archivo cambió después del análisis. Vuelve a analizarlo.');

        const catalogo = await cargaTablas.leerCatalogo(await getConnection());
        const opciones = Object.fromEntries(elegidas.map(h => [cargaTablas.clave(h.hoja), { conservarIdentidad: h.conservarIdentidad === true }]));
        const hojas = (await cargaTablas.analizarArchivo(req.body, catalogo, opciones)).filter(h => cargaTablas.clave(h.hoja) in opciones);
        const malas = hojas.filter(h => h.estado !== 'ok');
        if (malas.length || hojas.length !== elegidas.length) {
            const e = malas[0]?.errores[0];
            throw cargaTablas.errorCarga(400, malas[0]
                ? `La hoja ${malas[0].hoja} no se puede subir${e ? `: ${e.fila ? `fila ${e.fila}, ` : ''}${e.columna ? `${e.columna}: ` : ''}${e.mensaje}` : '.'}`
                : 'Una de las hojas marcadas no está en el archivo.');
        }
        const user = usuarioActual(req);
        pool = await ctConexionCarga();
        res.json(await cargaTablas.ejecutarCarga({
            pool, sql, hojas, catalogo, grabar: modo === 'subir',
            repetidas: Object.fromEntries(elegidas.map(h => [cargaTablas.clave(h.hoja), h.repetidas])),
            registro: { usuario: String(user.usuario || user.nombre).slice(0, 100), archivo: String(req.query.archivo || 'sin nombre').slice(0, 260), hash }
        }));
    } catch (e) { ctError(res, e, 'Error en carga de tablas:'); } finally {
        await pool?.close().catch(() => {});
        ctOcupado = false;
    }
});

// ==========================================
//  AUDITORÍA › DESCARGA DE TABLAS SISTEMA (solo Administrador)
//  Ver lib/descarga-tablas.js. Requiere sql/setup_descarga_tablas.sql (registro de descargas).
//  Flujo: preparar (valida, cuenta y da un id) → archivo/:id (una sola vez) → la pantalla consulta estado/:id.
// ==========================================
const DT_SIN_AVANCE_MS = 120000;
const DT_VIGENCIA_MS = 600000;
const dtTrabajos = new Map();
const dtEnCurso = () => [...dtTrabajos.values()].some(t => t.estado === 'descargando');

// Conexión propia: las descargas grandes no ocupan las conexiones de la app ni su límite de 15 s.
function dtConexion() {
    return new sql.ConnectionPool({
        user: process.env.DB_USER, password: process.env.DB_PASS, server: process.env.DB_SERVER, database: process.env.DB_NAME,
        requestTimeout: 0, pool: { max: 2, min: 0 }, options: { encrypt: true, trustServerCertificate: false }
    }).connect();
}

function dtError(res, e, contexto) {
    if (!e.status) console.error(contexto, e);
    res.status(e.status || 500).json({ message: e.status ? e.message : 'No se pudo completar la operación.' });
}

const dtUsuario = req => String(usuarioActual(req).usuario || usuarioActual(req).nombre).slice(0, 100);
function dtTrabajo(req, res) {
    const t = dtTrabajos.get(req.params.id);
    if (t && t.usuario === dtUsuario(req)) return t;
    res.status(404).json({ message: 'La descarga ya no está disponible. Vuelve a pedirla.' });
    return null;
}

app.get('/api/auditoria/descarga-tablas/tablas', isAuthenticated, ctSoloAdmin, async (req, res) => {
    try {
        const catalogo = await descargaTablas.leerCatalogo(await getConnection());
        res.json({
            maxExcel: descargaTablas.MAX_EXCEL,
            tablas: [...catalogo.values()].map(t => ({ nombre: t.nombre, filas: t.filas, kb: t.kb, columnas: t.columnas.length }))
        });
    } catch (e) { dtError(res, e, 'Error listando tablas:'); }
});

app.get('/api/auditoria/descarga-tablas/detalle', isAuthenticated, ctSoloAdmin, async (req, res) => {
    try {
        const pool = await getConnection();
        const tabla = descargaTablas.buscarTabla(await descargaTablas.leerCatalogo(pool), req.query.tabla);
        res.json({
            nombre: tabla.nombre, filas: tabla.filas, kb: tabla.kb, avisos: descargaTablas.avisosDe(tabla),
            columnas: tabla.columnas.map(c => ({ nombre: c.nombre, tipo: descargaTablas.etiquetaTipo(c), fecha: descargaTablas.esFecha(c) })),
            previa: await descargaTablas.vistaPrevia(pool, tabla)
        });
    } catch (e) { dtError(res, e, 'Error leyendo tabla:'); }
});

app.post('/api/auditoria/descarga-tablas/preparar', isAuthenticated, ctSoloAdmin, async (req, res) => {
    let pool = null;
    try {
        for (const [id, t] of dtTrabajos) if (t.estado !== 'descargando' && Date.now() - t.creado > DT_VIGENCIA_MS) dtTrabajos.delete(id);
        if (dtEnCurso()) throw descargaTablas.errorDescarga(409, 'Hay otra descarga en curso. Espera a que termine.');
        pool = await dtConexion();
        const pedido = descargaTablas.validarPedido(req.body, await descargaTablas.leerCatalogo(pool));
        const total = await descargaTablas.contarFilas(pool, sql, pedido);
        if (pedido.formato === 'xlsx' && total > descargaTablas.MAX_EXCEL) {
            throw descargaTablas.errorDescarga(422, `Son ${total.toLocaleString('es-PE')} filas y en Excel se permiten hasta ${descargaTablas.MAX_EXCEL.toLocaleString('es-PE')}. Descárgala en CSV o acota las fechas.`);
        }
        const id = randomUUID();
        dtTrabajos.set(id, { id, usuario: dtUsuario(req), pedido, total, filas: 0, estado: 'listo', creado: Date.now() });
        res.json({ id, total });
    } catch (e) { dtError(res, e, 'Error preparando descarga:'); } finally { await pool?.close().catch(() => {}); }
});

app.get('/api/auditoria/descarga-tablas/estado/:id', isAuthenticated, ctSoloAdmin, (req, res) => {
    const t = dtTrabajo(req, res);
    if (t) res.json({ estado: t.estado, filas: t.filas, total: t.total, mensaje: t.mensaje || null });
});

app.post('/api/auditoria/descarga-tablas/cancelar/:id', isAuthenticated, ctSoloAdmin, (req, res) => {
    const t = dtTrabajo(req, res);
    if (!t) return;
    if (t.estado === 'listo') t.estado = 'cancelada';
    t.cancelar?.();
    res.json({ message: 'Descarga cancelada' });
});

app.get('/api/auditoria/descarga-tablas/archivo/:id', isAuthenticated, ctSoloAdmin, async (req, res) => {
    const t = dtTrabajo(req, res);
    if (!t) return;
    if (t.estado !== 'listo') return res.status(409).json({ message: 'Esta descarga ya se usó. Vuelve a pedirla.' });
    if (dtEnCurso()) {
        t.estado = 'error'; t.mensaje = 'Hay otra descarga en curso. Espera a que termine.';
        return res.status(409).json({ message: t.mensaje });
    }
    const { pedido } = t;
    let pool = null, lectura = null, registro = null, vigia = null, avance = Date.now();
    t.estado = 'descargando';
    // Cortar la respuesta detiene el resto: el navegador la marca como fallida y nunca queda un archivo a medias.
    t.cancelar = mensaje => { t.cortada = true; t.mensaje = mensaje || null; res.destroy(); };
    res.on('close', () => { if (!res.writableFinished) { t.cortada = true; lectura?.cancel(); } });
    try {
        pool = await dtConexion();
        registro = (await pool.request()
            .input('u', sql.NVarChar(100), t.usuario).input('t', sql.NVarChar(128), pedido.tabla.nombre).input('f', sql.VarChar(4), pedido.formato)
            .input('d', sql.NVarChar(sql.MAX), JSON.stringify({
                columnas: pedido.columnas.length === pedido.tabla.columnas.length ? 'todas' : pedido.columnas.map(c => c.nombre),
                fecha: pedido.fecha, desde: pedido.desde, hasta: pedido.hasta, separador: pedido.formato === 'csv' ? pedido.separador : undefined
            }))
            .query('INSERT INTO dbo.DT_Descargas (Usuario, Tabla, Formato, Detalle) OUTPUT inserted.Id VALUES (@u, @t, @f, @d)')).recordset[0].Id;
        if (t.cortada) throw new Error('Descarga cancelada');

        lectura = descargaTablas.parametros(pool.request(), pedido, sql);
        lectura.arrayRowMode = true;
        const filas = lectura.toReadableStream({ highWaterMark: 1000 });
        filas.on('error', () => {}); // el error se atiende en la escritura
        const alAvanzar = n => { t.filas = n; avance = Date.now(); };
        vigia = setInterval(() => {
            if (Date.now() - avance > DT_SIN_AVANCE_MS) t.cancelar('La descarga se detuvo por falta de avance. Vuelve a intentarlo.');
        }, 10000);
        lectura.query(descargaTablas.consulta(pedido)).catch(() => {});

        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Content-Disposition', `attachment; filename="${descargaTablas.nombreArchivo(pedido)}"`);
        if (pedido.formato === 'xlsx') {
            res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
            await descargaTablas.escribirXlsx(filas, pedido, res, alAvanzar);
        } else {
            const gzip = Boolean(req.acceptsEncodings('gzip'));
            res.setHeader('Content-Type', 'text/csv; charset=utf-8');
            res.setHeader('Vary', 'Accept-Encoding');
            if (gzip) res.setHeader('Content-Encoding', 'gzip');
            await descargaTablas.escribirCsv(filas, pedido, res, alAvanzar, gzip);
        }
        t.estado = 'completa';
    } catch (e) {
        t.estado = t.cortada ? 'cancelada' : 'error';
        if (!t.cortada) {
            const sinTabla = e.number === 208 && /DT_Descargas/i.test(e.message);
            console.error('Error descargando tabla:', e);
            t.mensaje = sinTabla ? 'Falta la tabla DT_Descargas: ejecuta sql/setup_descarga_tablas.sql.' : 'La descarga falló y el archivo quedó incompleto. Vuelve a intentarlo.';
        }
        lectura?.cancel();
        if (res.headersSent) res.destroy();
        else if (!res.destroyed) {
            ['Content-Disposition', 'Content-Encoding'].forEach(h => res.removeHeader(h));
            res.status(503).json({ message: t.mensaje || 'Descarga cancelada' });
        }
    } finally {
        clearInterval(vigia);
        t.cancelar = null;
        if (registro) {
            await pool.request().input('id', sql.Int, registro).input('n', sql.Int, t.filas).input('e', sql.VarChar(12), t.estado)
                .query('UPDATE dbo.DT_Descargas SET Fin = SYSUTCDATETIME(), Filas = @n, Estado = @e WHERE Id = @id')
                .catch(e => console.error('Error cerrando registro de descarga:', e));
        }
        pool?.close().catch(() => {});
    }
});

//-------FINAL
app.listen(PORT, () => console.log(`Servidor en puerto ${PORT}`));
