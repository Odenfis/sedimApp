// Productos Almacén. El modo del formulario es independiente de los permisos de empresa.
const prodEl = id => document.getElementById(id);
const prodForm = prodEl('form-producto');
const prodModal = prodEl('modal-producto');
let prodPage = 1;
let prodBusqueda, prodCodigo, prodClases;
let prodAbriendo = false;
let prodOrigen;
let prodIgv = 18, prodIgvv = 10;
let prodFicha = null;    // producto tal como está en la base; null en un alta
let prodInicial = {};    // valores mostrados al abrir, para saber qué cambió el usuario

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

// Conserva el valor actual aunque ya no figure en la lista.
function prodValorActual(id, valor, texto) {
    const select = prodEl(id);
    if (valor && ![...select.options].some(o => o.value === valor)) select.add(new Option(texto, valor));
    select.value = valor;
}

// La unidad 2 no tiene fila en Tablas(536); el resto del sistema la trata como Kilos.
function prodUnidad(unimed, nombre) {
    return (nombre || '').trim() || (Number(unimed) === 2 ? 'Kilos' : Number(unimed) ? 'Unidad ' + unimed : 'Sin unidad');
}

async function cargarClases(linea, clase = null) {
    prodClases?.abort();
    prodClases = new AbortController();
    prodOpciones('p-clase', [], '', '');
    prodEl('prod-error').textContent = '';
    try {
        const items = await prodDatos('clases/' + encodeURIComponent(linea), prodClases.signal);
        prodOpciones('p-clase', items, 'CodClase', 'Descripcion');
        if (clase != null) {
            prodValorActual('p-clase', String(clase), (prodFicha?.ClaseNombre || 'Clase ' + clase).trim() + ' (no es de esta línea)');
        }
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
const prodEsInsumo = () => ['1', '2'].includes(prodEl('p-tipo').value);
const prodImporte = valor => String(Number(valor) || 0);
const prodDifiere = (id, inicial) => prodEl(id).value === '' || Number(prodEl(id).value) !== Number(inicial);
const prodAfectoCambio = () => prodEl('p-afecto').checked !== prodInicial.afecto;
const prodCostoCambio = () => prodDifiere('p-costoreal', prodInicial.costo) || (!prodEsInsumo() && prodAfectoCambio());
const prodPrecioCambio = () => prodDifiere('p-preciofinal', prodInicial.precio) || prodAfectoCambio();

// Insumos: el costo se ingresa sin IGV y se graba igual en Costo y CosReal. Platos y servicios: se ingresa con IGV.
// Mientras no se edite, se muestra lo que hay en la base.
function calcularPrecios() {
    const insumo = prodEsInsumo(), ingresado = prodEl('p-costoreal').value;
    prodEl('p-costoreal-label').textContent = insumo ? 'Costo sin IGV' : 'Costo real';
    prodEl('p-costo-label').textContent = insumo ? 'Último costo sin IGV' : 'Costo sin IGV';
    prodEl('p-costoreal').step = insumo ? '0.0001' : '0.01';
    prodEl('p-costo').value = prodFicha && !prodCostoCambio()
        ? prodImporte(insumo ? prodFicha.CosReal : prodFicha.Costo)
        : insumo ? ingresado : prodBase(ingresado, prodIgv);
}
function calcularVenta() {
    prodEl('p-pventa').value = prodFicha && !prodPrecioCambio()
        ? prodImporte(prodFicha.PventaMa) : prodBase(prodEl('p-preciofinal').value, prodIgvv);
}

// El importe que se ingresa cambia de sentido entre insumos y platos; lo que el usuario ya escribió se respeta.
function cambiarTipoProducto() {
    if (prodFicha) {
        const escrito = prodDifiere('p-costoreal', prodInicial.costo);
        prodInicial.costo = prodEsInsumo() ? prodImporte(prodFicha.Costo) : Number(prodFicha.CosReal).toFixed(2);
        if (!escrito) prodEl('p-costoreal').value = prodInicial.costo;
    }
    calcularPrecios();
}

function avisarRecetas() {
    const aviso = prodEl('p-recetas'), n = prodFicha?.EnRecetas || 0;
    const cambio = n > 0 && prodEl('p-unimed').value !== prodInicial.unidad;
    aviso.classList.toggle('prod-aviso', cambio);
    aviso.textContent = !n ? '' : 'Se usa como insumo en ' + n + (n === 1 ? ' receta.' : ' recetas.')
        + (cambio ? ' Al cambiar la unidad, las cantidades de esas recetas, el stock y el costo no se convierten: revíselos.' : '');
    return cambio;
}

const prodIconos = {
    edit: 'M14 6l3 3M5 15L17 3a2 2 0 0 1 3 3L8 18l-5 2zM13 21h8',
    trash: 'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7'
};

function prodFila(p) {
    const row = document.createElement('tr');
    const codigo = p.CodPro.trim();
    const stock = Number(p.Stock);
    const tipo = ['', 'Insumo', 'Insumo - Producto', 'Producto', 'Servicio'][p.Tipo] || '—';
    const valores = [codigo, p.Nombre, tipo, p.Linea || '—', prodUnidad(p.Unimed, p.UnidadNombre), stock, Number(p.Costo).toFixed(2), Number(p.PventaMa).toFixed(2)];
    valores.forEach((valor, i) => {
        const cell = row.insertCell();
        cell.dataset.label = ['Código', 'Nombre', 'Tipo', 'Línea', 'Unidad', 'Stock', 'Costo sin IGV', 'Venta sin IGV'][i];
        if (i === 5 && stock <= 0) {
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
        empresa: prodEl('prod-filter-empresa').value, tipo: prodEl('prod-filter-tipo').value, q: prodEl('prod-search').value.trim(), page: prodPage
    });
    if (reset) prodEl('prod-status').textContent = '';
    function mensaje(texto) {
        tbody.replaceChildren();
        const cell = tbody.insertRow().insertCell();
        cell.colSpan = 9;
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
        const es07 = !!p && p.CodPro.startsWith('07'); // códigos antiguos de Cocineria
        prodForm.reset();
        prodFicha = p;
        prodInicial = {};
        prodForm.dataset.modo = codigo ? 'editar' : 'alta';
        prodEl('prod-error').textContent = '';
        empresa.value = !codigo ? filtro : es07 ? '02' : p.CodPro.trim().slice(0, 2);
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
        prodOpciones('p-tipo', es07 ? listas.tipos.filter(t => t.id < 3) : listas.tipos, 'id', 'nombre');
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
            prodValorActual('p-unimed', String(p.Unimed ?? 0), prodUnidad(p.Unimed));
            prodEl('p-costoreal').value = prodEsInsumo() ? prodImporte(p.Costo) : Number(p.CosReal).toFixed(2);
            prodEl('p-preciofinal').value = (p.PventaMa * (p.Afecto ? 1 + prodIgvv / 100 : 1)).toFixed(2);
            prodEl('p-tempmax').value = p.TemMax;
            prodEl('p-tempmin').value = p.TemMin;
            prodEl('p-comision').value = p.Comision || 0;
            prodInicial = {
                costo: prodEl('p-costoreal').value, precio: prodEl('p-preciofinal').value, afecto: prodEl('p-afecto').checked,
                comision: prodEl('p-comision').value, unidad: prodEl('p-unimed').value
            };
            cargarClases(p.Clinea, p.Clase);
        } else {
            prodOpciones('p-clase', [], '', '');
            if (prodEl('prod-filter-tipo').value) prodEl('p-tipo').value = prodEl('prod-filter-tipo').value;
            generarCodigoProducto();
        }
        calcularPrecios();
        calcularVenta();
        avisarRecetas();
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
    if (prodForm.dataset.guardando || !prodEl('p-codigo').value) return;
    const aviso = avisarRecetas() ? prodEl('p-recetas').textContent + '\n\n' : '';
    if (!confirm(aviso + '¿Guardar este producto?')) return;
    const valor = id => prodEl('p-' + id).value;
    const data = {
        isNew: prodForm.dataset.modo === 'alta', CodPro: valor('codigo'), CodBar: valor('codbar'),
        Nombre: valor('nombre'), Clinea: valor('linea'), Clase: valor('clase'), CodProv: valor('proveedor'),
        Peso: valor('peso'), Afecto: prodEl('p-afecto').checked, Tipo: valor('tipo'), Unimed: valor('unimed'),
        Comision: valor('comision'), Costo: valor('costo'), PventaMa: valor('preciofinal'),
        TemMax: valor('tempmax'), TemMin: valor('tempmin'), CosReal: valor('costoreal'),
        costoEditado: prodCostoCambio(), precioEditado: prodPrecioCambio(),
        comisionEditada: prodDifiere('p-comision', prodInicial.comision)
    };
    prodForm.dataset.guardando = '1';
    prodEl('prod-save').disabled = true;
    try {
        const res = await fetch('/api/productos', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data)
        });
        if (!res.ok) {
            prodEl('prod-error').textContent = (await res.json().catch(() => ({}))).message || 'No se pudo guardar el producto.';
            return;
        }
        delete prodForm.dataset.guardando;
        cerrarProducto();
        if (data.isNew) {
            prodEl('prod-filter-empresa').value = valor('empresa-gen');
            prodEl('prod-search').value = prodEl('prod-filter-tipo').value = '';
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
    const avisos = [];
    if (stock) avisos.push('Stock actual: ' + stock + '. El saldo es ' + (stock < 0 ? 'negativo.' : 'positivo.'));
    if (p.EnRecetas) avisos.push('Se usa como insumo en ' + p.EnRecetas + (p.EnRecetas === 1 ? ' receta' : ' recetas') + ', que lo seguirán teniendo.');
    prodEl('prod-warning').hidden = !avisos.length;
    prodEl('prod-warning').textContent = avisos.join(' ');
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
