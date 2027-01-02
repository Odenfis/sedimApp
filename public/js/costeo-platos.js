// ==========================================
//  COSTEO DE PLATOS › COSTO VS VENTA
//  Vista independiente: usa /api/costeo/* y comparte con script.js solo showView y pedirReingreso.
// ==========================================
(function () {
    'use strict';

    const PAGINA = 48;
    const CP = {
        iniciado: false, report: null, aplicados: null, seq: 0,
        filtroEstado: 'todos', modo: 'grid', pagina: 1, tab: 'carta',
        charts: {}, ficha: null, fichaCambio: false, simulador: null
    };

    // ---------- utilidades ----------
    const $ = id => document.getElementById(id);
    const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const nf2 = new Intl.NumberFormat('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const nf0 = new Intl.NumberFormat('es-PE', { maximumFractionDigits: 0 });
    const soles = v => (v === null || v === undefined || Number.isNaN(Number(v)) ? '—' : `S/ ${nf2.format(Number(v))}`);
    const pct = v => (v === null || v === undefined || Number.isNaN(Number(v)) ? '—' : `${nf2.format(Number(v))} %`);
    const entero = v => (v === null || v === undefined ? '—' : nf0.format(Number(v)));
    const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

    function hoyIso() {
        const d = new Date();
        return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    }
    function fechaPe(iso) { const [y, m, d] = String(iso || '').split('-'); return y ? `${d}/${m}/${y}` : '—'; }

    // "10.5 %" o "10.5 % hasta el 31/12/2026 y 15 % desde el 01/01/2027" si el período cruza un cambio de tasa.
    function textoIgv(tasas = []) {
        if (tasas.length < 2) return tasas.length ? `${tasas[0].pct} %` : '—';
        return tasas.map((t, i) => (i === 0 ? `${t.pct} % hasta el ${fechaPe(t.hasta)}` : `${t.pct} % desde el ${fechaPe(t.desde)}`)).join(', ').replace(/, (?=[^,]*$)/, ' y ');
    }

    async function cpFetch(url, opciones = {}, reintento = true) {
        const res = await fetch(url, opciones);
        if (res.status === 401 && reintento && typeof pedirReingreso === 'function') {
            if (await pedirReingreso()) return cpFetch(url, opciones, false);
        }
        return res;
    }
    async function cpJson(url, body, metodo = 'POST') {
        const res = await cpFetch(url, { method: metodo, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) { const e = new Error(data.message || 'No se pudo completar la operación.'); e.status = res.status; throw e; }
        return data;
    }

    // Animación de contadores (respeta "reducir movimiento").
    const reducido = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    function animarNumero(el, destino, formato, ms = 900) {
        if (destino === null || destino === undefined || reducido()) { el.textContent = formato(destino); return; }
        const t0 = performance.now();
        const paso = t => {
            const k = Math.min(1, (t - t0) / ms);
            const e = 1 - Math.pow(1 - k, 3);
            el.textContent = formato(destino * e);
            if (k < 1) requestAnimationFrame(paso);
        };
        requestAnimationFrame(paso);
    }

    // ---------- íconos ----------
    const ICONOS_LINEA = [
        [/MARIN|PESCAD|MARISC|CEBICH/, 'fa-fish'], [/CARNE|POLLO|LOMO|CHULET/, 'fa-drumstick-bite'],
        [/LICOR|COCTEL|VINO|CERVEZ/, 'fa-martini-glass-citrus'], [/BEBID|REFRESC|GASEOS|JUGO/, 'fa-glass-water'],
        [/POSTRE|HELAD|DULCE/, 'fa-ice-cream'], [/DESAYUN|CAFE/, 'fa-mug-hot'], [/ENTRAD|PIQUEO/, 'fa-cheese'],
        [/PROMO/, 'fa-tags'], [/PASTA|TALLAR|FETUC|ARROZ/, 'fa-bowl-rice'], [/DESCART/, 'fa-box-open']
    ];
    const ICONOS_INSUMO = [
        [/LANGOST|CAMARON|LANGOSTIN/, 'fa-shrimp'], [/PESCAD|PULPO|CALAMAR|CONCHA|MARISC|FILETE|CHITA|LENGUADO|CORVINA|MERO|TRAMBOYO|JUREL|ROBALO|ATUN|CEBICHE|TRANSPARENTE/, 'fa-fish'],
        [/POLLO|PECHUGA|GALLINA|CARNE|LOMO|RES\b|CERDO|CHANCHO|CABRITO|CHULETA|TOCINO|JAMON/, 'fa-drumstick-bite'],
        [/ARROZ/, 'fa-bowl-rice'], [/HUEVO/, 'fa-egg'], [/QUESO|LECHE|CREMA|MANTEQ/, 'fa-cheese'],
        [/LIMON|NARANJA|MARACUY|PIÑA|PINA|FRUTA|MANGO|FRESA/, 'fa-lemon'], [/AJI|ROCOTO|PIMIENT/, 'fa-pepper-hot'],
        [/ZANAHOR|CEBOLL|TOMATE|LECHUG|VERDUR|CULANTRO|PEREJIL|APIO|CHOCLO|CAMOTE|YUCA|PAPA/, 'fa-carrot'],
        [/ACEITE|VINAGRE|SALSA|SILLAO|MAYONES|KETCHUP/, 'fa-bottle-droplet'], [/HARINA|PAN\b|FIDEO|TALLARIN|TRIGO/, 'fa-wheat-awn'],
        [/SAL\b|AZUCAR|PIMIENTA|COMINO|AJO|AJINOMOTO|CONDIMENT/, 'fa-mortar-pestle'],
        [/GIN|RON|VODKA|PISCO|WHISKY|LICOR|VINO|CERVEZ|TEQUILA/, 'fa-wine-bottle'], [/AGUA|GASEOS|TONICA|JUGO|REFRESC/, 'fa-glass-water'],
        [/CAFE|CAPSULA|TE\b|INFUSION/, 'fa-mug-hot'], [/TAPER|DESCART|BOLSA|ENVASE|VASO/, 'fa-box-open'], [/HIELO/, 'fa-cubes']
    ];
    const ICONOS_EXTRA = [
        ['fa-bottle-droplet', 'Aceite'], ['fa-fire-flame-simple', 'Gas'], ['fa-box-open', 'Empaque'], ['fa-leaf', 'Guarnición'],
        ['fa-mortar-pestle', 'Condimentos'], ['fa-recycle', 'Merma'], ['fa-bolt', 'Energía'], ['fa-hand-holding-dollar', 'Otro']
    ];
    function iconoPor(lista, texto, defecto) {
        const t = String(texto || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
        const hit = lista.find(([re]) => re.test(t));
        return hit ? hit[1] : defecto;
    }
    const iconoPlato = p => iconoPor(ICONOS_LINEA, `${p.linea} ${p.clase} ${p.nombre}`, 'fa-bowl-food');
    const iconoInsumo = nombre => iconoPor(ICONOS_INSUMO, nombre, 'fa-seedling');

    const estadoInfo = clave => (CP.report?.estados || {})[clave] || { etiqueta: clave, color: '#64748B' };
    const cuadranteInfo = clave => (CP.report?.cuadrantes || {})[clave] || null;
    const avisoInfo = clave => (CP.report?.avisos || CP.ficha?.avisos || {})[clave] || { nivel: 'info', texto: clave };

    // ---------- inicialización ----------
    async function cargarEmpresas() {
        const select = $('cp-empresa');
        try {
            const res = await fetch('/api/empresas-permitidas');
            if (!res.ok) return;
            const empresas = await res.json();
            (empresas || []).filter(e => e.tabla200_numero !== null && e.tabla200_numero !== undefined)
                .sort((a, b) => Number(a.tabla200_numero) - Number(b.tabla200_numero))
                .forEach(e => select.add(new Option(e.nombre_visible || e.nombre_ventas, String(e.tabla200_numero))));
        } catch (e) { console.error('Costo VS Venta: no se pudieron cargar las empresas', e); }
    }

    async function inicializar() {
        if (!CP.iniciado) {
            CP.iniciado = true;
            const hoy = new Date();
            const ini = new Date(hoy.getFullYear(), hoy.getMonth() - 1, 1);
            const fin = new Date(hoy.getFullYear(), hoy.getMonth(), 0);
            const iso = d => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
            $('cp-desde').value = iso(ini);
            $('cp-hasta').value = iso(fin);
            $('cp-desde').min = '2025-01-01';
            $('cp-hasta').max = hoyIso();
            ['cp-empresa', 'cp-desde', 'cp-hasta', 'cp-costo-base'].forEach(id => $(id).addEventListener('change', marcarPendiente));
            $('cp-costo-base').addEventListener('change', () => { if (CP.report) cpGenerar(); });
            let t = null;
            $('cp-buscar').addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { CP.pagina = 1; renderCarta(); }, 220); });
            ['cp-linea', 'cp-orden', 'cp-solo-vendidos'].forEach(id => $(id).addEventListener('change', () => { CP.pagina = 1; renderCarta(); }));
            $('cp-ver-mas').addEventListener('click', () => { CP.pagina += 1; renderCarta(true); });
            document.querySelectorAll('[data-cp-modo]').forEach(b => b.addEventListener('click', () => {
                CP.modo = b.dataset.cpModo;
                document.querySelectorAll('[data-cp-modo]').forEach(x => x.classList.toggle('active', x === b));
                renderCarta();
            }));
            document.querySelectorAll('[data-cp-tab]').forEach(b => b.addEventListener('click', () => cambiarTab(b.dataset.cpTab)));
            $('cp-form-param').addEventListener('submit', guardarParametros);
            $('cp-modal-param').addEventListener('click', e => { if (e.target.id === 'cp-modal-param') cpCerrarParametros(); });
            document.addEventListener('keydown', e => {
                if (e.key !== 'Escape') return;
                if ($('cp-drawer').classList.contains('open')) cpCerrarFicha();
                else if ($('cp-modal-param').style.display === 'block') cpCerrarParametros();
            });
            new MutationObserver(() => { if (CP.report) renderGraficos(); })
                .observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
            await cargarEmpresas();
        }
        if (!$('cp-empresa').value) {
            estado('info', 'fa-building', 'Sin empresas asignadas', 'Solicite al administrador que le asigne una empresa.');
            return;
        }
        if (!CP.report) await cpGenerar();
    }

    function filtros() {
        return { empresa: $('cp-empresa').value, fechaInicio: $('cp-desde').value, fechaFin: $('cp-hasta').value, costoBase: $('cp-costo-base').value };
    }
    function marcarPendiente() {
        if (!CP.aplicados) return;
        const f = filtros();
        const cambio = ['empresa', 'fechaInicio', 'fechaFin', 'costoBase'].some(k => f[k] !== CP.aplicados[k]);
        $('cp-btn-generar').classList.toggle('er-pending', cambio);
    }

    function estado(tono, icono, titulo, detalle = '') {
        const box = $('cp-status');
        box.replaceChildren();
        if (!tono) { box.hidden = true; return; }
        box.className = `er-status er-status-${tono}`;
        box.innerHTML = `<i class="fas ${esc(icono)} ${tono === 'loading' ? 'fa-spin' : ''}" aria-hidden="true"></i><div><strong>${esc(titulo)}</strong>${detalle ? `<p>${esc(detalle)}</p>` : ''}</div>`;
        box.hidden = false;
    }

    // ---------- generar ----------
    async function cpGenerar(silencioso = false) {
        const f = filtros();
        if (!f.empresa) { alert('Seleccione una empresa.'); return; }
        if (!f.fechaInicio || !f.fechaFin) { alert('Seleccione el rango de fechas.'); return; }
        if (f.fechaInicio > f.fechaFin) { alert('La fecha inicial no puede ser mayor que la final.'); return; }
        const empresaNombre = $('cp-empresa').selectedOptions[0]?.textContent || '';
        const seq = ++CP.seq;
        const btn = $('cp-btn-generar');
        const original = '<i class="fas fa-play"></i> Generar';
        btn.disabled = true;
        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Calculando...';
        ['cp-btn-excel', 'cp-btn-pdf', 'cp-btn-param'].forEach(id => { $(id).disabled = true; });
        $('cp-hero-empresa').textContent = empresaNombre;
        $('cp-hero-periodo').textContent = `${fechaPe(f.fechaInicio)} al ${fechaPe(f.fechaFin)}`;
        $('cp-hero-base').textContent = f.costoBase === 'ultimo' ? 'Último costo' : 'Costo promedio';
        if (!silencioso) estado('loading', 'fa-circle-notch', 'Costeando recetas y cruzando con las ventas…', `${empresaNombre} · ${fechaPe(f.fechaInicio)} al ${fechaPe(f.fechaFin)}`);
        try {
            const data = await cpJson('/api/costeo/costo-venta', f);
            if (seq !== CP.seq) return;
            CP.report = data;
            CP.aplicados = f;
            btn.classList.remove('er-pending');
            estado(null);
            render();
            ['cp-btn-excel', 'cp-btn-pdf', 'cp-btn-param'].forEach(id => { $(id).disabled = false; });
        } catch (e) {
            if (seq !== CP.seq) return;
            CP.report = null;
            $('cp-content').hidden = true;
            $('cp-hero-badge').hidden = true;
            estado(e.status === 403 ? 'warning' : 'error', e.status === 403 ? 'fa-lock' : 'fa-triangle-exclamation',
                e.status === 403 ? 'Sin acceso' : 'No se pudo generar el estudio', e.message);
        } finally {
            if (seq === CP.seq) { btn.disabled = false; btn.innerHTML = original; }
        }
    }

    // ---------- render principal ----------
    function render() {
        const r = CP.report;
        $('cp-content').hidden = false;
        $('cp-hero-objetivo').textContent = pct(r.parametros.foodCostObjetivo);
        const badge = $('cp-hero-badge');
        const fc = r.resumen.foodCostPonderado;
        if (fc !== null) {
            const ok = fc <= r.parametros.foodCostObjetivo;
            badge.className = `er-hero-badge ${ok ? 'is-profit' : 'is-loss'}`;
            badge.innerHTML = `<i class="fas ${ok ? 'fa-circle-check' : 'fa-circle-exclamation'}" aria-hidden="true"></i><span>Food cost ponderado</span><strong>${esc(pct(fc))}</strong>`;
            badge.hidden = false;
        } else badge.hidden = true;
        renderAlerta();
        renderKpis();
        const linea = $('cp-linea');
        const previa = linea.value;
        linea.replaceChildren(new Option('Todas las líneas', ''));
        r.lineas.forEach(l => linea.add(new Option(l, l)));
        if (r.lineas.includes(previa)) linea.value = previa;
        renderChips();
        CP.pagina = 1;
        renderCarta();
        renderGraficos();
    }

    function renderAlerta() {
        const r = CP.report;
        const box = $('cp-alert');
        const partes = [];
        if (r.tablasDisponibles === false) {
            partes.push('<p><i class="fas fa-database"></i> Las tablas del estudio no existen todavía: ejecute <code>sql/setup_costeo_platos.sql</code> para guardar costos personalizados y parámetros.</p>');
        }
        if (r.insumosAtipicos?.length) {
            const items = r.insumosAtipicos.slice(0, 6).map(i =>
                `<li><strong>${esc(i.nombre)}</strong> <small>(${esc(i.codPro)})</small>: costo promedio ${esc(soles(i.costo))} · último costo ${esc(soles(i.cosReal))} · afecta a ${esc(i.platosVendidosAfectados)} platos vendidos (${esc(i.platosAfectados)} en total)</li>`).join('');
            const accion = r.filtros.costoBase === 'promedio'
                ? '<button type="button" class="btn-save cp-btn-ghost" id="cp-usar-ultimo"><i class="fas fa-arrows-rotate"></i> Ver con último costo</button>' : '';
            partes.push(`<div class="cp-alert-head"><i class="fas fa-triangle-exclamation"></i><div><strong>${r.insumosAtipicos.length} insumo(s) con costo atípico</strong><p>El costo promedio y el último costo difieren más de 10 veces. Revise su costo en Productos: distorsiona el costo de los platos que lo usan.</p></div>${accion}</div><ul>${items}</ul>`);
        }
        box.innerHTML = partes.join('');
        box.hidden = !partes.length;
        const b = $('cp-usar-ultimo');
        if (b) b.addEventListener('click', () => { $('cp-costo-base').value = 'ultimo'; cpGenerar(); });
    }

    function renderKpis() {
        const r = CP.report.resumen;
        const p = CP.report.parametros;
        const fc = r.foodCostPonderado;
        const tonoFc = fc === null ? 'navy' : fc <= p.foodCostObjetivo ? 'green' : fc <= p.foodCostAlerta ? 'amber' : 'red';
        const kpis = [
            { id: 'venta', icono: 'fa-cash-register', tono: 'blue', label: 'Venta neta (sin IGV)', valor: r.ventaNeta, fmt: soles, sub: `${entero(r.unidades)} unidades · ${entero(r.platosVendidos)} platos · IGV ${textoIgv(CP.report.filtros.tasasIgv)}` },
            { id: 'costo', icono: 'fa-basket-shopping', tono: 'amber', label: 'Costo teórico vendido', valor: r.costoTotal, fmt: soles, sub: `Cobertura de costo: ${pct(r.coberturaCostoPct)} de la venta` },
            { id: 'contrib', icono: 'fa-sack-dollar', tono: r.contribucion < 0 ? 'red' : 'green', label: 'Contribución', valor: r.contribucion, fmt: soles, sub: `Margen ponderado ${pct(r.margenPonderado)}` },
            { id: 'fc', icono: 'fa-gauge-high', tono: tonoFc, label: 'Food cost ponderado', valor: fc, fmt: pct, sub: `Objetivo ${pct(p.foodCostObjetivo)} · alerta ${pct(p.foodCostAlerta)}`, gauge: fc },
            { id: 'riesgo', icono: 'fa-fire', tono: r.platosPerdida ? 'red' : 'navy', label: 'Platos en riesgo', valor: r.platosPerdida + r.platosCriticos, fmt: entero, sub: `${entero(r.platosPerdida)} en pérdida · ${entero(r.platosCriticos)} críticos · ${entero(r.vendidosSinReceta)} vendidos sin receta` },
            { id: 'estrella', icono: 'fa-star', tono: 'gold', label: 'Plato estrella', texto: r.platoEstrella ? r.platoEstrella.nombre : '—', sub: r.platoEstrella ? `Aporta ${soles(r.platoEstrella.contribucion)}` : 'Sin datos suficientes', cod: r.platoEstrella?.codPro }
        ];
        const cont = $('cp-kpis');
        cont.innerHTML = kpis.map((k, i) => `
            <article class="cp-kpi cp-tone-${k.tono}" style="--i:${i}" ${k.cod ? `data-cod="${esc(k.cod)}" tabindex="0" role="button" aria-label="Ver ficha de ${esc(k.texto)}"` : ''}>
                <div class="cp-kpi-icon" aria-hidden="true"><i class="fas ${k.icono}"></i></div>
                <div class="cp-kpi-body">
                    <span class="cp-kpi-label">${esc(k.label)}</span>
                    <strong data-kpi="${k.id}">${k.texto !== undefined ? esc(k.texto) : '—'}</strong>
                    <small>${esc(k.sub)}</small>
                </div>
                ${k.gauge !== undefined ? `<svg class="cp-ring" viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="15.9" class="cp-ring-bg"></circle><circle cx="18" cy="18" r="15.9" class="cp-ring-fg" data-ring="${Math.max(0, Math.min(100, Number(k.gauge) || 0))}"></circle></svg>` : ''}
            </article>`).join('');
        kpis.forEach(k => { if (k.texto === undefined) animarNumero(cont.querySelector(`[data-kpi="${k.id}"]`), k.valor, k.fmt); });
        requestAnimationFrame(() => cont.querySelectorAll('[data-ring]').forEach(c => { c.style.strokeDasharray = `${c.dataset.ring} 100`; }));
        cont.querySelectorAll('[data-cod]').forEach(el => {
            el.addEventListener('click', () => cpAbrirFicha(el.dataset.cod));
            el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); cpAbrirFicha(el.dataset.cod); } });
        });
    }

    function renderChips() {
        const r = CP.report.resumen;
        const chips = [
            ['todos', 'Todos', null, 'fa-layer-group'], ['perdida', 'Pérdida', r.platosPerdida, 'fa-skull-crossbones'],
            ['critico', 'Crítico', r.platosCriticos, 'fa-fire'], ['atencion', 'Atención', r.platosAtencion, 'fa-eye'],
            ['saludable', 'Saludable', r.platosSaludables, 'fa-heart-pulse'], ['sin_costo', 'Sin costo', r.platosSinCosto, 'fa-circle-question']
        ];
        $('cp-chips').innerHTML = chips.map(([k, t, n, ic]) =>
            `<button type="button" class="cp-chip cp-chip-${k} ${CP.filtroEstado === k ? 'active' : ''}" data-estado="${k}" aria-pressed="${CP.filtroEstado === k}"><i class="fas ${ic}" aria-hidden="true"></i> ${t}${n !== null ? ` <b>${entero(n)}</b>` : ''}</button>`).join('');
        $('cp-chips').querySelectorAll('[data-estado]').forEach(b => b.addEventListener('click', () => {
            CP.filtroEstado = b.dataset.estado; CP.pagina = 1; renderChips(); renderCarta();
        }));
    }

    function platosFiltrados() {
        const q = $('cp-buscar').value.trim().toUpperCase();
        const linea = $('cp-linea').value;
        const solo = $('cp-solo-vendidos').checked;
        const orden = $('cp-orden').value;
        let lista = CP.report.platos.filter(p =>
            (!solo || p.unidades > 0) && (!linea || p.linea === linea) &&
            (CP.filtroEstado === 'todos' || p.estado === CP.filtroEstado) &&
            (!q || p.nombre.toUpperCase().includes(q) || p.codPro.includes(q)));
        const nulo = (v, d) => (v === null || v === undefined ? d : v);
        const cmp = {
            venta: (a, b) => b.ventaNeta - a.ventaNeta,
            contribucion: (a, b) => b.contribucion - a.contribucion,
            foodcost: (a, b) => nulo(b.foodCostPct, -1) - nulo(a.foodCostPct, -1),
            margen: (a, b) => nulo(a.margenPct, 1e9) - nulo(b.margenPct, 1e9),
            nombre: (a, b) => a.nombre.localeCompare(b.nombre, 'es')
        }[orden];
        lista = [...lista].sort((a, b) => cmp(a, b) || a.nombre.localeCompare(b.nombre, 'es'));
        return lista;
    }

    function barraCostoMargen(p) {
        if (!(p.precioNeto > 0) || !(p.costo > 0)) return '<div class="cp-bar cp-bar-empty"><span>Sin costo o precio para comparar</span></div>';
        const c = Math.min(100, p.costo / p.precioNeto * 100);
        const obj = CP.report.parametros.foodCostObjetivo;
        return `<div class="cp-bar" title="Costo ${esc(soles(p.costo))} de ${esc(soles(p.precioNeto))}">
            <span class="cp-bar-cost cp-st-${p.estado}" style="--w:${c.toFixed(1)}%"></span>
            <span class="cp-bar-target" style="left:${obj}%" title="Objetivo ${obj} %"></span>
        </div>
        <div class="cp-bar-legend"><span><i class="fas fa-circle cp-st-txt-${p.estado}"></i> Costo ${esc(pct(p.foodCostPct))}</span><span>Margen ${esc(pct(p.margenPct))}</span></div>`;
    }

    function tarjeta(p, i) {
        const est = estadoInfo(p.estado);
        const cua = p.cuadrante ? cuadranteInfo(p.cuadrante) : null;
        const warnings = p.avisos.filter(a => avisoInfo(a).nivel === 'warning').length;
        return `<article class="cp-dish cp-dish-${p.estado}" style="--i:${i % PAGINA}" data-cod="${esc(p.codPro)}" tabindex="0" role="button" aria-label="Ver ficha de ${esc(p.nombre)}">
            <header>
                <div class="cp-dish-icon" aria-hidden="true"><i class="fas ${iconoPlato(p)}"></i></div>
                <div class="cp-dish-name"><h4>${esc(p.nombre)}</h4><small>${esc(p.codPro)} · ${esc(p.linea)}</small></div>
                <span class="cp-badge cp-badge-${p.estado}">${esc(est.etiqueta)}</span>
            </header>
            <div class="cp-dish-prices">
                <div><small>Costo</small><strong>${esc(soles(p.costo))}</strong></div>
                <i class="fas fa-arrow-right-long" aria-hidden="true"></i>
                <div><small>Precio neto</small><strong>${esc(soles(p.precioNeto))}</strong></div>
                <div class="cp-dish-margin ${p.margenUnitario < 0 ? 'neg' : ''}"><small>Gana</small><strong>${esc(soles(p.margenUnitario))}</strong></div>
            </div>
            ${barraCostoMargen(p)}
            <footer>
                <span title="Unidades vendidas"><i class="fas fa-receipt" aria-hidden="true"></i> ${esc(entero(p.unidades))}</span>
                <span title="Contribución en el período" class="${p.contribucion < 0 ? 'neg' : ''}"><i class="fas fa-coins" aria-hidden="true"></i> ${esc(soles(p.contribucion))}</span>
                ${cua ? `<span class="cp-quad-tag" style="--q:${cua.color}" title="${esc(cua.descripcion)}"><i class="fas ${cua.icono}" aria-hidden="true"></i> ${esc(cua.etiqueta)}</span>` : ''}
                ${warnings ? `<span class="cp-warn" title="${warnings} aviso(s) en la receta"><i class="fas fa-triangle-exclamation" aria-hidden="true"></i> ${warnings}</span>` : ''}
            </footer>
        </article>`;
    }

    function renderCarta(agregar = false) {
        const lista = platosFiltrados();
        const visibles = lista.slice(0, CP.pagina * PAGINA);
        const grid = $('cp-grid');
        const tabla = $('cp-table-wrap');
        $('cp-empty').hidden = lista.length > 0;
        if (CP.modo === 'grid') {
            tabla.hidden = true; grid.hidden = false;
            if (agregar) {
                const desde = (CP.pagina - 1) * PAGINA;
                grid.insertAdjacentHTML('beforeend', visibles.slice(desde).map((p, i) => tarjeta(p, i)).join(''));
            } else grid.innerHTML = visibles.map(tarjeta).join('');
        } else {
            grid.hidden = true; tabla.hidden = false;
            $('cp-table-body').innerHTML = visibles.map(p => `<tr data-cod="${esc(p.codPro)}" tabindex="0">
                <td><i class="fas ${iconoPlato(p)} cp-ico-muted" aria-hidden="true"></i> <strong>${esc(p.nombre)}</strong><br><small>${esc(p.codPro)} · ${esc(p.linea)}</small></td>
                <td>${esc(soles(p.costo))}</td><td>${esc(soles(p.precioNeto))}</td>
                <td class="${p.margenUnitario < 0 ? 'neg' : ''}">${esc(soles(p.margenUnitario))}<br><small>${esc(pct(p.margenPct))}</small></td>
                <td>${esc(pct(p.foodCostPct))}</td><td>${esc(entero(p.unidades))}</td><td>${esc(soles(p.ventaNeta))}</td>
                <td class="${p.contribucion < 0 ? 'neg' : ''}">${esc(soles(p.contribucion))}</td>
                <td><span class="cp-badge cp-badge-${p.estado}">${esc(estadoInfo(p.estado).etiqueta)}</span></td></tr>`).join('');
        }
        const cont = CP.modo === 'grid' ? grid : $('cp-table-body');
        cont.querySelectorAll('[data-cod]').forEach(el => {
            if (el.dataset.bound) return;
            el.dataset.bound = '1';
            el.addEventListener('click', () => cpAbrirFicha(el.dataset.cod));
            el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); cpAbrirFicha(el.dataset.cod); } });
        });
        $('cp-ver-mas').hidden = visibles.length >= lista.length;
        $('cp-contador').textContent = lista.length ? `Mostrando ${entero(visibles.length)} de ${entero(lista.length)} platos` : '';
    }

    function cambiarTab(tab) {
        CP.tab = tab;
        document.querySelectorAll('[data-cp-tab]').forEach(b => {
            const on = b.dataset.cpTab === tab;
            b.classList.toggle('active', on);
            b.setAttribute('aria-selected', String(on));
        });
        ['carta', 'menu', 'ranking'].forEach(t => { $(`cp-panel-${t}`).hidden = t !== tab; });
        if (tab !== 'carta') renderGraficos();
    }

    // ---------- ingeniería de menú y ranking ----------
    function destruir(nombre) { if (CP.charts[nombre]) { CP.charts[nombre].destroy(); delete CP.charts[nombre]; } }

    function renderGraficos() {
        if (!CP.report || typeof Chart === 'undefined') return;
        renderCuadrantes();
        renderRanking();
        if (CP.tab === 'menu') renderMatriz();
    }

    function renderCuadrantes() {
        const r = CP.report;
        const orden = ['estrella', 'rompecabezas', 'caballo', 'perro'];
        $('cp-quadrants').innerHTML = orden.map(k => {
            const q = r.cuadrantes[k];
            const platos = r.platos.filter(p => p.cuadrante === k).sort((a, b) => b.contribucion - a.contribucion);
            const contrib = platos.reduce((s, p) => s + p.contribucion, 0);
            return `<article class="cp-quad" style="--q:${q.color}">
                <header><i class="fas ${q.icono}" aria-hidden="true"></i><div><h4>${esc(q.etiqueta)}</h4><small>${esc(q.descripcion)}</small></div><b>${entero(platos.length)}</b></header>
                <p>Contribución: <strong>${esc(soles(contrib))}</strong></p>
                <ul>${platos.slice(0, 4).map(p => `<li><button type="button" data-cod="${esc(p.codPro)}">${esc(p.nombre)}</button><span>${esc(soles(p.contribucion))}</span></li>`).join('') || '<li><span>Sin platos</span></li>'}</ul>
            </article>`;
        }).join('');
        $('cp-quadrants').querySelectorAll('[data-cod]').forEach(b => b.addEventListener('click', () => cpAbrirFicha(b.dataset.cod)));
        const res = r.resumen;
        $('cp-menu-sub').textContent = res.margenPromedio === null
            ? 'No hay platos vendidos con costo para clasificar.'
            : `Línea vertical: popularidad mínima (${pct(res.umbralPopularidad)} del mix). Línea horizontal: margen promedio ponderado (${soles(res.margenPromedio)} por plato).`;
    }

    function renderMatriz() {
        destruir('menu');
        const r = CP.report;
        const puntos = r.platos.filter(p => p.cuadrante);
        if (!puntos.length) return;
        const texto = css('--text-color') || '#1F2D4F';
        const grilla = css('--border-color') || '#E3E8F1';
        const umbral = r.resumen.umbralPopularidad;
        const margen = r.resumen.margenPromedio;
        const lineas = {
            id: 'cpLineas',
            afterDatasetsDraw(chart) {
                const { ctx, chartArea: a, scales: { x, y } } = chart;
                ctx.save();
                ctx.setLineDash([6, 5]); ctx.lineWidth = 1.5; ctx.strokeStyle = texto; ctx.globalAlpha = 0.55;
                const px = x.getPixelForValue(umbral); const py = y.getPixelForValue(margen);
                ctx.beginPath(); ctx.moveTo(px, a.top); ctx.lineTo(px, a.bottom); ctx.stroke();
                ctx.beginPath(); ctx.moveTo(a.left, py); ctx.lineTo(a.right, py); ctx.stroke();
                ctx.restore();
            }
        };
        const ds = Object.values(r.cuadrantes).map(q => ({
            label: q.etiqueta, backgroundColor: `${q.color}CC`, borderColor: q.color, pointRadius: 6, pointHoverRadius: 9,
            data: puntos.filter(p => p.cuadrante === q.clave).map(p => ({ x: p.mixPct, y: p.margenRealUnitario, p }))
        }));
        CP.charts.menu = new Chart($('cp-chart-menu'), {
            type: 'scatter', data: { datasets: ds }, plugins: [lineas],
            options: {
                responsive: true, maintainAspectRatio: false, animation: { duration: reducido() ? 0 : 900, easing: 'easeOutBack' },
                scales: {
                    x: { type: 'logarithmic', title: { display: true, text: 'Popularidad (% del mix vendido, escala log)', color: texto }, ticks: { color: texto, callback: v => `${v}%` }, grid: { color: grilla } },
                    y: { title: { display: true, text: 'Margen real por plato (S/)', color: texto }, ticks: { color: texto }, grid: { color: grilla } }
                },
                plugins: {
                    datalabels: { display: false },
                    legend: { labels: { color: texto, usePointStyle: true } },
                    tooltip: { callbacks: { label: c => `${c.raw.p.nombre}: ${entero(c.raw.p.unidades)} u · margen ${soles(c.raw.y)} · aporta ${soles(c.raw.p.contribucion)}` } }
                },
                onClick: (e, els) => { if (els[0]) cpAbrirFicha(ds[els[0].datasetIndex].data[els[0].index].p.codPro); },
                onHover: (e, els) => { e.native.target.style.cursor = els.length ? 'pointer' : 'default'; }
            }
        });
    }

    function renderRanking() {
        const r = CP.report;
        const porCod = new Map(r.platos.map(p => [p.codPro, p]));
        const lista = (cods, cont) => {
            const items = cods.map(c => porCod.get(c)).filter(Boolean);
            const max = Math.max(1, ...items.map(p => Math.abs(p.contribucion)));
            $(cont).innerHTML = items.map((p, i) => `<button type="button" class="cp-rank" data-cod="${esc(p.codPro)}" style="--i:${i}">
                <span class="cp-rank-pos">${i + 1}</span><i class="fas ${iconoPlato(p)}" aria-hidden="true"></i>
                <span class="cp-rank-name">${esc(p.nombre)}<small>${esc(entero(p.unidades))} u · food cost ${esc(pct(p.foodCostPct))}</small></span>
                <span class="cp-rank-bar"><span class="${p.contribucion < 0 ? 'neg' : ''}" style="--w:${(Math.abs(p.contribucion) / max * 100).toFixed(1)}%"></span></span>
                <strong class="${p.contribucion < 0 ? 'neg' : ''}">${esc(soles(p.contribucion))}</strong></button>`).join('') || '<p class="cp-help">Sin datos.</p>';
            $(cont).querySelectorAll('[data-cod]').forEach(b => b.addEventListener('click', () => cpAbrirFicha(b.dataset.cod)));
        };
        lista(r.top, 'cp-rank-top');
        lista(r.bottom, 'cp-rank-bottom');
    }

    // ---------- ficha del plato ----------
    async function cpAbrirFicha(codPro) {
        if (!CP.aplicados) return;
        const drawer = $('cp-drawer');
        const base = CP.report?.platos.find(p => p.codPro === codPro);
        $('cp-ficha-codigo').textContent = codPro;
        $('cp-ficha-nombre').textContent = base?.nombre || 'Plato';
        $('cp-ficha-linea').textContent = base ? `${base.linea} · ${base.clase}` : '';
        $('cp-ficha-icono').innerHTML = `<i class="fas ${base ? iconoPlato(base) : 'fa-bowl-food'}"></i>`;
        $('cp-ficha-estado').textContent = '';
        $('cp-ficha-estado').className = 'cp-badge';
        $('cp-drawer-body').innerHTML = '<div class="cp-loading"><i class="fas fa-circle-notch fa-spin"></i> Cargando receta y ventas…</div>';
        $('cp-drawer-backdrop').hidden = false;
        drawer.classList.add('open');
        drawer.setAttribute('aria-hidden', 'false');
        CP.ultimoFoco = document.activeElement;
        setTimeout(() => drawer.querySelector('.cp-drawer-close')?.focus(), 50);
        await cargarFicha(codPro);
    }

    async function cargarFicha(codPro) {
        try {
            const d = await cpJson('/api/costeo/costo-venta/plato', { ...CP.aplicados, codpro: codPro });
            CP.ficha = d;
            renderFicha();
        } catch (e) {
            $('cp-drawer-body').innerHTML = `<div class="cp-loading cp-error"><i class="fas fa-triangle-exclamation"></i> ${esc(e.message)}</div>`;
        }
    }

    function cpCerrarFicha() {
        const drawer = $('cp-drawer');
        drawer.classList.remove('open');
        drawer.setAttribute('aria-hidden', 'true');
        $('cp-drawer-backdrop').hidden = true;
        destruir('tendencia');
        CP.ultimoFoco?.focus?.();
        if (CP.fichaCambio) { CP.fichaCambio = false; cpGenerar(true); }
    }

    function filaReceta(l, nivel = 0) {
        const warns = l.avisos.filter(a => avisoInfo(a).nivel === 'warning');
        const infos = l.avisos.filter(a => avisoInfo(a).nivel !== 'warning');
        const tip = l.avisos.map(a => avisoInfo(a).texto).join(' ');
        const total = CP.ficha.plato.costoReceta || 1;
        const peso = Math.max(0, Math.min(100, l.costo / total * 100));
        return `<li class="cp-ing ${l.origen === 'subreceta' ? 'cp-ing-sub' : ''}" style="--lvl:${nivel}">
            <div class="cp-ing-icon" aria-hidden="true"><i class="fas ${l.origen === 'subreceta' ? 'fa-layer-group' : iconoInsumo(l.nombre)}"></i></div>
            <div class="cp-ing-main">
                <div class="cp-ing-top"><strong>${esc(l.nombre)}</strong><span>${esc(soles(l.costo))}</span></div>
                <small>${esc(nf2.format(l.cantidad))} ${esc(l.unidadReceta)} × ${esc(soles(l.costoUnitario))}${l.unidadInsumo && l.unidadInsumo !== l.unidadReceta ? ` <em>(insumo en ${esc(l.unidadInsumo)})</em>` : ''}${l.origen === 'subreceta' ? ' · <em>subreceta</em>' : ''}
                ${warns.length ? `<i class="fas fa-triangle-exclamation cp-warn-ico" title="${esc(tip)}" aria-label="${esc(tip)}"></i>` : infos.length ? `<i class="fas fa-circle-info cp-info-ico" title="${esc(tip)}" aria-label="${esc(tip)}"></i>` : ''}</small>
                ${nivel === 0 ? `<span class="cp-ing-bar"><span style="--w:${peso.toFixed(1)}%"></span></span>` : ''}
            </div>
        </li>${l.subreceta ? l.subreceta.map(s => filaReceta(s, nivel + 1)).join('') : ''}`;
    }

    function renderFicha() {
        const d = CP.ficha;
        const p = d.plato;
        const par = d.parametros;
        const est = estadoInfo(p.estado);
        const ficha = $('cp-ficha-estado');
        ficha.textContent = est.etiqueta;
        ficha.className = `cp-badge cp-badge-${p.estado}`;
        const factor = p.precioNeto > 0 ? p.precioConIgv / p.precioNeto : 1 + d.igvvPct / 100;
        const avisosPlato = [...new Set(p.avisos)].map(a => avisoInfo(a)).filter(a => a.nivel === 'warning');
        const costoPct = p.precioNeto > 0 && p.costo > 0 ? Math.min(100, p.costo / p.precioNeto * 100) : 0;
        const extrasHtml = (p.extrasDetalle || []).map(x => `<li class="cp-extra" data-id="${esc(x.id)}">
                <i class="fas ${esc(x.icono || 'fa-hand-holding-dollar')}" aria-hidden="true"></i>
                <span class="cp-extra-name">${esc(x.concepto)}<small>${x.tipo === 'PCT' ? `${esc(nf2.format(x.valor))} % de la receta` : 'Monto fijo por plato'}</small></span>
                <strong>${esc(soles(x.importe))}</strong>
                <button type="button" class="cp-icon-btn" data-editar="${esc(x.id)}" title="Editar" aria-label="Editar ${esc(x.concepto)}"><i class="fas fa-pen"></i></button>
                <button type="button" class="cp-icon-btn danger" data-borrar="${esc(x.id)}" title="Eliminar" aria-label="Eliminar ${esc(x.concepto)}"><i class="fas fa-trash"></i></button>
            </li>`).join('');

        $('cp-drawer-body').innerHTML = `
            ${avisosPlato.length ? `<div class="cp-ficha-alert"><i class="fas fa-triangle-exclamation"></i><div>${avisosPlato.map(a => `<p>${esc(a.texto)}</p>`).join('')}</div></div>` : ''}
            <section class="cp-plate-hero">
                <div class="cp-plate" style="--c:${costoPct.toFixed(1)}" role="img" aria-label="Del precio neto, ${esc(pct(p.foodCostPct))} es costo y ${esc(pct(p.margenPct))} es margen">
                    <div class="cp-plate-inner"><i class="fas fa-utensils" aria-hidden="true"></i><strong>${esc(pct(p.margenPct))}</strong><small>margen</small></div>
                </div>
                <div class="cp-plate-legend">
                    <p><span class="cp-dot cp-dot-cost"></span> Costo <strong>${esc(soles(p.costo))}</strong> <small>(${esc(pct(p.foodCostPct))})</small></p>
                    <p><span class="cp-dot cp-dot-margin"></span> Margen <strong>${esc(soles(p.margenUnitario))}</strong></p>
                    <p><i class="fas fa-percent" aria-hidden="true"></i> Markup <strong>${esc(pct(p.markupPct))}</strong></p>
                    <p><i class="fas fa-bullseye" aria-hidden="true"></i> Precio sugerido (${esc(pct(par.foodCostObjetivo))} food cost): <strong>${esc(soles(p.precioSugeridoConIgv))}</strong> <small>con IGV</small></p>
                </div>
            </section>

            <div class="cp-vs">
                <section class="cp-side cp-side-cost">
                    <h3><i class="fas fa-basket-shopping" aria-hidden="true"></i> Costo</h3>
                    <ul class="cp-ings">${p.receta.length ? p.receta.map(l => filaReceta(l)).join('') : '<li class="cp-help"><i class="fas fa-circle-info"></i> Este plato no tiene receta. Agregue costos personalizados para estimarlo.</li>'}</ul>
                    <div class="cp-subtotal"><span>Receta (${esc(p.receta.length)} insumos)</span><strong>${esc(soles(p.costoReceta))}</strong></div>
                    <h4><i class="fas fa-wand-magic-sparkles" aria-hidden="true"></i> Costos personalizados</h4>
                    <ul class="cp-extras">${extrasHtml || '<li class="cp-help">Sin costos personalizados. Agregue aceite, gas, empaque u otros detalles que la receta no incluye.</li>'}</ul>
                    <form class="cp-extra-form" id="cp-extra-form" autocomplete="off">
                        <input type="hidden" id="cp-x-id">
                        <div class="cp-extra-icons" role="radiogroup" aria-label="Ícono">${ICONOS_EXTRA.map(([ic, t], i) => `<button type="button" class="${i === 0 ? 'active' : ''}" data-icono="${ic}" data-sugerido="${t}" title="${t}" aria-label="${t}"><i class="fas ${ic}"></i></button>`).join('')}</div>
                        <div class="cp-extra-row">
                            <input type="text" id="cp-x-concepto" maxlength="80" placeholder="Concepto (ej. Aceite de fritura)" required aria-label="Concepto">
                            <select id="cp-x-tipo" aria-label="Tipo de costo"><option value="MONTO">S/ por plato</option><option value="PCT">% de la receta</option></select>
                            <input type="number" id="cp-x-valor" min="0" step="0.01" placeholder="0.00" required aria-label="Valor">
                            <button type="submit" class="btn-save" id="cp-x-guardar"><i class="fas fa-plus"></i> Agregar</button>
                            <button type="button" class="cp-icon-btn" id="cp-x-cancelar" hidden title="Cancelar edición" aria-label="Cancelar edición"><i class="fas fa-xmark"></i></button>
                        </div>
                    </form>
                    ${p.costoIndirecto > 0 ? `<div class="cp-subtotal cp-subtotal-soft"><span>Indirecto general (${esc(pct(par.costoIndirectoPct))})</span><strong>${esc(soles(p.costoIndirecto))}</strong></div>` : ''}
                    <div class="cp-total"><span>Costo total del plato</span><strong>${esc(soles(p.costo))}</strong></div>
                    <p class="cp-help"><i class="fas fa-database"></i> Costo registrado en ERP (referencia): ${esc(soles(p.costoErp))}</p>
                </section>

                <div class="cp-vs-badge" aria-hidden="true">VS</div>

                <section class="cp-side cp-side-sale">
                    <h3><i class="fas fa-cash-register" aria-hidden="true"></i> Venta</h3>
                    <div class="cp-price-tag"><small>Precio de carta (PventaMa)</small><strong>${esc(soles(p.precioConIgv))}</strong><span>${esc(soles(p.precioNeto))} sin IGV</span></div>
                    <dl class="cp-facts">
                        <div><dt>Unidades vendidas</dt><dd>${esc(entero(p.unidades))}</dd></div>
                        <div><dt>Precio real promedio (sin IGV)</dt><dd>${esc(soles(p.precioRealNeto))}${p.descuentoPct > 0.5 ? ` <small class="neg">−${esc(pct(p.descuentoPct))}</small>` : ''}</dd></div>
                        <div><dt>Venta neta</dt><dd>${esc(soles(p.ventaNeta))}</dd></div>
                        <div><dt>Costo de lo vendido</dt><dd>${esc(soles(p.costoTotal))}</dd></div>
                        <div class="cp-fact-strong"><dt>Contribución</dt><dd class="${p.contribucion < 0 ? 'neg' : ''}">${esc(soles(p.contribucion))}</dd></div>
                        ${p.cuadrante ? `<div><dt>Ingeniería de menú</dt><dd><span class="cp-quad-tag" style="--q:${cuadranteInfo(p.cuadrante)?.color}"><i class="fas ${cuadranteInfo(p.cuadrante)?.icono}"></i> ${esc(cuadranteInfo(p.cuadrante)?.etiqueta)}</span> <small>${esc(pct(p.mixPct))} del mix</small></dd></div>` : ''}
                    </dl>
                    ${p.afecto && d.tasasIgv.some(t => t.pct !== d.igvvPct) ? `<p class="cp-help"><i class="fas fa-circle-info"></i> Ventas del período con IGV de ${esc(textoIgv(d.tasasIgv))}. El precio de carta y el simulador usan el IGV actual (${esc(d.igvvPct)} %).</p>` : ''}
                    <h4><i class="fas fa-chart-line" aria-hidden="true"></i> Últimos 12 meses</h4>
                    <div class="cp-trend-stage"><canvas id="cp-chart-tendencia" aria-label="Tendencia mensual de unidades y precio real"></canvas></div>
                </section>
            </div>

            <section class="cp-sim">
                <h3><i class="fas fa-flask" aria-hidden="true"></i> Simulador: ¿y si…?</h3>
                <p class="cp-help">Pruebe un precio o un costo distinto. Es solo una simulación: no cambia nada en el sistema.</p>
                <div class="cp-sim-grid">
                    <label>Precio de carta con IGV <output id="cp-sim-precio-out"></output>
                        <input type="range" id="cp-sim-precio" min="${(p.precioConIgv * 0.5 || 1).toFixed(2)}" max="${(Math.max(p.precioConIgv, p.precioSugeridoConIgv || 0) * 1.5 || 100).toFixed(2)}" step="0.5" value="${p.precioConIgv.toFixed(2)}">
                    </label>
                    <label>Costo adicional por plato (S/) <output id="cp-sim-costo-out"></output>
                        <input type="range" id="cp-sim-costo" min="${(-Math.floor(p.costo * 10) / 10).toFixed(1)}" max="${Math.ceil(Math.max(10, p.costo)).toFixed(1)}" step="0.1" value="0">
                    </label>
                </div>
                <div class="cp-sim-result" id="cp-sim-result"></div>
                <div class="cp-sim-actions">
                    ${p.precioSugeridoConIgv ? `<button type="button" class="btn-save cp-btn-ghost" id="cp-sim-sugerido"><i class="fas fa-bullseye"></i> Probar el precio sugerido</button>` : ''}
                    <button type="button" class="btn-save cp-btn-ghost" id="cp-sim-reset"><i class="fas fa-rotate-left"></i> Restablecer</button>
                </div>
            </section>`;

        // Simulador
        const sp = $('cp-sim-precio');
        const sc = $('cp-sim-costo');
        const simular = () => {
            const precioIgv = Number(sp.value);
            const neto = precioIgv / factor;
            const costo = Math.max(0, p.costo + Number(sc.value));
            const margen = neto - costo;
            const fc = neto > 0 ? costo / neto * 100 : null;
            const contrib = margen * p.unidades;
            const delta = contrib - p.contribucion;
            $('cp-sim-precio-out').textContent = soles(precioIgv);
            $('cp-sim-costo-out').textContent = `${Number(sc.value) >= 0 ? '+' : ''}${nf2.format(Number(sc.value))}`;
            const tono = fc === null ? 'sin_precio' : margen <= 0 ? 'perdida' : fc > par.foodCostAlerta ? 'critico' : fc > par.foodCostObjetivo ? 'atencion' : 'saludable';
            $('cp-sim-result').innerHTML = `
                <div><small>Food cost</small><strong class="cp-st-txt-${tono}">${esc(pct(fc))}</strong></div>
                <div><small>Margen por plato</small><strong class="${margen < 0 ? 'neg' : ''}">${esc(soles(margen))}</strong></div>
                <div><small>Contribución con las mismas ventas</small><strong class="${contrib < 0 ? 'neg' : ''}">${esc(soles(contrib))}</strong></div>
                <div><small>Diferencia</small><strong class="${delta < 0 ? 'neg' : 'pos'}">${delta >= 0 ? '+' : ''}${esc(soles(delta))}</strong></div>`;
        };
        sp.addEventListener('input', simular);
        sc.addEventListener('input', simular);
        $('cp-sim-reset').addEventListener('click', () => { sp.value = p.precioConIgv.toFixed(2); sc.value = '0'; simular(); });
        const sug = $('cp-sim-sugerido');
        if (sug) sug.addEventListener('click', () => { sp.value = Math.ceil(p.precioSugeridoConIgv * 2) / 2; simular(); });
        simular();

        // Costos personalizados
        const form = $('cp-extra-form');
        const botones = form.querySelectorAll('[data-icono]');
        let icono = ICONOS_EXTRA[0][0];
        botones.forEach(b => b.addEventListener('click', () => {
            icono = b.dataset.icono;
            botones.forEach(x => x.classList.toggle('active', x === b));
            if (!$('cp-x-concepto').value) $('cp-x-concepto').value = b.dataset.sugerido === 'Otro' ? '' : b.dataset.sugerido;
            $('cp-x-concepto').focus();
        }));
        const limpiar = () => {
            $('cp-x-id').value = ''; form.reset();
            $('cp-x-guardar').innerHTML = '<i class="fas fa-plus"></i> Agregar';
            $('cp-x-cancelar').hidden = true;
        };
        $('cp-x-cancelar').addEventListener('click', limpiar);
        form.addEventListener('submit', async e => {
            e.preventDefault();
            const id = $('cp-x-id').value;
            const body = { codpro: p.codPro, concepto: $('cp-x-concepto').value, tipo: $('cp-x-tipo').value, valor: $('cp-x-valor').value, icono };
            const btn = $('cp-x-guardar');
            btn.disabled = true;
            try {
                await cpJson(id ? `/api/costeo/extras/${encodeURIComponent(id)}` : '/api/costeo/extras', body, id ? 'PUT' : 'POST');
                CP.fichaCambio = true;
                await cargarFicha(p.codPro);
            } catch (err) { alert(err.message); btn.disabled = false; }
        });
        $('cp-drawer-body').querySelectorAll('[data-editar]').forEach(b => b.addEventListener('click', () => {
            const x = p.extrasDetalle.find(e => String(e.id) === b.dataset.editar);
            if (!x) return;
            $('cp-x-id').value = x.id;
            $('cp-x-concepto').value = x.concepto;
            $('cp-x-tipo').value = x.tipo;
            $('cp-x-valor').value = x.valor;
            icono = x.icono || 'fa-hand-holding-dollar';
            botones.forEach(y => y.classList.toggle('active', y.dataset.icono === icono));
            $('cp-x-guardar').innerHTML = '<i class="fas fa-floppy-disk"></i> Guardar';
            $('cp-x-cancelar').hidden = false;
            $('cp-x-concepto').focus();
        }));
        $('cp-drawer-body').querySelectorAll('[data-borrar]').forEach(b => b.addEventListener('click', async () => {
            const x = p.extrasDetalle.find(e => String(e.id) === b.dataset.borrar);
            if (!x || !confirm(`¿Eliminar el costo "${x.concepto}" de este plato?`)) return;
            try {
                await cpJson(`/api/costeo/extras/${encodeURIComponent(x.id)}`, null, 'DELETE');
                CP.fichaCambio = true;
                await cargarFicha(p.codPro);
            } catch (err) { alert(err.message); }
        }));

        renderTendencia();
    }

    function renderTendencia() {
        destruir('tendencia');
        const t = CP.ficha?.tendencia || [];
        const canvas = $('cp-chart-tendencia');
        if (!canvas || typeof Chart === 'undefined') return;
        if (!t.length) { canvas.parentElement.innerHTML = '<p class="cp-help">Sin ventas en los últimos 12 meses.</p>'; return; }
        const texto = css('--text-color') || '#1F2D4F';
        const grilla = css('--border-color') || '#E3E8F1';
        const MESES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
        const costo = CP.ficha.plato.costo;
        CP.charts.tendencia = new Chart(canvas, {
            data: {
                labels: t.map(x => `${MESES[x.mes - 1]} ${String(x.anio).slice(2)}`),
                datasets: [
                    { type: 'bar', label: 'Unidades', data: t.map(x => x.unidades), backgroundColor: '#3DDCC8AA', borderRadius: 6, yAxisID: 'u' },
                    { type: 'line', label: 'Precio real (sin IGV)', data: t.map(x => x.precioRealNeto), borderColor: '#2F5FC4', backgroundColor: '#2F5FC4', tension: 0.35, yAxisID: 's' },
                    { type: 'line', label: 'Costo actual del plato', data: t.map(() => (costo > 0 ? costo : null)), borderColor: '#F59E0B', borderDash: [6, 4], pointRadius: 0, yAxisID: 's' }
                ]
            },
            options: {
                responsive: true, maintainAspectRatio: false, animation: { duration: reducido() ? 0 : 800 },
                interaction: { mode: 'index', intersect: false },
                scales: {
                    u: { position: 'left', beginAtZero: true, ticks: { color: texto }, grid: { color: grilla } },
                    s: { position: 'right', beginAtZero: true, ticks: { color: texto, callback: v => `S/ ${v}` }, grid: { display: false } },
                    x: { ticks: { color: texto }, grid: { display: false } }
                },
                plugins: { datalabels: { display: false }, legend: { labels: { color: texto, boxWidth: 12 } } }
            }
        });
    }

    // ---------- parámetros ----------
    function cpAbrirParametros() {
        if (!CP.report) return;
        const p = CP.report.parametros;
        $('cp-p-objetivo').value = p.foodCostObjetivo;
        $('cp-p-alerta').value = p.foodCostAlerta;
        $('cp-p-indirecto').value = p.costoIndirectoPct;
        $('cp-modal-param').style.display = 'block';
        $('cp-p-objetivo').focus();
    }
    function cpCerrarParametros() { $('cp-modal-param').style.display = 'none'; }
    async function guardarParametros(e) {
        e.preventDefault();
        const btn = $('cp-p-guardar');
        btn.disabled = true;
        try {
            await cpJson('/api/costeo/parametros', {
                empresa: CP.aplicados.empresa, foodCostObjetivo: $('cp-p-objetivo').value,
                foodCostAlerta: $('cp-p-alerta').value, costoIndirectoPct: $('cp-p-indirecto').value
            }, 'PUT');
            cpCerrarParametros();
            await cpGenerar();
        } catch (err) { alert(err.message); }
        finally { btn.disabled = false; }
    }

    // ---------- exportar ----------
    async function cpExportar(formato, btn) {
        if (!CP.aplicados) return;
        const original = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Generando...';
        try {
            const res = await cpFetch(`/api/costeo/costo-venta/export/${formato === 'pdf' ? 'pdf' : 'excel'}`, {
                method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(CP.aplicados)
            });
            if (!res.ok) { const d = await res.json().catch(() => ({})); throw new Error(d.message || 'No se pudo exportar.'); }
            const blob = await res.blob();
            const nombre = (res.headers.get('Content-Disposition') || '').match(/filename="([^"]+)"/)?.[1] || `Costo_VS_Venta.${formato === 'pdf' ? 'pdf' : 'xlsx'}`;
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url; a.download = nombre; document.body.appendChild(a); a.click(); a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
        } catch (e) { alert(e.message); }
        finally { btn.disabled = false; btn.innerHTML = original; }
    }

    // API pública usada por dashboard.html y script.js
    window.cpInicializar = inicializar;
    window.cpGenerar = () => cpGenerar(false);
    window.cpAbrirParametros = cpAbrirParametros;
    window.cpCerrarParametros = cpCerrarParametros;
    window.cpExportar = cpExportar;
    window.cpAbrirFicha = cpAbrirFicha;
    window.cpCerrarFicha = cpCerrarFicha;
})();
