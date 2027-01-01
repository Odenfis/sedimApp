// ==========================================
//  AUDITORÍA › DESCARGA DE TABLAS SISTEMA
//  Solo lectura. Genera .xlsx y .csv por partes: la tabla nunca se carga completa en memoria y, si quien
//  descarga va lento, la lectura en Azure espera. Los nombres de tablas y columnas del SQL salen siempre del
//  catálogo de la base, nunca de la petición.
// ==========================================
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');
const { setImmediate: respirar } = require('timers/promises');
const zlib = require('zlib');
const archiver = require('archiver');

const MAX_EXCEL = 500000;
const MAX_TEXTO_CELDA = 32767; // límite de Excel
const FILAS_POR_PARTE = 500;
const DIA = 86400000;
const AVISO_CORTE = ' [texto cortado: descárgalo en CSV]';

const TABLAS_BLOQUEADAS = new Set(['sesiones_web']);
const COLUMNA_SECRETA = /pass(word|wd)?$|^pwd|contrase/i;
// Filas que nunca salen, por tabla.
const FILAS_OCULTAS = {
    valores: { sql: "([c_valor] IS NULL OR [c_valor] NOT LIKE 'Autoriza%')", aviso: 'No se incluyen las claves de autorización (Autoriza…).' }
};
const SEPARADORES = { coma: ',', puntoycoma: ';', tab: '\t' };
const FECHAS = new Set(['date', 'datetime', 'datetime2', 'smalldatetime', 'datetimeoffset']);
const RELLENO = new Set(['char', 'nchar']);
const TEXTO = new Set(['char', 'nchar', 'varchar', 'nvarchar', 'text', 'ntext']);
const ENTEROS = new Set(['tinyint', 'smallint', 'int', 'bigint']);

const clave = v => String(v ?? '').trim().toLowerCase();
const q = n => `[${String(n).replace(/]/g, ']]')}]`;
const errorDescarga = (status, message) => Object.assign(new Error(message), { status });
const columnaOculta = nombre => COLUMNA_SECRETA.test(String(nombre).trim());

// ---------- catálogo ----------
/** Tablas de dbo con su conteo según las estadísticas de Azure (no recorre las tablas). */
async function leerCatalogo(pool) {
    const r = await pool.request().query(`
        SELECT t.object_id AS id, t.name AS tabla, ISNULL(s.filas, 0) AS filas, ISNULL(s.kb, 0) AS kb
        FROM sys.tables t
        LEFT JOIN (SELECT object_id, SUM(row_count) AS filas, SUM(used_page_count) * 8 AS kb
                   FROM sys.dm_db_partition_stats WHERE index_id IN (0, 1) GROUP BY object_id) s ON s.object_id = t.object_id
        WHERE t.schema_id = SCHEMA_ID('dbo') ORDER BY t.name;
        SELECT c.object_id AS id, c.name AS nombre, TYPE_NAME(c.system_type_id) AS tipo, c.max_length AS largo
        FROM sys.columns c JOIN sys.tables t ON t.object_id = c.object_id
        WHERE t.schema_id = SCHEMA_ID('dbo') ORDER BY c.object_id, c.column_id;`);
    return armarCatalogo(r.recordsets[0], r.recordsets[1]);
}

function armarCatalogo(tablas, columnas) {
    const porId = new Map();
    for (const t of tablas) {
        if (TABLAS_BLOQUEADAS.has(clave(t.tabla))) continue;
        porId.set(t.id, { nombre: t.tabla, filas: Number(t.filas), kb: Number(t.kb), columnas: [], ocultas: 0 });
    }
    for (const c of columnas) {
        const t = porId.get(c.id);
        if (!t) continue;
        if (columnaOculta(c.nombre)) t.ocultas++;
        else t.columnas.push({ nombre: c.nombre, tipo: c.tipo, largo: c.largo });
    }
    return new Map([...porId.values()].filter(t => t.columnas.length).map(t => [clave(t.nombre), t]));
}

function buscarTabla(catalogo, nombre) {
    const t = catalogo.get(clave(nombre));
    if (!t) throw errorDescarga(404, 'La tabla no existe o no está permitida.');
    return t;
}

function avisosDe(tabla) {
    const a = [];
    if (tabla.ocultas) a.push('No se incluyen las columnas de contraseña.');
    const f = FILAS_OCULTAS[clave(tabla.nombre)];
    if (f) a.push(f.aviso);
    return a;
}

const etiquetaTipo = c => (TEXTO.has(c.tipo) ? 'texto' : FECHAS.has(c.tipo) ? 'fecha' : c.tipo === 'time' ? 'hora'
    : c.tipo === 'bit' ? 'sí/no' : ENTEROS.has(c.tipo) ? 'entero' : /binary|image|timestamp/.test(c.tipo) ? 'binario' : 'número');

// ---------- petición ----------
function fechaValida(v) {
    if (v === undefined || v === null || v === '') return null;
    const d = /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T00:00:00Z`) : null;
    if (!d || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v || v < '1753-01-01') throw errorDescarga(400, 'La fecha no es válida.');
    return v;
}

/** Valida lo que pide la pantalla contra el catálogo. */
function validarPedido(body, catalogo) {
    const tabla = buscarTabla(catalogo, body?.tabla);
    if (!['xlsx', 'csv'].includes(body.formato)) throw errorDescarga(400, 'Elige Excel o CSV.');
    const separador = body.separador || 'coma';
    if (!Object.hasOwn(SEPARADORES, separador)) throw errorDescarga(400, 'El separador no es válido.');
    if (!Array.isArray(body.columnas) || !body.columnas.length) throw errorDescarga(400, 'Marca al menos una columna.');
    const pedidas = new Set(body.columnas.map(clave));
    const columnas = tabla.columnas.filter(c => pedidas.has(clave(c.nombre)));
    if (columnas.length !== pedidas.size) throw errorDescarga(400, 'Una de las columnas no existe o no está permitida.');
    const desde = fechaValida(body.desde), hasta = fechaValida(body.hasta);
    let fecha = null;
    if (desde || hasta) {
        const c = tabla.columnas.find(x => clave(x.nombre) === clave(body.fecha) && FECHAS.has(x.tipo));
        if (!c) throw errorDescarga(400, 'Elige la columna de fecha para filtrar.');
        if (desde && hasta && desde > hasta) throw errorDescarga(400, 'La fecha inicial es mayor que la final.');
        fecha = c.nombre;
    }
    return { tabla, formato: body.formato, separador, columnas, fecha, desde, hasta };
}

function condicion(p) {
    const w = [];
    const fijo = FILAS_OCULTAS[clave(p.tabla.nombre)];
    if (fijo) w.push(fijo.sql);
    if (p.desde) w.push(`${q(p.fecha)} >= @desde`);
    if (p.hasta) w.push(`${q(p.fecha)} < DATEADD(DAY, 1, CAST(@hasta AS datetime2))`);
    return w.length ? ` WHERE ${w.join(' AND ')}` : '';
}
const consulta = p => `SELECT ${p.columnas.map(c => q(c.nombre)).join(', ')} FROM dbo.${q(p.tabla.nombre)}${condicion(p)}`;
const consultaConteo = p => `SELECT COUNT_BIG(*) AS n FROM dbo.${q(p.tabla.nombre)}${condicion(p)}`;
function parametros(request, p, sql) {
    if (p.desde) request.input('desde', sql.VarChar(10), p.desde);
    if (p.hasta) request.input('hasta', sql.VarChar(10), p.hasta);
    return request;
}

/** Sin filtro basta la estadística; con filtro hay que contar. */
async function contarFilas(pool, sql, p) {
    if (!condicion(p)) return p.tabla.filas;
    return Number((await parametros(pool.request(), p, sql).query(consultaConteo(p))).recordset[0].n);
}

async function vistaPrevia(pool, tabla) {
    const p = { tabla, columnas: tabla.columnas };
    const r = await pool.request().query(consulta(p).replace('SELECT ', 'SELECT TOP (20) '));
    return r.recordset.map(f => tabla.columnas.map(c => {
        const t = textoPlano(f[c.nombre], c);
        return t.length > 120 ? `${t.slice(0, 120)}…` : t;
    }));
}

// ---------- valores ----------
const fechaTexto = (v, tipo) => {
    const iso = v.toISOString();
    if (tipo === 'date') return iso.slice(0, 10);
    if (tipo === 'time') return iso.slice(11, 19);
    return `${iso.slice(0, 10)} ${iso.slice(11, v.getUTCMilliseconds() ? 23 : 19)}`;
};

/** char/nchar vienen rellenos con espacios a la derecha: se quitan. Los ceros y espacios iniciales se respetan. */
function textoPlano(v, c) {
    if (v === null || v === undefined) return '';
    if (v instanceof Date) return fechaTexto(v, c.tipo);
    if (Buffer.isBuffer(v)) return `0x${v.toString('hex').toUpperCase()}`;
    if (typeof v === 'boolean') return v ? '1' : '0';
    return RELLENO.has(c.tipo) ? String(v).replace(/ +$/, '') : String(v);
}

/** NULL queda vacío y el texto vacío sale como "", para poder distinguirlos. */
function celdaCsv(v, c, sep) {
    if (v === null || v === undefined) return '';
    const t = textoPlano(v, c);
    return t === '' || t.includes(sep) || /["\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
}

// Caracteres que XML 1.0 no admite: Excel no abriría el archivo.
// eslint-disable-next-line no-control-regex
const NO_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
const xml = t => t.replace(NO_XML, '').replace(/_(?=x[0-9A-Fa-f]{4}_)/g, '_x005F_')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function letra(n) {
    let s = '';
    for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
    return s;
}

const celdaTexto = (ref, t, estilo = '') => `<c r="${ref}"${estilo} t="inlineStr"><is><t xml:space="preserve">${xml(t)}</t></is></c>`;
function celdaXlsx(v, c, ref) {
    if (v === null || v === undefined) return '';
    if (v instanceof Date) {
        if (c.tipo === 'time') return `<c r="${ref}" s="4"><v>${(v.getTime() % DIA) / DIA}</v></c>`;
        const serie = v.getTime() / DIA + 25569;
        // Antes del 01/03/1900 el calendario de Excel no coincide con el real: va como texto.
        if (serie < 61) return celdaTexto(ref, fechaTexto(v, c.tipo));
        return `<c r="${ref}" s="${c.tipo === 'date' ? 2 : 3}"><v>${serie}</v></c>`;
    }
    if (typeof v === 'boolean') return `<c r="${ref}"><v>${v ? 1 : 0}</v></c>`;
    if (typeof v === 'number') return Number.isFinite(v) ? `<c r="${ref}"><v>${v}</v></c>` : '';
    let t = textoPlano(v, c);
    if (t === '') return '';
    if (t.length > MAX_TEXTO_CELDA) t = t.slice(0, MAX_TEXTO_CELDA - AVISO_CORTE.length) + AVISO_CORTE;
    return celdaTexto(ref, t);
}

// ---------- archivos ----------
async function* partes(filas, aTexto, alAvanzar, inicio, fin = '') {
    let trozo = inicio, n = 0;
    for await (const fila of filas) {
        trozo += aTexto(fila, ++n);
        if (n % FILAS_POR_PARTE === 0) {
            alAvanzar?.(n);
            yield Buffer.from(trozo); // bytes, no texto: el .xlsx registra tamaños y las tildes ocupan dos
            trozo = '';
            await respirar(); // deja atender las demás peticiones de la app
        }
    }
    alAvanzar?.(n);
    if (trozo + fin) yield Buffer.from(trozo + fin);
}

function partesCsv(filas, columnas, sep, alAvanzar) {
    const cab = columnas.map(c => celdaCsv(c.nombre, { tipo: 'varchar' }, sep)).join(sep);
    return partes(filas, f => `${columnas.map((c, i) => celdaCsv(f[i], c, sep)).join(sep)}\r\n`, alAvanzar, `\uFEFF${cab}\r\n`);
}

const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const CAB_XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const anchoDe = c => Math.min(40, Math.max(c.nombre.length + 3, FECHAS.has(c.tipo) ? 18 : TEXTO.has(c.tipo) && c.largo > 0 ? Math.min(c.largo + 2, 40) : 12));

function partesHoja(filas, columnas, alAvanzar) {
    const letras = columnas.map((_, i) => letra(i + 1));
    const inicio = `${CAB_XML}<worksheet xmlns="${NS}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${
        columnas.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${anchoDe(c)}" customWidth="1"/>`).join('')}</cols><sheetData><row r="1">${
        columnas.map((c, i) => celdaTexto(`${letras[i]}1`, c.nombre, ' s="1"')).join('')}</row>`;
    return partes(filas, (f, n) => `<row r="${n + 1}">${columnas.map((c, i) => celdaXlsx(f[i], c, letras[i] + (n + 1))).join('')}</row>`,
        alAvanzar, inicio, '</sheetData></worksheet>');
}

const nombreHoja = t => t.replace(/[\\/*?:[\]]/g, '_').replace(/^'|'$/g, '_').slice(0, 31);

async function escribirXlsx(filas, p, destino, alAvanzar) {
    const zip = archiver('zip', { highWaterMark: 65536, zlib: { level: 1 } });
    const hoja = Readable.from(partesHoja(filas, p.columnas, alAvanzar), { objectMode: true, highWaterMark: 1 });
    // archiver no reenvía de forma fiable los errores de sus fuentes.
    hoja.on('error', e => zip.destroy(e));
    // Siempre como flujo: con textos o buffers, archiver 4 guarda un CRC en cero y el archivo sale dañado.
    const parte = (texto, name) => zip.append(Readable.from([Buffer.from(texto)], { objectMode: false }), { name });
    parte(`${CAB_XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`, '[Content_Types].xml');
    parte(`${CAB_XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`, '_rels/.rels');
    parte(`${CAB_XML}<workbook xmlns="${NS}" xmlns:r="${REL}"><sheets><sheet name="${xml(nombreHoja(p.tabla.nombre))}" sheetId="1" r:id="rId1"/></sheets></workbook>`, 'xl/workbook.xml');
    parte(`${CAB_XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${REL}/styles" Target="styles.xml"/></Relationships>`, 'xl/_rels/workbook.xml.rels');
    parte(`${CAB_XML}<styleSheet xmlns="${NS}"><numFmts count="3"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/><numFmt numFmtId="165" formatCode="dd/mm/yyyy\\ hh:mm:ss"/><numFmt numFmtId="166" formatCode="hh:mm:ss"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1F2D4F"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="5"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`, 'xl/styles.xml');
    zip.append(hoja, { name: 'xl/worksheets/sheet1.xml' });
    const fin = pipeline(zip, destino);
    zip.finalize().catch(() => {}); // el error llega por el pipeline
    try { await fin; } finally { hoja.destroy(); }
}

async function escribirCsv(filas, p, destino, alAvanzar, gzip = false) {
    const origen = Readable.from(partesCsv(filas, p.columnas, SEPARADORES[p.separador], alAvanzar), { objectMode: true, highWaterMark: 1 });
    await (gzip ? pipeline(origen, zlib.createGzip({ level: 1 }), destino) : pipeline(origen, destino));
}

const nombreArchivo = (p, ahora = new Date()) => {
    const lima = new Date(ahora.getTime() - 5 * 3600000).toISOString();
    return `${p.tabla.nombre.replace(/[^\w.-]+/g, '_')}_${lima.slice(0, 10)}_${lima.slice(11, 16).replace(':', '')}.${p.formato}`;
};

module.exports = {
    MAX_EXCEL, clave, errorDescarga, leerCatalogo, armarCatalogo, buscarTabla, avisosDe, etiquetaTipo, esFecha: c => FECHAS.has(c.tipo),
    validarPedido, consulta, consultaConteo, parametros, contarFilas, vistaPrevia, textoPlano, celdaCsv, celdaXlsx, letra,
    escribirXlsx, escribirCsv, nombreArchivo
};
