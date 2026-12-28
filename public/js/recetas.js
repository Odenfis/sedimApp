// Gestión de Recetas. Usa prodUnidad (productos.js), y escapeHtmlCfg y pedirReingreso (script.js).
const recEl = id => document.getElementById(id);
const REC = {
    producto: null,   // producto cuya receta está abierta; null mientras se busca
    base: [],         // insumos tal como están guardados
    items: [],        // insumos en pantalla; cada uno apunta a su original en `base` (o null si es nuevo)
    insumo: null,     // insumo elegido en el buscador, a falta de cantidad
    guardando: false,
    carga: null       // AbortController de la receta que se está abriendo
};

const recCodigo = valor => String(valor || '').trim();
const recNumero = valor => (Number(valor) || 0).toFixed(2);
const recPlural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

// ---------- Datos ----------
async function recFetch(ruta, opciones, reintentar = true) {
    const res = await fetch('/api/recetas' + ruta, opciones);
    if (res.status === 401 && reintentar && await pedirReingreso()) return recFetch(ruta, opciones, false);
    const data = await res.json().catch(() => null);
    if (!res.ok) {
        const error = new Error(data?.message || (res.status === 401 ? 'Su sesión expiró. Vuelva a intentarlo para iniciar sesión.' : 'No se pudo completar la operación.'));
        error.respondio = true;
        throw error;
    }
    return data;
}

// Recetas.Cantidad es decimal(9,2). Devuelve { cantidad } o { error }.
function recLeerCantidad(texto) {
    const limpio = String(texto).trim().replace(',', '.');
    if (!limpio) return { error: 'Ingrese una cantidad.' };
    if (!/^(\d+\.?\d*|\.\d+)$/.test(limpio)) return { error: 'Escriba solo números, por ejemplo 0.25.' };
    if (/\.\d{3,}$/.test(limpio)) return { error: 'Use como máximo 2 decimales.' };
    const cantidad = Number(limpio);
    if (cantidad < 0.01) return { error: 'La cantidad mínima es 0.01.' };
    if (cantidad > 9999999.99) return { error: 'La cantidad es demasiado grande.' };
    return { cantidad };
}

const recModificado = i => !!i.base && (i.cantidad !== i.base.cantidad || i.unimed !== i.base.unimed);
function recCambios() {
    const enPantalla = new Set(REC.items.map(i => i.base));
    const agregados = REC.items.filter(i => !i.base);
    const modificados = REC.items.filter(recModificado);
    const quitados = REC.base.filter(b => !enPantalla.has(b));
    const errores = REC.items.filter(i => i.error);
    return { agregados, modificados, quitados, errores, hay: agregados.length + modificados.length + quitados.length + errores.length > 0 };
}

// ---------- Elementos comunes ----------
// Etiqueta del tipo (Tablas n_codtabla = 10: 1 Insumo, 2 Insumo - Producto, 3 Producto)
function recTipo(tipo, nombre) {
    const t = parseInt(tipo, 10);
    if (!t) return '';
    const texto = recCodigo(nombre) || { 1: 'Insumo', 2: 'Insumo - Producto', 3: 'Producto' }[t] || `Tipo ${t}`;
    return `<span class="rec-tipo-badge ${t >= 1 && t <= 3 ? 'rec-tipo-' + t : 'rec-tipo-otro'}">${escapeHtmlCfg(texto)}</span>`;
}

function recMensaje(texto = '', tipo = '', accion = null) {
    const caja = recEl('rec-mensaje');
    caja.className = 'rec-mensaje ' + tipo;
    caja.replaceChildren();
    if (!texto) return;
    const span = document.createElement('span');
    span.textContent = texto;
    caja.append(span);
    if (accion) {
        const boton = document.createElement('button');
        boton.type = 'button';
        boton.textContent = accion.texto;
        boton.onclick = accion.hacer;
        caja.append(boton);
    }
}

// Pregunta en un diálogo propio. `cuerpo` es HTML ya escapado. Resuelve true solo si se acepta.
function recPreguntar({ titulo, cuerpo, aceptar, cancelar = 'Cancelar', peligro = false }) {
    const dialog = recEl('rec-dialogo');
    recEl('rec-dialogo-titulo').textContent = titulo;
    recEl('rec-dialogo-cuerpo').innerHTML = cuerpo;
    const si = recEl('rec-dialogo-si'), no = recEl('rec-dialogo-no');
    si.textContent = aceptar;
    si.classList.toggle('rec-peligro', peligro);
    no.textContent = cancelar;
    return new Promise(resolve => {
        dialog.returnValue = '';
        si.onclick = () => dialog.close('si');
        no.onclick = () => dialog.close('');
        dialog.onclose = () => resolve(dialog.returnValue === 'si');
        dialog.showModal();
        (peligro ? no : si).focus();
    });
}

// Buscador con lista de resultados: ratón, toque y teclado (flechas, Enter, Escape).
function recBuscador({ input, lista, consulta, alElegir, alEscribir, vacio }) {
    const campo = recEl(input), caja = recEl(lista);
    let espera, peticion, datos = [], activo = -1;

    const cerrar = () => {
        clearTimeout(espera);
        peticion?.abort();
        caja.hidden = true;
        caja.replaceChildren();
        datos = [];
        activo = -1;
        campo.setAttribute('aria-expanded', 'false');
        campo.removeAttribute('aria-activedescendant');
    };
    const mostrar = nodos => {
        caja.replaceChildren(...nodos);
        activo = -1;
        campo.removeAttribute('aria-activedescendant');
        campo.setAttribute('aria-expanded', 'true');
        if (!caja.hidden) return;
        caja.hidden = false;
        // En celular el campo sube para que el teclado no tape los resultados.
        if (recEl('view-recetas').classList.contains('rec-estrecho')) campo.scrollIntoView({ block: 'start', behavior: 'smooth' });
    };
    const nota = texto => {
        const li = document.createElement('li');
        li.className = 'rec-nota';
        li.setAttribute('role', 'presentation');
        li.textContent = texto;
        return li;
    };
    const elegir = item => { cerrar(); alElegir(item); };
    const marcar = indice => {
        if (!datos.length) return;
        caja.children[activo]?.setAttribute('aria-selected', 'false');
        activo = (indice + datos.length) % datos.length;
        const li = caja.children[activo];
        li.setAttribute('aria-selected', 'true');
        li.scrollIntoView({ block: 'nearest' });
        campo.setAttribute('aria-activedescendant', li.id);
    };
    const buscar = async () => {
        peticion?.abort();
        const actual = peticion = new AbortController();
        datos = [];
        mostrar([nota('Buscando…')]);
        try {
            const encontrados = await recFetch(consulta(campo.value.trim()), { signal: actual.signal });
            if (actual !== peticion || actual.signal.aborted) return;
            datos = encontrados;
            if (!datos.length) return mostrar([nota(vacio)]);
            const filas = datos.map((p, i) => {
                const li = document.createElement('li');
                li.id = `${lista}-${i}`;
                li.setAttribute('role', 'option');
                li.setAttribute('aria-selected', 'false');
                li.innerHTML = `<span class="rec-op-nombre">${escapeHtmlCfg(recCodigo(p.Nombre))}</span>
                    <span class="rec-op-datos">${escapeHtmlCfg(recCodigo(p.CodPro))} · ${escapeHtmlCfg(prodUnidad(p.Unimed, p.UnidadNombre))}${recTipo(p.Tipo, p.TipoNombre)}</span>`;
                li.onclick = () => elegir(p);
                return li;
            });
            // El servidor devuelve 20 como máximo.
            mostrar(datos.length < 20 ? filas : [...filas, nota('Se muestran los primeros 20. Escriba más para precisar.')]);
        } catch (error) {
            if (error.name === 'AbortError' || actual !== peticion) return;
            mostrar([nota(error.respondio ? error.message : 'No se pudo buscar. Revise la conexión y vuelva a escribir.')]);
        }
    };

    campo.addEventListener('input', () => {
        alEscribir?.();
        cerrar();
        if (campo.value.trim().length >= 2) espera = setTimeout(buscar, 300);
    });
    campo.addEventListener('keydown', event => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            if (!datos.length) return;
            event.preventDefault();
            marcar(event.key === 'ArrowDown' ? activo + 1 : activo < 0 ? datos.length - 1 : activo - 1);
        } else if (event.key === 'Enter') {
            event.preventDefault();
            if (activo >= 0) elegir(datos[activo]);
            else if (datos.length === 1) elegir(datos[0]);
        } else if (event.key === 'Escape' && !caja.hidden) {
            event.preventDefault();
            cerrar();
        }
    });
    // Tocar la lista no debe quitarle el foco al campo.
    caja.addEventListener('mousedown', event => event.preventDefault());
    // Bajar el teclado del celular no cierra la lista; tocar fuera o pasar a otro control, sí.
    campo.addEventListener('blur', event => { if (event.relatedTarget) cerrar(); });
    document.addEventListener('pointerdown', event => { if (!campo.parentElement.contains(event.target)) cerrar(); });
    return { cerrar };
}

// ---------- Elegir producto ----------
function recMostrar(estado) { // 'buscar' | 'cargando' | 'editar'
    recEl('rec-buscar').hidden = estado === 'editar';
    recEl('rec-inicio').hidden = estado !== 'buscar';
    recEl('rec-cargando').hidden = estado !== 'cargando';
    recEl('rec-editor').hidden = estado !== 'editar';
}

function recErrorCarga(texto) {
    recEl('rec-error-carga').textContent = texto;
    recEl('rec-error-carga').hidden = !texto;
}

function limpiarBusquedaReceta() {
    REC.carga?.abort();
    recBuscaProducto.cerrar();
    recEl('rec-prod-search').value = '';
    recErrorCarga('');
    recMostrar('buscar');
}

async function recAbrir(producto) {
    REC.carga?.abort();
    const carga = REC.carga = new AbortController();
    recEl('rec-prod-search').value = recCodigo(producto.Nombre);
    recErrorCarga('');
    recMostrar('cargando');
    try {
        const filas = await recFetch('/' + encodeURIComponent(recCodigo(producto.CodPro)), { signal: carga.signal });
        if (carga.signal.aborted) return;
        REC.producto = producto;
        REC.base = filas.map(f => ({
            codInsumo: f.CodInsumo, nombreInsumo: f.InsumoNombre, unimed: f.unimed, nombreUnidad: f.UnidadNombre,
            cantidad: f.Cantidad, tipo: f.Tipo, tipoNombre: f.TipoNombre
        }));
        REC.items = REC.base.map(recDesdeBase);
        recPintarCabecera();
        recLimpiarInsumo();
        recMensaje();
        recPintarLista();
        recMostrar('editar');
        recEl('rec-nombre').focus({ preventScroll: true });
        recEl('view-recetas').parentElement.scrollTop = 0;
    } catch (error) {
        if (error.name === 'AbortError' || carga.signal.aborted) return;
        console.error(error);
        recMostrar('buscar');
        recErrorCarga(error.respondio ? error.message : 'No se pudo abrir la receta. Revise la conexión y vuelva a elegir el producto.');
    }
}

const recDesdeBase = base => ({ ...base, base, texto: recNumero(base.cantidad), error: '' });

async function recCambiarProducto() {
    if (REC.guardando) return;
    if (recCambios().hay && !await recPreguntar({
        titulo: 'Hay cambios sin guardar',
        cuerpo: `<p>Si cambia de producto se pierden los cambios de <strong>${escapeHtmlCfg(recCodigo(REC.producto.Nombre))}</strong>.</p>`,
        aceptar: 'Descartar cambios', cancelar: 'Seguir editando', peligro: true
    })) return;
    REC.producto = null;
    REC.base = [];
    REC.items = [];
    limpiarBusquedaReceta();
    recEl('rec-prod-search').focus();
}

function recPintarCabecera() {
    const p = REC.producto;
    const unimed = Number(p.Unimed) || 0;
    const unidad = prodUnidad(p.Unimed, p.UnidadNombre);
    recEl('rec-nombre').textContent = recCodigo(p.Nombre);
    recEl('rec-datos').innerHTML = `<span>${escapeHtmlCfg(recCodigo(p.CodPro))}</span><span>${escapeHtmlCfg(unidad)}</span>${recTipo(p.Tipo, p.TipoNombre)}`;

    // La receta de un Insumo - Producto se ingresa por 1 unidad del producto.
    const lineas = [];
    if (Number(p.Tipo) === 2) {
        lineas.push(unimed || recCodigo(p.UnidadNombre)
            ? `Ingrese las cantidades para preparar 1 (${unidad}) de este producto.`
            : 'Este producto no tiene unidad de medida. Corríjala en Productos antes de crear su receta.');
        if (unimed === 3 || unimed === 9) {
            lineas.push('Las cantidades se guardan con 2 decimales: con una unidad tan pequeña la receta pierde precisión. Conviene revisar la unidad del producto.');
        }
    }
    recEl('rec-aviso').hidden = !lineas.length;
    recEl('rec-aviso-texto').textContent = lineas.join(' ');
}

// ---------- Agregar insumo ----------
function recElegirInsumo(insumo) {
    REC.insumo = insumo;
    recEl('rec-ins-search').value = recCodigo(insumo.Nombre);
    recEl('rec-ins-unidad').textContent = prodUnidad(insumo.Unimed, insumo.UnidadNombre);
    recErrorInsumo('');
    recEl('rec-ins-cant').focus();
}

function recSoltarInsumo() {
    REC.insumo = null;
    recEl('rec-ins-unidad').textContent = 'Unidad';
    recErrorInsumo('');
}

function recLimpiarInsumo() {
    recBuscaInsumo.cerrar();
    recEl('rec-ins-search').value = recEl('rec-ins-cant').value = '';
    recSoltarInsumo();
}

function recErrorInsumo(texto, campo = null) {
    recEl('rec-ins-error').textContent = texto;
    for (const id of ['rec-ins-search', 'rec-ins-cant']) recEl(id).toggleAttribute('aria-invalid', id === campo);
    if (campo) recEl(campo).focus();
}

async function recAgregar(event) {
    event.preventDefault();
    if (REC.guardando) return;
    const ins = REC.insumo;
    if (!ins) return recErrorInsumo('Elija un insumo de la lista de resultados.', 'rec-ins-search');
    const codigo = recCodigo(ins.CodPro);
    if (codigo === recCodigo(REC.producto.CodPro)) return recErrorInsumo('Un producto no puede ser insumo de sí mismo.', 'rec-ins-search');
    const { cantidad, error } = recLeerCantidad(recEl('rec-ins-cant').value);
    if (error) return recErrorInsumo(error, 'rec-ins-cant');

    const unidad = prodUnidad(ins.Unimed, ins.UnidadNombre);
    const nombre = recCodigo(ins.Nombre);
    const unimed = parseInt(ins.Unimed, 10);
    const nuevo = {
        codInsumo: ins.CodPro, nombreInsumo: ins.Nombre, unimed: Number.isNaN(unimed) ? null : unimed, nombreUnidad: ins.UnidadNombre,
        cantidad, tipo: ins.Tipo, tipoNombre: ins.TipoNombre, texto: recNumero(cantidad), error: ''
    };
    const existente = REC.items.find(i => recCodigo(i.codInsumo) === codigo);
    if (existente) {
        const antes = existente.error ? existente.texto || 'sin cantidad' : recNumero(existente.cantidad);
        if (!await recPreguntar({
            titulo: 'El insumo ya está en la receta',
            cuerpo: `<p><strong>${escapeHtmlCfg(nombre)}</strong></p><p>Cantidad actual: ${escapeHtmlCfg(antes)} ${escapeHtmlCfg(prodUnidad(existente.unimed, existente.nombreUnidad))}<br>Cantidad nueva: <strong>${recNumero(cantidad)} ${escapeHtmlCfg(unidad)}</strong></p>`,
            aceptar: 'Actualizar cantidad'
        })) return recEl('rec-ins-cant').focus();
        // La cantidad nueva se ingresó en la unidad actual del insumo: se cambian juntas.
        Object.assign(existente, { cantidad, texto: nuevo.texto, error: '', unimed: nuevo.unimed, nombreUnidad: nuevo.nombreUnidad });
    } else {
        // Si se había quitado de la receta guardada, vuelve como el mismo insumo y no como uno nuevo.
        const usados = new Set(REC.items.map(i => i.base));
        nuevo.base = REC.base.find(b => recCodigo(b.codInsumo) === codigo && !usados.has(b)) || null;
        REC.items.push(nuevo);
    }
    recPintarLista();
    recLimpiarInsumo();
    recMensaje(`${existente ? 'Se actualizó' : 'Se agregó'} ${nombre}: ${recNumero(cantidad)} ${unidad}.`, 'ok');
    recEl('rec-ins-search').focus();
}

// ---------- Lista ----------
function recPintarLista() {
    recEl('rec-lista').replaceChildren(...REC.items.map(recFila));
    recEl('rec-lista-cab').hidden = !REC.items.length;
    recEl('rec-vacia').hidden = !!REC.items.length;
    recActualizar();
}

function recFila(item, indice) {
    const li = document.createElement('li');
    const nombre = recCodigo(item.nombreInsumo);
    const error = `rec-fila-error-${indice}`;
    li.innerHTML = `
        <div class="rec-ins"><strong>${escapeHtmlCfg(nombre)}</strong>
            <span class="rec-ins-datos"><span>${escapeHtmlCfg(recCodigo(item.codInsumo))}</span>${recTipo(item.tipo, item.tipoNombre)}<span class="rec-marca"></span></span></div>
        <div class="rec-cant"><input type="text" inputmode="decimal" autocomplete="off" aria-label="Cantidad de ${escapeHtmlCfg(nombre)}" aria-describedby="${error}">
            <span>${escapeHtmlCfg(prodUnidad(item.unimed, item.nombreUnidad))}</span></div>
        <button type="button" class="rec-quitar" title="Quitar" aria-label="Quitar ${escapeHtmlCfg(nombre)}"><i class="fas fa-trash" aria-hidden="true"></i></button>
        <small class="rec-fila-error" id="${error}"></small>`;
    const campo = li.querySelector('input');
    campo.value = item.texto;
    const marcar = () => {
        const estado = item.error ? '' : !item.base ? 'Nuevo' : recModificado(item)
            ? `Antes ${recNumero(item.base.cantidad)}${item.unimed !== item.base.unimed ? ' ' + prodUnidad(item.base.unimed, item.base.nombreUnidad) : ''}` : '';
        li.querySelector('.rec-marca').textContent = estado;
        li.querySelector('.rec-fila-error').textContent = item.error;
        li.classList.toggle('rec-cambiado', !!estado);
        campo.toggleAttribute('aria-invalid', !!item.error);
    };
    campo.oninput = () => {
        item.texto = campo.value;
        // Volver al valor guardado siempre es válido, aunque sea un dato antiguo fuera de regla.
        if (item.base && campo.value.trim() === recNumero(item.base.cantidad)) Object.assign(item, { cantidad: item.base.cantidad, error: '' });
        else {
            const { cantidad, error = '' } = recLeerCantidad(campo.value);
            item.error = error;
            if (!error) item.cantidad = cantidad;
        }
        marcar();
        recMensaje();
        recActualizar();
    };
    campo.onfocus = () => campo.select();
    campo.onblur = () => { if (!item.error) campo.value = item.texto = recNumero(item.cantidad); };
    campo.onkeydown = event => { if (event.key === 'Enter') campo.blur(); };
    li.querySelector('.rec-quitar').onclick = () => recQuitar(item);
    marcar();
    return li;
}

function recQuitar(item) {
    const indice = REC.items.indexOf(item);
    if (REC.guardando || indice < 0) return;
    REC.items.splice(indice, 1);
    recPintarLista();
    recMensaje(`Se quitó ${recCodigo(item.nombreInsumo)}.`, '', {
        texto: 'Deshacer',
        hacer: () => {
            REC.items.splice(Math.min(indice, REC.items.length), 0, item);
            recPintarLista();
            recMensaje(`${recCodigo(item.nombreInsumo)} volvió a la receta.`, 'ok');
            recEl('rec-lista').children[REC.items.indexOf(item)]?.querySelector('input').focus();
        }
    });
    recEl('rec-mensaje').querySelector('button').focus({ preventScroll: true });
}

// Contador, estado y botón Guardar
function recActualizar() {
    const c = recCambios();
    recEl('rec-total').textContent = recPlural(REC.items.length, 'insumo', 'insumos');
    const estado = recEl('rec-estado');
    estado.textContent = c.hay ? 'Cambios sin guardar' : 'Sin cambios';
    estado.classList.toggle('pendiente', c.hay);
    const partes = [
        c.agregados.length && recPlural(c.agregados.length, 'agregado', 'agregados'),
        c.modificados.length && recPlural(c.modificados.length, 'modificado', 'modificados'),
        c.quitados.length && recPlural(c.quitados.length, 'quitado', 'quitados')
    ].filter(Boolean);
    recEl('rec-resumen').textContent = c.errores.length
        ? `${recPlural(c.errores.length, 'cantidad', 'cantidades')} por corregir`
        : partes.join(' · ') || 'No hay cambios por guardar';
    recEl('rec-guardar').disabled = !c.hay || c.errores.length > 0 || REC.guardando;
}

// ---------- Guardar ----------
async function guardarRecetaDB() {
    const c = recCambios();
    if (!REC.producto || REC.guardando || !c.hay || c.errores.length) return;
    const grupo = (titulo, items, texto) => !items.length ? '' : `<h3>${titulo} (${items.length})</h3><ul>${items.map(i =>
        `<li>${escapeHtmlCfg(recCodigo(i.nombreInsumo))}<span>${escapeHtmlCfg(texto(i))}</span></li>`).join('')}</ul>`;
    const conUnidad = i => `${recNumero(i.cantidad)} ${prodUnidad(i.unimed, i.nombreUnidad)}`;
    const vacia = !REC.items.length;
    if (!await recPreguntar({
        titulo: vacia ? 'La receta quedará vacía' : '¿Guardar la receta?',
        cuerpo: `<p><strong>${escapeHtmlCfg(recCodigo(REC.producto.Nombre))}</strong></p>`
            + (vacia ? '<p class="rec-alerta">Se quitarán todos los insumos y el producto quedará sin receta.</p>' : '')
            + grupo('Agregados', c.agregados, conUnidad)
            + grupo('Modificados', c.modificados, i => `${i.unimed === i.base.unimed ? recNumero(i.base.cantidad) : conUnidad(i.base)} → ${conUnidad(i)}`)
            + grupo('Quitados', c.quitados, conUnidad),
        aceptar: vacia ? 'Guardar vacía' : 'Guardar receta', peligro: vacia
    })) return;

    const items = REC.items.map(({ codInsumo, nombreInsumo, unimed, nombreUnidad, cantidad, tipo, tipoNombre }) =>
        ({ codInsumo, nombreInsumo, unimed, nombreUnidad, cantidad, tipo, tipoNombre }));
    const boton = recEl('rec-guardar');
    REC.guardando = true;
    recEl('rec-editor').inert = true;
    boton.classList.add('ocupado');
    recMensaje('Guardando receta…');
    recActualizar();
    try {
        await recFetch('', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ codProd: REC.producto.CodPro, items })
        });
        REC.base = items;
        REC.items = items.map(recDesdeBase);
        recPintarLista();
        recMensaje('Receta guardada correctamente.', 'ok');
    } catch (error) {
        console.error(error);
        recMensaje(error.respondio ? error.message : 'No se pudo confirmar el guardado. Revise la conexión y vuelva a guardar.', 'error');
    } finally {
        REC.guardando = false;
        recEl('rec-editor').inert = false;
        boton.classList.remove('ocupado');
        recActualizar();
    }
}

// ---------- Inicio ----------
const recBuscaProducto = recBuscador({
    input: 'rec-prod-search', lista: 'rec-prod-lista', alElegir: recAbrir,
    alEscribir: () => { REC.carga?.abort(); recErrorCarga(''); recMostrar('buscar'); },
    vacio: 'No se encontraron productos. Pruebe con otro nombre, código o tipo.',
    consulta: q => `/productos/buscar?${new URLSearchParams({ q, empresa: recEl('rec-filter-empresa').value, tipo: recEl('rec-filter-tipo').value })}`
});
const recBuscaInsumo = recBuscador({
    input: 'rec-ins-search', lista: 'rec-ins-lista', alElegir: recElegirInsumo, alEscribir: recSoltarInsumo,
    vacio: 'No se encontraron insumos. Pruebe con otro nombre o código.',
    consulta: q => `/insumos/buscar?${new URLSearchParams({ q, empresa: recEl('rec-filter-empresa').value })}`
});
recEl('rec-filter-empresa').onchange = recEl('rec-filter-tipo').onchange = limpiarBusquedaReceta;
recEl('rec-cambiar').onclick = recCambiarProducto;
recEl('rec-agregar').onsubmit = recAgregar;
recEl('rec-ins-cant').oninput = () => recErrorInsumo('');
recEl('rec-guardar').onclick = guardarRecetaDB;
window.addEventListener('beforeunload', event => {
    if (REC.producto && recCambios().hay) { event.preventDefault(); event.returnValue = ''; }
});

// La distribución depende del ancho útil de la vista, que cambia con el menú lateral.
// Guardar se mueve en el documento para que el orden del teclado coincida con lo que se ve.
new ResizeObserver(() => requestAnimationFrame(() => {
    const ancho = recEl('view-recetas').clientWidth;
    if (!ancho) return; // vista oculta
    const vista = recEl('view-recetas'), amplio = ancho >= 900;
    vista.classList.toggle('rec-amplio', amplio);
    vista.classList.toggle('rec-estrecho', ancho < 600);
    const destino = amplio ? recEl('rec-lado') : recEl('rec-cuerpo');
    if (recEl('rec-pie').parentElement !== destino) destino.append(recEl('rec-pie'));
})).observe(recEl('view-recetas'));
