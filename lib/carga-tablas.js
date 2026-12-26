// ==========================================
//  AUDITORÍA › SUBIR A TABLAS DOCUMENTOS
//  Lee un .xlsx, empareja cada hoja con la tabla del mismo nombre, valida y carga.
//  Solo inserta. Los nombres de tablas y columnas del SQL salen siempre del catálogo
//  de la base, nunca del archivo.
// ==========================================
const crypto = require('crypto');
const ExcelJS = require('exceljs');

const MAX_BYTES = 10 * 1024 * 1024;
const MAX_FILAS = 20000;
const MAX_ERRORES = 100;
const FILAS_POR_LOTE = 2000;

// Accesos, permisos y tablas propias de la web: nunca se cargan desde Excel.
const TABLAS_BLOQUEADAS = new Set([
    'usuariosweb', 'usuarios', 'roles', 'roles_permisos', 'modulos', 'usuarios_empresas', 'empresas_acceso',
    'accesosvarios', 't_accesos', 'sesiones_web', 'actualizaciones_erp', 'ct_cargas'
]);

// Tablas cuya única clave es autonumérica: el número del Excel no dice si el documento ya está en la base.
// Se reconocen por documento, comparando cantidad de filas y montos. La fecha no entra en la clave porque puede
// corregirse después de subir. Documento solo no basta en Caja: la numeración se repite entre empresas y años.
const REGLAS_DOCUMENTO = {
    pagos_tickets: { documento: 'NroTicket', columnas: ['NroTicket'], montos: ['Soles', 'Dolares'] },
    caja: {
        documento: 'Documento', columnas: ['Documento', 'Tipo', 'Razon', 'Cajero', 'TipoCaja'], montos: ['Monto'],
        eliminado: 'Eliminado', permiteVacio: true
    }
};

const TIPOS_TEXTO = new Set(['char', 'varchar', 'nchar', 'nvarchar']);
const TIPOS_FECHA = new Set(['date', 'datetime', 'datetime2', 'smalldatetime']);
const RANGO_ENTERO = {
    tinyint: [0n, 255n], smallint: [-32768n, 32767n], int: [-2147483648n, 2147483647n],
    bigint: [-9223372036854775808n, 9223372036854775807n]
};
const MAX_DINERO = { money: 922337203685477, smallmoney: 214748.3647 };
const RANGO_FECHA = {
    date: ['0001-01-01', '9999-12-31'], datetime2: ['0001-01-01', '9999-12-31'],
    datetime: ['1753-01-01', '9999-12-31'], smalldatetime: ['1900-01-01', '2079-06-05']
};
// Caracteres de Windows-1252 fuera de Latin-1; el resto se grabaría como "?" en char/varchar.
const EXTRA_1252 = '€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ';

const clave = v => String(v ?? '').trim().toLowerCase();
const q = nombre => `[${String(nombre).replace(/]/g, ']]')}]`;
const errorCarga = (status, message, extra = {}) => Object.assign(new Error(message), { status, ...extra });
const hashArchivo = buffer => crypto.createHash('sha256').update(buffer).digest('hex');
const tablaBloqueada = nombre => TABLAS_BLOQUEADAS.has(clave(nombre));

// ---------- catálogo ----------
async function leerCatalogo(pool) {
    const r = await pool.request().query(`
        SELECT t.object_id AS id, t.name AS tabla, c.name AS columna, TYPE_NAME(c.system_type_id) AS tipo,
               c.max_length AS largo, c.precision AS prec, c.scale AS esc, c.is_nullable AS nulo,
               c.is_identity AS identidad, c.is_computed AS calculada, c.collation_name AS colacion,
               CAST(CASE WHEN c.default_object_id <> 0 THEN 1 ELSE 0 END AS bit) AS defecto
        FROM sys.tables t JOIN sys.columns c ON c.object_id = t.object_id
        WHERE t.schema_id = SCHEMA_ID('dbo') ORDER BY t.name, c.column_id;
        SELECT i.object_id AS id, i.index_id AS indice, i.is_primary_key AS pk, c.name AS columna
        FROM sys.indexes i
        JOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id AND ic.is_included_column = 0
        JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
        JOIN sys.tables t ON t.object_id = i.object_id
        WHERE i.is_unique = 1 AND i.has_filter = 0 AND i.is_disabled = 0
        ORDER BY i.object_id, i.is_primary_key DESC, i.index_id, ic.key_ordinal;
        SELECT parent_object_id AS hija, referenced_object_id AS padre FROM sys.foreign_keys;`);
    const [cols, indices, fks] = r.recordsets;
    const porId = new Map();
    for (const c of cols) {
        if (!porId.has(c.id)) porId.set(c.id, { id: c.id, nombre: c.tabla, columnas: [], unicas: [], padres: [] });
        porId.get(c.id).columnas.push({
            nombre: c.columna, tipo: c.tipo, largo: c.largo, prec: c.prec, esc: c.esc, nulo: c.nulo,
            identidad: c.identidad, calculada: c.calculada, colacion: c.colacion, defecto: c.defecto
        });
    }
    const vistos = new Map();
    for (const i of indices) {
        const t = porId.get(i.id);
        if (!t) continue;
        const k = `${i.id}:${i.indice}`;
        if (!vistos.has(k)) { const u = { pk: i.pk, columnas: [] }; vistos.set(k, u); t.unicas.push(u); }
        vistos.get(k).columnas.push(i.columna);
    }
    for (const f of fks) if (f.hija !== f.padre) porId.get(f.hija)?.padres.push(f.padre);
    for (const t of porId.values()) t.regla = REGLAS_DOCUMENTO[clave(t.nombre)] || null;
    return new Map([...porId.values()].map(t => [clave(t.nombre), t]));
}

function tipoSql(c) {
    const n = c.tipo.startsWith('n') ? c.largo / 2 : c.largo;
    if (TIPOS_TEXTO.has(c.tipo)) return `${c.tipo}(${c.largo === -1 ? 'max' : n})`;
    if (c.tipo === 'decimal' || c.tipo === 'numeric') return `${c.tipo}(${c.prec},${c.esc})`;
    if (c.tipo === 'datetime2' || c.tipo === 'time') return `${c.tipo}(${c.esc})`;
    return c.tipo;
}

function etiquetaTipo(c) {
    if (TIPOS_TEXTO.has(c.tipo)) return c.largo === -1 ? 'texto' : `texto (${c.tipo.startsWith('n') ? c.largo / 2 : c.largo})`;
    if (TIPOS_FECHA.has(c.tipo)) return 'fecha';
    if (c.tipo === 'time') return 'hora';
    if (c.tipo === 'bit') return 'sí/no (1 o 0)';
    return RANGO_ENTERO[c.tipo] ? 'entero' : 'número';
}

// ---------- celdas ----------
function valorCelda(celda) {
    let v = celda.value;
    if (v && typeof v === 'object' && !(v instanceof Date)) {
        if (v.formula !== undefined || v.sharedFormula !== undefined) {
            if (v.result === undefined || v.result === null) return { error: 'la fórmula no tiene un resultado guardado; pega solo valores' };
            v = v.result;
        }
        if (v && typeof v === 'object' && !(v instanceof Date)) {
            if (v.error) return { error: `la celda tiene el error ${v.error}` };
            if (v.richText) v = v.richText.map(p => p.text).join('');
            else if (v.text !== undefined) v = v.text?.richText ? v.text.richText.map(p => p.text).join('') : v.text;
            else return { error: 'contenido de celda no compatible' };
        }
    }
    if (typeof v === 'string' && (v.trim() === '' || v.trim() === 'NULL')) v = null;
    return { valor: v ?? null };
}

const dos = n => String(n).padStart(2, '0');

function fechaIso(v) {
    if (v instanceof Date) {
        if (Number.isNaN(v.getTime())) return null;
        // Excel guarda fracciones de día: 13:54:00 puede llegar como 13:53:59.999.
        const s = Math.round(v.getTime() / 1000) * 1000;
        return new Date(Math.abs(s - v.getTime()) <= 5 ? s : v.getTime()).toISOString().slice(0, 23);
    }
    if (typeof v !== 'string') return null;
    const t = v.trim();
    let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2})(\.\d{1,7})?)?)?$/.exec(t);
    let p;
    if (m) p = [m[1], m[2], m[3]];
    else {
        m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?: (\d{1,2}):(\d{2})(?::(\d{2})(\.\d{1,7})?)?)?$/.exec(t);
        if (!m) return null;
        p = [m[3], m[2], m[1]];
    }
    const [a, me, d] = p.map(Number); const h = Number(m[4] || 0), mi = Number(m[5] || 0), s = Number(m[6] || 0);
    const f = new Date(Date.UTC(a, me - 1, d));
    if (f.getUTCFullYear() !== a || f.getUTCMonth() !== me - 1 || f.getUTCDate() !== d || h > 23 || mi > 59 || s > 59) return null;
    return `${p[0]}-${dos(me)}-${dos(d)}T${dos(h)}:${dos(mi)}:${dos(s)}${(m[7] || '.000').slice(0, 4).padEnd(4, '0')}`;
}

/** Convierte un valor de Excel al texto que SQL Server convertirá al tipo de la columna. */
function convertir(v, c, formato) {
    if (v === null || v === undefined) return { valor: null };
    const t = c.tipo;
    if (TIPOS_TEXTO.has(t)) {
        if (v instanceof Date) return { error: 'es una fecha y la columna es de texto; escríbela como texto' };
        let s = typeof v === 'boolean' ? (v ? '1' : '0') : String(v);
        let aviso;
        if (typeof v === 'number') {
            if (/^0+$/.test(formato || '') && Number.isInteger(v) && v >= 0) s = s.padStart(formato.length, '0');
            else aviso = 'numeroEnTexto';
        }
        const max = t.startsWith('n') ? c.largo / 2 : c.largo;
        const largo = s.replace(/ +$/, '').length;
        if (c.largo !== -1 && largo > max) return { error: `tiene ${largo} caracteres y el máximo es ${max}` };
        if (c.largo !== -1) s = s.slice(0, max);
        if (!t.startsWith('n')) {
            const raro = [...s].find(x => x.codePointAt(0) > 255 && !EXTRA_1252.includes(x));
            if (raro) return { error: `el carácter "${raro}" no se puede guardar en esta columna` };
        }
        return { valor: s, aviso };
    }
    if (TIPOS_FECHA.has(t)) {
        const iso = fechaIso(v);
        if (!iso) return { error: 'no es una fecha válida (usa una fecha de Excel, dd/mm/aaaa o aaaa-mm-dd)' };
        const [min, max] = RANGO_FECHA[t];
        if (iso.slice(0, 10) < min || iso.slice(0, 10) > max) return { error: `la fecha está fuera del rango permitido (${min} a ${max})` };
        return { valor: t === 'date' ? iso.slice(0, 10) : iso };
    }
    if (t === 'time') {
        if (v instanceof Date) { const iso = fechaIso(v); return iso ? { valor: iso.slice(11) } : { error: 'no es una hora válida' }; }
        return /^([01]?\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d{1,7})?)?$/.test(String(v).trim())
            ? { valor: String(v).trim() } : { error: 'no es una hora válida (hh:mm:ss)' };
    }
    if (v instanceof Date) return { error: 'es una fecha y la columna es numérica' };
    if (t === 'bit') {
        const s = clave(v);
        if (['1', 'true', 'verdadero', 'si', 'sí'].includes(s)) return { valor: '1' };
        if (['0', 'false', 'falso', 'no'].includes(s)) return { valor: '0' };
        return { error: 'debe ser 1 o 0' };
    }
    const texto = typeof v === 'boolean' ? (v ? '1' : '0') : String(v).trim();
    if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(texto)) {
        return { error: `"${texto.slice(0, 40)}" no es un número válido (usa punto decimal y sin separador de miles)` };
    }
    const n = Number(texto);
    if (!Number.isFinite(n)) return { error: 'número fuera de rango' };
    if (RANGO_ENTERO[t]) {
        if (!Number.isInteger(n)) return { error: 'tiene decimales y la columna es entera' };
        const entero = /^[+-]?\d+$/.test(texto) ? BigInt(texto.replace(/^\+/, '')) : BigInt(n);
        const [min, max] = RANGO_ENTERO[t];
        return entero < min || entero > max ? { error: 'número fuera de rango para la columna' } : { valor: entero.toString() };
    }
    if (t === 'float' || t === 'real') return { valor: String(n) };
    if (MAX_DINERO[t] || t === 'decimal' || t === 'numeric') {
        const esc = MAX_DINERO[t] ? 4 : c.esc;
        const limite = MAX_DINERO[t] ?? 10 ** (c.prec - esc);
        const fijo = /^[+-]?\d+(\.\d+)?$/.test(texto) && (texto.split('.')[1] || '').length <= esc ? texto.replace(/^\+/, '') : n.toFixed(esc);
        if (Math.abs(Number(fijo)) >= limite) return { error: 'número fuera de rango para la columna' };
        return { valor: fijo, aviso: Math.abs(Number(fijo) - n) > 1e-9 * Math.max(1, Math.abs(n)) ? 'redondeo' : undefined };
    }
    return { error: `el tipo ${t} no se puede cargar desde Excel` };
}

// ---------- hojas ----------
function analizarHoja(hoja, tabla, { conservarIdentidad = false } = {}) {
    const r = { hoja: hoja.name, tabla: tabla?.nombre || null, estado: 'ok', filas: [], columnas: [], errores: [], totalErrores: 0, avisos: [] };
    const error = (mensaje, fila = null, columna = null) => {
        r.estado = 'error'; r.totalErrores++;
        if (r.errores.length < MAX_ERRORES) r.errores.push({ fila, columna, mensaje });
    };
    if (!tabla) { r.estado = 'sin_tabla'; return r; }
    if (tablaBloqueada(tabla.nombre)) { r.estado = 'bloqueada'; return r; }

    const porNombre = new Map(tabla.columnas.map(c => [clave(c.nombre), c]));
    const mapa = []; const usados = new Set();
    const cab = hoja.getRow(1);
    const ultima = hoja.columnCount;
    for (let i = 1; i <= ultima; i++) {
        const nombre = String(valorCelda(cab.getCell(i)).valor ?? '').trim();
        if (!nombre) { mapa.push({ i, c: null }); continue; }
        const c = porNombre.get(clave(nombre));
        if (!c) { error(`la columna "${nombre}" no existe en ${tabla.nombre}`, 1, nombre); continue; }
        if (usados.has(c)) { error(`la columna "${nombre}" está repetida`, 1, nombre); continue; }
        if (c.calculada) { error(`"${nombre}" la calcula la base; quítala del Excel`, 1, nombre); continue; }
        usados.add(c); mapa.push({ i, c });
    }
    r.identidad = tabla.columnas.find(c => c.identidad)?.nombre || null;
    r.identidadEnExcel = [...usados].some(c => c.identidad);
    const conservar = conservarIdentidad && r.identidadEnExcel;
    const activas = mapa.filter(m => m.c && (!m.c.identidad || conservar));
    r.columnas = activas.map(m => m.c);
    if (!usados.size) { if (!r.totalErrores) error('la fila 1 no tiene nombres de columna', 1); return r; }

    // Una clave ausente tomaría el valor por defecto sin que nadie lo note (Doccab.Empresa = 2).
    const enClave = new Set(tabla.unicas.flatMap(u => u.columnas));
    const enRegla = new Set(tabla.regla ? [...tabla.regla.columnas, ...tabla.regla.montos] : []);
    const ausentes = tabla.columnas.filter(c => !usados.has(c) && !c.identidad && !c.calculada);
    for (const c of ausentes) {
        if (enClave.has(c.nombre)) error(`falta la columna clave "${c.nombre}"`, 1, c.nombre);
        else if (enRegla.has(c.nombre)) error(`falta la columna "${c.nombre}", necesaria para saber si el documento ya existe`, 1, c.nombre);
        else if (!c.nulo && !c.defecto) error(`falta la columna obligatoria "${c.nombre}"`, 1, c.nombre);
    }
    const opcionales = ausentes.filter(c => !enClave.has(c.nombre) && !enRegla.has(c.nombre) && (c.nulo || c.defecto)).map(c => c.nombre);
    if (opcionales.length) r.avisos.push(`Columnas que no están en el Excel (quedarán con su valor por defecto o vacías): ${opcionales.join(', ')}.`);
    if (r.identidadEnExcel && !conservar) r.avisos.push(`"${r.identidad}" es autonumérica: la base generará números nuevos y se ignoran los del Excel.`);

    const conteo = { numeroEnTexto: new Map(), redondeo: new Map(), vacio: new Map() };
    const sumar = (m, k) => m.set(k, (m.get(k) || 0) + 1);
    let excedido = false;
    hoja.eachRow({ includeEmpty: false }, (row, numero) => {
        if (numero === 1 || excedido) return;
        const celdas = mapa.map(m => ({ ...m, celda: row.getCell(m.i) })).map(m => ({ ...m, leida: valorCelda(m.celda) }));
        if (celdas.every(x => x.leida.valor === null && !x.leida.error)) return;
        if (r.filas.length >= MAX_FILAS) { excedido = true; error(`la hoja supera el máximo de ${MAX_FILAS} filas; divídela en varios archivos`); return; }
        const valores = [];
        for (const { i, c, celda, leida } of celdas) {
            if (!c) { if (leida.valor !== null) error(`hay datos en la columna ${i}, que no tiene nombre en la fila 1`, numero); continue; }
            if (c.identidad && !conservar) continue;
            const conv = leida.error ? leida : convertir(leida.valor, c, celda.numFmt);
            if (conv.error) { error(conv.error, numero, c.nombre); valores.push(null); continue; }
            if (conv.valor === null && c.nombre === tabla.regla?.documento && !tabla.regla.permiteVacio) {
                error('es obligatoria y está vacía', numero, c.nombre); valores.push(null); continue;
            }
            if (conv.valor === null && (!c.nulo || (enClave.has(c.nombre) && c.identidad))) {
                if (TIPOS_TEXTO.has(c.tipo) && !enClave.has(c.nombre)) { sumar(conteo.vacio, c.nombre); valores.push(''); continue; }
                error('es obligatoria y está vacía', numero, c.nombre); valores.push(null); continue;
            }
            if (conv.aviso) sumar(conteo[conv.aviso], c.nombre);
            valores.push(conv.valor);
        }
        r.filas.push({ fila: numero, valores });
    });
    const lista = m => [...m].map(([k, n]) => `${k} (${n})`).join(', ');
    if (conteo.numeroEnTexto.size) r.avisos.push(`Celdas numéricas en columnas de texto; revisa que no se hayan perdido ceros iniciales: ${lista(conteo.numeroEnTexto)}.`);
    if (conteo.redondeo.size) r.avisos.push(`Valores con más decimales que la columna; se redondearán: ${lista(conteo.redondeo)}.`);
    if (conteo.vacio.size) r.avisos.push(`Columnas de texto obligatorias con celdas vacías; se grabarán como texto vacío: ${lista(conteo.vacio)}.`);
    if (!r.filas.length && !r.totalErrores) { r.estado = 'vacia'; }
    return r;
}

async function abrirLibro(buffer) {
    if (!Buffer.isBuffer(buffer) || !buffer.length) throw errorCarga(400, 'No se recibió el archivo Excel.');
    if (buffer.length > MAX_BYTES) throw errorCarga(413, 'El archivo supera el máximo de 10 MB.');
    if (buffer[0] !== 0x50 || buffer[1] !== 0x4b) throw errorCarga(400, 'El archivo no es un .xlsx válido. Si es .xls, guárdalo como .xlsx.');
    const libro = new ExcelJS.Workbook();
    try { await libro.xlsx.load(buffer); } catch { throw errorCarga(400, 'No se pudo leer el archivo Excel.'); }
    if (!libro.worksheets.length) throw errorCarga(400, 'El archivo no tiene hojas.');
    return libro;
}

/** opciones: { [hoja en minúsculas]: { conservarIdentidad } } */
async function analizarArchivo(buffer, catalogo, opciones = {}) {
    const libro = await abrirLibro(buffer);
    const hojas = libro.worksheets.map(h => analizarHoja(h, catalogo.get(clave(h.name)), opciones[clave(h.name)]));
    const vistas = new Set();
    for (const h of hojas) {
        if (!h.tabla) continue;
        if (vistas.has(h.tabla)) { h.estado = 'error'; h.totalErrores++; h.errores.unshift({ fila: null, columna: null, mensaje: 'hay otra hoja para la misma tabla' }); }
        vistas.add(h.tabla);
    }
    return hojas;
}

function resumenHoja(h, tabla) {
    return {
        hoja: h.hoja, tabla: h.tabla, estado: h.estado, totalFilas: h.filas.length, columnas: h.columnas.map(c => c.nombre),
        clave: tabla?.unicas[0]?.columnas || null, regla: tabla?.regla?.columnas || null, identidad: h.identidadEnExcel ? h.identidad : null,
        previa: h.filas.slice(0, 5), errores: h.errores, totalErrores: h.totalErrores, avisos: h.avisos
    };
}

// ---------- carga ----------
/** Tablas referenciadas primero, para no violar claves foráneas entre hojas del mismo archivo. */
function ordenarPorDependencia(hojas, catalogo) {
    const porId = new Map(hojas.map(h => [catalogo.get(clave(h.tabla)).id, h]));
    const orden = []; const vistos = new Set();
    const visitar = id => {
        if (vistos.has(id) || !porId.has(id)) return;
        vistos.add(id);
        catalogo.get(clave(porId.get(id).tabla)).padres.forEach(visitar);
        orden.push(porId.get(id));
    };
    [...porId.keys()].forEach(visitar);
    return orden;
}

/** Columnas únicas que se pueden comparar; una autonumérica conservada también cuenta como clave. */
function clavesComparables(tabla, columnas) {
    const presentes = new Set(columnas.map(c => c.nombre));
    const claves = tabla.unicas.map(u => u.columnas).filter(u => u.every(c => presentes.has(c)));
    const ident = columnas.find(c => c.identidad);
    if (ident && !claves.some(k => k.length === 1 && k[0] === ident.nombre)) claves.push([ident.nombre]);
    return claves;
}

/** Copia las filas del Excel a una tabla temporal con los tipos de la tabla destino. */
async function prepararHoja(nueva, sql, hoja, tmp) {
    const cols = hoja.columnas;
    // batch (no query): una tabla temporal creada con sp_executesql desaparecería al terminar.
    await nueva().batch(`CREATE TABLE ${tmp} ([$fila] int NOT NULL, ${cols.map(c =>
        `${q(c.nombre)} ${tipoSql(c)}${c.colacion ? ` COLLATE ${c.colacion}` : ''} NULL`).join(', ')})`);
    for (let i = 0; i < hoja.filas.length; i += FILAS_POR_LOTE) {
        const json = JSON.stringify(hoja.filas.slice(i, i + FILAS_POR_LOTE).map(f => {
            const o = { f: f.fila };
            f.valores.forEach((v, k) => { if (v !== null) o[`c${k}`] = v; });
            return o;
        }));
        await nueva().input('j', sql.NVarChar(sql.MAX), json).query(`INSERT INTO ${tmp} ([$fila], ${cols.map(c => q(c.nombre)).join(', ')})
            SELECT f, ${cols.map((c, k) => `c${k}`).join(', ')} FROM OPENJSON(@j) WITH (f int '$.f', ${cols.map((c, k) => `c${k} ${tipoSql(c)} '$.c${k}'`).join(', ')})`);
    }
}

const soles = v => Number(v || 0).toFixed(2);
const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

/** Compara por documento: nuevo, igual (mismas filas y montos), distinto o solo eliminado en la base. */
async function compararDocumentos(nueva, hoja, tabla, tmp) {
    const { regla } = tabla; const T = `dbo.${q(tabla.nombre)}`;
    const ks = regla.columnas; const montos = regla.montos;
    const tieneEliminado = regla.eliminado && hoja.columnas.some(c => c.nombre === regla.eliminado);
    const activo = (alias, hay) => (hay ? `CASE WHEN ISNULL(${alias}.${q(regla.eliminado)}, 0) = 1 THEN 0 ELSE 1 END` : '1');
    const sumas = (alias, act) => `COUNT(*) AS total, ISNULL(SUM(${act}), 0) AS n${montos.map((m, i) => `, ISNULL(SUM(CASE WHEN ${act} = 1 THEN ${alias}.${q(m)} ELSE 0 END), 0) AS m${i}`).join('')}`;
    const igual = (a, b) => ks.map(k => `${a}.${q(k)} = ${b}.${q(k)}`).join(' AND ');
    const sinDocumento = alias => `(${ks.map(k => `${alias}.${q(k)} IS NULL`).join(' OR ')} OR ${alias}.${q(regla.documento)} = '')`;
    await nueva().batch(`SELECT e.*, b.total AS btotal, b.n AS bn, ${montos.map((m, i) => `b.m${i} AS bm${i}`).join(', ')},
            CASE WHEN b.total = 0 THEN 'nuevo'
                 WHEN e.n = 0 AND b.n = 0 THEN CASE WHEN e.total = b.total THEN 'igual' ELSE 'distinto' END
                 WHEN b.n = 0 THEN 'eliminado'
                 WHEN e.n = b.n AND ${montos.map((m, i) => `e.m${i} = b.m${i}`).join(' AND ')} THEN 'igual'
                 ELSE 'distinto' END AS estado
        INTO ${tmp}k
        FROM (SELECT ${ks.map(k => `s.${q(k)}`).join(', ')}, MIN(s.[$fila]) AS fila, ${sumas('s', activo('s', tieneEliminado))}
              FROM ${tmp} s WHERE NOT ${sinDocumento('s')} GROUP BY ${ks.map(k => `s.${q(k)}`).join(', ')}) e
        CROSS APPLY (SELECT ${sumas('t', activo('t', Boolean(regla.eliminado)))} FROM ${T} t WHERE ${igual('t', 'e')}) b`);
    const ejemplos = estado => `SELECT TOP 5 RTRIM(${q(regla.documento)}) AS documento, fila, total, n, btotal, bn, ${montos.map((m, i) => `m${i}, bm${i}`).join(', ')} FROM ${tmp}k WHERE estado = '${estado}' ORDER BY fila;`;
    const r = await nueva().query(`SELECT estado, COUNT(*) AS n FROM ${tmp}k GROUP BY estado;
        SELECT COUNT(*) AS n FROM ${tmp} s WHERE ${sinDocumento('s')};
        ${ejemplos('igual')} ${ejemplos('distinto')} ${ejemplos('eliminado')}`);
    const [estados, [{ n: vacias }], iguales, distintos, eliminados] = r.recordsets;
    const cuenta = Object.fromEntries(estados.map(e => [e.estado, e.n]));
    const lado = (x, p) => `${plural(x[`${p}n`], 'fila', 'filas')} por ${montos.map((m, i) => `${soles(x[`${p}m${i}`])}${montos.length > 1 ? ` ${m.toLowerCase()}` : ''}`).join(' y ')}`;
    return {
        existencia: {
            unidad: 'documentos', total: estados.reduce((s, e) => s + e.n, 0), nuevos: cuenta.nuevo || 0, iguales: cuenta.igual || 0,
            distintos: cuenta.distinto || 0, eliminados: cuenta.eliminado || 0, sinDocumento: vacias
        },
        textos: {
            iguales: iguales.map(e => e.documento).join(', '), eliminados: eliminados.map(e => e.documento).join(', '),
            distintos: distintos.map(e => `${e.documento}: Excel ${lado(e, '')}, base ${lado(e, 'b')}`).join('; ')
        },
        sinDocumento, conEstado: estado => `EXISTS (SELECT 1 FROM ${tmp}k d WHERE d.estado = '${estado}' AND ${igual('d', 's')})`
    };
}

/** Busca qué filas del Excel ya están en la base. No escribe en la tabla destino. */
async function compararHoja(nueva, hoja, tabla, repetidas, tmp) {
    const cols = hoja.columnas; const T = `dbo.${q(tabla.nombre)}`; const { regla } = tabla;
    const lista = (alias = '') => cols.map(c => alias + q(c.nombre)).join(', ');
    const res = { bloqueos: [], avisos: [], omitir: '', existencia: null };
    const claves = clavesComparables(tabla, cols);
    const docs = regla ? await compararDocumentos(nueva, hoja, tabla, tmp) : null;
    if (docs) {
        const { existencia: e, textos: t } = docs; const por = regla.columnas.join(' + ');
        res.existencia = e;
        if (e.iguales && repetidas !== 'omitir') res.bloqueos.push(`${plural(e.iguales, 'documento ya existe', 'documentos ya existen')} en la base por ${por} (por ejemplo, ${t.iguales}).`);
        if (e.distintos) res.bloqueos.push(`${plural(e.distintos, 'documento ya existe', 'documentos ya existen')} en la base con otra cantidad de filas u otro monto. Revísalos o quítalos del Excel (${t.distintos}).`);
        if (e.eliminados) res.bloqueos.push(`${plural(e.eliminados, 'documento figura', 'documentos figuran')} en la base solo como eliminado. Revísalos o quítalos del Excel (por ejemplo, ${t.eliminados}).`);
        if (e.sinDocumento) res.avisos.push(`${plural(e.sinDocumento, 'fila no tiene', 'filas no tienen')} ${por} completo: no se puede comprobar si ya ${e.sinDocumento === 1 ? 'está' : 'están'} en la base.`);
        res.omitir += ` AND NOT ${docs.conEstado('igual')}`;
    }
    for (const k of claves) {
        const ks = k.map(q).join(', ');
        const igual = k.map(c => `t.${q(c)} = s.${q(c)}`).join(' AND ');
        // Con regla por documento, un número ya usado por otro documento no puede pasar por "ya existe".
        const ajeno = docs ? ` AND NOT ${docs.conEstado('igual')}` : '';
        const r = await nueva().query(`
            SELECT TOP 5 MIN([$fila]) AS a, MAX([$fila]) AS b FROM ${tmp} GROUP BY ${ks} HAVING COUNT(*) > 1 ORDER BY 1;
            SELECT COUNT(*) AS n FROM ${tmp} s WHERE EXISTS (SELECT 1 FROM ${T} t WHERE ${igual})${ajeno};
            SELECT TOP 5 [$fila] AS f FROM ${tmp} s WHERE EXISTS (SELECT 1 FROM ${T} t WHERE ${igual})${ajeno} ORDER BY 1;`);
        const [dentro, [{ n: existentes }], ejemplos] = r.recordsets;
        if (dentro.length) res.bloqueos.push(`La clave ${k.join(' + ')} se repite dentro del Excel (por ejemplo, filas ${dentro.map(d => `${d.a} y ${d.b}`).join('; ')}).`);
        const filas = ejemplos.map(e => e.f).join(', ');
        if (existentes && docs) res.bloqueos.push(`${plural(existentes, 'fila usa', 'filas usan')} un ${k.join(' + ')} que en la base ya pertenece a otro registro (por ejemplo, filas ${filas}). No conserves los números del Excel.`);
        else if (existentes && repetidas !== 'omitir') res.bloqueos.push(`${existentes} filas ya existen en la base por ${k.join(' + ')} (por ejemplo, filas ${filas}).`);
        if (!docs) {
            res.omitir += ` AND NOT EXISTS (SELECT 1 FROM ${T} t WHERE ${igual})`;
            const e = res.existencia ||= { unidad: 'filas', total: hoja.filas.length, nuevos: 0, iguales: 0, distintos: 0, eliminados: 0, sinDocumento: 0 };
            e.iguales = Math.max(e.iguales, existentes); e.nuevos = e.total - e.iguales;
        }
    }
    if (!claves.length) {
        // INTERSECT compara filas completas tratando NULL = NULL. Excel no distingue '' de NULL, así que
        // los textos vacíos se comparan como NULL; si no, una línea ya existente pasaría por nueva.
        // Con regla por documento, solo hace falta para las filas que no tienen documento.
        const comparable = alias => cols.map(c => (TIPOS_TEXTO.has(c.tipo) ? `NULLIF(${alias}${q(c.nombre)}, '') AS ${q(c.nombre)}` : alias + q(c.nombre))).join(', ');
        const alcance = docs ? docs.sinDocumento('s') : '1 = 1';
        let existe = null; let existentes = 0; let ejemplos = [];
        if (!docs || docs.existencia.sinDocumento) {
            await nueva().batch(`SELECT ${lista()} INTO ${tmp}d FROM (SELECT ${comparable('s.')} FROM ${tmp} s WHERE ${alcance} INTERSECT SELECT ${comparable('t.')} FROM ${T} t) x`);
            existe = `(${alcance} AND EXISTS (SELECT 1 FROM ${tmp}d d WHERE EXISTS (SELECT ${comparable('s.')} INTERSECT SELECT ${lista('d.')})))`;
            const r = await nueva().query(`SELECT COUNT(*) AS n FROM ${tmp} s WHERE ${existe}; SELECT TOP 5 [$fila] AS f FROM ${tmp} s WHERE ${existe} ORDER BY 1;`);
            existentes = r.recordsets[0][0].n; ejemplos = r.recordsets[1];
        }
        const [{ n: dentro }] = (await nueva().query(`SELECT (SELECT COUNT(*) FROM ${tmp}) - (SELECT COUNT(*) FROM (SELECT DISTINCT ${lista()} FROM ${tmp}) x) AS n;`)).recordset;
        if (existentes) {
            const texto = `${existentes} filas idénticas ya están en la base (por ejemplo, filas ${ejemplos.map(e => e.f).join(', ')}).`;
            if (repetidas === 'bloquear' || (docs && repetidas !== 'omitir')) res.bloqueos.push(texto); else if (repetidas === 'insertar') res.avisos.push(`Se insertan de nuevo: ${texto}`);
        }
        if (dentro) {
            const texto = `Hay ${dentro} filas idénticas a otra dentro del Excel.`;
            if (repetidas === 'bloquear') res.bloqueos.push(texto); else res.avisos.push(`${texto} ${repetidas === 'omitir' ? 'Se insertan las que aún no estén en la base.' : 'Se insertan todas.'}`);
        }
        if (existe && repetidas === 'omitir') res.omitir += ` AND NOT ${existe}`;
        res.existencia ||= { unidad: 'filas', total: hoja.filas.length, nuevos: hoja.filas.length - existentes, iguales: existentes, distintos: 0, eliminados: 0, sinDocumento: 0 };
    }
    return res;
}

async function cargarHoja(tx, sql, hoja, tabla, repetidas, n) {
    const tmp = `#ct_${n}`; const cols = hoja.columnas; const T = `dbo.${q(tabla.nombre)}`;
    const nueva = () => new sql.Request(tx);
    await prepararHoja(nueva, sql, hoja, tmp);
    const { bloqueos, avisos, omitir } = await compararHoja(nueva, hoja, tabla, repetidas, tmp);
    const res = { hoja: hoja.hoja, tabla: tabla.nombre, filas: hoja.filas.length, insertadas: 0, omitidas: 0, bloqueos, avisos };
    if (!bloqueos.length) {
        const conIdent = cols.some(c => c.identidad);
        const lista = (alias = '') => cols.map(c => alias + q(c.nombre)).join(', ');
        const r = await nueva().query(`${conIdent ? `SET IDENTITY_INSERT ${T} ON;` : ''}
            INSERT INTO ${T} (${lista()}) SELECT ${lista('s.')} FROM ${tmp} s WHERE 1 = 1${omitir} ORDER BY s.[$fila];
            SELECT @@ROWCOUNT AS n;
            ${conIdent ? `SET IDENTITY_INSERT ${T} OFF;` : ''}`);
        res.insertadas = r.recordset[0].n;
        res.omitidas = res.filas - res.insertadas;
    }
    return res;
}

/** Al analizar: cuántos registros de cada hoja ya están en la base. Solo lee; siempre termina en ROLLBACK. */
async function revisarExistencia({ pool, sql, hojas, catalogo }) {
    const tx = new sql.Transaction(pool); let abortada = false;
    tx.on('rollback', () => { abortada = true; });
    await tx.begin(sql.ISOLATION_LEVEL.READ_COMMITTED);
    try {
        const nueva = () => new sql.Request(tx); const salida = {};
        for (const [i, h] of hojas.entries()) {
            if (h.estado !== 'ok') continue;
            await prepararHoja(nueva, sql, h, `#ct_${i}`);
            salida[clave(h.hoja)] = (await compararHoja(nueva, h, catalogo.get(clave(h.tabla)), 'omitir', `#ct_${i}`)).existencia;
        }
        return salida;
    } finally { if (!abortada) await tx.rollback().catch(() => {}); }
}

/** Avisa si unas hojas ya están completas en la base y otras parecen nuevas: suele ser una carga repetida o a medias. */
function avisoMezcla(hojas, existencia) {
    const con = hojas.filter(h => existencia[clave(h.hoja)]?.total).map(h => ({ tabla: h.tabla, e: existencia[clave(h.hoja)] }));
    const estan = con.filter(x => x.e.nuevos === 0).map(x => x.tabla); const nuevas = con.filter(x => x.e.nuevos > 0).map(x => x.tabla);
    return estan.length && nuevas.length
        ? `${estan.join(', ')} ya ${estan.length === 1 ? 'está' : 'están'} en la base, pero ${nuevas.join(', ')} ${nuevas.length === 1 ? 'tiene' : 'tienen'} registros nuevos. Revisa si es una carga repetida o incompleta antes de subir.` : null;
}

function mensajeSql(e) {
    const n = e.number;
    if (n === 208 && /CT_Cargas/i.test(e.message)) return [503, 'Falta la tabla CT_Cargas: ejecuta sql/setup_carga_tablas.sql.'];
    if (n === 2627 || n === 2601) return [409, 'Hay una clave que ya existe en la tabla.'];
    if (n === 547) return [409, `Se incumple una relación o regla de la base (${/constraint "([^"]+)"/.exec(e.message)?.[1] || 'restricción'}): el registro relacionado no existe.`];
    if (n === 515) return [400, 'Una columna obligatoria quedó vacía.'];
    if (n === 2628 || n === 8152) return [400, 'Un texto es más largo que su columna.'];
    if ([8114, 8115, 241, 242, 245, 295, 296].includes(n)) return [400, 'Un valor no se puede convertir al tipo de su columna.'];
    if (n === 1205) return [409, 'La base estaba ocupada y canceló la operación. Vuelve a intentarlo.'];
    if (e.code === 'ETIMEOUT') return [504, 'La base tardó demasiado. Divide el archivo o inténtalo fuera de hora punta.'];
    return null;
}

/** Inserta todas las hojas en una transacción. Con grabar=false termina siempre en ROLLBACK. */
async function ejecutarCarga({ pool, sql, hojas, catalogo, repetidas, grabar, registro }) {
    const orden = ordenarPorDependencia(hojas, catalogo);
    const tx = new sql.Transaction(pool);
    let abortada = false; let confirmando = false; let actual = null;
    tx.on('rollback', () => { abortada = true; });
    await tx.begin(sql.ISOLATION_LEVEL.READ_COMMITTED);
    try {
        await new sql.Request(tx).batch('SET XACT_ABORT ON');
        const resultados = [];
        for (const [i, h] of orden.entries()) {
            actual = h.hoja;
            resultados.push(await cargarHoja(tx, sql, h, catalogo.get(clave(h.tabla)), repetidas[clave(h.hoja)] || 'bloquear', i));
        }
        actual = null;
        const bloqueada = resultados.some(r => r.bloqueos.length);
        if (!bloqueada) {
            await new sql.Request(tx).input('u', sql.NVarChar(100), registro.usuario).input('a', sql.NVarChar(260), registro.archivo)
                .input('h', sql.Char(64), registro.hash)
                .input('d', sql.NVarChar(sql.MAX), JSON.stringify(resultados.map(({ tabla, filas, insertadas, omitidas }) => ({ tabla, filas, insertadas, omitidas }))))
                .input('n', sql.Int, resultados.reduce((s, r) => s + r.insertadas, 0))
                .query('INSERT INTO dbo.CT_Cargas (Usuario, Archivo, Hash, Detalle, TotalInsertadas) VALUES (@u, @a, @h, @d, @n)');
        }
        if (grabar && !bloqueada) { confirmando = true; await tx.commit(); } else await tx.rollback();
        return { grabado: grabar && !bloqueada, bloqueada, resultados };
    } catch (e) {
        if (!abortada && !confirmando) await tx.rollback().catch(() => {});
        if (confirmando) throw errorCarga(500, 'Se perdió la conexión al confirmar la carga. Revisa CT_Cargas antes de volver a subir el archivo.', { causa: e });
        const m = mensajeSql(e);
        if (m) throw errorCarga(m[0], `${actual ? `Hoja ${actual}: ` : ''}${m[1]} No se grabó nada.`);
        throw e;
    }
}

// ---------- plantilla ----------
async function crearPlantilla(tablas) {
    const libro = new ExcelJS.Workbook();
    for (const t of tablas) {
        const cols = t.columnas.filter(c => !c.identidad && !c.calculada);
        const hoja = libro.addWorksheet(t.nombre.slice(0, 31), { views: [{ state: 'frozen', ySplit: 1 }] });
        const enClave = new Set(t.unicas.flatMap(u => u.columnas));
        cols.forEach((c, i) => {
            const obligatoria = enClave.has(c.nombre) || (!c.nulo && !c.defecto);
            const col = hoja.getColumn(i + 1);
            col.width = Math.max(12, c.nombre.length + 4);
            if (TIPOS_TEXTO.has(c.tipo)) col.numFmt = '@';
            else if (TIPOS_FECHA.has(c.tipo)) col.numFmt = c.tipo === 'date' ? 'dd/mm/yyyy' : 'dd/mm/yyyy hh:mm:ss';
            const celda = hoja.getCell(1, i + 1);
            celda.value = c.nombre; celda.numFmt = '@';
            celda.font = { bold: true, color: { argb: 'FFFFFFFF' } };
            celda.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: obligatoria ? 'FF1F2D4F' : 'FF6B7A99' } };
            celda.note = `${etiquetaTipo(c)}${obligatoria ? ' · obligatoria' : ''}`;
        });
    }
    return Buffer.from(await libro.xlsx.writeBuffer());
}

module.exports = {
    MAX_BYTES, clave, errorCarga, hashArchivo, tablaBloqueada, leerCatalogo, analizarArchivo, resumenHoja,
    ejecutarCarga, revisarExistencia, avisoMezcla, crearPlantilla, convertir, fechaIso, ordenarPorDependencia, clavesComparables, tipoSql
};
