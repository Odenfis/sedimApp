let appData = null;
let reportPage = 1;
let reportFilters = {};
let reportDebounceTimer;

// Variables Modales
let currentSedeIdForComp = null;
let currentCompId = null;
let currentAreaIdForSede = null;
let currentSedeId = null;

//variables globales
let prodPage = 1;
let GLOBAL_IGV_PCT = 18;
let GLOBAL_IGVV_PCT = 10;

//variables reporte cargos caja
let reportCargosPage = 1;
let reportCargosFilters = {};
let reportCargosDebounceTimer;

// Variables Recetas
let recetaItems = []; // Array temporal de la receta actual
let debounceReceta;

//Variables para reporte de CtaProveedores
let spPage = 1;
let spDebounceTimer;

// Usuario de la sesión actual (se llena al cargar /api/session y al volver a iniciar sesión)
let USUARIO_ACTUAL = null;


// ==========================================
//  INICIO
// ==========================================
document.addEventListener("DOMContentLoaded", async () => {
    // Registrar plugin datalabels globalmente
    if (typeof Chart !== 'undefined' && typeof ChartDataLabels !== 'undefined') {
        Chart.register(ChartDataLabels);
    }

    const savedTheme = localStorage.getItem('theme') || 'light';
    document.documentElement.setAttribute('data-theme', savedTheme);
    updateIcon(savedTheme);

    const today = new Date().toISOString().split('T')[0];
    document.querySelectorAll('input[type="date"]').forEach(input => input.value = today);

    // CORRECCIÓN: Aplicar fecha de hoy solo a inputs que NO sean del reporte de saldos
    document.querySelectorAll('input[type="date"]').forEach(input => {
        if (input.id !== 'sp-fecha-inicio' && input.id !== 'sp-fecha-fin') {
            input.value = today;
        }
    });

    inicializarAnioCargo();

    // Año reporte
    const yearSelect = document.getElementById('rep-anio');
    const audAnioSelect = document.getElementById('aud-anio');

    if (yearSelect) {
        const currentYear = new Date().getFullYear();
        for (let i = 0; i < 5; i++) {
            const opt = document.createElement('option');
            opt.value = currentYear - i; opt.innerText = currentYear - i;
            yearSelect.appendChild(opt);
        }
    }

    if (audAnioSelect) {
        const currentYear = new Date().getFullYear();
        for (let i = 0; i < 5; i++) {
            const opt = document.createElement('option');
            opt.value = currentYear - i;
            opt.innerText = currentYear - i;
            audAnioSelect.appendChild(opt);
        }
    }

    // Llenar combo de empresas para la nueva vista
    cargarEmpresasAuditoria();
    // Llenar selector de año para la nueva vista
    const audDocAnio = document.getElementById('aud-doc-anio');
    if (audDocAnio) {
        const currentYear = new Date().getFullYear();
        for (let i = 0; i < 5; i++) {
            const opt = document.createElement('option');
            opt.value = currentYear - i; opt.innerText = currentYear - i;
            audDocAnio.appendChild(opt);
        }
    }

    // Llenar select año Cargos Caja
    const yearSelectC = document.getElementById('repc-anio');
    if (yearSelectC) {
        const currentYear = new Date().getFullYear();
        for (let i = 0; i < 5; i++) {
            const opt = document.createElement('option');
            opt.value = currentYear - i; opt.innerText = currentYear - i;
            yearSelectC.appendChild(opt);
        }
    }

    try {
        const res = await fetch('/api/session');
        if (!res.ok) window.location.href = '/login.html';
        else {
            const data = await res.json();
            const user = data.user;
            USUARIO_ACTUAL = user;
            try { mostrarUsuarioSidebar(user); } catch (errUsuario) { console.warn('No se pudo mostrar el usuario en el sidebar', errUsuario); }
            aplicarPermisos(user.permisos, user.rol);
            aplicarAlcanceEmpresas(user.empresas || []);
            if (user.permisos.includes('equipos')) fetchData();
            if (user.permisos.includes('usuarios')) { loadUsers(); loadRolesSelect(); }
            if (user.permisos.includes('reportes')) {
                cargarReporte(1);       // Carga reporte de Insumos (existente)
                cargarEmpresasReporte(); // NUEVO: Carga el combo y luego el reporte de Cargos
            }
        }
    } catch (e) { window.location.href = '/login.html'; }

    // Eventos Filtros Reporte
    document.querySelectorAll('.col-filter').forEach(input => {
        input.addEventListener('keyup', (e) => {
            clearTimeout(reportDebounceTimer);
            reportFilters[e.target.dataset.col] = e.target.value;
            reportDebounceTimer = setTimeout(() => cargarReporte(1), 500);
        });
    });

    // Listener Filtros Cargos Caja
    document.querySelectorAll('.col-filter-cargos').forEach(input => {
        input.addEventListener('keyup', (e) => {
            clearTimeout(reportCargosDebounceTimer);
            reportCargosFilters[e.target.dataset.col] = e.target.value;
            reportCargosDebounceTimer = setTimeout(() => cargarReporteCargos(1), 500);
        });
    });

    // Actualizar labels del select Turno (Día/Noche) según sede seleccionada
    const veEmpresa = document.getElementById('ve-empresa');
    if (veEmpresa) {
        veEmpresa.addEventListener('change', actualizarTurnoLabels);
        actualizarTurnoLabels();
    }

    setupSidebarNavigation();

});

// ==========================================
//  NAVEGACIÓN
// ==========================================
function aplicarPermisos(permisos, rol = '') {
    const menuItems = document.querySelectorAll('.sidebar li[data-module]');
    menuItems.forEach(item => item.classList.add('permission-hidden'));

    // Mapeo manual para asegurar compatibilidad
    // Se usó data-module en el HTML anterior --> esto funciona directo
    // Si no, agregamos un fallback simple por nombres
    const permisosUsuario = permisos || [];
    menuItems.forEach(item => {
        const mod = item.getAttribute('data-module');
        if (permisosUsuario.includes(mod)) item.classList.remove('permission-hidden');
    });

    document.querySelectorAll('[data-admin-only]').forEach(item => {
        const admin = String(rol).trim().toLowerCase() === 'administrador';
        item.hidden = !admin;
        item.classList.toggle('permission-hidden', !admin);
    });

    updateSidebarSectionVisibility();
}

function aplicarAlcanceEmpresas(empresas) {
    const codigos = new Set(empresas.map(e => String(e.codigo_producto)));
    const ventas = new Set(empresas.map(e => String(e.nombre_ventas)));
    const selectsPorCodigo = ['empresa-select', 'rev-empresa', 'prod-filter-empresa', 'rec-filter-empresa', 'rep-empresa', 'p-empresa-gen'];

    selectsPorCodigo.forEach(id => {
        const select = document.getElementById(id);
        if (!select) return;
        [...select.options].forEach(option => {
            if (option.value) option.hidden = !codigos.has(option.value);
        });
        const primera = [...select.options].find(option => option.value && codigos.has(option.value));
        if (primera && (!codigos.has(select.value) || select.selectedOptions[0]?.hidden)) select.value = primera.value;
        if (empresas.length === 1) select.disabled = true;
    });

    ['ve-empresa', 'vm-empresa'].forEach(id => {
        const ventasSelect = document.getElementById(id);
        if (!ventasSelect) return;
        [...ventasSelect.options].forEach(option => { if (option.value) option.hidden = !ventas.has(option.value); });
        const primera = [...ventasSelect.options].find(option => option.value && ventas.has(option.value));
        if (primera && !ventas.has(ventasSelect.value)) ventasSelect.value = primera.value;
        if (empresas.length === 1) ventasSelect.disabled = true;
    });
}

function updateSidebarSectionVisibility() {
    document.querySelectorAll('.nav-section').forEach(section => {
        const visibleItems = [...section.querySelectorAll('.nav-list > li')]
            .some(item => !item.classList.contains('permission-hidden'));
        section.hidden = !visibleItems;
    });
}

function setSubmenuOpen(submenu, shouldOpen) {
    if (!submenu) return;

    if (shouldOpen) {
        document.querySelectorAll('.sidebar .submenu.open').forEach(openSubmenu => {
            if (openSubmenu !== submenu) {
                openSubmenu.classList.remove('open');
                const toggle = openSubmenu.previousElementSibling;
                if (toggle) toggle.setAttribute('aria-expanded', 'false');
            }
        });
    }

    submenu.classList.toggle('open', shouldOpen);
    const toggle = submenu.previousElementSibling;
    if (toggle) toggle.setAttribute('aria-expanded', String(shouldOpen));
}

function clearSidebarSearch() {
    const input = document.getElementById('sidebar-search-input');
    if (!input) return;
    input.value = '';
    filterSidebarNavigation('');
}

function filterSidebarNavigation(rawQuery) {
    const query = rawQuery.trim().toLocaleLowerCase('es-PE');
    const search = document.querySelector('.sidebar-search');
    if (search) search.classList.toggle('has-query', Boolean(query));

    document.querySelectorAll('.nav-section').forEach(section => {
        let sectionHasMatch = false;

        section.querySelectorAll('.nav-list > li').forEach(item => {
            if (item.classList.contains('permission-hidden')) return;

            const label = item.querySelector(':scope > span, :scope > .submenu-toggle span')?.textContent || '';
            const submenu = item.querySelector(':scope > .submenu');
            const ownMatch = label.toLocaleLowerCase('es-PE').includes(query);
            let childMatch = false;

            if (submenu) {
                submenu.querySelectorAll(':scope > li').forEach(child => {
                    const canSeeChild = !child.classList.contains('permission-hidden');
                    const matches = canSeeChild && child.textContent.toLocaleLowerCase('es-PE').includes(query);
                    child.hidden = Boolean(query) && !matches;
                    childMatch ||= matches;
                });
                const showSubmenu = Boolean(query) && (ownMatch || childMatch);
                submenu.classList.toggle('open', showSubmenu);
                const toggle = submenu.previousElementSibling;
                if (toggle) toggle.setAttribute('aria-expanded', String(showSubmenu));
            }

            const matches = !query || ownMatch || childMatch;
            item.hidden = !matches;
            sectionHasMatch ||= matches;
        });

        section.hidden = !sectionHasMatch;
    });
}

function closeSidebarFlyout() {
    const flyout = document.getElementById('sidebar-flyout');
    if (!flyout) return;
    flyout.classList.remove('open');
    flyout.setAttribute('aria-hidden', 'true');
    flyout.innerHTML = '';
}

function openSidebarFlyout(toggle) {
    const sidebar = document.getElementById('sidebar');
    const submenu = toggle?.nextElementSibling;
    const flyout = document.getElementById('sidebar-flyout');
    if (!sidebar?.classList.contains('collapsed') || !submenu || !flyout) return;

    const title = toggle.querySelector('span')?.textContent?.trim() || 'Opciones';
    flyout.innerHTML = `<p class="sidebar-flyout-title">${title}</p><ul>${submenu.innerHTML}</ul>`;
    const rect = toggle.getBoundingClientRect();
    flyout.classList.add('open');
    const maxTop = window.innerHeight - Math.min(flyout.offsetHeight, 300) - 12;
    flyout.style.left = `${rect.right + 10}px`;
    flyout.style.top = `${Math.max(12, Math.min(rect.top, maxTop))}px`;
    flyout.setAttribute('aria-hidden', 'false');
}

function setupSidebarNavigation() {
    const input = document.getElementById('sidebar-search-input');
    const clearButton = document.getElementById('sidebar-search-clear');
    const sidebar = document.getElementById('sidebar');
    const flyout = document.getElementById('sidebar-flyout');
    if (!input || !sidebar) return;

    input.addEventListener('input', () => filterSidebarNavigation(input.value));
    clearButton?.addEventListener('click', () => {
        clearSidebarSearch();
        input.focus();
    });

    document.querySelectorAll('.submenu-toggle').forEach(toggle => {
        toggle.addEventListener('mouseenter', () => openSidebarFlyout(toggle));
        toggle.addEventListener('focus', () => openSidebarFlyout(toggle));
    });

    document.querySelectorAll('.sidebar li[onclick]').forEach(item => {
        item.setAttribute('role', 'button');
        item.tabIndex = 0;
    });

    sidebar.addEventListener('mouseleave', () => {
        window.setTimeout(() => {
            if (!flyout?.matches(':hover')) closeSidebarFlyout();
        }, 120);
    });
    sidebar.addEventListener('focusout', () => {
        window.setTimeout(() => {
            const activeElement = document.activeElement;
            if (!sidebar.contains(activeElement) && !flyout?.contains(activeElement)) closeSidebarFlyout();
        }, 0);
    });
    flyout?.addEventListener('mouseleave', closeSidebarFlyout);
    document.addEventListener('keydown', event => {
        const menuItem = event.target.closest('.sidebar li[onclick], .sidebar-flyout li[onclick]');
        if (menuItem && (event.key === 'Enter' || event.key === ' ')) {
            event.preventDefault();
            menuItem.click();
        }
        if (event.key === 'Escape') closeSidebarFlyout();
    });
}

// ==========================================
//  NAVEGACIÓN (ACTUALIZADA PARA SUBMENÚS)
// ==========================================
function showView(viewName) {
    if (viewName !== 'ingresos-egresos' && typeof iveAlSalirDeVista === 'function') iveAlSalirDeVista();
    // 1. Ocultar todas las secciones
    document.querySelectorAll('.view-section').forEach(el => {
        el.style.display = 'none';
    });

    // 2. Resetear 'active' del menú
    document.querySelectorAll('.sidebar li').forEach(li => li.classList.remove('active'));

    // 3. Mostrar la vista deseada
    const target = document.getElementById(`view-${viewName}`);
    if (target) {
        target.style.display = 'block';

        // --- LÓGICA DE CARGA SEGÚN LA VISTA ---
        if (viewName === 'precios') cargarProductosPrecios();
        if (viewName === 'prod-almacen') buscarProductos();

        if (viewName === 'cierre-turnos') {
            cargarTurnosControl();
        }

        if (viewName === 'reportes-saldo-prov') {
            const fInicio = document.getElementById('sp-fecha-inicio');
            const fFin = document.getElementById('sp-fecha-fin');
            if (fInicio) fInicio.value = "";
            if (fFin) fFin.value = "";
            cargarReporteSaldoProv(1);
        }

        if (viewName === 'cargo-caja-resultado') {
            cargarComboSedeCargo().then(() => cargarCargoResultado());
        }

        if (viewName === 'config-actualizaciones') {
            cargarConfigActualizacion();
        }

        if (viewName === 'reporte-ventas-estadistica') {
            setDefaultVentasFechas();
            cargarEstadisticaVentas();
        }

        if (viewName === 'seguimiento-abonos') inicializarAbonos();

        if (viewName === 'comparativo-banco') {
            inicializarComparativoBanco();
        }

        if (viewName === 'reporte-ventas-mesas') inicializarVentasMesas();

        if (viewName === 'estado-resultados-restaurante') inicializarEstadoResultados();

        if (viewName === 'ingresos-egresos') inicializarIngresosEgresos();

        if (viewName === 'costeo-costo-venta' && typeof cpInicializar === 'function') cpInicializar();

        if (viewName === 'carga-tablas' && typeof ctInicializar === 'function') ctInicializar();
    }

    // 4. Activar visualmente el ítem
    const activeLink = document.querySelector(`.sidebar li[onclick="showView('${viewName}')"]`);
    if (activeLink) {
        activeLink.classList.add('active');
        const parentUl = activeLink.closest('ul.submenu');
        if (parentUl) {
            setSubmenuOpen(parentUl, true);
        }
    }

    closeSidebarFlyout();

    // 5. Cerrar sidebar automáticamente en móvil/tablet
    if (window.innerWidth <= 992) {
        document.getElementById('sidebar').classList.remove('open');
        document.getElementById('mobile-overlay').classList.remove('active');
    }
}

function toggleSubmenu(element) {
    const submenu = element.nextElementSibling;
    if (window.innerWidth > 992 && document.getElementById('sidebar').classList.contains('collapsed')) {
        openSidebarFlyout(element);
        return;
    }
    setSubmenuOpen(submenu, !submenu.classList.contains('open'));
}

function toggleSidebar() {
    const sidebar = document.getElementById('sidebar');
    const overlay = document.getElementById('mobile-overlay');
    const isMobile = window.innerWidth <= 992;
    if (isMobile) {
        sidebar.classList.toggle('open');
        overlay.classList.toggle('active');
        if (sidebar.classList.contains('open')) {
            clearSidebarSearch();
            document.querySelectorAll('.sidebar .submenu.open').forEach(s => setSubmenuOpen(s, false));
        }
    }
    else {
        sidebar.classList.toggle('collapsed');
        closeSidebarFlyout();
        const icon = document.querySelector('.toggle-btn i');
        if (sidebar.classList.contains('collapsed')) { icon.classList.remove('fa-bars'); icon.classList.add('fa-arrow-right'); }
        else { icon.classList.remove('fa-arrow-right'); icon.classList.add('fa-bars'); }
    }
}
window.addEventListener('resize', () => {
    if (window.innerWidth > 992) {
        document.getElementById('sidebar').classList.remove('open');
        document.getElementById('mobile-overlay').classList.remove('active');
    }
    closeSidebarFlyout();
});
async function logout() { await fetch('/api/logout', { method: 'POST' }); window.location.href = '/login.html'; }
function toggleTheme() {
    const current = document.documentElement.getAttribute('data-theme') || 'light';
    const target = current === 'light' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', target);
    localStorage.setItem('theme', target);
    updateIcon(target);
}
function updateIcon(theme) {
    const icon = document.getElementById('theme-icon');
    if (icon) icon.className = theme === 'light' ? 'fas fa-moon' : 'fas fa-sun';
}
function closeModal(id) { document.getElementById(id).style.display = "none"; }

// ==========================================
//  REINGRESO DE SESIÓN (sin salir de la página)
//  Si una petición recibe 401, se pide volver a iniciar sesión en un modal y
//  se resuelve true al entrar con el mismo usuario, o false si se cancela.
// ==========================================
let reingresoPendiente = null;

function pedirReingreso() {
    if (reingresoPendiente) return reingresoPendiente;
    reingresoPendiente = new Promise(resolve => {
        const modal = document.getElementById('modal-reingreso');
        const form = document.getElementById('reingreso-form');
        const usuario = document.getElementById('reingreso-usuario');
        const password = document.getElementById('reingreso-password');
        const error = document.getElementById('reingreso-error');
        const entrar = document.getElementById('reingreso-btn-entrar');
        const cancelar = document.getElementById('reingreso-btn-cancelar');
        const cerrar = document.getElementById('reingreso-btn-cerrar');
        const anteriorFoco = document.activeElement;

        const mostrarError = texto => { error.textContent = texto; error.hidden = !texto; };
        const terminar = ok => {
            modal.style.display = 'none';
            form.onsubmit = null; cancelar.onclick = null; cerrar.onclick = null;
            document.removeEventListener('keydown', alTeclear, true);
            password.value = '';
            reingresoPendiente = null;
            anteriorFoco?.focus?.();
            resolve(ok);
        };
        const alTeclear = event => {
            if (event.key === 'Escape') { event.stopPropagation(); event.preventDefault(); terminar(false); }
        };

        usuario.value = USUARIO_ACTUAL?.usuario || '';
        usuario.readOnly = Boolean(USUARIO_ACTUAL?.usuario);
        password.value = '';
        mostrarError('');
        modal.style.display = 'block';
        (usuario.value ? password : usuario).focus();
        document.addEventListener('keydown', alTeclear, true);
        cancelar.onclick = () => terminar(false);
        cerrar.onclick = () => terminar(false);
        form.onsubmit = async event => {
            event.preventDefault();
            entrar.disabled = true;
            mostrarError('');
            try {
                const res = await fetch('/api/login', {
                    method: 'POST', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ usuario: usuario.value.trim(), password: password.value })
                });
                const data = await res.json().catch(() => ({}));
                if (!res.ok) { mostrarError(data.message || 'No se pudo iniciar sesión.'); password.select(); return; }
                if (USUARIO_ACTUAL && data.user?.id !== USUARIO_ACTUAL.id) {
                    // Otro usuario: no se reenvía nada en su nombre; la página se recarga con su sesión.
                    alert('Ingresó con un usuario distinto. La página se recargará.');
                    if (typeof IVE !== 'undefined') IVE.sucio = false;
                    window.location.reload();
                    return;
                }
                USUARIO_ACTUAL = data.user || USUARIO_ACTUAL;
                terminar(true);
            } catch (e) {
                mostrarError('No se pudo conectar con el servidor. Intente nuevamente.');
            } finally {
                entrar.disabled = false;
            }
        };
    });
    return reingresoPendiente;
}

// ==========================================
//  MÓDULO: PRODUCTOS ALMACÉN (CRUD)
// ==========================================
async function cargarListasProductos() {
    /*
    if (document.getElementById('p-linea').options.length > 1) return;
    try {
        const res = await fetch('/api/productos/listas');
        const data = await res.json();
        llenarSelect('p-linea', data.lineas, 'CodLinea', 'Descripcion');
        llenarSelect('p-proveedor', data.proveedores, 'CodProv', 'Razon');
        llenarSelect('p-unimed', data.unidades, 'n_numero', 'c_describe');
        llenarSelect('p-tipo', data.tipos, 'id', 'nombre');
    } catch (e) { console.error(e); }*/
    try {
        const res = await fetch('/api/productos/listas');
        const data = await res.json();

        // Llenar selects
        llenarSelect('p-linea', data.lineas, 'CodLinea', 'Descripcion');
        llenarSelect('p-proveedor', data.proveedores, 'CodProv', 'Razon');
        llenarSelect('p-unimed', data.unidades, 'n_numero', 'c_describe');
        llenarSelect('p-tipo', data.tipos, 'id', 'nombre');

        // --- NUEVO: LEER VALORES DE TABLA ---
        if (data.valores) {
            const valIgv = data.valores.find(v => v.c_valor.trim() === 'Igv');
            const valIgvv = data.valores.find(v => v.c_valor.trim() === 'Igvv');

            if (valIgv) GLOBAL_IGV_PCT = valIgv.n_valor;
            if (valIgvv) GLOBAL_IGVV_PCT = valIgvv.n_valor;

            console.log("Valores cargados:", GLOBAL_IGV_PCT, GLOBAL_IGVV_PCT);
        }

    } catch (e) { console.error(e); }
}

function llenarSelect(id, lista, valKey, textKey) {
    const sel = document.getElementById(id);
    sel.innerHTML = '<option value="" disabled selected>Seleccione</option>';
    lista.forEach(item => {
        const opt = document.createElement('option');
        opt.value = item[valKey]; opt.innerText = item[textKey];
        sel.appendChild(opt);
    });
}
async function cargarClases(codLinea, selectedClase = null) {
    const sel = document.getElementById('p-clase');
    sel.innerHTML = '<option>Cargando...</option>';
    try {
        const res = await fetch(`/api/productos/clases/${codLinea}`);
        const data = await res.json();
        sel.innerHTML = '<option value="" disabled selected>Seleccione</option>';
        data.forEach(item => {
            const opt = document.createElement('option');
            opt.value = item.CodClase; opt.innerText = item.Descripcion;
            sel.appendChild(opt);
        });
        if (selectedClase) sel.value = selectedClase;
    } catch (e) { console.error(e); }
}
async function generarCodigoProducto() {
    const empresa = document.getElementById('p-empresa-gen').value;
    if (!empresa) return;
    if (document.getElementById('p-codigo').readOnly && document.getElementById('p-codigo').value !== '') {
        if (document.getElementById('modal-producto-title').innerText.includes('Editar')) return;
    }
    try {
        const res = await fetch(`/api/productos/nuevo-codigo/${empresa}`);
        const data = await res.json();
        document.getElementById('p-codigo').value = data.codigo;
    } catch (e) { console.error(e); }
}
const IGV_FACTOR = 1.18;

function calcularPrecios() {
    /*
    const costo = parseFloat(document.getElementById('p-costo').value) || 0;
    const afecto = document.getElementById('p-afecto').checked;
    let costoReal = costo;
    if (afecto) costoReal = costo * IGV_FACTOR;
    document.getElementById('p-costoreal').value = costoReal.toFixed(2);*/

    // Ahora el usuario ingresa el COSTO REAL (Con IGV)
    const costoReal = parseFloat(document.getElementById('p-costoreal').value) || 0;
    const afecto = document.getElementById('p-afecto').checked;

    let costoSinIgv = costoReal;

    if (afecto) {
        // Fórmula: Base = Total / (1 + (Porcentaje/100))
        const factor = 1 + (GLOBAL_IGV_PCT / 100);
        costoSinIgv = costoReal / factor;
    }

    // Llenamos el input readonly P. Costo
    document.getElementById('p-costo').value = costoSinIgv.toFixed(2);
}

function calcularVenta() {
    // El usuario ingresa PRECIO FINAL
    const precioFinal = parseFloat(document.getElementById('p-preciofinal').value) || 0;
    const afecto = document.getElementById('p-afecto').checked;

    let valorVenta = precioFinal;

    // Regla: Siempre dividir entre 1.10 para hallar el valor de venta base
    // Usamos la constante 1.10 directamente o la variable global si prefieres
    // Como pediste explícitamente 1.10 (10%), usaremos esa lógica dura o la variable GLOBAL_IGVV_PCT.

    if (afecto) {
        // Usamos la variable global cargada de la BD (que debería ser 10)
        // Factor = 1 + (10 / 100) = 1.10
        const factor = 1 + (GLOBAL_IGVV_PCT / 100);
        valorVenta = precioFinal / factor;
    }

    document.getElementById('p-pventa').value = valorVenta.toFixed(2);
}

// 5. CRUD: Buscar y Listar (BLINDADO Y CORREGIDO PAGINACIÓN)
async function buscarProductos(resetPage = false) {
    // CORRECCIÓN: Usamos 'prodPage' en lugar de 'productPage'
    if (resetPage) prodPage = 1;

    const inputSearch = document.getElementById('prod-search');
    const selectEmpresa = document.getElementById('prod-filter-empresa');

    if (!selectEmpresa) return;

    let empresa = selectEmpresa.value;

    if (!empresa || empresa === "") {
        if (selectEmpresa.options.length > 0) {
            empresa = selectEmpresa.options[0].value;
            selectEmpresa.value = empresa;
        } else {
            empresa = "02";
        }
    }

    const q = inputSearch ? inputSearch.value.trim() : '';

    const tbody = document.querySelector('#productos-table tbody');
    if (tbody) tbody.innerHTML = '<tr><td colspan="7" style="text-align:center">Cargando...</td></tr>';

    try {
        // CORRECCIÓN: Usamos 'prodPage' en la URL
        const url = `/api/productos/buscar?q=${encodeURIComponent(q)}&empresa=${encodeURIComponent(empresa)}&page=${prodPage}`;

        const res = await fetch(url);

        if (!res.ok) throw new Error('Error en petición');
        const data = await res.json();

        if (tbody) {
            tbody.innerHTML = '';
            if (data.length === 0) {
                tbody.innerHTML = '<tr><td colspan="7" style="text-align:center">No se encontraron productos</td></tr>';
                return;
            }

            data.forEach(p => {
                const tr = document.createElement('tr');
                tr.innerHTML = `
                    <td>${p.CodPro}</td>
                    <td>${p.Nombre}</td>
                    <td>${p.Linea || '-'}</td>
                    <td>${p.Stock}</td>
                    <td>${p.Costo.toFixed(2)}</td>
                    <td>${p.PventaMa ? p.PventaMa.toFixed(2) : '0.00'}</td>
                    <td>
                        <div class="action-buttons">
                            <button class="btn-update btn-sm" onclick='abrirModalProducto("${p.CodPro}")'><i class="fas fa-edit"></i></button>
                            <button class="btn-delete btn-sm" onclick="eliminarProducto('${p.CodPro}')"><i class="fas fa-trash"></i></button>
                        </div>
                    </td>`;
                tbody.appendChild(tr);
            });
        }

        // CORRECCIÓN: Usamos 'prodPage' para actualizar el texto
        const pageInfo = document.getElementById('prod-page-info');
        if (pageInfo) pageInfo.innerText = `Pág ${prodPage}`;

    } catch (e) {
        console.error(e);
        if (tbody) tbody.innerHTML = '<tr><td colspan="7" style="color:var(--red-status); text-align:center">Error de servidor</td></tr>';
    }
}

async function abrirModalProducto(codPro) {
    const modal = document.getElementById('modal-producto');
    const form = document.getElementById('form-producto');
    const title = document.querySelector('#modal-producto h2');
    if (!title.id) title.id = 'modal-producto-title';
    await cargarListasProductos();

    if (codPro) {
        document.getElementById('modal-producto-title').innerText = "Editar Producto";
        document.getElementById('p-empresa-gen').disabled = true;
        try {
            const res = await fetch(`/api/productos/${codPro}`);
            const p = await res.json();
            document.getElementById('p-codigo').value = p.CodPro;
            document.getElementById('p-codbar').value = p.CodBar || '';
            document.getElementById('p-nombre').value = p.Nombre;
            document.getElementById('p-linea').value = p.Clinea;
            await cargarClases(p.Clinea, p.Clase);
            document.getElementById('p-proveedor').value = p.CodProv;
            document.getElementById('p-peso').value = p.Peso;
            document.getElementById('p-stock').value = p.Stock;
            document.getElementById('p-afecto').checked = p.Afecto;
            document.getElementById('p-tipo').value = p.Tipo;
            document.getElementById('p-unimed').value = p.Unimed;
            document.getElementById('p-costo').value = p.Costo;
            document.getElementById('p-costoreal').value = p.CosReal ? p.CosReal.toFixed(2) : '0.00';
            // Lógica inversa: La BD tiene el Valor Venta Base (PventaMa)
            // Queremos mostrar el Precio Final (Base * 1.10)
            let baseVentaBD = p.PventaMa !== null && p.PventaMa !== undefined ? p.PventaMa : 0;
            let precioFinalCalc = baseVentaBD;

            if (p.Afecto) {
                // Si es afecto, multiplicamos por 1.10 para mostrar el precio final
                const factor = 1 + (GLOBAL_IGVV_PCT / 100);
                precioFinalCalc = baseVentaBD * factor;
            }

            document.getElementById('p-preciofinal').value = parseFloat(precioFinalCalc).toFixed(2);

            document.getElementById('p-tempmax').value = p.TemMax;
            document.getElementById('p-tempmin').value = p.TemMin;
            document.getElementById('p-comision').value = p.Comision || 0;
            lockComision(); // Siempre inicia bloqueado al abrir
            calcularPrecios(); calcularVenta();
        } catch (e) { alert("Error al cargar datos"); return; }
    } else {
        document.getElementById('p-comision').value = "0";
        lockComision(); // Función helper que se creo mas abajo
        document.getElementById('modal-producto-title').innerText = "Nuevo Producto";
        form.reset();
        document.getElementById('p-codigo').value = '';
        document.getElementById('p-empresa-gen').disabled = false;
        document.getElementById('p-empresa-gen').value = "";
        document.getElementById('p-clase').innerHTML = '';
    }
    modal.style.display = 'block';
}

if (document.getElementById('form-producto')) {
    document.getElementById('form-producto').onsubmit = async (e) => {
        e.preventDefault();
        if (!confirm("¿Está seguro de guardar este producto?")) return;
        const data = {
            isNew: !document.getElementById('p-empresa-gen').disabled,
            CodPro: document.getElementById('p-codigo').value,
            CodBar: document.getElementById('p-codbar').value,
            Nombre: document.getElementById('p-nombre').value,
            Clinea: document.getElementById('p-linea').value,
            Clase: document.getElementById('p-clase').value,
            CodProv: document.getElementById('p-proveedor').value,
            Peso: document.getElementById('p-peso').value,
            Stock: document.getElementById('p-stock').value,
            Afecto: document.getElementById('p-afecto').checked,
            Tipo: document.getElementById('p-tipo').value,
            Unimed: document.getElementById('p-unimed').value,
            Comision: document.getElementById('p-comision').value,
            Costo: document.getElementById('p-costo').value,
            PventaMa: document.getElementById('p-preciofinal').value,
            PventaMi: 0,
            TemMax: document.getElementById('p-tempmax').value,
            TemMin: document.getElementById('p-tempmin').value,
            CosReal: document.getElementById('p-costoreal').value
        };
        try {
            const res = await fetch('/api/productos', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
            if (res.ok) { closeModal('modal-producto'); buscarProductos(); alert("Guardado"); } else alert("Error al guardar");
        } catch (e) { alert("Error de conexión"); }
    };
}

async function eliminarProducto(id) {
    if (!confirm("¿Eliminar este producto?")) return;
    try {
        // Importante: encodeURIComponent por si el código tiene caracteres raros
        const res = await fetch(`/api/productos/${encodeURIComponent(id)}`, { method: 'DELETE' });

        if (res.ok) {
            alert("Producto eliminado correctamente");
            buscarProductos(); // Recargar la tabla
        } else {
            const err = await res.json(); // Intentar leer mensaje del servidor
            alert("Error: " + (err.message || "No se pudo eliminar"));
        }
    } catch (e) {
        console.error(e);
        alert("Error de conexión");
    }
}

// NUEVA FUNCION: Control de botones Siguiente/Anterior (CORREGIDA)
function cambiarPaginaProducto(delta) {
    // CORRECCIÓN: Usamos 'prodPage' consistentemente
    const newPage = prodPage + delta;
    if (newPage >= 1) {
        prodPage = newPage;
        buscarProductos(false); // false para no resetear a la 1
    }
}

// =============================================
//  RESTO DE MODULOS (EQUIPOS, PRECIOS, NUBE...)
// =============================================

async function fetchData() {
    try { const response = await fetch('/api/structure'); if (!response.ok) return; const data = await response.json(); appData = data; renderDashboard(); } catch (error) { console.error(error); }
}
function renderDashboard() {
    const container = document.getElementById("dashboard"); if (!container || !appData) return; container.innerHTML = "";
    appData.areas.forEach((area) => {
        const areaCol = document.createElement("div"); areaCol.className = "area-column";
        const areaTitle = document.createElement("div"); areaTitle.className = "area-title"; areaTitle.innerText = area.name; areaCol.appendChild(areaTitle);
        area.locations.forEach((loc) => {
            const locCard = document.createElement("div"); locCard.className = "location-card";
            locCard.innerHTML = `<div class="location-header-top"><span class="location-name">${loc.name}</span><div class="sede-actions"><i class="fas fa-plus" onclick="openCompModal(${loc.id}, null)" title="Agregar PC"></i><i class="fas fa-cog" onclick="openSedeModal(${area.id}, ${loc.id}, '${loc.name}')" title="Configurar Sede"></i></div></div>`;
            const grid = document.createElement("div"); grid.className = "computer-grid";
            loc.computers.forEach((comp) => {
                const item = document.createElement("div"); item.className = "computer-item"; item.onclick = () => openCompModal(loc.id, comp);
                const iconClass = comp.type === 'server' ? 'fa-server' : 'fa-desktop'; const statusClass = comp.status ? 'status-true' : 'status-false';
                item.innerHTML = `<div class="icon-wrapper"><i class="fas ${iconClass}"></i></div><div class="status-indicator ${statusClass}"><span class="dot"></span></div><div class="comp-info"><span class="comp-name">${comp.name}</span><span class="comp-host">${comp.hostname}</span></div>`;
                grid.appendChild(item);
            });
            locCard.appendChild(grid); areaCol.appendChild(locCard);
        });
        const btnAddSede = document.createElement("button"); btnAddSede.innerText = "+ Nueva Sede"; btnAddSede.style.cssText = "background:transparent; border:2px dashed var(--border-color); color:var(--text-secondary); width:100%; padding:10px; cursor:pointer;";
        btnAddSede.onclick = () => openSedeModal(area.id, null, ''); areaCol.appendChild(btnAddSede); container.appendChild(areaCol);
    });
}

// --- MODALES Y LOGICA CRUD EQUIPOS ---
const modalComp = document.getElementById("modal-comp");
const modalSede = document.getElementById("modal-sede");

function openCompModal(sedeId, compObj) {
    modalComp.style.display = "block";
    currentSedeIdForComp = sedeId;

    // Referencia segura al título
    const titleEl = document.getElementById("modal-comp-title");
    const deleteBtn = document.getElementById("btn-delete-comp");

    if (compObj) {
        // MODO EDITAR
        currentCompId = compObj.id;

        // Si existe el elemento título, lo actualizamos. Si no, no pasa nada :)
        if (titleEl) titleEl.innerText = "Editar Equipo";

        // Llenado de datos (Con validación por si vienen vacíos)
        document.getElementById("comp-name").value = compObj.name || '';
        document.getElementById("comp-hostname").value = compObj.hostname || '';
        document.getElementById("comp-type").value = compObj.type || 'desktop';
        document.getElementById("comp-status").checked = compObj.status; // true/false

        if (deleteBtn) {
            deleteBtn.style.display = "block";
            deleteBtn.onclick = () => deleteComputer(currentCompId);
        }
    } else {
        // MODO NUEVO
        currentCompId = null;
        if (titleEl) titleEl.innerText = "Nuevo Equipo";

        document.getElementById("computer-form").reset();
        document.getElementById("comp-type").value = "desktop";
        document.getElementById("comp-status").checked = true;

        if (deleteBtn) deleteBtn.style.display = "none";
    }
}

if (document.getElementById("computer-form")) {
    document.getElementById("computer-form").onsubmit = async (e) => { e.preventDefault(); const data = { name: document.getElementById("comp-name").value, hostname: document.getElementById("comp-hostname").value, type: document.getElementById("comp-type").value, status: document.getElementById("comp-status").checked, sede_id: currentSedeIdForComp }; let url = '/api/equipos'; let method = 'POST'; if (currentCompId) { url = `/api/equipos/${currentCompId}`; method = 'PUT'; } await fetch(url, { method: method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }); document.getElementById("modal-comp").style.display = "none"; fetchData(); };
}
async function deleteComputer(id) { if (confirm("¿Eliminar equipo?")) { await fetch(`/api/equipos/${id}`, { method: 'DELETE' }); document.getElementById("modal-comp").style.display = "none"; fetchData(); } }
function openSedeModal(areaId, sedeId, sedeName) {
    const modalSede = document.getElementById("modal-sede");
    modalSede.style.display = "block"; currentAreaIdForSede = areaId; currentSedeId = sedeId;
    const title = document.getElementById("modal-sede-title"); const nameInput = document.getElementById("sede-name"); const delBtn = document.getElementById("btn-delete-sede");
    if (sedeId) { title.innerText = "Editar Sede"; nameInput.value = sedeName; delBtn.style.display = "block"; delBtn.onclick = () => deleteSede(sedeId); } else { title.innerText = "Nueva Sede"; nameInput.value = ""; delBtn.style.display = "none"; }
}
if (document.getElementById("sede-form")) {
    document.getElementById("sede-form").onsubmit = async (e) => { e.preventDefault(); const name = document.getElementById("sede-name").value; let url = '/api/sedes'; let method = 'POST'; let body = { name: name, area_id: currentAreaIdForSede }; if (currentSedeId) { url = `/api/sedes/${currentSedeId}`; method = 'PUT'; body = { name: name }; } await fetch(url, { method: method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); document.getElementById("modal-sede").style.display = "none"; fetchData(); };
}
async function deleteSede(id) { if (confirm("¿Eliminar sede?")) { await fetch(`/api/sedes/${id}`, { method: 'DELETE' }); document.getElementById("modal-sede").style.display = "none"; fetchData(); } }

async function loadUsers() {
    try {
        const res = await fetch('/api/users'); if (!res.ok) return;
        const users = await res.json(); const tbody = document.querySelector('#users-table tbody'); if (!tbody) return;
        tbody.innerHTML = '';
        usuariosSistema = users;
        users.forEach(u => {
            const tr = document.createElement('tr');
            const esAdmin = String(u.rol || '').trim().toLowerCase() === 'administrador';
            const estado = u.activo ? 'Activo' : 'Inactivo';
            const accionEstado = esAdmin ? '' : ` <button class="btn-save" style="padding:5px 10px;" onclick="cambiarEstadoUsuario(${u.id}, ${u.activo ? 'false' : 'true'})">${u.activo ? 'Desactivar' : 'Reactivar'}</button>`;
            tr.innerHTML = `<td>${u.id}</td><td>${u.usuario}</td><td>${u.nombre}</td><td><span style="background:var(--accent); color:white; padding:2px 6px; border-radius:4px; font-size:0.8rem;">${u.rol || 'N/A'}</span></td><td>${u.empresas || '—'}</td><td>${estado}</td><td><button class="btn-save" style="padding:5px 10px;" onclick="openUserModalById(${u.id})">Editar</button>${accionEstado} <button class="btn-delete" style="padding:5px 10px;" onclick="deleteUser(${u.id})">Eliminar</button></td>`;
            tbody.appendChild(tr);
        });
    } catch (e) { console.error(e); }
}
let rolesSistema = [];
let empresasSistema = [];
let usuariosSistema = [];
async function loadRolesSelect() {
    try {
        const [rolesRes, empresasRes] = await Promise.all([fetch('/api/roles'), fetch('/api/empresas-permitidas')]);
        if (!rolesRes.ok || !empresasRes.ok) return;
        rolesSistema = await rolesRes.json(); empresasSistema = await empresasRes.json();
        const select = document.getElementById('u-rol'); if (!select) return;
        select.innerHTML = rolesSistema.map(r => `<option value="${r.id}">${r.nombre}</option>`).join('');
        renderEmpresasUsuario([]);
    } catch (e) { console.error(e); }
}
function renderEmpresasUsuario(seleccionadas) {
    const list = document.getElementById('u-empresas-list'); if (!list) return;
    const seleccion = new Set(seleccionadas.map(String));
    list.innerHTML = empresasSistema.map(e => `<label class="empresa-option"><input type="checkbox" name="u-empresa" value="${e.id}" ${seleccion.has(String(e.id)) ? 'checked' : ''}><span>${e.nombre_visible}</span></label>`).join('');
}
function actualizarAyudaEmpresas() {
    const select = document.getElementById('u-rol');
    const help = document.getElementById('u-empresas-help');
    if (!select || !help) return;
    const rol = select.selectedOptions[0]?.textContent.trim().toLowerCase();
    help.textContent = rol === 'operador' || rol === 'supervisor'
        ? 'Obligatorio: seleccione al menos una empresa para limitar su alcance.'
        : 'Opcional para Administrador; su alcance se mantiene global.';
}
function openUserModal(user = null) {
    const editando = Boolean(user);
    document.getElementById('modal-user-title').textContent = editando ? 'Editar Usuario' : 'Nuevo Usuario';
    document.getElementById('u-submit').textContent = editando ? 'Guardar cambios' : 'Crear Usuario';
    document.getElementById('u-id').value = user?.id || '';
    document.getElementById('u-user').value = user?.usuario || '';
    document.getElementById('u-user').disabled = editando;
    document.getElementById('u-pass').value = '';
    document.getElementById('u-pass').required = !editando;
    document.getElementById('u-pass').style.display = editando ? 'none' : '';
    document.getElementById('u-pass-label').style.display = editando ? 'none' : '';
    document.getElementById('u-name').value = user?.nombre || '';
    const role = rolesSistema.find(r => String(r.nombre).toLowerCase() === String(user?.rol || '').toLowerCase());
    if (role) document.getElementById('u-rol').value = role.id;
    actualizarAyudaEmpresas();
    const asignadas = String(user?.empresas_asignadas || user?.empresas || '').split(',').map(v => v.trim());
    renderEmpresasUsuario(empresasSistema.filter(e => asignadas.includes(e.nombre_visible)).map(e => e.id));
    document.getElementById('modal-user').style.display = 'block';
}
document.getElementById('u-rol')?.addEventListener('change', actualizarAyudaEmpresas);
function openUserModalById(id) {
    openUserModal(usuariosSistema.find(user => Number(user.id) === Number(id)) || null);
}
if (document.getElementById('user-form')) {
    document.getElementById('user-form').onsubmit = async (e) => {
        e.preventDefault();
        const id = document.getElementById('u-id').value;
        const empresa_ids = [...document.querySelectorAll('input[name="u-empresa"]:checked')].map(input => Number(input.value));
        const actual = usuariosSistema.find(user => String(user.id) === String(id));
        const payload = { nombre: document.getElementById('u-name').value, rol_id: Number(document.getElementById('u-rol').value), empresa_ids };
        if (id && actual) payload.activo = Boolean(actual.activo);
        if (!id) { payload.usuario = document.getElementById('u-user').value; payload.password = document.getElementById('u-pass').value; }
        const res = await fetch(id ? `/api/users/${id}` : '/api/users', { method: id ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
        if (res.ok) { document.getElementById('modal-user').style.display = 'none'; loadUsers(); }
        else { const error = await res.json().catch(() => ({})); alert(error.message || 'Error guardando usuario'); }
    };
}
async function deleteUser(id) { if (confirm('¿Borrar?')) { await fetch(`/api/users/${id}`, { method: 'DELETE' }); loadUsers(); } }
async function cambiarEstadoUsuario(id, activo) {
    const accion = activo ? 'reactivar' : 'desactivar';
    if (!confirm(`¿Desea ${accion} este usuario?`)) return;
    const res = await fetch(`/api/users/${id}/estado`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ activo }) });
    if (!res.ok) { const error = await res.json().catch(() => ({})); alert(error.message || 'No se pudo actualizar el estado'); }
    loadUsers();
}

async function cargarProductosPrecios() {
    const empresa = document.getElementById('empresa-select').value; const tbody = document.querySelector('#precios-table tbody'); tbody.innerHTML = '<tr><td colspan="8" style="text-align:center;">Cargando...</td></tr>';
    try { const res = await fetch(`/api/precios/${empresa}`); if (!res.ok) throw new Error('Error'); const productos = await res.json(); renderTablaPrecios(productos); } catch (error) { tbody.innerHTML = '<tr><td colspan="8" style="text-align:center; color:var(--red-status);">Error</td></tr>'; }
}
function renderTablaPrecios(lista) {
    const tbody = document.querySelector('#precios-table tbody'); tbody.innerHTML = ''; if (lista.length === 0) { tbody.innerHTML = '<tr><td colspan="8" style="text-align:center;">No se encontraron productos</td></tr>'; return; }
    lista.forEach(p => { const tr = document.createElement('tr'); const p1 = (p.PreTema1 || 0).toFixed(4); const p2 = (p.PreTema2 || 0).toFixed(4); const p3 = (p.PreTema3 || 0).toFixed(4); const p4 = (p.PreTema4 || 0).toFixed(4); const p5 = (p.PreTema5 || 0).toFixed(4); const p6 = (p.PreTema6 || 0).toFixed(4); tr.innerHTML = `<td><span style="font-weight:bold; font-size:0.85rem; color:var(--text-secondary)">${p.CodPro}</span><br>${p.Nombre}</td><td><input type="number" step="0.0001" class="price-input" id="p1-${p.CodPro}" value="${p1}"></td><td><input type="number" step="0.0001" class="price-input" id="p2-${p.CodPro}" value="${p2}"></td><td><input type="number" step="0.0001" class="price-input" id="p3-${p.CodPro}" value="${p3}"></td><td><input type="number" step="0.0001" class="price-input" id="p4-${p.CodPro}" value="${p4}"></td><td><input type="number" step="0.0001" class="price-input" id="p5-${p.CodPro}" value="${p5}"></td><td><input type="number" step="0.0001" class="price-input" id="p6-${p.CodPro}" value="${p6}"></td><td><button class="btn-update" onclick="guardarPrecio('${p.CodPro}')"><i class="fas fa-save"></i></button></td>`; tbody.appendChild(tr); });
}
function filtrarTablaPrecios() { const texto = document.getElementById('search-product').value.toLowerCase().trim(); const filas = document.querySelectorAll('#precios-table tbody tr'); filas.forEach(fila => { const celda = fila.cells[0]; if (celda) { const contenido = celda.textContent || celda.innerText; fila.style.display = contenido.toLowerCase().includes(texto) ? '' : 'none'; } }); }
async function guardarPrecio(codPro) { const p1 = document.getElementById(`p1-${codPro}`).value; const p2 = document.getElementById(`p2-${codPro}`).value; const p3 = document.getElementById(`p3-${codPro}`).value; const p4 = document.getElementById(`p4-${codPro}`).value; const p5 = document.getElementById(`p5-${codPro}`).value; const p6 = document.getElementById(`p6-${codPro}`).value; const btn = event.currentTarget; const icono = btn.querySelector('i'); icono.className = "fas fa-spinner fa-spin"; try { const res = await fetch(`/api/precios/${codPro}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ p1, p2, p3, p4, p5, p6 }) }); if (res.ok) { icono.className = "fas fa-check"; btn.style.backgroundColor = "var(--green-status)"; setTimeout(() => { icono.className = "fas fa-save"; btn.style.backgroundColor = "var(--accent)"; }, 1500); } else { alert("Error"); icono.className = "fas fa-save"; } } catch (e) { alert("Error"); icono.className = "fas fa-save"; } }

async function consultarRevision() {
    const empresa = document.getElementById('rev-empresa').value; const turno = document.getElementById('rev-turno').value; const inicio = document.getElementById('rev-inicio').value; const fin = document.getElementById('rev-fin').value; const grid = document.getElementById('revision-grid'); grid.innerHTML = '<div style="width:100%; text-align:center;"><i class="fas fa-spinner fa-spin fa-3x"></i><br>Consultando...</div>';
    try { const res = await fetch('/api/revision-nube', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ empresa, turno, fechaInicio: inicio, fechaFin: fin }) }); if (!res.ok) throw new Error('Error'); const data = await res.json(); renderRevisionCards(data); } catch (error) { grid.innerHTML = '<div style="color:var(--red-status); text-align:center;">Error</div>'; }
}
function renderRevisionCards(data) { const grid = document.getElementById('revision-grid'); grid.innerHTML = ''; const tables = [{ key: 'doccab', title: 'Doccab' }, { key: 'docdet', title: 'Docdet' }, { key: 'ticket_c', title: 'Ticket_C' }, { key: 'ticket_d', title: 'Ticket_D' }, { key: 'pagos', title: 'Pagos Tickets' }, { key: 'caja', title: 'Caja' }]; tables.forEach(t => { const info = data[t.key] || { Total: 0 }; const hasData = info.Total > 0; const card = document.createElement('div'); card.className = 'status-card'; let contentHTML = ''; if (hasData) { contentHTML = `<div class="card-data"><div class="data-row"><span>INICIO:</span> ${info.First}</div><div class="data-row"><span>FIN:</span> ${info.Last}</div><div class="total-row">REGISTROS: ${info.Total} FILAS</div></div>`; } else { contentHTML = `<div class="no-data-state"><i class="fas fa-exclamation-triangle"></i><span class="no-data-text">NO HAY REGISTROS</span><i class="fas fa-person-walking"></i></div>`; } card.innerHTML = `<div class="card-header"><span class="table-name">${t.title}</span><div class="traffic-light ${hasData ? 'light-green' : 'light-red'}"></div></div>${contentHTML}`; grid.appendChild(card); }); }

async function cargarReporte(page) { reportPage = page; const empresa = document.getElementById('rep-empresa').value; const year = document.getElementById('rep-anio').value; const month = document.getElementById('rep-mes').value; const tbody = document.querySelector('#report-table tbody'); tbody.innerHTML = '<tr><td colspan="9" style="text-align:center">Cargando...</td></tr>'; try { const res = await fetch('/api/reports/salida-insumos', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ empresa, year, month, filters: reportFilters, page, pageSize: 50 }) }); if (!res.ok) throw new Error('Error'); const { data, totals } = await res.json(); document.getElementById('sum-registros').innerText = totals.TotalRegistros || 0; document.getElementById('sum-cantidad').innerText = totals.SumCantidad ? totals.SumCantidad.toFixed(2) : 0; document.getElementById('sum-costo').innerText = totals.SumCosto ? totals.SumCosto.toFixed(2) : 0; tbody.innerHTML = ''; if (data.length === 0) { tbody.innerHTML = '<tr><td colspan="9" style="text-align:center">No hay datos</td></tr>'; return; } data.forEach(row => { const tr = document.createElement('tr'); tr.innerHTML = `<td>${row.Linea}</td><td>${row.Documento}</td><td>${row.Fecha}</td><td>${row.Almacen}</td><td>${row.codpro}</td><td>${row.Nombre}</td><td>${row.Razon}</td><td>${row.Cantidad}</td><td>${row.Costo}</td>`; tbody.appendChild(tr); }); document.getElementById('page-info').innerText = `Pág ${page}`; } catch (error) { tbody.innerHTML = '<tr><td colspan="9" style="color:red; text-align:center">Error</td></tr>'; } }
function cambiarPagina(delta) { const newPage = reportPage + delta; if (newPage >= 1) cargarReporte(newPage); }
function limpiarFiltrosReporte() { reportFilters = {}; document.querySelectorAll('.col-filter').forEach(i => i.value = ''); cargarReporte(1); }
async function exportarExcel() { const empresa = document.getElementById('rep-empresa').value; const year = document.getElementById('rep-anio').value; const month = document.getElementById('rep-mes').value; const btn = event.currentTarget; const original = btn.innerHTML; btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i>'; btn.disabled = true; try { const res = await fetch('/api/reports/salida-insumos/export', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ empresa, year, month, filters: reportFilters }) }); if (res.ok) { const blob = await res.blob(); const url = window.URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = `Reporte_${empresa}.xlsx`; document.body.appendChild(a); a.click(); a.remove(); } else { alert('Error'); } } catch (e) { alert('Error'); } finally { btn.innerHTML = original; btn.disabled = false; } }

// ==========================================
//  SEGURIDAD Y DESBLOQUEO (NUEVO)
// ==========================================
function abrirModalPassword(tipo) {
    const modal = document.getElementById('modal-password');
    const input = document.getElementById('pass-input');

    document.getElementById('pass-type').value = tipo;
    input.value = '';
    modal.style.display = 'block';

    // Enfocar input automáticamente
    setTimeout(() => input.focus(), 100);
}

// Validar contraseña
if (document.getElementById('form-validate-pass')) {
    document.getElementById('form-validate-pass').onsubmit = async (e) => {
        e.preventDefault();
        const tipo = document.getElementById('pass-type').value;
        const clave = document.getElementById('pass-input').value;

        if (tipo === 'COMISION') {
            try {
                const res = await fetch('/api/validate-password', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ clave, tipo })
                });
                const data = await res.json();
                if (data.success) {
                    closeModal('modal-password');
                    const inputCom = document.getElementById('p-comision');
                    inputCom.readOnly = false;
                    inputCom.style.background = 'var(--input-bg)';
                    inputCom.focus();
                } else { alert(data.message || 'Clave incorrecta'); }
            } catch (error) { alert('Error de conexión'); }
        }
        else if (tipo === 'TURNO') {
            try {
                const res = await fetch('/api/operaciones/validar-clave-turno', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ password: clave })
                });
                const data = await res.json();
                if (data.success) {
                    closeModal('modal-password');
                    ejecutarCambioTurno();
                } else { alert(data.message || 'Clave incorrecta'); }
            } catch (err) { alert('Error de conexión'); }
        }
    };
}

function lockComision() {
    const input = document.getElementById('p-comision');
    if (input) {
        input.readOnly = true;
        input.style.background = 'var(--input-readonly-bg)'; // Usamos la variable CSS que creamos antes
    }
}

// ==========================================
//  AUDITORIA: TICKETS NO PAGADOS
// ==========================================
async function consultarTicketsNoPagados() {
    const anio = document.getElementById('aud-anio').value;
    const tbody = document.querySelector('#aud-tickets-table tbody');

    // UI Loading
    tbody.innerHTML = '<tr><td colspan="7" style="text-align:center"><i class="fas fa-spinner fa-spin"></i> Procesando...</td></tr>';

    try {
        const res = await fetch(`/api/auditoria/tickets-no-pagados/${anio}`);
        if (!res.ok) throw new Error('Error en servidor');

        const data = await res.json();

        tbody.innerHTML = '';
        if (data.length === 0) {
            tbody.innerHTML = '<tr><td colspan="7" style="text-align:center">No se encontraron tickets pendientes de pago para este año.</td></tr>';
            return;
        }

        data.forEach(row => {
            const tr = document.createElement('tr');
            // Formatear fecha
            const fecha = row.Fecha ? new Date(row.Fecha).toLocaleString() : '---';

            tr.innerHTML = `
                <td>${fecha}</td>
                <td><span class="badge-code">${row.NroTicket}</span></td>
                <td>${row.numero || '---'}</td>
                <td>${row.Empresa || '---'}</td>
                <td>${row.turno || '---'}</td>
                <td style="font-weight:bold; color:var(--red-status)">${parseFloat(row.Total).toFixed(2)}</td>
                <td><span style="color:var(--red-status)"><i class="fas fa-clock"></i> Pendiente</span></td>
            `;
            tbody.appendChild(tr);
        });

    } catch (e) {
        console.error(e);
        tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; color:var(--red-status)">Error al cargar la auditoría.</td></tr>';
    }
}

// Cargar empresas desde n_codtabla = 200
async function cargarEmpresasAuditoria() {
    const selects = ['aud-doc-empresa', 'sub-empresa']
        .map(id => document.getElementById(id))
        .filter(Boolean);
    if (selects.length === 0) return;
    try {
        const res = await fetch('/api/reports/listas/empresas'); // Reutilizamos endpoint existente
        const data = await res.json();
        selects.forEach(select => {
            select.innerHTML = '';
            data.forEach(item => {
                const opt = document.createElement('option');
                opt.value = item.n_numero;
                opt.innerText = item.c_describe;
                select.appendChild(opt);
            });
        });
    } catch (e) { console.error("Error cargando empresas auditoria", e); }
}

async function consultarDocSinDetalle() {
    const emp = document.getElementById('aud-doc-empresa').value;
    const tur = document.getElementById('aud-doc-turno').value;
    const anio = document.getElementById('aud-doc-anio').value;
    const tbody = document.querySelector('#aud-doc-table tbody');
    const containerCorrige = document.getElementById('container-corrige');

    tbody.innerHTML = '<tr><td colspan="6" style="text-align:center"><i class="fas fa-spinner fa-spin"></i> Consultando...</td></tr>';
    containerCorrige.style.display = 'none';

    try {
        const res = await fetch(`/api/auditoria/doc-sin-detalle?emp=${emp}&tur=${tur}&anio=${anio}`);
        const data = await res.json();

        tbody.innerHTML = '';
        if (data.length === 0) {
            tbody.innerHTML = '<tr><td colspan="6" style="text-align:center">No se encontraron documentos sin detalle. Todo está correcto.</td></tr>';
        } else {
            data.forEach(row => {
                const tr = document.createElement('tr');
                tr.innerHTML = `
                    <td>${row.Numero}</td>
                    <td>${new Date(row.Fecha).toLocaleDateString()}</td>
                    <td>${row.empresa}</td>
                    <td>${row.turno}</td>
                    <td>${row.NroPedido}</td>
                    <td>${parseFloat(row.total).toFixed(2)}</td>
                `;
                tbody.appendChild(tr);
            });
            // Si hay datos, mostramos el botón de corregir
            containerCorrige.style.display = 'block';
        }
    } catch (e) {
        tbody.innerHTML = '<tr><td colspan="6" style="color:red; text-align:center">Error en consulta</td></tr>';
    }
}

async function ejecutarCorrigeCarga() {
    const emp = document.getElementById('aud-doc-empresa').value;
    const tur = document.getElementById('aud-doc-turno').value;
    const anio = document.getElementById('aud-doc-anio').value;
    const btn = document.getElementById('btn-corregir-carga');

    if (!confirm("¿Está seguro de ejecutar la corrección? Esto insertará los detalles faltantes y cargará transacciones.")) return;

    const originalHTML = btn.innerHTML;
    btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Procesando...';
    btn.disabled = true;

    try {
        const res = await fetch('/api/auditoria/corregir-carga', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ emp, tur, anio })
        });

        if (res.ok) {
            const data = await res.json();
            alert(data.message);
            // Volver a consultar para verificar que ya no hay errores
            consultarDocSinDetalle();
        } else {
            alert("Error durante el proceso de corrección.");
        }
    } catch (e) {
        alert("Error de conexión al servidor.");
    } finally {
        btn.innerHTML = originalHTML;
        btn.disabled = false;
    }
}

// ==========================================
//  AUDITORIA: SUBIDA A LA NUBE (sp_aud_NumFactura)
// ==========================================
async function ejecutarAudSubidaNube() {
    const emp = document.getElementById('sub-empresa').value;
    const tur = document.getElementById('sub-turno').value;
    const btn = document.getElementById('sub-btn-ejecutar');
    const resumenEl = document.getElementById('sub-resumen');
    const tarjetasEl = document.getElementById('sub-tarjetas');

    if (!emp) { alert('Seleccione una empresa.'); return; }

    const originalHTML = btn.innerHTML;
    btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Ejecutando...';
    btn.disabled = true;

    resumenEl.style.display = 'none';
    tarjetasEl.style.display = 'none';

    try {
        const res = await fetch(`/api/auditoria/subida-nube?emp=${emp}&tur=${tur}`);
        if (!res.ok) throw new Error('Error en servidor');
        const data = await res.json();
        renderAudSubidaNube(data);
    } catch (e) {
        console.error(e);
        tarjetasEl.style.display = 'block';
        tarjetasEl.innerHTML = '<div style="padding: 20px; text-align: center; color: var(--red-status);"><i class="fas fa-triangle-exclamation"></i> Error al ejecutar la auditoría.</div>';
    } finally {
        btn.innerHTML = originalHTML;
        btn.disabled = false;
    }
}

function renderAudSubidaNube(data) {
    const resumenEl = document.getElementById('sub-resumen');
    const tarjetasEl = document.getElementById('sub-tarjetas');
    const { resultados, resumen } = data;

    if (!resultados || resultados.length === 0) {
        resumenEl.style.display = 'none';
        tarjetasEl.style.display = 'block';
        tarjetasEl.innerHTML = '<div style="padding: 20px; text-align: center; color: var(--text-secondary);">La empresa seleccionada no devuelve verificaciones para esta auditoría.</div>';
        return;
    }

    // Resumen global
    const ok = resumen.ok || 0;
    const err = resumen.errores || 0;
    const todoOk = resumen.todoOk;
    const color = todoOk ? 'var(--green-status)' : 'var(--red-status)';
    const icono = todoOk ? 'fa-circle-check' : 'fa-triangle-exclamation';
    const texto = todoOk ? 'Todo correcto en la nube' : 'Errores detectados en la nube';

    resumenEl.style.display = 'block';
    resumenEl.innerHTML = `
        <div style="display: flex; align-items: center; gap: 20px; padding: 16px 22px; border-radius: 10px; background: var(--card-bg); border: 1px solid ${color}; flex-wrap: wrap;">
            <div style="display: flex; align-items: center; gap: 12px; font-size: 1.1rem; font-weight: bold; color: ${color};">
                <i class="fas ${icono}" style="font-size: 1.6rem;"></i> ${texto}
            </div>
            <div style="font-size: .9rem; color: var(--text-secondary);">
                <span style="color: var(--green-status); font-weight: bold;">${ok} OK</span> ·
                <span style="color: var(--red-status); font-weight: bold;">${err} ERROR</span> ·
                ${resumen.total} verificaciones
            </div>
        </div>`;

    // Tarjetas semáforo por documento
    const iconos = {
        'Facturas': 'fa-file-invoice',
        'Boletas': 'fa-receipt',
        'Notas de venta': 'fa-store',
        'Tickets': 'fa-ticket'
    };

    tarjetasEl.style.display = 'grid';
    tarjetasEl.innerHTML = '';
    resultados.forEach(r => {
        const col = r.ok ? 'var(--green-status)' : 'var(--red-status)';
        const ic = (r.ok ? 'fa-circle-check' : 'fa-circle-xmark');
        const card = document.createElement('div');
        card.className = 'kpi-card';
        card.style.cssText = `background: var(--card-bg); border: 1px solid ${col}; border-radius: 8px; padding: 18px;`;
        card.innerHTML = `
            <div style="font-size: .8rem; color: var(--text-secondary); text-transform: uppercase; letter-spacing: .5px;">
                <i class="fas ${iconos[r.documento] || 'fa-file-circle-check'}" style="margin-right: 6px;"></i>${r.documento}
            </div>
            <div style="display: flex; align-items: center; gap: 10px; margin-top: 10px; font-size: 1.3rem; font-weight: bold; color: ${col};">
                <i class="fas ${ic}"></i> ${r.ok ? 'Ok' : 'Error'}
            </div>`;
        tarjetasEl.appendChild(card);
    });
}

// ==========================================
//  REPORTE: CARGOS DE CAJA
// ==========================================
async function cargarReporteCargos(page) {
    reportCargosPage = page;
    const empresa = document.getElementById('repc-empresa').value;
    const year = document.getElementById('repc-anio').value;
    const month = document.getElementById('repc-mes').value;
    const turno = document.getElementById('repc-turno').value;
    const tbody = document.querySelector('#report-cargos-table tbody');

    tbody.innerHTML = '<tr><td colspan="7" style="text-align:center">Cargando...</td></tr>';

    try {
        const res = await fetch('/api/reports/cargos-caja', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ empresa, year, month, turno, filters: reportCargosFilters, page, pageSize: 50 })
        });

        if (!res.ok) throw new Error('Error datos');
        const { data, totals } = await res.json();

        // Totales
        document.getElementById('sumc-registros').innerText = totals.TotalRegistros || 0;
        document.getElementById('sumc-monto').innerText = totals.SumMonto ? totals.SumMonto.toFixed(2) : '0.00';

        // Tabla
        tbody.innerHTML = '';
        if (data.length === 0) {
            tbody.innerHTML = '<tr><td colspan="7" style="text-align:center">No hay datos</td></tr>';
            return;
        }

        data.forEach(row => {
            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td>${row.Razon}</td>
                <td>${row.Fecha}</td>
                <td>${row.Documento}</td>
                <td>${row.DetalleEmpresa}</td>
                <td>${row.Monto ? row.Monto.toFixed(2) : '0.00'}</td>
                <td>${row.Emp}</td>
                <td>${row.Turno}</td>
            `;
            tbody.appendChild(tr);
        });

        document.getElementById('page-info-cargos').innerText = `Pág ${page}`;

    } catch (error) {
        console.error(error);
        tbody.innerHTML = '<tr><td colspan="7" style="color:red; text-align:center">Error de servidor</td></tr>';
    }
}

function cambiarPaginaCargos(delta) {
    const newPage = reportCargosPage + delta;
    if (newPage >= 1) cargarReporteCargos(newPage);
}

function limpiarFiltrosCargos() {
    reportCargosFilters = {};
    document.querySelectorAll('.col-filter-cargos').forEach(i => i.value = '');
    cargarReporteCargos(1);
}

async function exportarExcelCargos() {
    const empresa = document.getElementById('repc-empresa').value;
    const year = document.getElementById('repc-anio').value;
    const month = document.getElementById('repc-mes').value;
    const turno = document.getElementById('repc-turno').value;

    const btn = event.currentTarget;
    const original = btn.innerHTML;
    btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i>'; btn.disabled = true;

    try {
        const res = await fetch('/api/reports/cargos-caja/export', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ empresa, year, month, turno, filters: reportCargosFilters })
        });
        if (res.ok) {
            const blob = await res.blob();
            const url = window.URL.createObjectURL(blob);
            const a = document.createElement('a'); a.href = url; a.download = `Reporte_Cargos_${empresa}_${year}.xlsx`;
            document.body.appendChild(a); a.click(); a.remove();
        } else { alert('Error exportar'); }
    } catch (e) { alert('Error conexión'); }
    finally { btn.innerHTML = original; btn.disabled = false; }
}

async function cargarEmpresasReporte() {
    const select = document.getElementById('repc-empresa');
    if (!select) return;

    try {
        const res = await fetch('/api/reports/listas/empresas');
        if (res.ok) {
            const data = await res.json();
            select.innerHTML = ''; // Limpiar "Cargando..."

            data.forEach(item => {
                const opt = document.createElement('option');
                opt.value = item.n_numero; // Esto enviará el ID (ej: 2, 4, 6)
                opt.innerText = item.c_describe; // Esto mostrará el Nombre
                select.appendChild(opt);
            });

            // Una vez cargado el combo, cargamos el reporte por primera vez
            // Seleccionamos el primero por defecto si hay datos
            if (data.length > 0) {
                select.value = data[0].n_numero;
                cargarReporteCargos(1);
            }
        }
    } catch (e) {
        console.error("Error cargando empresas", e);
        select.innerHTML = '<option value="">Error</option>';
    }
}

// --- Actualizacion para reporte de CTAPROVEEDORES
async function cargarReporteSaldoProv(page) {
    spPage = page;

    const vSaldo = document.getElementById('sp-ver-saldo').value;
    const fIni = document.getElementById('sp-fecha-inicio').value;
    const fFi = document.getElementById('sp-fecha-fin').value;
    const busqueda = document.getElementById('sp-search').value;

    const tbody = document.querySelector('#sp-table tbody');
    tbody.innerHTML = '<tr><td colspan="9" style="text-align:center"><i class="fas fa-spinner fa-spin"></i> Cargando información...</td></tr>';

    try {
        const res = await fetch('/api/reports/saldo-proveedores', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                filters: { verSaldo: vSaldo, fInicio: fIni, fFin: fFi, q: busqueda },
                page,
                pageSize: 50
            })
        });

        const result = await res.json();
        const data = result.data;
        tbody.innerHTML = '';

        if (!data || data.length === 0) {
            tbody.innerHTML = '<tr><td colspan="9" style="text-align:center">No hay registros para mostrar</td></tr>';
            return;
        }

        data.forEach(row => {
            const tr = document.createElement('tr');

            // Lógica de Estado
            const isCancelado = row.Saldo <= 0;
            const estadoHTML = isCancelado
                ? '<span style="background: var(--green-status); color: white; padding: 3px 8px; border-radius: 4px; font-size: 0.7rem; font-weight: bold;">CANCELADO</span>'
                : '<span style="color: var(--text-secondary); font-size: 0.7rem; font-weight: bold;">PENDIENTE</span>';

            // Lógica Días Vencidos (Estandarizada)
            let diasHTML = '-';
            if (!isCancelado && row.DiasVencidos !== null) {
                const d = row.DiasVencidos;
                diasHTML = d > 0
                    ? `<span style="color: var(--red-status); font-weight: bold;">${d} días venc.</span>`
                    : `<span style="color: var(--green-status); font-weight: bold;">${Math.abs(d)} días x venc.</span>`;
            }

            const saldoStyle = row.Saldo < 0 ? 'color: var(--red-status); font-weight: bold;' : 'font-weight: bold;';

            tr.innerHTML = `
                <td style="font-size: 0.8rem; font-weight: 600; white-space: normal; max-width: 250px;">${row.Proveedor}</td>
                <td style="font-family: monospace;">${row.Documento}</td>
                <td><span class="badge-code">${row.TipoProveedor}</span></td>
                <td>${row.FechaF_Str || '-'}</td> <!-- Ya viene formateado de SQL -->
                <td>${row.FechaV_Str || '-'}</td> <!-- Ya viene formateado de SQL -->
                <td style="text-align: center;">${diasHTML}</td>
                <td style="text-align: right;">${row.Importe.toFixed(2)}</td>
                <td style="text-align: right; ${saldoStyle}">${row.Saldo.toFixed(2)}</td>
                <td style="text-align: center;">${estadoHTML}</td>
            `;
            tbody.appendChild(tr);
        });

        document.getElementById('sp-page-info').innerText = `Pág ${page}`;

    } catch (e) {
        console.error(e);
        tbody.innerHTML = '<tr><td colspan="9" style="color:red; text-align:center">Error de red o servidor</td></tr>';
    }
}


function debounceSaldoProv() {
    clearTimeout(spDebounceTimer);
    spDebounceTimer = setTimeout(() => cargarReporteSaldoProv(1), 500);
}

function cambiarPaginaSaldoProv(delta) {
    const newPage = spPage + delta;
    if (newPage >= 1) cargarReporteSaldoProv(newPage);
}

async function exportarExcelSaldoProv() {
    const filters = {
        verSaldo: document.getElementById('sp-ver-saldo').value,
        fInicio: document.getElementById('sp-fecha-inicio').value,
        fFin: document.getElementById('sp-fecha-fin').value,
        q: document.getElementById('sp-search').value
    };

    const btn = event.currentTarget;
    const original = btn.innerHTML;
    btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i>';

    try {
        const res = await fetch('/api/reports/saldo-proveedores/export', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ filters })
        });

        const blob = await res.blob();
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `Saldos_Proveedores_${new Date().getTime()}.xlsx`;
        document.body.appendChild(a);
        a.click();
        a.remove();
    } catch (e) { alert("Error al exportar"); }
    finally { btn.innerHTML = original; }
}
// ----


// ==========================================
//  MÓDULO: GESTIÓN RECETAS
// ==========================================

// 1. Buscar Producto Maestro (Tipo 3) - CON FILTRO EMPRESA
async function buscarProdReceta(texto) {
    const box = document.getElementById('rec-prod-suggestions');
    const empresa = document.getElementById('rec-filter-empresa').value; // Obtener empresa

    if (texto.length < 2) { box.style.display = 'none'; return; }

    clearTimeout(debounceReceta);
    debounceReceta = setTimeout(async () => {
        try {
            // Enviamos el parámetro empresa en la URL
            const res = await fetch(`/api/recetas/productos/buscar?q=${encodeURIComponent(texto)}&empresa=${empresa}`);
            const data = await res.json();

            box.innerHTML = '';
            if (data.length > 0) {
                box.style.display = 'block';
                data.forEach(p => {
                    const div = document.createElement('div');
                    div.className = 'suggestion-item';
                    div.innerText = `${p.CodPro} - ${p.Nombre}`;
                    div.onclick = () => seleccionarProductoReceta(p);
                    box.appendChild(div);
                });
            } else {
                box.style.display = 'none';
            }
        } catch (e) { console.error(e); }
    }, 300);
}

// Función auxiliar para limpiar si cambia el combo
function limpiarBusquedaReceta() {
    document.getElementById('rec-prod-search').value = '';
    document.getElementById('rec-prod-id').value = '';
    document.getElementById('rec-prod-suggestions').style.display = 'none';
    document.getElementById('btn-cargar-receta').disabled = true;
    document.getElementById('rec-prod-selected-name').style.display = 'none';
    document.getElementById('receta-workspace').style.display = 'none';
}

function seleccionarProductoReceta(p) {
    document.getElementById('rec-prod-search').value = `${p.CodPro} - ${p.Nombre}`;
    document.getElementById('rec-prod-id').value = p.CodPro;
    document.getElementById('rec-prod-suggestions').style.display = 'none';
    document.getElementById('btn-cargar-receta').disabled = false;

    // Resetear vista inferior si cambia producto
    document.getElementById('receta-workspace').style.display = 'none';
}

// 2. Cargar Receta Existente
async function cargarRecetaActual() {
    const codProd = document.getElementById('rec-prod-id').value;
    if (!codProd) return;

    // Mostrar workspace
    document.getElementById('receta-workspace').style.display = 'block';

    // Limpiar array local
    recetaItems = [];

    try {
        const res = await fetch(`/api/recetas/${codProd}`);
        const data = await res.json();

        // Mapear datos BD a nuestro array local
        data.forEach(row => {
            recetaItems.push({
                codInsumo: row.CodInsumo,
                nombreInsumo: row.InsumoNombre,
                unimed: row.unimed,
                nombreUnidad: row.UnidadNombre,
                cantidad: row.Cantidad,
                tipo: row.Tipo,
                tipoNombre: row.TipoNombre
            });
        });

        renderTablaReceta();
    } catch (e) { console.error(e); alert('Error al cargar receta existente'); }
}

// Etiqueta visual del tipo de insumo (Tablas n_codtabla = 10: 1 Insumo, 2 Insumo - Producto)
function badgeTipoInsumo(tipo, tipoNombre) {
    const t = parseInt(tipo, 10);
    if (!t) return '';
    const fallback = { 1: 'Insumo', 2: 'Insumo - Producto' };
    const texto = tipoNombre || fallback[t] || `Tipo ${t}`;
    const clase = (t === 1 || t === 2) ? `rec-tipo-${t}` : 'rec-tipo-otro';
    return `<span class="rec-tipo-badge ${clase}">${escapeHtmlCfg(texto)}</span>`;
}

// 3. Buscar Insumo (Tipo 1 y 2) - CON FILTRO EMPRESA
async function buscarInsumoReceta(texto) {
    const box = document.getElementById('rec-ins-suggestions');
    // Obtenemos la empresa seleccionada arriba
    const empresa = document.getElementById('rec-filter-empresa').value;

    if (texto.length < 2) { box.style.display = 'none'; return; }

    clearTimeout(debounceReceta);
    debounceReceta = setTimeout(async () => {
        try {
            // Enviamos el parámetro empresa
            const res = await fetch(`/api/recetas/insumos/buscar?q=${encodeURIComponent(texto)}&empresa=${empresa}`);
            const data = await res.json();

            box.innerHTML = '';
            if (data.length > 0) {
                box.style.display = 'block';
                data.forEach(ins => {
                    const div = document.createElement('div');
                    div.className = 'suggestion-item';
                    div.innerHTML = `${escapeHtmlCfg(ins.CodPro)} - ${escapeHtmlCfg(ins.Nombre)}${badgeTipoInsumo(ins.Tipo, ins.TipoNombre)}`; // Muestro el código y el tipo
                    div.onclick = () => seleccionarInsumoReceta(ins);
                    box.appendChild(div);
                });
            } else { box.style.display = 'none'; }
        } catch (e) { console.error(e); }
    }, 300);
}

function seleccionarInsumoReceta(ins) {
    document.getElementById('rec-ins-search').value = ins.Nombre;
    document.getElementById('rec-ins-id').value = ins.CodPro;
    document.getElementById('rec-ins-unimed-id').value = ins.Unimed;
    document.getElementById('rec-ins-unimed-name').value = ins.UnidadNombre || 'UND';
    document.getElementById('rec-ins-tipo').value = ins.Tipo ?? '';
    document.getElementById('rec-ins-tipo-nombre').value = ins.TipoNombre || '';
    document.getElementById('rec-ins-suggestions').style.display = 'none';
    document.getElementById('rec-ins-cant').focus();
}

// 4. Agregar Insumo a la Tabla Local
function agregarInsumoALista() {
    const id = document.getElementById('rec-ins-id').value;
    const nombre = document.getElementById('rec-ins-search').value;
    const unidId = document.getElementById('rec-ins-unimed-id').value;
    const unidName = document.getElementById('rec-ins-unimed-name').value;
    const cant = parseFloat(document.getElementById('rec-ins-cant').value);
    const tipo = parseInt(document.getElementById('rec-ins-tipo').value, 10) || null;
    const tipoNombre = document.getElementById('rec-ins-tipo-nombre').value;

    if (!id || !cant || cant <= 0) {
        alert("Seleccione un insumo y una cantidad válida");
        return;
    }

    // Verificar si ya existe para sumar cantidad o avisar
    const existente = recetaItems.find(i => i.codInsumo === id);
    if (existente) {
        if (confirm("El insumo ya está en la receta. ¿Desea actualizar la cantidad?")) {
            existente.cantidad = cant;
        }
    } else {
        recetaItems.push({
            codInsumo: id,
            nombreInsumo: nombre,
            unimed: parseInt(unidId),
            nombreUnidad: unidName,
            cantidad: cant,
            tipo,
            tipoNombre
        });
    }

    renderTablaReceta();

    // Limpiar inputs detalle
    document.getElementById('rec-ins-search').value = '';
    document.getElementById('rec-ins-id').value = '';
    document.getElementById('rec-ins-tipo').value = '';
    document.getElementById('rec-ins-tipo-nombre').value = '';
    document.getElementById('rec-ins-unimed-name').value = '';
    document.getElementById('rec-ins-cant').value = '';
}

// 5. Renderizar Tabla
function renderTablaReceta() {
    const tbody = document.querySelector('#tabla-receta-detalle tbody');
    const msg = document.getElementById('receta-empty-msg');

    tbody.innerHTML = '';

    if (recetaItems.length === 0) {
        msg.style.display = 'block';
    } else {
        msg.style.display = 'none';

        recetaItems.forEach((item, index) => {
            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td>${escapeHtmlCfg(item.codInsumo)}</td>
                <td>${escapeHtmlCfg(item.nombreInsumo)}${badgeTipoInsumo(item.tipo, item.tipoNombre)}</td>
                <td>${escapeHtmlCfg(item.nombreUnidad)}</td>
                <td>${item.cantidad.toFixed(2)}</td>
                <td>
                    <button class="btn-delete btn-sm" onclick="eliminarInsumoReceta(${index})">
                        <i class="fas fa-trash"></i>
                    </button>
                </td>
            `;
            tbody.appendChild(tr);
        });
    }
}

function eliminarInsumoReceta(index) {
    recetaItems.splice(index, 1);
    renderTablaReceta();
}

// 6. Guardar Todo en BD
async function guardarRecetaDB() {
    const codProd = document.getElementById('rec-prod-id').value;

    if (!codProd) { alert("Error: No hay producto seleccionado"); return; }
    // Nota: Permitimos guardar receta vacía (sería como borrar la receta)

    if (!confirm("¿Guardar cambios en la receta? Se sobrescribirá la receta anterior.")) return;

    try {
        const res = await fetch('/api/recetas', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                codProd: codProd,
                items: recetaItems
            })
        });

        if (res.ok) {
            alert("Receta guardada correctamente");
        } else {
            alert("Error al guardar");
        }
    } catch (e) {
        console.error(e);
        alert("Error de conexión");
    }
}

// --- FUNCIONES CIERRE DE TURNOS ---

async function cargarTurnosControl() {
    const container = document.getElementById('turnos-container');
    container.innerHTML = '<div style="text-align:center; width:100%;"><i class="fas fa-spinner fa-spin fa-3x"></i></div>';

    try {
        const res = await fetch('/api/operaciones/turnos');
        const data = await res.json().catch(() => ({}));

        if (!res.ok) {
            const mensaje = res.status === 403
                ? 'No tiene permiso para consultar el cierre de turnos.'
                : (data.message || 'Error al cargar los turnos.');
            container.innerHTML = `<p>${mensaje}</p>`;
            return;
        }

        container.innerHTML = '';
        if (data.length === 0) {
            container.innerHTML = '<p>No tiene empresas activas asignadas para el cierre de turnos.</p>';
            return;
        }
        data.forEach(t => {
            const turnoActual = parseInt(t.conversion);
            const card = document.createElement('div');
            card.className = 'status-card';
            card.style.textAlign = 'center';
            card.style.justifyContent = 'space-between';

            // Estética según el turno
            const icon = turnoActual === 1 ? 'fa-sun' : 'fa-moon';
            const color = turnoActual === 1 ? '#f59e0b' : '#3b82f6';
            const labelTurno = turnoActual === 1 ? 'PRIMER TURNO' : 'SEGUNDO TURNO';

            card.innerHTML = `
                <div class="card-header" style="justify-content: center; border:none;">
                    <span class="table-name" style="font-size: 1.2rem;">${t.c_describe.trim()}</span>
                </div>
                <div style="margin: 15px 0;">
                    <i class="fas ${icon}" style="font-size: 4rem; color: ${color}; transition: 0.3s;"></i>
                </div>
                <div class="card-data">
                    <div style="font-size: 1.5rem; font-weight: 800; color: var(--text-color);">${labelTurno}</div>
                    <div style="color: var(--text-secondary); font-size: 0.8rem;">CÓDIGO SEDE: ${t.n_numero}</div>
                </div>
                <button class="btn-save" onclick="prepararCambioTurno(${t.n_numero}, ${turnoActual})" 
                        style="margin-top: 20px; width: 100%; background: var(--accent);">
                    <i class="fas fa-right-left"></i> Cambiar a Turno ${turnoActual === 1 ? '2' : '1'}
                </button>
            `;
            container.appendChild(card);
        });
    } catch (e) { container.innerHTML = '<p>Error de conexión al cargar los turnos.</p>'; }
}

// Variables temporales para el cambio
let turnoPendiente = { id: null, nuevoValor: null };

function prepararCambioTurno(id, turnoActual) {
    turnoPendiente.id = id;
    turnoPendiente.nuevoValor = turnoActual === 1 ? 2 : 1;

    // Reutilizamos el modal de password que ya tienes en el proyecto
    abrirModalPassword('TURNO');
}

// MODIFICACIÓN A LA FUNCIÓN EXISTENTE DE VALIDACIÓN EN script.js
// Busca tu función document.getElementById('form-validate-pass').onsubmit y actualízala:

/* ACTUALIZAR EL ONSUBMIT DEL MODAL DE PASSWORD */
/*
if (document.getElementById('form-validate-pass')) {
    document.getElementById('form-validate-pass').onsubmit = async (e) => {
        e.preventDefault();
        const tipo = document.getElementById('pass-type').value;
        const clave = document.getElementById('pass-input').value;

        // Lógica para COMISION (Ya la tienes)
        if (tipo === 'COMISION') {
            // ... tu código existente de comisión ...
        }

        // NUEVA LÓGICA PARA TURNO
        else if (tipo === 'TURNO') {
            try {
                const res = await fetch('/api/operaciones/validar-clave-turno', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ password: clave })
                });
                const data = await res.json().catch(() => ({}));

                if (!res.ok) {
                    alert(res.status === 403
                        ? 'No tiene permiso para autorizar cambios de turno.'
                        : (data.message || 'No se pudo validar la autorización.'));
                    return;
                }

                if (data.success) {
                    closeModal('modal-password');
                    ejecutarCambioTurno();
                } else {
                    alert(data.message);
                }
            } catch (err) { alert('Error de validación'); }
        }
    };
}*/
/* ==========================================
   UNIFICACIÓN DE VALIDACIÓN DE CLAVES
   ========================================== */
if (document.getElementById('form-validate-pass')) {
    document.getElementById('form-validate-pass').onsubmit = async (e) => {
        e.preventDefault();

        const tipo = document.getElementById('pass-type').value; // 'COMISION' o 'TURNO'
        const clave = document.getElementById('pass-input').value;

        // --- CASO 1: DESBLOQUEAR COMISIÓN EN PRODUCTOS ---
        if (tipo === 'COMISION') {
            try {
                const res = await fetch('/api/validate-password', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ clave, tipo })
                });
                const data = await res.json();

                if (data.success) {
                    closeModal('modal-password');
                    // Acción específica: Desbloquear el input de comisión
                    const inputCom = document.getElementById('p-comision');
                    inputCom.readOnly = false;
                    inputCom.style.background = 'var(--input-bg)';
                    inputCom.focus();
                    inputCom.select();
                } else {
                    alert(data.message || 'Clave incorrecta');
                }
            } catch (error) {
                alert('Error de conexión al validar comisión');
            }
        }

        // --- CASO 2: AUTORIZAR CAMBIO DE TURNO ---
        else if (tipo === 'TURNO') {
            try {
                const res = await fetch('/api/operaciones/validar-clave-turno', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ password: clave })
                });
                const data = await res.json();

                if (data.success) {
                    closeModal('modal-password');
                    // Acción específica: Ejecutar el cambio en la BD
                    ejecutarCambioTurno();
                } else {
                    alert(data.message || 'Clave incorrecta');
                }
            } catch (err) {
                alert('Error de conexión al validar turno');
            }
        }
    };
}

async function ejecutarCambioTurno() {
    try {
        const res = await fetch(`/api/operaciones/turnos/${turnoPendiente.id}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ nuevoTurno: turnoPendiente.nuevoValor })
        });
        const data = await res.json().catch(() => ({}));

        if (res.ok) {
            alert(data.message || 'Turno actualizado correctamente');
            cargarTurnosControl(); // Recargar tarjetas
        } else {
            alert(res.status === 403
                ? 'No tiene acceso a la empresa solicitada.'
                : (data.message || 'No se pudo actualizar el turno.'));
        }
    } catch (e) { alert('Error de conexión al actualizar el turno.'); }
}

// ==========================================
//  MÓDULO: CARGO CAJA RESULTADO (Dashboard + Matriz Dinamica)
// ==========================================
const MESES_CORTO = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
const MESES_LARGO = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];

let ccChartMensual = null;
let ccChartTipos = null;
let ccLastQuery = null;
let ccChartData = null;
let ccDashboardRequest = 0;
let ccDetailRequest = 0;
let ccDetailController = null;
let ccDetailContext = null;
let ccDetailTrigger = null;
let ccPreviousOverflow = '';

function inicializarAnioCargo() {
    const input = document.getElementById('cc-anio');
    if (input && !input.value) input.value = new Date().getFullYear();
}

// Variables gráficas Estadística de Venta
let veChartDeposit = null;
let veChartDona = null;
let veChartEvolucion = null;

function fmtMoneda(val) {
    return 'S/ ' + (parseFloat(val) || 0).toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function getCargoResultadoFilters() {
    return {
        sede: document.getElementById('cc-sede').value,
        anio: document.getElementById('cc-anio').value || new Date().getFullYear(),
        turno: document.getElementById('cc-turno').value,
        tipoDoc: document.getElementById('cc-tipo-doc').value,
        fInicio: document.getElementById('cc-fecha-inicio').value,
        fFin: document.getElementById('cc-fecha-fin').value
    };
}

async function cargarComboSedeCargo() {
    const select = document.getElementById('cc-sede');
    if (!select) return;
    select.innerHTML = '<option value="all">Todas</option>';
    try {
        const res = await fetch('/api/reports/listas/empresas');
        if (res.ok) {
            const data = await res.json();
            data.forEach(item => {
                const opt = document.createElement('option');
                opt.value = item.n_numero;
                opt.innerText = item.c_describe;
                select.appendChild(opt);
            });
        }
    } catch (e) {
        console.error('Error cargando sedes', e);
    }
}

function mostrarToast(msg) {
    const el = document.getElementById('cc-toast');
    const txt = document.getElementById('cc-toast-msg');
    if (!el) return;
    if (txt) txt.innerText = msg || 'Consultando…';
    el.classList.add('show');
}

function ocultarToast() {
    const el = document.getElementById('cc-toast');
    if (el) el.classList.remove('show');
}

async function cargarCargoResultado() {
    const requestId = ++ccDashboardRequest;
    const filters = getCargoResultadoFilters();
    const sedeLabel = document.getElementById('cc-sede').selectedOptions[0]?.textContent || 'Todas';
    const btn = document.getElementById('cc-btn-consultar');
    const btnOriginal = '<i class="fas fa-search"></i> Consultar';
    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Consultando…';
    }
    mostrarToast();
    try {
        const res = await fetch('/api/cargos/dashboard', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ filters })
        });
        if (!res.ok) {
            alert(res.status === 403 ? 'Sin permisos de Reportes' : 'Error al consultar');
            return;
        }
        const data = await res.json();
        if (requestId !== ccDashboardRequest) return;
        ccLastQuery = { filters: { ...filters }, sedeLabel };

        document.getElementById('cc-total').innerText = fmtMoneda(data.kpis.total);
        document.getElementById('cc-registros').innerText = data.kpis.registros.toLocaleString('es-PE');
        document.getElementById('cc-total-general').innerText = fmtMoneda(data.totalGeneral);

        renderMatrizCargo(data.matrix, data.porMes);
        renderChartsCargo(data.porMes, data.matrix);
    } catch (e) {
        console.error(e);
        alert('Error al consultar el dashboard');
    } finally {
        if (requestId !== ccDashboardRequest) return;
        ocultarToast();
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = btnOriginal;
        }
    }
}

function renderMatrizCargo(matrix, porMes) {
    const table = document.getElementById('cc-matriz');
    const thead = table.querySelector('thead');
    const tbody = table.querySelector('tbody');
    if (!table || !tbody) return;

    let head = '<tr><th style="text-align:left; padding:10px; border:1px solid var(--border-color); background:var(--accent); color:#fff;">TIPO DE CARGO</th>';
    MESES_CORTO.forEach(m => { head += `<th style="padding:10px; border:1px solid var(--border-color); background:var(--accent); color:#fff;">${m}</th>`; });
    head += '<th style="padding:10px; border:1px solid var(--border-color); background:var(--accent); color:#fff;">TOTAL GENERAL</th></tr>';
    thead.innerHTML = head;

    if (!matrix || matrix.length === 0) {
        tbody.innerHTML = '<tr><td colspan="14" style="text-align:center; padding:20px;">No hay datos para los filtros seleccionados</td></tr>';
        return;
    }

    let rows = '';
    let colTotals = new Array(12).fill(0);
    let grandTotal = 0;

    matrix.forEach((row, rowIndex) => {
        rows += `<tr style="cursor:pointer;">`;
        rows += `<td style="padding:8px 10px; border:1px solid var(--border-color); font-weight:600;">${escapeHtmlCfg(row.tipoCargo)}</td>`;
        row.meses.forEach((val, i) => {
            colTotals[i] += val;
            rows += `<td style="padding:8px 10px; border:1px solid var(--border-color); text-align:right; font-variant-numeric: tabular-nums;"><button type="button" class="cc-matrix-cell" data-row="${rowIndex}" data-month="${i + 1}" aria-label="${escapeHtmlCfg(row.tipoCargo)} — ${MESES_LARGO[i]}, ${fmtMoneda(val)}">${val ? fmtMoneda(val) : '-'}</button></td>`;
        });
        grandTotal += row.total;
        rows += `<td style="padding:8px 10px; border:1px solid var(--border-color); text-align:right; font-weight:bold; background:var(--accent-light, rgba(0,0,0,.03));"><button type="button" class="cc-matrix-cell" data-row="${rowIndex}" data-month="0" aria-label="${escapeHtmlCfg(row.tipoCargo)} — Total del periodo">${fmtMoneda(row.total)}</button></td>`;
        rows += '</tr>';
    });

    let foot = '<tr style="font-weight:bold;">';
    foot += '<td style="padding:8px 10px; border:1px solid var(--border-color); background:rgba(0,0,0,.05);">TOTAL GENERAL</td>';
    colTotals.forEach(t => { foot += `<td style="padding:8px 10px; border:1px solid var(--border-color); text-align:right; background:rgba(0,0,0,.05);">${t ? fmtMoneda(t) : '-'}</td>`; });
    foot += `<td style="padding:8px 10px; border:1px solid var(--border-color); text-align:right; background:rgba(0,0,0,.05);">${fmtMoneda(grandTotal)}</td>`;
    foot += '</tr>';

    tbody.innerHTML = rows + foot;
    tbody.onclick = event => {
        const button = event.target.closest('button[data-row]');
        if (button) abrirDetalleCargo(matrix[Number(button.dataset.row)].tipoCargo, Number(button.dataset.month), button);
    };
}

function ccCompactMoney(value) {
    return 'S/ ' + new Intl.NumberFormat('es-PE', { notation: 'compact', maximumFractionDigits: 1 }).format(value);
}

function renderChartsCargo(porMes, matrix) {
    ccChartData = { porMes, matrix };
    if (typeof Chart === 'undefined') return;
    const ctxM = document.getElementById('cc-chart-mensual');
    const ctxT = document.getElementById('cc-chart-tipos');
    if (!ctxM || !ctxT) return;
    ccChartMensual?.destroy();
    ccChartTipos?.destroy();
    ccChartTipos = null;
    const css = getComputedStyle(document.documentElement);
    const textColor = css.getPropertyValue('--text-color').trim();
    const gridColor = css.getPropertyValue('--border-color').trim();
    const state = (id, message) => {
        const el = document.getElementById(id);
        el.textContent = message;
        el.hidden = !message;
    };
    state('cc-monthly-state', porMes.some(value => Number(value) !== 0) ? '' : 'Sin importes para los filtros seleccionados.');
    ccChartMensual = new Chart(ctxM, {
        type: 'bar',
        data: {
            labels: MESES_CORTO,
            datasets: [{ label: 'Monto por mes', data: porMes, backgroundColor: '#2F5FC4', borderRadius: 5, maxBarThickness: 44 }]
        },
        options: {
            responsive: true, maintainAspectRatio: false,
            layout: { padding: { top: 28, bottom: 18, right: 14 } },
            plugins: {
                legend: { display: false },
                datalabels: {
                    display: context => Number(context.dataset.data[context.dataIndex]) !== 0 ? 'auto' : false,
                    color: textColor, font: { size: 11, weight: '600' },
                    anchor: context => Number(context.dataset.data[context.dataIndex]) < 0 ? 'start' : 'end',
                    align: context => Number(context.dataset.data[context.dataIndex]) < 0 ? 'bottom' : 'top',
                    offset: 5,
                    formatter: (value, context) => {
                        const exact = fmtMoneda(value);
                        const available = (context.chart.chartArea?.width || context.chart.width) / 12 - 4;
                        context.chart.ctx.font = '600 11px sans-serif';
                        return context.chart.ctx.measureText(exact).width <= available ? exact : ccCompactMoney(value);
                    }
                },
                tooltip: { padding: 12, callbacks: { label: context => ` ${context.label}: ${fmtMoneda(context.parsed.y)}` } }
            },
            scales: {
                x: { grid: { display: false }, ticks: { color: textColor, autoSkip: false, minRotation: context => context.chart.width < 480 ? 45 : 0, maxRotation: 45, font: { size: 11 } } },
                y: { beginAtZero: true, grace: '15%', border: { display: false }, grid: { color: gridColor }, ticks: { color: textColor, maxTicksLimit: 6, callback: value => ccCompactMoney(value) } }
            }
        }
    });

    const sorted = matrix.map(row => ({ label: row.tipoCargo, total: Number(row.total) || 0 }))
        .sort((a, b) => b.total - a.total);
    const negative = sorted.some(row => row.total < 0);
    const total = sorted.reduce((sum, row) => sum + row.total, 0);
    // Negative categories stay individually visible; they cannot form a part-to-whole chart.
    const entries = negative ? sorted : sorted.filter(row => row.total > 0).slice(0, 8);
    const remainder = negative ? [] : sorted.filter(row => row.total > 0).slice(8);
    if (remainder.length) entries.push({ label: 'Otros', total: remainder.reduce((sum, row) => sum + row.total, 0) });
    document.getElementById('cc-types-description').textContent = negative ? 'Importes por categoría · Incluye ajustes negativos' : 'Top 8 + Otros · Participación del total';
    document.getElementById('cc-legend-hint').hidden = entries.length <= 4;
    const palette = ['#2F5FC4', '#047857', '#b45309', '#dc2626', '#7c3aed', '#0e7490', '#be185d', '#4d7c0f', '#64748b'];
    const percent = value => (value / total * 100).toLocaleString('es-PE', { maximumFractionDigits: 1 }) + '%';
    document.getElementById('cc-types-legend').innerHTML = entries.map((row, index) =>
        `<li><span class="cc-legend-dot" style="background:${palette[index % palette.length]}"></span><span class="cc-legend-name">${escapeHtmlCfg(row.label)}</span><span class="cc-legend-value">${fmtMoneda(row.total)}${!negative && total > 0 ? `<small>${percent(row.total)}</small>` : ''}</span></li>`
    ).join('');
    document.getElementById('cc-donut-wrap').hidden = negative || total <= 0;
    state('cc-types-state', negative ? 'Hay categorías con importes negativos. Se muestran los montos sin porcentajes de distribución.' : total <= 0 ? 'Sin importes para los filtros seleccionados.' : '');
    if (negative || total <= 0) return;
    ccChartTipos = new Chart(ctxT, {
        type: 'doughnut',
        data: { labels: entries.map(row => row.label), datasets: [{ data: entries.map(row => row.total), backgroundColor: palette, borderWidth: 2, borderColor: css.getPropertyValue('--card-bg').trim() }] },
        plugins: [{ id: 'ccTotalCenter', afterDraw(chart) {
            const arc = chart.getDatasetMeta(0).data[0];
            if (!arc) return;
            const { ctx } = chart;
            const available = arc.innerRadius * 1.7;
            ctx.save(); ctx.fillStyle = textColor; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
            ctx.font = '500 12px sans-serif'; ctx.fillText('Total', arc.x, arc.y - 14);
            let size = 16;
            const label = fmtMoneda(total);
            while (size > 10) { ctx.font = `700 ${size}px sans-serif`; if (ctx.measureText(label).width <= available) break; size--; }
            ctx.fillText(ctx.measureText(label).width <= available ? label : ccCompactMoney(total), arc.x, arc.y + 9, available);
            ctx.restore();
        } }],
        options: {
            responsive: true, maintainAspectRatio: false, cutout: '66%',
            plugins: {
                legend: { display: false },
                datalabels: { color: '#fff', font: { size: 11, weight: '700' }, display: context => Number(context.dataset.data[context.dataIndex]) / total >= .07 ? 'auto' : false, formatter: value => percent(value) },
                tooltip: { padding: 12, callbacks: { label: context => ` ${fmtMoneda(context.parsed)} · ${percent(context.parsed)}` } }
            }
        }
    });
}

new MutationObserver(() => {
    if (ccChartData) renderChartsCargo(ccChartData.porMes, ccChartData.matrix);
}).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

function cerrarDetalleCargo() {
    const modal = document.getElementById('modal-cargo-detalle');
    if (modal.style.display === 'none' || !modal.style.display) return;
    ++ccDetailRequest;
    ccDetailController?.abort();
    modal.style.display = 'none';
    document.body.style.overflow = ccPreviousOverflow;
    ccDetailTrigger?.focus();
}

function reintentarDetalleCargo() {
    if (ccDetailContext) cargarDetalleCargo();
}

async function abrirDetalleCargo(tipoCargo, mes, trigger = document.activeElement) {
    const modal = document.getElementById('modal-cargo-detalle');
    const query = ccLastQuery || { filters: getCargoResultadoFilters(), sedeLabel: document.getElementById('cc-sede').selectedOptions[0]?.textContent || 'Todas' };
    ccDetailContext = { tipoCargo, mes, filters: { ...query.filters } };
    const period = mes === 0 ? 'Total del periodo' : MESES_LARGO[mes - 1];
    document.getElementById('cc-detalle-titulo').textContent = `${tipoCargo} — ${period}`;
    const dates = [query.filters.fInicio, query.filters.fFin].filter(Boolean).join(' → ');
    document.getElementById('cc-detalle-contexto').textContent = `${query.sedeLabel} · Año ${query.filters.anio}${dates ? ' · ' + dates : ''}`;
    if (modal.style.display !== 'flex') {
        ccDetailTrigger = trigger;
        ccPreviousOverflow = document.body.style.overflow;
    }
    modal.style.display = 'flex';
    document.body.style.overflow = 'hidden';
    modal.querySelector('.cc-detail-dialog').focus();
    modal.querySelector('.cc-detail-body').scrollTop = 0;
    modal.onclick = event => { if (event.target === modal) cerrarDetalleCargo(); };
    modal.onkeydown = event => {
        if (event.key === 'Escape') { event.preventDefault(); cerrarDetalleCargo(); }
        if (event.key === 'Tab') {
            const focusable = [...modal.querySelectorAll('button, [href], [tabindex="0"]')].filter(el => !el.hidden && el.getClientRects().length);
            const first = focusable[0], last = focusable[focusable.length - 1];
            if (event.shiftKey && (document.activeElement === first || document.activeElement === modal.querySelector('.cc-detail-dialog'))) { event.preventDefault(); last?.focus(); }
            else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
        }
    };
    await cargarDetalleCargo();
}

async function cargarDetalleCargo() {
    ccDetailController?.abort();
    ccDetailController = new AbortController();
    const requestId = ++ccDetailRequest;
    const body = document.querySelector('#modal-cargo-detalle .cc-detail-body');
    const status = document.getElementById('cc-detail-status');
    const retry = document.getElementById('cc-detail-retry');
    const tR = document.querySelector('#cc-detalle-razones tbody');
    const tD = document.querySelector('#cc-detalle-registros tbody');
    body.setAttribute('aria-busy', 'true');
    if (document.activeElement === retry) body.focus();
    status.hidden = false; status.textContent = 'Cargando detalle…'; retry.hidden = true;
    tR.innerHTML = ''; tD.innerHTML = '';
    document.getElementById('cc-detail-total').textContent = '—';
    document.getElementById('cc-detail-count').textContent = '—';
    document.getElementById('cc-detail-limit').textContent = '';
    try {
        const res = await fetch('/api/cargos/detalle', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(ccDetailContext), signal: ccDetailController.signal
        });
        if (!res.ok) throw new Error(res.status === 403 ? 'No tienes permiso para consultar este detalle.' : 'No se pudo cargar el detalle.');
        const data = await res.json();
        if (requestId !== ccDetailRequest) return;
        const total = data.razones.reduce((sum, row) => sum + Number(row.monto), 0);
        const count = data.razones.reduce((sum, row) => sum + Number(row.n), 0);
        document.getElementById('cc-detail-total').textContent = fmtMoneda(total);
        document.getElementById('cc-detail-count').textContent = count.toLocaleString('es-PE');
        document.getElementById('cc-detail-limit').textContent = `Mostrando ${data.registros.length.toLocaleString('es-PE')} de ${count.toLocaleString('es-PE')} movimientos${count > 500 && data.registros.length === 500 ? ' · Se incluyen los 500 más recientes.' : ''}`;
        status.hidden = true;
        tR.innerHTML = data.razones.length ? data.razones.map(row => `<tr><td>${escapeHtmlCfg(row.razon)}</td><td>${fmtMoneda(row.monto)}</td><td>${Number(row.n).toLocaleString('es-PE')}</td></tr>`).join('') : '<tr><td colspan="3" class="cc-empty">Sin datos</td></tr>';
        const cell = (label, value, extra = '') => `<td data-label="${label}" ${extra}>${escapeHtmlCfg(value || '—')}</td>`;
        tD.innerHTML = data.registros.length ? data.registros.map(row => {
            const [date, ...time] = String(row.fecha || '').split(' ');
            return `<tr>${cell('Documento', row.Documento, 'class="cc-document"')}${cell('Tipo', row.tipoDoc)}<td data-label="Fecha">${escapeHtmlCfg(date)}<small class="cc-date-time">${escapeHtmlCfg(time.join(' '))}</small></td>${cell('Razón', row.razon)}${cell('Destinatario', row.destinatario)}${cell('Empresa', row.empresa)}${cell('Sede', row.emp)}${cell('Monto', fmtMoneda(row.Monto))}</tr>`;
        }).join('') : '<tr><td colspan="8" class="cc-empty">Sin movimientos</td></tr>';
    } catch (error) {
        if (requestId !== ccDetailRequest || error.name === 'AbortError') return;
        status.hidden = false; status.textContent = error.message || 'No se pudo cargar el detalle.';
        retry.hidden = false;
    } finally {
        if (requestId === ccDetailRequest) body.setAttribute('aria-busy', 'false');
    }
}

async function exportarCargoResultado() {
    const btn = event.currentTarget;
    const original = btn.innerHTML;
    btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i>';

    try {
        const res = await fetch('/api/cargos/export', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ filters: getCargoResultadoFilters() })
        });
        if (!res.ok) { alert('Error al exportar'); return; }
        const blob = await res.blob();
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'CargoCajaResultado.xlsx';
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.URL.revokeObjectURL(url);
    } catch (e) {
        console.error(e);
        alert('Error al exportar');
    } finally {
        btn.innerHTML = original;
    }
}

// ==========================================
//  USUARIO EN SESIÓN (sidebar, solo visual)
// ==========================================

function mostrarUsuarioSidebar(user) {
    const cont = document.getElementById('sidebar-user');
    if (!cont || !user) return;
    const nombre = String(user.nombre || '').trim() || String(user.usuario || '').trim();
    if (!nombre) return;
    const rolTexto = String(user.rol || '').trim().toLowerCase();
    const rol = rolTexto ? rolTexto.charAt(0).toUpperCase() + rolTexto.slice(1) : '';
    const iniciales = nombre.split(/\s+/).filter(Boolean).slice(0, 2)
        .map(p => p.charAt(0).toUpperCase()).join('');

    document.getElementById('sidebar-user-avatar').textContent = iniciales;
    document.getElementById('sidebar-user-name').textContent = nombre;
    document.getElementById('sidebar-user-role').textContent = rol;
    cont.title = rol ? `${nombre} · ${rol}` : nombre;
    cont.hidden = false;
}

// ==========================================
//  CONFIGURADOR DE ACTUALIZACIONES (ADMIN)
// ==========================================

function escapeHtmlCfg(texto) {
    return String(texto == null ? '' : texto)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

async function cargarConfigActualizacion() {
    try {
        const res = await fetch('/api/admin/config-actualizaciones');
        if (!res.ok) return;
        const data = await res.json();

        const cont = document.getElementById('cfg-vigente');
        if (cont) {
            if (data.activo) {
                const f = data.activo.fecha_creacion ? new Date(data.activo.fecha_creacion).toLocaleString() : '-';
                cont.innerHTML = `
                    <p style="margin:4px 0;"><strong>Nota / Versión:</strong> ${data.activo.nota ? escapeHtmlCfg(data.activo.nota) : '—'}</p>
                    <p style="margin:4px 0;"><strong>Enlace:</strong> <a href="${escapeHtmlCfg(data.activo.drive_url)}" target="_blank" rel="noopener">${escapeHtmlCfg(data.activo.drive_url)}</a></p>
                    <p style="margin:4px 0;"><strong>SHA256:</strong> ${data.activo.sha256 ? '<code>' + escapeHtmlCfg(data.activo.sha256) + '</code>' : '<em>No configurado (la instalación omite la validación de integridad)</em>'}</p>
                    <p style="margin:4px 0;"><strong>Registrado por:</strong> ${escapeHtmlCfg(data.activo.creado_por)} — ${f}</p>`;
            } else {
                cont.innerHTML = '<em>Sin configuración registrada. Se usarán los valores por defecto.</em>';
            }
        }

        const tbody = document.querySelector('#cfg-historial-table tbody');
        if (tbody) {
            tbody.innerHTML = '';
            (data.historial || []).forEach(h => {
                const f = h.fecha_creacion ? new Date(h.fecha_creacion).toLocaleString() : '-';
                const tr = document.createElement('tr');
                tr.innerHTML = `<td>${f}</td>
                    <td>${h.nota ? escapeHtmlCfg(h.nota) : '—'}</td>
                    <td style="max-width:280px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapeHtmlCfg(h.drive_url)}</td>
                    <td>${h.sha256 ? escapeHtmlCfg(h.sha256.substring(0, 12)) + '…' : '—'}</td>
                    <td>${escapeHtmlCfg(h.creado_por)}</td>`;
                tbody.appendChild(tr);
            });
            if (!data.historial || data.historial.length === 0) {
                tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; color:#888;">Sin registros</td></tr>';
            }
        }
    } catch (e) { console.error(e); }
}

async function guardarConfigActualizacion() {
    const drive_url = document.getElementById('cfg-drive-url').value.trim();
    const sha256 = document.getElementById('cfg-sha256').value.trim();
    const nota = document.getElementById('cfg-nota').value.trim();

    if (!drive_url) { alert('Ingrese el enlace de Google Drive del archivo .zip'); return; }
    if (!confirm('¿Guardar esta configuración? El instalador .BAT que descargan los usuarios se generará con este enlace.')) return;

    try {
        const res = await fetch('/api/admin/config-actualizaciones', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ drive_url, sha256: sha256 || null, nota: nota || null })
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok) {
            alert(data.message || 'Configuración guardada');
            document.getElementById('cfg-drive-url').value = '';
            document.getElementById('cfg-sha256').value = '';
            document.getElementById('cfg-nota').value = '';
            cargarConfigActualizacion();
        } else {
            alert(data.message || 'Error al guardar');
        }
    } catch (e) { console.error(e); alert('Error de conexión'); }
}

// ==========================================
//  ESTADÍSTICA DE VENTA
// ==========================================

function actualizarTurnoLabels() {
    const empresa = document.getElementById('ve-empresa').value;
    const turnoSelect = document.getElementById('ve-turno');
    if (!turnoSelect) return;
    const map = {
        'Cocineria':               { 1: 'Noche', 2: 'Día' },
        'Mar Picante 1':           { 1: 'Día',   2: 'Noche' },
        'Inversiones Abruzzo Sac': { 1: 'Día',   2: 'Noche' }
    };
    const labels = map[empresa] || { 1: 'Turno 1', 2: 'Turno 2' };
    turnoSelect.querySelectorAll('option').forEach(opt => {
        if (opt.value === '1') opt.textContent = labels[1];
        else if (opt.value === '2') opt.textContent = labels[2];
    });
}

function setDefaultVentasFechas() {
    const today = new Date().toISOString().split('T')[0];
    const fInicio = document.getElementById('ve-fecha-inicio');
    const fFin = document.getElementById('ve-fecha-fin');
    if (fInicio && !fInicio.value) fInicio.value = today;
    if (fFin && !fFin.value) fFin.value = today;
}

function getVentasFiltros() {
    return {
        empresa: document.getElementById('ve-empresa').value,
        turno: document.getElementById('ve-turno').value,
        fInicio: document.getElementById('ve-fecha-inicio').value,
        fFin: document.getElementById('ve-fecha-fin').value
    };
}

async function cargarEstadisticaVentas() {
    const f = getVentasFiltros();
    const btn = document.getElementById('ve-btn-consultar');
    if (!f.fInicio || !f.fFin) { alert('Seleccione rango de fechas'); return; }

    const inicio = new Date(f.fInicio + 'T00:00:00');
    const fin = new Date(f.fFin + 'T00:00:00');
    if (fin < inicio) { alert('La fecha fin no puede ser menor que la fecha inicio'); return; }

    const textoBtn = btn.innerHTML;
    btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Consultando...';
    btn.disabled = true;

    try {
        const esRango = f.fInicio !== f.fFin;
        let result;

        if (esRango) {
            const params = new URLSearchParams({
                empresa: f.empresa, turno: f.turno,
                fInicio: f.fInicio, fFin: f.fFin
            });
            const res = await fetch(`/api/reports/ventas-estadistica/rango?${params}`);
            if (!res.ok) throw new Error(res.statusText);
            result = await res.json();
        } else {
            const d = inicio;
            const params = new URLSearchParams({
                empresa: f.empresa, turno: f.turno,
                dia: d.getDate(), mes: d.getMonth() + 1, anio: d.getFullYear()
            });
            const res = await fetch(`/api/reports/ventas-estadistica?${params}`);
            if (!res.ok) throw new Error(res.statusText);
            const raw = await res.json();
            result = {
                data: raw.data || [],
                diario: [{ fecha: f.fInicio, total: (raw.data || []).reduce((s, r) => s + (parseFloat(r.Soles) || 0), 0) }],
                totalGeneral: (raw.data || []).reduce((s, r) => s + (parseFloat(r.Soles) || 0), 0)
            };
        }

        renderKPIsVentas(result.data, result.totalGeneral);
        renderChartsVentas(result.data, result.diario);
        renderTablaVentas(result.data, result.totalGeneral);

    } catch (e) {
        console.error('Error cargando estadística de venta:', e);
        alert('Error al consultar la estadística de venta');
    } finally {
        btn.innerHTML = textoBtn;
        btn.disabled = false;
    }
}

// Tipos de cobro que cuentan como EFECTIVO: 0 Efectivo y 11 Adelanto Nota Venta (ventas sin
// documento, no se abonan a banco). Mantener en sincronía con lib/ventas-estadistica-report.js.
const VE_TIPOS_EFECTIVO = [0, 11];
const veEsEfectivo = r => VE_TIPOS_EFECTIVO.includes(Number(r.tipo));

function renderKPIsVentas(data, totalGeneral) {
    let efectivo = 0, depositos = 0;
    data.forEach(r => {
        const soles = parseFloat(r.Soles) || 0;
        if (veEsEfectivo(r)) efectivo += soles;
        else depositos += soles;
    });
    const total = efectivo + depositos;
    const pctEfectivo = total > 0 ? ((efectivo / total) * 100).toFixed(1) : 0;

    document.getElementById('ve-kpi-total').innerText = fmtMoneda(total);
    document.getElementById('ve-kpi-efectivo').innerText = fmtMoneda(efectivo);
    document.getElementById('ve-kpi-depositos').innerText = fmtMoneda(depositos);
    document.getElementById('ve-kpi-pct-efectivo').innerText = pctEfectivo + '%';
}

function renderChartsVentas(data, diario) {
    if (typeof Chart === 'undefined') return;

    const ctxDep = document.getElementById('ve-chart-depositos');
    const ctxDon = document.getElementById('ve-chart-dona');
    const ctxEvo = document.getElementById('ve-chart-evolucion');
    if (!ctxDep || !ctxDon || !ctxEvo) return;

    if (veChartDeposit) veChartDeposit.destroy();
    if (veChartDona) veChartDona.destroy();
    if (veChartEvolucion) veChartEvolucion.destroy();

    // Ordenar por monto descendente para que las barras se vean de mayor a menor
    // (no afecta a la dona ni a la tabla, que siguen usando `data`).
    const dataBarras = [...data].sort((a, b) => (parseFloat(b.Soles) || 0) - (parseFloat(a.Soles) || 0));
    const labels = dataBarras.map(r => r.tDeposito);
    const valores = dataBarras.map(r => parseFloat(r.Soles) || 0);
    const paleta = ['#2F5FC4', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#06b6d4', '#ec4899', '#84cc16', '#f97316'];

    const numTipos = labels.length;
    const textColor = getComputedStyle(document.documentElement).getPropertyValue('--text-color').trim() || '#1f2937';

    // El ranking siempre es horizontal: prioriza nombres legibles y mantiene una fila
    // estable por tipo de cobro. La altura explícita evita el crecimiento recursivo de
    // Chart.js al redimensionar con maintainAspectRatio:false.
    const rankingHeight = Math.max(240, numTipos * 44);
    const wrapDep = document.getElementById('ve-chart-depositos-wrap');
    if (wrapDep) {
        wrapDep.style.height = rankingHeight + 'px';
    }
    ctxDep.height = rankingHeight;
    const maxValue = Math.max(...valores, 0);

    veChartDeposit = new Chart(ctxDep, {
        type: 'bar',
        data: {
            labels: labels,
            datasets: [{
                label: 'Soles',
                data: valores,
                backgroundColor: paleta.slice(0, labels.length),
                borderRadius: 6,
                maxBarThickness: 34,
                barPercentage: 0.76,
                categoryPercentage: 0.9
            }]
        },
        options: {
            indexAxis: 'y',
            responsive: true,
            maintainAspectRatio: false,
            layout: { padding: { top: 6, right: 76, bottom: 4, left: 4 } },
            plugins: {
                legend: { display: false },
                tooltip: { callbacks: { label: ctx => ` ${fmtMoneda(ctx.parsed.x)}` } },
                datalabels: {
                    display: true,
                    anchor: 'end',
                    align: 'end',
                    offset: 6,
                    clamp: true,
                    color: textColor,
                    font: { weight: 'bold', size: 11 },
                    formatter: v => fmtMoneda(v)
                }
            },
            scales: {
                x: {
                    type: 'linear',
                    beginAtZero: true,
                    suggestedMax: Math.max(maxValue * 1.28, 100),
                    ticks: { callback: v => 'S/ ' + v.toLocaleString(), font: { size: 11 } },
                    grid: { color: 'rgba(0,0,0,0.06)' }
                },
                y: {
                    ticks: {
                        font: { size: 11 },
                        autoSkip: false,
                        align: 'end',
                        textAlign: 'right',
                        padding: 8,
                        crossAlign: 'far',
                        callback: function(value) {
                            const label = this.getLabelForValue(value);
                            return label && label.length > 22 ? label.substring(0, 19) + '…' : label;
                        }
                    },
                    grid: { display: false }
                }
            }
        }
    });

    const total = valores.reduce((a, b) => a + b, 0);
    const efectivoVal = data.filter(veEsEfectivo).reduce((s, r) => s + (parseFloat(r.Soles) || 0), 0);
    const depositoVal = total - efectivoVal;
    const efectivoPct = total > 0 ? (efectivoVal / total) * 100 : 0;
    const depositoPct = total > 0 ? (depositoVal / total) * 100 : 0;
    const donutPct = document.getElementById('ve-donut-pct');
    const donutLegend = document.getElementById('ve-donut-legend');
    if (donutPct) donutPct.textContent = efectivoPct.toFixed(1) + '%';
    if (donutLegend) {
        donutLegend.innerHTML = [
            { label: 'Efectivo', value: efectivoVal, pct: efectivoPct, color: '#10b981' },
            { label: 'Depósitos', value: depositoVal, pct: depositoPct, color: '#f59e0b' }
        ].map(item => `
            <div class="ve-donut-legend-item">
                <span class="ve-donut-legend-swatch" style="background:${item.color}"></span>
                <span class="ve-donut-legend-label">${item.label}</span>
                <span class="ve-donut-legend-value">${fmtMoneda(item.value)}<span>${item.pct.toFixed(1)}%</span></span>
            </div>`).join('');
    }

    veChartDona = new Chart(ctxDon, {
        type: 'doughnut',
        data: {
            labels: ['Efectivo', 'Depósitos'],
            datasets: [{
                data: [efectivoVal, depositoVal],
                backgroundColor: ['#10b981', '#f59e0b'],
                borderWidth: 2,
                borderColor: getComputedStyle(document.documentElement).getPropertyValue('--card-bg').trim() || '#fff'
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            cutout: '70%',
            rotation: -90,
            plugins: {
                legend: { display: false },
                tooltip: { callbacks: { label: ctx => ` ${ctx.label}: ${fmtMoneda(ctx.parsed)}` } },
                datalabels: { display: false }
            }
        }
    });

    if (diario && diario.length > 1) {
        const evoLabels = diario.map(d => d.fecha);
        const evoData = diario.map(d => d.total);
        veChartEvolucion = new Chart(ctxEvo, {
            type: 'line',
            data: {
                labels: evoLabels,
                datasets: [{
                    label: 'Total diario',
                    data: evoData,
                    borderColor: '#2F5FC4',
                    backgroundColor: 'rgba(47,95,196,0.1)',
                    fill: true,
                    tension: 0.3,
                    pointRadius: 4,
                    pointBackgroundColor: '#2F5FC4'
                }]
            },
        options: {
            responsive: true,
            plugins: {
                    legend: { display: false },
                    tooltip: { callbacks: { label: ctx => ` ${fmtMoneda(ctx.parsed.y)}` } },
                    datalabels: { display: false }
                },
                scales: {
                    y: { beginAtZero: true, ticks: { callback: v => 'S/ ' + v.toLocaleString() } },
                    x: { ticks: { maxRotation: 45, font: { size: 10 } } }
                }
            }
        });
        document.getElementById('ve-chart-evolucion').parentElement.style.display = 'block';
    } else {
        document.getElementById('ve-chart-evolucion').parentElement.style.display = 'none';
    }
}

function renderTablaVentas(data, totalGeneral) {
    const tbody = document.getElementById('ve-tabla-body');
    const tfoot = document.getElementById('ve-tabla-footer');
    if (!tbody) return;

    tbody.innerHTML = '';
    const total = totalGeneral || data.reduce((s, r) => s + (parseFloat(r.Soles) || 0), 0);

    data.forEach(r => {
        const soles = parseFloat(r.Soles) || 0;
        const pct = total > 0 ? ((soles / total) * 100).toFixed(1) : '0.0';
        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td style="padding:10px; border:1px solid var(--border-color); font-weight:600;">${r.tDeposito}</td>
            <td style="padding:10px; border:1px solid var(--border-color); text-align:right; font-family:Consolas,monospace; font-weight:bold; color:var(--accent);">${fmtMoneda(soles)}</td>
            <td style="padding:10px; border:1px solid var(--border-color); text-align:center;">
                <div style="display:flex; align-items:center; gap:8px;">
                    <div style="flex:1; height:8px; background:var(--border-color); border-radius:4px; overflow:hidden;">
                        <div style="width:${pct}%; height:100%; background:var(--accent); border-radius:4px;"></div>
                    </div>
                    <span style="font-size:0.85rem; min-width:45px; text-align:right;">${pct}%</span>
                </div>
            </td>`;
        tbody.appendChild(tr);
    });

    if (tfoot) {
        tfoot.innerHTML = `<tr style="font-weight:bold; background:var(--table-header-bg);">
            <td style="padding:10px; border:1px solid var(--border-color);">TOTAL GENERAL</td>
            <td style="padding:10px; border:1px solid var(--border-color); text-align:right; font-family:Consolas,monospace; color:var(--accent); font-size:1.05rem;">${fmtMoneda(total)}</td>
            <td style="padding:10px; border:1px solid var(--border-color); text-align:center;">100%</td>
        </tr>`;
    }

    if (data.length === 0) {
        tbody.innerHTML = '<tr><td colspan="3" class="empty-state-message"><i class="fas fa-inbox"></i> No hay datos para los filtros seleccionados</td></tr>';
    }
}

async function exportarEstadisticaVentas(formato, btn) {
    const f = getVentasFiltros();
    if (!f.fInicio || !f.fFin) { alert('Seleccione rango de fechas'); return; }

    const inicio = new Date(f.fInicio + 'T00:00:00');
    const fin = new Date(f.fFin + 'T00:00:00');
    if (fin < inicio) { alert('La fecha fin no puede ser menor que la fecha inicio'); return; }

    const formatoValido = formato === 'pdf' ? 'pdf' : 'excel';
    const original = btn?.innerHTML;
    if (btn) {
        btn.disabled = true;
        btn.innerHTML = `<i class="fas fa-spinner fa-spin"></i> Generando ${formatoValido === 'pdf' ? 'PDF' : 'Excel'}...`;
    }

    try {
        const res = await fetch(`/api/reports/ventas-estadistica/export/${formatoValido}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ empresa: f.empresa, turno: f.turno, fInicio: f.fInicio, fFin: f.fFin })
        });
        if (!res.ok) {
            const error = await res.json().catch(() => ({ message: 'No se pudo generar el archivo' }));
            throw new Error(error.message || 'No se pudo generar el archivo');
        }
        const blob = await res.blob();
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        const disposition = res.headers.get('Content-Disposition') || '';
        const match = disposition.match(/filename="?([^";]+)"?/i);
        link.download = match?.[1] || `EstadisticaVenta_${f.empresa}_${f.fInicio}_${f.fFin}.${formatoValido === 'excel' ? 'xlsx' : 'pdf'}`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(link.href);
    } catch (e) {
        console.error('Error exportando:', e);
        alert(e.message || 'Error al exportar');
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = original;
        }
    }
}

// ==========================================
//  REPORTE: COMPARATIVO BANCO VS EFECTIVO
// ==========================================
let cbInitialized = false;
let cbChartComparison = null;
let cbChartStatus = null;
let cbChartEvolution = null;
let cbChartTypes = null;
let cbLastReport = null;

function cbDateValue(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

async function inicializarComparativoBanco() {
    if (cbInitialized) return;
    cbInitialized = true;
    const today = new Date();
    document.getElementById('cb-fecha-inicio').value = cbDateValue(new Date(today.getFullYear(), today.getMonth(), 1));
    document.getElementById('cb-fecha-fin').value = cbDateValue(today);
    setupComparativoDetail();
    await cargarEmpresasComparativoBanco();
    await cargarComparativoBanco();
}

async function cargarEmpresasComparativoBanco() {
    const select = document.getElementById('cb-empresa');
    try {
        const response = await fetch('/api/empresas-permitidas');
        if (!response.ok) return;
        const empresas = await response.json();
        const options = (empresas || []).filter(item => item.nombre_ventas)
            .map(item => ({ value: item.nombre_ventas, label: item.nombre_visible || item.nombre_ventas }))
            .sort((a, b) => a.label.localeCompare(b.label, 'es'));
        options.forEach(({ value, label }) => {
            const option = document.createElement('option');
            option.value = value;
            option.textContent = label;
            select.appendChild(option);
        });
    } catch (error) {
        console.error('No se pudieron cargar las empresas del comparativo:', error);
    }
}

function getComparativoBancoFilters() {
    return {
        empresa: document.getElementById('cb-empresa').value,
        fInicio: document.getElementById('cb-fecha-inicio').value,
        fFin: document.getElementById('cb-fecha-fin').value,
        tipoDoc: document.getElementById('cb-tipo-doc').value,
        tipoCargo: document.getElementById('cb-tipo-cargo').value,
        estado: document.getElementById('cb-estado').value,
        razon: document.getElementById('cb-razon').value.trim()
    };
}

function validarComparativoBanco(filters) {
    if (!filters.fInicio || !filters.fFin) throw new Error('Seleccione el rango de fechas.');
    const start = new Date(`${filters.fInicio}T00:00:00`);
    const end = new Date(`${filters.fFin}T00:00:00`);
    if (end < start) throw new Error('La fecha hasta no puede ser menor que la fecha desde.');
    if ((end - start) / 86400000 > 365) throw new Error('El periodo máximo permitido es de 366 días.');
}

function cbPercent(value) {
    return value == null ? 'N/D' : `${(Number(value) * 100).toFixed(1)}%`;
}

function cbDestroyCharts() {
    [cbChartComparison, cbChartStatus, cbChartEvolution, cbChartTypes].forEach(chart => chart?.destroy());
    cbChartComparison = cbChartStatus = cbChartEvolution = cbChartTypes = null;
}

const cbLocalCharts = { reasonPage: 0, typesPage: 0 };
const cbPalette = ['#2F5FC4', '#10b981'];
new MutationObserver(() => {
    const colors = cbChartColors();
    [cbChartComparison, cbChartEvolution, cbChartStatus, cbChartTypes].forEach(chart => {
        if (!chart) return;
        if (chart.options.plugins.legend?.labels) chart.options.plugins.legend.labels.color = colors.text;
        Object.values(chart.options.scales || {}).forEach(scale => {
            if (scale.ticks) scale.ticks.color = colors.text;
            if (scale.grid) scale.grid.color = colors.grid;
        });
        chart.update('none');
    });
}).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
function cbChartColors() {
    const css = getComputedStyle(document.documentElement);
    return { text: css.getPropertyValue('--text-color').trim(), grid: css.getPropertyValue('--border-color').trim() };
}
function cbChartMessage(name, text = '') {
    const message = document.getElementById('cb-message-' + name);
    message.textContent = text;
    message.hidden = !text;
    document.getElementById('cb-chart-' + name).style.visibility = text ? 'hidden' : 'visible';
}
function cbAllChartMessages(text) {
    ['comparison', 'evolution', 'status', 'types'].forEach(name => cbChartMessage(name, text));
    document.getElementById('cb-status-legend').hidden = Boolean(text);
}
function cbShortLabel(value, length = 22) {
    const text = String(value || '');
    return text.length > length ? text.slice(0, length - 1) + '…' : text;
}
function cbSearchKey(value) {
    return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}
function cbMoneyBounds(rows) {
    const values = rows.flatMap(row => [Number(row.montoEfectivo || 0), Number(row.montoBanco || 0)]);
    const low = Math.min(0, ...values), high = Math.max(0, ...values);
    const step = Math.pow(10, Math.floor(Math.log10(Math.max(high - low, 1)))) / 2;
    return { min: low < 0 ? Math.floor(low / step) * step : 0, max: high > 0 ? Math.ceil(high / step) * step : low < 0 ? 0 : 1 };
}
function cbPairTooltip(rows, title) {
    return {
        title: items => {
            const lines = title(rows[items[0]?.dataIndex]);
            return (Array.isArray(lines) ? lines : [lines]).flatMap(line => {
                const wrapped = [''];
                String(line).split(/\s+/).forEach(word => {
                    const last = wrapped.length - 1;
                    if (wrapped[last] && wrapped[last].length + word.length + 1 > 32) wrapped.push(word);
                    else wrapped[last] += (wrapped[last] ? ' ' : '') + word;
                });
                return wrapped;
            });
        },
        label: context => context.dataset.label + ': ' + fmtMoneda(context.raw),
        afterBody: items => {
            const row = rows[items[0]?.dataIndex];
            if (!row) return [];
            const difference = row.montoBanco - row.montoEfectivo;
            return ['Diferencia: ' + fmtMoneda(difference), 'Variación: ' + cbPercent(row.montoEfectivo ? difference / row.montoEfectivo : null)];
        }
    };
}
function cbCommonOptions(horizontal = false) {
    const colors = cbChartColors();
    return {
        responsive: true, maintainAspectRatio: false, animation: false,
        indexAxis: horizontal ? 'y' : 'x',
        interaction: { mode: 'index', intersect: false },
        plugins: {
            datalabels: { display: false },
            legend: { position: 'bottom', labels: { color: colors.text, usePointStyle: true, boxWidth: 10, padding: 16 } },
            tooltip: { callbacks: { label: context => context.dataset.label + ': ' + fmtMoneda(context.raw) } }
        },
        scales: {
            x: { grid: { color: colors.grid }, ticks: { color: colors.text, maxTicksLimit: 4, callback: value => fmtMoneda(value) } },
            y: { grid: { display: false }, ticks: { color: colors.text, autoSkip: false, font: { size: 11 } } }
        }
    };
}
function cbPairData(rows) {
    return ['Efectivo', 'Banco'].map((label, index) => ({
        label, data: rows.map(row => row[index ? 'montoBanco' : 'montoEfectivo']),
        backgroundColor: cbPalette[index], borderColor: cbPalette[index],
        borderRadius: 3, maxBarThickness: 13
    }));
}
function cbPager(prefix, page, size, total) {
    document.getElementById(prefix === 'reason' ? 'cb-chart-reason-count' : 'cb-types-count').textContent =
        total ? (page * size + 1) + '–' + Math.min((page + 1) * size, total) + ' de ' + total : '0 de 0';
    document.getElementById('cb-' + prefix + '-prev').disabled = page === 0 || !total;
    document.getElementById('cb-' + prefix + '-next').disabled = (page + 1) * size >= total;
}
function cbRenderReasons() {
    if (!cbLastReport) return;
    const ranking = document.getElementById('cb-chart-ranking').value;
    const search = cbSearchKey(document.getElementById('cb-chart-search').value);
    const key = ranking === 'efectivo' ? 'montoEfectivo' : ranking === 'banco' ? 'montoBanco' : 'diferenciaAbsoluta';
    const all = cbLastReport.comparison.filter(row => cbSearchKey(row.razonBase + ' ' + row.empresa).includes(search))
        .slice().sort((a, b) => b[key] - a[key] || (a.empresa + a.razonBase).localeCompare(b.empresa + b.razonBase, 'es'));
    cbLocalCharts.reasonPage = Math.min(cbLocalCharts.reasonPage, Math.max(0, Math.ceil(all.length / 10) - 1));
    const rows = all.slice(cbLocalCharts.reasonPage * 10, (cbLocalCharts.reasonPage + 1) * 10);
    cbPager('reason', cbLocalCharts.reasonPage, 10, all.length);
    cbChartMessage('comparison', rows.length ? '' : 'Sin razones para esta selección');
    const options = cbCommonOptions(true);
    Object.assign(options.scales.x, cbMoneyBounds(all));
    options.scales.y.min = 0; options.scales.y.max = 9;
    options.plugins.tooltip.callbacks = cbPairTooltip(rows, row => row ? [row.razonBase, row.empresa] : '');
    const mobile = window.innerWidth < 600;
    const data = { labels: rows.map(row => [cbShortLabel(row.razonBase, mobile ? 15 : 24), cbShortLabel(row.empresa, mobile ? 15 : 24)]), datasets: cbPairData(rows) };
    if (cbChartComparison) { cbChartComparison.data = data; cbChartComparison.options = options; cbChartComparison.update('none'); }
    else cbChartComparison = new Chart(document.getElementById('cb-chart-comparison'), { type: 'bar', data, options });
}
function cbRenderTypes() {
    if (!cbLastReport) return;
    const all = cbLastReport.byType.slice().sort((a, b) => (b.montoBanco + b.montoEfectivo) - (a.montoBanco + a.montoEfectivo));
    cbLocalCharts.typesPage = Math.min(cbLocalCharts.typesPage, Math.max(0, Math.ceil(all.length / 8) - 1));
    const rows = all.slice(cbLocalCharts.typesPage * 8, (cbLocalCharts.typesPage + 1) * 8);
    cbPager('types', cbLocalCharts.typesPage, 8, all.length);
    cbChartMessage('types', rows.length ? '' : 'Sin tipos de cargo para este periodo');
    const options = cbCommonOptions(true);
    Object.assign(options.scales.x, cbMoneyBounds(all));
    options.scales.y.min = 0; options.scales.y.max = 7;
    options.plugins.tooltip.callbacks = cbPairTooltip(rows, row => row?.tipoCargo || '');
    const data = { labels: rows.map(row => cbShortLabel(row.tipoCargo, 18)), datasets: cbPairData(rows) };
    if (cbChartTypes) { cbChartTypes.data = data; cbChartTypes.options = options; cbChartTypes.update('none'); }
    else cbChartTypes = new Chart(document.getElementById('cb-chart-types'), { type: 'bar', data, options });
}
function cbRenderEvolution() {
    const grouped = new Map();
    cbLastReport.evolution.forEach(row => {
        const point = grouped.get(row.fecha) || { fecha: row.fecha, montoEfectivo: 0, montoBanco: 0 };
        point.montoEfectivo += Number(row.montoEfectivo); point.montoBanco += Number(row.montoBanco);
        grouped.set(row.fecha, point);
    });
    const rows = [...grouped.values()].sort((a, b) => a.fecha.localeCompare(b.fecha));
    cbChartMessage('evolution', rows.length ? '' : 'Sin movimientos en este periodo');
    const options = cbCommonOptions();
    const colors = cbChartColors();
    options.scales = {
        x: { ticks: { color: colors.text, maxTicksLimit: window.innerWidth < 600 ? 4 : 8, maxRotation: 0 }, grid: { display: false } },
        y: { beginAtZero: true, ticks: { color: colors.text, maxTicksLimit: 5, callback: value => fmtMoneda(value) }, grid: { color: colors.grid } }
    };
    options.onResize = chart => { chart.options.scales.x.ticks.maxTicksLimit = chart.width < 500 ? 4 : 8; };
    options.plugins.tooltip.callbacks = cbPairTooltip(rows, row => row?.fecha || '');
    const data = { labels: rows.map(row => row.fecha), datasets: cbPairData(rows).map(dataset => ({ ...dataset, tension: 0, fill: false, borderWidth: 2, pointRadius: rows.length > 30 ? 0 : 3, pointHoverRadius: 6 })) };
    cbChartEvolution?.destroy();
    cbChartEvolution = new Chart(document.getElementById('cb-chart-evolution'), { type: 'line', data, options });
}
function cbRenderStatus() {
    const states = cbLastReport.kpis.estados;
    const items = [['Ambos lados', states.AMBOS, '#10b981'], ['Solo banco', states.SOLO_BANCO, '#f59e0b'], ['Solo efectivo', states.SOLO_EFECTIVO, '#2F5FC4']].filter(item => item[1] > 0);
    const total = items.reduce((sum, item) => sum + item[1], 0);
    cbChartMessage('status', total ? '' : 'Sin datos');
    const legend = document.getElementById('cb-status-legend');
    legend.replaceChildren();
    items.forEach(([name, count, color]) => {
        const line = document.createElement('div'), marker = document.createElement('i'), label = document.createElement('span'), amount = document.createElement('strong');
        marker.style.backgroundColor = color; label.textContent = name; amount.textContent = count + ' · ' + (count / total * 100).toFixed(1) + '%';
        line.append(marker, label, amount); legend.append(line);
    });
    const centerText = { id: 'cbCenterText', afterDraw(chart) {
        if (!total || !chart.chartArea) return;
        const { ctx, chartArea: a } = chart, x = (a.left + a.right) / 2, y = (a.top + a.bottom) / 2;
        ctx.save(); ctx.textAlign = 'center'; ctx.fillStyle = cbChartColors().text;
        ctx.font = '700 26px sans-serif'; ctx.fillText(total, x, y);
        ctx.font = '11px sans-serif'; ctx.fillText('pares empresa–razón', x, y + 21); ctx.restore();
    } };
    cbChartStatus?.destroy();
    cbChartStatus = new Chart(document.getElementById('cb-chart-status'), {
        type: 'doughnut',
        data: { labels: items.map(item => item[0]), datasets: [{ data: items.map(item => item[1]), backgroundColor: items.map(item => item[2]), borderWidth: 0 }] },
        options: { responsive: true, maintainAspectRatio: false, animation: false, cutout: '72%', plugins: { datalabels: { display: false }, legend: { display: false }, tooltip: { callbacks: { label: context => context.label + ': ' + context.raw + ' (' + (context.raw / total * 100).toFixed(1) + '%)' } } } },
        plugins: [centerText]
    });
}
function renderComparativoBancoCharts(data) {
    cbLastReport = data;
    document.getElementById('cb-status-legend').hidden = false;
    cbLocalCharts.reasonPage = cbLocalCharts.typesPage = 0;
    cbRenderReasons(); cbRenderEvolution(); cbRenderStatus(); cbRenderTypes();
}
function cbChangeReasonControls() {
    cbLocalCharts.reasonPage = 0;
    cbRenderReasons();
}
function cbChangePage(kind, delta) {
    const key = kind === 'reason' ? 'reasonPage' : 'typesPage';
    cbLocalCharts[key] = Math.max(0, cbLocalCharts[key] + delta);
    if (kind === 'reason') cbRenderReasons(); else cbRenderTypes();
}

function cbTextCell(text, className = '') {
    const td = document.createElement('td');
    td.textContent = text;
    if (className) td.className = className;
    return td;
}

function renderComparativoBancoTable(rows) {
    const table = document.getElementById('cb-table');
    const tbody = table.querySelector('tbody');
    const tfoot = table.querySelector('tfoot');
    tbody.innerHTML = '';
    tfoot.innerHTML = '';
    if (!rows.length) {
        const tr = document.createElement('tr');
        const td = cbTextCell('La consulta se completó correctamente, pero no hay movimientos en el periodo y filtros seleccionados.', 'empty-state-message');
        td.colSpan = 9; tr.appendChild(td); tbody.appendChild(tr); return;
    }
    const grouped = new Map();
    rows.forEach(row => { const items = grouped.get(row.tipoCargo) || []; items.push(row); grouped.set(row.tipoCargo, items); });
    grouped.forEach((items, type) => {
        const subtotalEfectivo = items.reduce((sum, row) => sum + Number(row.montoEfectivo || 0), 0);
        const subtotalBank = items.reduce((sum, row) => sum + Number(row.montoBanco || 0), 0);
        const groupRow = document.createElement('tr'); groupRow.className = 'cb-group-row';
        const title = cbTextCell(type); title.colSpan = 2; groupRow.appendChild(title);
        groupRow.appendChild(cbTextCell(fmtMoneda(subtotalEfectivo), 'cb-money'));
        groupRow.appendChild(cbTextCell(fmtMoneda(subtotalBank), 'cb-money'));
        groupRow.appendChild(cbTextCell(fmtMoneda(subtotalBank - subtotalEfectivo), 'cb-money'));
        const filler = cbTextCell(`${items.length} razones`); filler.colSpan = 4; groupRow.appendChild(filler); tbody.appendChild(groupRow);
        items.forEach(row => {
            const tr = document.createElement('tr'); tr.className = 'cb-reason-row'; tr.tabIndex = 0;
            const open = () => { tr.focus(); abrirDetalleComparativoBanco(row.empresa, row.razonBase); };
            tr.addEventListener('click', open); tr.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); open(); } });
            tr.appendChild(cbTextCell(row.empresa));
            const reason = cbTextCell(row.razonBase); if (row.categoriaDiferente) { reason.title = `Tipos distintos: efectivo (${row.tiposCargoEfectivo.join(', ')}) / banco (${row.tiposCargoBanco.join(', ')})`; reason.innerHTML += ' <i class="fas fa-triangle-exclamation cb-category-warning" aria-label="Tipos de cargo diferentes"></i>'; } tr.appendChild(reason);
            tr.appendChild(cbTextCell(fmtMoneda(row.montoEfectivo), 'cb-money'));
            tr.appendChild(cbTextCell(fmtMoneda(row.montoBanco), 'cb-money'));
            tr.appendChild(cbTextCell(fmtMoneda(row.diferencia), `cb-money ${row.diferencia < 0 ? 'cb-negative' : ''}`));
            tr.appendChild(cbTextCell(cbPercent(row.variacionPct), 'cb-money'));
            tr.appendChild(cbTextCell(String(row.registrosEfectivo), 'cb-number'));
            tr.appendChild(cbTextCell(String(row.registrosBanco), 'cb-number'));
            const status = cbTextCell(row.estado.replaceAll('_', ' ')); status.innerHTML = `<span class="cb-badge cb-badge-${row.estado.toLowerCase().replaceAll('_', '-')}">${status.textContent}</span>`; tr.appendChild(status);
            tbody.appendChild(tr);
        });
    });
    const totalEfectivo = rows.reduce((sum, row) => sum + Number(row.montoEfectivo || 0), 0);
    const totalBank = rows.reduce((sum, row) => sum + Number(row.montoBanco || 0), 0);
    const totalRegsEfectivo = rows.reduce((sum, row) => sum + Number(row.registrosEfectivo || 0), 0);
    const totalRegsBank = rows.reduce((sum, row) => sum + Number(row.registrosBanco || 0), 0);
    const tr = document.createElement('tr'); tr.innerHTML = `<th colspan="2">TOTAL GENERAL</th><th>${fmtMoneda(totalEfectivo)}</th><th>${fmtMoneda(totalBank)}</th><th>${fmtMoneda(totalBank - totalEfectivo)}</th><th>${cbPercent(totalEfectivo ? (totalBank - totalEfectivo) / totalEfectivo : null)}</th><th>${totalRegsEfectivo}</th><th>${totalRegsBank}</th><th></th>`; tfoot.appendChild(tr);
}

function updateComparativoBanco(data) {
    cbLastReport = data;
    cbAppliedFilters = { ...(data.filters || getComparativoBancoFilters()) };
    const kpis = data.kpis;
    document.getElementById('cb-total-efectivo').textContent = fmtMoneda(kpis.montoEfectivo);
    document.getElementById('cb-total-banco').textContent = fmtMoneda(kpis.montoBanco);
    document.getElementById('cb-diferencia').textContent = fmtMoneda(kpis.diferencia);
    document.getElementById('cb-cobertura').textContent = cbPercent(kpis.cobertura);
    document.getElementById('cb-reg-efectivo').textContent = `${kpis.registrosEfectivo} movimientos`;
    document.getElementById('cb-reg-banco').textContent = `${kpis.registrosBanco} movimientos`;
    const montoTotal = kpis.montoTotal ?? (Number(kpis.montoEfectivo || 0) + Number(kpis.montoBanco || 0));
    const registrosTotal = kpis.registrosTotal ?? (Number(kpis.registrosEfectivo || 0) + Number(kpis.registrosBanco || 0));
    document.getElementById('cb-total-general').textContent = fmtMoneda(montoTotal);
    document.getElementById('cb-reg-total').textContent = `Efectivo + banco · ${registrosTotal} mov.`;
    document.getElementById('cb-count-ambos').textContent = kpis.estados.AMBOS;
    document.getElementById('cb-count-solo-banco').textContent = kpis.estados.SOLO_BANCO;
    document.getElementById('cb-count-solo-efectivo').textContent = kpis.estados.SOLO_EFECTIVO;
    const granularityNames = { diaria: 'Vista diaria automática', semanal: 'Vista semanal automática', mensual: 'Vista mensual automática' };
    document.getElementById('cb-evolution-granularity').textContent = granularityNames[data.metadata?.granularidadAplicada] || '';
    const typeSelect = document.getElementById('cb-tipo-cargo');
    const selected = typeSelect.value;
    const known = new Set([...typeSelect.options].map(option => option.value));
    (data.byType || []).forEach(row => { if (!known.has(row.tipoCargo)) { const option = document.createElement('option'); option.value = row.tipoCargo; option.textContent = row.tipoCargo; typeSelect.appendChild(option); } });
    if ([...typeSelect.options].some(option => option.value === selected)) typeSelect.value = selected;
    renderComparativoBancoCharts(data);
    renderComparativoBancoTable(data.comparison || []);
}

async function cargarComparativoBanco() {
    const filters = getComparativoBancoFilters();
    try { validarComparativoBanco(filters); } catch (error) { alert(error.message); return; }
    const button = document.getElementById('cb-btn-consultar');
    let chartLoadSucceeded = false;
    const original = button.innerHTML; button.disabled = true; button.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Consultando…';
    cbAllChartMessages('Consultando el periodo…');
    document.querySelectorAll('.cb-chart-controls input, .cb-chart-controls select, .cb-chart-pager button').forEach(control => { control.disabled = true; });
    try {
        const response = await fetch('/api/reports/cargos-banco-comparativo', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ filters }) });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.message || 'No se pudo consultar el reporte.');
        updateComparativoBanco(data);
        chartLoadSucceeded = true;
    } catch (error) {
        cbAllChartMessages('No se pudieron actualizar los datos. Vuelva a consultar.');
        console.error('Error en comparativo banco:', error); alert(error.message || 'No se pudo consultar el reporte.');
    } finally {
        button.disabled = false; button.innerHTML = original;
        document.querySelectorAll('.cb-chart-controls input, .cb-chart-controls select').forEach(control => { control.disabled = !chartLoadSucceeded; });
    }
}

function renderComparativoDetailTable(tableId, rows) {
    const tbody = document.querySelector(`#${tableId} tbody`); tbody.innerHTML = '';
    if (!rows.length) { const tr = document.createElement('tr'); const td = cbTextCell('Sin movimientos en este lado.', 'empty-state-message'); td.colSpan = 6; tr.appendChild(td); tbody.appendChild(tr); return; }
    rows.forEach(row => {
        const tr = document.createElement('tr');
        const values = [row.Documento, row.TipoDoc, String(row.Fecha || '').slice(0, 10), row.TipoCargo, row.Empresa || row.Emp, fmtMoneda(row.Monto)];
        const labels = ['Documento', 'TipoDoc', 'Fecha', 'TipoCargo', 'Empresa', 'Monto'];
        values.forEach((value, index) => { const cell = cbTextCell(value || '—', index === 5 ? 'cb-money' : ''); cell.dataset.label = labels[index]; tr.appendChild(cell); });
        tbody.appendChild(tr);
    });
}

let cbDetailController = null;
let cbDetailSequence = 0;
let cbDetailSelection = null;
let cbDetailReturnFocus = null;
let cbDetailReady = false;
let cbAppliedFilters = null;

function selectComparativoDetailTab(side, moveFocus = false) {
    const modal = document.getElementById('modal-comparativo-banco');
    modal.querySelectorAll('.cb-detail-tabs button').forEach(button => {
        const active = button.dataset.cbSide === side;
        button.classList.toggle('active', active);
        button.setAttribute('aria-selected', String(active));
        button.tabIndex = active ? 0 : -1;
        if (active && moveFocus) button.focus();
    });
    modal.querySelectorAll('[data-cb-panel]').forEach(panel => panel.classList.toggle('active', panel.dataset.cbPanel === side));
}
function setupComparativoDetail() {
    if (cbDetailReady) return;
    cbDetailReady = true;
    const modal = document.getElementById('modal-comparativo-banco');
    const dialog = modal.querySelector('[role="dialog"]');
    const resize = () => {
        if (modal.style.display === 'none' || !modal.clientWidth) return;
        const mobile = Math.min(1440, modal.clientWidth - 48) < 600;
        dialog.classList.toggle('cb-detail-mobile', mobile);
        dialog.classList.toggle('cb-detail-wide', !mobile && dialog.clientWidth >= 1280);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(modal); observer.observe(dialog);
    modal.addEventListener('click', event => { if (event.target === modal) closeComparativoBancoModal(); });
    modal.addEventListener('keydown', event => {
        if (event.key === 'Escape') { event.preventDefault(); closeComparativoBancoModal(); return; }
        if (event.target.matches('[role="tab"]') && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
            event.preventDefault();
            const side = event.key === 'Home' ? 'efectivo' : event.key === 'End' ? 'bank' : event.target.dataset.cbSide === 'efectivo' ? 'bank' : 'efectivo';
            selectComparativoDetailTab(side, true);
        }
        if (event.key === 'Tab') {
            const elements = [...dialog.querySelectorAll('button:not(:disabled), [tabindex="0"]')].filter(el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden');
            const first = elements[0], last = elements[elements.length - 1];
            if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog)) { event.preventDefault(); last?.focus(); }
            else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
        }
    });
    document.addEventListener('focusin', event => {
        if (modal.style.display === 'flex' && !dialog.contains(event.target)) dialog.querySelector('.cb-detail-close').focus();
    });
}
function closeComparativoBancoModal() {
    cbDetailSequence++;
    cbDetailController?.abort();
    closeModal('modal-comparativo-banco');
    document.body.classList.remove('cb-modal-open');
    if (cbDetailReturnFocus?.isConnected) cbDetailReturnFocus.focus();
}
function cbDetailState(state, message = '') {
    const modal = document.getElementById('modal-comparativo-banco');
    modal.querySelector('[role="dialog"]').setAttribute('aria-busy', String(state === 'loading'));
    document.getElementById('cb-detail-status').hidden = state === 'ready';
    document.getElementById('cb-detail-status-text').textContent = message;
    document.getElementById('cb-detail-retry').hidden = state !== 'error';
    modal.querySelector('.cb-detail-grid').hidden = state !== 'ready';
    modal.querySelector('.cb-detail-tabs').hidden = state !== 'ready';
}
async function loadComparativoDetail() {
    cbDetailController?.abort();
    cbDetailController = new AbortController();
    const sequence = ++cbDetailSequence;
    const selection = cbDetailSelection;
    cbDetailState('loading', 'Cargando movimientos…');
    ['efectivo', 'bank'].forEach(side => {
        document.getElementById('cb-detail-' + side + '-total').textContent = '—';
        document.getElementById('cb-detail-' + side + '-count').textContent = 'Cargando…';
        document.querySelector('#cb-detail-' + side + ' tbody').replaceChildren();
    });
    try {
        const response = await fetch('/api/reports/cargos-banco-comparativo/detalle', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ filters: selection.filters, razonBase: selection.razonBase }),
            signal: cbDetailController.signal
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.message || 'No se pudo cargar el detalle.');
        if (sequence !== cbDetailSequence) return;
        const cash = data.efectivo || [], bank = data.banco || [];
        renderComparativoDetailTable('cb-detail-efectivo', cash);
        renderComparativoDetailTable('cb-detail-bank', bank);
        [['efectivo', cash, data.totals?.montoEfectivo], ['bank', bank, data.totals?.montoBanco]].forEach(([side, rows, total]) => {
            document.getElementById('cb-detail-' + side + '-total').textContent = fmtMoneda(total);
            document.getElementById('cb-detail-' + side + '-count').textContent = rows.length + (rows.length === 1 ? ' movimiento' : ' movimientos');
        });
        cbDetailState('ready');
    } catch (error) {
        if (sequence !== cbDetailSequence || error.name === 'AbortError') return;
        ['efectivo', 'bank'].forEach(side => { document.getElementById('cb-detail-' + side + '-count').textContent = 'Sin cargar'; });
        cbDetailState('error', error.message || 'No se pudo cargar el detalle.');
    }
}
function retryComparativoDetail() { return loadComparativoDetail(); }
async function abrirDetalleComparativoBanco(empresa, razonBase) {
    setupComparativoDetail();
    const modal = document.getElementById('modal-comparativo-banco');
    if (!modal.contains(document.activeElement)) cbDetailReturnFocus = document.activeElement;
    cbDetailSelection = { empresa, razonBase, filters: { ...(cbAppliedFilters || cbLastReport?.filters || {}), empresa } };
    const filters = cbDetailSelection.filters;
    document.getElementById('cb-detail-title').textContent = razonBase;
    document.getElementById('cb-detail-subtitle').textContent = empresa + ' · ' + filters.fInicio + ' al ' + filters.fFin;
    modal.style.display = 'flex';
    document.body.classList.add('cb-modal-open');
    selectComparativoDetailTab('efectivo');
    modal.querySelector('.cb-detail-close').focus();
    await loadComparativoDetail();
}

async function exportarComparativoBanco(format, button) {
    const filters = getComparativoBancoFilters();
    try { validarComparativoBanco(filters); } catch (error) { alert(error.message); return; }
    const extension = format === 'pdf' ? 'pdf' : 'xlsx'; const original = button.innerHTML;
    button.disabled = true; button.innerHTML = `<i class="fas fa-spinner fa-spin"></i> Generando ${format === 'pdf' ? 'PDF' : 'Excel'}…`;
    try {
        const response = await fetch(`/api/reports/cargos-banco-comparativo/export/${format === 'pdf' ? 'pdf' : 'excel'}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ filters }) });
        if (!response.ok) { const error = await response.json().catch(() => ({})); throw new Error(error.message || 'No se pudo generar el archivo.'); }
        const blob = await response.blob(); const link = document.createElement('a'); link.href = URL.createObjectURL(blob);
        const disposition = response.headers.get('Content-Disposition') || ''; const match = disposition.match(/filename="?([^";]+)"?/i);
        link.download = match?.[1] || `ComparativoBanco_${filters.fInicio}_${filters.fFin}.${extension}`;
        document.body.appendChild(link); link.click(); link.remove(); URL.revokeObjectURL(link.href);
    } catch (error) { console.error('Error exportando comparativo:', error); alert(error.message); }
    finally { button.disabled = false; button.innerHTML = original; }
}


// Seguimiento: resultados, selección por documento y búsquedas independientes.
const abonosState = { grupos: [], seleccion: new Map(), pagina: 1, abiertos: new Set(), exactos: {}, sugerencias: {}, inicializado: false, exportando: false };
const abonosEl = id => document.getElementById(`abonos-${id}`);
const abonosKey = g => g.documento ? `doc:${g.documento.trim().toLocaleLowerCase('es')}` : `vacio:${g.salidas[0].Numero}`;
const abonosMoneda = row => String(row?.MonedaNombre ?? row?.monedaNombre ?? '').trim() || `Moneda ${row?.Moneda ?? row?.moneda ?? 'desconocida'}`;
const abonosFecha = v => String(v || '').slice(0, 10);
const abonosMonto = v => Number(v || 0).toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
const abonosSede = e => e.Sede?.trim() || (e.Cajero == null ? 'Sin cajero' : `Cajero ${e.Cajero} (sin sede)`);
function abonosFiltros() { return { inicio: abonosEl('inicio').value, fin: abonosEl('fin').value, cuenta: abonosEl('cuenta').value, documento: abonosEl('documento').value, cuentaExacta: abonosState.exactos.cuenta || '', documentoExacto: abonosState.exactos.documento || '' }; }
function inicializarAbonos() {
    if (abonosState.inicializado) return;
    abonosState.inicializado = true;
    const now = new Date(), fecha = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
    abonosEl('inicio').value = fecha(new Date(now.getFullYear(), now.getMonth(), 1)); abonosEl('fin').value = fecha(now);
    abonosEl('form').addEventListener('submit', consultarAbonos);
    ['cuenta','documento'].forEach(abonosAutocomplete);
    ['inicio','fin'].forEach(id => abonosEl(id).addEventListener('change', () => abonosInvalidar('documento')));
    document.addEventListener('keydown', e => {
        if (!abonosEl('panel').classList.contains('is-open')) return;
        if (e.key === 'Escape') { e.preventDefault(); abonosPanel(false); }
        if (e.key === 'Tab') {
            const buttons = [...abonosEl('panel').querySelectorAll('button:not(:disabled)')].filter(b => b.getClientRects().length);
            const first = buttons[0], last = buttons.at(-1);
            if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
            else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
        }
    });
    window.matchMedia('(min-width:1100px)').addEventListener('change', e => { if (e.matches) abonosPanel(false); });
    abonosRender();
}
function abonosInvalidar(tipo) {
    delete abonosState.exactos[tipo];
    const state = abonosState.sugerencias[tipo]; if (!state) return;
    clearTimeout(state.timer); state.controller?.abort(); state.version++; state.opciones = []; state.active = -1; state.box.hidden = true; state.input.setAttribute('aria-expanded','false'); state.input.removeAttribute('aria-activedescendant');
}
function abonosAutocomplete(tipo) {
    const input = abonosEl(tipo), wrapper = input.parentElement;
    wrapper.classList.add('abonos-combo');
    const box = document.createElement('div'); box.id = `abonos-options-${tipo}`; box.className = 'abonos-options'; box.hidden = true; box.setAttribute('role','listbox');
    const clear = document.createElement('button'); clear.type = 'button'; clear.className = 'abonos-clear'; clear.textContent = '×'; clear.setAttribute('aria-label', `Limpiar ${tipo}`);
    const field = document.createElement('div'); field.className = 'abonos-input-wrap'; input.replaceWith(field); field.append(input, clear, box);
    const hint = document.createElement('small'); hint.id = `abonos-hint-${tipo}`; hint.className = 'abonos-hint'; hint.textContent = 'Desde 2 caracteres'; wrapper.append(hint); input.setAttribute('aria-describedby', hint.id); input.setAttribute('role','combobox'); input.setAttribute('autocomplete','off'); input.setAttribute('aria-autocomplete','list'); input.setAttribute('aria-controls',box.id); input.setAttribute('aria-expanded','false');
    const state = { input, box, version:0, opciones:[], active:-1 }; abonosState.sugerencias[tipo] = state;
    const close = () => { state.controller?.abort(); clearTimeout(state.timer); state.version++; box.hidden = true; input.setAttribute('aria-expanded','false'); input.removeAttribute('aria-activedescendant'); };
    const choose = index => { const option = state.opciones[index]; if (!option) return; input.value = option.valor; abonosState.exactos[tipo] = option.valor; if (tipo === 'cuenta') abonosInvalidar('documento'); close(); input.focus(); };
    const changed = () => {
        abonosInvalidar(tipo); if (tipo === 'cuenta') abonosInvalidar('documento');
        if (input.value.trim().length < 2) return;
        const version = state.version;
        state.timer = setTimeout(async () => {
            state.controller = new AbortController();
            try {
                const r = await fetch('/api/reports/seguimiento-abonos/sugerencias', { method:'POST', headers:{'Content-Type':'application/json'}, signal:state.controller.signal, body:JSON.stringify({tipo,texto:input.value,filtros:abonosFiltros()}) });
                const data = await r.json(); if (version !== state.version) return; if (!r.ok) throw new Error(data.message);
                state.opciones = data.opciones; state.active = -1;
                box.innerHTML = data.opciones.map((o,i) => `<div role="option" aria-selected="false" id="${box.id}-${i}" data-index="${i}">${o.banco ? `<strong>${escapeHtmlCfg(o.banco)}</strong><span>${escapeHtmlCfg(o.valor)}</span>` : escapeHtmlCfg(o.valor)}</div>`).join('') + `<small>${data.hayMas ? 'Más coincidencias: precise la búsqueda.' : data.opciones.length ? 'Seleccione una coincidencia o conserve el texto libre.' : 'Sin coincidencias.'}</small>`;
                box.hidden = false; input.setAttribute('aria-expanded','true');
            } catch (e) { if (e.name !== 'AbortError' && version === state.version) { box.textContent = e.message || 'Error cargando sugerencias'; box.hidden = false; input.setAttribute('aria-expanded','true'); } }
        },300);
    };
    input.addEventListener('input',changed); clear.addEventListener('click',()=>{ input.value=''; changed(); input.focus(); });
    box.addEventListener('mousedown',e=>e.preventDefault()); box.addEventListener('click',e=>{const option=e.target.closest('[data-index]');if(option)choose(Number(option.dataset.index));});
    input.addEventListener('blur',close);
    input.addEventListener('keydown',e=>{
        if(e.key==='Escape'){close();return;} if(box.hidden)return;
        if(['ArrowDown','ArrowUp'].includes(e.key) && state.opciones.length){e.preventDefault();state.active=(state.active+(e.key==='ArrowDown'?1:-1)+state.opciones.length)%state.opciones.length;box.querySelectorAll('[role=option]').forEach((o,i)=>o.setAttribute('aria-selected',String(i===state.active)));input.setAttribute('aria-activedescendant',`${box.id}-${state.active}`);box.children[state.active].scrollIntoView({block:'nearest'});}
        if(e.key==='Enter' && state.active>=0){e.preventDefault();choose(state.active);}
    });
}
async function consultarAbonos(event) {
    event.preventDefault(); const button = abonosEl('form').querySelector('[type=submit]'); button.disabled = true; abonosEl('status').textContent = 'Consultando…';
    try { const r = await fetch('/api/reports/seguimiento-abonos',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({filtros:abonosFiltros()})}); const data=await r.json(); if(!r.ok)throw new Error(data.message); abonosState.grupos=data.grupos;abonosState.pagina=1;abonosState.abiertos.clear();abonosRender();abonosEl('status').textContent=`${data.grupos.length} grupos encontrados.`; }
    catch(e){abonosState.grupos=[];abonosRender();abonosEl('status').textContent=e.message || 'No se pudo consultar.';} finally{button.disabled=false;}
}
function abonosTabla(rows, columns) {
    return `<div class="abonos-table-wrap"><table><thead><tr>${columns.map(([label])=>`<th>${label}</th>`).join('')}</tr></thead><tbody>${rows.map(r=>`<tr>${columns.map(([label,get])=>`<td data-label="${label}">${escapeHtmlCfg(get(r) ?? '')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}
function abonosRender() {
    const start=(abonosState.pagina-1)*20;
    abonosEl('resultados').innerHTML=abonosState.grupos.slice(start,start+20).map((g,j)=>{
        const i=start+j, dates=g.salidas.map(s=>abonosFecha(s.Fecha)).sort();
        return `<article class="abonos-group"><div class="abonos-row"><div><h3>${escapeHtmlCfg(g.documento || 'Sin documento')}</h3><small>${dates[0]}${dates.at(-1)!==dates[0]?` – ${dates.at(-1)}`:''} · ${escapeHtmlCfg([...new Set(g.salidas.map(s=>s.Banco))].join(', '))}</small><span class="abonos-badge ${g.entradas.length ? 'abonos-badge-ok' : 'abonos-badge-pending'}">${g.entradas.length?'Con entradas':'Sin entrada'}</span></div><div class="abonos-amounts">${g.totales.map(t=>`<div><strong>${escapeHtmlCfg(abonosMoneda(t))} · ${abonosMonto(t.salida)}</strong><small>Entrada ${abonosMonto(t.entrada)} · Diferencia ${abonosMonto(t.diferencia)}</small></div>`).join('')}</div><div class="abonos-row-actions"><button type="button" aria-expanded="${abonosState.abiertos.has(abonosKey(g))}" aria-controls="abonos-detail-${i}" onclick="abonosDetalle(${i},this)">Ver detalle</button><button type="button" data-abonos-add="${i}" onclick="abonosAgregar(${i})"></button></div></div><div id="abonos-detail-${i}" class="abonos-detail" ${abonosState.abiertos.has(abonosKey(g))?'':'hidden'}><h4>Salidas bancarias</h4>${abonosTabla(g.salidas,[['Fecha',s=>abonosFecha(s.Fecha)],['Cuenta',s=>s.Cuenta],['Banco',s=>s.Banco],['Detalle',s=>s.Detalle],['Moneda',abonosMoneda],['Monto',s=>abonosMonto(s.Monto)]])}<h4>Entradas de caja</h4>${g.entradas.length?abonosTabla(g.entradas,[['Fecha',e=>abonosFecha(e.Fecha)],['Sede / Cajero',abonosSede],['Empresa',e=>e.Empresa],['Destinatario',e=>e.Destinatario],['Moneda',abonosMoneda],['Monto',e=>abonosMonto(e.Monto)]]):'<p>No se encontraron entradas.</p>'}</div></article>`;
    }).join('') || '<div class="abonos-empty">Sin resultados. Ajuste los filtros y pulse Consultar.</div>';
    const pages=Math.max(1,Math.ceil(abonosState.grupos.length/20));
    abonosEl('pages').innerHTML=`<button type="button" ${abonosState.pagina<=1?'disabled':''} onclick="abonosPagina(-1)">Anterior</button><span>Página ${abonosState.pagina} de ${pages} · ${abonosState.grupos.length} grupos</span><button type="button" ${abonosState.pagina>=pages?'disabled':''} onclick="abonosPagina(1)">Siguiente</button>`;
    abonosRenderSeleccion();
}
function abonosPagina(delta){abonosState.pagina+=delta;abonosRender();abonosEl('pages').querySelector('button:not(:disabled)')?.focus();}
function abonosDetalle(i,button){const k=abonosKey(abonosState.grupos[i]);abonosState.abiertos.has(k)?abonosState.abiertos.delete(k):abonosState.abiertos.add(k);abonosEl(`detail-${i}`).hidden=!abonosState.abiertos.has(k);button.setAttribute('aria-expanded',String(abonosState.abiertos.has(k)));}
function abonosUnir(grupos){
    const ids=new Set([...abonosState.seleccion.values()].flatMap(g=>g.salidas.map(s=>s.Numero)));
    grupos.forEach(g=>g.salidas.forEach(s=>ids.add(s.Numero)));if(ids.size>1000){abonosEl('status').textContent='La selección admite hasta 1000 salidas.';return;}
    grupos.forEach(g=>{const k=abonosKey(g),old=abonosState.seleccion.get(k);abonosState.seleccion.set(k,{...g,salidas:[...new Map([...(old?.salidas || []),...g.salidas].map(s=>[s.Numero,s])).values()],entradas:[...new Map(g.entradas.map(e=>[e.Numero,e])).values()]});});abonosRenderSeleccion();
}
function abonosAgregar(i){const g=abonosState.grupos[i],old=abonosState.seleccion.get(abonosKey(g));if(old && g.salidas.every(s=>old.salidas.some(o=>o.Numero===s.Numero)))abonosState.seleccion.delete(abonosKey(g));else {abonosUnir([g]);return;}abonosRenderSeleccion();}
function abonosSeleccionarResultados(){abonosUnir(abonosState.grupos);}
function abonosLimpiar(){abonosState.seleccion.clear();abonosRenderSeleccion();}
function abonosQuitar(index){abonosState.seleccion.delete([...abonosState.seleccion.keys()][index]);abonosRenderSeleccion();abonosEl('selected').querySelector('button')?.focus();}
function abonosRenderSeleccion(){
    const grupos=[...abonosState.seleccion.values()],totals=new Map();grupos.forEach(g=>g.salidas.forEach(s=>totals.set(s.Moneda,(totals.get(s.Moneda)||0)+Math.round(Number(s.Monto)*10000))));
    abonosEl('selection-count').textContent=`${grupos.length} documentos · ${grupos.reduce((n,g)=>n+g.salidas.length,0)} salidas`;
    abonosEl('mobile-selection').textContent=`Ver selección (${grupos.length})`;
    abonosEl('selected').innerHTML=grupos.map((g,i)=>`<div class="abonos-selected-row"><div><strong>${escapeHtmlCfg(g.documento || 'Sin documento')}</strong><small>${escapeHtmlCfg([...new Set(g.salidas.map(s=>s.Banco))].join(', '))} · ${g.salidas.length} salidas</small><small>${escapeHtmlCfg([...new Set(g.entradas.map(abonosSede))].join(', ') || 'Sin entradas')}</small>${[...new Set(g.salidas.map(s=>s.Moneda))].map(m=>`<small>${escapeHtmlCfg(abonosMoneda(g.salidas.find(s=>s.Moneda===m)))}: ${abonosMonto(g.salidas.filter(s=>s.Moneda===m).reduce((n,s)=>n+Math.round(Number(s.Monto)*10000),0)/10000)}</small>`).join('')}</div><button type="button" onclick="abonosQuitar(${i})" aria-label="Quitar ${escapeHtmlCfg(g.documento || 'salida sin documento')}">Quitar</button></div>`).join('') || '<p class="abonos-empty">Agregue documentos desde los resultados para preparar su reporte.</p>';
    abonosEl('selection-totals').innerHTML=[...totals].map(([m,t])=>`<p><strong>Total salidas · ${escapeHtmlCfg(abonosMoneda(grupos.flatMap(g=>g.salidas).find(s=>s.Moneda===m)))}: ${abonosMonto(t/10000)}</strong></p>`).join('');
    document.querySelectorAll('[data-abonos-add]').forEach(button=>{const g=abonosState.grupos[Number(button.dataset.abonosAdd)],old=abonosState.seleccion.get(abonosKey(g));const all=old && g.salidas.every(s=>old.salidas.some(o=>o.Numero===s.Numero));button.textContent=all?'Agregado · Quitar':old?'Completar selección':'Agregar al reporte';button.setAttribute('aria-pressed',String(Boolean(all)));});
    document.querySelectorAll('[data-abonos-export]').forEach(b=>b.disabled=!grupos.length || abonosState.exportando);
}
function abonosPanel(open){const panel=abonosEl('panel');panel.classList.toggle('is-open',open);abonosEl('backdrop').hidden=!open;document.body.classList.toggle('abonos-panel-open',open);if(open){panel.setAttribute('role','dialog');panel.setAttribute('aria-modal','true');abonosEl('panel-close').focus();}else{panel.removeAttribute('role');panel.removeAttribute('aria-modal');if(abonosEl('mobile-selection').getClientRects().length)abonosEl('mobile-selection').focus();}}
async function abonosExportar(formato){
    if(abonosState.exportando || !abonosState.seleccion.size)return;
    abonosState.exportando=true;abonosRenderSeleccion();abonosEl('status').textContent='Generando archivo…';
    try{const ids=[...new Set([...abonosState.seleccion.values()].flatMap(g=>g.salidas.map(s=>s.Numero)))];const response=await fetch(`/api/reports/seguimiento-abonos/export/${formato}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ids})});if(!response.ok){const data=await response.json();throw new Error(data.message);}const url=URL.createObjectURL(await response.blob()),link=document.createElement('a');link.href=url;link.download=`seguimiento-abonos-banco.${formato==='excel'?'xlsx':'pdf'}`;document.body.appendChild(link);link.click();link.remove();URL.revokeObjectURL(url);abonosEl('status').textContent='Archivo generado.';}catch(e){abonosEl('status').textContent=e.message || 'No se pudo exportar.';}finally{abonosState.exportando=false;abonosRenderSeleccion();}
}

// ==========================================
//  REPORTE: VENTAS POR TIPO DE MESA
// ==========================================
// Tickets cancelados (Ticket_c.Estado = 4) agrupados por tipo de mesa. Las reglas
// (prefijo por empresa, rangos de mesa y mozos de apps) viven en el servidor.
const VM_CHIPS = [
    ['todos', 'Todos'], ['normal', 'Atención normal'], ['desayunos', 'Desayunos'], ['delivery', 'Delivery'],
    ['llevar', 'Para llevar'], ['apps', 'PedidosYa | Rappi'], ['descarte', 'Descarte y obsequios'], ['varios', 'Varios']
];
const VM_PAGE_SIZE = 50;
let vmInitialized = false;
let vmReport = null;
let vmAppliedFilters = null;
let vmSeleccion = 'todos';
let vmReportSequence = 0;
const vmCharts = { columns: null, evolution: null, mesas: null, horasActivas: null, horasUltima: null };
const vmDetalle = { data: null, filtrados: [], pagina: 0, mesa: null, sequence: 0, controller: null };

function vmTurnoLabel(empresa, turno) {
    const t = Number(turno);
    if (t === 0) return 'Ambos turnos';
    const invertido = empresa === 'Cocineria';
    if (t === 1) return invertido ? 'Tarde-Noche' : 'Mañana';
    if (t === 2) return invertido ? 'Mañana' : 'Tarde-Noche';
    return 'Turno ' + turno;
}

function vmActualizarTurnos() {
    const empresa = document.getElementById('vm-empresa').value;
    const select = document.getElementById('vm-turno');
    [...select.options].forEach(option => {
        option.textContent = option.value === '0' ? 'Ambos turnos' : `${vmTurnoLabel(empresa, option.value)} (turno ${option.value})`;
    });
}

function vmPercent(value) {
    return value === null || value === undefined ? '—' : `${(Number(value) * 100).toFixed(1)}%`;
}

function vmVariacionHtml(value) {
    if (value === null || value === undefined) return '<span class="vm-var vm-var-na">—</span>';
    const cls = value > 0 ? 'vm-var-up' : value < 0 ? 'vm-var-down' : '';
    const arrow = value > 0 ? '▲' : value < 0 ? '▼' : '';
    return `<span class="vm-var ${cls}">${arrow} ${vmPercent(Math.abs(value))}</span>`;
}

function vmGruposSeleccion(clave = vmSeleccion) {
    const grupos = vmReport?.grupos || [];
    if (clave === 'todos') return grupos;
    if (clave === 'apps') return grupos.filter(g => g.apps);
    return grupos.filter(g => g.clave === clave);
}

function vmResumenSeleccion(clave = vmSeleccion) {
    if (!vmReport) return null;
    if (clave === 'todos') {
        return { etiqueta: 'Todos los tipos de mesa', rango: 'Todas las mesas', total: vmReport.resumen.total, tickets: vmReport.resumen.tickets, variacion: vmReport.anterior?.variacion ?? null };
    }
    if (clave === 'apps') {
        return { etiqueta: 'PedidosYa | Rappi | Otros apps', rango: 'Mesas 220–230', total: vmReport.apps.total, tickets: vmReport.apps.tickets, variacion: vmReport.apps.variacion };
    }
    const grupo = vmReport.grupos.find(g => g.clave === clave);
    return grupo ? { etiqueta: grupo.etiqueta, rango: grupo.rango, total: grupo.total, tickets: grupo.tickets, variacion: grupo.variacion } : null;
}

async function inicializarVentasMesas() {
    if (!vmInitialized) {
        vmInitialized = true;
        const today = new Date();
        document.getElementById('vm-fecha-inicio').value = cbDateValue(new Date(today.getFullYear(), today.getMonth(), 1));
        document.getElementById('vm-fecha-fin').value = cbDateValue(today);
        vmRenderChips();
        document.querySelector('.vm-tabs').addEventListener('keydown', event => {
            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
            event.preventDefault();
            const destino = event.key === 'Home' ? 'resumen' : event.key === 'End' ? 'horas' : (vmTab === 'resumen' ? 'horas' : 'resumen');
            vmCambiarTab(destino);
            document.getElementById('vm-tab-btn-' + destino).focus();
        });
        new MutationObserver(() => { if (vmReport) { vmRenderCharts(); vmRenderMesasChart(); } if (vmTab === 'horas') vmRenderHorasCharts(); })
            .observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    }
    vmActualizarTurnos();
    if (!vmReport) await cargarVentasMesas();
}

function getVentasMesasFiltros() {
    return {
        empresa: document.getElementById('vm-empresa').value,
        turno: document.getElementById('vm-turno').value,
        fechaInicio: document.getElementById('vm-fecha-inicio').value,
        fechaFin: document.getElementById('vm-fecha-fin').value,
        comparar: document.getElementById('vm-comparar').checked
    };
}

function validarVentasMesasFiltros(f) {
    if (!f.empresa) throw new Error('Seleccione una empresa.');
    if (!f.fechaInicio || !f.fechaFin) throw new Error('Seleccione el rango de fechas.');
    const start = new Date(`${f.fechaInicio}T00:00:00`);
    const end = new Date(`${f.fechaFin}T00:00:00`);
    if (end < start) throw new Error('La fecha hasta no puede ser menor que la fecha desde.');
    if ((end - start) / 86400000 > 365) throw new Error('El periodo máximo permitido es de 366 días.');
}

async function cargarVentasMesas() {
    const filtros = getVentasMesasFiltros();
    try { validarVentasMesasFiltros(filtros); } catch (error) { alert(error.message); return; }
    const btn = document.getElementById('vm-btn-consultar');
    const original = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Consultando...';
    const sequence = ++vmReportSequence;
    try {
        const response = await fetch('/api/reports/ventas-mesas', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(filtros)
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.message || 'No se pudo consultar el reporte.');
        if (sequence !== vmReportSequence) return;
        vmReport = data;
        vmAppliedFilters = filtros;
        if (!vmResumenSeleccion(vmSeleccion)) vmSeleccion = 'todos';
        vmRenderKPIs();
        vmRenderChips();
        vmRenderCharts();
        vmRenderTabla();
        vmHoras.stale = true;
        vmSeleccionar(vmSeleccion, { scroll: false });
    } catch (error) {
        if (sequence !== vmReportSequence) return;
        console.error('Error en ventas por tipo de mesa:', error);
        ['columns', 'evolution'].forEach(name => vmChartMessage(name, error.message || 'Error al consultar.'));
        alert(error.message || 'Error al consultar el reporte');
    } finally {
        if (sequence === vmReportSequence) { btn.disabled = false; btn.innerHTML = original; }
    }
}

function vmRenderKPIs() {
    const r = vmReport;
    document.getElementById('vm-kpi-total').textContent = fmtMoneda(r.resumen.total);
    document.getElementById('vm-kpi-total-sub').textContent = r.anterior
        ? `Anterior ${fmtMoneda(r.anterior.total)} · ${r.anterior.variacion === null ? 'sin base' : (r.anterior.variacion >= 0 ? '+' : '') + vmPercent(r.anterior.variacion)}`
        : `${r.filtros.prefijo}* · ${r.filtros.turnoLabel}`;
    document.getElementById('vm-kpi-tickets').textContent = r.resumen.tickets.toLocaleString('es-PE');
    document.getElementById('vm-kpi-tickets-sub').textContent = r.anterior ? `Anterior ${r.anterior.tickets.toLocaleString('es-PE')}` : `${r.filtros.fechaInicio} al ${r.filtros.fechaFin}`;
    document.getElementById('vm-kpi-promedio').textContent = fmtMoneda(r.resumen.promedio);
    document.getElementById('vm-kpi-lider').textContent = r.resumen.lider ? r.resumen.lider.etiqueta : '—';
    document.getElementById('vm-kpi-lider-sub').textContent = r.resumen.lider ? `${fmtMoneda(r.resumen.lider.total)} · ${vmPercent(r.resumen.lider.porcentaje)}` : 'Sin ventas';
}

function vmRenderChips() {
    const container = document.getElementById('vm-chips');
    const chips = [...VM_CHIPS];
    if (vmReport?.grupos.some(g => g.clave === 'sinclasificar')) chips.push(['sinclasificar', 'Sin clasificar']);
    container.replaceChildren(...chips.map(([clave, etiqueta]) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'vm-chip' + (clave === vmSeleccion ? ' active' : '');
        button.dataset.vmGrupo = clave;
        button.setAttribute('aria-pressed', String(clave === vmSeleccion));
        const resumen = vmResumenSeleccion(clave);
        button.title = resumen ? `${resumen.rango} · ${fmtMoneda(resumen.total)}` : etiqueta;
        button.textContent = etiqueta;
        button.addEventListener('click', () => vmSeleccionar(clave, { scroll: true }));
        return button;
    }));
}

function vmChartMessage(name, text = '') {
    const message = document.getElementById('vm-message-' + name);
    message.textContent = text;
    message.hidden = !text;
    document.getElementById('vm-chart-' + name).style.visibility = text ? 'hidden' : 'visible';
}

function vmEtiquetaMultilinea(label) {
    const words = String(label).split(' ');
    if (words.length < 2 || label.length <= 12) return label;
    const mid = Math.ceil(words.length / 2);
    return [words.slice(0, mid).join(' '), words.slice(mid).join(' ')];
}

function vmEnSeleccion(grupo) {
    if (vmSeleccion === 'todos') return true;
    if (vmSeleccion === 'apps') return grupo.apps;
    return grupo.clave === vmSeleccion;
}

function vmRenderCharts() {
    if (typeof Chart === 'undefined' || !vmReport) return;
    vmCharts.columns?.destroy();
    vmCharts.evolution?.destroy();
    vmCharts.columns = vmCharts.evolution = null;
    const colors = cbChartColors();
    const sinNormal = document.getElementById('vm-sin-normal').checked;
    const compacto = document.getElementById('vm-chart-columns').parentElement.clientWidth < 560;
    const grupos = vmReport.grupos.filter(gr => !(sinNormal && gr.clave === 'normal'));
    const hayDatos = vmReport.resumen.tickets > 0 || (vmReport.anterior?.tickets || 0) > 0;
    vmChartMessage('columns', hayDatos ? '' : 'Sin ventas para los filtros seleccionados.');
    vmChartMessage('evolution', vmReport.resumen.tickets ? '' : 'Sin ventas para los filtros seleccionados.');
    document.getElementById('vm-columns-sub').textContent = vmReport.anterior
        ? `Actual vs. ${vmReport.anterior.fechaInicio} al ${vmReport.anterior.fechaFin} · pulse una columna para ver sus tickets`
        : 'Pulse una columna para ver sus tickets';
    const g = vmReport.evolucion.granularidad;
    document.getElementById('vm-evolution-sub').textContent = `Agrupación ${g} (automática según el rango)`;
    if (!hayDatos) return;

    const datasets = [];
    if (vmReport.anterior) {
        datasets.push({
            label: 'Periodo anterior', data: grupos.map(gr => gr.anterior?.total || 0),
            backgroundColor: grupos.map(gr => vmEnSeleccion(gr) ? '#94a3b8' : '#94a3b833'), borderRadius: 6, maxBarThickness: 46,
            datalabels: { display: false }
        });
    }
    datasets.push({
        label: vmReport.anterior ? 'Periodo actual' : 'Total vendido', data: grupos.map(gr => gr.total),
        backgroundColor: grupos.map(gr => vmEnSeleccion(gr) ? gr.color : gr.color + '33'), borderRadius: 6, maxBarThickness: 56,
        datalabels: {
            display: context => context.dataset.data[context.dataIndex] > 0,
            anchor: 'end', align: 'end', offset: 2, clamp: true,
            color: colors.text, font: { size: 10, weight: '600' },
            formatter: (value, context) => compacto ? ccCompactMoney(value) : [ccCompactMoney(value), vmPercent(grupos[context.dataIndex].porcentaje)],
            rotation: compacto ? -90 : 0
        }
    });
    vmCharts.columns = new Chart(document.getElementById('vm-chart-columns'), {
        type: 'bar',
        data: { labels: grupos.map(gr => compacto ? cbShortLabel(gr.etiqueta, 12) : vmEtiquetaMultilinea(gr.etiqueta)), datasets },
        options: {
            responsive: true, maintainAspectRatio: false, animation: false,
            layout: { padding: { top: 34 } },
            interaction: { mode: 'index', intersect: false },
            onClick: (event, elements) => { if (elements.length) vmSeleccionar(grupos[elements[0].index].clave, { scroll: true }); },
            onHover: (event, elements) => { event.native.target.style.cursor = elements.length ? 'pointer' : 'default'; },
            plugins: {
                legend: {
                    display: Boolean(vmReport.anterior), position: 'bottom',
                    labels: {
                        color: colors.text, usePointStyle: true, boxWidth: 10,
                        generateLabels: chart => chart.data.datasets.map((ds, i) => {
                            const color = ds.label === 'Periodo anterior' ? '#94a3b8' : '#2F5FC4';
                            return { text: ds.label, fillStyle: color, strokeStyle: color, fontColor: colors.text, pointStyle: 'circle', hidden: !chart.isDatasetVisible(i), datasetIndex: i };
                        })
                    }
                },
                tooltip: {
                    callbacks: {
                        title: items => grupos[items[0].dataIndex].etiqueta + ' · ' + grupos[items[0].dataIndex].rango,
                        label: context => context.dataset.label + ': ' + fmtMoneda(context.raw),
                        afterBody: items => {
                            const gr = grupos[items[0].dataIndex];
                            const lines = [`Tickets: ${gr.tickets.toLocaleString('es-PE')}`, `Ticket promedio: ${fmtMoneda(gr.promedio)}`, `% del total: ${vmPercent(gr.porcentaje)}`];
                            if (vmReport.anterior) lines.push(`Variación: ${gr.variacion === null ? 'sin base anterior' : vmPercent(gr.variacion)}`);
                            return lines;
                        }
                    }
                }
            },
            scales: {
                x: { grid: { display: false }, ticks: { color: colors.text, autoSkip: false, maxRotation: compacto ? 60 : 0, minRotation: compacto ? 45 : 0, font: { size: compacto ? 10 : 11 } } },
                y: { beginAtZero: true, grace: '8%', grid: { color: colors.grid }, ticks: { color: colors.text, maxTicksLimit: 6, callback: value => ccCompactMoney(value) } }
            }
        }
    });

    const periodos = vmReport.evolucion.periodos;
    const evoDatasets = vmReport.grupos.filter(gr => gr.total > 0).map(gr => ({
        label: gr.etiqueta, data: periodos.map(p => p.grupos[gr.clave] || 0),
        backgroundColor: gr.color, stack: 'ventas', hidden: !vmEnSeleccion(gr), datalabels: { display: false }
    }));
    vmCharts.evolution = new Chart(document.getElementById('vm-chart-evolution'), {
        type: 'bar',
        data: { labels: periodos.map(p => p.etiqueta), datasets: evoDatasets },
        options: {
            responsive: true, maintainAspectRatio: false, animation: false,
            interaction: { mode: 'index', intersect: false },
            plugins: {
                datalabels: { display: false },
                legend: { position: 'bottom', labels: { color: colors.text, usePointStyle: true, boxWidth: 10, padding: 12 } },
                tooltip: {
                    filter: item => item.raw > 0,
                    callbacks: {
                        label: context => context.dataset.label + ': ' + fmtMoneda(context.raw),
                        footer: items => 'Total visible: ' + fmtMoneda(items.reduce((s, i) => s + i.raw, 0))
                    }
                }
            },
            scales: {
                x: { stacked: true, grid: { display: false }, ticks: { color: colors.text, maxRotation: 0, autoSkip: true, maxTicksLimit: 16 } },
                y: { stacked: true, beginAtZero: true, grid: { color: colors.grid }, ticks: { color: colors.text, maxTicksLimit: 6, callback: value => ccCompactMoney(value) } }
            }
        }
    });
}

function vmRenderTabla() {
    const table = document.getElementById('vm-table');
    const r = vmReport;
    const comparar = Boolean(r.anterior);
    const headers = ['TIPO DE MESA', 'MESAS', 'TICKETS', 'TOTAL', 'TICKET PROM.', '% DEL TOTAL'];
    if (comparar) headers.push('ANTERIOR', 'VARIACIÓN');
    table.querySelector('thead').innerHTML = '<tr>' + headers.map(h => `<th>${h}</th>`).join('') + '</tr>';
    const fila = (clave, etiqueta, rango, tickets, total, porcentaje, anterior, variacion, color, extraClass = '') => {
        const promedio = tickets ? total / tickets : 0;
        const pct = Math.max(0, Math.min(100, (porcentaje || 0) * 100));
        return `<tr class="vm-row ${extraClass}" data-vm-grupo="${clave}" tabindex="0" role="button" aria-label="Ver tickets de ${escapeHtmlCfg(etiqueta)}">
            <td><span class="vm-dot" style="background:${color}"></span>${escapeHtmlCfg(etiqueta)}</td>
            <td class="vm-range">${escapeHtmlCfg(rango)}</td>
            <td class="cb-number">${tickets.toLocaleString('es-PE')}</td>
            <td class="cb-money">${fmtMoneda(total)}</td>
            <td class="cb-money">${fmtMoneda(promedio)}</td>
            <td class="cb-number"><div class="vm-pct"><span class="vm-pct-bar"><i style="width:${pct}%;background:${color}"></i></span>${vmPercent(porcentaje)}</div></td>
            ${comparar ? `<td class="cb-money">${fmtMoneda(anterior?.total || 0)}</td><td class="cb-number">${vmVariacionHtml(variacion)}</td>` : ''}
        </tr>`;
    };
    let html = '';
    r.grupos.forEach(g => {
        html += fila(g.clave, g.etiqueta, g.rango, g.tickets, g.total, g.porcentaje, g.anterior, g.variacion, g.color, g.apps ? 'vm-row-app' : '');
        if (g.clave === 'otrasapps') {
            html += fila('apps', 'Subtotal Apps', 'PedidosYa + Rappi + Otros', r.apps.tickets, r.apps.total, r.apps.porcentaje, r.apps.anterior, r.apps.variacion, '#ef4444', 'vm-row-subtotal');
        }
    });
    table.querySelector('tbody').innerHTML = html;
    table.querySelector('tfoot').innerHTML = `<tr><td>TOTAL GENERAL</td><td></td><td class="cb-number">${r.resumen.tickets.toLocaleString('es-PE')}</td>
        <td class="cb-money">${fmtMoneda(r.resumen.total)}</td><td class="cb-money">${fmtMoneda(r.resumen.promedio)}</td><td class="cb-number">${r.resumen.tickets ? '100.0%' : '0.0%'}</td>
        ${comparar ? `<td class="cb-money">${fmtMoneda(r.anterior.total)}</td><td class="cb-number">${vmVariacionHtml(r.anterior.variacion)}</td>` : ''}</tr>`;
    table.querySelectorAll('tbody tr[data-vm-grupo]').forEach(row => {
        const open = () => vmSeleccionar(row.dataset.vmGrupo, { scroll: true });
        row.addEventListener('click', open);
        row.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); open(); } });
    });
}

function vmSeleccionar(clave, { scroll = false } = {}) {
    if (!vmReport) return;
    vmSeleccion = clave;
    document.querySelectorAll('#vm-chips .vm-chip').forEach(chip => {
        const active = chip.dataset.vmGrupo === clave;
        chip.classList.toggle('active', active);
        chip.setAttribute('aria-pressed', String(active));
    });
    document.querySelectorAll('#vm-table tbody tr[data-vm-grupo]').forEach(row => row.classList.toggle('vm-row-active', row.dataset.vmGrupo === clave));
    const grupos = vmReport.grupos;
    const gruposColumnas = document.getElementById('vm-sin-normal').checked ? grupos.filter(gr => gr.clave !== 'normal') : grupos;
    if (vmCharts.columns) {
        vmCharts.columns.data.datasets.forEach(ds => {
            const anterior = ds.label === 'Periodo anterior';
            ds.backgroundColor = gruposColumnas.map(gr => anterior ? (vmEnSeleccion(gr) ? '#94a3b8' : '#94a3b833') : (vmEnSeleccion(gr) ? gr.color : gr.color + '33'));
        });
        vmCharts.columns.update('none');
    }
    if (vmCharts.evolution) {
        vmCharts.evolution.data.datasets.forEach(ds => {
            const gr = grupos.find(item => item.etiqueta === ds.label);
            ds.hidden = gr ? !vmEnSeleccion(gr) : false;
        });
        vmCharts.evolution.update('none');
    }
    const resumen = vmResumenSeleccion(clave);
    const f = vmReport.filtros;
    document.getElementById('vm-detalle').hidden = false;
    document.getElementById('vm-detalle-titulo').textContent = resumen.etiqueta;
    document.getElementById('vm-detalle-contexto').textContent = `${f.empresa} · ${f.turnoLabel} · ${f.fechaInicio} al ${f.fechaFin} · ${resumen.rango}`;
    document.getElementById('vm-detalle-var-wrap').hidden = !vmReport.anterior;
    document.getElementById('vm-detalle-var').innerHTML = vmVariacionHtml(resumen.variacion);
    document.getElementById('vm-detalle-buscar').value = '';
    vmRenderMesasChart();
    vmCargarDetalle(null);
    if (vmTab === 'horas') { vmCargarHoras(); return; }
    vmHoras.stale = true;
    if (scroll) document.getElementById('vm-detalle').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function vmMesasSeleccion() {
    const porMesa = new Map();
    vmGruposSeleccion().forEach(g => g.mesas.forEach(m => {
        const acc = porMesa.get(m.mesa) || { mesa: m.mesa, tickets: 0, total: 0, color: g.color };
        acc.tickets += m.tickets;
        acc.total += m.total;
        porMesa.set(m.mesa, acc);
    }));
    return [...porMesa.values()].sort((a, b) => b.total - a.total);
}

function vmRenderMesasChart() {
    if (typeof Chart === 'undefined' || !vmReport) return;
    vmCharts.mesas?.destroy();
    vmCharts.mesas = null;
    const todas = vmMesasSeleccion();
    const mesas = todas.slice(0, 15);
    const wrap = document.getElementById('vm-detalle-mesas-wrap');
    wrap.hidden = !mesas.length;
    if (!mesas.length) return;
    wrap.querySelector('h4').innerHTML = `${todas.length > 15 ? 'Top 15 mesas' : 'Ventas por mesa'} <small>(pulse una barra para filtrar)</small>`;
    document.querySelector('.vm-mesas-stage').style.height = `${Math.max(180, mesas.length * 26 + 50)}px`;
    const colors = cbChartColors();
    vmCharts.mesas = new Chart(document.getElementById('vm-chart-mesas'), {
        type: 'bar',
        data: {
            labels: mesas.map(m => 'Mesa ' + m.mesa),
            datasets: [{ label: 'Total', data: mesas.map(m => m.total), backgroundColor: mesas.map(m => vmDetalle.mesa === null || String(vmDetalle.mesa) === String(m.mesa) ? m.color : m.color + '40'), borderRadius: 4, maxBarThickness: 18 }]
        },
        options: {
            indexAxis: 'y', responsive: true, maintainAspectRatio: false, animation: false,
            layout: { padding: { right: 70 } },
            onClick: (event, elements) => {
                if (!elements.length) return;
                const mesa = mesas[elements[0].index].mesa;
                vmCargarDetalle(String(vmDetalle.mesa) === String(mesa) ? null : mesa);
            },
            onHover: (event, elements) => { event.native.target.style.cursor = elements.length ? 'pointer' : 'default'; },
            plugins: {
                legend: { display: false },
                datalabels: { anchor: 'end', align: 'end', color: colors.text, font: { size: 10 }, formatter: value => ccCompactMoney(value), clamp: false, clip: false },
                tooltip: { callbacks: { label: context => `${fmtMoneda(context.raw)} · ${mesas[context.dataIndex].tickets} tickets` } }
            },
            scales: {
                x: { beginAtZero: true, grid: { color: colors.grid }, ticks: { color: colors.text, maxTicksLimit: 4, callback: value => ccCompactMoney(value) } },
                y: { grid: { display: false }, ticks: { color: colors.text, autoSkip: false, font: { size: 11 } } }
            }
        }
    });
}

async function vmCargarDetalle(mesa) {
    vmDetalle.controller?.abort();
    vmDetalle.controller = new AbortController();
    const sequence = ++vmDetalle.sequence;
    vmDetalle.mesa = mesa;
    vmDetalle.pagina = 0;
    const status = document.getElementById('vm-detalle-status');
    status.hidden = false;
    status.textContent = 'Cargando tickets…';
    document.querySelector('#vm-detalle-tabla tbody').replaceChildren();
    document.querySelector('#vm-detalle-tabla tfoot').replaceChildren();
    const chip = document.getElementById('vm-detalle-mesa-chip');
    chip.hidden = mesa === null;
    if (mesa !== null) {
        chip.innerHTML = `Mesa ${escapeHtmlCfg(mesa)} <button type="button" aria-label="Quitar filtro de mesa">&times;</button>`;
        chip.querySelector('button').addEventListener('click', () => vmCargarDetalle(null));
    }
    if (vmCharts.mesas) {
        const mesas = vmMesasSeleccion().slice(0, 15);
        vmCharts.mesas.data.datasets[0].backgroundColor = mesas.map(m => mesa === null || String(mesa) === String(m.mesa) ? m.color : m.color + '40');
        vmCharts.mesas.update('none');
    }
    try {
        const response = await fetch('/api/reports/ventas-mesas/detalle', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...vmAppliedFilters, grupo: vmSeleccion, mesa: mesa === null || mesa === 'S/N' ? null : mesa }),
            signal: vmDetalle.controller.signal
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.message || 'No se pudo cargar el detalle.');
        if (sequence !== vmDetalle.sequence) return;
        vmDetalle.data = data;
        const t = data.totales;
        document.getElementById('vm-detalle-total').textContent = fmtMoneda(t.total);
        document.getElementById('vm-detalle-count').textContent = t.tickets.toLocaleString('es-PE');
        document.getElementById('vm-detalle-promedio').textContent = fmtMoneda(t.tickets ? t.total / t.tickets : 0);
        status.hidden = !data.truncado;
        status.textContent = data.truncado
            ? `Se muestran los primeros ${data.limite.toLocaleString('es-PE')} de ${t.tickets.toLocaleString('es-PE')} tickets. Los totales corresponden al grupo completo; use Excel para el listado íntegro.`
            : '';
        vmFiltrarTickets();
    } catch (error) {
        if (sequence !== vmDetalle.sequence || error.name === 'AbortError') return;
        status.hidden = false;
        status.innerHTML = `${escapeHtmlCfg(error.message || 'No se pudo cargar el detalle.')} <button type="button" class="vm-retry">Reintentar</button>`;
        status.querySelector('button').addEventListener('click', () => vmCargarDetalle(mesa));
    }
}

function vmFiltrarTickets() {
    const termino = cbSearchKey(document.getElementById('vm-detalle-buscar').value.trim());
    const tickets = vmDetalle.data?.tickets || [];
    vmDetalle.filtrados = termino
        ? tickets.filter(t => cbSearchKey(`${t.nroTicket} mesa ${t.mesa ?? ''} mozo ${t.mozo ?? ''} ${t.grupoEtiqueta}`).includes(termino))
        : tickets;
    vmDetalle.pagina = 0;
    vmRenderTickets();
}

function vmCambiarPagina(delta) {
    const paginas = Math.max(1, Math.ceil(vmDetalle.filtrados.length / VM_PAGE_SIZE));
    vmDetalle.pagina = Math.min(paginas - 1, Math.max(0, vmDetalle.pagina + delta));
    vmRenderTickets();
}

function vmRenderTickets() {
    const rows = vmDetalle.filtrados;
    const empresa = vmReport?.filtros.empresa;
    const paginas = Math.max(1, Math.ceil(rows.length / VM_PAGE_SIZE));
    const inicio = vmDetalle.pagina * VM_PAGE_SIZE;
    const pagina = rows.slice(inicio, inicio + VM_PAGE_SIZE);
    const tbody = document.querySelector('#vm-detalle-tabla tbody');
    tbody.innerHTML = pagina.length ? pagina.map(t => `<tr>
        <td data-label="Nro. ticket">${escapeHtmlCfg(t.nroTicket)}</td>
        <td data-label="Mesa" class="cb-number">${t.mesa ?? '—'}</td>
        <td data-label="Mozo" class="cb-number">${t.mozo ?? '—'}</td>
        <td data-label="Total" class="cb-money vm-ticket-total">${fmtMoneda(t.total)}</td>
        <td data-label="Flete" class="cb-money">${fmtMoneda(t.flete)}</td>
        <td data-label="Propina" class="cb-money">${fmtMoneda(t.propina)}</td>
        <td data-label="Fecha">${escapeHtmlCfg(t.fecha)}</td>
        <td data-label="Turno">${escapeHtmlCfg(vmTurnoLabel(empresa, t.turno))}</td>
        <td data-label="Tipo de mesa">${escapeHtmlCfg(t.grupoEtiqueta)}</td>
    </tr>`).join('') : '<tr><td colspan="9" class="empty-state-message">Sin tickets para la selección.</td></tr>';
    const suma = campo => rows.reduce((s, t) => s + (Number(t[campo]) || 0), 0);
    const busqueda = document.getElementById('vm-detalle-buscar').value.trim();
    document.querySelector('#vm-detalle-tabla tfoot').innerHTML = rows.length ? `<tr>
        <td colspan="3">${busqueda ? 'SUMA DE LA BÚSQUEDA' : 'SUMA'} · ${rows.length.toLocaleString('es-PE')} tickets</td>
        <td class="cb-money vm-ticket-total" data-label="Total">${fmtMoneda(suma('total'))}</td>
        <td class="cb-money" data-label="Flete">${fmtMoneda(suma('flete'))}</td>
        <td class="cb-money" data-label="Propina">${fmtMoneda(suma('propina'))}</td>
        <td colspan="3" class="vm-foot-spacer"></td></tr>` : '';
    document.getElementById('vm-detalle-pagina').textContent = rows.length
        ? `${(inicio + 1).toLocaleString('es-PE')}–${Math.min(inicio + VM_PAGE_SIZE, rows.length).toLocaleString('es-PE')} de ${rows.length.toLocaleString('es-PE')} · página ${vmDetalle.pagina + 1}/${paginas}`
        : '';
    document.getElementById('vm-detalle-prev').disabled = vmDetalle.pagina === 0;
    document.getElementById('vm-detalle-next').disabled = vmDetalle.pagina >= paginas - 1;
}

async function exportarVentasMesas(formato, btn) {
    const filtros = vmAppliedFilters || getVentasMesasFiltros();
    try { validarVentasMesasFiltros(filtros); } catch (error) { alert(error.message); return; }
    const formatoValido = formato === 'pdf' ? 'pdf' : 'excel';
    const original = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = `<i class="fas fa-spinner fa-spin"></i> Generando ${formatoValido === 'pdf' ? 'PDF' : 'Excel'}...`;
    try {
        const response = await fetch(`/api/reports/ventas-mesas/export/${formatoValido}`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...filtros, grupo: vmSeleccion, ...(vmTab === 'horas' || vmHoras.data ? vmHorasParametros() : {}) })
        });
        if (!response.ok) {
            const error = await response.json().catch(() => ({}));
            throw new Error(error.message || 'No se pudo generar el archivo');
        }
        const blob = await response.blob();
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        const match = (response.headers.get('Content-Disposition') || '').match(/filename="?([^";]+)"?/i);
        link.download = match?.[1] || `VentasTipoMesa.${formatoValido === 'pdf' ? 'pdf' : 'xlsx'}`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(link.href);
    } catch (error) {
        console.error('Error exportando ventas por tipo de mesa:', error);
        alert(error.message || 'Error al exportar');
    } finally {
        btn.disabled = false;
        btn.innerHTML = original;
    }
}

// ---------- Análisis por horas ----------
// Ticket_c.Fecha = hora de apertura de la mesa. Las métricas se calculan en el servidor
// (lib/ventas-mesas-horas.js); aquí solo se muestran.
let vmTab = 'resumen';
const vmHoras = { data: null, stale: true, sequence: 0, controller: null };
const VM_HORAS_ORDEN = [...Array(24).keys()].map(i => (i + 5) % 24); // 05 … 04 (día operativo)

function vmHoraTexto(h) { return `${String(h).padStart(2, '0')}:00`; }

function vmInitHorasSelects() {
    const desde = document.getElementById('vm-horas-desde');
    const hasta = document.getElementById('vm-horas-hasta');
    if (desde.options.length) return;
    desde.innerHTML = VM_HORAS_ORDEN.map(h => `<option value="${h}">${vmHoraTexto(h)}</option>`).join('');
    hasta.innerHTML = [...VM_HORAS_ORDEN.slice(1), 5].map(h => `<option value="${h}">${h === 5 ? '05:00 (fin)' : vmHoraTexto(h)}</option>`).join('');
    desde.value = '5';
    hasta.value = '5';
}

function vmCambiarTab(tab) {
    vmTab = tab === 'horas' ? 'horas' : 'resumen';
    ['resumen', 'horas'].forEach(name => {
        const activo = name === vmTab;
        const btn = document.getElementById('vm-tab-btn-' + name);
        btn.classList.toggle('active', activo);
        btn.setAttribute('aria-selected', String(activo));
        btn.tabIndex = activo ? 0 : -1;
        document.getElementById('vm-tab-' + name).hidden = !activo;
    });
    if (vmTab === 'horas') {
        vmInitHorasSelects();
        if (vmHoras.stale || !vmHoras.data) vmCargarHoras();
        else vmRenderHoras();
    } else if (vmReport) {
        vmRenderCharts();
        vmRenderMesasChart();
    }
}

function vmHorasParametros() {
    return {
        franja: Number(document.getElementById('vm-horas-franja').value),
        horaDesde: Number(document.getElementById('vm-horas-desde').value || 5),
        horaHasta: Number(document.getElementById('vm-horas-hasta').value || 5)
    };
}

function vmHorasStatus(text = '') {
    const status = document.getElementById('vm-horas-status');
    status.textContent = text;
    status.hidden = !text;
}

async function vmCargarHoras() {
    if (!vmAppliedFilters) return;
    vmInitHorasSelects();
    const p = vmHorasParametros();
    const op = h => (h - 5 + 24) % 24;
    if ((op(p.horaHasta) || 24) <= op(p.horaDesde)) {
        vmHorasStatus('La hora "hasta" debe ser posterior a la hora "desde" (el día operativo va de 05:00 a 04:59).');
        return;
    }
    vmHoras.controller?.abort();
    vmHoras.controller = new AbortController();
    const sequence = ++vmHoras.sequence;
    vmHorasStatus('Calculando aperturas por franja…');
    try {
        const response = await fetch('/api/reports/ventas-mesas/horas', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...vmAppliedFilters, grupo: vmSeleccion, ...p }),
            signal: vmHoras.controller.signal
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.message || 'No se pudo calcular el análisis por horas.');
        if (sequence !== vmHoras.sequence) return;
        vmHoras.data = data;
        vmHoras.stale = false;
        vmHorasStatus('');
        vmRenderHoras();
    } catch (error) {
        if (sequence !== vmHoras.sequence || error.name === 'AbortError') return;
        vmHorasStatus(error.message || 'No se pudo calcular el análisis por horas.');
    }
}

function vmHorasChartMessage(name, text = '') {
    const message = document.getElementById('vm-message-' + name);
    message.textContent = text;
    message.hidden = !text;
    document.getElementById('vm-chart-' + name).style.visibility = text ? 'hidden' : 'visible';
}

function vmRenderHoras() {
    const h = vmHoras.data;
    if (!h || vmTab !== 'horas') return;
    const r = h.resumen;
    const f = h.filtros;
    document.getElementById('vm-horas-contexto').textContent = `${f.seleccionEtiqueta} · ${vmTurnoLabel(f.empresa, f.turno)} · ${f.fechaInicio} al ${f.fechaFin} · ${f.rangoEtiqueta}. ${h.nota}${Number(f.turno) === 0 ? ' Con «Ambos turnos» la última apertura se calcula por turno, pero las gráficas suman los dos: elija un turno para leer cada uno por separado.' : ''}`;
    document.getElementById('vm-h-kpi-mesas').textContent = r.mesasPeriodo.toLocaleString('es-PE');
    document.getElementById('vm-h-kpi-mesas-sub').textContent = r.dias ? `${r.mesasPorDia.toLocaleString('es-PE', { maximumFractionDigits: 1 })} por día · ${r.dias} días` : 'Sin aperturas';
    document.getElementById('vm-h-kpi-pico').textContent = r.pico ? `${r.pico.inicio}–${r.pico.fin}` : '—';
    document.getElementById('vm-h-kpi-pico-sub').textContent = r.pico ? `${r.pico.mesas.toLocaleString('es-PE', { maximumFractionDigits: 1 })} mesas con apertura (prom.)` : 'Sin aperturas';
    document.getElementById('vm-h-kpi-mitad').textContent = r.mitadSinReabrir ? `desde ${r.mitadSinReabrir.hora}` : '—';
    document.getElementById('vm-h-kpi-ultima').textContent = r.ultimaAperturaProm || '—';
    document.getElementById('vm-h-kpi-ultima-sub').textContent = `${r.mesaTurnos.toLocaleString('es-PE')} mesa-turnos`;
    vmRenderHorasCharts();
    vmRenderHeatmap();
}

function vmRenderHorasCharts() {
    if (typeof Chart === 'undefined' || !vmHoras.data) return;
    vmCharts.horasActivas?.destroy();
    vmCharts.horasUltima?.destroy();
    vmCharts.horasActivas = vmCharts.horasUltima = null;
    const franjas = vmHoras.data.franjas;
    const sinDatos = franjas.length ? '' : 'Sin aperturas para los filtros seleccionados.';
    vmHorasChartMessage('horas-activas', sinDatos);
    vmHorasChartMessage('horas-ultima', sinDatos);
    if (!franjas.length) return;
    const colors = cbChartColors();
    const oscuro = document.documentElement.getAttribute('data-theme') === 'dark';
    const labels = franjas.map(fr => fr.inicio);
    const ticksX = { color: colors.text, maxRotation: 0, autoSkip: true, maxTicksLimit: 12 };
    const comun = { responsive: true, maintainAspectRatio: false, animation: false, interaction: { mode: 'index', intersect: false } };
    vmCharts.horasActivas = new Chart(document.getElementById('vm-chart-horas-activas'), {
        type: 'bar',
        data: {
            labels,
            datasets: [
                { label: 'Con apertura', data: franjas.map(fr => fr.mesasConApertura), backgroundColor: '#2F5FC4', stack: 'mesas', borderRadius: 3, datalabels: { display: false } },
                { label: 'Sin apertura', data: franjas.map(fr => fr.mesasSinApertura), backgroundColor: oscuro ? '#475569' : '#cbd5e1', stack: 'mesas', borderRadius: 3, datalabels: { display: false } }
            ]
        },
        options: {
            ...comun,
            plugins: {
                datalabels: { display: false },
                legend: { position: 'bottom', labels: { color: colors.text, usePointStyle: true, boxWidth: 10 } },
                tooltip: {
                    callbacks: {
                        title: items => `${franjas[items[0].dataIndex].inicio}–${franjas[items[0].dataIndex].fin}`,
                        label: context => `${context.dataset.label}: ${Number(context.raw).toLocaleString('es-PE', { maximumFractionDigits: 1 })} mesas`,
                        footer: items => {
                            const fr = franjas[items[0].dataIndex];
                            return [`% sin apertura: ${vmPercent(fr.pctSinApertura)}`, `Aperturas: ${fr.aperturas.toLocaleString('es-PE')}`, `Total: ${fmtMoneda(fr.total)}`];
                        }
                    }
                }
            },
            scales: {
                x: { stacked: true, grid: { display: false }, ticks: ticksX },
                y: { stacked: true, beginAtZero: true, grid: { color: colors.grid }, ticks: { color: colors.text, maxTicksLimit: 6 }, title: { display: true, text: 'Mesas', color: colors.text } }
            }
        }
    });
    vmCharts.horasUltima = new Chart(document.getElementById('vm-chart-horas-ultima'), {
        type: 'bar',
        data: {
            labels,
            datasets: [
                { type: 'line', label: '% acumulado', data: franjas.map(fr => Math.round(fr.pctAcumulado * 1000) / 10), borderColor: '#dc2626', backgroundColor: '#dc2626', pointRadius: 2, tension: 0.25, yAxisID: 'y1', datalabels: { display: false } },
                { label: 'Última apertura de la mesa', data: franjas.map(fr => fr.ultimasAperturas), backgroundColor: '#f59e0b', borderRadius: 3, yAxisID: 'y', datalabels: { display: false } }
            ]
        },
        options: {
            ...comun,
            plugins: {
                datalabels: { display: false },
                legend: { position: 'bottom', labels: { color: colors.text, usePointStyle: true, boxWidth: 10 } },
                tooltip: {
                    callbacks: {
                        title: items => `${franjas[items[0].dataIndex].inicio}–${franjas[items[0].dataIndex].fin}`,
                        label: context => context.dataset.yAxisID === 'y1'
                            ? `Ya no reabrieron: ${context.raw}% de las mesas`
                            : `${context.raw} mesas hicieron aquí su última apertura`
                    }
                }
            },
            scales: {
                x: { grid: { display: false }, ticks: ticksX },
                y: { beginAtZero: true, grid: { color: colors.grid }, ticks: { color: colors.text, maxTicksLimit: 6, precision: 0 }, title: { display: true, text: 'Mesas', color: colors.text } },
                y1: { position: 'right', min: 0, max: 100, grid: { display: false }, ticks: { color: colors.text, maxTicksLimit: 5, callback: value => value + '%' } }
            }
        }
    });
}

function vmRenderHeatmap() {
    const h = vmHoras.data;
    const table = document.getElementById('vm-heatmap');
    if (!h.mesas.length) {
        table.querySelector('thead').innerHTML = '';
        table.querySelector('tbody').innerHTML = '<tr><td class="empty-state-message">Sin aperturas para los filtros seleccionados.</td></tr>';
        return;
    }
    table.querySelector('thead').innerHTML = `<tr><th scope="col">Mesa</th>${h.franjas.map(fr => `<th scope="col">${fr.inicio}</th>`).join('')}<th scope="col">Total</th><th scope="col">Últ. apertura prom.</th></tr>`;
    const max = h.maxCelda || 1;
    table.querySelector('tbody').innerHTML = h.mesas.map(m => {
        const nombre = m.mesa === 'S/N' ? 'S/N' : `Mesa ${m.mesa}`;
        const celdas = m.celdas.map((v, i) => {
            if (!v) return `<td class="vm-heat-empty" title="${escapeHtmlCfg(nombre)} · ${h.franjas[i].inicio}–${h.franjas[i].fin} · sin aperturas"></td>`;
            const t = v / max;
            return `<td style="background:rgba(47,95,196,${(0.15 + 0.85 * t).toFixed(2)});color:${t > 0.55 ? '#fff' : 'inherit'}" title="${escapeHtmlCfg(nombre)} · ${h.franjas[i].inicio}–${h.franjas[i].fin} · ${v} aperturas">${v}</td>`;
        }).join('');
        return `<tr><th scope="row">${escapeHtmlCfg(nombre)}</th>${celdas}<td class="vm-heat-total">${m.tickets.toLocaleString('es-PE')}</td><td class="vm-heat-total">${escapeHtmlCfg(m.ultimaAperturaProm || '—')}</td></tr>`;
    }).join('');
}

// ==========================================
//  ESTADOS RESULTADOS: ESTADO RESULTADOS RESTAURANTE
//  Resumen de resultados (R_Estado_Resultado vía sp_Estado_Resultados).
// ==========================================
const ER_MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const ER_ANIO_MINIMO = 2015;
let erInitialized = false;
let erReport = null;
let erAplicados = null;
let erSequence = 0;
const erCharts = { waterfall: null, dist: null };

function erMoney(value) {
    return 'S/ ' + Number(value || 0).toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function erPct(value) {
    return Number(value || 0).toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' %';
}

function erIcono(clase, extra = '') {
    const i = document.createElement('i');
    i.className = 'fas ' + (/^fa-[a-z0-9-]+$/.test(String(clase)) ? clase : 'fa-circle-info') + (extra ? ' ' + extra : '');
    i.setAttribute('aria-hidden', 'true');
    return i;
}

function erLimitarMeses() {
    const hoy = new Date();
    const anio = Number(document.getElementById('er-anio').value);
    const mesSelect = document.getElementById('er-mes');
    Array.from(mesSelect.options).forEach(option => {
        option.disabled = anio === hoy.getFullYear() && Number(option.value) > hoy.getMonth() + 1;
    });
    if (mesSelect.selectedOptions[0]?.disabled) mesSelect.value = String(hoy.getMonth() + 1);
}

async function erCargarEmpresas() {
    const select = document.getElementById('er-empresa');
    try {
        const response = await fetch('/api/empresas-permitidas');
        if (!response.ok) return;
        const empresas = await response.json();
        (empresas || []).filter(e => e.tabla200_numero !== null && e.tabla200_numero !== undefined)
            .sort((a, b) => Number(a.tabla200_numero) - Number(b.tabla200_numero))
            .forEach(e => {
                const option = document.createElement('option');
                option.value = String(e.tabla200_numero);
                option.textContent = e.nombre_visible || e.nombre_ventas;
                select.appendChild(option);
            });
    } catch (error) {
        console.error('No se pudieron cargar las empresas del estado de resultados:', error);
    }
}

async function inicializarEstadoResultados() {
    if (!erInitialized) {
        erInitialized = true;
        const hoy = new Date();
        // Por defecto el último mes cerrado: el mes en curso aún está incompleto.
        const base = new Date(hoy.getFullYear(), hoy.getMonth() - 1, 1);
        const mesSelect = document.getElementById('er-mes');
        ER_MESES.forEach((nombre, i) => mesSelect.add(new Option(nombre, String(i + 1))));
        const anioSelect = document.getElementById('er-anio');
        for (let anio = hoy.getFullYear(); anio >= ER_ANIO_MINIMO; anio--) anioSelect.add(new Option(String(anio), String(anio)));
        mesSelect.value = String(base.getMonth() + 1);
        anioSelect.value = String(base.getFullYear());
        anioSelect.addEventListener('change', erLimitarMeses);
        erLimitarMeses();
        ['er-empresa', 'er-mes', 'er-anio'].forEach(id => document.getElementById(id).addEventListener('change', erMarcarPendiente));
        await erCargarEmpresas();
        new MutationObserver(() => { if (erReport) erRenderCharts(); })
            .observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
        let resizeTimer = null;
        window.addEventListener('resize', () => {
            clearTimeout(resizeTimer);
            resizeTimer = setTimeout(() => {
                const vista = document.getElementById('view-estado-resultados-restaurante');
                if (erReport && vista.style.display !== 'none') erRenderCharts();
            }, 200);
        });
    }
    if (!erReport && document.getElementById('er-empresa').value) await erGenerar();
    else if (!document.getElementById('er-empresa').value) erMostrarEstado('info', 'fa-building', 'Sin empresas asignadas', 'Solicite al administrador que le asigne una empresa para consultar su estado de resultados.');
}

function erFiltros() {
    return {
        empresa: document.getElementById('er-empresa').value,
        mes: Number(document.getElementById('er-mes').value),
        anio: Number(document.getElementById('er-anio').value)
    };
}

function erMarcarPendiente() {
    if (!erReport || !erAplicados) return;
    const f = erFiltros();
    const cambio = f.empresa !== erAplicados.empresa || f.mes !== erAplicados.mes || f.anio !== erAplicados.anio;
    document.getElementById('er-btn-generar').classList.toggle('er-pending', cambio);
}

function erMostrarEstado(tono, icono, titulo, detalle = '') {
    const box = document.getElementById('er-status');
    box.replaceChildren();
    if (!tono) { box.hidden = true; return; }
    box.className = `er-status er-status-${tono}`;
    const icon = erIcono(icono, tono === 'loading' ? 'fa-spin' : '');
    const texto = document.createElement('div');
    const strong = document.createElement('strong');
    strong.textContent = titulo;
    texto.appendChild(strong);
    if (detalle) { const p = document.createElement('p'); p.textContent = detalle; texto.appendChild(p); }
    box.append(icon, texto);
    box.hidden = false;
}

function erActualizarHero(empresaNombre, periodo) {
    document.getElementById('er-hero-empresa').textContent = empresaNombre || '—';
    document.getElementById('er-hero-periodo').textContent = periodo || '—';
}

async function erGenerar() {
    const f = erFiltros();
    if (!f.empresa) { alert('Seleccione una empresa.'); return; }
    if (!(f.mes >= 1 && f.mes <= 12) || !f.anio) { alert('Seleccione el mes y el año.'); return; }
    const empresaNombre = document.getElementById('er-empresa').selectedOptions[0]?.textContent || '';
    const periodo = `${ER_MESES[f.mes - 1]} ${f.anio}`;
    const btn = document.getElementById('er-btn-generar');
    const original = btn.innerHTML;
    const sequence = ++erSequence;
    btn.disabled = true;
    btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Generando...';
    document.getElementById('er-btn-excel').disabled = true;
    document.getElementById('er-btn-pdf').disabled = true;
    erActualizarHero(empresaNombre, periodo);
    erMostrarEstado('loading', 'fa-circle-notch', 'Calculando el estado de resultados…', `${empresaNombre} · ${periodo}`);
    try {
        const response = await fetch('/api/reports/estado-resultados', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(f)
        });
        const data = await response.json().catch(() => ({}));
        if (sequence !== erSequence) return;
        if (!response.ok) {
            const error = new Error(data.message || 'No se pudo generar el estado de resultados.');
            error.status = response.status;
            throw error;
        }
        erReport = data;
        erAplicados = f;
        erMostrarEstado(null);
        erRender();
        document.getElementById('er-btn-excel').disabled = false;
        document.getElementById('er-btn-pdf').disabled = false;
    } catch (error) {
        if (sequence !== erSequence) return;
        erReport = null;
        erAplicados = null;
        document.getElementById('er-content').hidden = true;
        document.getElementById('er-hero-badge').hidden = true;
        if (error.status === 422) erMostrarEstado('empty', 'fa-receipt', 'Sin ventas en el período', `${empresaNombre} no registra ventas en ${periodo}. Elija otro mes para ver su estado de resultados.`);
        else if (error.status === 403) erMostrarEstado('error', 'fa-lock', 'Acceso restringido', error.message);
        else if (error.status === 503) erMostrarEstado('warning', 'fa-hourglass-half', 'Reporte ocupado', error.message);
        else erMostrarEstado('error', 'fa-triangle-exclamation', 'No se pudo generar el reporte', error.message || 'Intente nuevamente.');
    } finally {
        if (sequence === erSequence) {
            btn.disabled = false;
            btn.innerHTML = original;
            btn.classList.remove('er-pending');
        }
    }
}

function erRender() {
    const r = erReport;
    erActualizarHero(r.filtros.empresa, r.filtros.periodo);
    const badge = document.getElementById('er-hero-badge');
    badge.replaceChildren();
    badge.className = 'er-hero-badge ' + (r.perdida ? 'is-loss' : 'is-profit');
    const badgeLabel = document.createElement('span');
    badgeLabel.textContent = r.perdida ? 'Pérdida neta' : 'Margen neto';
    const badgeValue = document.createElement('strong');
    badgeValue.textContent = erPct(r.kpis.utilidadNeta.porcentaje);
    badge.append(erIcono(r.perdida ? 'fa-arrow-trend-down' : 'fa-arrow-trend-up'), badgeLabel, badgeValue);
    badge.hidden = false;
    document.getElementById('er-content').hidden = false;
    erRenderKPIs();
    erRenderTabla();
    erRenderCharts();
}

function erRenderKPIs() {
    const k = erReport.kpis;
    const tarjetas = [
        { label: 'Ventas netas', icono: 'fa-cash-register', tono: 'blue', data: k.ventas, sub: 'Base del análisis (100 %)' },
        { label: 'Utilidad bruta', icono: 'fa-coins', tono: 'navy', data: k.utilidadBruta, sub: 'Margen bruto' },
        { label: 'Utilidad operativa', icono: 'fa-gears', tono: 'navy', data: k.utilidadOperativa, sub: 'Margen operativo' },
        { label: erReport.perdida ? 'Pérdida neta' : 'Utilidad neta', icono: 'fa-sack-dollar', tono: erReport.perdida ? 'red' : 'green', data: k.utilidadNeta, sub: 'Margen neto' }
    ];
    const cont = document.getElementById('er-kpis');
    cont.replaceChildren(...tarjetas.map((t, i) => {
        const card = document.createElement('article');
        card.className = `er-kpi er-tone-${t.tono}`;
        const icon = document.createElement('span');
        icon.className = 'er-kpi-icon';
        icon.appendChild(erIcono(t.icono));
        const body = document.createElement('div');
        body.className = 'er-kpi-body';
        const label = document.createElement('span');
        label.className = 'er-kpi-label';
        label.textContent = t.label;
        const value = document.createElement('strong');
        value.textContent = erMoney(t.data.monto);
        const meter = document.createElement('div');
        meter.className = 'er-kpi-meter';
        const fill = document.createElement('span');
        fill.style.width = `${Math.min(Math.abs(Number(t.data.porcentaje) || 0), 100)}%`;
        meter.appendChild(fill);
        const sub = document.createElement('small');
        sub.textContent = i === 0 ? t.sub : `${t.sub}: ${erPct(t.data.porcentaje)}`;
        body.append(label, value, meter, sub);
        card.append(icon, body);
        return card;
    }));
}

function erRenderTabla() {
    const tbody = document.getElementById('er-table-body');
    tbody.replaceChildren(...erReport.filas.map(fila => {
        const tr = document.createElement('tr');
        tr.className = `er-row er-row-${fila.tipo}` + (fila.tipo === 'resultado' && fila.monto < 0 ? ' is-loss' : '');
        const tdConcepto = document.createElement('td');
        const concepto = document.createElement('div');
        concepto.className = 'er-concept';
        const icon = document.createElement('span');
        icon.className = 'er-concept-icon';
        icon.style.setProperty('--er-color', /^#[0-9a-f]{6}$/i.test(fila.color) ? fila.color : '#64748B');
        icon.appendChild(erIcono(fila.icono));
        const signo = document.createElement('span');
        signo.className = 'er-sign';
        signo.textContent = fila.signo || '';
        signo.title = fila.tipo === 'costo' ? 'Resta' : fila.tipo === 'ingreso' ? 'Suma' : 'Resultado';
        const nombre = document.createElement('span');
        nombre.className = 'er-concept-name';
        nombre.textContent = fila.etiqueta;
        concepto.append(icon, signo, nombre);
        tdConcepto.appendChild(concepto);
        const tdMonto = document.createElement('td');
        tdMonto.className = 'er-amount';
        tdMonto.textContent = erMoney(fila.monto);
        const tdPct = document.createElement('td');
        tdPct.className = 'er-pct';
        const pctWrap = document.createElement('div');
        pctWrap.className = 'er-pct-cell';
        const bar = document.createElement('span');
        bar.className = 'er-pct-bar';
        const barFill = document.createElement('span');
        barFill.style.width = `${Math.min(Math.abs(Number(fila.porcentaje) || 0), 100)}%`;
        barFill.style.background = fila.tipo === 'costo' ? fila.color : '';
        bar.appendChild(barFill);
        const pctText = document.createElement('span');
        pctText.textContent = erPct(fila.porcentaje);
        pctWrap.append(bar, pctText);
        tdPct.appendChild(pctWrap);
        tr.append(tdConcepto, tdMonto, tdPct);
        return tr;
    }));
}

function erRenderCharts() {
    if (typeof Chart === 'undefined' || !erReport) return;
    erCharts.waterfall?.destroy();
    erCharts.dist?.destroy();
    erCharts.waterfall = erCharts.dist = null;
    const colors = cbChartColors();
    const css = getComputedStyle(document.documentElement);
    const navy = document.documentElement.getAttribute('data-theme') === 'dark' ? '#8FA9E6' : '#1F2D4F';
    const green = '#15803D', red = '#DC2626';
    const stage = document.getElementById('er-chart-waterfall').parentElement;
    // En pantallas angostas la cascada se dibuja horizontal: una fila por concepto,
    // para que las etiquetas de valor no se monten entre barras vecinas.
    const horizontal = stage.clientWidth < 620;
    stage.classList.toggle('is-horizontal', horizontal);

    // Cascada
    const pasos = erReport.cascada;
    const colorPaso = p => p.tipo === 'subtotal' ? (p.hasta < 0 ? red : navy)
        : p.tipo === 'resultado' ? (p.hasta < 0 ? red : green) : p.color;
    const ejeValores = { beginAtZero: true, grace: horizontal ? '5%' : 0, grid: { color: colors.grid }, ticks: { color: colors.text, font: { size: horizontal ? 10 : 12 }, maxTicksLimit: horizontal ? 4 : 11, maxRotation: horizontal ? 0 : 50, callback: v => ccCompactMoney(v) } };
    const ejeCategorias = { grid: { display: false }, ticks: { color: colors.text, font: { size: 11 }, maxRotation: 0, autoSkip: false } };
    erCharts.waterfall = new Chart(document.getElementById('er-chart-waterfall'), {
        type: 'bar',
        data: {
            // En celulares muy angostos los conceptos largos pasan a dos líneas.
            labels: pasos.map(p => horizontal && stage.clientWidth < 300 ? p.etiqueta.split(' ') : p.etiqueta),
            datasets: [{
                data: pasos.map(p => [p.desde, p.hasta]),
                backgroundColor: pasos.map(colorPaso),
                borderRadius: 6, borderSkipped: false, maxBarThickness: horizontal ? 28 : 74,
                datalabels: {
                    // Chart.js normaliza las barras flotantes: 'end' es siempre el borde superior
                    // (o el derecho, en horizontal).
                    anchor: 'end', align: 'end',
                    offset: horizontal ? 4 : 2, clamp: true, clip: false,
                    color: colors.text, font: { size: 11, weight: '700' },
                    formatter: (value, ctx) => {
                        const p = pasos[ctx.dataIndex];
                        const texto = ccCompactMoney(p.monto);
                        return p.tipo === 'costo' ? '−' + texto : texto;
                    }
                }
            }]
        },
        options: {
            responsive: true, maintainAspectRatio: false, animation: false,
            indexAxis: horizontal ? 'y' : 'x',
            layout: { padding: horizontal ? { right: 66 } : { top: 26 } },
            plugins: {
                legend: { display: false },
                tooltip: {
                    callbacks: {
                        title: items => pasos[items[0].dataIndex].etiqueta,
                        label: item => {
                            const p = pasos[item.dataIndex];
                            const fila = erReport.filas.find(f => f.clave === p.clave);
                            return `${p.tipo === 'costo' ? '− ' : ''}${erMoney(p.monto)} (${erPct(fila?.porcentaje)} de ventas)`;
                        }
                    }
                }
            },
            scales: horizontal ? { x: ejeValores, y: ejeCategorias } : { x: ejeCategorias, y: ejeValores }
        }
    });

    // Distribución de cada sol vendido
    const dist = erReport.distribucion;
    const colorDist = d => d.clave === 'utilidad_neta' ? green : d.color;
    const neta = erReport.kpis.utilidadNeta;
    const centro = document.getElementById('er-dist-center');
    centro.replaceChildren();
    const centroValor = document.createElement('strong');
    centroValor.textContent = `S/ ${(Math.abs(neta.porcentaje) / 100).toFixed(2)}`;
    const centroTexto = document.createElement('span');
    centroTexto.textContent = erReport.perdida ? 'de pérdida por cada sol' : 'de utilidad por cada sol';
    centro.classList.toggle('is-loss', erReport.perdida);
    centro.append(centroValor, centroTexto);
    document.getElementById('er-dist-sub').textContent = erReport.perdida
        ? 'Los costos y gastos superan a las ventas netas'
        : 'Distribución de las ventas netas entre costos, gastos y utilidad';
    erCharts.dist = new Chart(document.getElementById('er-chart-dist'), {
        type: 'doughnut',
        data: {
            labels: dist.map(d => d.etiqueta),
            datasets: [{
                data: dist.map(d => Math.max(Number(d.porcentaje) || 0, 0)),
                backgroundColor: dist.map(colorDist),
                borderColor: css.getPropertyValue('--card-bg').trim() || '#fff', borderWidth: 3, hoverOffset: 6,
                datalabels: {
                    display: ctx => ctx.dataset.data[ctx.dataIndex] >= 6,
                    color: '#ffffff', font: { size: 11, weight: '700' },
                    formatter: value => `${Number(value).toFixed(1)}%`
                }
            }]
        },
        options: {
            responsive: true, maintainAspectRatio: false, animation: false, cutout: '64%',
            plugins: {
                legend: { display: false },
                tooltip: { callbacks: { label: item => `${dist[item.dataIndex].etiqueta}: ${erPct(dist[item.dataIndex].porcentaje)} · ${erMoney(dist[item.dataIndex].monto)}` } }
            }
        }
    });
    const legend = document.getElementById('er-dist-legend');
    legend.replaceChildren(...dist.map(d => {
        const li = document.createElement('li');
        const dot = document.createElement('span');
        dot.className = 'er-legend-dot';
        dot.style.background = colorDist(d);
        const name = document.createElement('span');
        name.className = 'er-legend-name';
        name.textContent = d.etiqueta;
        const value = document.createElement('strong');
        value.textContent = erPct(d.porcentaje);
        li.append(dot, name, value);
        return li;
    }));
}

async function erExportar(formato, btn) {
    if (!erAplicados) { alert('Genere primero el estado de resultados.'); return; }
    const formatoValido = formato === 'pdf' ? 'pdf' : 'excel';
    const original = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = `<i class="fas fa-spinner fa-spin"></i> Generando ${formatoValido === 'pdf' ? 'PDF' : 'Excel'}...`;
    try {
        const response = await fetch(`/api/reports/estado-resultados/export/${formatoValido}`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(erAplicados)
        });
        if (!response.ok) {
            const error = await response.json().catch(() => ({}));
            throw new Error(error.message || 'No se pudo generar el archivo');
        }
        const blob = await response.blob();
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        const match = (response.headers.get('Content-Disposition') || '').match(/filename="?([^";]+)"?/i);
        link.download = match?.[1] || `Estado_Resultados.${formatoValido === 'pdf' ? 'pdf' : 'xlsx'}`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(link.href);
    } catch (error) {
        console.error('Error exportando estado de resultados:', error);
        alert(error.message || 'Error al exportar');
    } finally {
        btn.disabled = false;
        btn.innerHTML = original;
    }
}

// ==========================================
//  ESTADOS RESULTADOS: INGRESOS VS EGRESOS
//  Datos: sp_Balance_Calculo_anterior (vía /api/reports/ingresos-egresos).
//  La agrupación se calcula aquí con IveAgrupacion (/js/ive-agrupacion.js), el mismo
//  código que usa el servidor para Excel y PDF.
// ==========================================
const IVE = {
    init: false, seq: 0,
    data: null,          // respuesta del servidor (líneas base, esquemas, catálogo)
    aplicados: null,     // filtros con los que se generó
    seleccion: 'automatica', // 'original' | 'automatica' | 'esquema:<id>' | 'borrador'
    borrador: null,      // { id, version, nombre, reglas, ignoradas } en edición
    sucio: false,
    deshacer: [],
    gruposExtra: [],     // grupos nuevos aún vacíos (solo en pantalla)
    abiertos: new Set(),
    resultado: null,
    tab: 'sugerencias',
    charts: { balanza: null, top: null },
    menuAncla: null,
    respaldoLocal: null, // borrador recuperado de localStorage, pendiente de restaurar
    respaldoTimer: null
};
const IVE_ORIGEN = { CAJA: 'Caja', BANCO: 'Banco' };

function iveColores() {
    const oscuro = document.documentElement.getAttribute('data-theme') === 'dark';
    return { CAJA: oscuro ? '#F59E0B' : '#D97706', BANCO: oscuro ? '#5585E8' : '#2F5FC4' };
}

function iveEl(tag, clase, texto) {
    const el = document.createElement(tag);
    if (clase) el.className = clase;
    if (texto !== undefined && texto !== null) el.textContent = texto;
    return el;
}

function ivePill(origen) {
    return iveEl('span', `ive-pill ive-pill-${origen === 'CAJA' ? 'caja' : 'banco'}`, IVE_ORIGEN[origen]);
}

function ivePills(origenes) {
    const cont = iveEl('span', 'ive-pills');
    ['CAJA', 'BANCO'].filter(o => (origenes || []).includes(o)).forEach(o => cont.appendChild(ivePill(o)));
    return cont;
}

function iveBoton(clase, html, onClick, titulo) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = clase;
    b.innerHTML = html; // solo íconos y textos fijos del código
    if (titulo) { b.title = titulo; b.setAttribute('aria-label', titulo); }
    b.addEventListener('click', onClick);
    return b;
}

// ---------- Inicialización y filtros ----------
async function inicializarIngresosEgresos() {
    if (!IVE.init) {
        IVE.init = true;
        const hoy = new Date();
        const base = new Date(hoy.getFullYear(), hoy.getMonth() - 1, 1);
        const mes = document.getElementById('ive-mes');
        ER_MESES.forEach((nombre, i) => mes.add(new Option(nombre, String(i + 1))));
        const anio = document.getElementById('ive-anio');
        for (let a = hoy.getFullYear(); a >= ER_ANIO_MINIMO; a--) anio.add(new Option(String(a), String(a)));
        mes.value = String(base.getMonth() + 1);
        anio.value = String(base.getFullYear());
        const limitar = () => {
            Array.from(mes.options).forEach(o => { o.disabled = Number(anio.value) === hoy.getFullYear() && Number(o.value) > hoy.getMonth() + 1; });
            if (mes.selectedOptions[0]?.disabled) mes.value = String(hoy.getMonth() + 1);
        };
        anio.addEventListener('change', limitar);
        limitar();
        ['ive-empresa', 'ive-mes', 'ive-anio'].forEach(id => document.getElementById(id).addEventListener('change', iveMarcarPendiente));
        document.getElementById('ive-agrupacion').addEventListener('change', iveCambiarAgrupacion);
        document.getElementById('ive-buscar').addEventListener('input', () => iveRenderTabla());
        document.getElementById('ive-orden').addEventListener('change', () => iveRenderTabla());
        document.getElementById('ive-esquema-nombre').addEventListener('input', () => {
            if (!IVE.borrador) return;
            IVE.borrador.nombre = document.getElementById('ive-esquema-nombre').value;
            iveMarcarSucio();
        });
        try {
            const response = await fetch('/api/empresas-permitidas');
            if (response.ok) {
                const empresas = await response.json();
                (empresas || []).filter(e => e.tabla200_numero !== null && e.tabla200_numero !== undefined)
                    .sort((a, b) => Number(a.tabla200_numero) - Number(b.tabla200_numero))
                    .forEach(e => document.getElementById('ive-empresa').add(new Option(e.nombre_visible || e.nombre_ventas, String(e.tabla200_numero))));
            }
        } catch (error) {
            console.error('No se pudieron cargar las empresas de Ingresos VS Egresos:', error);
        }
        new MutationObserver(() => { if (IVE.resultado) iveRenderCharts(); })
            .observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
        let resizeTimer = null;
        window.addEventListener('resize', () => {
            clearTimeout(resizeTimer);
            resizeTimer = setTimeout(() => {
                if (IVE.resultado && document.getElementById('view-ingresos-egresos').style.display !== 'none') iveRenderCharts();
            }, 200);
        });
        window.addEventListener('beforeunload', event => {
            if (IVE.sucio) { event.preventDefault(); event.returnValue = ''; }
        });
        document.addEventListener('keydown', iveTeclado);
        document.addEventListener('click', event => {
            const menu = document.getElementById('ive-menu');
            // Un ítem que abre un submenú (Mover a…, Unir con…) ya fue retirado del DOM cuando el
            // clic llega aquí: no es un clic "fuera", y cerrar ahora ocultaría el submenú recién abierto.
            if (!event.target.isConnected) return;
            if (!menu.hidden && !menu.contains(event.target) && event.target !== IVE.menuAncla && !IVE.menuAncla?.contains(event.target)) iveCerrarMenu();
        });
    }
    if (!IVE.data && document.getElementById('ive-empresa').value) await iveGenerar();
    else if (!document.getElementById('ive-empresa').value) iveEstado('info', 'fa-building', 'Sin empresas asignadas', 'Solicite al administrador que le asigne una empresa.');
}

// Al salir de la vista se cierra el panel; el borrador se conserva en memoria.
function iveAlSalirDeVista() {
    if (!IVE.init) return;
    iveCerrarMenu();
    const drawer = document.getElementById('ive-drawer');
    if (!drawer.hidden) iveCerrarPanel();
}

function iveFiltros() {
    return {
        empresa: document.getElementById('ive-empresa').value,
        mes: Number(document.getElementById('ive-mes').value),
        anio: Number(document.getElementById('ive-anio').value)
    };
}

function iveMarcarPendiente() {
    if (!IVE.aplicados) return;
    const f = iveFiltros();
    const cambio = f.empresa !== IVE.aplicados.empresa || f.mes !== IVE.aplicados.mes || f.anio !== IVE.aplicados.anio;
    document.getElementById('ive-btn-generar').classList.toggle('er-pending', cambio);
}

function iveEstado(tono, icono, titulo, detalle = '') {
    const box = document.getElementById('ive-status');
    box.replaceChildren();
    if (!tono) { box.hidden = true; return; }
    box.className = `er-status er-status-${tono}`;
    const texto = document.createElement('div');
    texto.appendChild(iveEl('strong', '', titulo));
    if (detalle) texto.appendChild(iveEl('p', '', detalle));
    box.append(erIcono(icono, tono === 'loading' ? 'fa-spin' : ''), texto);
    box.hidden = false;
}

async function iveGenerar() {
    const f = iveFiltros();
    if (!f.empresa) { alert('Seleccione una empresa.'); return; }
    const cambiaEmpresa = IVE.aplicados && IVE.aplicados.empresa !== f.empresa;
    if (cambiaEmpresa && IVE.sucio && !confirm('Tiene cambios sin guardar en la agrupación de otra empresa. ¿Desea descartarlos?')) return;
    if (cambiaEmpresa && IVE.sucio) iveBorrarBorradorLocal(IVE.aplicados.empresa);
    const empresaNombre = document.getElementById('ive-empresa').selectedOptions[0]?.textContent || '';
    const periodo = `${ER_MESES[f.mes - 1]} ${f.anio}`;
    const btn = document.getElementById('ive-btn-generar');
    const original = btn.innerHTML;
    const sequence = ++IVE.seq;
    btn.disabled = true;
    btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Generando...';
    ['ive-btn-excel', 'ive-btn-pdf', 'ive-btn-personalizar'].forEach(id => { document.getElementById(id).disabled = true; });
    document.getElementById('ive-hero-empresa').textContent = empresaNombre;
    document.getElementById('ive-hero-periodo').textContent = periodo;
    iveEstado('loading', 'fa-circle-notch', 'Calculando ingresos y egresos…', `${empresaNombre} · ${periodo}`);
    try {
        const response = await fetch('/api/reports/ingresos-egresos', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(f)
        });
        const data = await response.json().catch(() => ({}));
        if (sequence !== IVE.seq) return;
        if (!response.ok) {
            const error = new Error(data.message || 'No se pudo generar el reporte.');
            error.status = response.status;
            throw error;
        }
        const primeraVez = !IVE.aplicados || cambiaEmpresa;
        IVE.data = data;
        IVE.aplicados = f;
        if (primeraVez) {
            // Al abrir una empresa se aplica su esquema predeterminado (si lo hay).
            IVE.borrador = null; IVE.sucio = false; IVE.deshacer = []; IVE.gruposExtra = []; IVE.abiertos = new Set();
            const pred = data.esquemas.find(e => e.predeterminado);
            IVE.seleccion = pred ? `esquema:${pred.id}` : 'automatica';
            IVE.respaldoLocal = iveLeerBorradorLocal(); // cambios que no llegaron al servidor
        } else if (IVE.seleccion.startsWith('esquema:') && !iveEsquema(Number(IVE.seleccion.split(':')[1]))) {
            IVE.seleccion = 'automatica';
        }
        iveEstado(null);
        if (data.vacio) iveEstado('empty', 'fa-receipt', 'Sin movimientos en el período', `${empresaNombre} no registra ingresos ni egresos en ${periodo}.`);
        document.getElementById('ive-content').hidden = Boolean(data.vacio);
        iveRender();
        // Los ingresos (normalmente un solo grupo: Venta) se muestran abiertos al cargar.
        if (primeraVez && IVE.resultado) { IVE.resultado.ingresos.grupos.forEach(g => IVE.abiertos.add(`ingresos|${g.clave}`)); iveRenderTabla(); }
        ['ive-btn-excel', 'ive-btn-pdf', 'ive-btn-personalizar'].forEach(id => { document.getElementById(id).disabled = Boolean(data.vacio); });
    } catch (error) {
        if (sequence !== IVE.seq) return;
        IVE.data = null; IVE.resultado = null;
        document.getElementById('ive-content').hidden = true;
        document.getElementById('ive-hero-badge').hidden = true;
        iveCerrarPanel();
        if (error.status === 403) iveEstado('error', 'fa-lock', 'Acceso restringido', error.message);
        else if (error.status === 503) iveEstado('warning', 'fa-hourglass-half', 'Reporte ocupado', error.message);
        else iveEstado('error', 'fa-triangle-exclamation', 'No se pudo generar el reporte', error.message || 'Intente nuevamente.');
    } finally {
        if (sequence === IVE.seq) {
            btn.disabled = false;
            btn.innerHTML = original;
            btn.classList.remove('er-pending');
        }
    }
}

// ---------- Agrupación activa ----------
function iveEsquema(id) {
    return (IVE.data?.esquemas || []).find(e => e.id === id) || null;
}

function iveConfig() {
    if (IVE.borrador) return { modo: 'esquema', reglas: IVE.borrador.reglas, ignoradas: IVE.borrador.ignoradas, nombre: IVE.borrador.nombre };
    if (IVE.seleccion.startsWith('esquema:')) {
        const e = iveEsquema(Number(IVE.seleccion.split(':')[1]));
        if (e) return { modo: 'esquema', reglas: e.reglas, ignoradas: e.ignoradas, nombre: e.nombre };
    }
    return { modo: IVE.seleccion === 'original' ? 'original' : 'automatica', reglas: [], ignoradas: [] };
}

function iveNombreAgrupacion() {
    const cfg = iveConfig();
    if (cfg.modo === 'original') return 'Original del ERP';
    if (cfg.modo === 'automatica') return 'Automática (Caja + Banco)';
    const nombre = (cfg.nombre || '').trim() || 'Nuevo esquema';
    return IVE.sucio ? `${nombre} (sin guardar)` : nombre;
}

function iveRenderSelector() {
    const select = document.getElementById('ive-agrupacion');
    select.replaceChildren();
    select.add(new Option('Automática (Caja + Banco)', 'automatica'));
    select.add(new Option('Original del ERP', 'original'));
    const esquemas = IVE.data?.esquemas || [];
    if (esquemas.length) {
        const grupo = document.createElement('optgroup');
        grupo.label = 'Esquemas guardados';
        esquemas.forEach(e => grupo.appendChild(new Option(`${e.predeterminado ? '★ ' : ''}${e.nombre}`, `esquema:${e.id}`)));
        select.appendChild(grupo);
    }
    // Un borrador nuevo, o un esquema con cambios, aparece como opción propia ("✎ … (sin guardar)").
    const enBorrador = IVE.borrador && (IVE.sucio || !IVE.borrador.id);
    if (enBorrador) select.add(new Option(`✎ ${(IVE.borrador.nombre || '').trim() || 'Nuevo esquema'} (sin guardar)`, 'borrador'));
    select.value = enBorrador ? 'borrador' : IVE.borrador ? `esquema:${IVE.borrador.id}` : IVE.seleccion;
    select.disabled = !IVE.data;
}

function iveCambiarAgrupacion(event) {
    const valor = event.target.value;
    if (valor === 'borrador') return;
    if (IVE.sucio && !confirm('Tiene cambios sin guardar en la agrupación. ¿Desea descartarlos?')) { iveRenderSelector(); return; }
    if (IVE.sucio) iveBorrarBorradorLocal();
    IVE.borrador = null; IVE.sucio = false; IVE.deshacer = []; IVE.gruposExtra = [];
    IVE.seleccion = valor;
    iveCerrarPanel();
    iveRender();
}

// ---------- Render principal ----------
function iveRender() {
    if (!IVE.data) return;
    const cfg = iveConfig();
    IVE.resultado = IveAgrupacion.aplicarAgrupacion(IVE.data.lineas, cfg);
    const k = IVE.resultado.kpis;
    document.getElementById('ive-hero-empresa').textContent = IVE.data.filtros.empresa;
    document.getElementById('ive-hero-periodo').textContent = IVE.data.filtros.periodo;
    document.getElementById('ive-hero-agrupacion').textContent = iveNombreAgrupacion();
    const badge = document.getElementById('ive-hero-badge');
    badge.replaceChildren();
    badge.className = 'er-hero-badge ' + (k.superavit ? 'is-profit' : 'is-loss');
    badge.append(erIcono(k.superavit ? 'fa-arrow-trend-up' : 'fa-arrow-trend-down'),
        iveEl('span', '', k.superavit ? 'Superávit' : 'Déficit'),
        iveEl('strong', '', k.cobertura == null ? '—' : `${erPct(k.cobertura)} cobertura`));
    badge.title = 'Cobertura = Ingresos ÷ Egresos';
    badge.hidden = Boolean(IVE.data.vacio);
    iveRenderSelector();
    if (IVE.data.vacio) return;
    iveRenderVS();
    iveRenderAvisos();
    iveRenderCharts();
    iveRenderTabla();
    if (!document.getElementById('ive-drawer').hidden) iveRenderPanel();
}

function iveRenderVS() {
    const k = IVE.resultado.kpis;
    const tarjeta = (titulo, icono, tono, datos) => {
        const card = iveEl('article', `ive-vs-card ive-vs-${tono}`);
        const head = iveEl('div', 'ive-vs-head');
        head.append(iveEl('span', 'ive-vs-icon'), iveEl('span', 'ive-vs-label', titulo));
        head.firstChild.appendChild(erIcono(icono));
        card.append(head, iveEl('strong', 'ive-vs-total', erMoney(datos.total)));
        const lista = iveEl('ul', 'ive-vs-split');
        ['CAJA', 'BANCO'].forEach(origen => {
            const monto = origen === 'CAJA' ? datos.caja : datos.banco;
            const li = iveEl('li');
            li.append(ivePill(origen), iveEl('span', 'ive-vs-monto', erMoney(monto)),
                iveEl('span', 'ive-vs-pct', datos.total ? erPct(monto / datos.total * 100) : '—'));
            lista.appendChild(li);
        });
        const barra = iveEl('div', 'ive-vs-bar');
        barra.setAttribute('aria-hidden', 'true');
        ['CAJA', 'BANCO'].forEach(origen => {
            const monto = origen === 'CAJA' ? datos.caja : datos.banco;
            const seg = iveEl('span', `ive-seg-${origen === 'CAJA' ? 'caja' : 'banco'}`);
            seg.style.width = `${datos.total > 0 ? Math.max(0, monto / datos.total * 100) : 0}%`;
            barra.appendChild(seg);
        });
        card.append(lista, barra);
        return card;
    };
    const centro = iveEl('article', `ive-vs-center ${k.superavit ? 'is-profit' : 'is-loss'}`);
    const vs = iveEl('span', 'ive-vs-badge', 'VS');
    vs.setAttribute('aria-hidden', 'true');
    const res = iveEl('div', 'ive-vs-result');
    res.append(iveEl('span', 'ive-vs-label', k.superavit ? 'Superávit' : 'Déficit'),
        iveEl('strong', '', `${k.resultado < 0 ? '−' : ''}${erMoney(Math.abs(k.resultado))}`),
        iveEl('small', '', k.cobertura == null ? 'Sin egresos en el período' : `Ingresos cubren el ${erPct(k.cobertura)} de los egresos`));
    const netos = iveEl('ul', 'ive-vs-netos');
    [['CAJA', k.netoCaja], ['BANCO', k.netoBanco]].forEach(([origen, neto]) => {
        const li = iveEl('li');
        li.append(ivePill(origen), iveEl('span', '', `Neto ${neto < 0 ? '−' : ''}${erMoney(Math.abs(neto))}`));
        netos.appendChild(li);
    });
    res.appendChild(netos);
    centro.append(vs, res);
    document.getElementById('ive-vs').replaceChildren(
        tarjeta('Ingresos', 'fa-arrow-down-long', 'in', k.ingresos), centro, tarjeta('Egresos', 'fa-arrow-up-long', 'out', k.egresos));
}

function iveRenderAvisos() {
    const cont = document.getElementById('ive-avisos');
    cont.replaceChildren();
    const r = IVE.resultado;
    const aviso = (clase, icono, texto, accion, onClick) => {
        const div = iveEl('div', `ive-aviso ${clase}`);
        div.append(erIcono(icono), iveEl('span', '', texto));
        if (accion) div.appendChild(iveBoton('ive-btn-link', accion, onClick));
        cont.appendChild(div);
    };
    if (IVE.respaldoLocal && !IVE.sucio) {
        const r = IVE.respaldoLocal;
        const fecha = new Date(r.fecha);
        const cuando = Number.isNaN(fecha.getTime()) ? '' : ` del ${fecha.toLocaleString('es-PE', { dateStyle: 'short', timeStyle: 'short' })}`;
        aviso('is-draft', 'fa-clock-rotate-left',
            `Hay cambios sin guardar en «${(r.borrador.nombre || '').trim() || 'Nuevo esquema'}»${cuando}, recuperados de este equipo.`,
            '<i class="fas fa-rotate-left"></i> Restaurar', iveRestaurarBorradorLocal);
        cont.lastElementChild.appendChild(iveBoton('ive-btn-link', 'Descartar', iveDescartarBorradorLocal));
    }
    if (IVE.sucio) aviso('is-draft', 'fa-pen-to-square', `Está viendo cambios sin guardar en «${(IVE.borrador.nombre || 'Nuevo esquema').trim() || 'Nuevo esquema'}».`, '<i class="fas fa-floppy-disk"></i> Guardar', () => { iveAbrirPanel(); iveGuardar(); });
    if (r.modo !== 'original' && r.pendientesBancarios > 0) {
        aviso('is-pending', 'fa-building-columns', `${r.pendientesBancarios} razones bancarias siguen en «CtaBancos», sin una categoría equivalente.`, '<i class="fas fa-wand-magic-sparkles"></i> Ver sugerencias', () => iveAbrirPanel('sugerencias'));
    }
    if (r.modo === 'original') aviso('is-info', 'fa-circle-info', 'Vista original del ERP: Caja y Banco se muestran por separado, como en el sistema.', null);
}

// ---------- Gráficas ----------
function iveRenderCharts() {
    if (typeof Chart === 'undefined' || !IVE.resultado) return;
    IVE.charts.balanza?.destroy();
    IVE.charts.top?.destroy();
    const colors = cbChartColors();
    const col = iveColores();
    const k = IVE.resultado.kpis;
    const ejeMonto = { stacked: true, beginAtZero: true, grid: { color: colors.grid }, ticks: { color: colors.text, maxTicksLimit: 5, callback: v => ccCompactMoney(v) } };
    const ejeNombre = { stacked: true, grid: { display: false }, ticks: { color: colors.text, autoSkip: false } };
    const etiquetaSeg = {
        color: '#fff', font: { size: 11, weight: '700' }, clip: true,
        display: ctx => { const v = ctx.dataset.data[ctx.dataIndex]; const max = Math.max(k.ingresos.total, k.egresos.total, 1); return v / max > 0.14; },
        formatter: v => ccCompactMoney(v)
    };
    IVE.charts.balanza = new Chart(document.getElementById('ive-chart-balanza'), {
        type: 'bar',
        data: {
            labels: ['Ingresos', 'Egresos'],
            datasets: ['CAJA', 'BANCO'].map(o => ({
                label: IVE_ORIGEN[o], backgroundColor: col[o], borderRadius: 4, borderSkipped: false, maxBarThickness: 46,
                data: [o === 'CAJA' ? k.ingresos.caja : k.ingresos.banco, o === 'CAJA' ? k.egresos.caja : k.egresos.banco],
                datalabels: etiquetaSeg
            }))
        },
        options: {
            responsive: true, maintainAspectRatio: false, animation: false, indexAxis: 'y',
            plugins: {
                legend: { position: 'bottom', labels: { color: colors.text, boxWidth: 12 } },
                tooltip: { callbacks: { label: item => `${item.dataset.label}: ${erMoney(item.raw)}`, footer: items => `Total: ${erMoney(items[0].dataIndex === 0 ? k.ingresos.total : k.egresos.total)}` } }
            },
            scales: { x: ejeMonto, y: ejeNombre }
        }
    });

    const grupos = IVE.resultado.egresos.grupos;
    const top = grupos.slice(0, 10).map(g => ({ etiqueta: g.grupo + (g.origen ? ` (${IVE_ORIGEN[g.origen]})` : ''), caja: g.caja, banco: g.banco, total: g.total }));
    const resto = grupos.slice(10);
    if (resto.length) top.push({ etiqueta: `Otros (${resto.length})`, caja: resto.reduce((s, g) => s + g.caja, 0), banco: resto.reduce((s, g) => s + g.banco, 0), total: resto.reduce((s, g) => s + g.total, 0) });
    const stage = document.getElementById('ive-top-stage');
    stage.style.height = `${Math.max(220, 48 + top.length * 30)}px`;
    const angosto = stage.clientWidth < 420;
    IVE.charts.top = new Chart(document.getElementById('ive-chart-top'), {
        type: 'bar',
        data: {
            labels: top.map(t => angosto && t.etiqueta.length > 16 ? `${t.etiqueta.slice(0, 15)}…` : t.etiqueta),
            datasets: ['CAJA', 'BANCO'].map((o, i) => ({
                label: IVE_ORIGEN[o], backgroundColor: col[o], borderRadius: 3, borderSkipped: false, maxBarThickness: 20,
                data: top.map(t => o === 'CAJA' ? t.caja : t.banco),
                datalabels: i === 1 ? {
                    anchor: 'end', align: 'end', offset: 4, clip: false, color: colors.text, font: { size: 10, weight: '700' },
                    formatter: (v, ctx) => ccCompactMoney(top[ctx.dataIndex].total)
                } : { display: false }
            }))
        },
        options: {
            responsive: true, maintainAspectRatio: false, animation: false, indexAxis: 'y',
            layout: { padding: { right: 52 } },
            plugins: {
                legend: { position: 'bottom', labels: { color: colors.text, boxWidth: 12 } },
                tooltip: { callbacks: { title: items => top[items[0].dataIndex].etiqueta, label: item => `${item.dataset.label}: ${erMoney(item.raw)}`, footer: items => `Total: ${erMoney(top[items[0].dataIndex].total)}` } }
            },
            scales: { x: { ...ejeMonto, grace: '8%' }, y: { ...ejeNombre, ticks: { ...ejeNombre.ticks, font: { size: angosto ? 10 : 11 } } } }
        }
    });
    document.getElementById('ive-top-sub').textContent = `Principales grupos de egreso por origen · ${iveNombreAgrupacion()}`;
}

// ---------- Tabla ----------
function iveTextoProcedencia(c) {
    return c.procedencias.map(p => `${IVE_ORIGEN[p.origen]} · ${p.categoria} › ${p.razon}: ${erMoney(p.importe)}`).join('\n');
}

// En la tabla los montos van sin "S/": el encabezado de cada columna ya indica la moneda.
function iveNumero(valor) {
    const n = Number(valor || 0);
    return `${n < 0 ? '−' : ''}${Math.abs(n).toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function iveCeldaMonto(valor, fuerte) {
    const td = iveEl('td', 'ive-amount' + (valor ? '' : ' is-zero'), valor ? iveNumero(valor) : '—');
    if (fuerte) td.classList.add('is-strong');
    return td;
}

function iveCeldaPct(pct) {
    const td = iveEl('td', 'ive-pct');
    const wrap = iveEl('div', 'er-pct-cell');
    const bar = iveEl('span', 'er-pct-bar');
    const fill = iveEl('span');
    fill.style.width = `${Math.min(100, Math.max(0, pct))}%`;
    bar.appendChild(fill);
    wrap.append(bar, iveEl('span', '', erPct(pct)));
    td.appendChild(wrap);
    return td;
}

function iveOrdenar(lista, campo) {
    const orden = document.getElementById('ive-orden').value;
    return orden === 'az' ? [...lista].sort((a, b) => String(a[campo]).localeCompare(String(b[campo]), 'es')) : lista;
}

function iveRenderTabla() {
    if (!IVE.resultado) return;
    const tbody = document.getElementById('ive-tbody');
    tbody.replaceChildren();
    const busqueda = IveAgrupacion.normalizar(document.getElementById('ive-buscar').value);
    const r = IVE.resultado;
    const editable = r.modo !== 'original';
    const seccion = (titulo, clave, datos, tono) => {
        const head = iveEl('tr', `ive-row-section is-${tono}`);
        const th = iveEl('th', '', titulo);
        th.colSpan = 6; th.scope = 'rowgroup';
        head.appendChild(th);
        tbody.appendChild(head);
        let visibles = 0;
        iveOrdenar(datos.grupos, 'grupo').forEach(g => {
            const coincideGrupo = !busqueda || IveAgrupacion.normalizar(g.grupo).includes(busqueda);
            const conceptos = iveOrdenar(g.conceptos, 'concepto').filter(c => coincideGrupo || IveAgrupacion.normalizar(c.concepto).includes(busqueda));
            if (!conceptos.length) return;
            visibles++;
            const id = `${clave}|${g.clave}`;
            const abierto = IVE.abiertos.has(id) || Boolean(busqueda);
            const tr = iveEl('tr', 'ive-row-group' + (g.reasignado ? ' is-reassigned' : ''));
            const tdNombre = iveEl('td', 'ive-name');
            const toggle = iveBoton('ive-toggle', `<i class="fas fa-chevron-right" aria-hidden="true"></i>`, () => {
                if (IVE.abiertos.has(id)) IVE.abiertos.delete(id); else IVE.abiertos.add(id);
                iveRenderTabla();
            });
            toggle.setAttribute('aria-expanded', String(abierto));
            toggle.appendChild(iveEl('span', 'ive-group-name', g.grupo));
            toggle.appendChild(iveEl('span', 'ive-group-count', `${g.conceptos.length}`));
            tdNombre.appendChild(toggle);
            const origenesGrupo = g.origen ? [g.origen] : [...new Set(g.conceptos.flatMap(c => c.origenes))];
            tdNombre.appendChild(ivePills(origenesGrupo)).classList.add('ive-pills-inline');
            if (clave === 'egresos' && editable && (g.categorias.length > 1 || g.reasignado)) {
                const nota = iveEl('span', 'ive-group-note', `Reúne: ${g.categorias.join(', ')}`);
                tdNombre.appendChild(nota);
            }
            const origenes = g.origen ? [g.origen] : [...new Set(g.conceptos.flatMap(c => c.origenes))];
            const tdOrigen = iveEl('td', 'ive-origin');
            tdOrigen.appendChild(ivePills(origenes));
            tr.append(tdNombre, tdOrigen, iveCeldaMonto(g.caja, true), iveCeldaMonto(g.banco, true), iveCeldaMonto(g.total, true), iveCeldaPct(g.pct));
            tbody.appendChild(tr);
            if (!abierto) return;
            conceptos.forEach(c => {
                const fila = iveEl('tr', 'ive-row-concept' + (c.reasignado ? ' is-reassigned' : ''));
                const td = iveEl('td', 'ive-name');
                const nombre = iveEl('span', 'ive-concept-name');
                if (c.reasignado) {
                    const icono = erIcono('fa-share', 'ive-reassigned-icon');
                    nombre.appendChild(icono);
                }
                nombre.appendChild(document.createTextNode(c.concepto));
                nombre.title = `Viene de:\n${iveTextoProcedencia(c)}`;
                td.appendChild(nombre);
                if (clave === 'egresos' && editable) {
                    td.appendChild(iveBoton('ive-row-action', '<i class="fas fa-ellipsis"></i>', event => iveMenuConcepto(event.currentTarget, g, c), `Mover o unir «${c.concepto}»`));
                }
                td.appendChild(ivePills(c.origenes)).classList.add('ive-pills-inline');
                const tdO = iveEl('td', 'ive-origin');
                tdO.appendChild(ivePills(c.origenes));
                fila.append(td, tdO, iveCeldaMonto(c.caja), iveCeldaMonto(c.banco), iveCeldaMonto(c.total), iveCeldaPct(c.pctGrupo));
                fila.lastChild.title = `${erPct(c.pctGrupo)} del grupo · ${erPct(c.pct)} de la sección`;
                tbody.appendChild(fila);
            });
        });
        if (!visibles) {
            const vacio = iveEl('tr', 'ive-row-empty');
            const td = iveEl('td', '', busqueda ? 'Sin coincidencias en esta sección.' : 'Sin movimientos.');
            td.colSpan = 6;
            vacio.appendChild(td);
            tbody.appendChild(vacio);
        }
        const total = iveEl('tr', `ive-row-total is-${tono}`);
        total.append(iveEl('td', 'ive-name', `Total ${titulo.toLowerCase()}`), iveEl('td'), iveCeldaMonto(datos.caja, true), iveCeldaMonto(datos.banco, true), iveCeldaMonto(datos.total, true), iveEl('td'));
        tbody.appendChild(total);
    };
    seccion('Ingresos', 'ingresos', r.ingresos, 'in');
    seccion('Egresos', 'egresos', r.egresos, 'out');
    const k = r.kpis;
    const fin = iveEl('tr', `ive-row-result ${k.superavit ? 'is-profit' : 'is-loss'}`);
    const signo = iveNumero;
    fin.append(iveEl('td', 'ive-name', `Resultado (${k.superavit ? 'superávit' : 'déficit'})`), iveEl('td'),
        iveEl('td', 'ive-amount', signo(k.netoCaja)), iveEl('td', 'ive-amount', signo(k.netoBanco)), iveEl('td', 'ive-amount', signo(k.resultado)),
        iveEl('td', 'ive-amount', k.cobertura == null ? '' : `${erPct(k.cobertura)} cob.`));
    tbody.appendChild(fin);
    const todos = [...r.ingresos.grupos.map(g => `ingresos|${g.clave}`), ...r.egresos.grupos.map(g => `egresos|${g.clave}`)];
    const expandido = todos.length && todos.every(id => IVE.abiertos.has(id));
    const btn = document.getElementById('ive-btn-expandir');
    btn.querySelector('span').textContent = expandido ? 'Contraer todo' : 'Expandir todo';
    btn.dataset.expandido = expandido ? '1' : '0';
}

function iveExpandirTodo() {
    const r = IVE.resultado;
    if (!r) return;
    const btn = document.getElementById('ive-btn-expandir');
    if (btn.dataset.expandido === '1') IVE.abiertos.clear();
    else [...r.ingresos.grupos.map(g => `ingresos|${g.clave}`), ...r.egresos.grupos.map(g => `egresos|${g.clave}`)].forEach(id => IVE.abiertos.add(id));
    iveRenderTabla();
}

// ---------- Edición (borrador, deshacer, aviso) ----------
function iveIniciarBorrador() {
    if (IVE.borrador) return;
    IVE.respaldoLocal = null; // empezar a editar reemplaza el respaldo que no se restauró
    const cfg = iveConfig();
    const esquema = IVE.seleccion.startsWith('esquema:') ? iveEsquema(Number(IVE.seleccion.split(':')[1])) : null;
    IVE.borrador = esquema
        ? { id: esquema.id, version: esquema.version, nombre: esquema.nombre, reglas: [...esquema.reglas], ignoradas: [...esquema.ignoradas] }
        : { id: null, version: null, nombre: '', reglas: [], ignoradas: [] };
    // Desde la vista original se parte de la automática: la personalización une Caja y Banco.
    if (cfg.modo === 'original') IVE.seleccion = 'automatica';
    IVE.deshacer = [];
}

function iveAplicarCambio(nuevasReglas, mensaje, nuevasIgnoradas) {
    iveIniciarBorrador();
    IVE.deshacer.push({ reglas: IVE.borrador.reglas, ignoradas: IVE.borrador.ignoradas });
    if (IVE.deshacer.length > 50) IVE.deshacer.shift();
    try {
        const cfg = IveAgrupacion.validarConfiguracion({ reglas: nuevasReglas, ignoradas: nuevasIgnoradas || IVE.borrador.ignoradas });
        IVE.borrador.reglas = cfg.reglas;
        IVE.borrador.ignoradas = cfg.ignoradas;
    } catch (error) {
        IVE.deshacer.pop();
        alert(error.message);
        return;
    }
    IVE.sucio = true;
    iveProgramarBorradorLocal();
    iveRender();
    if (mensaje) iveToast(mensaje, true);
}

function iveMarcarSucio() {
    IVE.sucio = true;
    iveProgramarBorradorLocal();
    document.getElementById('ive-dirty').hidden = false;
    document.getElementById('ive-hero-agrupacion').textContent = iveNombreAgrupacion();
    iveRenderSelector();
    iveRenderAvisos();
}

function iveDeshacer() {
    const previo = IVE.deshacer.pop();
    if (!previo || !IVE.borrador) return;
    IVE.borrador.reglas = previo.reglas;
    IVE.borrador.ignoradas = previo.ignoradas;
    IVE.sucio = true;
    iveProgramarBorradorLocal();
    iveRender();
    iveToast('Cambio deshecho', false);
}

function iveToast(mensaje, conDeshacer) {
    const toast = document.getElementById('ive-toast');
    toast.replaceChildren(erIcono('fa-check'), iveEl('span', '', mensaje));
    if (conDeshacer) toast.appendChild(iveBoton('ive-btn-link', 'Deshacer', () => { iveDeshacer(); toast.hidden = true; }));
    toast.hidden = false;
    clearTimeout(IVE.toastTimer);
    IVE.toastTimer = setTimeout(() => { toast.hidden = true; }, 5000);
}

function iveTeclado(event) {
    if (document.getElementById('view-ingresos-egresos').style.display === 'none') return;
    if (event.key === 'Escape') {
        if (!document.getElementById('ive-menu').hidden) { iveCerrarMenu(); event.stopPropagation(); return; }
        if (!document.getElementById('ive-drawer').hidden) iveCerrarPanel();
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z' && !document.getElementById('ive-drawer').hidden
        && !['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) {
        event.preventDefault();
        iveDeshacer();
    }
}

// ---------- Panel ----------
function iveAbrirPanel(tab) {
    if (!IVE.data || IVE.data.vacio) return;
    if (IVE.resultado?.modo === 'original' && !IVE.borrador) { IVE.seleccion = 'automatica'; }
    iveIniciarBorrador();
    if (tab) IVE.tab = tab;
    const drawer = document.getElementById('ive-drawer');
    drawer.hidden = false;
    document.getElementById('ive-backdrop').hidden = false;
    document.getElementById('view-ingresos-egresos').classList.add('ive-editing');
    iveRender();
    iveRenderPanel();
    document.getElementById('ive-drawer-title').focus();
}

function iveCerrarPanel() {
    document.getElementById('ive-drawer').hidden = true;
    document.getElementById('ive-backdrop').hidden = true;
    document.getElementById('view-ingresos-egresos').classList.remove('ive-editing');
    iveCerrarMenu();
    // Un borrador sin cambios vuelve a ser el esquema (o la vista) de origen.
    if (IVE.borrador && !IVE.sucio) {
        IVE.seleccion = IVE.borrador.id ? `esquema:${IVE.borrador.id}` : IVE.seleccion;
        IVE.borrador = null;
        if (IVE.data && !IVE.data.vacio) iveRender();
    }
    setTimeout(() => { if (IVE.resultado) iveRenderCharts(); }, 0);
}

function iveTab(tab) {
    IVE.tab = tab;
    iveRenderPanel();
}

function iveRenderPanel() {
    if (!IVE.borrador || !IVE.resultado) return;
    const b = IVE.borrador;
    const nombre = document.getElementById('ive-esquema-nombre');
    if (document.activeElement !== nombre) nombre.value = b.nombre || '';
    document.getElementById('ive-dirty').hidden = !IVE.sucio;
    const disponibles = IVE.data.esquemasDisponibles;
    const guardar = document.getElementById('ive-btn-guardar');
    guardar.disabled = !disponibles || (!IVE.sucio && Boolean(b.id));
    guardar.title = disponibles ? '' : 'Falta ejecutar sql/setup_ingresos_egresos.sql en la base de datos';
    document.getElementById('ive-btn-guardar-como').disabled = !disponibles;
    document.getElementById('ive-btn-deshacer').disabled = !IVE.deshacer.length;
    const esquema = b.id ? iveEsquema(b.id) : null;
    const pred = document.getElementById('ive-btn-predeterminado');
    pred.hidden = !esquema || !IVE.data.puedeMarcarPredeterminado;
    if (esquema) pred.innerHTML = esquema.predeterminado ? '<i class="fas fa-star"></i> Quitar predeterminado' : '<i class="far fa-star"></i> Hacer predeterminado';
    document.getElementById('ive-btn-eliminar').hidden = !esquema;
    const meta = document.getElementById('ive-esquema-meta');
    if (!disponibles) meta.textContent = 'Para guardar esquemas falta ejecutar sql/setup_ingresos_egresos.sql. Puede personalizar y exportar igualmente.';
    else if (esquema) meta.textContent = `Compartido con los usuarios de ${IVE.data.filtros.empresa}. ${esquema.actualizadoPor ? `Última edición: ${esquema.actualizadoPor}` : `Creado por ${esquema.creadoPor || '—'}`}${esquema.predeterminado ? ' · ★ Predeterminado' : ''}`;
    else meta.textContent = `Nuevo esquema: al guardarlo quedará disponible para todos los usuarios de ${IVE.data.filtros.empresa}.`;

    const k = IVE.resultado.kpis;
    const garantia = document.getElementById('ive-garantia');
    garantia.replaceChildren(erIcono('fa-shield-halved'), iveEl('span', '', `Totales intactos: Ingresos ${erMoney(k.ingresos.total)} · Egresos ${erMoney(k.egresos.total)}. Agrupar no cambia ningún monto.`));

    const sugerencias = IveAgrupacion.sugerir(IVE.data.lineas, b, IVE.data.catalogo);
    document.getElementById('ive-count-sugerencias').textContent = sugerencias.length;
    document.getElementById('ive-count-grupos').textContent = IVE.resultado.egresos.grupos.length;
    document.getElementById('ive-count-reglas').textContent = b.reglas.length;
    ['sugerencias', 'grupos', 'reglas'].forEach(t => {
        const tabBtn = document.getElementById(`ive-tab-${t}`);
        tabBtn.setAttribute('aria-selected', String(IVE.tab === t));
        tabBtn.tabIndex = IVE.tab === t ? 0 : -1;
        document.getElementById(`ive-panel-${t}`).hidden = IVE.tab !== t;
    });
    if (IVE.tab === 'sugerencias') iveRenderSugerencias(sugerencias);
    else if (IVE.tab === 'grupos') iveRenderGrupos();
    else iveRenderReglas();
}

function iveVacio(icono, titulo, texto) {
    const div = iveEl('div', 'ive-empty');
    div.append(erIcono(icono), iveEl('strong', '', titulo), iveEl('p', '', texto));
    return div;
}

function iveRenderSugerencias(sugerencias) {
    const panel = document.getElementById('ive-panel-sugerencias');
    panel.replaceChildren();
    if (!sugerencias.length) {
        panel.appendChild(iveVacio('fa-circle-check', 'Sin sugerencias pendientes', 'Todas las equivalencias detectadas ya fueron aceptadas o ignoradas. Puede seguir afinando en la pestaña Grupos.'));
        return;
    }
    const intro = iveEl('div', 'ive-panel-intro');
    intro.appendChild(iveEl('p', '', 'El sistema detectó razones que parecen pertenecer a otro grupo. Acepte las que correspondan.'));
    intro.appendChild(iveBoton('btn-save ive-btn-sm', `<i class="fas fa-check-double"></i> Aceptar todas (${sugerencias.length})`, () => {
        iveAplicarCambio([...IVE.borrador.reglas, ...sugerencias.map(s => s.regla)], `${sugerencias.length} sugerencias aceptadas`);
    }));
    panel.appendChild(intro);
    const lista = iveEl('ul', 'ive-sug-list');
    sugerencias.forEach(s => {
        const li = iveEl('li', 'ive-sug' + (s.bancaria ? ' is-bank' : ''));
        const desde = iveEl('div', 'ive-sug-from');
        desde.append(ivePills(s.origenes), iveEl('span', 'ive-sug-path', `${s.categoria} › ${s.razon}`), iveEl('span', 'ive-sug-amount', erMoney(s.importe)));
        const hacia = iveEl('div', 'ive-sug-to');
        hacia.append(erIcono('fa-arrow-right-long'), iveEl('strong', '', s.grupo));
        if (s.fusion) hacia.appendChild(iveEl('span', 'ive-sug-merge', `› se une con «${s.concepto}»`));
        const motivo = iveEl('p', 'ive-sug-reason', s.motivo);
        const acciones = iveEl('div', 'ive-sug-actions');
        acciones.append(
            iveBoton('btn-save ive-btn-sm', '<i class="fas fa-check"></i> Aceptar', () => iveAplicarCambio([...IVE.borrador.reglas, s.regla], `«${s.razon}» movido a ${s.grupo}`)),
            iveBoton('ive-btn-ghost ive-btn-sm', 'Ignorar', () => iveAplicarCambio(IVE.borrador.reglas, `Sugerencia ignorada`, [...IVE.borrador.ignoradas, s.id])),
            iveBoton('ive-btn-ghost ive-btn-sm', 'Otro destino…', event => {
                const proc = IVE.data.lineas.filter(l => l.seccion === 'EGRESO' && `${l.catKey}|${l.razKey}` === s.id).map(l => ({ categoria: l.categoria, razon: l.razon }));
                iveMenuDestino(event.currentTarget, `Mover «${s.razon}» a…`, null, destino => iveAplicarCambio(IveAgrupacion.moverProcedencias(IVE.borrador.reglas, proc, destino, null), `«${s.razon}» movido a ${destino}`));
            })
        );
        li.append(desde, hacia, motivo, acciones);
        lista.appendChild(li);
    });
    panel.appendChild(lista);
}

function iveRenderGrupos() {
    const panel = document.getElementById('ive-panel-grupos');
    const filtroPrevio = panel.querySelector('#ive-grupos-buscar')?.value || '';
    panel.replaceChildren();
    const herramientas = iveEl('div', 'ive-panel-intro');
    const buscar = document.createElement('input');
    buscar.type = 'search'; buscar.id = 'ive-grupos-buscar'; buscar.placeholder = 'Filtrar grupos o conceptos'; buscar.value = filtroPrevio;
    buscar.setAttribute('aria-label', 'Filtrar grupos o conceptos');
    buscar.addEventListener('input', () => iveFiltrarGrupos(buscar.value));
    herramientas.append(buscar, iveBoton('ive-btn-ghost ive-btn-sm', '<i class="fas fa-plus"></i> Nuevo grupo', () => {
        const nombre = (prompt('Nombre del nuevo grupo (ej. Planilla, Impuestos):') || '').trim().slice(0, 60);
        if (!nombre) return;
        if (!IVE.gruposExtra.some(g => IveAgrupacion.normalizar(g) === IveAgrupacion.normalizar(nombre))) IVE.gruposExtra.push(nombre);
        iveRenderGrupos();
        iveToast(`Grupo «${nombre}» creado. Mueva o arrastre conceptos hacia él.`, false);
    }));
    panel.appendChild(herramientas);
    panel.appendChild(iveEl('p', 'ive-hint', 'Arrastre un concepto a otro grupo, o use ⋯ para moverlo o unirlo con otro concepto.'));
    const grupos = IVE.resultado.egresos.grupos;
    const claves = new Set(grupos.map(g => g.clave));
    const extras = IVE.gruposExtra.filter(n => !claves.has(IveAgrupacion.normalizar(n)));
    const lista = iveEl('div', 'ive-group-list');
    extras.forEach(nombre => lista.appendChild(iveTarjetaGrupo({ clave: IveAgrupacion.normalizar(nombre), grupo: nombre, total: 0, conceptos: [], categorias: [], extra: true })));
    grupos.forEach(g => lista.appendChild(iveTarjetaGrupo(g)));
    panel.appendChild(lista);
    if (filtroPrevio) iveFiltrarGrupos(filtroPrevio);
}

function iveFiltrarGrupos(texto) {
    const q = IveAgrupacion.normalizar(texto);
    document.querySelectorAll('#ive-panel-grupos .ive-gcard').forEach(card => {
        const chips = card.querySelectorAll('.ive-chip');
        const coincideGrupo = !q || IveAgrupacion.normalizar(card.dataset.nombre).includes(q);
        let alguno = false;
        chips.forEach(chip => {
            const ok = coincideGrupo || IveAgrupacion.normalizar(chip.dataset.nombre).includes(q);
            chip.hidden = !ok;
            alguno = alguno || ok;
        });
        card.hidden = !(coincideGrupo || alguno);
    });
}

function iveBuscarConcepto(grupoClave, conceptoClave) {
    const g = IVE.resultado.egresos.grupos.find(x => x.clave === grupoClave);
    return g ? { g, c: g.conceptos.find(x => x.clave === conceptoClave) } : null;
}

function iveTarjetaGrupo(g) {
    const card = iveEl('section', 'ive-gcard' + (g.extra ? ' is-new' : ''));
    card.dataset.nombre = g.grupo;
    const head = iveEl('div', 'ive-gcard-head');
    const titulo = iveEl('div', 'ive-gcard-title');
    titulo.append(iveEl('strong', '', g.grupo), iveEl('span', '', g.extra ? 'Grupo nuevo' : `${erMoney(g.total)} · ${g.conceptos.length} conceptos`));
    head.appendChild(titulo);
    if (!g.extra) head.appendChild(iveBoton('ive-icon-btn', '<i class="fas fa-ellipsis-vertical"></i>', event => iveMenuGrupo(event.currentTarget, g), `Opciones del grupo «${g.grupo}»`));
    card.appendChild(head);
    if (!g.extra && (g.categorias.length > 1 || g.reasignado)) card.appendChild(iveEl('p', 'ive-gcard-note', `Categorías del ERP: ${g.categorias.join(', ')}`));
    const chips = iveEl('div', 'ive-chips');
    if (!g.conceptos.length) chips.appendChild(iveEl('p', 'ive-drop-hint', 'Arrastre conceptos aquí o use «Mover a…» en un concepto.'));
    g.conceptos.forEach(c => {
        const chip = iveEl('div', 'ive-chip' + (c.reasignado ? ' is-reassigned' : ''));
        chip.draggable = true;
        chip.dataset.nombre = c.concepto;
        chip.title = `Viene de:\n${iveTextoProcedencia(c)}`;
        chip.addEventListener('dragstart', event => {
            event.dataTransfer.setData('text/plain', JSON.stringify({ g: g.clave, c: c.clave }));
            event.dataTransfer.effectAllowed = 'move';
            chip.classList.add('is-dragging');
        });
        chip.addEventListener('dragend', () => chip.classList.remove('is-dragging'));
        const nombre = iveEl('span', 'ive-chip-name');
        if (c.reasignado) nombre.appendChild(erIcono('fa-share', 'ive-reassigned-icon'));
        nombre.appendChild(document.createTextNode(c.concepto));
        chip.append(nombre, ivePills(c.origenes), iveEl('span', 'ive-chip-amount', ccCompactMoney(c.total)),
            iveBoton('ive-chip-btn', '<i class="fas fa-ellipsis"></i>', event => iveMenuConcepto(event.currentTarget, g, c), `Mover o unir «${c.concepto}»`));
        chips.appendChild(chip);
    });
    card.appendChild(chips);
    card.addEventListener('dragover', event => { event.preventDefault(); card.classList.add('is-drop'); });
    card.addEventListener('dragleave', event => { if (!card.contains(event.relatedTarget)) card.classList.remove('is-drop'); });
    card.addEventListener('drop', event => {
        event.preventDefault();
        card.classList.remove('is-drop');
        let datos = null;
        try { datos = JSON.parse(event.dataTransfer.getData('text/plain')); } catch (_) { return; }
        if (!datos || datos.g === g.clave) return;
        const origen = iveBuscarConcepto(datos.g, datos.c);
        if (!origen?.c) return;
        iveAplicarCambio(IveAgrupacion.moverProcedencias(IVE.borrador.reglas, origen.c.procedencias, g.grupo, null), `«${origen.c.concepto}» movido a ${g.grupo}`);
    });
    return card;
}

function iveRenderReglas() {
    const panel = document.getElementById('ive-panel-reglas');
    panel.replaceChildren();
    const b = IVE.borrador;
    if (!b.reglas.length && !b.ignoradas.length) {
        panel.appendChild(iveVacio('fa-list-check', 'Todavía no hay reglas', 'Cada vez que acepta una sugerencia o mueve un concepto se crea una regla. Las reglas se aplican a cualquier mes.'));
        return;
    }
    if (b.reglas.length) {
        const intro = iveEl('div', 'ive-panel-intro');
        intro.appendChild(iveEl('p', '', 'Así se reagrupan los egresos. Una regla sobre una razón tiene prioridad sobre la de su categoría completa.'));
        intro.appendChild(iveBoton('ive-btn-ghost ive-btn-sm ive-btn-danger', '<i class="fas fa-rotate"></i> Quitar todas', () => {
            if (confirm('¿Quitar todas las reglas del esquema? Podrá deshacerlo.')) iveAplicarCambio([], 'Reglas quitadas');
        }));
        panel.appendChild(intro);
        const lista = iveEl('ul', 'ive-rule-list');
        b.reglas.forEach((regla, i) => {
            const d = IveAgrupacion.describirRegla(regla);
            const li = iveEl('li', 'ive-rule');
            const texto = iveEl('div', 'ive-rule-text');
            texto.append(iveEl('span', 'ive-rule-origin', d.origen), iveEl('span', 'ive-rule-from', d.desde), erIcono('fa-arrow-right-long'), iveEl('strong', '', d.hacia));
            if (!IveAgrupacion.reglaAplicaA(regla, IVE.data.lineas)) texto.appendChild(iveEl('span', 'ive-rule-idle', 'sin movimientos este mes'));
            li.append(texto, iveBoton('ive-icon-btn', '<i class="far fa-trash-can"></i>', () => {
                iveAplicarCambio(b.reglas.filter((_, j) => j !== i), 'Regla eliminada');
            }, `Eliminar regla ${d.texto}`));
            lista.appendChild(li);
        });
        panel.appendChild(lista);
    }
    if (b.ignoradas.length) {
        panel.appendChild(iveEl('h4', 'ive-subtitle', `Sugerencias ignoradas (${b.ignoradas.length})`));
        const lista = iveEl('ul', 'ive-rule-list');
        b.ignoradas.forEach(id => {
            const [cat, raz] = id.split('|');
            const linea = IVE.data.lineas.find(l => l.catKey === cat && l.razKey === raz);
            const li = iveEl('li', 'ive-rule');
            li.append(iveEl('span', 'ive-rule-from', linea ? `${linea.categoria} › ${linea.razon}` : `${cat} › ${raz}`),
                iveBoton('ive-btn-ghost ive-btn-sm', 'Volver a sugerir', () => iveAplicarCambio(b.reglas, 'Sugerencia restaurada', b.ignoradas.filter(x => x !== id))));
            lista.appendChild(li);
        });
        panel.appendChild(lista);
    }
}

// ---------- Menús "Mover a…" / "Unir con…" ----------
function iveCerrarMenu() {
    const menu = document.getElementById('ive-menu');
    if (menu.hidden) return;
    menu.hidden = true;
    menu.replaceChildren();
    const ancla = IVE.menuAncla;
    IVE.menuAncla = null;
    if (ancla && document.body.contains(ancla)) ancla.focus();
}

function iveAbrirMenu(ancla, titulo, construir) {
    const menu = document.getElementById('ive-menu');
    const mismo = !menu.hidden && IVE.menuAncla === ancla;
    iveCerrarMenu();
    if (mismo) return;
    IVE.menuAncla = ancla;
    menu.replaceChildren(iveEl('div', 'ive-menu-title', titulo));
    construir(menu);
    menu.hidden = false;
    const rect = ancla.getBoundingClientRect();
    const ancho = Math.min(320, window.innerWidth - 16);
    menu.style.width = `${ancho}px`;
    menu.style.left = `${Math.max(8, Math.min(rect.right - ancho, window.innerWidth - ancho - 8))}px`;
    const alto = menu.offsetHeight;
    const abajo = rect.bottom + 6;
    menu.style.top = `${abajo + alto > window.innerHeight - 8 ? Math.max(8, rect.top - alto - 6) : abajo}px`;
    (menu.querySelector('input') || menu.querySelector('button'))?.focus();
}

function iveMenuItem(menu, html, onClick, clase = '') {
    const b = iveBoton(`ive-menu-item ${clase}`, html, () => { iveCerrarMenu(); onClick(); });
    menu.appendChild(b);
    return b;
}

// Lista de destinos con buscador: grupos del mes, grupos nuevos y categorías del catálogo del ERP.
function iveMenuDestino(ancla, titulo, grupoActual, alElegir) {
    iveAbrirMenu(ancla, titulo, menu => {
        const input = document.createElement('input');
        input.type = 'search'; input.placeholder = 'Buscar o escribir un grupo nuevo';
        input.setAttribute('aria-label', 'Buscar grupo destino');
        const lista = iveEl('div', 'ive-menu-list');
        menu.append(input, lista);
        const presentes = IVE.resultado.egresos.grupos.map(g => g.grupo);
        const nombres = [...IVE.gruposExtra, ...presentes];
        const vistos = new Set(nombres.map(n => IveAgrupacion.normalizar(n)));
        const catalogo = (IVE.data.catalogo || []).filter(n => {
            const k = IveAgrupacion.normalizar(n);
            if (vistos.has(k)) return false;
            vistos.add(k);
            return true;
        });
        const pintar = () => {
            const q = IveAgrupacion.normalizar(input.value);
            lista.replaceChildren();
            const agregar = (nombre, sub) => {
                if (grupoActual && IveAgrupacion.normalizar(nombre) === grupoActual) return;
                if (q && !IveAgrupacion.normalizar(nombre).includes(q)) return;
                const b = iveBoton('ive-menu-item', '', () => { iveCerrarMenu(); alElegir(nombre); });
                b.append(iveEl('span', '', nombre));
                if (sub) b.appendChild(iveEl('small', '', sub));
                lista.appendChild(b);
            };
            nombres.forEach(n => agregar(n, IVE.gruposExtra.includes(n) ? 'nuevo' : ''));
            catalogo.forEach(n => agregar(n, 'categoría del ERP'));
            const texto = input.value.trim().slice(0, 60);
            if (texto && !vistos.has(IveAgrupacion.normalizar(texto)) && !nombres.some(n => IveAgrupacion.normalizar(n) === IveAgrupacion.normalizar(texto))) {
                const b = iveBoton('ive-menu-item is-create', '', () => {
                    iveCerrarMenu();
                    IVE.gruposExtra.push(texto);
                    alElegir(texto);
                });
                b.append(erIcono('fa-plus'), iveEl('span', '', `Crear grupo «${texto}»`));
                lista.appendChild(b);
            }
            if (!lista.children.length) lista.appendChild(iveEl('p', 'ive-menu-empty', 'Escriba un nombre para crear un grupo nuevo.'));
        };
        input.addEventListener('input', pintar);
        input.addEventListener('keydown', event => {
            if (event.key === 'Enter') { event.preventDefault(); lista.querySelector('button')?.click(); }
            if (event.key === 'ArrowDown') { event.preventDefault(); lista.querySelector('button')?.focus(); }
        });
        lista.addEventListener('keydown', event => {
            const items = [...lista.querySelectorAll('button')];
            const i = items.indexOf(document.activeElement);
            if (event.key === 'ArrowDown') { event.preventDefault(); items[Math.min(i + 1, items.length - 1)]?.focus(); }
            if (event.key === 'ArrowUp') { event.preventDefault(); if (i <= 0) input.focus(); else items[i - 1].focus(); }
        });
        pintar();
    });
}

function iveMenuConcepto(ancla, g, c) {
    iveAbrirMenu(ancla, `«${c.concepto}» · ${erMoney(c.total)}`, menu => {
        iveMenuItem(menu, '<i class="fas fa-arrow-right-arrow-left"></i> Mover a otro grupo…', () => {
            iveMenuDestino(ancla, `Mover «${c.concepto}» a…`, g.clave, destino =>
                iveAplicarCambio(IveAgrupacion.moverProcedencias(IVE.borrador?.reglas || iveConfig().reglas, c.procedencias, destino, null), `«${c.concepto}» movido a ${destino}`));
        });
        iveMenuItem(menu, '<i class="fas fa-object-group"></i> Unir con otro concepto…', () => iveMenuUnir(ancla, g, c));
        if (c.reasignado) {
            iveMenuItem(menu, '<i class="fas fa-rotate-left"></i> Restablecer a su categoría original', () =>
                iveAplicarCambio(IveAgrupacion.restablecerProcedencias(IVE.borrador?.reglas || iveConfig().reglas, c.procedencias), `«${c.concepto}» restablecido`));
        }
        const proc = iveEl('div', 'ive-menu-proc');
        proc.appendChild(iveEl('small', '', 'Procedencia en el ERP'));
        c.procedencias.forEach(p => {
            const fila = iveEl('div', 'ive-menu-proc-row');
            fila.append(ivePill(p.origen), iveEl('span', '', `${p.categoria} › ${p.razon}`), iveEl('span', 'ive-menu-proc-amount', erMoney(p.importe)));
            proc.appendChild(fila);
        });
        menu.appendChild(proc);
    });
}

function iveMenuUnir(ancla, g, c) {
    iveAbrirMenu(ancla, `Unir «${c.concepto}» con…`, menu => {
        const input = document.createElement('input');
        input.type = 'search'; input.placeholder = 'Buscar concepto';
        input.setAttribute('aria-label', 'Buscar concepto destino');
        const lista = iveEl('div', 'ive-menu-list');
        menu.append(input, lista);
        const pintar = () => {
            const q = IveAgrupacion.normalizar(input.value);
            lista.replaceChildren();
            // Primero los conceptos del mismo grupo, luego los del resto.
            const grupos = [g, ...IVE.resultado.egresos.grupos.filter(x => x.clave !== g.clave)];
            grupos.forEach(grupo => grupo.conceptos.forEach(destino => {
                if (grupo.clave === g.clave && destino.clave === c.clave) return;
                if (q && !IveAgrupacion.normalizar(`${grupo.grupo} ${destino.concepto}`).includes(q)) return;
                const b = iveBoton('ive-menu-item', '', () => {
                    iveCerrarMenu();
                    iveAplicarCambio(IveAgrupacion.moverProcedencias(IVE.borrador?.reglas || iveConfig().reglas, c.procedencias, grupo.grupo, destino.concepto),
                        `«${c.concepto}» unido con ${grupo.grupo} › ${destino.concepto}`);
                });
                b.append(iveEl('span', '', destino.concepto), iveEl('small', '', grupo.grupo));
                lista.appendChild(b);
            }));
            if (!lista.children.length) lista.appendChild(iveEl('p', 'ive-menu-empty', 'Sin coincidencias.'));
        };
        input.addEventListener('input', pintar);
        pintar();
    });
}

function iveMenuGrupo(ancla, g) {
    iveAbrirMenu(ancla, `Grupo «${g.grupo}»`, menu => {
        iveMenuItem(menu, '<i class="fas fa-i-cursor"></i> Renombrar grupo…', () => {
            const nombre = (prompt(`Nuevo nombre para «${g.grupo}»:`, g.grupo) || '').trim().slice(0, 60);
            if (!nombre || nombre === g.grupo) return;
            iveAplicarCambio(IveAgrupacion.renombrarGrupo(IVE.borrador.reglas, g, nombre), `Grupo renombrado a ${nombre}`);
        });
        g.categorias.forEach(categoria => {
            iveMenuItem(menu, `<i class="fas fa-folder-tree"></i> Mover toda la categoría «${escapeHtmlCfg(categoria)}» a…`, () => {
                iveMenuDestino(ancla, `Mover la categoría «${categoria}» a…`, g.clave, destino =>
                    iveAplicarCambio(IveAgrupacion.moverCategoria(IVE.borrador.reglas, categoria, destino), `Categoría ${categoria} movida a ${destino}`));
            });
        });
    });
}

// ---------- Guardar, eliminar, predeterminado ----------
async function iveFetchJson(url, opciones, reintentarSesion = true) {
    // El borrador se copia en este equipo antes de enviarlo: si la sesión se perdió, no se pierde el trabajo.
    iveGuardarBorradorLocal();
    const response = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...opciones });
    const data = await response.json().catch(() => ({}));
    if (response.status === 401 && reintentarSesion) {
        if (await pedirReingreso()) return iveFetchJson(url, opciones, false);
        const e = new Error('Su sesión expiró y no se guardó nada en el servidor. Sus cambios quedaron guardados en este equipo: '
            + 'cuando vuelva a iniciar sesión y genere el reporte de esta empresa podrá recuperarlos.');
        e.status = 401;
        throw e;
    }
    if (!response.ok) { const e = new Error(data.message || 'No se pudo completar la operación'); e.status = response.status; throw e; }
    return data;
}

// ---------- Respaldo local del borrador (localStorage) ----------
function iveClaveBorradorLocal(empresa = IVE.aplicados?.empresa) {
    if (!USUARIO_ACTUAL?.usuario || empresa === undefined || empresa === null || empresa === '') return null;
    return `ive-borrador:${USUARIO_ACTUAL.usuario}:${empresa}`;
}

function iveGuardarBorradorLocal() {
    clearTimeout(IVE.respaldoTimer);
    const clave = iveClaveBorradorLocal();
    if (!clave || !IVE.borrador || !IVE.sucio) return;
    try {
        localStorage.setItem(clave, JSON.stringify({ borrador: IVE.borrador, fecha: new Date().toISOString() }));
    } catch (error) {
        console.warn('No se pudo guardar el borrador en este equipo', error);
    }
}

function iveProgramarBorradorLocal() {
    clearTimeout(IVE.respaldoTimer);
    IVE.respaldoTimer = setTimeout(iveGuardarBorradorLocal, 800);
}

function iveBorrarBorradorLocal(empresa) {
    clearTimeout(IVE.respaldoTimer);
    IVE.respaldoLocal = null;
    const clave = iveClaveBorradorLocal(empresa);
    if (!clave) return;
    try { localStorage.removeItem(clave); } catch { /* sin acceso a localStorage */ }
}

function iveLeerBorradorLocal() {
    const clave = iveClaveBorradorLocal();
    if (!clave) return null;
    try {
        const r = JSON.parse(localStorage.getItem(clave) || 'null');
        if (!r?.borrador || !Array.isArray(r.borrador.reglas)) return null;
        return r;
    } catch {
        return null;
    }
}

function iveRestaurarBorradorLocal() {
    const r = IVE.respaldoLocal;
    if (!r) return;
    IVE.respaldoLocal = null;
    const b = r.borrador;
    const esquema = b.id ? iveEsquema(b.id) : null;
    // Si el esquema se eliminó mientras tanto, el borrador vuelve como esquema nuevo.
    IVE.borrador = {
        id: esquema ? b.id : null, version: esquema ? b.version : null, nombre: b.nombre || '',
        reglas: [...b.reglas], ignoradas: Array.isArray(b.ignoradas) ? [...b.ignoradas] : []
    };
    IVE.sucio = true;
    IVE.deshacer = [];
    iveRender();
    iveToast('Borrador recuperado. Revíselo y presione Guardar.', false);
}

function iveDescartarBorradorLocal() {
    if (!confirm('¿Descartar los cambios guardados en este equipo?')) return;
    iveBorrarBorradorLocal();
    iveRenderAvisos();
}

async function iveRecargarEsquemas() {
    const data = await iveFetchJson(`/api/reports/ingresos-egresos/esquemas?empresa=${encodeURIComponent(IVE.aplicados.empresa)}`, { method: 'GET' });
    IVE.data.esquemas = data.esquemas;
    IVE.data.esquemasDisponibles = data.esquemasDisponibles;
}

function iveTrasGuardar(esquema, mensaje) {
    const lista = IVE.data.esquemas.filter(e => e.id !== esquema.id);
    lista.push(esquema);
    IVE.data.esquemas = lista.sort((a, b) => (b.predeterminado - a.predeterminado) || a.nombre.localeCompare(b.nombre, 'es'));
    IVE.seleccion = `esquema:${esquema.id}`;
    IVE.borrador = { id: esquema.id, version: esquema.version, nombre: esquema.nombre, reglas: [...esquema.reglas], ignoradas: [...esquema.ignoradas] };
    IVE.sucio = false;
    IVE.deshacer = [];
    iveBorrarBorradorLocal();
    iveRender();
    iveToast(mensaje, false);
}

async function iveGuardar() {
    const b = IVE.borrador;
    if (!b) return;
    if (!b.id) return iveGuardarComo(true);
    const btn = document.getElementById('ive-btn-guardar');
    btn.disabled = true;
    try {
        const esquema = await iveFetchJson(`/api/reports/ingresos-egresos/esquemas/${b.id}`, {
            method: 'PUT', body: JSON.stringify({ nombre: b.nombre, reglas: b.reglas, ignoradas: b.ignoradas, version: b.version })
        });
        iveTrasGuardar(esquema, `Esquema «${esquema.nombre}» guardado`);
    } catch (error) {
        alert(error.message);
        if (error.status === 404) { await iveRecargarEsquemas().catch(() => {}); b.id = null; b.version = null; iveRender(); }
    } finally {
        iveRenderPanel();
    }
}

async function iveGuardarComo(esNuevo = false) {
    const b = IVE.borrador;
    if (!b) return;
    const sugerido = esNuevo ? (b.nombre || '').trim() : `${(b.nombre || 'Esquema').trim()} (copia)`;
    let nombre = sugerido;
    if (!esNuevo || !nombre) nombre = (prompt('Nombre del esquema (visible para todos los usuarios de la empresa):', sugerido || 'Vista gerencia') || '').trim();
    if (!nombre) { document.getElementById('ive-esquema-nombre').focus(); return; }
    try {
        const esquema = await iveFetchJson('/api/reports/ingresos-egresos/esquemas', {
            method: 'POST', body: JSON.stringify({ empresa: IVE.aplicados.empresa, nombre: nombre.slice(0, 60), reglas: b.reglas, ignoradas: b.ignoradas })
        });
        iveTrasGuardar(esquema, `Esquema «${esquema.nombre}» creado`);
    } catch (error) {
        alert(error.message);
    }
}

function iveDescartar() {
    const b = IVE.borrador;
    if (!b) return;
    if (IVE.sucio && !confirm('¿Descartar los cambios sin guardar?')) return;
    const esquema = b.id ? iveEsquema(b.id) : null;
    iveBorrarBorradorLocal();
    IVE.sucio = false;
    IVE.deshacer = [];
    IVE.gruposExtra = [];
    if (esquema) {
        IVE.borrador = { id: esquema.id, version: esquema.version, nombre: esquema.nombre, reglas: [...esquema.reglas], ignoradas: [...esquema.ignoradas] };
        iveRender();
    } else {
        IVE.borrador = null;
        iveCerrarPanel();
        iveRender();
    }
}

async function iveEliminarEsquema() {
    const b = IVE.borrador;
    if (!b?.id) return;
    if (!confirm(`¿Eliminar el esquema «${b.nombre}»? Dejará de estar disponible para todos los usuarios de la empresa.`)) return;
    try {
        await iveFetchJson(`/api/reports/ingresos-egresos/esquemas/${b.id}`, { method: 'DELETE' });
        IVE.data.esquemas = IVE.data.esquemas.filter(e => e.id !== b.id);
        IVE.borrador = null; IVE.sucio = false; IVE.deshacer = [];
        iveBorrarBorradorLocal();
        IVE.seleccion = 'automatica';
        iveCerrarPanel();
        iveRender();
        iveToast('Esquema eliminado', false);
    } catch (error) {
        alert(error.message);
    }
}

async function iveMarcarPredeterminado() {
    const b = IVE.borrador;
    const esquema = b?.id ? iveEsquema(b.id) : null;
    if (!esquema) return;
    try {
        const data = await iveFetchJson(`/api/reports/ingresos-egresos/esquemas/${esquema.id}/predeterminado`, {
            method: 'PUT', body: JSON.stringify({ valor: !esquema.predeterminado })
        });
        IVE.data.esquemas = data.esquemas;
        iveRender();
        iveToast(esquema.predeterminado ? 'Ya no es el predeterminado' : `«${esquema.nombre}» se abrirá por defecto`, false);
    } catch (error) {
        alert(error.message);
    }
}

// ---------- Exportación ----------
async function iveExportar(formato, btn) {
    if (!IVE.aplicados || !IVE.data) { alert('Genere primero el reporte.'); return; }
    const formatoValido = formato === 'pdf' ? 'pdf' : 'excel';
    const cfg = iveConfig();
    const cuerpo = { ...IVE.aplicados, modo: cfg.modo };
    if (cfg.modo === 'esquema') Object.assign(cuerpo, { reglas: cfg.reglas, ignoradas: cfg.ignoradas, nombre: (cfg.nombre || '').trim() || 'Nuevo esquema', sinGuardar: IVE.sucio });
    const original = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = `<i class="fas fa-spinner fa-spin"></i> Generando ${formatoValido === 'pdf' ? 'PDF' : 'Excel'}...`;
    try {
        const response = await fetch(`/api/reports/ingresos-egresos/export/${formatoValido}`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo)
        });
        if (!response.ok) {
            const error = await response.json().catch(() => ({}));
            throw new Error(error.message || 'No se pudo generar el archivo');
        }
        const blob = await response.blob();
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        const match = (response.headers.get('Content-Disposition') || '').match(/filename="?([^";]+)"?/i);
        link.download = match?.[1] || `Ingresos_vs_Egresos.${formatoValido === 'pdf' ? 'pdf' : 'xlsx'}`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(link.href);
    } catch (error) {
        console.error('Error exportando ingresos vs egresos:', error);
        alert(error.message || 'Error al exportar');
    } finally {
        btn.disabled = false;
        btn.innerHTML = original;
    }
}
