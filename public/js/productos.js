// Productos Almacén. El modo del formulario es independiente de los permisos de empresa.
const prodEl = id => document.getElementById(id);
const prodForm = prodEl('form-producto');
const prodModal = prodEl('modal-producto');
let prodPage = 1;
let prodBusqueda, prodCodigo, prodClases;
let prodAbriendo = false;
let prodOrigen;
let prodIgv = 18, prodIgvv = 10;

async function prodDatos(ruta, signal) {
    const res = await fetch('/api/productos/' + ruta, { signal });
    if (!res.ok) throw new Error(res.status === 404 ? 'El producto ya no está activo.' : 'No se pudieron cargar los datos.');
    return res.json();
}

function prodOpciones(id, items, clave, texto) {
    const inicio = new Option('Seleccione', '', true, true);
    inicio.disabled = true;
    prodEl(id).replaceChildren(inicio, ...items.map(item => new Option(item[texto], String(item[clave]).trim())));
}

async function cargarClases(linea, clase = null) {
    prodClases?.abort();
    prodClases = new AbortController();
    prodOpciones('p-clase', [], '', '');
    prodEl('prod-error').textContent = '';
    try {
        const items = await prodDatos('clases/' + encodeURIComponent(linea), prodClases.signal);
        prodOpciones('p-clase', items, 'CodClase', 'Descripcion');
        if (clase != null) prodEl('p-clase').value = clase;
    } catch (error) {
        if (error.name !== 'AbortError') prodEl('prod-error').textContent = 'No se cargaron las clases. Vuelva a seleccionar la línea.';
    }
}

async function generarCodigoProducto() {
    if (prodForm.dataset.modo !== 'alta') return;
    prodCodigo?.abort();
    prodCodigo = new AbortController();
    const empresa = prodEl('p-empresa-gen').value;
    prodEl('p-codigo').value = '';
    prodEl('prod-save').disabled = true;
    prodEl('prod-error').textContent = '';
    try {
        const { codigo } = await prodDatos('nuevo-codigo/' + empresa, prodCodigo.signal);
        if (!codigo?.startsWith(empresa)) throw new Error();
        prodEl('p-codigo').value = codigo;
        prodEl('prod-save').disabled = false;
    } catch (error) {
        if (error.name !== 'AbortError') prodEl('prod-error').textContent = 'No se pudo generar el código. Vuelva a abrir el formulario.';
    }
}

function prodBase(total, tasa) {
    return (Number(total) / (prodEl('p-afecto').checked ? 1 + tasa / 100 : 1)).toFixed(2);
}
function calcularPrecios() {
    prodEl('p-costo').value = prodBase(prodEl('p-costoreal').value, prodIgv);
}
function calcularVenta() {
    prodEl('p-pventa').value = prodBase(prodEl('p-preciofinal').value, prodIgvv);
}

const prodIconos = {
    edit: 'M14 6l3 3M5 15L17 3a2 2 0 0 1 3 3L8 18l-5 2zM13 21h8',
    trash: 'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7'
};

function prodFila(p) {
    const row = document.createElement('tr');
    const codigo = p.CodPro.trim();
    const stock = Number(p.Stock);
    const valores = [codigo, p.Nombre, p.Linea || '—', stock, Number(p.Costo).toFixed(2), Number(p.PventaMa).toFixed(2)];
    valores.forEach((valor, i) => {
        const cell = row.insertCell();
        cell.dataset.label = ['Código', 'Nombre', 'Línea', 'Stock', 'Costo sin IGV', 'Venta sin IGV'][i];
        if (i === 3 && stock <= 0) {
            const badge = document.createElement('span');
            badge.className = stock < 0 ? 'prod-negative' : 'prod-empty';
            badge.textContent = stock < 0 ? 'Negativo · ' + stock : 'Agotado · 0';
            cell.append(badge);
        } else cell.textContent = valor;
    });
    const acciones = row.insertCell();
    for (const [nombre, icono, accion] of [
        ['Editar', 'edit', () => abrirModalProducto(codigo)],
        ['Eliminar', 'trash', () => eliminarProducto(p)]
    ]) {
        const button = document.createElement('button');
        button.title = nombre + ' ' + codigo;
        button.setAttribute('aria-label', button.title);
        button.className = 'prod-' + icono;
        button.innerHTML = `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${prodIconos[icono]}"/></svg>`;
        button.onclick = accion;
        acciones.append(button);
    }
    return row;
}

async function buscarProductos(reset = false) {
    prodBusqueda?.abort();
    prodBusqueda = new AbortController();
    if (reset) prodPage = 1;
    const tbody = prodEl('productos-table').tBodies[0];
    const anterior = prodEl('prod-prev'), siguiente = prodEl('prod-next');
    anterior.disabled = siguiente.disabled = true;
    const params = new URLSearchParams({
        empresa: prodEl('prod-filter-empresa').value, q: prodEl('prod-search').value.trim(), page: prodPage
    });
    if (reset) prodEl('prod-status').textContent = '';
    function mensaje(texto) {
        tbody.replaceChildren();
        const cell = tbody.insertRow().insertCell();
        cell.colSpan = 7;
        cell.textContent = texto;
    }
    mensaje('Cargando productos…');
    try {
        const productos = await prodDatos('buscar?' + params, prodBusqueda.signal);
        if (!productos.length && prodPage > 1) return cambiarPaginaProducto(-1);
        if (!productos.length) mensaje('No se encontraron productos. Prueba con otro nombre o código.');
        else tbody.replaceChildren(...productos.map(prodFila));
        prodEl('prod-page-info').textContent = 'Página ' + prodPage;
        anterior.disabled = prodPage === 1;
        siguiente.disabled = productos.length < 50;
    } catch (error) {
        if (error.name !== 'AbortError') mensaje('No se pudo cargar el listado. Vuelve a buscar.');
    }
}

function cambiarPaginaProducto(delta) {
    prodPage = Math.max(1, prodPage + delta);
    return buscarProductos();
}

async function abrirModalProducto(codigo = null) {
    if (prodAbriendo) return;
    prodAbriendo = true;
    prodOrigen = document.activeElement;
    const empresa = prodEl('p-empresa-gen');
    const filtro = prodEl('prod-filter-empresa').value;
    const estado = prodEl('prod-status');
    estado.textContent = 'Cargando ficha…';
    try {
        const [listas, p] = await Promise.all([prodDatos('listas'), codigo ? prodDatos(encodeURIComponent(codigo)) : null]);
        if (filtro !== prodEl('prod-filter-empresa').value || prodEl('view-prod-almacen').style.display === 'none') {
            estado.textContent = '';
            return;
        }
        prodForm.reset();
        prodForm.dataset.modo = codigo ? 'editar' : 'alta';
        prodEl('prod-error').textContent = '';
        empresa.value = codigo ? p.CodPro.trim().slice(0, 2) : filtro;
        if (!empresa.value || empresa.value !== filtro || empresa.selectedOptions[0].hidden) {
            throw new Error('El producto no corresponde a la empresa seleccionada.');
        }
        empresa.disabled = !!codigo || [...empresa.options].filter(o => !o.hidden).length === 1;
        prodEl('modal-producto-title').textContent = codigo ? 'Editar producto' : 'Nuevo producto';
        prodEl('prod-save').textContent = codigo ? 'Guardar cambios' : 'Registrar producto';
        prodEl('prod-save').disabled = false;
        prodOpciones('p-linea', listas.lineas, 'CodLinea', 'Descripcion');
        prodOpciones('p-proveedor', listas.proveedores, 'CodProv', 'Razon');
        prodOpciones('p-unimed', listas.unidades, 'n_numero', 'c_describe');
        prodOpciones('p-tipo', listas.tipos, 'id', 'nombre');
        prodIgv = listas.valores?.find(v => v.c_valor.trim() === 'Igv')?.n_valor ?? 18;
        prodIgvv = listas.valores?.find(v => v.c_valor.trim() === 'Igvv')?.n_valor ?? 10.5;
        lockComision();
        if (p) {
            prodEl('p-codigo').value = p.CodPro.trim();
            prodEl('p-codbar').value = String(p.CodBar ?? '').trim();
            prodEl('p-nombre').value = p.Nombre.trim();
            prodEl('p-linea').value = p.Clinea;
            prodEl('p-proveedor').value = String(p.CodProv ?? '').trim();
            prodEl('p-peso').value = p.Peso;
            prodEl('p-stock').value = p.Stock ?? 0;
            prodEl('p-afecto').checked = p.Afecto;
            prodEl('p-tipo').value = p.Tipo;
            prodEl('p-unimed').value = p.Unimed;
            prodEl('p-costoreal').value = Number(p.CosReal).toFixed(2);
            prodEl('p-preciofinal').value = (p.PventaMa * (p.Afecto ? 1 + prodIgvv / 100 : 1)).toFixed(2);
            prodEl('p-tempmax').value = p.TemMax;
            prodEl('p-tempmin').value = p.TemMin;
            prodEl('p-comision').value = p.Comision || 0;
            calcularPrecios();
            calcularVenta();
            cargarClases(p.Clinea, p.Clase);
        } else {
            prodOpciones('p-clase', [], '', '');
            generarCodigoProducto();
        }
        estado.textContent = '';
        prodModal.style.display = 'grid';
        prodModal.querySelector('.prod-fields').scrollTop = 0;
        prodEl('p-nombre').focus({ preventScroll: true });
    } catch (error) {
        estado.textContent = error.message;
    } finally {
        prodAbriendo = false;
    }
}

function cerrarProducto() {
    if (prodForm.dataset.guardando) return;
    prodCodigo?.abort();
    prodClases?.abort();
    closeModal('modal-producto');
    prodOrigen?.focus();
}

prodModal.addEventListener('keydown', event => {
    if (event.key === 'Escape') cerrarProducto();
    if (event.key !== 'Tab') return;
    const campos = prodModal.querySelectorAll('button:enabled, input:enabled, select:enabled');
    const primero = campos[0], ultimo = campos[campos.length - 1];
    if (event.target === (event.shiftKey ? primero : ultimo)) {
        event.preventDefault();
        (event.shiftKey ? ultimo : primero).focus();
    }
});

prodForm.onsubmit = async event => {
    event.preventDefault();
    if (prodForm.dataset.guardando || !prodEl('p-codigo').value || !confirm('¿Guardar este producto?')) return;
    const valor = id => prodEl('p-' + id).value;
    const data = {
        isNew: prodForm.dataset.modo === 'alta', CodPro: valor('codigo'), CodBar: valor('codbar'),
        Nombre: valor('nombre'), Clinea: valor('linea'), Clase: valor('clase'), CodProv: valor('proveedor'),
        Peso: valor('peso'), Afecto: prodEl('p-afecto').checked, Tipo: valor('tipo'), Unimed: valor('unimed'),
        Comision: valor('comision'), Costo: valor('costo'), PventaMa: valor('preciofinal'),
        TemMax: valor('tempmax'), TemMin: valor('tempmin'), CosReal: valor('costoreal')
    };
    prodForm.dataset.guardando = '1';
    prodEl('prod-save').disabled = true;
    try {
        const res = await fetch('/api/productos', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data)
        });
        if (!res.ok) {
            prodEl('prod-error').textContent = res.status === 404 ? 'El producto ya no está activo.' : 'No se pudo guardar el producto.';
            return;
        }
        delete prodForm.dataset.guardando;
        cerrarProducto();
        if (data.isNew) {
            prodEl('prod-filter-empresa').value = valor('empresa-gen');
            prodEl('prod-search').value = '';
        }
        buscarProductos(data.isNew);
        prodEl('prod-status').textContent = 'Producto ' + data.CodPro + ' guardado.';
    } catch {
        prodEl('prod-error').textContent = 'No se pudo confirmar el guardado. Revisa la conexión.';
    } finally {
        delete prodForm.dataset.guardando;
        prodEl('prod-save').disabled = false;
    }
};

function eliminarProducto(p) {
    const dialog = prodEl('prod-delete');
    const codigo = p.CodPro.trim();
    const stock = Number(p.Stock);
    const empresa = prodEl('prod-filter-empresa').selectedOptions[0].textContent;
    prodEl('prod-target').textContent = codigo + ' · ' + p.Nombre.trim() + ' · ' + empresa;
    prodEl('prod-warning').hidden = stock === 0;
    prodEl('prod-warning').textContent = 'Stock actual: ' + stock + '. El saldo es ' + (stock < 0 ? 'negativo.' : 'positivo.');
    const boton = prodEl('prod-confirm');
    boton.onclick = async () => {
        boton.disabled = true;
        dialog.oncancel = event => event.preventDefault();
        dialog.querySelector('.prod-neutral').disabled = true;
        const estado = prodEl('prod-status');
        try {
            const res = await fetch('/api/productos/' + encodeURIComponent(codigo) + '?stock=' + stock, { method: 'DELETE' });
            estado.textContent = res.ok ? 'Producto ' + codigo + ' eliminado del catálogo activo.'
                : (await res.json().catch(() => ({}))).message || 'No se pudo eliminar el producto.';
        } catch {
            estado.textContent = 'No se pudo confirmar la baja. Revisa el listado.';
        } finally {
            dialog.close();
            dialog.oncancel = null;
            boton.disabled = dialog.querySelector('.prod-neutral').disabled = false;
            buscarProductos();
        }
    };
    dialog.showModal();
}
