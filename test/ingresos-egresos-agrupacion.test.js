const test = require('node:test');
const assert = require('node:assert/strict');
const A = require('../lib/ingresos-egresos-agrupacion');

// Salida real de sp_Balance_Calculo_anterior (t_balance, Cocineria), tomada del Excel de referencia.
const FILAS = require('./fixtures/t-balance-cocineria.json');
const CATALOGO = ['Almacen', 'Sueldos', 'Sunat', 'Comision Tarjetas', 'Comisión Tarjetas', 'Gastos Financieros', 'Gerardo'];
const lineas = () => A.construirBase(FILAS);
const grupo = (r, clave) => r.egresos.grupos.find(g => g.clave === clave);
const concepto = (g, clave) => g.conceptos.find(c => c.clave === clave);
const sumaGrupos = seccion => A.round2(seccion.grupos.reduce((s, g) => s + g.total, 0));

test('normaliza textos char del ERP: espacios, mayúsculas y tildes', () => {
    assert.equal(A.normalizar('  Sueldos   Operativos      '), 'sueldos operativos');
    assert.equal(A.normalizar('Liquidación'), 'liquidacion');
    assert.deepEqual(A.clasificarEstado('3.Egreso Caja        '), { seccion: 'EGRESO', origen: 'CAJA' });
    assert.deepEqual(A.clasificarEstado('2.Ingresos Banco'), { seccion: 'INGRESO', origen: 'BANCO' });
    assert.equal(A.clasificarEstado('Otro'), null);
});

test('los totales coinciden con la tabla dinámica del cliente (Dinámica 1)', () => {
    const r = A.aplicarAgrupacion(lineas(), { modo: 'automatica' });
    assert.deepEqual(r.kpis.ingresos, { caja: 81778.68, banco: 248071.92, total: 329850.6 });
    assert.deepEqual(r.kpis.egresos, { caja: 100912.92, banco: 231819.16, total: 332732.08 });
    assert.equal(r.kpis.resultado, -2881.48);
    assert.equal(r.kpis.cobertura, 99.13);
    assert.equal(r.kpis.superavit, false);
    assert.equal(sumaGrupos(r.egresos), 332732.08);
    assert.equal(sumaGrupos(r.ingresos), 329850.6);
});

test('los ingresos se agrupan por razón (Venta) con Caja y Banco en columnas', () => {
    const r = A.aplicarAgrupacion(lineas(), { modo: 'automatica' });
    assert.equal(r.ingresos.grupos.length, 1);
    const venta = r.ingresos.grupos[0];
    assert.equal(venta.grupo, 'Venta');
    assert.deepEqual([venta.caja, venta.banco], [81778.68, 248071.92]);
    assert.deepEqual(venta.conceptos[0].origenes, ['BANCO', 'CAJA']);
});

test('ventas sin documento (Notas de Venta) suman a Caja como grupo propio de ingresos', () => {
    const filas = FILAS.concat([{ empresa: 2, Estado: '1.Ingresos Caja     ', Categoria: 'Caja', Razon: 'Ventas sin documento (Notas de Venta)', Monto: 1279.2 }]);
    const r = A.aplicarAgrupacion(A.construirBase(filas), { modo: 'automatica' });
    assert.deepEqual(r.kpis.ingresos, { caja: 83057.88, banco: 248071.92, total: 331129.8 });
    assert.equal(r.kpis.resultado, -1602.28);
    assert.equal(r.ingresos.grupos.length, 2);
    const nv = r.ingresos.grupos.find(g => g.grupo === 'Ventas sin documento (Notas de Venta)');
    assert.deepEqual([nv.caja, nv.banco, nv.total], [1279.2, 0, 1279.2]);
    assert.equal(sumaGrupos(r.ingresos), 331129.8);
    // Los egresos no cambian.
    assert.equal(sumaGrupos(r.egresos), 332732.08);
});

test('modo automático une Caja y Banco por categoría y razón, sin importar mayúsculas', () => {
    const r = A.aplicarAgrupacion(lineas(), { modo: 'automatica' });
    const almacen = grupo(r, 'almacen');
    assert.deepEqual([almacen.caja, almacen.banco, almacen.total], [6936.51, 30217.91, 37154.42]);
    const abarrotes = concepto(almacen, 'abarrotes');
    assert.deepEqual([abarrotes.caja, abarrotes.banco], [4216.75, 22072.8]);
    assert.deepEqual(abarrotes.origenes, ['BANCO', 'CAJA']);
    // CtaBancos sigue siendo un grupo propio: 19 razones bancarias sin grupo.
    assert.equal(grupo(r, 'ctabancos').total, 115649.31);
    assert.equal(r.pendientesBancarios, 19);
});

test('modo original mantiene Caja y Banco separados, como el ERP', () => {
    const r = A.aplicarAgrupacion(lineas(), { modo: 'original' });
    const almacenes = r.egresos.grupos.filter(g => g.grupo === 'Almacen');
    assert.deepEqual(almacenes.map(g => g.origen), ['CAJA', 'BANCO']);
    assert.deepEqual(almacenes.map(g => g.total), [6936.51, 30217.91]);
    assert.equal(r.egresos.grupos[0].origen, 'CAJA');
    assert.equal(r.egresos.grupos.at(-1).origen, 'BANCO');
    assert.equal(sumaGrupos(r.egresos), 332732.08);
});

test('reglas: razón bancaria, categoría completa y fusión de conceptos', () => {
    const reglas = [
        { categoria: 'CtaBancos', razon: 'Sueldos ESSALUD', grupo: 'Sueldos' },
        { categoria: 'CtaBancos', razon: 'sueldos operativos', grupo: 'Sueldos', concepto: 'Sueldos Operativos' },
        { categoria: 'Gerardo', grupo: 'Sueldos' }
    ];
    const r = A.aplicarAgrupacion(lineas(), { modo: 'esquema', reglas });
    assert.equal(grupo(r, 'gerardo'), undefined);
    const sueldos = grupo(r, 'sueldos');
    const operativos = concepto(sueldos, 'sueldos operativos');
    assert.deepEqual([operativos.caja, operativos.banco, operativos.total], [3679.81, 40974.35, 44654.16]);
    assert.deepEqual(operativos.origenes, ['BANCO', 'CAJA']);
    assert.equal(operativos.reasignado, true);
    // Gerardo › Sueldos se une al concepto Sueldos; Gerardo › Casa llega como concepto propio.
    assert.equal(concepto(sueldos, 'sueldos').caja, 17292.5);
    assert.equal(concepto(sueldos, 'casa').caja, 5794.7);
    const essalud = concepto(sueldos, 'sueldos essalud');
    assert.equal(essalud.procedencias[0].categoria, 'CtaBancos');
    assert.equal(grupo(r, 'ctabancos').total, A.round2(115649.31 - 5178 - 40974.35));
    assert.equal(sumaGrupos(r.egresos), 332732.08);
});

test('la regla de razón gana a la de categoría, y la de origen concreto a la de ambos', () => {
    const reglas = [
        { categoria: 'Gerardo', razon: 'Casa', grupo: 'Gerardo' },
        { categoria: 'Gerardo', grupo: 'Sueldos' },
        { categoria: 'Almacen', razon: 'Abarrotes', grupo: 'Insumos' },
        { origen: 'BANCO', categoria: 'Almacen', razon: 'Abarrotes', grupo: 'Abarrotes banco' }
    ];
    const r = A.aplicarAgrupacion(lineas(), { modo: 'esquema', reglas });
    assert.equal(grupo(r, 'gerardo').total, 5794.7);
    assert.equal(concepto(grupo(r, 'sueldos'), 'sueldos').caja, 17292.5);
    assert.equal(grupo(r, 'insumos').caja, 4216.75);
    assert.equal(grupo(r, 'insumos').banco, 0);
    assert.equal(grupo(r, 'abarrotes banco').banco, 22072.8);
});

test('agrupar nunca altera los totales, con cualquier combinación de reglas', () => {
    const base = lineas();
    const egresos = base.filter(l => l.seccion === 'EGRESO');
    const destinos = ['Sueldos', 'Varios', 'Sunat', 'Planilla', 'Almacen'];
    let semilla = 7;
    const azar = n => { semilla = (semilla * 1103515245 + 12345) % 2147483648; return semilla % n; };
    for (let i = 0; i < 40; i++) {
        const reglas = Array.from({ length: 1 + azar(25) }, () => {
            const l = egresos[azar(egresos.length)];
            return { origen: [null, 'CAJA', 'BANCO'][azar(3)], categoria: l.categoria,
                razon: azar(3) ? l.razon : null, grupo: destinos[azar(destinos.length)], concepto: azar(2) ? 'Unido' : null };
        });
        const r = A.aplicarAgrupacion(base, { modo: 'esquema', reglas });
        assert.equal(r.kpis.egresos.total, 332732.08);
        assert.equal(sumaGrupos(r.egresos), 332732.08);
        const cajaConceptos = A.round2(r.egresos.grupos.flatMap(g => g.conceptos).reduce((s, c) => s + c.caja, 0));
        assert.equal(cajaConceptos, 100912.92);
    }
});

test('sugerencias: Sueldos*, Sunat*, planilla, comisiones y razones repetidas', () => {
    const s = A.sugerir(lineas(), {}, CATALOGO);
    const de = razon => s.find(x => A.normalizar(x.razon) === A.normalizar(razon));
    assert.equal(de('sueldos operativos').grupo, 'Sueldos');
    assert.equal(de('sueldos operativos').concepto, 'Sueldos Operativos');
    assert.equal(de('sueldos operativos').fusion, true);
    assert.equal(de('Sunat Igv').grupo, 'Sunat');
    assert.equal(de('CTS').grupo, 'Sueldos');
    assert.equal(de('AFP').grupo, 'Sueldos');
    assert.equal(de('Comision Tarjeta IZIPAY').grupo, 'Comision Tarjetas');
    assert.equal(de('Gas Finan PRESTAMO BBVA').grupo, 'Gastos Financieros');
    const gerardo = s.find(x => x.categoria === 'Gerardo' && x.razon === 'Sueldos');
    assert.equal(gerardo.grupo, 'Sueldos');
    assert.equal(gerardo.fusion, true);
    // Primero las bancarias (CtaBancos), de mayor a menor importe.
    assert.equal(s[0].bancaria, true);
    assert.equal(s[0].razon, 'sueldos operativos');
    assert.equal(s.some(x => x.razon === 'Casa'), false);
});

test('aceptar o ignorar una sugerencia la quita de la lista', () => {
    const base = lineas();
    const inicial = A.sugerir(base, {}, CATALOGO);
    const primera = inicial[0];
    const aceptada = A.sugerir(base, { reglas: [primera.regla] }, CATALOGO);
    assert.equal(aceptada.some(x => x.id === primera.id), false);
    const ignorada = A.sugerir(base, { ignoradas: [inicial[1].id] }, CATALOGO);
    assert.equal(ignorada.some(x => x.id === inicial[1].id), false);
    assert.equal(ignorada.length, inicial.length - 1);
    // Aceptarlas todas deja sin razones bancarias "sueldos/sunat" pendientes.
    const todas = A.aplicarAgrupacion(base, { modo: 'esquema', reglas: inicial.map(x => x.regla) });
    assert.equal(todas.pendientesBancarios, 4);
    assert.equal(todas.kpis.egresos.total, 332732.08);
});

test('operaciones del panel: mover, unir, mover categoría, renombrar y restablecer', () => {
    const base = lineas();
    const auto = A.aplicarAgrupacion(base, { modo: 'automatica' });
    const casa = concepto(grupo(auto, 'gerardo'), 'casa');
    let reglas = A.moverProcedencias([], casa.procedencias, 'Socios', null);
    assert.deepEqual(reglas, [{ origen: null, categoria: 'Gerardo', razon: 'Casa', grupo: 'Socios', concepto: null }]);
    // Volver a su categoría original elimina la regla.
    assert.deepEqual(A.moverProcedencias(reglas, casa.procedencias, 'Gerardo', null), []);

    reglas = A.moverCategoria([], 'Gerardo', 'Sueldos');
    const conCategoria = A.aplicarAgrupacion(base, { modo: 'esquema', reglas });
    // Con la categoría movida, devolver una razón a Gerardo exige una regla explícita.
    const casaMovida = concepto(grupo(conCategoria, 'sueldos'), 'casa');
    reglas = A.moverProcedencias(reglas, casaMovida.procedencias, 'Gerardo', null);
    assert.equal(grupo(A.aplicarAgrupacion(base, { modo: 'esquema', reglas }), 'gerardo').total, 5794.7);
    assert.deepEqual(A.moverCategoria(reglas, 'Gerardo', 'Gerardo').filter(r => !r.razon), []);

    const servicios = grupo(auto, 'servicios');
    reglas = A.renombrarGrupo([], servicios, 'Servicios básicos');
    const renombrado = A.aplicarAgrupacion(base, { modo: 'esquema', reglas });
    assert.equal(grupo(renombrado, 'servicios basicos').grupo, 'Servicios básicos');
    assert.equal(grupo(renombrado, 'servicios basicos').total, servicios.total);

    reglas = A.moverProcedencias([], casa.procedencias, 'Socios', null);
    assert.deepEqual(A.restablecerProcedencias(reglas, casa.procedencias), []);
    assert.equal(A.describirRegla({ origen: null, categoria: 'CtaBancos', razon: 'AFP', grupo: 'Sueldos', concepto: null }).texto,
        'Caja y Banco · CtaBancos › AFP → Sueldos');
});

test('validarConfiguracion limpia, deduplica y rechaza entradas inválidas', () => {
    const cfg = A.validarConfiguracion({ reglas: [
        { categoria: ' CtaBancos ', razon: 'AFP', grupo: 'Planilla' },
        { categoria: 'ctabancos', razon: 'afp', grupo: 'Sueldos', origen: 'banco' },
        { categoria: 'CtaBancos', razon: 'AFP', grupo: 'Sueldos' }
    ], ignoradas: ['a|b', 'a|b'] });
    assert.equal(cfg.reglas.length, 2);
    assert.equal(cfg.reglas[0].origen, 'BANCO');
    assert.equal(cfg.reglas[1].grupo, 'Sueldos');
    assert.deepEqual(cfg.ignoradas, ['a|b']);
    const invalido = input => assert.throws(() => A.validarConfiguracion(input), e => e.status === 400);
    invalido({ reglas: 'x' });
    invalido({ reglas: [{ categoria: '', grupo: 'X' }] });
    invalido({ reglas: [{ categoria: 'A', grupo: '' }] });
    invalido({ reglas: [{ categoria: 'A', grupo: 'X', origen: 'OTRO' }] });
    invalido({ reglas: [{ categoria: 'A', grupo: 'X'.repeat(61) }] });
    invalido({ reglas: [{ categoria: 'A', grupo: { a: 1 } }] });
    invalido({ reglas: Array.from({ length: 501 }, (_, i) => ({ categoria: `C${i}`, grupo: 'X' })) });
    invalido({ ignoradas: [1] });
});

test('filas nulas, en cero o con estado desconocido no rompen el reporte', () => {
    const base = A.construirBase([
        { Estado: '1.Ingresos Caja', Categoria: 'Caja', Razon: 'Venta', Monto: null },
        { Estado: '2.Ingresos Banco', Categoria: 'Banco', Razon: 'Venta', Monto: 100 },
        { Estado: '3.Egreso Caja', Categoria: 'Hielo', Razon: 'Hielo', Monto: -40 },
        { Estado: '3.Egreso Caja', Categoria: 'hielo ', Razon: 'HIELO', Monto: -10 },
        { Estado: '9.Otro', Categoria: 'X', Razon: 'Y', Monto: 5 }
    ]);
    assert.equal(base.length, 2);
    assert.equal(base.descartadas, 1);
    const r = A.aplicarAgrupacion(base, { modo: 'automatica' });
    assert.equal(r.kpis.egresos.total, 50);
    assert.equal(r.kpis.resultado, 50);
    assert.equal(r.kpis.cobertura, 200);
    const vacio = A.aplicarAgrupacion([], { modo: 'esquema', reglas: [] });
    assert.equal(vacio.kpis.cobertura, null);
    assert.equal(vacio.kpis.superavit, true);
});
