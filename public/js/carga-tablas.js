// ==========================================
//  AUDITORÍA › SUBIR A TABLAS DOCUMENTOS
//  Vista independiente: usa /api/auditoria/carga-tablas/* y comparte con script.js showView y pedirReingreso.
// ==========================================
(function () {
    'use strict';
    const API = '/api/auditoria/carga-tablas';
    const MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    const CT = { iniciado: false, archivo: null, analisis: null, elegidas: [], ocupado: false, probada: null, paso: 1, falla: false };
    const $ = id => document.getElementById(id);
    const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const num = v => Number(v || 0).toLocaleString('es-PE');

    async function pedir(url, opciones = {}, reintento = true) {
        const res = await fetch(url, opciones);
        if (res.status === 401 && reintento && typeof pedirReingreso === 'function' && await pedirReingreso()) return pedir(url, opciones, false);
        if (!res.ok) {
            const data = await res.json().catch(() => ({}));
            throw new Error(data.message || 'No se pudo completar la operación.');
        }
        return res;
    }
    const enviar = url => pedir(url, { method: 'POST', headers: { 'Content-Type': MIME }, body: CT.archivo }).then(r => r.json());

    const ICONOS_MENSAJE = { ok: 'fa-circle-check', error: 'fa-circle-exclamation', aviso: 'fa-triangle-exclamation', '': 'fa-circle-info' };
    function mensaje(texto, tipo = '') {
        const el = $('ct-mensaje');
        const icono = CT.ocupado && !tipo ? 'fa-spinner fa-spin' : ICONOS_MENSAJE[tipo];
        el.hidden = !texto; el.className = `ct-mensaje ${tipo}`;
        el.innerHTML = texto ? `<i class="fas ${icono}" aria-hidden="true"></i><span>${esc(texto)}</span>` : '';
    }

    // ---------- aspecto: pasos, archivo y candado (no decide qué se puede hacer; eso es de botones) ----------
    /** Paso actual (1 a 4; 5 = terminado) y si ese paso falló. */
    function irAPaso(paso, falla = false) { CT.paso = paso; CT.falla = falla; }

    function pintarPasos() {
        [...$('ct-pasos').children].forEach((li, i) => {
            const n = i + 1; const actual = n === CT.paso; const hecho = n < CT.paso;
            const falla = actual && CT.falla;
            li.className = `ct-paso${hecho ? ' hecho' : ''}${actual ? ' actual' : ''}${falla ? ' falla' : ''}`;
            if (actual) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current');
            li.querySelector('i').className = `fas ${actual && CT.ocupado ? 'fa-spinner fa-spin' : falla ? 'fa-xmark' : hecho ? 'fa-check' : li.dataset.icono}`;
        });
        const libre = !$('ct-subir').disabled;
        $('ct-accion-subir').classList.toggle('libre', libre);
        $('ct-candado').className = `fas ${CT.paso === 5 ? 'fa-check' : libre ? 'fa-lock-open' : 'fa-lock'}`;
        $('ct-subir-ayuda').textContent = CT.paso === 5 ? 'Los registros ya están en la base.'
            : libre ? 'La prueba salió bien. Ya puedes grabar.' : 'Se habilita cuando la prueba sale bien.';
        $('ct-zona').classList.toggle('ocupada', CT.ocupado);
    }

    const tamano = b => (b < 1048576 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1048576).toFixed(1)} MB`);
    function pintarArchivo() {
        const f = CT.archivo;
        $('ct-zona').classList.toggle('con-archivo', Boolean(f));
        $('ct-zona-icono').className = `fas ${f ? 'fa-file-excel' : 'fa-cloud-arrow-up'}`;
        $('ct-zona-titulo').textContent = f ? f.name : 'Arrastra tu Excel aquí';
        $('ct-zona-detalle').textContent = f ? `${tamano(f.size)} · haz clic para cambiarlo` : 'o haz clic para buscarlo (.xlsx)';
    }

    function elegirArchivo(archivo) {
        CT.archivo = archivo || null;
        limpiar(); irAPaso(1); mensaje(''); pintarArchivo(); botones();
    }

    function botones() {
        const sel = seleccion();
        $('ct-archivo').disabled = CT.ocupado;
        $('ct-analizar').disabled = CT.ocupado || !CT.archivo;
        $('ct-probar').disabled = CT.ocupado || !sel.length;
        $('ct-subir').disabled = CT.ocupado || !sel.length || CT.probada !== JSON.stringify(sel);
        $('ct-hojas').querySelectorAll('input, select').forEach(e => { e.disabled = CT.ocupado; });
        $('ct-confirmar-si').disabled = CT.ocupado;
        pintarPasos();
    }

    async function ocupar(texto, tarea) {
        if (CT.ocupado) return;
        CT.ocupado = true; mensaje(texto); botones();
        try { await tarea(); } catch (e) { CT.falla = true; mensaje(e.message, 'error'); } finally { CT.ocupado = false; botones(); }
    }

    function limpiar() {
        CT.analisis = null; CT.probada = null;
        $('ct-revision').hidden = true; $('ct-confirmar').hidden = true;
        $('ct-hojas').innerHTML = ''; $('ct-resumen').innerHTML = ''; $('ct-resultado').innerHTML = '';
    }

    const ESTADOS = {
        ok: ['Lista para probar', 'ok', 'fa-circle-check'], error: ['Con errores', 'error', 'fa-circle-xmark'],
        sin_tabla: ['No existe una tabla con ese nombre; no se sube', '', 'fa-circle-question'],
        bloqueada: ['Tabla protegida; no se sube', 'error', 'fa-shield-halved'], vacia: ['Sin filas; no se sube', '', 'fa-inbox']
    };

    const opcion = (i, valor, titulo, detalle, marcada) => `<label class="ct-opcion"><input type="radio" name="ct-repetidas-${i}" value="${valor}" data-repetidas ${marcada ? 'checked' : ''}>
        <span><strong>${titulo}</strong><small>${detalle}</small></span></label>`;

    /** Lo que ya está en la base según el análisis. Probar y Subir lo vuelven a comprobar. */
    function existencia(h) {
        const e = h.existencia;
        if (!e) return h.estado === 'ok' ? '<p class="ct-nota"><i class="fas fa-circle-question" aria-hidden="true"></i> No se pudo consultar qué ya existe en la base; se comprobará al probar.</p>' : '';
        const problema = e.distintos + e.eliminados;
        const [tono, icono] = problema ? ['error', 'fa-circle-xmark'] : e.iguales ? ['aviso', 'fa-triangle-exclamation'] : ['ok', 'fa-circle-check'];
        const titulo = !e.total ? 'Ninguna fila se puede comprobar' : e.iguales === e.total ? `${e.total === 1 ? 'El único registro ya está' : `${e.unidad === 'filas' ? 'Las' : 'Los'} ${num(e.total)} ${e.unidad} ya están`} en la base`
            : e.nuevos === e.total ? `${num(e.nuevos)} ${e.unidad} por subir; ${e.unidad === 'filas' ? 'ninguna' : 'ninguno'} está en la base` : `De ${num(e.total)} ${e.unidad}:`;
        const partes = e.iguales === e.total || e.nuevos === e.total ? [] : [[e.nuevos, 'por subir'], [e.iguales, 'ya en la base'], [e.distintos, 'con otro monto o cantidad de filas'], [e.eliminados, 'solo como eliminados']]
            .filter(([n]) => n).map(([n, t]) => `<span><b>${num(n)}</b> ${t}</span>`);
        if (e.sinDocumento) partes.push(`<span><b>${num(e.sinDocumento)}</b> filas sin documento, no se pueden comprobar</span>`);
        return `<div class="ct-existe ${tono}"><i class="fas ${icono}" aria-hidden="true"></i><div><strong>${titulo}</strong>${partes.join('')}</div></div>`;
    }

    function tarjeta(h, i) {
        const [texto, clase, icono] = ESTADOS[h.estado];
        const ok = h.estado === 'ok';
        const errores = h.errores.map(e => `<li><b>${e.fila ? `Fila ${e.fila}` : 'Hoja'}${e.columna ? ` · ${esc(e.columna)}` : ''}</b><span>${esc(e.mensaje)}</span></li>`).join('');
        const previa = h.previa.length && h.columnas.length ? `<details class="ct-previa"><summary><i class="fas fa-table" aria-hidden="true"></i> Ver las primeras ${h.previa.length} filas</summary><div class="ct-tabla"><table>
            <thead><tr><th>Fila</th>${h.columnas.map(c => `<th>${esc(c)}</th>`).join('')}</tr></thead>
            <tbody>${h.previa.map(f => `<tr><td>${f.fila}</td>${f.valores.map(v => `<td>${esc(v)}</td>`).join('')}</tr>`).join('')}</tbody></table></div></details>` : '';
        const opciones = ok ? `<fieldset class="ct-opciones"><legend>Si un registro ya existe</legend>
                ${opcion(i, 'bloquear', 'Detener la carga', 'No se graba nada', true)}
                ${opcion(i, 'omitir', 'Omitirlo', 'Se suben los demás')}
                ${h.clave ? '' : opcion(i, 'insertar', 'Insertarlo de nuevo', 'Puede quedar duplicado')}</fieldset>
            <p class="ct-nota"><i class="fas fa-key" aria-hidden="true"></i> ${h.regla ? `Se considera el mismo documento si coincide: ${esc(h.regla.join(' + '))}. También se comparan el monto y la cantidad de filas, no la fecha.` : h.clave ? `Se considera el mismo registro si coincide: ${esc(h.clave.join(' + '))}.` : 'La tabla no tiene clave única: se considera el mismo registro si coinciden todas las columnas del Excel.'}</p>
            ${h.identidad ? `<label class="ct-identidad"><input type="checkbox" class="ct-interruptor" data-identidad> Conservar los números de ${esc(h.identidad)} del Excel</label>` : ''}` : '';
        const nombre = `<span class="ct-hoja-icono" aria-hidden="true"><i class="fas ${icono}"></i></span>
            <span class="ct-hoja-nombre"><strong>${esc(h.hoja)}</strong><small>${h.tabla ? `${num(h.totalFilas)} filas, ${h.columnas.length} columnas` : 'Sin tabla en la base'}</small></span>`;
        return `<div class="ct-hoja ${clase}" data-hoja="${i}">
            <div class="ct-cab">${nombre}<span class="ct-estado">${texto}</span>
                <label class="ct-usar" ${ok ? '' : 'hidden'}><input type="checkbox" class="ct-interruptor" data-usar aria-label="Subir la hoja ${esc(h.hoja)}" ${ok ? 'checked' : ''}> Subir</label></div>
            ${existencia(h)}
            ${opciones}
            ${h.avisos.length ? `<div class="ct-aviso"><i class="fas fa-triangle-exclamation" aria-hidden="true"></i><ul>${h.avisos.map(a => `<li>${esc(a)}</li>`).join('')}</ul></div>` : ''}
            ${errores ? `<ul class="ct-errores" tabindex="0" aria-label="Errores de ${esc(h.hoja)}">${errores}</ul>${h.totalErrores > h.errores.length ? `<p class="ct-nota">Se muestran ${h.errores.length} de ${num(h.totalErrores)} errores.</p>` : ''}` : ''}
            ${previa}</div>`;
    }

    const cifra = (tono, icono, valor, texto) => `<div class="ct-cifra ${tono}"><i class="fas ${icono}" aria-hidden="true"></i><div><strong>${num(valor)}</strong><span>${texto}</span></div></div>`;

    function pintarSeleccion() {
        const hojas = CT.analisis.hojas; const elegidas = new Set(seleccion().map(s => s.hoja));
        const cuenta = f => hojas.filter(f).length;
        $('ct-resumen').innerHTML = cifra('ok', 'fa-circle-check', cuenta(h => h.estado === 'ok'), 'hojas listas')
            + cifra(cuenta(h => h.estado === 'error') ? 'error' : '', 'fa-circle-xmark', cuenta(h => h.estado === 'error'), 'con errores')
            + cifra('', 'fa-ban', cuenta(h => !['ok', 'error'].includes(h.estado)), 'no se suben')
            + cifra('azul', 'fa-layer-group', hojas.reduce((s, h) => s + (elegidas.has(h.hoja) ? h.totalFilas : 0), 0), 'filas elegidas');
        $('ct-hojas').querySelectorAll('.ct-hoja.ok').forEach(el => el.classList.toggle('apagada', !el.querySelector('[data-usar]').checked));
    }

    function seleccion() {
        if (!CT.analisis) return [];
        return [...$('ct-hojas').querySelectorAll('.ct-hoja')].filter(el => CT.analisis.hojas[el.dataset.hoja].estado === 'ok' && el.querySelector('[data-usar]').checked)
            .map(el => ({
                hoja: CT.analisis.hojas[el.dataset.hoja].hoja, repetidas: el.querySelector('[data-repetidas]:checked').value,
                conservarIdentidad: Boolean(el.querySelector('[data-identidad]')?.checked)
            }));
    }

    const analizar = () => ocupar('Analizando el archivo y buscando qué ya existe en la base…', async () => {
        limpiar(); irAPaso(1); pintarPasos();
        CT.analisis = await enviar(`${API}/analizar`);
        const mezcla = CT.analisis.aviso ? `<div class="ct-aviso ct-mezcla"><i class="fas fa-triangle-exclamation" aria-hidden="true"></i><ul><li>${esc(CT.analisis.aviso)}</li></ul></div>` : '';
        $('ct-hojas').innerHTML = mezcla + CT.analisis.hojas.map(tarjeta).join('');
        $('ct-revision').hidden = false;
        pintarSeleccion();
        const listas = CT.analisis.hojas.filter(h => h.estado === 'ok').length;
        irAPaso(2, !listas);
        const repetidas = CT.analisis.hojas.filter(h => h.existencia && h.existencia.nuevos < h.existencia.total).map(h => h.tabla);
        mensaje(`${listas} de ${CT.analisis.hojas.length} hojas listas para probar.${repetidas.length ? ` Con registros que ya están en la base: ${repetidas.join(', ')}.` : ''}`, !listas ? 'error' : repetidas.length ? 'aviso' : 'ok');
    });

    function mostrarResultado(r) {
        const detenida = r.resultados.some(x => x.bloqueos.length);
        const tono = detenida ? 'error' : 'ok';
        const titulo = detenida ? 'La carga se detuvo' : r.grabado ? 'Registros grabados en la base' : 'Resultado de la prueba';
        const filas = r.resultados.map(x => {
            const parte = n => (x.filas ? (n / x.filas) * 100 : 0);
            const barra = x.bloqueos.length ? '<span class="detenida" style="width:100%"></span>'
                : `<span class="insertadas" style="width:${parte(x.insertadas)}%"></span><span class="omitidas" style="width:${parte(x.omitidas)}%"></span>`;
            return `<tr><td><strong>${esc(x.tabla)}</strong><div class="ct-barra" aria-hidden="true">${barra}</div></td><td>${num(x.filas)}</td><td>${x.bloqueos.length ? '<span class="ct-detenida">Detenida</span>' : num(x.insertadas)}</td><td>${num(x.omitidas)}</td></tr>`;
        }).join('');
        const notas = (campo, clase, icono) => {
            const li = r.resultados.flatMap(x => x[campo].map(t => `<li><b>${esc(x.tabla)}:</b> ${esc(t)}</li>`)).join('');
            return li ? `<div class="ct-aviso ${clase}"><i class="fas ${icono}" aria-hidden="true"></i><ul>${li}</ul></div>` : '';
        };
        $('ct-resultado').innerHTML = `<section class="ct-panel ct-res ${tono}"><h3><i class="fas ${detenida ? 'fa-circle-xmark' : 'fa-circle-check'}" aria-hidden="true"></i> ${titulo}</h3>
            <div class="ct-tabla"><table><thead><tr><th>Tabla</th><th>Filas del Excel</th><th>${r.grabado ? 'Insertadas' : 'Se insertarían'}</th><th>Omitidas</th></tr></thead><tbody>${filas}</tbody></table></div>
            ${notas('bloqueos', 'error', 'fa-circle-xmark')}${notas('avisos', '', 'fa-triangle-exclamation')}</section>`;
    }

    const ejecutar = modo => ocupar(modo === 'subir' ? 'Subiendo los registros. No cierres esta página…' : 'Probando la carga…', async () => {
        const sel = seleccion();
        $('ct-confirmar').hidden = true; CT.probada = null;
        $('ct-resultado').innerHTML = ''; irAPaso(modo === 'subir' ? 4 : 3); pintarPasos();
        const p = new URLSearchParams({ modo, hash: CT.analisis.hash, archivo: CT.archivo.name, hojas: JSON.stringify(sel) });
        const r = await enviar(`${API}/ejecutar?${p}`);
        mostrarResultado(r);
        if (r.bloqueada) CT.falla = true;
        if (r.bloqueada) return mensaje('La carga se detuvo y no se grabó nada. Revisa el detalle al final de la página.', 'error');
        const total = num(r.resultados.reduce((s, x) => s + x.insertadas, 0));
        irAPaso(r.grabado ? 5 : 4);
        if (r.grabado) return mensaje(`Carga terminada: ${total} registros insertados.`, 'ok');
        CT.probada = JSON.stringify(sel); CT.total = total; CT.tablas = r.resultados.map(x => x.tabla).join(', ');
        mensaje(`Prueba correcta: se insertarían ${total} registros. Todavía no se grabó nada.`, 'ok');
    });

    function pintarElegidas() {
        $('ct-elegidas').innerHTML = CT.elegidas.map((t, i) => `<button type="button" class="ct-chip" data-quitar="${i}" title="Quitar ${esc(t)}"><i class="fas fa-table" aria-hidden="true"></i> ${esc(t)} <i class="fas fa-xmark" aria-hidden="true"></i></button>`).join('');
        $('ct-descargar').disabled = !CT.elegidas.length;
    }

    function agregarTabla() {
        const v = $('ct-tablas').value.trim().toLowerCase();
        const t = (CT.tablasBase || []).find(x => x.toLowerCase() === v);
        if (!t) return mensaje('Elige una tabla de la lista.', 'error');
        if (!CT.elegidas.includes(t)) CT.elegidas.push(t);
        $('ct-tablas').value = ''; mensaje(''); pintarElegidas();
    }

    async function descargar() {
        try {
            const res = await pedir(`${API}/plantilla?tablas=${encodeURIComponent(CT.elegidas.join(','))}`);
            const url = URL.createObjectURL(await res.blob());
            const a = document.createElement('a'); a.href = url; a.download = 'Plantilla_Tablas.xlsx'; a.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
        } catch (e) { mensaje(e.message, 'error'); }
    }

    window.ctInicializar = async function () {
        if (!CT.iniciado) {
            CT.iniciado = true;
            $('ct-archivo').addEventListener('change', e => elegirArchivo(e.target.files[0]));
            const zona = $('ct-zona');
            ['dragenter', 'dragover'].forEach(t => zona.addEventListener(t, e => { e.preventDefault(); if (!CT.ocupado) zona.classList.add('encima'); }));
            zona.addEventListener('dragleave', e => { if (!zona.contains(e.relatedTarget)) zona.classList.remove('encima'); });
            zona.addEventListener('drop', e => {
                e.preventDefault(); zona.classList.remove('encima');
                const f = e.dataTransfer.files[0];
                if (CT.ocupado || !f) return;
                if (!/\.xlsx$/i.test(f.name)) return mensaje('El archivo debe ser un Excel .xlsx.', 'error');
                $('ct-archivo').value = ''; // para que volver a elegir el mismo archivo con clic también avise
                elegirArchivo(f);
            });
            $('ct-analizar').addEventListener('click', analizar);
            $('ct-hojas').addEventListener('change', () => {
                const habiaPrueba = Boolean($('ct-resultado').innerHTML);
                CT.probada = null; $('ct-confirmar').hidden = true; $('ct-resultado').innerHTML = '';
                irAPaso(2); pintarSeleccion(); botones();
                if (habiaPrueba) mensaje('Cambiaste las opciones. Vuelve a probar antes de subir.');
            });
            $('ct-probar').addEventListener('click', () => ejecutar('probar'));
            $('ct-subir').addEventListener('click', () => {
                $('ct-confirmar-texto').textContent = `Se insertarán ${CT.total} registros en ${CT.tablas}, en la base real. Esta acción no tiene botón para deshacer.`;
                $('ct-confirmar').hidden = false;
                $('ct-confirmar').scrollIntoView({ block: 'nearest' });
            });
            $('ct-confirmar-si').addEventListener('click', () => ejecutar('subir'));
            $('ct-confirmar-no').addEventListener('click', () => { $('ct-confirmar').hidden = true; });
            $('ct-agregar').addEventListener('click', agregarTabla);
            $('ct-descargar').addEventListener('click', descargar);
            $('ct-elegidas').addEventListener('click', e => { const b = e.target.closest('[data-quitar]'); if (b) { CT.elegidas.splice(Number(b.dataset.quitar), 1); pintarElegidas(); } });
        }
        pintarPasos();
        if (!CT.tablasBase) {
            try {
                CT.tablasBase = await (await pedir(`${API}/tablas`)).json();
                $('ct-lista-tablas').innerHTML = CT.tablasBase.map(t => `<option value="${esc(t)}"></option>`).join('');
            } catch (e) { mensaje(e.message, 'error'); }
        }
    };
})();
