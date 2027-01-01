// ==========================================
//  AUDITORÍA › DESCARGA DE TABLAS SISTEMA
//  Vista independiente: usa /api/auditoria/descarga-tablas/* y comparte con script.js showView y pedirReingreso.
//  El archivo lo baja el navegador (iframe oculto), sin pasar por la memoria de la página.
// ==========================================
(function () {
    'use strict';
    const API = '/api/auditoria/descarga-tablas';
    const DT = { iniciado: false, tablas: [], maxExcel: 500000, detalle: null, pedida: 0, ocupado: false, id: null };
    const $ = id => document.getElementById(id);
    const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const num = v => Number(v || 0).toLocaleString('es-PE');
    const filasDe = n => `${num(n)} ${n === 1 ? 'fila' : 'filas'}`;
    const peso = kb => (kb < 1024 ? `${num(kb)} KB` : `${num(Math.round(kb / 1024))} MB`);
    const esperar = ms => new Promise(r => setTimeout(r, ms));

    async function pedir(ruta, cuerpo, reintento = true) {
        const res = await fetch(API + ruta, cuerpo === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) });
        if (res.status === 401 && reintento && typeof pedirReingreso === 'function' && await pedirReingreso()) return pedir(ruta, cuerpo, false);
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw Object.assign(new Error(data.message || 'No se pudo completar la operación.'), { status: res.status });
        return data;
    }

    const ICONOS = { ok: 'fa-circle-check', error: 'fa-circle-exclamation', '': 'fa-spinner fa-spin' };
    function mensaje(texto, tipo = '') {
        const el = $('dt-mensaje');
        el.hidden = !texto; el.className = `ct-mensaje ${tipo}`;
        el.innerHTML = texto ? `<i class="fas ${ICONOS[tipo]}" aria-hidden="true"></i><span>${esc(texto)}</span>` : '';
    }

    // ---------- lista ----------
    function pintarLista() {
        const texto = $('dt-buscar').value.trim().toLowerCase();
        const lista = DT.tablas.filter(t => (t.filas > 0 || $('dt-vacias').checked) && t.nombre.toLowerCase().includes(texto));
        $('dt-conteo').textContent = lista.length === 1 ? '1 tabla' : `${num(lista.length)} tablas`;
        $('dt-lista').innerHTML = lista.length ? lista.map(t => `<button type="button" class="dt-item" data-tabla="${esc(t.nombre)}" ${DT.detalle?.nombre === t.nombre ? 'aria-current="true"' : ''}>
            <strong>${esc(t.nombre)}</strong><small>${filasDe(t.filas)} · ${t.columnas} col. · ${peso(t.kb)}</small></button>`).join('')
            : '<p class="dt-conteo">Ninguna tabla coincide. Si está vacía, activa "Mostrar tablas vacías".</p>';
    }

    async function cargarLista() {
        mensaje('Leyendo las tablas…');
        try {
            const r = await pedir('/tablas');
            DT.tablas = r.tablas; DT.maxExcel = r.maxExcel; DT.iniciado = true;
            $('dt-max').textContent = num(r.maxExcel);
            pintarLista(); mensaje('');
        } catch (e) { mensaje(e.message, 'error'); }
    }

    // ---------- tabla elegida ----------
    async function elegir(nombre) {
        const turno = ++DT.pedida;
        mensaje(`Leyendo ${nombre}…`);
        try {
            const d = await pedir(`/detalle?tabla=${encodeURIComponent(nombre)}`);
            if (turno !== DT.pedida) return; // ya se eligió otra
            DT.detalle = d;
            pintarDetalle(); pintarLista(); mensaje('');
            $('dt-titulo-detalle').focus({ preventScroll: true });
            if (window.matchMedia('(max-width: 1000px)').matches) $('dt-titulo-detalle').scrollIntoView({ block: 'start' });
        } catch (e) { if (turno === DT.pedida) mensaje(e.message, 'error'); }
    }

    function pintarDetalle() {
        const d = DT.detalle;
        $('dt-vacio').hidden = true; $('dt-contenido').hidden = false;
        $('dt-titulo-detalle').textContent = d.nombre;
        $('dt-resumen').textContent = `${filasDe(d.filas)} · ${d.columnas.length} columnas · ${peso(d.kb)}`;
        $('dt-avisos').innerHTML = d.avisos.map(a => `<p class="ct-nota"><i class="fas fa-shield-halved" aria-hidden="true"></i> ${esc(a)}</p>`).join('');
        const fechas = d.columnas.filter(c => c.fecha);
        $('dt-filtro').hidden = !fechas.length;
        $('dt-fecha').innerHTML = fechas.map(c => `<option>${esc(c.nombre)}</option>`).join('');
        $('dt-desde').value = ''; $('dt-hasta').value = '';
        $('dt-columnas').innerHTML = d.columnas.map((c, i) => `<label><input type="checkbox" data-col="${i}" checked><span>${esc(c.nombre)}<small>${esc(c.tipo)}</small></span></label>`).join('');
        $('dt-previa').innerHTML = d.previa.length ? `<table><thead><tr>${d.columnas.map(c => `<th>${esc(c.nombre)}</th>`).join('')}</tr></thead>
            <tbody>${d.previa.map(f => `<tr>${f.map(v => `<td>${esc(v)}</td>`).join('')}</tr>`).join('')}</tbody></table>` : '<p class="ct-nota">La tabla no tiene filas.</p>';
        botones();
    }

    const marcadas = () => [...$('dt-columnas').querySelectorAll('input:checked')].map(i => DT.detalle.columnas[i.dataset.col].nombre);

    function botones() {
        if (!DT.detalle) return;
        const n = marcadas().length, d = DT.detalle;
        const filtro = Boolean($('dt-desde').value || $('dt-hasta').value);
        const grande = !filtro && d.filas > DT.maxExcel;
        $('dt-columnas-resumen').textContent = n === d.columnas.length ? `todas (${n})` : `${n} de ${d.columnas.length}`;
        $('dt-excel').disabled = DT.ocupado || !n || grande;
        $('dt-csv').disabled = DT.ocupado || !n;
        $('dt-nota').textContent = !n ? 'Marca al menos una columna.'
            : grande ? `Supera las ${num(DT.maxExcel)} filas que se permiten en Excel. Descárgala en CSV${d.columnas.some(c => c.fecha) ? ' o acota las fechas' : ''}.`
                : 'Si vas a abrirla en Excel, usa el botón Excel: al abrir un CSV, Excel puede quitar los ceros iniciales de los códigos.';
    }

    // ---------- descarga ----------
    async function descargar(formato) {
        if (DT.ocupado) return;
        const d = DT.detalle;
        const cuerpo = { tabla: d.nombre, formato, columnas: marcadas(), separador: $('dt-separador').value };
        if (!$('dt-filtro').hidden) Object.assign(cuerpo, { fecha: $('dt-fecha').value, desde: $('dt-desde').value, hasta: $('dt-hasta').value });
        DT.ocupado = true; botones(); mensaje(`Preparando ${d.nombre}…`);
        try {
            const { id, total } = await pedir('/preparar', cuerpo);
            DT.id = id;
            mensaje(''); progreso(d.nombre, formato, 0, total);
            $('dt-marco').src = `${API}/archivo/${id}`;
            await seguir(id, d.nombre, formato);
        } catch (e) { mensaje(e.message, 'error'); } finally {
            DT.ocupado = false; DT.id = null; $('dt-progreso').hidden = true; botones();
        }
    }

    async function seguir(id, tabla, formato) {
        let fallos = 0;
        const inicio = Date.now();
        for (;;) {
            await esperar(1000);
            let t;
            try { t = await pedir(`/estado/${id}`); fallos = 0; } catch (e) {
                if (e.status === 404 || ++fallos >= 5) throw new Error('Se perdió el seguimiento de la descarga. Revisa si el archivo terminó en tu navegador.');
                continue;
            }
            if (t.estado === 'completa') return mensaje(`${tabla}: ${filasDe(t.filas)} enviadas. Revisa tus descargas.`, 'ok');
            if (t.estado === 'cancelada') throw new Error(t.mensaje || 'Descarga cancelada. Si quedó un archivo incompleto, bórralo.');
            if (t.estado === 'error') throw new Error(t.mensaje);
            if (t.estado === 'listo' && Date.now() - inicio > 30000) throw new Error('El navegador no inició la descarga. Vuelve a intentarlo.');
            progreso(tabla, formato, t.filas, t.total);
        }
    }

    function progreso(tabla, formato, filas, total) {
        $('dt-progreso').hidden = false;
        $('dt-progreso-titulo').textContent = `Descargando ${tabla} (${formato === 'xlsx' ? 'Excel' : 'CSV'})`;
        // El total sin filtro es una estadística: puede variar un poco mientras se registran ventas.
        $('dt-barra').value = total ? Math.min(99, filas / total * 100) : 0;
        $('dt-progreso-detalle').textContent = `${num(filas)} de ${filasDe(total)}. Puedes seguir usando la app en otra pestaña.`;
    }

    function conectar() {
        $('dt-buscar').addEventListener('input', pintarLista);
        $('dt-vacias').addEventListener('change', pintarLista);
        $('dt-lista').addEventListener('click', e => { const b = e.target.closest('[data-tabla]'); if (b && !DT.ocupado) elegir(b.dataset.tabla); });
        $('dt-columnas').addEventListener('change', botones);
        const todas = v => { $('dt-columnas').querySelectorAll('input').forEach(i => { i.checked = v; }); botones(); };
        $('dt-todas').addEventListener('click', () => todas(true));
        $('dt-ninguna').addEventListener('click', () => todas(false));
        ['dt-desde', 'dt-hasta'].forEach(i => $(i).addEventListener('change', botones));
        $('dt-excel').addEventListener('click', () => descargar('xlsx'));
        $('dt-csv').addEventListener('click', () => descargar('csv'));
        $('dt-cancelar').addEventListener('click', () => { if (DT.id) pedir(`/cancelar/${DT.id}`, {}).catch(e => mensaje(e.message, 'error')); });
    }

    let conectado = false;
    window.dtInicializar = function () {
        if (!conectado) { conectar(); conectado = true; }
        if (!DT.iniciado) cargarLista();
    };
})();
