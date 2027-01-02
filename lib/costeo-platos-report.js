// Costeo de Platos › Costo VS Venta.
// Estudio del costo de receta de cada plato (Productos tipo 3) frente a su precio de venta (PventaMa)
// y a lo vendido en el período (misma lógica que dbo.v_ventas100, usada en el Power BI "Ventas_top").
//
// Reglas acordadas con el cliente (ver updates/progress.md, 23/12/2026):
//  - Costo del insumo: 'promedio' = Productos.Costo (por defecto) | 'ultimo' = Productos.CosReal.
//  - Unidades: se convierten con Tablas n_codtabla 536 (columna conversion) dentro de una misma familia
//    (masa: gramos/kilos, volumen: mililitros/litros/onzas). La unidad 2 (sin fila en 536) se toma como Kilos
//    y la 0 como "igual a la receta"; ambas con aviso. Porciones ↔ Unidad es 1:1. Otras combinaciones: 1:1
//    con aviso de "unidad no convertible".
//  - Insumos tipo 2 (insumo producto) se expanden por su propia receta (hasta 3 niveles, con protección de
//    ciclos). Si no tienen receta se usa su costo.
//  - Productos.Costo del plato solo se muestra como "costo registrado en ERP"; el estudio usa
//    costo de receta + costos personalizados (dbo.CP_CostosExtra) + % indirecto (dbo.CP_Parametros).
//  - Precio de venta: solo PventaMa (sin IGV). Todas las métricas de margen se calculan sin IGV.
//  - IGV: la venta neta usa la tasa vigente en la fecha de la venta (TASAS_IGV_VENTA). El precio de carta
//    (PventaMa) es el actual y usa la tasa actual (Valores.Igvv). El descuento compara precios finales con IGV,
//    que no dependen de la tasa.
const ExcelJS = require('exceljs');
const PDFDocument = require('pdfkit');
const { sanitizeFilename, chartHelpers } = require('./ventas-estadistica-report');

const { money } = chartHelpers;

const MAX_NIVELES_SUBRECETA = 3;
const MAX_DIAS_RANGO = 366;
const FECHA_MINIMA = '2025-01-01'; // v_ventas100 solo considera ventas desde 2025
const DESCUENTO_ALERTA = 0.03;     // precio real promedio 3 % o más por debajo de PventaMa
const PARAMETROS_DEFECTO = Object.freeze({ foodCostObjetivo: 30, foodCostAlerta: 38, costoIndirectoPct: 0 });
const COSTO_BASES = ['promedio', 'ultimo'];
const UNIDAD_SIN_FILA_KILOS = 2;
// Tasa de IGV de las ventas por fecha, en orden ascendente. Si Valores.Igvv vuelve a cambiar, agregar aquí el
// nuevo tramo con su fecha de inicio. El primero no tiene inicio: cubre todo lo anterior.
const TASAS_IGV_VENTA = Object.freeze([
    Object.freeze({ desde: null, pct: 10 }),
    Object.freeze({ desde: '2026-02-16', pct: 10.5 }),
    Object.freeze({ desde: '2027-01-01', pct: 15 })
]);
const RATIO_COSTO_ATIPICO = 10;    // Costo promedio y último costo difieren más de 10 veces

const CUADRANTES = {
    estrella: { clave: 'estrella', etiqueta: 'Estrella', descripcion: 'Muy vendido y con buen margen: mantener y destacar.', icono: 'fa-star', color: '#F59E0B' },
    caballo: { clave: 'caballo', etiqueta: 'Caballo de batalla', descripcion: 'Muy vendido pero con poco margen: revisar receta o precio.', icono: 'fa-horse', color: '#2F5FC4' },
    rompecabezas: { clave: 'rompecabezas', etiqueta: 'Rompecabezas', descripcion: 'Buen margen pero poco vendido: promocionar o reubicar en la carta.', icono: 'fa-puzzle-piece', color: '#8B5CF6' },
    perro: { clave: 'perro', etiqueta: 'Perro', descripcion: 'Poco vendido y con poco margen: replantear o retirar.', icono: 'fa-dog', color: '#DC2626' }
};

const ESTADOS = {
    sin_costo: { clave: 'sin_costo', etiqueta: 'Sin costo', color: '#64748B' },
    sin_precio: { clave: 'sin_precio', etiqueta: 'Sin precio', color: '#64748B' },
    perdida: { clave: 'perdida', etiqueta: 'Pérdida', color: '#991B1B' },
    critico: { clave: 'critico', etiqueta: 'Crítico', color: '#DC2626' },
    atencion: { clave: 'atencion', etiqueta: 'Atención', color: '#D97706' },
    saludable: { clave: 'saludable', etiqueta: 'Saludable', color: '#15803D' }
};

const AVISOS = {
    sin_receta: { nivel: 'warning', texto: 'El plato no tiene receta registrada.' },
    insumo_inexistente: { nivel: 'warning', texto: 'Insumo de la receta que no existe en Productos.' },
    insumo_sin_costo: { nivel: 'warning', texto: 'Insumo sin costo registrado.' },
    insumo_eliminado: { nivel: 'info', texto: 'Insumo marcado como eliminado en Productos.' },
    sin_costo_ultimo: { nivel: 'info', texto: 'Sin último costo (CosReal): se usó el costo promedio.' },
    unidad_2_kilos: { nivel: 'info', texto: 'Unidad 2 sin descripción en Tablas 536: se tomó como Kilos.' },
    unidad_0: { nivel: 'info', texto: 'Unidad 0 (sin unidad): se tomó igual a la de la receta.' },
    unidad_no_convertible: { nivel: 'warning', texto: 'Unidades de distinta familia: se tomaron 1:1.' },
    contenido_por_envase: { nivel: 'info', texto: 'Se usó el contenido del envase según Tablas 536 (por ejemplo, onzas por botella o unidades por caja).' },
    contenido_por_nombre: { nivel: 'info', texto: 'El insumo está en Unidad: su contenido (ml, L, g o kg) se estimó por su nombre.' },
    subreceta_ciclo: { nivel: 'warning', texto: 'Subreceta circular: se usó el costo del insumo.' },
    subreceta_profundidad: { nivel: 'info', texto: 'Subreceta con más de 3 niveles: se usó el costo del insumo.' },
    cantidad_invalida: { nivel: 'warning', texto: 'Cantidad vacía o negativa en la receta.' },
    costo_atipico: { nivel: 'warning', texto: 'Insumo con costo promedio y último costo muy distintos (más de 10 veces): revisar su costo en Productos.' },
    precio_real_menor: { nivel: 'info', texto: 'El precio real promedio vendido es menor a PventaMa (descuentos o cortesías).' }
};

function errorValidacion(message, status = 400) {
    const error = new Error(message);
    error.status = status;
    return error;
}

function num(value) {
    const n = Number(value);
    return Number.isFinite(n) ? n : 0;
}

function round(value, decimales = 2) {
    const f = 10 ** decimales;
    return Math.round((num(value) + Number.EPSILON) * f) / f;
}

function trim(value) {
    return String(value ?? '').trim();
}

function normalizarTexto(value) {
    return trim(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
}

function hoyLima(now = new Date()) {
    return new Date(now.getTime() - 5 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function esFechaIso(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return false;
    const d = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

function diasEntre(a, b) {
    return Math.round((new Date(`${b}T00:00:00Z`) - new Date(`${a}T00:00:00Z`)) / 86400000);
}

function validarFiltros(body = {}, now = new Date()) {
    const empresa = Number(body.empresa);
    if (!Number.isInteger(empresa) || empresa <= 0) throw errorValidacion('Seleccione una empresa');
    const { fechaInicio, fechaFin } = body;
    if (!esFechaIso(fechaInicio) || !esFechaIso(fechaFin)) throw errorValidacion('Seleccione un rango de fechas válido');
    if (fechaInicio > fechaFin) throw errorValidacion('La fecha inicial no puede ser mayor que la final');
    if (fechaInicio < FECHA_MINIMA) throw errorValidacion('Las ventas están disponibles desde el 01/01/2025');
    if (fechaFin > hoyLima(now)) throw errorValidacion('La fecha final no puede ser futura');
    if (diasEntre(fechaInicio, fechaFin) > MAX_DIAS_RANGO) throw errorValidacion('El rango no puede superar un año');
    const costoBase = COSTO_BASES.includes(body.costoBase) ? body.costoBase : 'promedio';
    return { empresa, fechaInicio, fechaFin, costoBase };
}

function validarParametros(body = {}) {
    const fo = Number(body.foodCostObjetivo);
    const fa = Number(body.foodCostAlerta);
    const ci = Number(body.costoIndirectoPct ?? 0);
    if (!(fo > 0 && fo < 100)) throw errorValidacion('El food cost objetivo debe estar entre 0 y 100 %');
    if (!(fa >= fo && fa < 100)) throw errorValidacion('El food cost de alerta debe ser mayor o igual al objetivo y menor a 100 %');
    if (!(ci >= 0 && ci < 100)) throw errorValidacion('El costo indirecto debe estar entre 0 y 100 %');
    return { foodCostObjetivo: round(fo), foodCostAlerta: round(fa), costoIndirectoPct: round(ci) };
}

function validarExtra(body = {}) {
    const concepto = trim(body.concepto).replace(/\s+/g, ' ');
    if (!concepto) throw errorValidacion('Ingrese el concepto del costo');
    if (concepto.length > 80) throw errorValidacion('El concepto admite hasta 80 caracteres');
    const tipo = String(body.tipo || 'MONTO').toUpperCase();
    if (!['MONTO', 'PCT'].includes(tipo)) throw errorValidacion('Tipo de costo no válido');
    const valor = Number(body.valor);
    if (!Number.isFinite(valor) || valor < 0) throw errorValidacion('Ingrese un valor mayor o igual a 0');
    if (tipo === 'PCT' && valor >= 100) throw errorValidacion('El porcentaje debe ser menor a 100 %');
    if (tipo === 'MONTO' && valor > 99999) throw errorValidacion('Monto demasiado alto');
    const icono = /^fa-[a-z0-9-]{1,36}$/.test(String(body.icono || '')) ? body.icono : null;
    return { concepto, tipo, valor: round(valor, 4), icono };
}

// ---------- IGV de las ventas ----------
// Expresión SQL con la tasa según la columna de fecha (mismos tramos que usa el reporte).
function sqlTasaIgv(columnaFecha) {
    const [base, ...cambios] = TASAS_IGV_VENTA;
    const casos = [...cambios].reverse().map(t => `WHEN ${columnaFecha} >= '${t.desde.replace(/-/g, '')}' THEN ${t.pct}`);
    return `CASE ${casos.join(' ')} ELSE ${base.pct} END`;
}

// Tasas que intervienen en un período, con las fechas que cubre cada una.
function tasasIgvPeriodo(fechaInicio, fechaFin) {
    return TASAS_IGV_VENTA.map((t, i) => {
        const siguiente = TASAS_IGV_VENTA[i + 1]?.desde;
        const ultimoDia = siguiente ? new Date(Date.parse(`${siguiente}T00:00:00Z`) - 86400000).toISOString().slice(0, 10) : fechaFin;
        return {
            pct: t.pct,
            desde: t.desde && t.desde > fechaInicio ? t.desde : fechaInicio,
            hasta: ultimoDia < fechaFin ? ultimoDia : fechaFin
        };
    }).filter(t => t.desde <= t.hasta);
}

// Venta sin IGV de una fila de ventas agrupada por tasa (igvPct).
function ventaSinIgv(row) {
    const pct = Number(row.igvPct);
    if (!(pct > 0)) throw new Error('Fila de ventas sin tasa de IGV');
    return num(row.ventaTotal) / (1 + pct / 100);
}

// ---------- Unidades (Tablas 536) ----------
function familiaUnidad(descripcion) {
    const d = normalizarTexto(descripcion);
    if (d === 'GRAMOS' || d === 'KILOS' || d === 'KILO' || d === 'KILOGRAMOS') return 'masa';
    if (d === 'LITROS' || d === 'MILILITROS' || d === 'ONZAS') return 'volumen';
    if (d === 'UNIDAD' || d === 'PORCIONES' || d === 'PORCION') return 'pieza';
    return null;
}

// Contenido de un envase según Tablas 536, expresado en la unidad base de su familia
// (kilos, litros o unidades). Ej.: "Botella 750 Ml" (conversion 24 = onzas) → 24 / 33 litros.
function contenidoEnvase(nombre, conversion, onzasPorLitro) {
    const d = normalizarTexto(nombre);
    const c = num(conversion);
    if (!(c > 0)) return null;
    if (/^BOTELLA/.test(d)) {
        if (c >= 10) return { familia: 'volumen', cantidad: c / onzasPorLitro };   // conversion en onzas
        if (/\d/.test(d)) return { familia: 'volumen', cantidad: c };            // "Botella 0.5 Litro", "BOTELLA 5L"
        return null;
    }
    if (/^SACO \d+(\.\d+)? ?K\b/.test(d)) return { familia: 'masa', cantidad: c };
    if (/KILO|\bKG\b|\dK\b|LTS?\b|\bML\b|LITRO/.test(d)) return null;
    if (c > 1 && /^(CAJA|MEDIA CAJA|PAQUETE|PACK|SIX PACK|BANDEJA)/.test(d)) return { familia: 'pieza', cantidad: c };
    return null;
}

// Contenido declarado en el nombre del insumo: "GIN 750ML", "ACEITE 1LT", "ARROZ 5KG", "QUESO 500 GR".
function contenidoPorNombre(nombre) {
    const d = normalizarTexto(nombre).replace(',', '.');
    const m = d.match(/(\d+(?:\.\d+)?)\s*(ML|LTS?|LITROS?|L|KGS?|KILOS?|K|GRS?|GRAMOS|G)\b/);
    if (!m) return null;
    const v = Number(m[1]);
    if (!(v > 0)) return null;
    const u = m[2];
    if (u === 'ML') return { familia: 'volumen', cantidad: v / 1000 };
    if (/^L/.test(u)) return { familia: 'volumen', cantidad: v };
    if (/^K/.test(u)) return { familia: 'masa', cantidad: v };
    return { familia: 'masa', cantidad: v / 1000 };
}

function crearConversor(unidadesRows = []) {
    const unidades = new Map();
    unidadesRows.forEach(u => {
        const id = Number(u.n_numero);
        unidades.set(id, { id, nombre: trim(u.c_describe), conversion: num(u.conversion) || 1, familia: familiaUnidad(u.c_describe) });
    });
    const buscar = nombre => [...unidades.values()].find(u => normalizarTexto(u.nombre) === nombre);
    const kilos = buscar('KILOS');
    const onzas = buscar('ONZAS');
    const onzasPorLitro = onzas ? onzas.conversion : 33;
    const unidadKilos = { id: UNIDAD_SIN_FILA_KILOS, nombre: 'Kilos', conversion: kilos ? kilos.conversion : 1, familia: 'masa' };
    unidades.forEach(u => { if (!u.familia) u.envase = contenidoEnvase(u.nombre, u.conversion, onzasPorLitro); });

    function info(id) {
        const n = Number(id);
        if (unidades.has(n)) return unidades.get(n);
        if (n === UNIDAD_SIN_FILA_KILOS) return unidadKilos;
        return null;
    }

    function nombre(id) {
        const u = info(id);
        if (u) return u.nombre;
        return Number(id) ? `Unidad ${id}` : 'Sin unidad';
    }

    // Unidades de receta por unidad base de su familia (gramos: 1000 por kilo; onzas: 33 por litro; pieza: 1).
    const porBase = u => (u.familia === 'pieza' ? 1 : u.conversion);

    // Factor para pasar el costo del insumo (por su unidad) a la unidad de la receta:
    // costo por unidad de receta = costo insumo × factor.
    function convertir(unidadReceta, unidadInsumo, nombreInsumo = '') {
        const r = Number(unidadReceta) || 0;
        const i = Number(unidadInsumo) || 0;
        const avisos = [];
        if (r === UNIDAD_SIN_FILA_KILOS && !unidades.has(r)) avisos.push('unidad_2_kilos');
        if (i === UNIDAD_SIN_FILA_KILOS && !unidades.has(i) && r !== i) avisos.push('unidad_2_kilos');
        if (r === i) return { factor: 1, avisos };
        if (r === 0 || i === 0) return { factor: 1, avisos: [...avisos, 'unidad_0'] };
        const ur = info(r);
        const ui = info(i);
        if (ur && ui && ur.familia && ur.familia === ui.familia) {
            if (ur.familia === 'pieza') return { factor: 1, avisos };
            return { factor: ui.conversion / ur.conversion, avisos };
        }
        if (ur && ur.familia && ui && ui.envase && ui.envase.familia === ur.familia) {
            return { factor: 1 / (ui.envase.cantidad * porBase(ur)), avisos: [...avisos, 'contenido_por_envase'] };
        }
        if (ur && (ur.familia === 'masa' || ur.familia === 'volumen') && ui && ui.familia === 'pieza') {
            const c = contenidoPorNombre(nombreInsumo);
            if (c && c.familia === ur.familia) return { factor: 1 / (c.cantidad * porBase(ur)), avisos: [...avisos, 'contenido_por_nombre'] };
        }
        return { factor: 1, avisos: [...avisos, 'unidad_no_convertible'] };
    }

    return { convertir, nombre };
}

// ---------- Costeo de recetas ----------
function indexarRecetas(lineas = []) {
    const map = new Map();
    lineas.forEach(l => {
        const cod = trim(l.codProd);
        if (!map.has(cod)) map.set(cod, []);
        map.get(cod).push({ codInsumo: trim(l.CodInsumo), cantidad: num(l.Cantidad), unimed: Number(l.unimed) || 0 });
    });
    return map;
}

function indexarProductos(rows = []) {
    const map = new Map();
    rows.forEach(p => map.set(trim(p.CodPro), {
        codPro: trim(p.CodPro), nombre: trim(p.Nombre), tipo: Number(p.Tipo) || 0, unimed: Number(p.Unimed) || 0,
        costo: num(p.Costo), cosReal: p.CosReal === null || p.CosReal === undefined ? null : num(p.CosReal),
        eliminado: Boolean(p.Eliminado)
    }));
    return map;
}

function costoAtipico(p) {
    if (!p || !(p.costo > 0) || !(p.cosReal > 0)) return false;
    return p.costo / p.cosReal > RATIO_COSTO_ATIPICO || p.cosReal / p.costo > RATIO_COSTO_ATIPICO;
}

function crearCosteador({ recetas, insumos, conversor, costoBase = 'promedio' }) {
    const cache = new Map();

    function costoInsumo(p, avisos) {
        if (costoBase === 'ultimo') {
            if (p.cosReal !== null && p.cosReal > 0) return p.cosReal;
            if (p.costo > 0) avisos.push('sin_costo_ultimo');
            return p.costo;
        }
        return p.costo;
    }

    // Costo de 1 unidad (de su propia unidad) de un insumo tipo 2 según su receta.
    function costoSubreceta(cod, nivel, pila) {
        if (cache.has(cod)) return cache.get(cod);
        const r = costearLineas(recetas.get(cod) || [], nivel, pila);
        cache.set(cod, r);
        return r;
    }

    function costearLineas(lineasReceta, nivel, pila) {
        let total = 0;
        const atipicos = new Set();
        const lineas = lineasReceta.map(l => {
            const avisos = [];
            const p = insumos.get(l.codInsumo);
            const linea = {
                codInsumo: l.codInsumo, nombre: p ? p.nombre : l.codInsumo, tipo: p ? p.tipo : null,
                cantidad: l.cantidad, unidadReceta: conversor.nombre(l.unimed),
                unidadInsumo: p ? conversor.nombre(p.unimed) : '', factor: 1,
                costoUnitario: 0, costo: 0, origen: 'insumo', subreceta: null, avisos
            };
            if (!(l.cantidad > 0)) avisos.push('cantidad_invalida');
            if (!p) { avisos.push('insumo_inexistente'); return linea; }
            if (p.eliminado) avisos.push('insumo_eliminado');
            if (costoAtipico(p)) { avisos.push('costo_atipico'); atipicos.add(p.codPro); }
            const conv = conversor.convertir(l.unimed, p.unimed, p.nombre);
            avisos.push(...conv.avisos);
            linea.factor = conv.factor;

            let unitario;
            const tieneReceta = p.tipo === 2 && recetas.has(p.codPro);
            if (tieneReceta && pila.includes(p.codPro)) {
                avisos.push('subreceta_ciclo');
                unitario = costoInsumo(p, avisos);
            } else if (tieneReceta && nivel >= MAX_NIVELES_SUBRECETA) {
                avisos.push('subreceta_profundidad');
                unitario = costoInsumo(p, avisos);
            } else if (tieneReceta) {
                const sub = costoSubreceta(p.codPro, nivel + 1, [...pila, p.codPro]);
                linea.origen = 'subreceta';
                linea.subreceta = sub.lineas;
                unitario = sub.costo;
                sub.atipicos.forEach(c => atipicos.add(c));
                if (sub.avisos.length) avisos.push(...sub.avisos.filter(a => AVISOS[a]?.nivel === 'warning'));
            } else {
                unitario = costoInsumo(p, avisos);
            }
            if (!(unitario > 0) && linea.origen === 'insumo') avisos.push('insumo_sin_costo');
            linea.costoUnitario = round(unitario * conv.factor, 6);
            linea.costo = l.cantidad > 0 ? l.cantidad * unitario * conv.factor : 0;
            total += linea.costo;
            return linea;
        });
        const avisos = [...new Set(lineas.flatMap(l => l.avisos))];
        return { costo: total, lineas, avisos, atipicos: [...atipicos] };
    }

    function costearPlato(codPro) {
        const lineas = recetas.get(codPro);
        if (!lineas || !lineas.length) return { costo: 0, lineas: [], avisos: ['sin_receta'], atipicos: [], conReceta: false };
        const r = costearLineas(lineas, 1, [codPro]);
        return { ...r, conReceta: true };
    }

    return { costearPlato };
}

function redondearLineas(lineas = []) {
    return lineas.map(l => ({
        ...l, cantidad: round(l.cantidad, 4), factor: round(l.factor, 6), costoUnitario: round(l.costoUnitario, 4),
        costo: round(l.costo, 4), avisos: [...new Set(l.avisos)],
        subreceta: l.subreceta ? redondearLineas(l.subreceta) : null
    }));
}

// ---------- Métricas ----------
function costosExtra(costoReceta, extras = [], costoIndirectoPct = 0) {
    let monto = 0;
    const detalle = extras.map(e => {
        const tipo = String(e.Tipo ?? e.tipo).trim().toUpperCase();
        const valor = num(e.Valor ?? e.valor);
        const importe = tipo === 'PCT' ? costoReceta * valor / 100 : valor;
        monto += importe;
        return { id: e.Id ?? e.id, concepto: trim(e.Concepto ?? e.concepto), tipo, valor, icono: e.Icono ?? e.icono ?? null, importe: round(importe, 4) };
    });
    const indirecto = costoReceta * num(costoIndirectoPct) / 100;
    return { detalle, totalExtras: monto, indirecto, total: monto + indirecto };
}

function metricasPrecio(precioNeto, costo) {
    const p = num(precioNeto);
    const c = num(costo);
    if (!(p > 0) || !(c > 0)) return { margenUnitario: null, margenPct: null, foodCostPct: null, markupPct: null };
    return {
        margenUnitario: p - c,
        margenPct: (p - c) / p * 100,
        foodCostPct: c / p * 100,
        markupPct: c > 0 ? (p - c) / c * 100 : null
    };
}

function estadoPlato({ costo, precioNeto, foodCostPct }, parametros) {
    if (!(precioNeto > 0)) return 'sin_precio';
    if (!(costo > 0)) return 'sin_costo';
    if (costo >= precioNeto) return 'perdida';
    if (foodCostPct > parametros.foodCostAlerta) return 'critico';
    if (foodCostPct > parametros.foodCostObjetivo) return 'atencion';
    return 'saludable';
}

// Ingeniería de menú (Kasavana & Smith): popularidad vs margen de contribución.
function clasificarMenu(platos) {
    const base = platos.filter(p => p.unidades > 0 && p.costo > 0 && p.precioRealNeto > 0);
    const totalUnidades = base.reduce((s, p) => s + p.unidades, 0);
    const n = base.length;
    if (!n || !(totalUnidades > 0)) return { umbralPopularidad: null, margenPromedio: null, platosClasificados: 0 };
    const umbralPopularidad = (1 / n) * 0.7 * 100;
    const margenPromedio = base.reduce((s, p) => s + p.contribucion, 0) / totalUnidades;
    base.forEach(p => {
        p.mixPct = p.unidades / totalUnidades * 100;
        p.margenRealUnitario = p.precioRealNeto - p.costo;
        const popular = p.mixPct >= umbralPopularidad;
        const rentable = p.margenRealUnitario >= margenPromedio;
        p.cuadrante = popular ? (rentable ? 'estrella' : 'caballo') : (rentable ? 'rompecabezas' : 'perro');
    });
    return { umbralPopularidad, margenPromedio, platosClasificados: n };
}

// Un plato trae una fila por cada tasa de IGV del período. ventaSinIgv solo aplica a platos afectos.
function indexarVentas(rows = []) {
    const map = new Map();
    rows.forEach(r => {
        const cod = trim(r.Codpro);
        const v = map.get(cod) || { unidades: 0, ventaTotal: 0, ventaSinIgv: 0, costoErpVendido: 0 };
        v.unidades += num(r.unidades);
        v.ventaTotal += num(r.ventaTotal);
        v.ventaSinIgv += ventaSinIgv(r);
        v.costoErpVendido += num(r.costoErp);
        map.set(cod, v);
    });
    return map;
}

function agruparExtras(rows = []) {
    const map = new Map();
    rows.forEach(e => {
        const cod = trim(e.CodPro);
        if (!map.has(cod)) map.set(cod, []);
        map.get(cod).push(e);
    });
    return map;
}

function construirPlato(p, { costeador, ventas, extras, parametros, factorIgv, incluirReceta = false }) {
    const codPro = trim(p.CodPro);
    const receta = costeador.costearPlato(codPro);
    const ex = costosExtra(receta.costo, extras.get(codPro) || [], parametros.costoIndirectoPct);
    const costo = receta.costo + ex.total;
    const precioNeto = num(p.PventaMa);
    const afecto = Boolean(p.Afecto);
    const factor = afecto ? factorIgv : 1;
    const v = ventas.get(codPro) || { unidades: 0, ventaTotal: 0, ventaSinIgv: 0, costoErpVendido: 0 };
    const ventaNeta = afecto ? v.ventaSinIgv : v.ventaTotal;
    const precioConIgv = precioNeto * factor;
    const precioRealNeto = v.unidades > 0 ? ventaNeta / v.unidades : null;
    const m = metricasPrecio(precioNeto, costo);
    const fcObjetivo = parametros.foodCostObjetivo / 100;
    const plato = {
        codPro, nombre: trim(p.Nombre), linea: trim(p.Linea) || 'Sin línea', codLinea: p.Clinea ?? null,
        clase: trim(p.Clase) || 'Sin clase', codClase: p.CodClase ?? null, afecto, eliminado: Boolean(p.Eliminado),
        conReceta: receta.conReceta, insumos: receta.lineas.length,
        costoReceta: receta.costo, costoExtras: ex.totalExtras, costoIndirecto: ex.indirecto, costo,
        extras: ex.detalle.length, costoErp: num(p.Costo),
        precioNeto, precioConIgv,
        ...m,
        precioSugeridoNeto: costo > 0 ? costo / fcObjetivo : null,
        precioSugeridoConIgv: costo > 0 ? costo / fcObjetivo * factor : null,
        unidades: v.unidades, ventaTotal: v.ventaTotal, ventaNeta,
        precioRealNeto, descuentoPct: v.unidades > 0 && precioConIgv > 0 ? (1 - v.ventaTotal / v.unidades / precioConIgv) * 100 : null,
        costoTotal: costo * v.unidades,
        contribucion: v.unidades > 0 ? ventaNeta - costo * v.unidades : 0,
        costoErpVendido: v.costoErpVendido,
        mixPct: null, margenRealUnitario: null, cuadrante: null,
        insumosAtipicos: receta.atipicos,
        avisos: [...receta.avisos]
    };
    if (plato.descuentoPct !== null && plato.descuentoPct >= DESCUENTO_ALERTA * 100) plato.avisos.push('precio_real_menor');
    plato.estado = estadoPlato(plato, parametros);
    if (incluirReceta) {
        plato.receta = redondearLineas(receta.lineas);
        plato.extrasDetalle = ex.detalle;
    }
    return plato;
}

function redondearPlato(p) {
    const r2 = ['costoReceta', 'costoExtras', 'costoIndirecto', 'costo', 'costoErp', 'precioNeto', 'precioConIgv',
        'margenUnitario', 'margenPct', 'foodCostPct', 'markupPct', 'precioSugeridoNeto', 'precioSugeridoConIgv',
        'ventaTotal', 'ventaNeta', 'precioRealNeto', 'descuentoPct', 'costoTotal', 'contribucion', 'costoErpVendido',
        'mixPct', 'margenRealUnitario'];
    const out = { ...p };
    r2.forEach(k => { if (out[k] !== null && out[k] !== undefined) out[k] = round(out[k], k === 'costoReceta' || k === 'costo' ? 4 : 2); });
    out.unidades = round(out.unidades, 2);
    return out;
}

function normalizarParametros(row) {
    if (!row) return { ...PARAMETROS_DEFECTO, personalizados: false };
    return {
        foodCostObjetivo: num(row.FoodCostObjetivo) || PARAMETROS_DEFECTO.foodCostObjetivo,
        foodCostAlerta: num(row.FoodCostAlerta) || PARAMETROS_DEFECTO.foodCostAlerta,
        costoIndirectoPct: num(row.CostoIndirectoPct),
        personalizados: true
    };
}

function buildReport(data, opciones = {}) {
    const { filtros, empresa = '', generadoPor = '', now = new Date() } = opciones;
    const parametros = data.parametros || { ...PARAMETROS_DEFECTO, personalizados: false };
    const factorIgv = 1 + num(data.igvvPct ?? 10.5) / 100;
    const conversor = crearConversor(data.unidades);
    const recetas = indexarRecetas(data.recetas);
    const costeador = crearCosteador({ recetas, insumos: indexarProductos(data.insumos), conversor, costoBase: filtros.costoBase });
    const ventas = indexarVentas(data.ventas);
    const extras = agruparExtras(data.extras);
    const contexto = { costeador, ventas, extras, parametros, factorIgv };

    const platos = (data.platos || [])
        .filter(p => {
            const cod = trim(p.CodPro);
            const vendido = (ventas.get(cod)?.unidades || 0) > 0;
            return vendido || (!p.Eliminado && recetas.has(cod));
        })
        .map(p => construirPlato(p, contexto));

    const menu = clasificarMenu(platos);
    const vendidos = platos.filter(p => p.unidades > 0);
    const conCosto = vendidos.filter(p => p.costo > 0);
    const ventaNeta = vendidos.reduce((s, p) => s + p.ventaNeta, 0);
    const ventaNetaConCosto = conCosto.reduce((s, p) => s + p.ventaNeta, 0);
    const costoTotal = conCosto.reduce((s, p) => s + p.costoTotal, 0);
    const contribucion = conCosto.reduce((s, p) => s + p.contribucion, 0);
    const porContribucion = [...conCosto].sort((a, b) => b.contribucion - a.contribucion);
    const estrella = conCosto.filter(p => p.cuadrante === 'estrella').sort((a, b) => b.contribucion - a.contribucion)[0] || null;
    const conteo = (campo, valor) => platos.filter(p => p[campo] === valor).length;

    const resumen = {
        platos: platos.length,
        platosVendidos: vendidos.length,
        platosConReceta: platos.filter(p => p.conReceta).length,
        vendidosSinReceta: vendidos.filter(p => !p.conReceta).length,
        unidades: round(vendidos.reduce((s, p) => s + p.unidades, 0), 2),
        ventaTotal: round(vendidos.reduce((s, p) => s + p.ventaTotal, 0)),
        ventaNeta: round(ventaNeta),
        ventaNetaConCosto: round(ventaNetaConCosto),
        coberturaCostoPct: ventaNeta > 0 ? round(ventaNetaConCosto / ventaNeta * 100) : null,
        costoTotal: round(costoTotal),
        contribucion: round(contribucion),
        foodCostPonderado: ventaNetaConCosto > 0 ? round(costoTotal / ventaNetaConCosto * 100) : null,
        margenPonderado: ventaNetaConCosto > 0 ? round(contribucion / ventaNetaConCosto * 100) : null,
        platosPerdida: conteo('estado', 'perdida'),
        platosCriticos: conteo('estado', 'critico'),
        platosAtencion: conteo('estado', 'atencion'),
        platosSaludables: conteo('estado', 'saludable'),
        platosSinCosto: conteo('estado', 'sin_costo'),
        platoEstrella: estrella ? { codPro: estrella.codPro, nombre: estrella.nombre, contribucion: round(estrella.contribucion) } : null,
        cuadrantes: Object.fromEntries(Object.keys(CUADRANTES).map(k => [k, conteo('cuadrante', k)])),
        umbralPopularidad: menu.umbralPopularidad === null ? null : round(menu.umbralPopularidad, 3),
        margenPromedio: menu.margenPromedio === null ? null : round(menu.margenPromedio)
    };

    const lineas = [...new Set(platos.map(p => p.linea))].sort((a, b) => a.localeCompare(b, 'es'));
    const insumosIdx = indexarProductos(data.insumos);
    const afectados = new Map();
    platos.forEach(p => p.insumosAtipicos.forEach(c => {
        if (!afectados.has(c)) afectados.set(c, { platos: 0, vendidos: 0 });
        const a = afectados.get(c);
        a.platos += 1;
        if (p.unidades > 0) a.vendidos += 1;
    }));
    const insumosAtipicos = [...afectados.entries()].map(([cod, a]) => {
        const i = insumosIdx.get(cod) || {};
        return { codPro: cod, nombre: i.nombre || cod, costo: round(i.costo, 4), cosReal: round(i.cosReal, 4), platosAfectados: a.platos, platosVendidosAfectados: a.vendidos };
    }).sort((x, y) => y.platosVendidosAfectados - x.platosVendidosAfectados || y.platosAfectados - x.platosAfectados);
    return {
        filtros: { ...filtros, empresa, moneda: 'Soles (S/)', igvvPct: num(data.igvvPct ?? 10.5),
            tasasIgv: tasasIgvPeriodo(filtros.fechaInicio, filtros.fechaFin) },
        parametros,
        resumen,
        lineas,
        insumosAtipicos,
        top: porContribucion.slice(0, 10).map(p => p.codPro),
        bottom: porContribucion.slice(-10).reverse().map(p => p.codPro),
        platos: platos.map(redondearPlato).sort((a, b) => b.ventaNeta - a.ventaNeta || a.nombre.localeCompare(b.nombre, 'es')),
        cuadrantes: CUADRANTES,
        estados: ESTADOS,
        avisos: AVISOS,
        tablasDisponibles: data.tablasDisponibles !== false,
        generadoPor,
        generadoEn: now
    };
}

// Detalle de un plato: receta expandida, costos personalizados y tendencia mensual.
function buildDetalle(data, opciones = {}) {
    const { filtros, codPro } = opciones;
    const parametros = data.parametros || { ...PARAMETROS_DEFECTO, personalizados: false };
    const factorIgv = 1 + num(data.igvvPct ?? 10.5) / 100;
    const conversor = crearConversor(data.unidades);
    const costeador = crearCosteador({
        recetas: indexarRecetas(data.recetas), insumos: indexarProductos(data.insumos), conversor, costoBase: filtros.costoBase
    });
    const p = (data.platos || []).find(x => trim(x.CodPro) === codPro);
    if (!p) throw errorValidacion('Plato no encontrado', 404);
    const plato = construirPlato(p, {
        costeador, ventas: indexarVentas(data.ventas), extras: agruparExtras(data.extras), parametros, factorIgv, incluirReceta: true
    });
    // Un mes puede traer más de una fila si la tasa de IGV cambió durante el mes.
    const meses = new Map();
    (data.tendencia || []).forEach(t => {
        const clave = `${t.anio}-${t.mes}`;
        const m = meses.get(clave) || { anio: Number(t.anio), mes: Number(t.mes), unidades: 0, ventaNeta: 0, costoErp: 0 };
        m.unidades += num(t.unidades);
        m.ventaNeta += plato.afecto ? ventaSinIgv(t) : num(t.ventaTotal);
        m.costoErp += num(t.costoErp);
        meses.set(clave, m);
    });
    const tendencia = [...meses.values()].map(({ anio, mes, unidades, ventaNeta, costoErp }) => ({
        anio, mes, unidades: round(unidades, 2), ventaNeta: round(ventaNeta),
        precioRealNeto: unidades > 0 ? round(ventaNeta / unidades) : null,
        costoErpUnitario: unidades > 0 ? round(costoErp / unidades) : null
    })).sort((a, b) => a.anio - b.anio || a.mes - b.mes);
    const tasasIgv = tasasIgvPeriodo(filtros.fechaInicio, filtros.fechaFin);
    return { filtros, parametros, igvvPct: num(data.igvvPct ?? 10.5), tasasIgv, plato: redondearPlato(plato), tendencia, avisos: AVISOS, estados: ESTADOS };
}

// ---------- Exportación ----------
const FILL = argb => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
const argb = hex => `FF${hex.replace('#', '').toUpperCase()}`;
const MONEY_FMT = '#,##0.00;[Red]-#,##0.00';
const PCT_FMT = '0.0" %";[Red]-0.0" %"';
const BRAND = { navy: '#1F2D4F', blue: '#2F5FC4', turquoise: '#3DDCC8', fog: '#F4F6FA', ink: '#1F2D4F', muted: '#5B6785', line: '#E3E8F1' };

function fechaPe(iso) {
    const [y, m, d] = String(iso).split('-');
    return `${d}/${m}/${y}`;
}

function periodoLabel(f) {
    return `${fechaPe(f.fechaInicio)} al ${fechaPe(f.fechaFin)}`;
}

// "10.5 %" o, si el período cruza cambios, "10.5 % hasta el 31/12/2026 y 15 % desde el 01/01/2027".
function etiquetaTasasIgv(tasas) {
    if (tasas.length === 1) return `${tasas[0].pct} %`;
    return tasas.map((t, i) => (i === 0 ? `${t.pct} % hasta el ${fechaPe(t.hasta)}` : `${t.pct} % desde el ${fechaPe(t.desde)}`)).join(', ').replace(/, (?=[^,]*$)/, ' y ');
}

function etiquetaCostoBase(base) {
    return base === 'ultimo' ? 'Último costo (CosReal)' : 'Costo promedio (Costo)';
}

async function createExcelBuffer(report) {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'sediApp';
    workbook.created = report.generadoEn;
    const r = report.resumen;

    const hoja = workbook.addWorksheet('Resumen', { views: [{ showGridLines: false }] });
    hoja.columns = [{ width: 4 }, { width: 46 }, { width: 56 }];
    hoja.mergeCells('B1:C1');
    Object.assign(hoja.getCell('B1'), { value: 'COSTEO DE PLATOS – COSTO VS VENTA' });
    hoja.getCell('B1').font = { size: 16, bold: true, color: { argb: 'FFFFFFFF' } };
    hoja.getCell('B1').fill = FILL(argb(BRAND.navy));
    hoja.getRow(1).height = 32;
    const filasResumen = [
        ['Empresa', report.filtros.empresa],
        ['Período', periodoLabel(report.filtros)],
        ['Costo de insumos', etiquetaCostoBase(report.filtros.costoBase)],
        ['Food cost objetivo / alerta', `${report.parametros.foodCostObjetivo} % / ${report.parametros.foodCostAlerta} %`],
        ['Costo indirecto general', `${report.parametros.costoIndirectoPct} % sobre receta`],
        ['IGV de las ventas del período', etiquetaTasasIgv(report.filtros.tasasIgv)],
        ['IGV del precio de carta actual', `${report.filtros.igvvPct} %`],
        [],
        ['Platos analizados', r.platos],
        ['Platos vendidos en el período', r.platosVendidos],
        ['Vendidos sin receta', r.vendidosSinReceta],
        ['Unidades vendidas', r.unidades],
        ['Venta con IGV (S/)', r.ventaTotal],
        ['Venta neta sin IGV (S/)', r.ventaNeta],
        ['Venta neta con costo conocido (S/)', r.ventaNetaConCosto],
        ['Costo teórico de lo vendido (S/)', r.costoTotal],
        ['Contribución (S/)', r.contribucion],
        ['Food cost ponderado (%)', r.foodCostPonderado],
        ['Margen ponderado (%)', r.margenPonderado],
        ['Platos en pérdida / críticos / atención / saludables', `${r.platosPerdida} / ${r.platosCriticos} / ${r.platosAtencion} / ${r.platosSaludables}`],
        ['Estrellas / Caballos / Rompecabezas / Perros', `${r.cuadrantes.estrella} / ${r.cuadrantes.caballo} / ${r.cuadrantes.rompecabezas} / ${r.cuadrantes.perro}`]
    ];
    filasResumen.forEach((fila, i) => {
        const row = hoja.getRow(3 + i);
        row.values = ['', ...fila];
        if (fila.length) {
            row.getCell(2).font = { bold: true, color: { argb: argb(BRAND.muted) } };
            if (typeof fila[1] === 'number') row.getCell(3).numFmt = MONEY_FMT;
            row.getCell(3).alignment = { horizontal: 'right' };
        }
    });
    const notaRow = 3 + filasResumen.length + 1;
    hoja.mergeCells(`B${notaRow}:C${notaRow}`);
    hoja.getCell(`B${notaRow}`).value = 'Margen % = (Precio neto − Costo) / Precio neto. Food cost % = Costo / Precio neto. Markup % = (Precio neto − Costo) / Costo. Precio neto = PventaMa actual (sin IGV). La venta neta usa la tasa de IGV de la fecha de cada venta. Descuento % = precio real promedio con IGV frente al precio de carta con IGV.';
    hoja.getCell(`B${notaRow}`).font = { italic: true, size: 9, color: { argb: argb(BRAND.muted) } };
    hoja.getCell(`B${notaRow}`).alignment = { wrapText: true };
    hoja.getRow(notaRow).height = 30;

    const sheet = workbook.addWorksheet('Costo VS Venta', { views: [{ state: 'frozen', ySplit: 1, showGridLines: false }] });
    const columnas = [
        ['Código', 'codPro', 11], ['Plato', 'nombre', 34], ['Línea', 'linea', 18], ['Clase', 'clase', 16],
        ['Estado', 'estadoTxt', 12], ['Cuadrante', 'cuadranteTxt', 18],
        ['Costo receta', 'costoReceta', 13, MONEY_FMT], ['Costos extra', 'costoExtras', 12, MONEY_FMT],
        ['Indirecto', 'costoIndirecto', 11, MONEY_FMT], ['Costo total', 'costo', 12, MONEY_FMT],
        ['Costo ERP', 'costoErp', 11, MONEY_FMT],
        ['PventaMa (neto)', 'precioNeto', 14, MONEY_FMT], ['Precio con IGV', 'precioConIgv', 13, MONEY_FMT],
        ['Margen S/', 'margenUnitario', 11, MONEY_FMT], ['Margen %', 'margenPct', 10, PCT_FMT],
        ['Food cost %', 'foodCostPct', 11, PCT_FMT], ['Markup %', 'markupPct', 10, PCT_FMT],
        ['Precio sugerido (neto)', 'precioSugeridoNeto', 15, MONEY_FMT], ['Precio sugerido con IGV', 'precioSugeridoConIgv', 15, MONEY_FMT],
        ['Unidades', 'unidades', 10, '#,##0.##'], ['Venta neta', 'ventaNeta', 13, MONEY_FMT],
        ['Precio real neto', 'precioRealNeto', 13, MONEY_FMT], ['Descuento %', 'descuentoPct', 11, PCT_FMT],
        ['Contribución', 'contribucion', 13, MONEY_FMT], ['Mix %', 'mixPct', 9, PCT_FMT], ['Avisos', 'avisosTxt', 50]
    ];
    sheet.columns = columnas.map(([header, key, width]) => ({ header, key, width }));
    sheet.getRow(1).eachCell(cell => {
        cell.fill = FILL(argb(BRAND.navy));
        cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
        cell.alignment = { vertical: 'middle', wrapText: true };
    });
    sheet.getRow(1).height = 30;
    report.platos.forEach(p => {
        const row = sheet.addRow({
            ...p,
            estadoTxt: ESTADOS[p.estado]?.etiqueta || p.estado,
            cuadranteTxt: p.cuadrante ? CUADRANTES[p.cuadrante].etiqueta : '',
            avisosTxt: p.avisos.map(a => AVISOS[a]?.texto || a).join(' ')
        });
        columnas.forEach(([, , , fmt], i) => { if (fmt) row.getCell(i + 1).numFmt = fmt; });
        const color = ESTADOS[p.estado]?.color;
        if (color) row.getCell(5).font = { bold: true, color: { argb: argb(color) } };
    });
    sheet.autoFilter = { from: 'A1', to: { row: 1, column: columnas.length } };
    return workbook.xlsx.writeBuffer();
}

function createPdfBuffer(report) {
    return new Promise((resolve, reject) => {
        const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 30, bufferPages: true,
            info: { Title: 'Costeo de Platos – Costo VS Venta', Author: 'sediApp' } });
        const chunks = [];
        doc.on('data', c => chunks.push(c));
        doc.on('end', () => resolve(Buffer.concat(chunks)));
        doc.on('error', reject);
        const M = 30;
        const W = doc.page.width - M * 2;
        const r = report.resumen;
        const pct = v => (v === null || v === undefined ? '—' : `${num(v).toFixed(1)} %`);

        doc.rect(0, 0, doc.page.width, 78).fill(BRAND.navy);
        doc.rect(0, 78, doc.page.width, 4).fill(BRAND.turquoise);
        doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(18).text('COSTEO DE PLATOS – COSTO VS VENTA', M, 18, { width: W });
        doc.fontSize(11).text(report.filtros.empresa, M, 42, { width: W });
        doc.font('Helvetica').fontSize(9).fillColor('#DCE6FA').text(
            `Período: ${periodoLabel(report.filtros)}   |   ${etiquetaCostoBase(report.filtros.costoBase)}   |   Food cost objetivo ${report.parametros.foodCostObjetivo} %   |   IGV de ventas ${report.filtros.tasasIgv.map(t => `${t.pct} %`).join(' / ')}`,
            M, 58, { width: W });

        const cards = [
            ['VENTA NETA', money(r.ventaNeta), BRAND.blue],
            ['COSTO TEÓRICO', money(r.costoTotal), '#D97706'],
            ['CONTRIBUCIÓN', money(r.contribucion), '#15803D'],
            ['FOOD COST PONDERADO', pct(r.foodCostPonderado), BRAND.navy],
            ['PLATOS EN PÉRDIDA', String(r.platosPerdida), '#DC2626']
        ];
        const gap = 8;
        const cw = (W - gap * (cards.length - 1)) / cards.length;
        cards.forEach(([label, valor, color], i) => {
            const x = M + i * (cw + gap);
            doc.roundedRect(x, 94, cw, 48, 6).fillAndStroke(BRAND.fog, BRAND.line);
            doc.rect(x, 101, 3, 34).fill(color);
            doc.fillColor(BRAND.muted).font('Helvetica-Bold').fontSize(7.5).text(label, x + 10, 101, { width: cw - 14 });
            doc.fillColor(color).fontSize(13).text(valor, x + 10, 116, { width: cw - 14, lineBreak: false, ellipsis: true });
        });

        const cols = [
            ['Plato', 0.25, 'left'], ['Línea', 0.11, 'left'], ['Costo', 0.07], ['P. neto', 0.07], ['Margen %', 0.07],
            ['Food cost', 0.07], ['Unid.', 0.06], ['Venta neta', 0.09], ['Contribución', 0.09], ['Estado', 0.06, 'left'], ['Cuadrante', 0.06, 'left']
        ];
        let y = 156;
        const header = () => {
            doc.rect(M, y, W, 18).fill(BRAND.blue);
            let x = M + 4;
            cols.forEach(([t, w, align]) => {
                doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(7.5).text(t, x, y + 5, { width: W * w - 6, align: align || 'right' });
                x += W * w;
            });
            y += 20;
        };
        header();
        const filas = report.platos.filter(p => p.unidades > 0).slice(0, 400);
        filas.forEach((p, i) => {
            if (y > doc.page.height - 46) { doc.addPage(); y = M; header(); }
            if (i % 2 === 0) doc.rect(M, y - 2, W, 14).fill('#F7F9FC');
            const valores = [
                p.nombre, p.linea, money(p.costo), money(p.precioNeto), pct(p.margenPct), pct(p.foodCostPct),
                String(p.unidades), money(p.ventaNeta), money(p.contribucion), ESTADOS[p.estado]?.etiqueta || '',
                p.cuadrante ? CUADRANTES[p.cuadrante].etiqueta : ''
            ];
            let x = M + 4;
            valores.forEach((v, j) => {
                const [, w, align] = cols[j];
                const color = j === 9 ? (ESTADOS[p.estado]?.color || BRAND.ink) : (j === 8 && p.contribucion < 0 ? '#DC2626' : BRAND.ink);
                doc.fillColor(color).font(j === 9 ? 'Helvetica-Bold' : 'Helvetica').fontSize(7.2)
                    .text(v, x, y, { width: W * w - 6, align: align || 'right', lineBreak: false, ellipsis: true });
                x += W * w;
            });
            y += 14;
        });
        if (report.platos.filter(p => p.unidades > 0).length > filas.length) {
            doc.fillColor(BRAND.muted).font('Helvetica-Oblique').fontSize(8).text('Se muestran los 400 platos con más venta. El Excel incluye todos.', M, y + 4);
        }

        const range = doc.bufferedPageRange();
        for (let i = 0; i < range.count; i++) {
            doc.switchToPage(i);
            doc.page.margins.bottom = 0;
            doc.fillColor('#64748b').font('Helvetica').fontSize(7.5).text(
                `sediApp | Margen % = (P − C) / P · Food cost % = C / P · P = PventaMa sin IGV | Generado por ${report.generadoPor} - ${report.generadoEn.toLocaleString('es-PE')} | Página ${i + 1} de ${range.count}`,
                M, doc.page.height - 22, { width: W, height: 10, align: 'center', lineBreak: false });
        }
        doc.end();
    });
}

function reportFilename(report, extension) {
    return `Costo_VS_Venta_${sanitizeFilename(report.filtros.empresa)}_${report.filtros.fechaInicio}_${report.filtros.fechaFin}.${extension}`;
}

module.exports = {
    CUADRANTES, ESTADOS, AVISOS, PARAMETROS_DEFECTO, MAX_NIVELES_SUBRECETA,
    validarFiltros, validarParametros, validarExtra, normalizarParametros, costoAtipico, contenidoEnvase, contenidoPorNombre,
    crearConversor, crearCosteador, indexarRecetas, indexarProductos,
    TASAS_IGV_VENTA, sqlTasaIgv, tasasIgvPeriodo, etiquetaTasasIgv,
    costosExtra, metricasPrecio, estadoPlato, clasificarMenu,
    buildReport, buildDetalle, createExcelBuffer, createPdfBuffer, reportFilename
};
