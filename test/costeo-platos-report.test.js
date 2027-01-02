const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const cp = require('../lib/costeo-platos-report');

const AHORA = new Date('2026-12-23T15:00:00Z');

// Extracto real de Tablas n_codtabla = 536.
const UNIDADES = [
    { n_numero: 1, c_describe: 'Unidad', conversion: 1 },
    { n_numero: 3, c_describe: 'Gramos', conversion: 1000 },
    { n_numero: 4, c_describe: 'Litros', conversion: 1 },
    { n_numero: 5, c_describe: 'Mililitros', conversion: 1000 },
    { n_numero: 6, c_describe: 'Porciones', conversion: 1 },
    { n_numero: 9, c_describe: 'Onzas', conversion: 33 },
    { n_numero: 21, c_describe: 'Botella 750 Ml', conversion: 24 },
    { n_numero: 23, c_describe: 'Caja X 12 Unid', conversion: 12 },
    { n_numero: 33, c_describe: 'Kilos', conversion: 1 }
];

const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);

test('valida filtros: empresa, rango, fechas futuras y costo base', () => {
    assert.deepEqual(cp.validarFiltros({ empresa: '4', fechaInicio: '2026-11-01', fechaFin: '2026-11-30' }, AHORA),
        { empresa: 4, fechaInicio: '2026-11-01', fechaFin: '2026-11-30', costoBase: 'promedio' });
    assert.equal(cp.validarFiltros({ empresa: 4, fechaInicio: '2026-11-01', fechaFin: '2026-11-30', costoBase: 'ultimo' }, AHORA).costoBase, 'ultimo');
    assert.equal(cp.validarFiltros({ empresa: 4, fechaInicio: '2026-11-01', fechaFin: '2026-11-30', costoBase: 'x' }, AHORA).costoBase, 'promedio');
    assert.throws(() => cp.validarFiltros({ empresa: 'a', fechaInicio: '2026-11-01', fechaFin: '2026-11-30' }, AHORA), e => e.status === 400);
    assert.throws(() => cp.validarFiltros({ empresa: 4, fechaInicio: '2026-12-01', fechaFin: '2026-11-30' }, AHORA), /mayor/);
    assert.throws(() => cp.validarFiltros({ empresa: 4, fechaInicio: '2026-12-01', fechaFin: '2026-12-31' }, AHORA), /futura/);
    assert.throws(() => cp.validarFiltros({ empresa: 4, fechaInicio: '2024-12-01', fechaFin: '2025-01-31' }, AHORA), /2025/);
    assert.throws(() => cp.validarFiltros({ empresa: 4, fechaInicio: '2025-01-01', fechaFin: '2026-11-30' }, AHORA), /un año/);
    assert.throws(() => cp.validarFiltros({ empresa: 4, fechaInicio: '2026-02-30', fechaFin: '2026-03-01' }, AHORA), e => e.status === 400);
});

test('conversión de unidades con Tablas 536 y reglas acordadas', () => {
    const { convertir, nombre } = cp.crearConversor(UNIDADES);
    // 150 gramos de un insumo que cuesta por kilo → factor 1/1000
    close(convertir(3, 33).factor, 0.001);
    close(convertir(33, 3).factor, 1000);
    close(convertir(5, 4).factor, 0.001);
    close(convertir(9, 4).factor, 1 / 33);
    assert.deepEqual(convertir(6, 1), { factor: 1, avisos: [] }); // Porciones ↔ Unidad 1:1
    assert.deepEqual(convertir(1, 0), { factor: 1, avisos: ['unidad_0'] });
    // Unidad 2 sin fila en 536 → Kilos
    const r2 = convertir(33, 2);
    assert.equal(r2.factor, 1);
    assert.deepEqual(r2.avisos, ['unidad_2_kilos']);
    close(convertir(3, 2).factor, 0.001);
    assert.equal(nombre(2), 'Kilos');
    // Envases: onzas de una botella de 750 ml (24 oz) y unidades de una caja de 12
    const botella = convertir(9, 21);
    close(botella.factor, 1 / 24);
    assert.deepEqual(botella.avisos, ['contenido_por_envase']);
    close(convertir(1, 23).factor, 1 / 12);
    // Contenido por nombre cuando el insumo está en Unidad
    const gin = convertir(9, 1, 'GIN ANTAGONIC 750ML');
    close(gin.factor, 1 / (0.75 * 33));
    assert.deepEqual(gin.avisos, ['contenido_por_nombre']);
    close(convertir(3, 1, 'ARROZ COSTEÑO 5KG').factor, 1 / 5000);
    // Sin forma de convertir → 1:1 con aviso
    assert.deepEqual(convertir(9, 1, 'JUGO DE PIÑA'), { factor: 1, avisos: ['unidad_no_convertible'] });
    assert.deepEqual(convertir(33, 4), { factor: 1, avisos: ['unidad_no_convertible'] });
});

test('contenido de envases y por nombre', () => {
    assert.equal(cp.contenidoEnvase('Caja X 240 Unid', 240, 33).cantidad, 240);
    assert.equal(cp.contenidoEnvase('Paquete 1.5 Lts', 18, 33), null);
    assert.equal(cp.contenidoEnvase('Saco 50 K', 50, 33).familia, 'masa');
    assert.equal(cp.contenidoEnvase('BOTELLA 5L', 5, 33).cantidad, 5);
    assert.equal(cp.contenidoEnvase('Botella', 1, 33), null);
    assert.deepEqual(cp.contenidoPorNombre('ACEITE 1LT'), { familia: 'volumen', cantidad: 1 });
    assert.deepEqual(cp.contenidoPorNombre('QUESO 500 GR'), { familia: 'masa', cantidad: 0.5 });
    assert.equal(cp.contenidoPorNombre('LIMON'), null);
});

function insumo(CodPro, Nombre, Tipo, Unimed, Costo, CosReal = Costo, Eliminado = false) {
    return { CodPro, Nombre, Tipo, Unimed, Costo, CosReal, Eliminado };
}

test('costea receta con subrecetas (tipo 2), costo base y protección de ciclos', () => {
    const recetas = cp.indexarRecetas([
        { codProd: '040001', CodInsumo: '041000', Cantidad: 150, unimed: 3 },  // 150 g de pescado (S/ 30 kg)
        { codProd: '040001', CodInsumo: '071000', Cantidad: 1, unimed: 6 },    // 1 porción de leche de tigre (subreceta)
        { codProd: '071000', CodInsumo: '041001', Cantidad: 0.1, unimed: 33 }, // 0.1 kg de limón (S/ 5 kg)
        { codProd: '071000', CodInsumo: '041002', Cantidad: 2, unimed: 1 },    // 2 ajíes (S/ 0.5)
        { codProd: '050001', CodInsumo: '072000', Cantidad: 1, unimed: 1 },
        { codProd: '072000', CodInsumo: '072001', Cantidad: 1, unimed: 1 },
        { codProd: '072001', CodInsumo: '072000', Cantidad: 1, unimed: 1 }     // ciclo 072000 ↔ 072001
    ]);
    const insumos = cp.indexarProductos([
        insumo('041000', 'PESCADO', 1, 33, 30, 32),
        insumo('071000', 'LECHE DE TIGRE', 2, 6, 99),
        insumo('041001', 'LIMON', 1, 33, 5, 6),
        insumo('041002', 'AJI', 1, 1, 0.5, null),
        insumo('072000', 'BASE A', 2, 1, 7),
        insumo('072001', 'BASE B', 2, 1, 3)
    ]);
    const conversor = cp.crearConversor(UNIDADES);
    const prom = cp.crearCosteador({ recetas, insumos, conversor, costoBase: 'promedio' }).costearPlato('040001');
    // 0.15 kg × 30 + (0.1 × 5 + 2 × 0.5)
    close(prom.costo, 4.5 + 1.5);
    assert.equal(prom.lineas[1].origen, 'subreceta');
    assert.equal(prom.lineas[1].subreceta.length, 2);
    const ult = cp.crearCosteador({ recetas, insumos, conversor, costoBase: 'ultimo' }).costearPlato('040001');
    // Último costo: 0.15 × 32 + (0.1 × 6 + 2 × 0.5 [sin CosReal → promedio])
    close(ult.costo, 4.8 + 1.6);
    assert.ok(ult.lineas[1].subreceta[1].avisos.includes('sin_costo_ultimo'));
    const ciclo = cp.crearCosteador({ recetas, insumos, conversor }).costearPlato('050001');
    close(ciclo.costo, 7); // BASE A → BASE B → BASE A (ciclo: usa el costo de BASE A)
    assert.ok(ciclo.avisos.includes('subreceta_ciclo'));
    const sin = cp.crearCosteador({ recetas, insumos, conversor }).costearPlato('049999');
    assert.equal(sin.conReceta, false);
    assert.deepEqual(sin.avisos, ['sin_receta']);
});

test('limita las subrecetas a 3 niveles', () => {
    const recetas = cp.indexarRecetas([
        { codProd: 'P', CodInsumo: 'A', Cantidad: 1, unimed: 1 },
        { codProd: 'A', CodInsumo: 'B', Cantidad: 1, unimed: 1 },
        { codProd: 'B', CodInsumo: 'C', Cantidad: 1, unimed: 1 },
        { codProd: 'C', CodInsumo: 'D', Cantidad: 1, unimed: 1 }
    ]);
    const insumos = cp.indexarProductos([insumo('A', 'A', 2, 1, 1), insumo('B', 'B', 2, 1, 2), insumo('C', 'C', 2, 1, 3), insumo('D', 'D', 1, 1, 4)]);
    const r = cp.crearCosteador({ recetas, insumos, conversor: cp.crearConversor(UNIDADES) }).costearPlato('P');
    close(r.costo, 3); // nivel 1: A (subreceta), nivel 2: B (subreceta), nivel 3: C usa su costo
    assert.ok(r.lineas[0].subreceta[0].subreceta[0].avisos.includes('subreceta_profundidad'));
});

test('costos extra (monto y %), costo indirecto y métricas de margen', () => {
    const ex = cp.costosExtra(10, [{ Id: 1, Concepto: 'Aceite', Tipo: 'MONTO', Valor: 0.8 }, { Id: 2, Concepto: 'Merma', Tipo: 'PCT', Valor: 5 }], 2);
    close(ex.totalExtras, 1.3);
    close(ex.indirecto, 0.2);
    close(ex.total, 1.5);
    const m = cp.metricasPrecio(50, 15);
    close(m.margenUnitario, 35);
    close(m.margenPct, 70);
    close(m.foodCostPct, 30);
    close(m.markupPct, 233.3333333);
    assert.deepEqual(cp.metricasPrecio(0, 10), { margenUnitario: null, margenPct: null, foodCostPct: null, markupPct: null });
    assert.equal(cp.metricasPrecio(10, 0).foodCostPct, null);
    const par = cp.PARAMETROS_DEFECTO;
    assert.equal(cp.estadoPlato({ costo: 12, precioNeto: 10, foodCostPct: 120 }, par), 'perdida');
    assert.equal(cp.estadoPlato({ costo: 4, precioNeto: 10, foodCostPct: 40 }, par), 'critico');
    assert.equal(cp.estadoPlato({ costo: 3.5, precioNeto: 10, foodCostPct: 35 }, par), 'atencion');
    assert.equal(cp.estadoPlato({ costo: 3, precioNeto: 10, foodCostPct: 30 }, par), 'saludable');
    assert.equal(cp.estadoPlato({ costo: 0, precioNeto: 10, foodCostPct: null }, par), 'sin_costo');
    assert.equal(cp.estadoPlato({ costo: 5, precioNeto: 0, foodCostPct: null }, par), 'sin_precio');
});

test('ingeniería de menú: cuadrantes por popularidad (70 % de 1/N) y margen promedio ponderado', () => {
    const platos = [
        { codPro: 'A', unidades: 100, costo: 10, precioRealNeto: 50, contribucion: 4000 }, // popular, margen 40
        { codPro: 'B', unidades: 100, costo: 30, precioRealNeto: 40, contribucion: 1000 }, // popular, margen 10
        { codPro: 'C', unidades: 5, costo: 10, precioRealNeto: 60, contribucion: 250 },    // poco vendido, margen 50
        { codPro: 'D', unidades: 5, costo: 20, precioRealNeto: 25, contribucion: 25 },     // poco vendido, margen 5
        { codPro: 'E', unidades: 0, costo: 10, precioRealNeto: null, contribucion: 0 }
    ];
    const r = cp.clasificarMenu(platos);
    close(r.umbralPopularidad, 17.5);
    close(r.margenPromedio, 5275 / 210);
    assert.deepEqual(platos.map(p => p.cuadrante ?? null), ['estrella', 'caballo', 'rompecabezas', 'perro', null]);
});

test('valida parámetros y costos personalizados', () => {
    assert.deepEqual(cp.validarParametros({ foodCostObjetivo: 30, foodCostAlerta: 38, costoIndirectoPct: 2 }),
        { foodCostObjetivo: 30, foodCostAlerta: 38, costoIndirectoPct: 2 });
    assert.throws(() => cp.validarParametros({ foodCostObjetivo: 40, foodCostAlerta: 30 }), /alerta/);
    assert.throws(() => cp.validarParametros({ foodCostObjetivo: 0, foodCostAlerta: 30 }), /objetivo/);
    assert.deepEqual(cp.validarExtra({ concepto: '  Aceite   de fritura ', tipo: 'monto', valor: '0.75', icono: 'fa-bottle-droplet' }),
        { concepto: 'Aceite de fritura', tipo: 'MONTO', valor: 0.75, icono: 'fa-bottle-droplet' });
    assert.equal(cp.validarExtra({ concepto: 'Gas', tipo: 'PCT', valor: 3, icono: '<script>' }).icono, null);
    assert.throws(() => cp.validarExtra({ concepto: '', valor: 1 }), /concepto/);
    assert.throws(() => cp.validarExtra({ concepto: 'x', tipo: 'PCT', valor: 120 }), /porcentaje/);
    assert.throws(() => cp.validarExtra({ concepto: 'x', tipo: 'OTRO', valor: 1 }), /Tipo/);
    assert.throws(() => cp.validarExtra({ concepto: 'x', valor: -1 }), /mayor/);
});

function datosEjemplo() {
    return {
        igvvPct: 10.5,
        unidades: UNIDADES,
        parametros: cp.normalizarParametros({ FoodCostObjetivo: 30, FoodCostAlerta: 38, CostoIndirectoPct: 0 }),
        platos: [
            { CodPro: '040001    ', Nombre: 'CEBICHE', Clinea: 6, Linea: 'ESPECIES MARINAS', CodClase: 1, Clase: 'CEBICHES', Afecto: true, Costo: 16.95, PventaMa: 58.8235, Eliminado: false },
            { CodPro: '040002', Nombre: 'CHICHARRON', Clinea: 6, Linea: 'ESPECIES MARINAS', CodClase: 2, Clase: 'FRITURAS', Afecto: true, Costo: 10, PventaMa: 40, Eliminado: false },
            { CodPro: '040003', Nombre: 'GASEOSA', Clinea: 2, Linea: 'BEBIDAS', CodClase: 3, Clase: 'GASEOSAS', Afecto: true, Costo: 2, PventaMa: 5, Eliminado: false },
            { CodPro: '040004', Nombre: 'PLATO VIEJO', Clinea: 6, Linea: 'ESPECIES MARINAS', CodClase: 1, Clase: 'CEBICHES', Afecto: true, Costo: 1, PventaMa: 10, Eliminado: true },
            { CodPro: '040005', Nombre: 'SIN NADA', Clinea: 6, Linea: 'ESPECIES MARINAS', CodClase: 1, Clase: 'CEBICHES', Afecto: true, Costo: 1, PventaMa: 10, Eliminado: false }
        ],
        recetas: [
            { codProd: '040001', CodInsumo: '041000', Cantidad: 200, unimed: 3 },
            { codProd: '040002', CodInsumo: '041000', Cantidad: 0.4, unimed: 33 },
            { codProd: '040004', CodInsumo: '041000', Cantidad: 0.1, unimed: 33 }
        ],
        insumos: [insumo('041000', 'PESCADO', 1, 33, 40, 42)],
        ventas: [
            { Codpro: '040001', unidades: 100, ventaTotal: 6500, costoErp: 1695, igvPct: 10.5 },
            { Codpro: '040002', unidades: 10, ventaTotal: 442, costoErp: 100, igvPct: 10.5 },
            { Codpro: '040003', unidades: 50, ventaTotal: 276.25, costoErp: 100, igvPct: 10.5 }
        ],
        extras: [{ Id: 1, CodPro: '040001', Concepto: 'Aceite', Tipo: 'MONTO', Valor: 1 }]
    };
}

test('buildReport combina receta, extras, PventaMa y ventas del período', () => {
    const filtros = { empresa: 4, fechaInicio: '2026-11-01', fechaFin: '2026-11-30', costoBase: 'promedio' };
    const r = cp.buildReport(datosEjemplo(), { filtros, empresa: 'Mar Picante', now: AHORA });
    // Se excluyen: eliminado sin ventas y plato sin receta ni ventas.
    assert.deepEqual(r.platos.map(p => p.codPro), ['040001', '040002', '040003']);
    const ceb = r.platos[0];
    close(ceb.costoReceta, 8);          // 0.2 kg × 40
    close(ceb.costo, 9);                // + aceite S/ 1
    close(ceb.precioConIgv, 65, 0.01);  // 58.8235 × 1.105
    close(ceb.foodCostPct, 15.3, 0.01);
    close(ceb.ventaNeta, 6500 / 1.105, 0.01);
    close(ceb.contribucion, 6500 / 1.105 - 900, 0.01);
    close(ceb.precioSugeridoNeto, 30);
    assert.equal(ceb.costoErp, 16.95);  // solo referencia
    assert.equal(ceb.estado, 'saludable');
    const gas = r.platos.find(p => p.codPro === '040003');
    assert.equal(gas.estado, 'sin_costo');
    assert.ok(gas.avisos.includes('sin_receta'));
    const chi = r.platos.find(p => p.codPro === '040002');
    close(chi.precioRealNeto, 40, 0.01);
    assert.ok(!chi.avisos.includes('precio_real_menor'));
    assert.equal(r.resumen.platosVendidos, 3);
    assert.equal(r.resumen.vendidosSinReceta, 1);
    close(r.resumen.costoTotal, 900 + 160, 0.01);
    assert.equal(r.resumen.foodCostPonderado, Math.round((1060 / ((6500 + 442) / 1.105)) * 10000) / 100);
    assert.deepEqual(r.lineas, ['BEBIDAS', 'ESPECIES MARINAS']);
    assert.equal(r.filtros.empresa, 'Mar Picante');
});

test('marca insumos con costo promedio atípico frente al último costo', () => {
    const data = datosEjemplo();
    data.insumos = [insumo('041000', 'ARROZ X KG', 1, 33, 15840.3767, 3.1996)];
    const filtros = { empresa: 4, fechaInicio: '2026-11-01', fechaFin: '2026-11-30', costoBase: 'promedio' };
    const r = cp.buildReport(data, { filtros, empresa: 'Mar Picante', now: AHORA });
    assert.equal(r.insumosAtipicos.length, 1);
    assert.equal(r.insumosAtipicos[0].codPro, '041000');
    assert.equal(r.insumosAtipicos[0].platosVendidosAfectados, 2);
    assert.ok(r.platos[0].avisos.includes('costo_atipico'));
    assert.equal(cp.costoAtipico({ costo: 5, cosReal: 4 }), false);
});

test('buildDetalle devuelve receta, extras y tendencia mensual', () => {
    const data = datosEjemplo();
    data.tendencia = [
        { anio: 2026, mes: 11, unidades: 100, ventaTotal: 6500, costoErp: 1695, igvPct: 10.5 },
        { anio: 2026, mes: 10, unidades: 0, ventaTotal: 0, costoErp: 0, igvPct: 10.5 }
    ];
    const filtros = { empresa: 4, fechaInicio: '2026-11-01', fechaFin: '2026-11-30', costoBase: 'promedio' };
    const d = cp.buildDetalle(data, { filtros, codPro: '040001' });
    assert.equal(d.plato.receta.length, 1);
    assert.equal(d.plato.receta[0].factor, 0.001);
    assert.equal(d.plato.extrasDetalle[0].concepto, 'Aceite');
    assert.deepEqual(d.tendencia.map(t => t.mes), [10, 11]);
    assert.equal(d.tendencia[1].costoErpUnitario, 16.95);
    assert.equal(d.tendencia[0].precioRealNeto, null);
    assert.throws(() => cp.buildDetalle(data, { filtros, codPro: '049999' }), e => e.status === 404);
});

test('exporta Excel con las hojas Resumen y Costo VS Venta, y PDF válido', async () => {
    const filtros = { empresa: 4, fechaInicio: '2026-11-01', fechaFin: '2026-11-30', costoBase: 'promedio' };
    const r = cp.buildReport(datosEjemplo(), { filtros, empresa: 'Mar Picante', generadoPor: 'Prueba', now: AHORA });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await cp.createExcelBuffer(r));
    assert.deepEqual(wb.worksheets.map(w => w.name), ['Resumen', 'Costo VS Venta']);
    const hoja = wb.getWorksheet('Costo VS Venta');
    assert.equal(hoja.getCell('B2').value, 'CEBICHE');
    assert.equal(hoja.rowCount, 4);
    const pdf = await cp.createPdfBuffer(r);
    assert.equal(pdf.subarray(0, 4).toString(), '%PDF');
    assert.equal(cp.reportFilename(r, 'xlsx'), 'Costo_VS_Venta_Mar_Picante_2026-11-01_2026-11-30.xlsx');
});

test('tasa de IGV por fecha: tramos del período y expresión SQL', () => {
    assert.deepEqual(cp.tasasIgvPeriodo('2026-11-01', '2026-12-31'), [{ pct: 10.5, desde: '2026-11-01', hasta: '2026-12-31' }]);
    assert.deepEqual(cp.tasasIgvPeriodo('2027-01-01', '2027-01-02'), [{ pct: 15, desde: '2027-01-01', hasta: '2027-01-02' }]);
    const cruce = cp.tasasIgvPeriodo('2026-12-15', '2027-01-02');
    assert.deepEqual(cruce, [
        { pct: 10.5, desde: '2026-12-15', hasta: '2026-12-31' }, { pct: 15, desde: '2027-01-01', hasta: '2027-01-02' }
    ]);
    assert.equal(cp.etiquetaTasasIgv(cruce), '10.5 % hasta el 31/12/2026 y 15 % desde el 01/01/2027');
    assert.equal(cp.sqlTasaIgv('v.Fecha'), "CASE WHEN v.Fecha >= '20270101' THEN 15 WHEN v.Fecha >= '20260216' THEN 10.5 ELSE 10 END");
    assert.deepEqual(cp.tasasIgvPeriodo('2025-01-01', '2026-02-15').map(t => t.pct), [10]);
    assert.equal(cp.etiquetaTasasIgv(cp.tasasIgvPeriodo('2026-02-01', '2027-01-02')),
        '10 % hasta el 15/02/2026, 10.5 % desde el 16/02/2026 y 15 % desde el 01/01/2027');
});

test('la venta neta usa la tasa de la fecha de la venta aunque Igvv ya sea 15', () => {
    const data = datosEjemplo();
    data.igvvPct = 15;
    data.platos[0].PventaMa = 56.5217;  // misma carta de S/ 65 con IGV de 15 %
    data.platos[1].Afecto = false;
    data.ventas = [
        { Codpro: '040001', igvPct: 10.5, unidades: 100, ventaTotal: 6500, costoErp: 1695 },
        { Codpro: '040001', igvPct: 15, unidades: 20, ventaTotal: 1300, costoErp: 339 },
        { Codpro: '040002', igvPct: 15, unidades: 10, ventaTotal: 400, costoErp: 100 }
    ];
    const filtros = { empresa: 4, fechaInicio: '2026-12-01', fechaFin: '2027-01-02', costoBase: 'promedio' };
    const r = cp.buildReport(data, { filtros, empresa: 'Mar Picante', now: AHORA });
    const ceb = r.platos.find(p => p.codPro === '040001');
    const neta = 6500 / 1.105 + 1300 / 1.15;
    assert.equal(ceb.unidades, 120);
    close(ceb.ventaNeta, neta, 0.01);
    close(ceb.contribucion, neta - 9 * 120, 0.01);
    close(ceb.precioConIgv, 65, 0.01);   // carta: tasa actual
    close(ceb.descuentoPct, 0, 0.01);    // se vendió al precio de carta en ambos años
    assert.equal(r.platos.find(p => p.codPro === '040002').ventaNeta, 400); // no afecto
    assert.equal(r.filtros.tasasIgv.length, 2);

    data.tendencia = [
        { anio: 2027, mes: 1, igvPct: 15, unidades: 20, ventaTotal: 1300, costoErp: 339 },
        { anio: 2026, mes: 12, igvPct: 10.5, unidades: 100, ventaTotal: 6500, costoErp: 1695 }
    ];
    const d = cp.buildDetalle(data, { filtros, codPro: '040001' });
    assert.deepEqual(d.tendencia.map(t => [t.anio, t.mes, t.precioRealNeto]), [[2026, 12, 58.82], [2027, 1, 56.52]]);

    // Febrero de 2026 tiene dos tasas: se suman en un solo mes.
    data.tendencia = [
        { anio: 2026, mes: 2, igvPct: 10.5, unidades: 10, ventaTotal: 650, costoErp: 169.5 },
        { anio: 2026, mes: 2, igvPct: 10, unidades: 10, ventaTotal: 650, costoErp: 169.5 }
    ];
    const feb = cp.buildDetalle(data, { filtros, codPro: '040001' }).tendencia;
    assert.equal(feb.length, 1);
    assert.equal(feb[0].unidades, 20);
    close(feb[0].ventaNeta, 650 / 1.105 + 650 / 1.1, 0.01);
});

test('detecta el descuento real en ventas de 2026 con la carta ya en base 15', () => {
    const data = datosEjemplo();
    data.igvvPct = 15;
    data.platos[0].PventaMa = 56.5217;
    data.ventas = [{ Codpro: '040001', igvPct: 10.5, unidades: 100, ventaTotal: 6240, costoErp: 1695 }]; // 62.40 de 65
    const filtros = { empresa: 4, fechaInicio: '2026-11-01', fechaFin: '2026-11-30', costoBase: 'promedio' };
    const ceb = cp.buildReport(data, { filtros, empresa: 'Mar Picante', now: AHORA }).platos[0];
    close(ceb.descuentoPct, 4, 0.01);
    assert.ok(ceb.avisos.includes('precio_real_menor'));
    data.ventas[0].igvPct = undefined;
    assert.throws(() => cp.buildReport(data, { filtros, empresa: 'x', now: AHORA }), /tasa de IGV/);
});
