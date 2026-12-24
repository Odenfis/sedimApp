// ==========================================
//  AUDITORÍA › SUBIR A TABLAS DOCUMENTOS
//  Vista independiente: usa /api/auditoria/carga-tablas/* y comparte con script.js showView y pedirReingreso.
// ==========================================
(function () {
    'use strict';
    const API = '/api/auditoria/carga-tablas';
    const MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    const CT = { iniciado: false, archivo: null, analisis: null, elegidas: [], ocupado: false, probada: null };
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

    function mensaje(texto, tipo = '') {
        const el = $('ct-mensaje');
        el.hidden = !texto; el.textContent = texto || ''; el.className = `ct-mensaje ${tipo}`;
    }

    function botones() {
        const sel = seleccion();
        $('ct-archivo').disabled = CT.ocupado;
        $('ct-analizar').disabled = CT.ocupado || !CT.archivo;
        $('ct-probar').disabled = CT.ocupado || !sel.length;
        $('ct-subir').disabled = CT.ocupado || !sel.length || CT.probada !== JSON.stringify(sel);
        $('ct-hojas').querySelectorAll('input, select').forEach(e => { e.disabled = CT.ocupado; });
        $('ct-confirmar-si').disabled = CT.ocupado;
    }

    async function ocupar(texto, tarea) {
        if (CT.ocupado) return;
        CT.ocupado = true; mensaje(texto); botones();
        try { await tarea(); } catch (e) { mensaje(e.message, 'error'); } finally { CT.ocupado = false; botones(); }
    }

    function limpiar() {
        CT.analisis = null; CT.probada = null;
        $('ct-revision').hidden = true; $('ct-confirmar').hidden = true;
        $('ct-hojas').innerHTML = ''; $('ct-resultado').innerHTML = '';
    }

    const ESTADOS = {
        ok: ['Lista para probar', 'ok'], error: ['Con errores', 'error'], sin_tabla: ['No existe una tabla con ese nombre; no se sube', ''],
        bloqueada: ['Tabla protegida; no se sube', 'error'], vacia: ['Sin filas; no se sube', '']
    };

    function tarjeta(h, i) {
        const [texto, clase] = ESTADOS[h.estado];
        const ok = h.estado === 'ok';
        const errores = h.errores.map(e => `<li>${e.fila ? `Fila ${e.fila}` : 'Hoja'}${e.columna ? `, ${esc(e.columna)}` : ''}: ${esc(e.mensaje)}</li>`).join('');
        const previa = h.previa.length && h.columnas.length ? `<details><summary>Ver las primeras ${h.previa.length} filas</summary><div class="ct-tabla"><table>
            <thead><tr><th>Fila</th>${h.columnas.map(c => `<th>${esc(c)}</th>`).join('')}</tr></thead>
            <tbody>${h.previa.map(f => `<tr><td>${f.fila}</td>${f.valores.map(v => `<td>${esc(v)}</td>`).join('')}</tr>`).join('')}</tbody></table></div></details>` : '';
        const opciones = ok ? `<div class="ct-opciones">
            <label>Si un registro ya existe
                <select data-repetidas>
                    <option value="bloquear">Detener la carga</option>
                    <option value="omitir">Omitirlo y subir los demás</option>
                    ${h.clave ? '' : '<option value="insertar">Insertarlo de nuevo</option>'}
                </select></label>
            ${h.identidad ? `<label><input type="checkbox" data-identidad> Conservar los números de ${esc(h.identidad)} del Excel</label>` : ''}</div>
            <p>${h.clave ? `Se considera el mismo registro si coincide: ${esc(h.clave.join(' + '))}.` : 'La tabla no tiene clave única: se considera el mismo registro si coinciden todas las columnas del Excel.'}</p>` : '';
        return `<div class="ct-hoja" data-hoja="${i}">
            <div class="ct-cab"><label><input type="checkbox" data-usar ${ok ? 'checked' : 'hidden'}> ${esc(h.hoja)}</label>
                <span>${h.tabla ? `${num(h.totalFilas)} filas, ${h.columnas.length} columnas` : ''}</span><span class="ct-estado ${clase}">${texto}</span></div>
            ${opciones}
            ${h.avisos.length ? `<ul>${h.avisos.map(a => `<li>${esc(a)}</li>`).join('')}</ul>` : ''}
            ${errores ? `<ul class="ct-errores">${errores}</ul>${h.totalErrores > h.errores.length ? `<p>Se muestran ${h.errores.length} de ${num(h.totalErrores)} errores.</p>` : ''}` : ''}
            ${previa}</div>`;
    }

    function seleccion() {
        if (!CT.analisis) return [];
        return [...$('ct-hojas').querySelectorAll('.ct-hoja')].filter(el => CT.analisis.hojas[el.dataset.hoja].estado === 'ok' && el.querySelector('[data-usar]').checked)
            .map(el => ({
                hoja: CT.analisis.hojas[el.dataset.hoja].hoja, repetidas: el.querySelector('[data-repetidas]').value,
                conservarIdentidad: Boolean(el.querySelector('[data-identidad]')?.checked)
            }));
    }

    const analizar = () => ocupar('Analizando el archivo…', async () => {
        limpiar();
        CT.analisis = await enviar(`${API}/analizar`);
        $('ct-hojas').innerHTML = CT.analisis.hojas.map(tarjeta).join('');
        $('ct-revision').hidden = false;
        const listas = CT.analisis.hojas.filter(h => h.estado === 'ok').length;
        mensaje(`${listas} de ${CT.analisis.hojas.length} hojas listas para probar.`, listas ? 'ok' : 'error');
    });

    function mostrarResultado(r) {
        $('ct-resultado').innerHTML = `<div class="ct-tabla"><table><thead><tr><th>Tabla</th><th>Filas del Excel</th><th>${r.grabado ? 'Insertadas' : 'Se insertarían'}</th><th>Omitidas</th></tr></thead><tbody>
            ${r.resultados.map(x => `<tr><td>${esc(x.tabla)}</td><td>${num(x.filas)}</td><td>${x.bloqueos.length ? 'Detenida' : num(x.insertadas)}</td><td>${num(x.omitidas)}</td></tr>`).join('')}</tbody></table></div>
            <ul>${r.resultados.flatMap(x => [...x.bloqueos, ...x.avisos].map(t => `<li>${esc(x.tabla)}: ${esc(t)}</li>`)).join('')}</ul>`;
    }

    const ejecutar = modo => ocupar(modo === 'subir' ? 'Subiendo los registros. No cierres esta página…' : 'Probando la carga…', async () => {
        const sel = seleccion();
        $('ct-confirmar').hidden = true; CT.probada = null;
        const p = new URLSearchParams({ modo, hash: CT.analisis.hash, archivo: CT.archivo.name, hojas: JSON.stringify(sel) });
        const r = await enviar(`${API}/ejecutar?${p}`);
        mostrarResultado(r);
        if (r.bloqueada) return mensaje('La carga se detuvo y no se grabó nada. Revisa el detalle al final de la página.', 'error');
        const total = num(r.resultados.reduce((s, x) => s + x.insertadas, 0));
        if (r.grabado) return mensaje(`Carga terminada: ${total} registros insertados.`, 'ok');
        CT.probada = JSON.stringify(sel); CT.total = total; CT.tablas = r.resultados.map(x => x.tabla).join(', ');
        mensaje(`Prueba correcta: se insertarían ${total} registros. Todavía no se grabó nada.`, 'ok');
    });

    function pintarElegidas() {
        $('ct-elegidas').innerHTML = CT.elegidas.map((t, i) => `<button type="button" class="ct-chip" data-quitar="${i}" title="Quitar ${esc(t)}">${esc(t)} ×</button>`).join('');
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
            $('ct-archivo').addEventListener('change', e => { CT.archivo = e.target.files[0] || null; limpiar(); mensaje(''); botones(); });
            $('ct-analizar').addEventListener('click', analizar);
            $('ct-hojas').addEventListener('change', () => { CT.probada = null; $('ct-confirmar').hidden = true; $('ct-resultado').innerHTML = ''; botones(); });
            $('ct-probar').addEventListener('click', () => ejecutar('probar'));
            $('ct-subir').addEventListener('click', () => {
                $('ct-confirmar-texto').textContent = `Se insertarán ${CT.total} registros en ${CT.tablas}, en la base real. Esta acción no tiene botón para deshacer.`;
                $('ct-confirmar').hidden = false;
            });
            $('ct-confirmar-si').addEventListener('click', () => ejecutar('subir'));
            $('ct-confirmar-no').addEventListener('click', () => { $('ct-confirmar').hidden = true; });
            $('ct-agregar').addEventListener('click', agregarTabla);
            $('ct-descargar').addEventListener('click', descargar);
            $('ct-elegidas').addEventListener('click', e => { const b = e.target.closest('[data-quitar]'); if (b) { CT.elegidas.splice(Number(b.dataset.quitar), 1); pintarElegidas(); } });
        }
        if (!CT.tablasBase) {
            try {
                CT.tablasBase = await (await pedir(`${API}/tablas`)).json();
                $('ct-lista-tablas').innerHTML = CT.tablasBase.map(t => `<option value="${esc(t)}"></option>`).join('');
            } catch (e) { mensaje(e.message, 'error'); }
        }
    };
})();
