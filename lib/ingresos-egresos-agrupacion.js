// Ingresos VS Egresos — lógica de agrupación (pura e isomórfica).
// Se usa en Node (reporte, exportaciones y pruebas) y en el navegador (vista previa
// instantánea), servida como /js/ive-agrupacion.js. Así la pantalla y los archivos
// exportados agrupan exactamente igual.
//
// Fuente: filas de t_balance (sp_Balance_Calculo_anterior): Estado, Categoria, Razon, Monto.
//   1.Ingresos Caja / 2.Ingresos Banco  → monto positivo
//   3.Egreso Caja   / 4.Egreso Banco    → monto negativo
//
// Modos:
//   original   → como el ERP: cada categoría por separado en Caja y en Banco.
//   automatica → une Caja y Banco por categoría y razón (sin importar mayúsculas/tildes).
//   esquema    → automática + reglas del usuario (reasignar razones o categorías a otro grupo).
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory();
    else root.IveAgrupacion = factory();
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    const MAX_REGLAS = 500;
    const MAX_IGNORADAS = 500; // con 500 reglas, el cuerpo JSON queda bajo el límite de 100 kb de express.json()
    const MAX_TEXTO = 60;
    const ORIGENES = ['CAJA', 'BANCO'];
    const CATEGORIA_BANCARIA = 'ctabancos';

    function round2(value) {
        return Math.round((Number(value) || 0) * 100) / 100;
    }

    function limpiar(value) {
        return String(value == null ? '' : value).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
    }

    function normalizar(value) {
        return limpiar(value).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    }

    // Prefiere la etiqueta "mejor escrita": la que empieza con mayúscula.
    function mejorEtiqueta(actual, candidata) {
        if (!actual) return candidata;
        if (!candidata) return actual;
        const mayus = s => s.charAt(0) !== s.charAt(0).toLowerCase();
        if (!mayus(actual) && mayus(candidata)) return candidata;
        return actual;
    }

    function errorValidacion(message) {
        const error = new Error(message);
        error.status = 400;
        return error;
    }

    // ---------- Base ----------
    function clasificarEstado(estado) {
        const texto = normalizar(estado);
        const digito = texto.charAt(0);
        if (digito === '1') return { seccion: 'INGRESO', origen: 'CAJA' };
        if (digito === '2') return { seccion: 'INGRESO', origen: 'BANCO' };
        if (digito === '3') return { seccion: 'EGRESO', origen: 'CAJA' };
        if (digito === '4') return { seccion: 'EGRESO', origen: 'BANCO' };
        const seccion = texto.includes('ingreso') ? 'INGRESO' : texto.includes('egreso') ? 'EGRESO' : null;
        const origen = texto.includes('caja') ? 'CAJA' : texto.includes('banco') ? 'BANCO' : null;
        return seccion && origen ? { seccion, origen } : null;
    }

    function claveLinea(origen, categoria, razon) {
        return `${origen}|${normalizar(categoria)}|${normalizar(razon)}`;
    }

    /**
     * Convierte las filas del SP en líneas. Une duplicados (misma sección, origen,
     * categoría y razón normalizadas) y descarta montos nulos o en cero.
     * `importe` es el valor a mostrar: positivo en ingresos y en egresos.
     */
    function construirBase(rows) {
        const lineas = new Map();
        let descartadas = 0;
        (rows || []).forEach(row => {
            const tipo = clasificarEstado(row.Estado ?? row.estado);
            if (!tipo) { descartadas++; return; }
            const categoria = limpiar(row.Categoria ?? row.categoria) || 'Sin categoría';
            const razon = limpiar(row.Razon ?? row.razon) || 'Sin razón';
            const monto = round2(row.Monto ?? row.monto);
            const id = `${tipo.seccion}|${claveLinea(tipo.origen, categoria, razon)}`;
            const previa = lineas.get(id);
            if (previa) {
                previa.monto = round2(previa.monto + monto);
                previa.categoria = mejorEtiqueta(previa.categoria, categoria);
                previa.razon = mejorEtiqueta(previa.razon, razon);
            } else {
                lineas.set(id, {
                    id, seccion: tipo.seccion, origen: tipo.origen, categoria, razon,
                    catKey: normalizar(categoria), razKey: normalizar(razon), monto
                });
            }
        });
        const resultado = [];
        lineas.forEach(linea => {
            if (linea.monto === 0) return;
            linea.importe = linea.seccion === 'EGRESO' ? round2(-linea.monto) : linea.monto;
            resultado.push(linea);
        });
        resultado.descartadas = descartadas;
        return resultado;
    }

    // ---------- Reglas ----------
    function textoOpcional(value, campo) {
        if (value == null || value === '') return null;
        if (typeof value !== 'string') throw errorValidacion(`El campo ${campo} de una regla no es válido`);
        const limpio = limpiar(value);
        if (!limpio) return null;
        if (limpio.length > MAX_TEXTO) throw errorValidacion(`El campo ${campo} supera los ${MAX_TEXTO} caracteres`);
        return limpio;
    }

    function textoRequerido(value, campo) {
        const limpio = textoOpcional(value, campo);
        if (!limpio) throw errorValidacion(`Falta el campo ${campo} en una regla`);
        return limpio;
    }

    function identidadRegla(regla) {
        return `${regla.origen || '*'}|${normalizar(regla.categoria)}|${regla.razon ? normalizar(regla.razon) : '*'}`;
    }

    /**
     * Valida y limpia la configuración de un esquema: { reglas: [...], ignoradas: [...] }.
     * Si dos reglas tienen la misma identidad (origen + categoría + razón), gana la última.
     */
    function validarConfiguracion(input) {
        const cfg = Array.isArray(input) ? { reglas: input } : (input || {});
        if (cfg.reglas != null && !Array.isArray(cfg.reglas)) throw errorValidacion('Las reglas deben ser una lista');
        if (cfg.ignoradas != null && !Array.isArray(cfg.ignoradas)) throw errorValidacion('Las sugerencias ignoradas deben ser una lista');
        const entrada = cfg.reglas || [];
        if (entrada.length > MAX_REGLAS) throw errorValidacion(`Un esquema admite como máximo ${MAX_REGLAS} reglas`);
        const porIdentidad = new Map();
        entrada.forEach(r => {
            if (!r || typeof r !== 'object' || Array.isArray(r)) throw errorValidacion('Una regla no es válida');
            const origen = r.origen == null || r.origen === '' ? null : String(r.origen).toUpperCase();
            if (origen !== null && !ORIGENES.includes(origen)) throw errorValidacion('El origen de una regla debe ser CAJA, BANCO o vacío');
            const regla = {
                origen,
                categoria: textoRequerido(r.categoria, 'categoría'),
                razon: textoOpcional(r.razon, 'razón'),
                grupo: textoRequerido(r.grupo, 'grupo'),
                concepto: textoOpcional(r.concepto, 'concepto')
            };
            const id = identidadRegla(regla);
            porIdentidad.delete(id);
            porIdentidad.set(id, regla);
        });
        const ignoradasEntrada = cfg.ignoradas || [];
        if (ignoradasEntrada.length > MAX_IGNORADAS) throw errorValidacion('Demasiadas sugerencias ignoradas');
        const ignoradas = [...new Set(ignoradasEntrada.map(v => {
            if (typeof v !== 'string' || v.length > 200) throw errorValidacion('Una sugerencia ignorada no es válida');
            return v;
        }))];
        return { reglas: [...porIdentidad.values()], ignoradas };
    }

    function prepararReglas(reglas) {
        return (reglas || []).map((r, orden) => ({
            ...r, orden, catKey: normalizar(r.categoria), razKey: r.razon ? normalizar(r.razon) : null,
            especificidad: (r.razon ? 2 : 0) + (r.origen ? 1 : 0)
        }));
    }

    // La regla más específica gana (razón > categoría, origen concreto > ambos); en empate, la última.
    function reglaParaLinea(linea, reglasPreparadas) {
        let elegida = null;
        reglasPreparadas.forEach(r => {
            if (r.catKey !== linea.catKey) return;
            if (r.origen && r.origen !== linea.origen) return;
            if (r.razKey && r.razKey !== linea.razKey) return;
            if (!elegida || r.especificidad > elegida.especificidad
                || (r.especificidad === elegida.especificidad && r.orden > elegida.orden)) elegida = r;
        });
        return elegida;
    }

    function reglaAplicaA(regla, lineas) {
        const r = prepararReglas([regla])[0];
        return lineas.some(l => l.seccion === 'EGRESO' && l.catKey === r.catKey
            && (!r.origen || r.origen === l.origen) && (!r.razKey || r.razKey === l.razKey));
    }

    // ---------- Agrupación ----------
    function destinoLinea(linea, modo, reglasPreparadas) {
        if (linea.seccion === 'INGRESO') {
            // La categoría de ingresos es el propio origen (Caja/Banco): se agrupa por razón (Venta).
            const esOrigen = linea.catKey === 'caja' || linea.catKey === 'banco';
            if (modo === 'original') {
                return { grupoKey: `${linea.origen}|${linea.catKey}`, grupo: linea.categoria, conceptoKey: linea.razKey, concepto: linea.razon, origenGrupo: linea.origen };
            }
            const grupo = esOrigen ? linea.razon : linea.categoria;
            return { grupoKey: normalizar(grupo), grupo, conceptoKey: linea.razKey, concepto: linea.razon };
        }
        if (modo === 'original') {
            return { grupoKey: `${linea.origen}|${linea.catKey}`, grupo: linea.categoria, conceptoKey: linea.razKey, concepto: linea.razon, origenGrupo: linea.origen };
        }
        const regla = modo === 'esquema' ? reglaParaLinea(linea, reglasPreparadas) : null;
        if (!regla) return { grupoKey: linea.catKey, grupo: linea.categoria, conceptoKey: linea.razKey, concepto: linea.razon };
        const concepto = regla.concepto || linea.razon;
        return {
            grupoKey: normalizar(regla.grupo), grupo: regla.grupo, grupoDeRegla: true,
            conceptoKey: normalizar(concepto), concepto, conceptoDeRegla: Boolean(regla.concepto),
            regla: identidadRegla(regla)
        };
    }

    function agruparSeccion(lineas, modo, reglasPreparadas) {
        const grupos = new Map();
        let caja = 0, banco = 0;
        lineas.forEach(linea => {
            const d = destinoLinea(linea, modo, reglasPreparadas);
            if (!grupos.has(d.grupoKey)) {
                grupos.set(d.grupoKey, { clave: d.grupoKey, grupo: d.grupo, origen: d.origenGrupo || null, caja: 0, banco: 0, total: 0, conceptos: new Map(), categorias: new Set(), deRegla: false });
            }
            const g = grupos.get(d.grupoKey);
            // La etiqueta escrita por el usuario en una regla manda sobre la del ERP.
            if (d.grupoDeRegla) { if (!g.deRegla) g.grupo = d.grupo; g.deRegla = true; }
            else if (!g.deRegla) g.grupo = mejorEtiqueta(g.grupo, d.grupo);
            g.categorias.add(linea.categoria);
            if (!g.conceptos.has(d.conceptoKey)) {
                g.conceptos.set(d.conceptoKey, { clave: d.conceptoKey, concepto: d.concepto, caja: 0, banco: 0, total: 0, origenes: [], procedencias: [], deRegla: false });
            }
            const c = g.conceptos.get(d.conceptoKey);
            if (d.conceptoDeRegla) { if (!c.deRegla) c.concepto = d.concepto; c.deRegla = true; }
            else if (!c.deRegla) c.concepto = mejorEtiqueta(c.concepto, d.concepto);
            const campo = linea.origen === 'CAJA' ? 'caja' : 'banco';
            c[campo] = round2(c[campo] + linea.importe);
            g[campo] = round2(g[campo] + linea.importe);
            if (campo === 'caja') caja = round2(caja + linea.importe); else banco = round2(banco + linea.importe);
            if (!c.origenes.includes(linea.origen)) c.origenes.push(linea.origen);
            const reasignado = d.grupoKey !== linea.catKey || d.conceptoKey !== linea.razKey;
            c.procedencias.push({
                lineaId: linea.id, origen: linea.origen, categoria: linea.categoria, razon: linea.razon,
                importe: linea.importe, reasignado: modo === 'esquema' && Boolean(d.regla) && reasignado, regla: d.regla || null
            });
        });
        const total = round2(caja + banco);
        const porTotal = (a, b) => b.total - a.total || String(a.grupo || a.concepto).localeCompare(String(b.grupo || b.concepto), 'es');
        const lista = [...grupos.values()].map(g => {
            g.total = round2(g.caja + g.banco);
            const conceptos = [...g.conceptos.values()].map(c => {
                c.total = round2(c.caja + c.banco);
                c.origenes.sort();
                c.reasignado = c.procedencias.some(p => p.reasignado);
                c.pct = total ? round2(c.total / total * 100) : 0;
                c.pctGrupo = g.total ? round2(c.total / g.total * 100) : 0;
                delete c.deRegla;
                return c;
            }).sort(porTotal);
            return {
                clave: g.clave, grupo: g.grupo, origen: g.origen, caja: g.caja, banco: g.banco, total: g.total,
                pct: total ? round2(g.total / total * 100) : 0,
                categorias: [...g.categorias].sort((a, b) => a.localeCompare(b, 'es')),
                reasignado: conceptos.some(c => c.reasignado), conceptos
            };
        });
        if (modo === 'original') lista.sort((a, b) => (a.origen === b.origen ? 0 : a.origen === 'CAJA' ? -1 : 1) || porTotal(a, b));
        else lista.sort(porTotal);
        return { caja, banco, total, grupos: lista };
    }

    /**
     * Agrupa las líneas según el modo. Los totales de cada sección salen de las mismas
     * líneas que forman los grupos: agrupar nunca altera los montos.
     */
    function aplicarAgrupacion(lineas, opciones) {
        const opts = opciones || {};
        const modo = ['original', 'automatica', 'esquema'].includes(opts.modo) ? opts.modo : 'automatica';
        const reglasPreparadas = modo === 'esquema' ? prepararReglas(opts.reglas) : [];
        const ingresos = agruparSeccion((lineas || []).filter(l => l.seccion === 'INGRESO'), modo, reglasPreparadas);
        const egresos = agruparSeccion((lineas || []).filter(l => l.seccion === 'EGRESO'), modo, reglasPreparadas);
        const resultado = round2(ingresos.total - egresos.total);
        const sinGrupo = egresos.grupos.filter(g => g.clave === CATEGORIA_BANCARIA)
            .reduce((n, g) => n + g.conceptos.reduce((m, c) => m + c.procedencias.length, 0), 0);
        return {
            modo, ingresos, egresos,
            kpis: {
                ingresos: { caja: ingresos.caja, banco: ingresos.banco, total: ingresos.total },
                egresos: { caja: egresos.caja, banco: egresos.banco, total: egresos.total },
                resultado,
                // Neto por origen (como el "Total general" de la tabla dinámica por Estado).
                netoCaja: round2(ingresos.caja - egresos.caja),
                netoBanco: round2(ingresos.banco - egresos.banco),
                cobertura: egresos.total ? round2(ingresos.total / egresos.total * 100) : null,
                superavit: resultado >= 0
            },
            pendientesBancarios: sinGrupo
        };
    }

    // ---------- Sugerencias ----------
    function singular(palabra) {
        return palabra.length > 3 && palabra.endsWith('s') ? palabra.slice(0, -1) : palabra;
    }

    function palabras(clave) {
        return clave.split(' ').filter(Boolean).map(singular);
    }

    // ¿El nombre del grupo coincide con el inicio de la razón? (sin plurales ni tildes)
    function coincidePrefijo(razKey, grupoKey) {
        const r = palabras(razKey), g = palabras(grupoKey);
        if (!g.length || g.length > r.length) return false;
        return g.every((p, i) => p === r[i]);
    }

    function idSugerencia(linea) {
        return `${linea.catKey}|${linea.razKey}`;
    }

    // Conocimiento del negocio (Perú): conceptos que suelen pertenecer a un grupo aunque su
    // nombre no lo diga. Solo se sugieren si ese grupo existe en el mes o en el catálogo del ERP.
    const DICCIONARIO = [
        { grupo: 'sueldos', motivo: 'Es un concepto de planilla',
          exactas: ['afp', 'cts', 'liquidacion', 'adelantos', 'adelanto', 'vacaciones', 'gratificaciones', 'gratificacion', 'utilidades', 'horas extras'],
          prefijos: ['essalud', 'planilla'] },
        { grupo: 'gastos financieros', motivo: 'Es un gasto financiero (préstamo o cuota)',
          exactas: [], prefijos: ['gas finan', 'prestamo', 'interes', 'reactiva'] },
        { grupo: 'comision tarjetas', motivo: 'Es una comisión por cobros con tarjeta',
          exactas: [], prefijos: ['comision tarjeta', 'mantenimiento tarjeta'] }
    ];

    function coincideDiccionario(razKey, entrada) {
        return entrada.exactas.includes(razKey) || entrada.prefijos.some(p => razKey === p || razKey.startsWith(p + ' '));
    }

    /**
     * Propone equivalencias para las razones de egreso que aún están en su categoría original
     * (prioriza las bancarias de CtaBancos):
     *  - la razón se llama igual que otro grupo (Gerardo › Sueldos → Sueldos);
     *  - la razón empieza con el nombre de otro grupo (Sueldos ESSALUD → Sueldos, Sunat Igv → Sunat);
     *  - la razón es un concepto conocido de ese grupo (AFP, CTS → Sueldos; Gas Finan → Gastos Financieros).
     * Los destinos son los grupos del mes más las categorías del catálogo del ERP (Tablas 49).
     * Si el grupo destino ya tiene un concepto con el mismo nombre, se propone unirlos.
     */
    function sugerir(lineas, configuracion, catalogo) {
        const cfg = configuracion || {};
        const reglas = cfg.reglas || [];
        const ignoradas = new Set(cfg.ignoradas || []);
        const reglasPreparadas = prepararReglas(reglas);
        const actual = aplicarAgrupacion(lineas, { modo: 'esquema', reglas });
        const destinos = new Map();
        actual.egresos.grupos.forEach(g => destinos.set(g.clave, { clave: g.clave, grupo: g.grupo, conceptos: new Map(g.conceptos.map(c => [c.clave, c.concepto])) }));
        (catalogo || []).forEach(nombre => {
            const etiqueta = limpiar(nombre);
            const clave = normalizar(etiqueta);
            if (clave && !destinos.has(clave)) destinos.set(clave, { clave, grupo: etiqueta, conceptos: new Map() });
        });
        destinos.delete(CATEGORIA_BANCARIA);
        const vistas = new Set();
        const sugerencias = [];
        (lineas || []).filter(l => l.seccion === 'EGRESO').forEach(linea => {
            const id = idSugerencia(linea);
            if (vistas.has(id) || ignoradas.has(id)) return;
            vistas.add(id);
            const regla = reglaParaLinea(linea, reglasPreparadas);
            if (regla && regla.razKey) return; // ya tiene una decisión explícita
            const grupoActual = regla ? normalizar(regla.grupo) : linea.catKey;
            let mejor = null;
            destinos.forEach(g => {
                if (g.clave === grupoActual) return;
                let puntaje = 0, motivo = '';
                if (linea.razKey === g.clave || singular(linea.razKey) === singular(g.clave)) {
                    puntaje = 3000; motivo = `Se llama igual que el grupo «${g.grupo}»`;
                } else if (coincidePrefijo(linea.razKey, g.clave)) {
                    puntaje = 2000; motivo = `El nombre empieza con «${g.grupo}»`;
                } else {
                    const entrada = DICCIONARIO.find(d => d.grupo === g.clave && coincideDiccionario(linea.razKey, d));
                    if (entrada) { puntaje = 1000; motivo = entrada.motivo; }
                }
                if (!puntaje) return;
                puntaje += g.clave.length;
                if (!mejor || puntaje > mejor.puntaje) mejor = { g, puntaje, motivo };
            });
            if (!mejor) return;
            const conceptoExistente = mejor.g.conceptos.get(linea.razKey) || null;
            const lineasIguales = lineas.filter(l => l.seccion === 'EGRESO' && idSugerencia(l) === id);
            sugerencias.push({
                id, categoria: linea.categoria, razon: linea.razon,
                origenes: [...new Set(lineasIguales.map(l => l.origen))].sort(),
                importe: round2(lineasIguales.reduce((s, l) => s + l.importe, 0)),
                grupo: mejor.g.grupo, grupoClave: mejor.g.clave,
                concepto: conceptoExistente, fusion: Boolean(conceptoExistente),
                motivo: mejor.motivo,
                bancaria: linea.catKey === CATEGORIA_BANCARIA,
                regla: { origen: null, categoria: linea.categoria, razon: linea.razon, grupo: mejor.g.grupo, concepto: conceptoExistente }
            });
        });
        return sugerencias.sort((a, b) => (b.bancaria - a.bancaria) || (b.importe - a.importe));
    }

    // ---------- Operaciones sobre reglas (usadas por el panel de personalización) ----------
    function quitarIdentidad(reglas, identidad) {
        return reglas.filter(r => identidadRegla(r) !== identidad);
    }

    function upsert(reglas, regla) {
        const identidad = identidadRegla(regla);
        return [...quitarIdentidad(reglas, identidad), regla];
    }

    /**
     * Mueve las procedencias de un concepto a `grupo` (y opcionalmente a `concepto`).
     * Si el destino es su ubicación original, la regla se elimina en lugar de crearse.
     */
    function moverProcedencias(reglas, procedencias, grupo, concepto) {
        let resultado = [...(reglas || [])];
        const vistas = new Set();
        (procedencias || []).forEach(p => {
            const clave = `${normalizar(p.categoria)}|${normalizar(p.razon)}`;
            if (vistas.has(clave)) return;
            vistas.add(clave);
            // Las reglas de origen concreto para esta razón quedan reemplazadas por la nueva decisión.
            resultado = resultado.filter(r => !(r.razon && normalizar(r.categoria) === normalizar(p.categoria) && normalizar(r.razon) === normalizar(p.razon)));
            const vuelveAlOrigen = normalizar(grupo) === normalizar(p.categoria) && (!concepto || normalizar(concepto) === normalizar(p.razon));
            const reglaCategoria = resultado.find(r => !r.razon && !r.origen && normalizar(r.categoria) === normalizar(p.categoria));
            if (vuelveAlOrigen && !reglaCategoria) return;
            const conceptoFinal = concepto && normalizar(concepto) !== normalizar(p.razon) ? concepto : null;
            resultado = upsert(resultado, { origen: null, categoria: p.categoria, razon: p.razon, grupo, concepto: conceptoFinal });
        });
        return resultado;
    }

    // Mueve (o renombra) una categoría completa del ERP hacia `grupo`.
    function moverCategoria(reglas, categoria, grupo) {
        const base = quitarIdentidad(reglas || [], identidadRegla({ origen: null, categoria, razon: null }));
        if (normalizar(grupo) === normalizar(categoria)) return base;
        return [...base, { origen: null, categoria, razon: null, grupo, concepto: null }];
    }

    // Renombra un grupo: actualiza las reglas que apuntan a él y crea reglas de categoría para
    // las categorías que llegan a ese grupo sin regla.
    function renombrarGrupo(reglas, grupoResultado, nuevoNombre) {
        const anterior = grupoResultado.clave;
        let resultado = (reglas || []).map(r => normalizar(r.grupo) === anterior ? { ...r, grupo: nuevoNombre } : r);
        const categorias = new Set();
        grupoResultado.conceptos.forEach(c => c.procedencias.forEach(p => { if (!p.regla) categorias.add(p.categoria); }));
        categorias.forEach(categoria => { resultado = moverCategoria(resultado, categoria, nuevoNombre); });
        return resultado;
    }

    function restablecerProcedencias(reglas, procedencias) {
        const claves = new Set((procedencias || []).map(p => `${normalizar(p.categoria)}|${normalizar(p.razon)}`));
        return (reglas || []).filter(r => !(r.razon && claves.has(`${normalizar(r.categoria)}|${normalizar(r.razon)}`)));
    }

    function describirRegla(regla) {
        const origen = regla.origen === 'CAJA' ? 'Caja' : regla.origen === 'BANCO' ? 'Banco' : 'Caja y Banco';
        const desde = regla.razon ? `${regla.categoria} › ${regla.razon}` : `${regla.categoria} (categoría completa)`;
        const hacia = regla.concepto ? `${regla.grupo} › ${regla.concepto}` : regla.grupo;
        return { origen, desde, hacia, texto: `${origen} · ${desde} → ${hacia}` };
    }

    return {
        MAX_REGLAS, MAX_TEXTO, CATEGORIA_BANCARIA,
        round2, normalizar, limpiar, clasificarEstado, construirBase,
        validarConfiguracion, identidadRegla, reglaAplicaA,
        aplicarAgrupacion, sugerir, idSugerencia,
        moverProcedencias, moverCategoria, renombrarGrupo, restablecerProcedencias, describirRegla
    };
});
