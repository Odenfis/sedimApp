# Proyecto sediApp — Registro de Progreso

> Este documento revisa el stack y la composición tecnológica del proyecto y se actualizará
> progresivamente conforme el proyecto crezca. Cada mejora o cambio se registrará en el
> historial (sección 6) y se reflejará en las secciones 2 a 5 cuando corresponda.

---

## 1. Descripción del proyecto

Sistema web de gestión empresarial (`sediApp`) orientado a las operaciones de un grupo
de restaurantes (Cocineria, Mar Picante, Abruzzo). Centraliza el **control de equipos**,
el **cambio de precios** con lógica de impuestos (IGV/IGVV), las **operaciones de almacén**
(productos), los **reportes** contables/operativos y módulos de **auditoría** y **recetas**.

Es un backend Node.js/Express que expone una API REST conectada a una base de datos
**Azure SQL**, servida junto a un frontend estático (HTML + JavaScript vanilla) alojado
en la carpeta `public/`.

---

## 2. Stack tecnológico

| Capa | Tecnología | Versión | Notas |
|------|-----------|---------|-------|
| Backend | Node.js | — | No dependencias de sistema |
| Framework HTTP | Express | ^5.2.1 | API REST, CommonJS |
| Sesiones | `express-session` | ^1.18.2 | Sesiones en Azure SQL (`Sesiones_Web`, store propio `lib/mssql-session-store.js`), `rolling: true`, 8 h de inactividad |
| Hash de contraseñas | `bcryptjs` | ^3.0.3 | Login y creación de usuarios |
| Base de datos | Azure SQL (SQL Server) | — | Cliente `mssql` ^12.2.0 |
| Exportación Excel | `exceljs` | ^3.4.0 | Reportes `.xlsx` |
| Exportación PDF | `pdfkit` | ^0.20.2 | Reportes PDF paginados en backend |
| Gráficas de exportación | `pureimage` | ^0.4.20 | PNG reutilizable en Excel y PDF |
| Variables de entorno | `dotenv` | ^17.2.3 | Config en `.env` |
| Middleware HTTP | `body-parser` / `cors` | ^2.2.1 / ^2.8.5 | — |
| Archivos temporales | `tmp` | ^0.2.5 | — |
| Frontend | HTML + CSS + JavaScript vanilla | — | Sin framework ni build step |
| Gráficas | Chart.js (CDN) | ^4.4.1 | `dashboard.html` vía `cdn.jsdelivr.net` |
| Datalabels | chartjs-plugin-datalabels (CDN) | ^2.2.0 | `dashboard.html` vía `cdn.jsdelivr.net` |
| Repositorio | GitHub | — | `Odenfis/sedimApp`, ramas `main` / `testing` |

**Scripts (`package.json`):**
- `npm start` → `node server.js` (puerto `PORT` o 3000)
- `npm test` → `node --test` (suite de reportes y validación del detalle de cargos)

---

## 3. Arquitectura

```
[Navegador]
    │  sirve archivos estáticos (public/)
    ▼
[Express — server.js]   API REST /api/*
    │  express-session (RBAC por permisos)
    ▼
[Azure SQL  ─  db.js]   cliente mssql
```

- **Frontend estático** en `public/`: `login.html`, `dashboard.html` (SPA en un único HTML),
  `script.js` (lógica y llamadas `fetch`), `style.css`, assets de marca. Productos Almacén usa `js/productos.js` y `css/productos.css`; Gestión de Recetas, `js/recetas.js` y `css/recetas.css`.
- **API REST** en `server.js`: rutas bajo `/api/*`, protección mediante `isAuthenticated`
  (verifica `req.session.user`) y permisos de módulo.
- **Conexión a BD** centralizada en `db.js` (`getConnection`, `sql`) con configuración
  desde `.env` (`DB_USER`, `DB_PASS`, `DB_SERVER`, `DB_NAME`, `SESSION_SECRET`).
- **Autorización y alcance**: los permisos por rol se cargan al iniciar sesión desde
  `Roles_Permisos` + `Modulos` y se guardan en sesión como arreglo de claves
  (`permisos`). La sesión también carga las empresas activas permitidas desde
  `Usuarios_Empresas` + `Empresas_Acceso`; cada endpoint empresarial valida ambos
  niveles en el servidor antes de consultar, modificar o exportar datos.

---

## 4. Base de datos (Azure SQL)

### Tablas principales

| Tabla | Uso |
|-------|-----|
| `usuariosweb` | Usuarios del sistema web (credenciales + rol) |
| `Roles`, `Roles_Permisos`, `Modulos` | Roles, permisos y módulos (RBAC). `Modulos` = (id, clave, nombre NOT NULL) |
| `Equipos_Areas` | Áreas (ej. Atención al cliente, Producción) |
| `Equipos_Sedes` | Sedes por área |
| `Equipos_Computadoras` | Computadoras por sede (tipo, hostname, estado) |
| `Productos` | Catálogo (insumos → productos), precios, comisiones, afecto IGV |
| `Precios` | Precios por tema (PreTema1..6) vinculados a producto |
| `Lineas` / `Clases` | Clasificación de productos |
| `Proveedores` | Proveedores (razón social, saldo) |
| `Tablas` | Catálogos genéricos (n_codtabla: 9, 15, 49, 200, 201, 221, 536, 603...) |
| `Valores` | Parámetros (`Igv`, `Igvv`, `AutorizaTurnoWeb`) |
| `Transacciones` | Movimientos de almacén (salidas de insumos) |
| `Doccab` / `Docdet` | Cabecera y detalle de documentos |
| `Caja` | Movimientos de caja / cargos |
| `Ticket_c` / `Ticket_d` | Cabecera/detalle de tickets |
| `Pagos_Tickets` | Pagos de tickets |
| `Recetas` | Recetas de productos (ingredientes) |
| `CtaProveedor` | Cuentas por pagar de proveedores |
| `Actualizaciones_ERP` | Historial del Configurador de Actualizaciones (enlace Drive, SHA256, nota, activo) |
| `Empresas_Acceso` | Catálogo de equivalencias empresariales para el alcance web (productos, caja y ventas). |
| `Usuarios_Empresas` | Relación activa entre usuarios y las empresas que pueden consultar u operar. |
| `t_balance` | Salida de `sp_Balance_Calculo_anterior` (empresa, Estado, Categoria, Razon, Monto). Tabla global que la web solo lee dentro de una transacción con ROLLBACK |
| `Sesiones_Web` | Sesiones web de express-session (`sid`, `sess` JSON, `expira` UTC). Limpieza de vencidas cada 15 min. Script `sql/setup_sesiones_web.sql` |
| `IvE_Esquemas` | Esquemas de agrupación de Ingresos VS Egresos por empresa (`reglas` JSON, predeterminado, `version` para concurrencia). Creada el 11/12/2026 con `sql/setup_ingresos_egresos.sql` |
| `CP_CostosExtra` | **Nueva (23/12/2026).** Costos personalizados por plato para Costo VS Venta: `Id` (identity), `CodPro` (FK a `Productos`), `Concepto`, `Tipo` (`MONTO` = S/ por plato, `PCT` = % de la receta), `Valor`, `Icono`, `Activo` (borrado lógico), `UsuarioCrea`/`FechaCrea`, `UsuarioMod`/`FechaMod`. Índice `IX_CP_CostosExtra_CodPro`. Script `sql/setup_costeo_platos.sql` |
| `CP_Parametros` | **Nueva (23/12/2026).** Parámetros de Costo VS Venta por empresa (`Empresa` = `tabla200_numero`, PK): `FoodCostObjetivo` (30 por defecto), `FoodCostAlerta` (38), `CostoIndirectoPct` (0), `Usuario`, `FechaMod`. Script `sql/setup_costeo_platos.sql` |
| `CT_Cargas` | **Nueva (24/12/2026).** Registro de Subir a Tablas Documentos: fecha (UTC), usuario, archivo, SHA256, detalle por tabla (JSON) y total insertado. Script `sql/setup_carga_tablas.sql` |
| `CT_Prueba` | **Nueva (24/12/2026).** Tabla para ensayar cargas sin tocar el ERP. Mismo script |

Vista usada por Costo VS Venta: `v_ventas100` (ventas por plato desde 2025, usada en el Power BI "Ventas_top v2").
La web replica su lógica en `CP_VENTAS_CTE` (server.js) para filtrar por empresa, fechas y plato con índice.

### Store procedures

| SP | Uso |
|----|-----|
| `sp_aud_Tickets_NOpagados` | Auditoría: tickets no pagados |
| `sp_aud_Doc_sinDetalle` | Auditoría: documentos sin detalle |
| `sp_aud_CorrigeCarga` | Auditoría: corrección de carga |
| `sp_aud_NumFactura` | Auditoría: subida a la nube (validación de numeración por empresa/turno) |
| `sp_Ventas_estadistica` | Reporte: estadística de ventas por tipo de cobro (empresa, turno, fecha) |
| `sp_Balance_Calculo_anterior` | Ingresos VS Egresos (`@empresa` = `tabla200_numero`, `@mes`, `@anio`): hace `delete t_balance` y la llena con Ingresos Caja/Banco (Venta), Ingresos Caja "Ventas sin documento (Notas de Venta)" (tipo 11 de `ventas_Est`, desde el 13/12/2026) y Egresos Caja/Banco por categoría y razón. La web lo ejecuta en transacción con `sp_getapplock` + ROLLBACK |
| `sp_Ventas_Cierres` | Cierre de turno (ERP): inserta en `ventas_Est` (fuente de Estadística de Venta) y llama a `sp_abonos_banco` |
| `sp_abonos_banco` | Llamado por el cierre: inserta en `CtaBanco` los abonos `Desde Caja <medio>` (Tipo 2, Clase 4) de todo lo que no es efectivo. El tipo 11 (Adelanto Nota Venta) se calcula pero no se abona. La fecha del abono es la hora del cierre (retrocede un día solo si el cierre es entre 00:00 y 12:59) |
| `sp_Estado_Resultados` | Estado de resultados mensual (`@empresa` = `tabla200_numero`, `@mes`, `@anio`); llena `t_estadoResultados`, `Estado_Resultados` y `R_Estado_Resultado` (resumen). La web lo ejecuta en transacción con `sp_getapplock` + ROLLBACK |

---

## 5. Módulos / Funcionalidades

| Módulo | Endpoints clave | Estado |
|--------|-----------------|--------|
| **Login / Sesión** | `POST /api/login`, `POST /api/logout`, `GET /api/session`, `GET /api/roles`, `GET /api/empresas-permitidas` | ✅ Implementado; sesión incluye empresas autorizadas; sesiones persistentes en Azure SQL y reingreso en página ante 401 |
| **Usuarios** | `GET/POST/PATCH/DELETE /api/users`, `PATCH /api/users/:id/estado` | ✅ Implementado; administrador asigna rol, empresas y estado |
| **Control de Equipos** | `GET /api/structure`, CRUD `/api/equipos`, `/api/sedes` | ✅ Implementado |
| **Cambio de Precios (IGV)** | `GET/PUT /api/precios/:empresa\|:codpro` | ✅ Implementado (factor IGVV dinámico + alcance por empresa) |
| **Revisión Datos en la Nube** | `POST /api/revision-nube` | ✅ Implementado |
| **Validación de Seguridad** | `POST /api/validate-password` | ✅ Implementado |
| **Productos Almacén (Operaciones)** | `/api/productos/*` (listas, clases, búsqueda, código, alta, edición y baja lógica con confirmación de stock) | ✅ Implementado |
| **Reportes — Salida Insumos** | `POST /api/reports/salida-insumos` (+`/export`) | ✅ Implementado con alcance por empresa |
| **Reportes — Cargos de Caja** | `POST /api/reports/cargos-caja` (+`/export`) | ✅ Implementado con alcance por empresa |
| **Cargo Caja Resultado (Dashboard + Matriz)** | `POST /api/cargos/dashboard`, `/api/cargos/detalle`, `/api/cargos/export` | ✅ Implementado con alcance por empresa |
| **Reportes — Saldo Proveedores** | `POST /api/reports/saldo-proveedores` (+`/export`) | ✅ Implementado |
| **Gestión de Claves (Admin)** | `GET/PUT /api/admin/claves` | ✅ Implementado |
| **Recetas** | `GET/POST /api/recetas`, búsqueda de productos/insumos | ✅ Implementado; rediseño para escritorio, tablet y celular (27/12/2026, desplegado) |
| **Auditoría** | `GET /api/auditoria/*` (tickets, doc-sin-detalle, corregir-carga, subida-nube) | ✅ Implementado |
| **Cierre de Turnos (Operaciones)** | `get /api/operaciones/turnos`, `PUT /api/operaciones/turnos/:id` | ✅ Implementado |
| **Actualizar Sistema ERP Nube (Herramientas)** | `GET /api/herramientas/actualizar-erp` | ✅ Implementado |
| **Configurador de Actualizaciones (Admin)** | `GET/POST /api/admin/config-actualizaciones`, generación dinámica del .bat en `/api/herramientas/actualizar-erp` | ✅ Implementado |
| **Reportes — Estadística de Venta** | `GET /api/reports/ventas-estadistica`, `GET /api/reports/ventas-estadistica/rango`, `POST /api/reports/ventas-estadistica/export/excel`, `POST /api/reports/ventas-estadistica/export/pdf` | ✅ Implementado con alcance por empresa |
| **Reportes — Ventas por Tipo de Mesa** | `POST /api/reports/ventas-mesas`, `/detalle`, `/horas`, `/export/excel`, `/export/pdf` | ✅ Implementado con alcance por empresa; pestaña Análisis por horas |
| **Estados Resultados — Estado Resultados Restaurante** | `POST /api/reports/estado-resultados`, `/export/excel`, `/export/pdf` | ✅ v1 (Resumen de resultados); permiso `estados_resultados` + alcance por empresa |
| **Auditoría — Subir a Tablas Documentos** | `GET /api/auditoria/carga-tablas/tablas`, `/plantilla`; `POST /api/auditoria/carga-tablas/analizar`, `/ejecutar?modo=probar\|subir` | ✅ Implementado (24/12/2026), con rediseño visual del mismo día; reconoce documentos ya subidos en `Caja` y `Pagos_Tickets` (25/12/2026, desplegado); solo Administrador |
| **Costeo de Platos — Costo VS Venta** | `POST /api/costeo/costo-venta`, `/plato`, `/export/excel`, `/export/pdf`; `POST/PUT/DELETE /api/costeo/extras(/:id)`; `PUT /api/costeo/parametros` | ✅ Implementado (23/12/2026); permiso `costeo_platos` + alcance por empresa; tablas `CP_CostosExtra` y `CP_Parametros` |
| **Estados Resultados — Ingresos VS Egresos** | `POST /api/reports/ingresos-egresos`, `/export/excel`, `/export/pdf`; CRUD `/api/reports/ingresos-egresos/esquemas` (+ `/:id/predeterminado`) | ✅ Implementado; agrupaciones personalizables por empresa; tabla `IvE_Esquemas` creada en Azure SQL (11/12/2026) |

---

## 6. Historial de mejoras

> Registrar aquí cada mejora futura con fecha / descripción. Formato sugerido por entrada:

```
**Fecha** — Breve título
- Descripción del cambio
- Archivos: `...`
- Estado: ✅ / 🚧
```

### Inicial (basado en historial de git)

| Fecha | Descripción |
|-------|-------------|
| — | Corrección cambio de turnos |
| — | Implementación reporte proveedores (cuentas por cobrar) |
| — | Reparo de comisión para productos |
| — | Update cierre de operaciones |
| — | Nuevo módulo de auditoría (SP) |
| — | Actualización frontend cambio precios |
| — | Mejora relación IGV + cambio de precios |
| — | Actualización IGV 10.5% (solo testeo) |
| — | Implementación Recetas y corrección de errores |

*(Las fechas de estas entradas históricas se pueden precisar desde `git log`.)*

**06/08/2026** — Nuevo módulo "Cargo Caja Resultado" (dashboard + matriz tipo Dinámica)
- Replica de la hoja "Dinamica" del archivo de referencia `referencias/CargoDeCaja resu.xlsx`
  (matriz `TipoCargo × Mes` de la vista `v_CargosDeCaja`).
- Backend: `POST /api/cargos/dashboard` (KPIs + matriz + totales), `POST /api/cargos/detalle`
  (drill-down a Razón estilo FICO + movimientos), `POST /api/cargos/export` (Excel con `exceljs`).
  Todo agregado en SQL (la vista tiene ~117k filas).
- Frontend: nueva sección bajo "Saldo Proveedores" en `dashboard.html` con filtros
  (Sede/Empresa, Año, Turno, TipoDoc, rango de fechas), tarjetas KPI, gráficas con
  Chart.js (CDN) y matriz clicable que abre modal con desglose por Razón.
- Permisos: reutiliza `reportes`.
- Archivos: `server.js`, `public/dashboard.html`, `public/script.js`.

**06/08/2026** — Mejoras de UI en "Cargo Caja Resultado"
- Alineación de la barra de filtros usando la clase existente `.report-filters-group`
  (filtros agrupados a la izquierda, botones Consultar/Exportar a la derecha vía
  `justify-content: space-between` de `.report-top-bar`).
- Toast de carga no intrusivo (`#cc-toast` / `.cc-toast`, fijo abajo-centro con fade):
  se muestra al pulsar **Consultar** y el botón se deshabilita con "Consultando…"
  hasta recibir la respuesta (evita doble clic y da feedback del proceso).
- Tooltips de las gráficas: en la torta/dona `boxPadding: 18` + formato de moneda;
  en las barras `boxPadding: 8` + formato de moneda (`fmtMoneda`).
- Leyenda del gráfico de dona alineada a la derecha (cuadrados de 12px, `padding: 12`).
- Archivos: `public/dashboard.html`, `public/script.js`, `public/style.css`.

**14/08/2026** — Auditoría Subida Nube (sp_aud_NumFactura)
- Nuevo ítem en el submenú Auditoría ("Auditoria Subida Nube") debajo de "Docs Sin Detalle".
- El SP usa `PRINT` en lugar de `SELECT`; el backend captura esos mensajes con
  `request.on('info')` (evento del driver `mssql` 12) y los estructura por documento.
- Backend: `GET /api/auditoria/subida-nube?emp=&tur=` (permiso `auditoria`) que ejecuta
  `sp_aud_NumFactura` y devuelve `{ resultados, resumen }` (Facturas, Boletas, Notas de
  venta, Tickets → estado ok/error).
- Frontend: vista `#view-subida-nube` con filtros Empresa (tabla 200) + Turno (1/2) y
  botón Ejecutar; visualización tipo semáforo (tarjetas por documento: verde OK / rojo
  Error) + franja de resumen global con conteos.
- Archivos: `server.js`, `public/dashboard.html`, `public/script.js`, `updates/progress.md`.

**24/08/2026** — Nuevo módulo "Actualizar Sistema ERP Nube" (Herramientas)
- Objetivo: distribuir a los clientes la actualización del ERP (RES_*.exe al Escritorio,
  Res*.dll a `C:\Windows\SysWOW64` + registro con regsvr32 de 32 bits) sin intervención
  técnica manual.
- Nuevo script autocontenido `updates/Actualizar_ERP_Nube.bat` (ASCII, CRLF):
  auto-elevación admin vía PowerShell (`fltmc` + `Start-Process -Verb RunAs`), descarga
  del ZIP desde Google Drive con `curl.exe` (fallback `Invoke-WebRequest`, URL pública con
  `confirm=t`), validación SHA256 fijada en el script (`certutil`), extracción con `tar.exe`,
  cierre de procesos RES_*.exe (`taskkill`), copia de EXE al Escritorio real del usuario
  (`[Environment]::GetFolderPath('Desktop')`, OneDrive-safe) y DLLs a SysWOW64, registro
  con `C:\Windows\SysWOW64\regsvr32.exe /s`, log en `%TEMP%\sedim_instalador.log`,
  resumen OK/ERRORES y limpieza. Requiere Windows 10 (1803+)/11.
- Backend: `GET /api/herramientas/actualizar-erp` (permiso `herramientas`) que sirve el
  .bat con `res.download` (no queda expuesto como estático).
- Frontend: ítem "Actualizar Sistema ERP Nube" en submenú Herramientas
  (`data-module="herramientas"`, sin migración BD) y vista `#view-actualizar-erp`
  con instrucciones y botón de descarga (ancla directa, sesión vía cookie).
- Hash actual del ZIP: `aaf342cb0cdb1fa5d0e021a2750bd127ece3138d813e54dc53b4e62a79b38cc4`
  (regenerar con `certutil -hashfile actualizacionSedim.zip SHA256` si cambia el ZIP).
- Probado en PC cliente Windows real (24/08/2026): funcionó muy bien, todo salió
  excelente — descarga desde Drive, validación SHA256, EXE al Escritorio, DLLs a
  SysWOW64 y registro con regsvr32 correctos.
- Archivos: `updates/Actualizar_ERP_Nube.bat`, `server.js`, `public/dashboard.html`,
  `updates/progress.md`.
- **Fix 24/08/2026**: el script se detenía tras el banner con solo "Presione una tecla":
  paréntesis sin escapar `(no es de 64 bits)` dentro del bloque `if not exist SysWOW64`
  cerraban el bloque antes de tiempo, dejando `pause`/`exit /b` huérfanos que se ejecutaban
  siempre. Corregido (mensaje con guiones) + fallback `Expand-Archive` cuando falta
  `tar.exe` (Windows 10 < 1803). Auditados todos los bloques del archivo.
- Estado: ✅

**24/08/2026** — Configurador de Actualizaciones (solo rol Administrador)
- Objetivo: eliminar la edición manual del `.bat`. El administrador pega solo el enlace
  de Google Drive del `.zip` en una nueva vista y el servidor genera el instalador
  dinámicamente al descargarlo.
- BD (script re-ejecutable `sql/setup_configurador_actualizaciones.sql`):
  tabla `Actualizaciones_ERP` (drive_id, drive_url, zip_name, sha256 NULL, nota,
  activo, creado_por, fecha_creacion), módulo nuevo `config_actualizaciones` asignado
  SOLO al rol 'Administrador' vía `Roles_Permisos`, y seed con los valores vigentes.
  SHA256 es opcional: si queda vacío, el .bat generado omite la validación de integridad
  (queda el chequeo de tamaño > 1MB).
- Plantilla: `updates/Actualizar_ERP_Nube.bat` ahora usa marcadores `@@DRIVE_ID@@`,
  `@@ZIP_NAME@@`, `@@ZIP_SHA256@@`; el paso [2/6] quedó condicional (`if "%ZIP_SHA256%"==""`
  → salta a `:skip_hash`). Se preservó ASCII + CRLF.
- Backend (`server.js`): middleware `requiereConfigActualizaciones`,
  `GET /api/admin/config-actualizaciones` (config activa + historial TOP 20) y
  `POST /api/admin/config-actualizaciones` (extrae el ID del enlace con regex que soporta
  `/file/d/ID`, `?id=ID`, `/d/ID`; valida ID `[A-Za-z0-9_-]{10,}` y SHA256 hex-64;
  transacción: desactiva anterior + inserta nuevo). `GET /api/herramientas/actualizar-erp`
  ahora lee la config activa, sustituye los marcadores y sirve el .bat generado; si no hay
  config en BD o falla, usa valores por defecto / sirve el archivo original (fallback).
- Frontend: ítem independiente "Configurador de Actualizaciones" debajo de
  "Usuarios Sistema" (`data-module="config_actualizaciones"`, se oculta solo para roles
  sin el permiso vía `aplicarPermisos()`); vista `#view-config-actualizaciones` con
  formulario (enlace, SHA256 opcional, nota), tarjeta "Configuración vigente" y tabla de
  historial. Funciones `cargarConfigActualizacion()` / `guardarConfigActualizacion()`
  (+ helper `escapeHtmlCfg`) en `script.js`.
- Archivos: `sql/setup_configurador_actualizaciones.sql`, `updates/Actualizar_ERP_Nube.bat`,
  `server.js`, `public/dashboard.html`, `public/script.js`, `updates/progress.md`.
- **Ejecución 24/08/2026**: script aplicado a Azure SQL (tabla creada, módulo + permiso
  asignado solo al rol 'administrador' — en minúscula en la BD, se usa `LOWER(nombre)`
  para no depender del collation, y seed insertado). Ajuste del script: `Modulos`
  requiere la columna `nombre` (NOT NULL), el INSERT inicial sin ella fallaba.
  Verificado: login de administrador devuelve `config_actualizaciones`; otros roles no.
- Estado: ✅

**24/08/2026** — Rediseño visual del sidebar
- Objetivo: menú ordenado con textos largos ("Configurador de Actualizaciones",
  "Actualizar Sistema ERP Nube", etc.), que antes se cortaban abruptamente.
- Textos: ahora envuelven a 2 líneas limpias (`white-space: normal` +
  `overflow-wrap`) con el ícono alineado a la primera línea.
- Contenedor: ancho 260px → 284px (`--sidebar-width`); menú con scroll propio
  (scrollbar fina discreta) para cuando hay submenús abiertos; móvil (≤1024px)
  alineado con la variable en lugar de números fijos (`left`/`translateX`/`width`).
- Ítem activo: barra de acento izquierda (`box-shadow inset 3px`) + tinte suave
  (`color-mix(in srgb, var(--accent) 14%, transparent)` con fallback); aplica también
  a ítems activos de submenú. Funciona en tema claro y oscuro.
- Submenús: jerarquía visual con línea guía vertical izquierda, fuente menor
  (0.88rem), color secundario y micro-animación fade al desplegar (`@keyframes submenuIn`).
- HTML: `title` en los 21 ítems del menú (tooltip con nombre completo, clave en modo
  colapsado) y estilos inline del `submenu-toggle` reemplazados por clase `.submenu-label`.
- Sin cambios de JavaScript (`aplicarPermisos()`, `toggleSubmenu()`, `showView()` intactos).
- Archivos: `public/dashboard.html`, `public/style.css`.
- Estado: ✅

**24/08/2026** — Pulido de alineación del sidebar (solo CSS)
- Variables de ritmo dentro de `.sidebar`: `--sb-pad-x` (13px), `--sb-icon-box`
  (24px columna fija de ícono) y `--sb-gap` (12px hueco ícono→texto uniforme en los
  3 niveles; el submenú usaba 10px).
- Centrado vertical exacto de íconos: cajas de altura igual a una línea de texto
  (`1.283rem` nivel principal/toggles = 0.95rem×1.35; `1.188rem` submenús = 0.88rem×1.35)
  con flex centering — sustituye el parche `margin-top: 3px`; funciona con texto de
  1 o 2 líneas.
- Línea guía del submenú alineada al eje central del ícono del grupo padre vía
  `calc(var(--sb-pad-x) + var(--sb-icon-box) / 2 - 1px)`.
- Modo colapsado intacto (sus overrides `!important` siguen teniendo prioridad);
  sin cambios en HTML ni JS.
- Archivos: `public/style.css`.
- Estado: ✅

**26/08/2026** — Nuevo módulo "Estadística de Venta" (Reportes)
- Objetivo: dashboard visual para el administrador de sedes que resuma ventas por tipo
  de cobro (Efectivo vs Depósitos) con gráficas interactivas, KPIs y tabla resumen.
- SP utilizado: `sp_Ventas_estadistica` (empresa char(40), turno int, dia/mes/anio int).
  Devuelve `tipo`, `tDeposito` (resuelto desde tabla 537) y `Soles` (suma por grupo).
- Sedes permitidas (tabla 200, n_numero 2/4/6): **Cocineria**, **Mar Picante 1**,
  **Inversiones Abruzzo Sac** — selector en UI con `c_describe` como valor enviado al SP.
- Turnos limitados a 1 y 2.
- Backend (`server.js`):
  - `GET /api/reports/ventas-estadistica?empresa=&turno=&dia=&mes=&anio=` — ejecuta el SP
    para un solo día, devuelve `{ data: [{ tipo, tDeposito, Soles }] }`.
  - `GET /api/reports/ventas-estadistica/rango?empresa=&turno=&fInicio=&fFin=` — itera
    por cada día del rango, ejecuta el SP por día y agrega resultados: `{ data, diario, totalGeneral }`.
  - Validación de empresa (white list) y turno (1|2) en ambos endpoints.
  - Permisos: reutiliza `reportes`.
- Frontend (`public/dashboard.html`):
  - Nuevo ítem en submenú Reportes: "Estadística de Venta" (`fa-chart-bar`).
  - Vista `#view-reporte-ventas-estadistica` con filtros: Sede (select 3 opciones),
    Turno (1/2), Desde/Hasta (rango de fechas), botones Consultar y Exportar.
  - 4 tarjetas KPI con iconos: Total Ventas, Efectivo, Depósitos, % Efectivo.
  - 3 gráficas Chart.js: barras por tipo de cobro, dona efectivo vs depósitos,
    evolución diaria (se oculta si es un solo día).
  - Tabla resumen con barra de progreso por tipo y total general.
- Frontend (`public/script.js`):
  - `cargarEstadisticaVentas()` — detecta single-day vs rango, llama al endpoint
    correspondiente y delega render.
  - `renderKPIsVentas()` — actualiza las 4 tarjetas KPI.
  - `renderChartsVentas()` — destruye/recrea Chart.js (barras, dona, línea).
  - `renderTablaVentas()` — tabla dinámica con porcentajes visuales.
  - `exportarEstadisticaVentas()` — exporta a CSV.
  - Integración en `showView()` con `setDefaultVentasFechas()`.
- Frontend (`public/style.css`):
  - Clases `.ve-kpi-grid`, `.ve-kpi-card`, `.ve-kpi-icon`, `.ve-kpi-label`, `.ve-kpi-value`.
  - Hover effects en tarjetas KPI (`translateY(-2px)` + shadow).
  - Responsive: grid de KPIs a 2 columnas en móvil (`≤768px`).
- **Fix 26/08/2026**: la vista se colocó inicialmente fuera del `<div class="content">`,
  por lo que `getElementById` no la encontraba. Reposicionada correctamente dentro del
  contenedor `.content`, al mismo nivel que las demás vistas.
- Archivos: `server.js`, `public/dashboard.html`, `public/script.js`, `public/style.css`.
- Estado: ✅

**26/08/2026** — Responsive completo (tablet + móvil)
- Objetivo: adaptar toda la plataforma a tablets (10 pulgadas) y móviles sin romper
  el comportamiento en desktop.
- **login.html**: agregado `<meta name="viewport">` — el login ahora escala correctamente.
- **Sidebar**: breakpoint 1024px → 992px; off-canvas en ≤992px con overlay, ancho reducido
  a 260px en ≤768px y 240px en ≤480px; auto-cierre al seleccionar una vista en móvil.
- **5 breakpoints** (de mayor a menor):
  - `≤1200px` — Filtros de revisión a 2 columnas
  - `≤992px` — Sidebar off-canvas, filtros 2×2, modales 85%, KPIs 2 cols (**nuevo**)
  - `≤768px` — Sidebar 260px, filtros 1 col, modales 95%, charts apilados,
    overflow-x corregido en `.dashboard-container` (`visible` → `hidden`)
  - `≤480px` — KPIs 1 col, login compacto, toast ancho completo (**nuevo**)
  - `≤800px alto` — Modales con `max-height: 95vh`
- **Modales**: transiciones suaves (85% → 95% → 98%)
- **Filtros**: progresión `2 por fila → 1 columna` en vez del salto abrupto anterior
- **Componentes**: paginación con `flex-wrap`, recetas con `flex-wrap`, computer-grid
  reducido, tablas con `min-width` reducido, toast responsive, botones compactos.
- **script.js**: `toggleSidebar()` y resize listener usan 992px; `showView()` cierra
  sidebar automáticamente en ≤992px.
- Archivos: `public/login.html`, `public/style.css`, `public/script.js`.
- Estado: ✅

**26/08/2026** — Fix gráfico de barras "Ventas por Tipo de Cobro"
- **Problema**: las barras se solapaban entre sí al tener pocos tipos de cobro
  (ej: Cocineria, Turno 2). Causa: `barThickness: 40` fijo sin `barPercentage` ni
  `categoryPercentage`, provocando que Chart.js agrandara las barras para llenar
  el espacio disponible.
- **Solución**:
  - Dataset: `barThickness: 40` → `maxBarThickness: 80` + `barPercentage: 0.7` +
    `categoryPercentage: 0.8` (barras con separación del 30%, crecen libremente
    hasta 80px máximo).
  - Scales: nuevo `scales.x` con `autoSkip: false`, `maxRotation: 45°`, grid vertical
    oculto; `scales.y` con grid horizontal sutil (`rgba(0,0,0,0.06)`).
  - Canvas: height `130` → `180` para más respiro vertical.
  - Plugin `chartjs-plugin-datalabels@2.2.0` (CDN): muestra monto exacto encima
    de cada barra (`anchor: 'end'`, `align: 'top'`, bold 11px, se adapta al tema
    dark/light vía `--text-color`). Registrado globalmente en DOMContentLoaded.
  - Datalabels desactivado en gráfico de dona y evolución (evitar ruido visual).
- Archivos: `public/dashboard.html` (CDN + canvas height), `public/script.js`
  (config chart, scales, plugins, registro).
- Estado: ✅

**26/08/2026** — Fix títulos de gráficas superpuestos con datalabels
- **Problema**: los montos de los datalabels (encima de las barras) se mezclaban
  con el título del gráfico ("Ventas por Tipo de Cobro") renderizado por el plugin
  `title` de Chart.js dentro del mismo canvas, especialmente con barras altas.
- **Solución (Opción B)**: títulos como HTML `<h3>` fuera del canvas, eliminando
  la superposición de forma definitiva.
  - Títulos movidos a `<h3>` con estilo inline (`font-size: 0.95rem`, `font-weight: 700`,
    `color: var(--text-color)`) dentro del `.card-simple` de cada gráfico, separados
    del canvas con `padding-bottom: 8px`.
  - Plugin `title` eliminado de los 3 charts (barras, dona, evolución).
  - Canvas de barras: height `180` → `200`; dona: `130` → `160`.
  - `layout.padding.top: 35` en chart de barras (respiro para datalabels).
  - Limpieza: `layout.padding` incorrecto removido del chart de evolución.
- Archivos: `public/dashboard.html`, `public/script.js`.
- Estado: ✅

**27/08/2026** — Fixes de responsive móvil/tablet (sidebar + Configuración Vigente)
- **Problema**: a ~440×956 el sidebar quedaba desalineado, "Admin Panel" se recortaba y
  la "Configuración Vigente" del Configurador de Actualizaciones desbordaba la vista.
- **Sidebar desalineado**: `.sidebar` usaba `box-sizing: content-box`, por lo que
  `width: 240px` móvil realmente ocupaba 261px (240 + padding + borde). Añadido
  `box-sizing: border-box` para que `width` sea el ancho real y `translateX`/`left`
  coincidan sin que el menú sobresalga ni se descuadre.
- **"Admin Panel" recortado**: se añadió `flex-shrink: 0` a `header-tools`/botones y
  `min-width: 0` + `text-overflow` en `.brand`; el brand vuelve a caber completo
  (verificado `clip=false`).
- **Configuración Vigente con overflow**: el `<code>` del SHA256 y el `<a>` del enlace
  largo usaban `nowrap` y desbordaban el card horizontalmente (medido 658px contra 376px
  del card). Reglas para que enlaces y `code` partan la línea
  (`word-break: break-all` + `overflow-wrap: anywhere`) — sin overflow, `scrollW == clientW`.
- Archivos: `public/style.css`.
- Estado: ✅

**27/08/2026** — Sidebar móvil como drawer ancho (85-90%) + reinicio de submenús
- **Problema**: a pesar de los fixes previos, el menú seguía percibiéndose "recortado"
  porque el sidebar era demasiado angosto (240px) para el contenido real (submenús con
  textos largos como "Configurador de Actualizaciones", "Actualizar Sistema ERP Nube").
- **Drawer ancho** (patrón estándar de apps móviles): el sidebar ahora ocupa ~85-90% del
  ancho del viewport mediante la variable `--drawer-width` coherente entre `width`,
  `left` y `translateX`:
  - `≤992px`: `min(88vw, 380px)`
  - `≤768px`: `min(90vw, 340px)`
  - `≤480px`: `min(92vw, 320px)`
  - "Configurador de Actualizaciones" ahora cabe en UNA línea a 440px (antes 2-3 líneas).
- **Reinicio de submenús al abrir**: en `toggleSidebar()` (modo móvil), al abrir el drawer
  se cierran todos los submenús (`submenu.open` → sin clase) y se resetean sus flechas a
  `rotate(0deg)`; el menú se muestra limpio desde el estado plegado.
- Auto-cierre al elegir una opción ya existía en `showView()` (≤992px), se mantuvo.
- Verificado por emulación con viewport real (440/390/320/768/800px): drawer desplegado
  completo (`translateX` correcto, `x=0`) y submenús cerrados al abrir.
- Archivos: `public/style.css`, `public/script.js`.
- Estado: ✅

**27/08/2026** — "Ambos Turnos" en Estadística de Venta (sin tocar el SP)
- **Objetivo**: a la vista de Estadística de Venta faltaba poder ver la estadística
  sumando ambos turnos (1 y 2) por sede. Se pidió hacerlo sin modificar el SP
  `sp_Ventas_estadistica` (que solo acepta un turno 1|2 por llamada y devuelve filas
  `tipo/tDeposito/Soles` sin columna de turno).
- **Solución (suma en backend)**: se ejecuta el SP una vez por turno y se acumulan los
  `Soles` por `tipo` (y por día en el rango). Retrocompatible (`turno=1|2` intacto).
- `server.js`:
  - `GET /api/reports/ventas-estadistica`: ahora acepta `turno=0` (ambos). La validación
    pasó de `1|2` a `0|1|2`. Si `turno=0`, ejecuta el SP con turno 1 y turno 2 y fusiona
    las filas por `tipo` (suma `Soles`).
  - `GET /api/reports/ventas-estadistica/rango`: acepta `turno=0`; por cada día iterar
    turno 1 y turno 2, acumulando en `acumulado[tipo]`, `diario` y `totalGeneral`.
- `public/dashboard.html`: opción `<option value="0">Ambos Turnos</option>` al inicio del
  selector `#ve-turno`.
- `public/script.js`: sin cambios de render ni export — `getVentasFiltros()` ya pasa el
  turno 0 y KPIs/gráficas/tabla/CSV agregan por `tipo` (compatible con la suma de turnos).
- Verificado por prueba aislada de la lógica de acumulación (un día y rango): turno 0
  suma correctamente ambos turnos. Servidor arranca y sirve los archivos (200).
- Archivos: `server.js`, `public/dashboard.html`.
- Estado: ✅

**27/08/2026** — Barras "Ventas por Tipo de Cobro" sin mezclarse (gráfico híbrido)
- **Problema**: al haber varios tipos de cobro (p. ej. con "Ambos Turnos") las barras
  verticales se comprimían hasta pegarse entre sí y perdían la separación, percibiéndose
  "mezcladas"; en pantallas angostas (celular) era peor por el canvas estrecho y las
  etiquetas largas rotadas 45°.
- **Solución (gráfico híbrido automático)** en `renderChartsVentas()` (`public/script.js`):
  - Con `> 4` tipos de cobro cambia a **barras horizontales** (`indexAxis: 'y'`), donde
    cada tipo es una fila con su nombre legible sin rotación y las barras no se pisan.
    Con `≤ 4` tipos se mantiene el gráfico vertical original (limpio en turnos individuales).
  - Se calcula `numTipos` y `horizontal` según `data.length`.
  - Altura del canvas adaptada (`maintainAspectRatio: false`):
    `height = max(220, n*46)` horizontal / `max(200, n*50)` vertical → cada barra con aire.
  - Dataset: `maxBarThickness` `36` horizontal / `90` vertical; `barPercentage`/`categoryPercentage`
    ajustados por orientación.
  - Datalabels: vertical `anchor:'end'/align:'top'`; horizontal `anchor:'center'/align:'end'`/`offset:8`.
  - Tooltip: usa `parsed.x` (horizontal) o `parsed.y` (vertical) según `horizontal`.
  - Escalas: en horizontal el eje de valores es `x` (`beginAtZero`, formato S/) y la
    categoría `y` (labels sin rotación, `autoSkip:false`); en vertical se mantiene el actual.
- Solo frontend; no se toca backend ni el SP. Chart.js v4.4.1 (CDN) soporta
  `indexAxis:'y'` nativamente.
- Verificado por probe con Chart.js: el canvas no colapsa y mantiene el alto dinámico
  en ambas orientaciones (vertical 2 tipos=200, 7 tipos=350; horizontal 2=220, 7=322).
  Servidor arranca y sirve los archivos (200).
- Archivos: `public/script.js`.
- Estado: ✅

**27/08/2026** — Fix "efecto de bajada que nunca acaba" en barras horizontales
- **Problema**: tras el gráfico híbrido, el canvas comprimido con `maintainAspectRatio:false`
  hacía que el contenedor creciera en altura sin fin (efecto "bajada que nunca acaba").
  Causa: el canvas es hijo directo de `.card-simple` (sin altura fija); con
  `responsive:true` + `maintainAspectRatio:false`, Chart.js re-medía el contenedor y lo
  hacía crecer en un bucle.
- **Solución**: envolver el canvas en un `<div id="ve-chart-depositos-wrap">` con
  `position:relative; height:200px;` (`public/dashboard.html`) y desde
  `renderChartsVentas()` (`public/script.js`) fijar la altura dinámica en ese wrapper:
  `height = max(220, n*46)` horizontal / `max(200, n*50)` vertical. Con el wrap de altura
  explícita, Chart.js llena exactamente esa altura y ya no re-crece el contenedor.
- Verificado por probe: con wrapper de altura fija el alto (200px vertical / 322px
  horizontal) permanece **estable** tras redimensionar (sin crecimiento infinito).
- Archivos: `public/dashboard.html`, `public/script.js`.
- Estado: ✅

**27/08/2026** — Mejora de barras "Ventas por Tipo de Cobro" (grosor proporcional + alineación horizontal)
- **Problemas**: (1) en desktop las barras verticales se veían muy pequeñas/delgadas con
  pocos tipos de cobro; (2) en modo horizontal (varios tipos) las descripciones/valores
  no quedaban bien alineados (el monto se dibujaba dentro de barras cortas y se salía).
- **Solución** en `renderChartsVentas()` (`public/script.js`):
  - **Grosor proporcional** con `maxBarThickness` según orientación: `150` vertical /
    `40` horizontal, con `barPercentage` `0.55` (v) / `0.7` (h) y `categoryPercentage`
    `0.9` (v) / `0.8` (h). Barras nunca delgadas y equilibradas en desktop y móvil.
  - **Alturas adaptadas**: `Math.max(260, n*85)` vertical / `Math.max(240, n*46)`
    horizontal, fijadas en el wrapper (sin bucle de crecimiento).
  - **Datalabel horizontal** reposicionado a `anchor:'end'/align:'end'/offset:6/clamp:true`
    → el monto queda **fuera de la barra**, alineado a la derecha y sin salirse del lienzo.
  - `layout.padding.right: 60` en horizontal y `suggestedMax = max*1.3` en el eje X para
    reservar espacio al monto más largo (formato "S/ 1,234.00").
  - Vertical: `layout.padding.top: 40` para los datalabels superiores.
- Verificado por probe con Chart.js real:
  - Vertical 3 tipos: grosor 72px (desktop 480px) / 46px (móvil 320px); no delgadas.
  - Horizontal 8 tipos: grosor 23px por fila; 60px reservados a la derecha del chart
    para el valor (datalabel fuera, no cortado).
  - Alturas estables (260px v / 368px h) tras redimensionar, sin bucle.
  - Servidor arranca y sirve los archivos (200).
- Archivos: `public/script.js`.
- Estado: ✅

**27/08/2026** — Ajuste fino barras "Ventas por Tipo de Cobro" (alineación horizontal + alto compacto)
- **Problemas**: (1) en modo horizontal la etiqueta "Efectivo" se desplazaba un poco a la
  derecha respecto a las demás (labels centrados por defecto); (2) sobraba espacio en la
  parte inferior de la tarjeta tras generarse la gráfica.
- **Solución** en `renderChartsVentas()` (`public/script.js`):
  - Alineación uniforme de los labels del eje de categorías horizontal con
    `ticks.align: 'start'` → todos los nombres quedan alineados por el mismo borde
    izquierdo (ya no se "mueven" por el centrado por defecto).
  - Alto vertical del gráfico horizontal más compacto: `Math.max(240, n*46)` →
    `Math.max(200, n*40)`, y `barPercentage` `0.7→0.75` / `categoryPercentage` `0.8→0.9`
    para que las barras usen mejor el alto (menos vacío abajo y entre filas).
  - Vertical sin cambios en su altura.
- Verificado por probe con Chart.js: con 5 tipos el wrapper pasa de 240px a 200px y las
  barras usan el alto de forma más eficiente (rango barras 158px en 200px de wrapper);
  con 8 tipos wrapper 320px, barras 277px. Grosor de barra horizontal ~23-24px (legible).
- Archivos: `public/script.js`.
- Estado: ✅

**27/08/2026** — Alineación final de la vista horizontal "Ventas por Tipo de Cobro"
- **Problema persistente**: la etiqueta "Efectivo" se desplazaba a la derecha y no se
  alineaba con los demás ítems de la vista horizontal (a pesar del intento previo con
  `align:'start'`, que la dejaba hacia la izquierda y no satisfacía el look buscado).
- **Solución** en `renderChartsVentas()` (`public/script.js`):
  - `ticks.align: 'start'` → **`'end'`** en el eje de categorías horizontal: todos los
    nombres ("Efectivo", etc.) quedan alineados **por el borde derecho, junto al gráfico**,
    parejos entre sí (apariencia estándar de gráficos de barras horizontales).
  - **Ordenación de datos por monto descendente** en el gráfico de barras (creando una
    copia `dataBarras` con `[...data].sort(...)` antes de mapear a labels/valores), por lo
    que las barras se muestran de mayor a menor. No afecta a la dona ni a la tabla
    (siguen usando `data` original).
- Verificado por probe con Chart.js: el modo horizontal con `align:'end'` renderiza sin
  errores, con zona de labels de 57px y grosor de barra de 42px (3 ítems). La ordenación
  por monto produce el orden correcto (Plin 700 → Efectivo 400 → Yape 120 → Tarjeta 50).
  Servidor arranca y sirve los archivos (200).
- Archivos: `public/script.js`.
- Estado: ✅

**27/08/2026** — Mejora integral de vista vertical "Ventas por Tipo de Cobro" + fix labels
- **Problemas**: (1) en modo vertical las barras eran demasiado anchas y los labels rotados
  45° aparecían muy lejos del eje y desalineados; (2) labels largos (p.ej. "Tarjeta de
  Crédito") desbordaban sin truncar; (3) el eje X mostraba números (0,1,2...) en lugar de
  las descripciones de tipo de cobro ("Niubiz", "Yape", etc.).
- **Solución** en `renderChartsVentas()` (`public/script.js`):
  - **Grosor reducido**: `maxBarThickness: 150→50`, `barPercentage: 0.55→0.45`,
    `categoryPercentage: 0.9→0.7` — barras más estrechas, mucho más espacio para labels.
  - **Rotación reducida**: `45°→30°` para mayor legibilidad.
  - **Fuente reducida**: `11→10px`.
  - **Alineación de labels rotados**: `align:'center'→'end'` + `padding: 4` — ancla el
    final del texto rotado al eje, evitando la separación excesiva.
  - **Grid sutil en X restaurado**: `grid: { display: true, color: 'rgba(0,0,0,0.03)',
    drawTicks: true, tickLength: 8 }` — referencia visual sin ruido.
  - **Padding inferior aumentado**: `bottom: 30→50` para aire suficiente bajo labels rotados.
  - **Truncado de labels largos**: `callback: function(value, index) { ... }` que usa
    `labels[index]` para tratar labels > 15 chars con `substring(0,12)+'…'`.
  - **Type category explícito**: `type: 'category'` en eje X vertical para que Chart.js
    trate los labels como categorías en vez de interpretarlos como índices numéricos.
  - **Type linear explícito**: `type: 'linear'` en eje X horizontal (eje de valores).
- **Fix raíz del bug "números en vez de labels"**: el `tick.callback` de Chart.js recibe
  el valor numérico del tick (índice), no el string del label. La arrow function anterior
  `v => v.length > 15` operaba sobre un número (`number.length` es `undefined`), devolviendo
  siempre el índice crudo. Se reemplazó por `function(value, index) { const l = labels[index]; ... }`
  que busca el label real vía el parámetro `index`.
- Verificado por probe con Chrome headless: labels renderizados correctamente
  ("Efectivo", "Niubiz", "Yape", "Plin", "Tarjeta Crédito"), grosor de barra ~33px,
  chart area 181px en wrapper de 300px.
- Archivos: `public/script.js`.
- Estado: ✅

**28/08/2026** — Roles estándar y alcance seguro por empresa

- Se añadieron los scripts idempotentes `sql/setup_roles_empresa.sql` y
  `sql/verificacion_roles_empresa.sql`. El primero crea exclusivamente las nuevas tablas
  `Empresas_Acceso` y `Usuarios_Empresas`, registra Supervisor y fija las plantillas de
  permisos: Operador (Herramientas/Operaciones) y Supervisor
  (Herramientas/Operaciones/Reportes). No modifica columnas ni registros de las tablas
  operativas.
- La sesión carga las empresas activas autorizadas. El backend centraliza la comprobación
  de módulo y empresa y la aplica en Productos, Precios, Revisión de Nube, Recetas,
  Salida de Insumos, Cargos de Caja, Cargo Caja Resultado y Estadística de Venta,
  incluyendo exportaciones. Una empresa manipulada fuera del alcance responde 403.
- Saldo de Proveedores se restringió a Administrador. Cierre de Turnos quedó inicialmente
  restringido hasta comprobar su correspondencia empresarial; desde el 30/08/2026 usa
  `Tablas(201).n_numero = Empresas_Acceso.tabla200_numero` para limitar el alcance.
- Usuarios del Sistema permite al Administrador crear, editar, desactivar/reactivar y eliminar usuarios con
  rol estándar y empresas asignadas; los roles restringidos requieren al menos una
  empresa. La desactivación usa las asignaciones empresariales y bloquea el inicio de
  sesión de Operador/Supervisor hasta reactivarlos. Los selectores del frontend se
  limitan al alcance de sesión y se fijan cuando existe una sola empresa autorizada.
- Verificación estática: `node --check server.js`, `node --check public/script.js` y
  `git diff --check` correctos. La ejecución contra Azure SQL queda pendiente de la
  migración controlada por el administrador.

**28/08/2026** — Refinamiento del modal de Usuarios del Sistema

- Se reorganizó el formulario de alta y edición con campos agrupados, cierre accesible,
  controles de 44 px y un botón de acción de ancho completo.
- Las empresas se presentan como filas seleccionables completas —en vez de una columna
  de checks desalineados— y el formulario explica si la asignación es obligatoria para
  Operador/Supervisor u opcional para Administrador.
- Archivo: `public/dashboard.html`, `public/style.css`, `public/script.js`.
- Estado: ✅

**28/08/2026** — Carga inicial de Cambio de Precios por empresa asignada

- Al abrir Cambio de Precios se consulta automáticamente la empresa seleccionada. Esto
  cubre el caso de Operador/Supervisor con una sola empresa, cuyo selector queda fijado
  y no emite un cambio manual.
- Archivo: `public/script.js`.
- Estado: ✅

**29/08/2026** — Rediseño visual de Estadística de Venta

- El gráfico de tipos de cobro se convirtió en un ranking horizontal permanente,
  ordenado por monto y con altura estable según la cantidad de categorías. Los nombres
  largos se abrevian únicamente en el eje; el tooltip conserva la descripción completa.
- La composición usa dos tercios del ancho para el ranking y un tercio para una dona
  compacta. La dona muestra el porcentaje de efectivo en el centro y una leyenda HTML
  con monto y porcentaje de Efectivo/Depósitos.
- Responsive: proporción 3:2 en tablet, tarjetas apiladas en ≤768px, leyenda de dos
  columnas en tablet/móvil grande y una columna en ≤480px. Se mantienen KPIs, tabla,
  evolución, filtros, exportación, endpoints y SP sin cambios.
- Archivos: `public/dashboard.html`, `public/style.css`, `public/script.js`,
  `updates/progress.md`.
- Estado: ✅

**29/08/2026** — Corrección de filtros de Estadística de Venta en iPad/tablet

- La barra de filtros dejó de depender de anchos inline y `flex-wrap`: ahora usa una
  cuadrícula exclusiva de la vista, con cuatro campos en escritorio, distribución 2×2
  entre 769–1200px y una columna en ≤768px.
- Los controles, especialmente las fechas nativas de Safari/iPadOS, pueden contraerse
  sin invadir campos vecinos mediante `min-width/min-inline-size: 0`, ancho máximo y
  `box-sizing: border-box`. Consultar y Exportar comparten fila en móvil grande y pasan
  a ancho completo en ≤480px.
- No se modificaron clases globales de reportes, JavaScript, endpoints ni exportación.
- Archivos: `public/dashboard.html`, `public/style.css`, `updates/progress.md`.
- Estado: ✅

**29/08/2026** — Ajuste alternativo para fechas nativas en Safari/iPadOS

- Tras verificar en iPad que el control nativo de fecha aún excedía una columna de la
  cuadrícula, se descartó compensarlo con recortes o píxeles fijos.
- En 769–1200px se conservan Sede y Turno en dos columnas, mientras Desde y Hasta usan
  una fila completa cada uno. Esto mantiene texto, borde e icono nativos dentro de la
  tarjeta en distintos tamaños y escalas de pantalla.
- Solo CSS; sin cambios en filtros, eventos, consulta, exportación o backend.
- Archivos: `public/style.css`, `updates/progress.md`.
- Estado: ✅

**29/08/2026** — Fechas compactas con margen seguro en iPad/Safari

- Se reemplazaron las fechas a fila completa por el diseño tablet 2×2: Sede/Turno en
  la primera fila y Desde/Hasta en la segunda.
- Desde y Hasta usan la clase explícita `.ve-date-filter` y reservan 40px dentro de su
  columna para absorber la expansión del control nativo de Safari; en ≤480px la reserva
  baja a 24px. Se retiró el recorte por overflow para conservar el calendario nativo.
- Los inputs de fecha usan tipografía y padding más compactos, con altura táctil mínima
  de 42px. Sin cambios en IDs, valores, JavaScript, consulta, exportación o backend.
- Archivos: `public/dashboard.html`, `public/style.css`, `updates/progress.md`.
- Estado: ✅

**30/08/2026** — Cierre de Turnos por empresas asignadas

- Se habilitó Cierre de Turnos para Administrador, Operador y Supervisor mediante el
  permiso `operaciones`, manteniendo la clave compartida `AutorizaTurnoWeb` antes de
  cada cambio.
- La consulta devuelve únicamente los registros de `Tablas(201)` que coinciden con
  `tabla200_numero` de las empresas activas de la sesión. El `PUT` vuelve a comprobar
  ese alcance en el servidor, rechaza empresas manipuladas y solo admite turnos 1 o 2.
- Se mejoraron los estados vacíos y los mensajes de permisos, validación y actualización
  en el frontend. No se agregaron endpoints, tablas ni cambios de formato exitoso.
- Archivos: `server.js`, `public/dashboard.html`, `public/script.js`,
  `updates/progress.md`.
- Estado: ✅

**31/08/2026** — Exportación Excel y PDF de Estadística de Venta

- Se centralizó la ejecución de `sp_Ventas_estadistica` para que consulta web, rango y
  exportaciones compartan validación, acumulación de ambos turnos y totales. Se validan
  fechas ISO reales, orden del periodo y un máximo de 366 días.
- Nuevos endpoints protegidos por permiso y empresa:
  `POST /api/reports/ventas-estadistica/export/excel` y
  `POST /api/reports/ventas-estadistica/export/pdf`.
- El Excel incluye hojas Resumen, Evolución diaria y Datos; valores numéricos, fórmulas,
  filtros, porcentajes, formato de impresión y gráficas PNG generadas en el servidor.
- El PDF usa A4 horizontal, KPIs, ranking, dona, evolución, tabla paginada, usuario,
  fecha de generación y numeración de páginas.
- La interfaz separa las acciones Excel/PDF, muestra progreso y descarga el nombre de
  archivo entregado por el servidor. Se reemplazó la exportación CSV anterior.
- Se añadieron pruebas con `node:test` para reconciliación de totales, archivos válidos
  y resultados vacíos. La revisión visual verificó las dos páginas PDF y las tres hojas
  del Excel mediante render a PDF/PNG.
- Verificación técnica completada: 3/3 pruebas aprobadas, `node --check` correcto en
  backend/frontend/exportador, `git diff --check` sin errores y sin fórmulas Excel
  inválidas detectadas.
- `npm audit` conserva 2 alertas moderadas en `uuid`, dependencia transitiva de
  `exceljs`; `npm audit fix` no encontró una actualización compatible. `pdfkit` y
  `pureimage` no introdujeron alertas adicionales.
- Dependencias: `pdfkit` y `pureimage`.
- Archivos: `server.js`, `lib/ventas-estadistica-report.js`, `public/dashboard.html`,
  `public/script.js`, `public/style.css`, `test/ventas-estadistica-report.test.js`,
  `package.json`, `package-lock.json`, `updates/progress.md`.
- Estado: ✅

**09/09/2026** — Reporte Comparativo Banco vs. Efectivo

- Se agregó el reporte independiente **Comparativo Banco** inmediatamente debajo de
  **Estadística de Venta** en el menú Reportes, sin modificar el reporte existente.
- El backend consulta `dbo.v_CargosCajaBanco`, limita las empresas a las autorizadas
  en la sesión y valida fechas reales, orden del rango y máximo de 366 días.
- La comparación se centralizó por empresa y razón base: elimina únicamente el sufijo
  `(banco)`, ignora diferencias de tildes, mayúsculas y espacios, y no aplica
  coincidencias difusas. `TipoCargo` no bloquea el emparejamiento y sus discrepancias
  quedan señaladas.
- Se implementaron los estados `AMBOS`, `SOLO_BANCO` y `SOLO_EFECTIVO`, con montos,
  diferencia, variación, cobertura y cantidad de movimientos por lado.
- `TipoDoc` se clasifica antes de agregar: `BAN*` y prefijos desconocidos son
  **No declaradas**; `F*`, `B*` y `N*` son Facturas, Boletas y Notas de Venta.
- Endpoints protegidos por sesión y permiso `reportes`:
  `POST /api/reports/cargos-banco-comparativo`, `/detalle`, `/export/excel` y
  `/export/pdf`. Los filtros SQL se envían como parámetros y el navegador no aporta
  totales calculados.
- La vista incluye filtros, cuatro KPIs, conteos por estado, cuatro gráficas, tabla
  jerárquica expandible y detalle Banco/Efectivo. El diseño se adapta a escritorio,
  tablet y móvil.
- Excel incluye `Resumen`, `Comparativo`, `Detalle` y `Evolución`, con importes y
  porcentajes numéricos, filtros, encabezados inmovilizados, gráficas y configuración
  horizontal. PDF usa A4 horizontal, portada ejecutiva, tabla paginada, anexo de
  razones sin pareja, usuario y numeración.
- Se añadieron pruebas de normalización, clasificación documental, estados, filtros y
  generación de archivos. Verificación completada: 7/7 pruebas del proyecto aprobadas,
  validación sintáctica correcta y `git diff --check` sin errores. La revisión visual
  comprobó las 4 páginas PDF y las 4 hojas Excel renderizadas.
- Pendiente operativo: ejecutar una consulta autenticada contra Azure SQL con datos
  reales para contrastar los totales finales y probar el rechazo 403 de una empresa
  manipulada.
- Archivos: `server.js`, `lib/cargos-banco-comparativo-report.js`,
  `public/dashboard.html`, `public/script.js`, `public/style.css`,
  `test/cargos-banco-comparativo-report.test.js`, `updates/progress.md`.
- Estado: ✅ implementación local / ⏳ validación integrada con Azure SQL

**09/09/2026** — Terminología Banco vs. Efectivo

- Se adoptó integralmente la denominación **Efectivo** para el lado sin sufijo en la vista,
  filtros, KPIs, gráficas, tabla, detalle, Excel, PDF, pruebas y documentación.
- El contrato del API también fue actualizado: `montoEfectivo`,
  `registrosEfectivo`, `tiposCargoEfectivo`, `SOLO_EFECTIVO` y `efectivo` reemplazan
  los nombres anteriores. Este cambio es incompatible con consumidores externos que
  todavía utilicen el contrato previo.
- La regla de datos permanece intacta: Efectivo comprende las razones que no terminan
  en `(banco)`; la diferencia sigue calculándose como Banco menos Efectivo.
- Estado: ✅

**09/09/2026** — Mejora de gráficas densas y detalle responsive

- Se eliminó el selector manual de agrupación. La evolución ahora elige automáticamente
  vista diaria hasta 45 días, semanal entre 46 y 180, y mensual entre 181 y 366 días;
  la agrupación aplicada se informa en web, Excel y PDF.
- La comparación gráfica permite ordenar por diferencia, efectivo o banco y alternar
  entre Top 12, Top 25 y todas las razones. La vista completa usa altura dinámica y
  desplazamiento vertical para evitar etiquetas comprimidas.
- La dona oculta estados sin datos, muestra porcentajes y total central. El resumen por
  TipoCargo conserva los ocho principales, agrupa el resto en Otros y permite filtrar
  pulsando una barra. La evolución limita etiquetas y puntos visibles según densidad.
- Se corrigió el detalle observado en móvil: el modal ocupa la pantalla completa,
  presenta pestañas Efectivo/Banco y convierte cada movimiento en una ficha legible sin
  desplazamiento horizontal. En escritorio conserva ambas tablas en paralelo.
- Se añadieron cierre por fondo/Escape, bloqueo del scroll de la página, encabezados
  fijos, totales por pestaña y estados de carga/vacío.
- Verificación automatizada: 8/8 pruebas aprobadas, incluyendo límites de agrupación
  automática; sintaxis y formato sin errores.
- Estado: ✅

---

**09/09/2026** — Gráficas independientes y navegación por páginas

- Se reemplazó la cuadrícula de filas compartidas por dos columnas independientes
  en escritorio y una columna en tablet/móvil. Cada área gráfica mantiene su altura.
- Razones: páginas de 10, búsqueda local por razón/empresa, orden por diferencia,
  efectivo o banco, etiquetas con empresa y escala monetaria común entre páginas.
  Se retiraron Top 12/25/Todas y el scroll del canvas.
- TipoCargo: páginas de ocho categorías reales, sin agrupación artificial Otros ni
  cambios de filtros al pulsar barras. Sus controles actualizan solo esa instancia.
- Se deshabilitó el complemento global de etiquetas únicamente en las cuatro gráficas
  del comparativo. Los tooltips conjuntos muestran importes con dos decimales,
  diferencia y variación; los títulos largos se distribuyen en varias líneas.
- Evolución con líneas rectas sin relleno, límite responsive de fechas y conservación
  de picos; dona compacta con total de pares empresa–razón y leyenda externa.
- Se añadieron estados por tarjeta para carga, ausencia de datos y error, con
  recuperación tras una consulta exitosa y colores adaptables a ambos temas.
- Verificación: 8/8 pruebas existentes aprobadas; sintaxis y formato correctos.
  Prueba de Chrome con la página y archivos reales del proyecto y datos simulados:
  390, 768, 1024 y 1440 px, temas claro/oscuro, 0/1/10/11/153 razones, nombres
  repetidos, ceros, negativos, decimales extensos y evolución con un día/pico elevado.
- Se comprobaron navegación, última página, búsqueda, ranking, tooltips táctiles,
  estabilidad de escala/altura e identidad de las otras instancias. Las acciones
  locales generaron cero solicitudes API. También se probaron error de consulta
  y recuperación. Capturas por tarjeta revisadas en la carpeta temporal
  /private/tmp/cb-charts-browser-qa; prueba reproducible de esta sesión:
  /private/tmp/cb-charts-browser-qa.cjs.
- No se modificaron endpoints, respuestas, cálculos ni exportaciones en este ajuste.
  La evidencia visual corresponde a datos simulados, no a una consulta Azure SQL.
- Archivos: public/dashboard.html, public/script.js, public/style.css,
  updates/progress.md.
- Estado: ✅

---

**09/09/2026** — Detalle comparativo amplio y adaptable

- Se corrigió la interferencia de la regla global de `.modal-content` que limitaba
  el detalle a 400 px. El diálogo ahora usa el ancho disponible hasta 1440 px,
  con altura máxima del 92% y desplazamiento interno controlado.
- El encabezado muestra razón, empresa y periodo; el resumen mantiene siempre
  visibles las tarjetas Efectivo/Banco con importe y cantidad de movimientos.
- En escritorio amplio se muestran ambas tablas en paralelo; en anchos intermedios
  se usan pestañas y en móviles el detalle se transforma en fichas sin desplazamiento
  horizontal. Se eliminaron anchos mínimos rígidos y se forzó el ajuste de documentos,
  proveedores y categorías extensos.
- Se añadieron encabezados fijos, estados explícitos de carga, error con Reintentar,
  vacío por cada lado, protección contra respuestas obsoletas, cierre con Escape,
  devolución del foco a la fila, navegación accesible de pestañas y foco contenido.
- Verificación de navegador con Playwright usando la página real y datos simulados:
  390, 768, 1024 y 1440 px, temas claro/oscuro, detalle Chuleta promo
  (Efectivo S/ 80.30 y Banco S/ 40.00), 200 movimientos, documentos largos,
  zoom equivalente 125/150%, lado vacío, error/reintento y respuestas lentas.
  Resultado: PASS; sin desbordamiento horizontal ni recortes en las capturas de
  `/private/tmp/cb-detail-browser-qa`.
- Archivos: public/dashboard.html, public/script.js, public/style.css,
  updates/progress.md.
- Estado: ✅

---

**10/09/2026** — Rediseño visual de Cargo Caja Resultado

- Año inicial tomado del reloj del navegador, sin valor 2025 ni máximo futuro fijo;
  se conserva la selección manual durante la navegación.
- Gráficas en proporción aproximada 65/35, apiladas cuando el contenedor tiene menos
  de 1000 px. Barras con área de 360 px (300 px en móvil), etiquetas monetarias
  exteriores adaptadas al espacio, ceros ocultos y tooltips con dos decimales.
- Dona de hasta 260 px con total central, porcentajes sin solapamiento y Top 8 + Otros.
  Leyenda HTML desplazable con nombres, importes y porcentajes. Los vacíos muestran
  un mensaje; las categorías negativas se listan sin dibujar una distribución inválida.
  Colores y cuadrículas se actualizan al cambiar entre tema claro y oscuro.
- Detalle de hasta 1440 px y 92dvh, pantalla completa con fichas en móvil, encabezado
  y resumen visibles, tablas con textos ajustables y encabezados fijos, fecha/hora
  separadas y un área principal desplazable. Se neutralizan los anchos mínimos de
  tablas globales únicamente dentro de este modal.
- La matriz usa botones accesibles para abrir el detalle. Se conservan los filtros de
  la consulta que generó la matriz; el modal incluye carga, vacío, error/reintento,
  cancelación y protección contra respuestas obsoletas, Escape/fondo, control del foco
  y bloqueo del desplazamiento de la página.
- Se informa el límite existente de 500 movimientos; totales y cantidades provienen
  del desglose completo. El endpoint de detalle admite mes 0 (periodo completo) y
  valida enteros de 0 a 12. Sin cambios en SQL de agregación, permisos, formato de
  respuestas ni exportación Excel.
- Pruebas: 10/10 aprobadas con `npm test`, incluidas dos nuevas de validación del mes;
  sintaxis y `git diff --check` correctos. Chrome/Playwright con archivos reales y API
  simulada: 390/768/1024/1440 px, temas claro/oscuro, zoom equivalente 125/150%,
  años 2026/2027, selección manual, reconciliación de Otros, doce meses con datos,
  vacíos, negativos, importes grandes, nombres largos, 500 registros, error/reintento,
  navegación por teclado y respuestas antiguas resueltas después del cierre o de otra
  apertura. Capturas revisadas en `/private/tmp/cc-browser-qa`; script de esta sesión
  `/private/tmp/cc-browser-qa.cjs`.
- La evidencia corresponde a datos simulados; la comprobación integrada con Azure SQL
  y datos reales sigue pendiente. Se corrige además la descripción de `npm test`.
- Archivos: `public/dashboard.html`, `public/script.js`, `public/style.css`, `server.js`,
  `lib/cargo-resultado-validation.js`, `test/cargo-resultado-validation.test.js`,
  `updates/progress.md`.
- Estado: ✅ implementación y validación local / ⏳ contraste con Azure SQL

**12/09/2026** — Corrección de empresas en Comparativo Banco

- El selector conserva `nombre_visible` como etiqueta y envía `nombre_ventas` como
  identificador operativo. El backend también acepta ambos nombres para mantener
  compatibilidad y los convierte al valor usado por `dbo.v_CargosCajaBanco`.
- El alcance de “Todas” usa exclusivamente nombres operativos autorizados; una empresa
  ajena a la sesión continúa respondiendo 403. Tablas, detalle y exportaciones muestran
  las etiquetas visibles Mar Picante y Abruzzo.
- El estado vacío ahora confirma que la consulta terminó sin movimientos, diferenciándolo
  del mensaje de error de conexión o procesamiento.
- Regresiones automatizadas para Cocineria, Mar Picante/Mar Picante 1,
  Abruzzo/Inversiones Abruzzo Sac, alcance múltiple y rechazo 403. Suite: 13/13.
- Validación integrada en Azure SQL para 01–12/09/2026: Mar Picante, 599 movimientos,
  53 razones y S/ 114,030.18; Abruzzo, 445 movimientos, 41 razones y S/ 71,105.93.
  Consulta y detalle reconciliaron; Excel y PDF generaron archivos válidos.
- Estado: ✅ implementación y validación integrada

---

**06/11/2026** — Seguimiento Abonos Banco

- Nuevo reporte exclusivo para administradores: consulta salidas de `CtaBanco` por fecha, banco/cuenta y documento; agrupa entradas activas de `Caja` por documento, sin limitar su fecha.
- La sede se resuelve con `Caja.Cajero = Tablas.n_numero` y `n_codtabla = 200`; las entradas sin sede se conservan. Los documentos vacíos no se relacionan y los totales se separan por moneda.
- Selección temporal de hasta 1000 salidas entre consultas y exportaciones Excel/PDF generadas desde datos consultados nuevamente. Cada búsqueda admite hasta 1000 salidas y solicita precisar filtros si excede el límite.
- Pruebas locales de agrupación, validación y archivos; prueba HTTP integrada con Azure SQL: muestra del 31/10/2026, cinco salidas, tres entradas y tres sedes resueltas; ambos archivos generados y respuestas 403 para un usuario operador en consulta y exportaciones.
- Vista comprobada en navegador con datos simulados: consulta, sede, selección y ancho móvil de 390 px. Pendiente: conciliación funcional de una muestra con el usuario. La coincidencia de documento es un indicio de relación, no una confirmación del destino.
- Archivos: `server.js`, `lib/seguimiento-abonos.js`, `public/dashboard.html`, `public/script.js`, `public/style.css`, `test/seguimiento-abonos.test.js`.
- Estado: ✅ implementación, revisión visual y prueba integrada / ⏳ conciliación funcional

---

**06/11/2026** — Rediseño de Seguimiento Abonos Banco

- Filtros compactos aislados de la regla global de formularios; sugerencias con debounce de 300 ms, mínimo dos caracteres, teclado, cancelación y filtros exactos opcionales.
- Resultados cerrados por documento, detalle desplegable y paginación local de 20 grupos. Selección por documento con unión de salidas por identificador entre consultas.
- Panel Mi reporte de 340 px en escritorio y panel superpuesto bajo 1100 px, con resumen por moneda, sedes, eliminación y exportaciones bloqueadas mientras se generan.
- Nuevo endpoint administrativo `/api/reports/seguimiento-abonos/sugerencias`; consultas parametrizadas y máximo 15 coincidencias. Las exportaciones mantienen su contrato basado en IDs.
- Validación: 39 pruebas aprobadas, sintaxis y diff sin errores. Revisión en navegador con datos simulados de filtros compactos, agregado al panel y apertura/cierre de selección móvil a 390 px. Falta contrastar las sugerencias con Azure SQL y ampliar las pruebas visuales de estados y temas.
- Estado: ✅ implementación / ⏳ validación integrada de sugerencias

---

**06/11/2026** — Buscador, estados y nombres de moneda

- Etiquetas sin margen negativo, foco fino, campos de 44 px, placeholders orientativos y ayuda de dos caracteres. Sugerencias con banco y cuenta en líneas separadas; controles de limpieza con área táctil propia.
- Estados Con entradas/Sin entrada en verde y ámbar suaves, con variantes oscuras y etiquetas textuales.
- Monedas resueltas mediante Tablas(4) desde Bancos.Moneda y Caja.Moneda con OUTER APPLY de una fila, sin multiplicar ni excluir movimientos. API conserva códigos y añade MonedaNombre/monedaNombre; web, selección, Excel y PDF muestran nombres con fallback al código.
- Validación: 40 pruebas aprobadas; sintaxis y diff correctos. Navegador con datos simulados: sugerencias y selección por teclado, Soles visible, 390/768/1024/1440 px sin desbordamiento horizontal medido y revisión de tema oscuro móvil.
- Pendiente: contraste de la nueva lectura de catálogo con Azure SQL, revisión completa al 200 % y comprobación visual exhaustiva de exportaciones.
- Conformidad del usuario (06/11/2026): diseño aprobado tras los ajustes del buscador, estados y nombres de moneda. Se da por cerrado el ajuste visual solicitado; esta aprobación no sustituye las verificaciones técnicas pendientes.
- Estado: ✅ implementación, pruebas locales y diseño aprobado por el usuario / ⏳ validaciones complementarias

---

**17/11/2026** — Nueva identidad visual Sedimcorp (logo + paleta)

- **Objetivo**: renovar la cara de la web con el nuevo logo e identidad de Sedimcorp (paleta,
  tipografía e isotipo), solo a nivel de diseño, sin afectar la funcionalidad ni el responsive
  existente (breakpoints 1200/992/768/480, drawer móvil y sidebar colapsado).
- **Identidad de referencia**: Azul noche `#1F2D4F`, Azul código `#2F5FC4`, Turquesa `#3DDCC8`,
  Degradado S `#3DDCC8 → #3F6FD8`, Gris niebla `#F4F6FA`; Sora para logotipo y títulos, Inter
  para textos.
- **Paleta (`public/style.css`)**: se redefinieron los tokens existentes de `:root` y
  `[data-theme="dark"]` sin renombrarlos, por lo que todos los módulos (incluidos los estilos
  inline que usan `var(--accent)`) heredan la marca automáticamente. Nuevos tokens:
  `--brand-navy`, `--brand-blue`, `--brand-turquoise`, `--brand-gradient`,
  `--brand-wordmark-accent`, `--sidebar-active-bar`, `--font-heading` y `--font-body`.
  - Claro: fondo gris niebla, texto azul noche, acento azul código (`#2F5FC4`, contraste 5.9:1
    con texto blanco), bordes y sombras con tinte azul noche.
  - Oscuro (base azul noche): fondo `#141D33`, tarjetas `#1F2D4F`, sidebar `#18233F`.
    `--accent` `#5585E8`, elegido por quedar equivalente en contraste al anterior `#3b82f6`
    (sin regresión de legibilidad en botones ni en texto); barra del ítem activo en turquesa.
  - Colores de estado (verde/rojo/ámbar/morado) y series categóricas de gráficas se mantienen.
- **Tipografía**: Google Fonts Sora (400/600/700/800) para h1–h3 y la marca, e Inter
  (400–700) para el texto; Inter estaba declarada pero nunca se cargaba.
- **Login (`public/login.html`)**: se reemplazó `logo_croma.png` (logo antiguo en blanco con
  recuadro gris) por el isotipo en variante clara/negativa según `data-theme` (solo CSS, sin JS
  nuevo; `toggleTheme()` intacto) + wordmark "sedim**corp**" y lema "Transformando ideas en
  soluciones" como texto HTML en Sora/Inter ("corp" azul código en claro / turquesa en oscuro).
  Tarjeta con franja superior en el degradado de marca, radio 16px y halo sutil de fondo;
  botón Ingresar con hover y foco visible. Tamaños reducidos en ≤480px.
- **Sidebar (`public/dashboard.html`)**: isotipo de 28px + wordmark "sedim**corp**" y
  subtítulo "Panel de administración" en una sola línea. Modo colapsado sin cambios.
- **Gráficas (`public/script.js`)**: solo se reemplazó el azul primario `#2563eb → #2F5FC4`
  (y su relleno `rgba`) en las configuraciones de Chart.js; ninguna lógica modificada.
- **Favicon**: `favicon-32.png`, `favicon-192.png` y `apple-touch-icon.png` en ambas páginas
  (la "S" con degradado sobre azul noche, versión "tamaños pequeños").
- **Fix logo roto en el login**: tras la primera implementación el login mostraba la imagen
  rota (solo el texto `alt`) porque `public/brand/` no existía. Los archivos disponibles
  (`Logotipo horizontal — claro y oscuro@2x.png`, `Logotipo principal (vertical)@2x.png`,
  `Versiones, tamaños y paleta@2x.png`) eran láminas de presentación con fondo sólido. Solución:
  - Isotipo claro y negativo recortados de la lámina horizontal (276×300 px) y fondo eliminado
    con desmezcla de alfa en bordes (sin halo), script con `pureimage` del proyecto.
  - Wordmark y lema pasaron a texto HTML (nítidos a cualquier tamaño y adaptables al tema).
  - Favicons generados desde la versión "tamaños pequeños"; el ícono de app con llaves blancas
    se descartó para `apple-touch-icon` porque el fondo blanco borraba las llaves.
  - Si se reciben los SVG oficiales, basta con reemplazar los PNG de `public/brand/`.
- **Verificación**: 40/40 pruebas (`npm test`), `node --check public/script.js` y
  `git diff --check` correctos. Chrome headless vía CDP con los archivos reales y API simulada:
  login 320/390/1280 px y dashboard 390/1024/1440 px en ambos temas, drawer móvil y
  Estadística de Venta; sin desbordamiento horizontal (`scrollWidth == clientWidth`), logo
  correcto según tema y subtítulo de marca en una línea.
- Sin cambios en IDs, eventos, lógica JS, endpoints, SP ni exportaciones Excel/PDF.
- `public/logo.png` y `public/logo_croma.png` quedan sin referencias en el código.
- Conformidad del usuario (17/11/2026): resultado visual aprobado ("quedó perfecto").
- Archivos: `public/style.css`, `public/login.html`, `public/dashboard.html`,
  `public/script.js`, `public/brand/` (nuevo), `updates/progress.md`.
- Estado: ✅ implementación, verificación y diseño aprobado por el usuario

---

**24/11/2026** — Usuario en sesión sobre "Cerrar Sesión" (solo visual)

- En el pie del sidebar, encima de "Cerrar Sesión", se muestra una tarjeta con avatar de
  iniciales (degradado de marca), **nombre completo** (`usuariosweb.nombre`, con
  fallback a `usuario`) y rol. Nombres largos se recortan con elipsis; el tooltip muestra
  el nombre completo y el rol. En sidebar colapsado solo se ve el avatar.
- Sin cambios de backend: el dato ya venía en la sesión (`GET /api/session`).
- `mostrarUsuarioSidebar(user)` en `script.js` usa `textContent` (sin XSS) y va en su
  propio `try/catch` para no afectar el flujo de sesión. El bloque inicia `hidden`.
- Verificación: 40/40 pruebas, `node --check` y `git diff --check` correctos; captura
  Chrome headless 1440 px con sesión simulada.
- Archivos: `public/dashboard.html`, `public/script.js`, `public/style.css`,
  `updates/progress.md`.
- Estado: ✅

---

**27/11/2026** — Nuevo reporte "Ventas por Tipo de Mesa" (Reportes)

- **Objetivo**: comparar las ventas (tickets cancelados, `Ticket_c.Estado = 4`) por tipo
  de mesa, filtrando por empresa, rango de fechas y turno, y ver los tickets que forman
  cada grupo con la suma de `Total`.
- **Reglas** (fuente única en `lib/ventas-mesas-report.js`):
  - Prefijo por empresa: Cocineria `T001-`, Mar Picante 1 `T002-`, Inversiones Abruzzo Sac
    `T005-`, igual que Revisión Nube. `T004-` existe en `Ticket_c`, pero el usuario
    confirmó `T005` para Abruzzo.
  - Turno: 1 = Mañana y 2 = Tarde-Noche; en Cocineria es al revés. 0 = ambos.
  - Grupos excluyentes, de modo que la suma de los grupos es el total general:
    - Atención normal: mesas 1–80 y 121–200
    - Desayunos: 81–120
    - Delivery: 201–209
    - Para llevar: 210–219
    - PedidosYa: 220–230 con Mozo 195
    - Rappi: 220–230 con Mozo 203
    - Otros apps: 220–230 con otro mozo
    - Descarte y obsequios: 231–235
    - Varios: 236–320
    - Sin clasificar: el resto. Solo aparece si tiene datos.
  - "Subtotal Apps" = PedidosYa + Rappi + Otros apps.
- **Backend**:
  - La consulta agrupa por `NroMesa`/`Mozo`/día y la clasificación se hace en JS.
    `whereGrupo()` genera el SQL equivalente para el detalle y las exportaciones.
  - "Comparar con periodo anterior" consulta el periodo inmediatamente anterior de la
    misma duración.
  - El detalle devuelve hasta 5000 tickets; los totales se calculan con una consulta
    aparte y por eso siempre son exactos.
  - Se reutilizan `validarVentasFiltros` (≤ 366 días), `exigirEmpresa(...,'nombre_ventas')`
    y el permiso `reportes`.
- **Vista**:
  - Filtros y 4 KPIs: total, tickets, ticket promedio y grupo líder.
  - Chips de agrupación como en el POS.
  - Gráfica de columnas por grupo, con el periodo anterior opcional y un interruptor
    "Sin Atención normal" para ampliar la escala de los grupos pequeños.
  - Evolución en barras apiladas: diaria, semanal o mensual según el rango (45/180 días).
  - Tabla resumen con barra de porcentaje y variación.
  - Al pulsar una columna, chip o fila se abre debajo el desglose del grupo:
    - resumen del grupo;
    - Top 15 mesas, donde pulsar una barra filtra los tickets por mesa;
    - tabla de tickets con búsqueda, páginas de 50 y la suma al pie. En móvil se
      muestra como fichas.
- **Exportación**: tanto Excel como PDF respetan el chip seleccionado.
  - **Excel**: hojas Resumen (fórmulas y gráfica), Evolución y Tickets. Tickets tiene un
    autofiltro y `SUBTOTAL(109)` al pie, hasta 50 000 filas.
  - **PDF**: A4 horizontal con KPIs, gráfica, resumen y la lista de tickets si son
    ≤ 1500.
- **Cambios mínimos en otros archivos**: `lib/ventas-estadistica-report.js` exporta
  `chartHelpers` y `lib/cargos-banco-comparativo-report.js` exporta `evolutionBucket`.
  No cambia su comportamiento.
- **Verificación**:
  - `npm test`: 51/51, incluidas 11 pruebas nuevas.
  - `node --check` y `git diff --check` sin errores.
  - Conciliación contra Azure SQL (solo lectura):
    - Cocineria 08/09/2021: S/ 2,785.50 y 30 tickets, igual a `SUM(Total)` directo.
    - 01–26/11/2026, las tres empresas: el total de cada grupo coincide con la consulta
      de detalle, y Turno 1 + Turno 2 = Ambos.
  - HTTP con sesión simulada de Supervisor (Cocineria y Mar Picante):
    - Abruzzo → 403;
    - grupo inválido → 400;
    - Excel y PDF generados.
  - Chrome headless a 1440, 1024 (oscuro) y 390 px: sin desbordamiento horizontal y sin
    errores de consola.
- **Observación de datos**: en 220–230, Mar Picante y Abruzzo no usan los mozos 195/203,
  así que sus ventas en esas mesas aparecen en "Otros apps" (Mar Picante, 01–26/11/2026:
  52 tickets, S/ 5,174).
- Archivos: `lib/ventas-mesas-report.js` (nuevo), `test/ventas-mesas-report.test.js`
  (nuevo), `server.js`, `public/dashboard.html`, `public/script.js`, `public/style.css`,
  `lib/ventas-estadistica-report.js`, `lib/cargos-banco-comparativo-report.js`,
  `updates/progress.md`.
- Estado: ✅ implementación y validación local con datos reales / ⏳ conformidad del usuario

---

**30/11/2026** — Nuevo módulo "Estados Resultados" › "Estado Resultados Restaurante" (v1: Resumen)

- **Ubicación**: grupo Control, debajo de Reportes, con el submenú "Estados Resultados" y la
  opción "Estado Resultados Restaurante".
- **Permiso**: es un permiso nuevo, `estados_resultados` (`data-module`). Primero hay que
  ejecutar `sql/setup_estados_resultados.sql`, que es re-ejecutable y lo asigna al Administrador.
  Las empresas se validan con `exigirEmpresa(..., 'tabla200_numero')`.
- **Fuente**: `sp_Estado_Resultados @empresa, @mes, @anio` → `R_Estado_Resultado`.
  - Hallazgos al leer la BD (solo lectura):
    - el SP escribe en tablas globales, sin clave de sesión;
    - si el mes no tiene ventas, falla con división por cero (error 8134);
    - la tabla no tiene columna de orden.
  - Por eso el backend hace lo siguiente:
    - ejecuta el SP dentro de una transacción con `sp_getapplock` exclusivo (`Transaction`, 10 s);
    - lee el resumen y hace **ROLLBACK**, de modo que la web no deja cambios en las tablas que usa el ERP
      ni mezcla datos entre usuarios simultáneos;
    - responde 422 cuando el mes no tiene ventas y 503 cuando el lock está ocupado.
  - El SP no se modificó.
- **Reglas** (en `lib/estado-resultados-report.js`):
  - El orden del estado financiero es fijo: se identifica cada fila por código y, en los
    subtotales, por descripción.
  - Las filas desconocidas se agregan al final, los montos nulos se toman como 0 y se valida
    el filtro de mes y año (no se aceptan meses futuros).
  - Los códigos no se muestran, pero viajan en el JSON y quedan en una columna oculta del Excel.
- **Vista**:
  - Filtros de empresa, mes y año. Por defecto se muestra el último mes cerrado.
  - Hero con la campana de servicio, el título, la empresa, el período y la moneda, junto
    con un badge del margen neto.
  - 4 KPIs con icono y mini barra.
  - Tarjeta "Resumen de resultados", con:
    - icono y signo + / − / = en cada concepto;
    - `%` con barra proporcional;
    - subtotales resaltados;
    - Utilidad Neta en una banda verde, que pasa a roja si hay pérdida.
  - Dona "¿A dónde va cada S/ 1 vendido?" y cascada "De las ventas a la utilidad neta".
  - Estados de carga, sin ventas, sin acceso y ocupado.
  - Funciona en tema claro y oscuro.
- **Exportación**:
  - **Excel**: resumen con formato de marca, `%` con su símbolo, código oculto y las 2 gráficas.
  - **PDF**: A4 vertical en una sola página, con encabezado y cloche vectorial, KPIs, tabla y
    las 2 gráficas.
  - Ambos usan los mismos valores del SP; no se recalculan porcentajes.
- **Verificación**:
  - `npm test`: 57/57, incluidas 6 pruebas nuevas.
  - `node --check` y `git diff --check` sin errores.
  - HTTP con token simulado:
    - sin permiso → 403;
    - empresa no asignada → 403;
    - mes inválido o futuro → 400;
    - mes sin ventas → 422.
  - Dos peticiones simultáneas (Cocineria y Mar Picante, 10/2026) devolvieron cada una sus
    propios datos, iguales a la ejecución directa del SP. `R_Estado_Resultado` quedó intacta
    tras todas las pruebas.
  - Excel y PDF generados.
  - Chrome con emulación CDP a 1440, 1024 (oscuro) y 390 px (ambos temas): sin desbordamiento
    horizontal ni errores de consola.
- **Pendiente**: agregar el detalle por cuentas, los indicadores y la clasificación de cuentas
  de la referencia cuando las otras tablas estén mejor estructuradas.
- Archivos: `lib/estado-resultados-report.js` (nuevo), `test/estado-resultados-report.test.js`
  (nuevo), `sql/setup_estados_resultados.sql` (nuevo), `server.js`, `public/dashboard.html`,
  `public/script.js`, `public/style.css`, `updates/progress.md`.
- Estado: ✅ implementación y validación local con datos reales / ⏳ ejecutar el script SQL y conformidad del usuario

---

**01/12/2026** — Estado Resultados Restaurante: cascada legible en celular (ajuste visual)

- **Problema** (reportado en producción desde un iPhone): en la cascada "De las ventas a la utilidad
  neta", las 8 barras verticales quedaban de unos 40 px de ancho, mientras que las etiquetas de
  valor (`S/ 329.9 k`) miden unos 55 px. Por eso se montaban entre barras vecinas
  ("S/ 329.9 kS/ 87.3 k") y los nombres del eje se pegaban ("operativosoperativa").
- **Solución**: cuando el contenedor mide menos de 620 px (el mismo umbral `compacto` de antes),
  la cascada se dibuja **horizontal** (`indexAxis: 'y'`):
  - cada concepto ocupa su propia fila, con el nombre completo a la izquierda y el valor a la
    derecha de su barra;
  - se mantiene la lectura de cascada: cada barra flotante parte del subtotal anterior;
  - el área de dibujo tiene un margen derecho de 66 px para que el valor de la barra más larga
    no se corte;
  - el eje de montos usa como máximo 4 marcas, sin rotación;
  - por debajo de 300 px de contenedor (pantallas de 320 px), los nombres pasan a dos líneas.
  - Clase nueva `.er-waterfall-stage.is-horizontal` (360 px de alto). Al girar el celular o
    redimensionar, el re-render existente cambia de modo automáticamente.
- **Sin cambios**: escritorio y tablet (≥ 620 px) se ven idénticos píxel a píxel; los datos, el
  backend y el PNG de Excel/PDF (`lib/estado-resultados-report.js`) no se tocaron.
- **Verificación**:
  - `npm test`: 57/57.
  - `node --check` y `git diff --check` sin errores.
  - Chrome headless con emulación CDP, ejecutando el código real de `erRenderCharts` con datos del
    caso reportado:
    - 320, 360, 390, 430 y 600 px: ninguna etiqueta se superpone ni se corta y no hay
      desbordamiento horizontal;
    - 390 px en tema oscuro y con un mes en pérdida (barras rojas con valores negativos);
    - 1024 y 1440 px idénticos al original;
    - el paso de 390 a 1024 px y de vuelta re-renderiza correctamente;
    - sin errores de consola.
- Archivos: `public/script.js`, `public/style.css`, `updates/progress.md`.
- Estado: ✅ implementación y validación local / ⏳ desplegar y conformidad del usuario en su celular

---

**05/12/2026** — Gestión de Recetas: insumos Tipo 1 y Tipo 2 con etiqueta de tipo

- **Pedido**: el buscador de insumos solo traía productos `Tipo = 1`. Ahora también incluye
  `Tipo = 2`. Según `Tablas` (`n_codtabla = 10`): 1 = Insumo, 2 = Insumo - Producto.
- **Backend** (`server.js`):
  - `GET /api/recetas/insumos/buscar` filtra `P.Tipo IN (1, 2)` y devuelve `Tipo` y `TipoNombre`
    (`LEFT JOIN Tablas TT ON TT.n_codtabla = 10`). El filtro por empresa (02 → 02%/07%), `TOP 20`
    y el orden no cambian.
  - `GET /api/recetas/:codProd` también devuelve `Tipo` y `TipoNombre`.
  - `POST /api/recetas` y la tabla `Recetas` **sin cambios**.
- **Frontend**:
  - Etiqueta tipo pill (`badgeTipoInsumo`) junto al nombre, en las sugerencias y en la tabla de la
    receta: verde = Insumo, ámbar = Insumo - Producto, gris para otros tipos de recetas antiguas.
    Incluye variante para tema oscuro.
  - No se agregó ninguna columna, así que la tabla en celular no cambia.
  - Nombres y códigos se escapan con `escapeHtmlCfg`.
  - El label del buscador pasa a decir "Buscar Insumo / Insumo - Producto".
- Archivos: `server.js`, `public/script.js`, `public/dashboard.html`, `public/style.css`.
- Estado: ✅ implementación / ⏳ validar con datos reales y desplegar

---

**07/12/2026** — Comparativo Banco: tarjeta KPI "Total" (Efectivo + Banco)

- **Pedido**: mostrar el total combinado justo después de la tarjeta Banco.
- **Backend** (`lib/cargos-banco-comparativo-report.js`): `kpis.montoTotal` y `kpis.registrosTotal`
  se calculan en el servidor, junto a los demás KPIs; diferencia y cobertura no cambian.
- **Vista**: orden Efectivo → Banco → **Total** (borde ámbar, "Efectivo + banco · N mov.") →
  Diferencia neta → Cobertura. La grilla usa container queries sobre `.cb-kpi-wrap`
  (ancho real del contenido, con o sin sidebar):
  - ≥ 1250 px: las 5 tarjetas en una fila;
  - 560–1249 px (tablet/escritorio angosto): 3 montos arriba + 2 indicadores abajo, sin tarjeta huérfana;
  - < 560 px (celular): 1 columna, igual que antes.
  - Clase modificadora `cb-kpi-grid--five`: Ventas por Tipo de Mesa (que reutiliza `cb-kpi-grid`) no cambia.
- **Exportación**: Excel (Resumen) y PDF (portada) muestran también la tarjeta TOTAL.
- **Verificación**: `npm test` 57/57 (nueva aserción de `montoTotal`/`registrosTotal`),
  `node --check` y `git diff --check` sin errores; render headless a 1600, 1100, 820 y 500 px sin desbordamiento.
- Archivos: `lib/cargos-banco-comparativo-report.js`, `public/dashboard.html`, `public/script.js`,
  `public/style.css`, `test/cargos-banco-comparativo-report.test.js`, `updates/progress.md`.
- **Incidencia (07/12/2026)**: en una prueba la tarjeta mostró `S/ 0.00` porque el navegador usó un
  `script.js` en caché junto al HTML nuevo; el código sí calcula el total. Solución: `dashboard.html` carga
  `style.css?v=20261207` y `script.js?v=20261207`. **Al cambiar `script.js` o `style.css`, subir ese valor `v`**.
  - Resuelto: tras reiniciar el servidor y recargar la página, el usuario confirmó que la tarjeta muestra
    el total correcto (ejemplo de la captura: S/ 615,618.25 + S/ 275,102.35 = **S/ 890,720.60**, 5,010 mov.).
- Estado: ✅ implementación y conformidad del usuario (07/12/2026) / ⏳ commit y despliegue

---

**07/12/2026** — Ventas por Tipo de Mesa: pestaña "Análisis por horas"

- **Pedido del cliente**: saber cuántas mesas dejan de atender en el turno y a qué hora.
- **Datos** (consulta de estructura y perfil de solo lectura en Azure SQL):
  - `Ticket_c.Fecha` (smalldatetime) es el único campo de tiempo y guarda la hora (1 de 7,072
    tickets de 11/2026 sin hora). El usuario confirmó que es la **hora de apertura de la mesa**.
  - No hay hora de cierre: `Ticket_d` no tiene fecha y `Pagos_Tickets.Fecha` guarda solo el día.
    Por eso no se calcula ocupación real ni tiempos muertos; todo se expresa como aperturas.
  - El turno noche cruza la medianoche (Cocineria, Turno 1, aperturas entre las 00:00 y las 00:59).
- **Reglas** (`lib/ventas-mesas-horas.js`, módulo nuevo):
  - Día operativo con corte a las 05:00: las aperturas de 00:00 a 04:59 cuentan en la noche
    anterior. El conjunto de tickets es el mismo que el del reporte principal.
  - Universo (confirmado por el usuario): mesas con al menos un ticket en el día operativo,
    dentro del tipo de mesa, turno y rango horario elegidos.
  - Por franja (30 o 60 min): mesas con apertura y sin apertura (promedio por día), aperturas y total.
  - Última apertura de cada mesa en su turno, por día: distribución por franja y % acumulado.
  - KPIs: mesas con atención, hora pico, hora desde la cual el 50% ya no reabre y última apertura promedio.
  - Mapa de calor mesa × franja con la última apertura promedio de cada mesa.
- **Backend**: `POST /api/reports/ventas-mesas/horas` (permiso `reportes`, `exigirEmpresa`,
  `validarVentasFiltros`, `grupo`, `franja`, `horaDesde`, `horaHasta`). La consulta agrupa por mesa,
  mozo, turno, día operativo y media hora. Excel agrega la hoja "Por horas" (tabla y mapa de calor
  coloreado); PDF agrega la página "Análisis por horas" (KPIs, gráfica y tabla).
- **Vista**: pestañas "Resumen por tipo" / "Análisis por horas" (navegables con teclado); los chips
  de agrupación aplican a ambas. Filtros de franja y de rango horario, 4 KPIs, gráfica apilada con/sin
  apertura, gráfica de última apertura con % acumulado y mapa de calor con primera columna fija y
  desplazamiento propio. Con "Ambos turnos" se advierte que las gráficas suman los dos turnos.
- **Verificación**:
  - `npm test`: 63/63 (6 pruebas nuevas en `test/ventas-mesas-horas.test.js`); `node --check` y `git diff --check` sin errores.
  - Conciliación con Azure SQL (Cocineria, Atención normal, 11/2026): 2,049 aperturas y S/ 264,793.60,
    iguales a la consulta directa. Turno 2: pico 13:00–14:00 (13.2 de 28.1 mesas) y el 50% ya no reabre
    desde las 15:00. Turno 1: pico 20:00–21:00 y el 50% ya no reabre desde las 22:00.
  - HTTP con token simulado de Supervisor: Abruzzo → 403; rango horario invertido o franja de 15 min → 400;
    sin sesión → 401; Excel y PDF generados y revisados visualmente (60 y 30 min).
  - Arnés con el CSS, el marcado y las funciones reales, con datos del endpoint: 1440, 820 (oscuro) y
    500 px sin desbordamiento horizontal.
- **Pendiente**: probar las pestañas dentro del dashboard con una sesión real (el arnés no incluye el
  resto de la página) y obtener la conformidad del cliente.
- Archivos: `lib/ventas-mesas-horas.js` (nuevo), `test/ventas-mesas-horas.test.js` (nuevo), `server.js`,
  `lib/ventas-mesas-report.js`, `public/dashboard.html`, `public/script.js`, `public/style.css`, `updates/progress.md`.
- Estado: ✅ implementación y validación con datos reales / ⏳ prueba en el dashboard con sesión real y conformidad del cliente

---

**11/12/2026** — Nuevo reporte "Estados Resultados" › "Ingresos VS Egresos" con agrupaciones personalizables

- **Pedido**: reemplazar las tablas dinámicas que el cliente arma a mano sobre `t_balance`
  (archivo `t_balanceAnterior.xlsx`, hojas Dinámica 1 y 3). El reporte mantiene la lectura VS y
  une los egresos de Caja y de Banco por categoría, sin perder la etiqueta de origen. El usuario
  puede definir y guardar sus propias equivalencias.
- **Hallazgos en BD** (solo lectura):
  - `sp_Balance_Calculo_anterior` hace `delete t_balance`, que es una tabla global.
  - Todo lo bancario que no es pago a proveedor cae en la categoría literal **CtaBancos**.
  - En `Tablas` 27 (clases bancarias), `conversion = 0` en todas las filas: no hay ningún vínculo con
    las categorías de `Tablas` 49. Por eso AFP, CTS, Sueldos ESSALUD, Sunat Igv, etc. no se unían.
  - Las razones difieren en mayúsculas (`sueldos operativos` / `Sueldos Operativos`).
- **Ejecución**: igual que Estado Resultados.
  - Transacción con `sp_getapplock` exclusivo de 10 s, lectura de `t_balance` filtrada por empresa
    y **ROLLBACK**. El SP no se modificó.
  - Responde 503 si el lock está ocupado.
- **Agrupación** (`lib/ingresos-egresos-agrupacion.js`, módulo isomórfico):
  - El servidor lo usa con `require` y el navegador lo carga como `/js/ive-agrupacion.js`, así la
    pantalla y las exportaciones agrupan igual.
  - Modos:
    - **Original del ERP**: Caja y Banco por separado.
    - **Automática**: une Caja y Banco por categoría y razón, sin distinguir mayúsculas ni tildes.
    - **Esquema**: la automática más las reglas del usuario.
  - Cada regla tiene la forma `origen? + categoría + razón? → grupo (+ concepto)`. La regla de razón
    gana a la de categoría completa, y la de origen concreto a la de "ambos". Si se indica concepto,
    se fusiona con un concepto existente.
  - Invariante: agrupar nunca cambia los totales. Hay una prueba con 40 combinaciones aleatorias de reglas.
  - **Sugerencias automáticas**: los destinos son los grupos del mes más el catálogo `Tablas` 49.
    - Razón que se llama igual que otro grupo: Gerardo › Sueldos → Sueldos.
    - Razón que empieza con el nombre de un grupo: Sueldos ESSALUD → Sueldos, Sunat Igv → Sunat,
      Comision Tarjeta IZIPAY → Comision Tarjetas.
    - Diccionario de planilla y financieros: AFP, CTS, Liquidación, Adelantos → Sueldos;
      Gas Finan → Gastos Financieros.
    - En Cocineria 11/2026 se sugieren 20 equivalencias: 15 de las 19 razones de CtaBancos más
      Gerardo/Oficina › Sueldos, entre otras.
- **Esquemas** (tabla nueva `IvE_Esquemas`, script `sql/setup_ingresos_egresos.sql`):
  - Son por empresa, compartidos y con nombre. Los guarda cualquier usuario con `estados_resultados`;
    solo el Administrador marca el predeterminado, que es el que se abre por defecto.
  - Concurrencia optimista con `version`: si otro usuario guardó antes, responde 409.
  - Índices únicos filtrados: un nombre activo y un solo predeterminado por empresa. `CHECK ISJSON`.
    La baja es lógica.
  - Si la tabla aún no existe, el reporte y las exportaciones funcionan igual y el guardado responde
    503 con instrucciones.
- **Vista**:
  - Filtros Empresa / Mes / Año / Agrupación.
  - Hero con un badge Superávit/Déficit y la cobertura (Ingresos ÷ Egresos).
  - **Marcador VS**: tarjetas de Ingresos y Egresos con el desglose Caja/Banco, más el resultado y
    los netos por origen. Usa container queries: 3 columnas, luego 2 + 1 y en celular apilado.
  - Aviso "N razones bancarias siguen en CtaBancos".
  - Gráficas **Balanza VS** y **¿En qué se va el dinero?** (Top 10 apilado por Caja/Banco).
  - **Tabla**:
    - columnas Grupo/Concepto × Caja/Banco/Total/% sección, con grupos contraíbles;
    - pills de origen (Caja ámbar, Banco azul) e ícono de reasignado con la procedencia en un tooltip;
    - búsqueda, orden y "⋯ Mover/Unir" directamente desde la fila.
  - **Panel "Personalizar"**:
    - es un drawer: en pantallas de 1500 px o más el reporte sigue visible al lado; en pantallas
      menores aparece con un fondo oscurecido;
    - pestañas Sugerencias (aceptar, ignorar u otro destino), Grupos (arrastrar y soltar, menú
      "Mover a…" accesible y táctil, unir conceptos, renombrar, mover una categoría completa, grupo
      nuevo) y Reglas (en lenguaje natural, con el aviso "sin movimientos este mes");
    - deshacer con toast y Ctrl/Cmd+Z, garantía visible de totales intactos y aviso `beforeunload`
      si hay cambios sin guardar.
- **Exportación** (`lib/ingresos-egresos-report.js`): exporta la agrupación en pantalla, incluso si
  todavía no está guardada.
  - **Excel**:
    - hoja con el resumen VS y la tabla Caja/Banco/Total; los conceptos tienen `outlineLevel` para
      contraerse como en una tabla dinámica, y se incluye la procedencia de lo reasignado;
    - hoja de Gráficas;
    - hoja **Detalle** plana con autofiltro (Origen, Categoría/Razón ERP, Grupo, Concepto, Importe),
      lista para una tabla dinámica propia;
    - hoja **Agrupación** con las reglas aplicadas.
  - **PDF**:
    - portada con el marcador VS y las 2 gráficas;
    - tabla paginada con pills Caja/Banco;
    - pie con el esquema y el usuario.
- **Verificación**:
  - `npm test`: 81/81, con 18 pruebas nuevas y el fixture `test/fixtures/t-balance-cocineria.json`
    (las 150 filas del Excel de referencia). `node --check` y `git diff --check` sin errores.
  - Conciliación con Azure SQL: Cocineria 11/2026 devolvió exactamente lo mismo que la Dinámica 1
    (81,778.68 / 248,071.92 / −100,912.92 / −231,819.16 / **−2,881.48**).
  - Tres peticiones simultáneas (Cocineria, Mar Picante y Abruzzo) devolvieron cada una sus datos, y
    `t_balance` quedó intacta (150 filas, −2,881.48).
  - HTTP con token simulado:
    - sin sesión → 401;
    - sin permiso o empresa no asignada → 403, también en exportaciones y esquemas;
    - año futuro o mes inválido → 400;
    - regla inválida → 400;
    - predeterminado sin ser Administrador → 403;
    - guardar sin tabla → 503.
  - Excel y PDF generados por HTTP con un esquema en borrador. Sueldos une Caja + Banco
    (S/ 101,229.10) y los totales no cambian.
  - `sql/setup_ingresos_egresos.sql` se ejecutó dos veces dentro de una transacción con ROLLBACK:
    - funciona y es re-ejecutable;
    - rechaza nombres duplicados (2601), JSON inválido (547) y un segundo predeterminado (2601);
    - con una `version` vieja actualiza 0 filas;
    - tras el ROLLBACK la tabla no existe.
  - Chrome headless (CDP) con el dashboard real y token simulado:
    - 1440 y 1600 px (con el panel), 1024 px oscuro y 390 px oscuro, sin desbordamiento horizontal ni
      errores de consola;
    - flujo ignorar → deshacer → aceptar → mover categoría → descartar verificado.
- **Activación (11/12/2026)**: `sql/setup_ingresos_egresos.sql` se ejecutó en Azure SQL. Se crearon
  `IvE_Esquemas`, `PK` y los índices filtrados `UX_IvE_Esquemas_nombre` y `UX_IvE_Esquemas_predeterminado`.
  - Prueba por HTTP con token simulado:
    - crear (201);
    - nombre duplicado (409);
    - actualizar con versión vigente (200) y con versión vieja (409 "Otro usuario modificó…");
    - predeterminado como Supervisor (403) y como Administrador (200);
    - el reporte lista el esquema con `predeterminado` y sus `ignoradas`;
    - exportar por `esquemaId` (200);
    - eliminar (200);
    - editar, borrar o exportar con el esquema de una empresa no asignada (403).
  - Prueba en el dashboard (Chrome headless): aceptar las 20 sugerencias → Guardar como (versión 1)
    → mover Gerardo → Guardar (versión 2) → marcar ★ predeterminado → eliminar, sin errores de consola.
  - Las filas de prueba (`__prueba_claude*`) se borraron físicamente al terminar: la tabla quedó vacía.
- **Corrección (11/12/2026)**: en el menú `⋯` de un concepto, «Mover a otro grupo…», «Unir con otro
  concepto…» y «Mover toda la categoría…» no hacían nada. El ítem pulsado se retiraba del DOM al abrir el
  submenú, y el listener global de "clic fuera" lo tomaba como externo y cerraba el submenú en el mismo
  clic. Ahora ese listener ignora los clics cuyo destino ya no está en el documento
  (`event.target.isConnected`). `script.js?v=20261211b`.
  - Verificado por el usuario en el dashboard (11/12/2026): el submenú de destinos se abre y el
    concepto se mueve al grupo elegido.
- **Pendiente**:
  - Probar la edición concurrente desde dos navegadores con sesiones reales.
  - Conformidad del cliente.
  - A futuro, estas equivalencias podrían alimentar `Tablas(27).conversion` en el ERP.
- Archivos:
  - nuevos: `lib/ingresos-egresos-agrupacion.js`, `lib/ingresos-egresos-report.js`,
    `sql/setup_ingresos_egresos.sql`, `test/ingresos-egresos-agrupacion.test.js`,
    `test/ingresos-egresos-report.test.js`, `test/fixtures/t-balance-cocineria.json`;
  - modificados: `server.js`, `public/dashboard.html`, `public/script.js`, `public/style.css`
    (`style.css?v=20261211`, `script.js?v=20261211b` tras la corrección), `updates/progress.md`.
- Estado: ✅ implementación, script SQL ejecutado y validación con datos reales / ⏳ despliegue y conformidad del cliente


**13/12/2026** — Adelanto Nota Venta (tipo 11) como Efectivo / Caja en Estadística de Venta e Ingresos VS Egresos
- Contexto: en noviembre (Cocineria), DEPÓSITOS de Estadística de Venta (249,681.12) no coincidía con Banco de
  Ingresos VS Egresos (248,401.92, ya corregido el faltante Niubiz de S/ 330 del 16/11). La diferencia de
  S/ 1,279.20 eran pagos tipo 11 "Adelanto Nota Venta": están en `ventas_Est`, pero no se abonan a `CtaBanco`
  (`sp_abonos_banco` los calcula y no los inserta, y eso es correcto). A pedido del cliente, ahora se reportan
  como efectivo / Caja con el nombre **"Ventas sin documento (Notas de Venta)"**.
- **Cambio en la nube (único)**: `ALTER` de `sp_Balance_Calculo_anterior` (13/12/2026 18:38 UTC). Se agregó el
  bloque `--1b` después de "--1 Ingresos Caja": suma `ventas_Est.Soles` con `Tipo=11` de la empresa (cruce por
  nombre con `Tablas 200`) y mes/año, y si es distinto de 0 inserta
  `1.Ingresos Caja / Caja / Ventas sin documento (Notas de Venta)` en `t_balance`. El resto del SP no cambió.
  - Respaldo previo: `sql/respaldos/sp_Balance_Calculo_anterior_2026-12-13.sql` (para restaurar, cambiar CREATE
    por ALTER). Script aplicado: `sql/alter_sp_Balance_Calculo_anterior_notas_venta.sql`.
  - No se tocaron `sp_Ventas_estadistica`, `sp_Ventas_Cierres`, `sp_abonos_banco`, `sp_Balance_Calculo`,
    `sp_Balance_V1`, `sp_Balance_V2` ni las tablas `CtaBanco`, `Caja` y `ventas_Est`.
  - Comparación de `t_balance` antes y después (con ROLLBACK): Cocineria oct/nov/dic solo suma una fila nueva
    (632.00 / 1,279.20 / 4,331.60). Terminal, Mar Picante 1 y Abruzzo quedan idénticas (no tienen tipo 11).
- **Estadística de Venta (web)**: el tipo 11 suma en EFECTIVO y se muestra como "Ventas sin documento (Notas
  de Venta)" en la vista, el Excel y el PDF. Aplica a todas las empresas y meses.
  - `lib/ventas-estadistica-report.js`: `TIPOS_EFECTIVO = [0, 11]`, `esTipoEfectivo()`, `etiquetaTipoCobro()`.
  - `server.js` (`obtenerEstadisticaVentas`): usa `etiquetaTipoCobro` para el nombre del tipo de cobro.
  - `public/script.js`: `VE_TIPOS_EFECTIVO` en los indicadores y la dona. Se corrigió `efectivo = soles` por
    `efectivo += soles` en `renderKPIsVentas`. `script.js?v=20261213`.
- **Ingresos VS Egresos (web)**: no requirió cambios. La fila nueva aparece como grupo propio de ingresos, solo
  en Caja. Los esquemas no se afectan porque sus reglas solo aplican a egresos.
- Verificación con datos reales, Cocineria nov 2026: Efectivo = Caja = 83,057.88 y Depósitos = Banco =
  248,401.92. Tests: 83/83 (2 nuevos). El usuario confirmó Ingresos VS Egresos en el dashboard e hizo el
  commit; la prueba de Estadística de Venta en producción quedó en curso.
- Archivos:
  - nuevos: `sql/alter_sp_Balance_Calculo_anterior_notas_venta.sql`,
    `sql/respaldos/sp_Balance_Calculo_anterior_2026-12-13.sql`;
  - modificados: `lib/ventas-estadistica-report.js`, `server.js`, `public/script.js`, `public/dashboard.html`,
    `test/ventas-estadistica-report.test.js`, `test/ingresos-egresos-agrupacion.test.js`, `updates/progress.md`.
- Nota: `ventas_Est` existe desde el 26/08/2026; los meses anteriores no muestran la fila nueva.
- Análisis posterior de las diferencias de Mar Picante 1 y Abruzzo (noviembre): ver `updates/pendientes.md`.
- Estado: ✅ SP aplicado en Azure SQL y validado con datos reales / ⏳ confirmación de Estadística de Venta en producción


**14/12/2026** — Eliminación del abono BAN1-002535 en `CtaBanco` (Mar Picante 1, BBVA MP(4))
- Contexto: abono manual "Desde Caja P.E" de 1,011.00 del 16/11/2026 (Numero 68229, cuenta 0000000101010,
  Tipo 2, Clase 5 "Transferencia desde Caja"). El cliente indicó que se creó por error humano y confirmó con el
  estado de cuenta del BBVA que no hubo ese depósito.
- Revisión previa (solo lectura): una sola fila, sin contraparte en `Caja`, sin triggers en `CtaBanco` ni en
  la base, y ninguna tabla con llave foránea hacia `CtaBanco`. No se tocó `CtaBancoBack`, que es una copia
  de respaldo y conserva la fila.
- **Cambio en la nube (único)**: `DELETE` de 1 fila de `CtaBanco` (14/12/2026). El script valida todos los
  campos de la fila, revisa que no exista en `Caja` y revierte la transacción si el borrado no afecta exactamente
  1 fila. Antes se probó en seco con ROLLBACK.
  - Respaldo: `sql/respaldos/ctabanco_BAN1-002535_2026-12-14.sql` (reinserta la fila con el mismo Numero).
    Script aplicado: `sql/eliminar_ctabanco_BAN1-002535.sql`.
- Verificación: la fila ya no está en `CtaBanco`. La cuenta BBVA MP(4) pasa de 253 a 252 movimientos y su saldo
  de 0.00 a −1,011.00, como se esperaba. Banco de Mar Picante 1 en noviembre, con el criterio de Ingresos VS
  Egresos (Clase 4), sigue en 235,484.80. `v_BancosIngreso` y `sp_Estado_Resultados`, que incluyen la Clase 5,
  bajan 1,011.00.
- Estado: ✅ ejecutado y verificado en Azure SQL


**14/12/2026** — Eliminación de 9 abonos "Desde Caja P.E" en `CtaBanco` (Mar Picante 1, BBVA MP(4))
- Contexto: estos 9 abonos manuales explicaban la diferencia de +8,601.30 entre Banco (Ingresos VS Egresos) y
  Depósitos (Estadística de Venta) de Mar Picante 1 en noviembre. El cliente indicó que corresponden a
  documentos eliminados que nunca se procesaron, por un problema del ERP que ya se corrigió.
  Son BAN1-002494 a 002498, 002533, 002534, 002536 y 002537 (Numero 67620–67624, 68227, 68228, 68230 y
  68237), todos Tipo 2 y Clase 4, con fechas del 06/11 al 18/11/2026.
- Revisión previa (solo lectura): sin contraparte en `Caja`, sin triggers y sin tablas con llave foránea hacia
  `CtaBanco`. `CtaBancoBack` conserva las 9 filas.
- **Cambio en la nube (único)**: `DELETE` de 9 filas de `CtaBanco` (14/12/2026). El script valida cada fila
  campo por campo, revisa que no existan en `Caja` y revierte la transacción si el borrado no afecta
  exactamente 9 filas. Antes se probó en seco con ROLLBACK.
  - Respaldo: `sql/respaldos/ctabanco_BAN1_POS_externo_9_docs_2026-12-14.sql` (reinserta las filas con el mismo
    Numero). Script aplicado: `sql/eliminar_ctabanco_BAN1_POS_externo_9_docs.sql`.
- Verificación:
  - `sp_Balance_Calculo_anterior` (Mar Picante 1, nov 2026, ejecutado con ROLLBACK): Ingresos Banco =
    **226,883.50**, igual a Depósitos de Estadística de Venta.
  - Saldo de BBVA MP(4): de −1,011.00 a −9,612.30 (243 movimientos). El saldo de las demás cuentas no cambia
    (210,650.87).
- Queda para revisar con el cliente:
  - Las salidas de BBVA MP(4) que se pagaron con estos abonos: BAN1-002492 (4,400.00 a Caja MP1, 11/11) y
    BAN1-002538 (5,500.00 al BCP, 19/11).
  - El P.E de octubre BAN1-002539 (896.90), de la misma serie.
- Estado: ✅ ejecutado y verificado en Azure SQL


**14/12/2026** — Fila de Caja faltante de la boleta B001-236164 (Mar Picante 1)
- Contexto: tras la corrección de filas de Caja que hizo el cajero (se quitaron la fila duplicada de 364.00 de
  B001-236781 y la de 60.00 de B001-236163), Caja de noviembre quedó en 114,432.00 contra 114,636.00 de ventas
  en efectivo. La diferencia (−204.00) era la boleta B001-236164.
- Revisión (solo lectura): la venta está completa en `Doccab`/`Docdet` (204.00, cliente 11123, turno Día),
  `ventas_Est` (Efectivo, 12:54, ticket T002-095088), `Pagos_Tickets` (204.00 en efectivo) y `CtaCliente`
  (cancelada). Solo faltaba su fila de ingreso por venta en `Caja` (Tipo 2, Razón 1). No había copia en
  `cajaborrados`. El cajero confirmó que los 204.00 entraron en el turno Día del 09/11.
- **Cambio en la nube (único)**: `INSERT` de 1 fila en `Caja` (Numero 477182), con el mismo formato que las
  boletas vecinas y fecha 09/11/2026 12:54. No se registró desde el ERP porque la pantalla de Caja usa la fecha
  del día y la fila habría caído en diciembre. El script revisa que no exista ya la fila y que la boleta siga
  vigente por 204.00; antes se probó en seco con ROLLBACK.
  - Script aplicado: `sql/insertar_caja_B001-236164.sql`. Para deshacer:
    `sql/respaldos/caja_B001-236164_deshacer_2026-12-14.sql`.
- Verificación: `sp_Balance_Calculo_anterior` (Mar Picante 1, nov 2026, con ROLLBACK): Ingresos Caja =
  **114,636.00** e Ingresos Banco = **226,883.50**. Mar Picante 1 cuadra al centavo con Estadística de Venta.
- Estado: ✅ ejecutado y verificado en Azure SQL

**14/12/2026** — Abonos de Abruzzo pasados a diciembre por un cierre tardío
- Contexto: Banco de Abruzzo en noviembre daba 115,773.00 contra 117,792.50 de Estadística de Venta (−2,019.50).
  El turno Día del 30/11 se cerró el 01/12 a las 13:47. `sp_abonos_banco` solo retrocede la fecha del abono si
  el cierre ocurre entre las 00:00 y las 12:59, así que los abonos quedaron con fecha de diciembre.
- Revisión (solo lectura): son las filas 69412 (Niubiz 1,979.50) y 69413 (Rappi 40.00) de `CtaBanco`, documento
  D001-076746, cuenta BCP 570-7108558-0-89. Coinciden con los pagos de los comprobantes del 30/11 (tipo 1:
  1,979.50 en 16 pagos; tipo 9: 40.00 en 1 pago). Sin fila en `Caja`; la copia en `CtaBancoBack` no se toca.
- **Cambio en la nube (único)**: `UPDATE` de la fecha de las 2 filas de 01/12/2026 13:47 a **30/11/2026 23:59**,
  la misma convención que usa el SP para los cierres nocturnos. No cambia ningún monto. El script revisa que
  las 2 filas coincidan campo por campo y exige que se actualicen exactamente 2; antes se probó en seco con
  ROLLBACK.
  - Script aplicado: `sql/corregir_fecha_ctabanco_D001-076746.sql`. Para deshacer:
    `sql/respaldos/ctabanco_D001-076746_fecha_original_2026-12-14.sql`.
- Verificación: `sp_Balance_Calculo_anterior` (Abruzzo, nov 2026, con ROLLBACK): Ingresos Banco =
  **117,792.50**, igual a Estadística de Venta; Ingresos Caja = 73,856.50. Banco de diciembre pasa de 67,988.50
  a 65,969.00. Total de filas de `CtaBanco` sin cambio (69,709).
- Pendiente aparte: `sp_abonos_banco` sigue igual, así que un cierre de fin de mes después de las 12:59 del día
  siguiente volverá a pasar el abono al otro mes.
- Estado: ✅ ejecutado y verificado en Azure SQL

**15/12/2026** — Sesiones persistentes y borrador recuperable ("No autorizado" al grabar esquemas de Ingresos VS Egresos)
- Contexto: Francisco Senmache recibía 401 al grabar esquemas (`updates/pendientes.md`, 14/12/2026). Las
  sesiones vivían en memoria (se perdían con cada reinicio de Render) y la cookie duraba 24 h fijas.
- Backend:
  - Store propio `lib/mssql-session-store.js` (extiende `session.Store`, sin dependencias nuevas) sobre la
    tabla `dbo.Sesiones_Web`. Implementa `get`/`set` (MERGE)/`touch`/`destroy` y limpia las vencidas cada
    15 min. Si no hay conexión, devuelve el error al callback.
  - `server.js`: `store`, `rolling: true`, `sameSite: 'lax'` y `maxAge` de 8 h (se cuentan como inactividad,
    porque cada petición renueva la cookie). Avisa en consola si falta `SESSION_SECRET`.
  - SQL nuevo, idempotente: `sql/setup_sesiones_web.sql`.
- Frontend:
  - Modal `#modal-reingreso` + `pedirReingreso()`: ante un 401, `iveFetchJson` pide la contraseña sin salir de
    la página y reintenta la petición una vez. Si entra otro usuario, la página se recarga sin reenviar nada.
  - El borrador se copia en `localStorage` (`ive-borrador:<usuario>:<empresa>`) antes de cada petición y
    con debounce al editar. Se borra al guardar o descartar. Al generar el reporte, si hay copia, se ofrece
    "Restaurar" o "Descartar".
  - Assets: `script.js?v=20261215` y `style.css?v=20261215`.
- Pruebas: `test/mssql-session-store.test.js` (8 tests). Suite completa: 91/91. Se simuló un reinicio con
  Express y una base falsa: la sesión sobrevive, la cookie se renueva y el logout borra la fila.
- Estado: ✅ desplegado el 15/12/2026 (ver la entrada siguiente)

**15/12/2026** — Caída del login por falta de la tabla `Sesiones_Web` y respaldo en memoria
- Incidente: tras desplegar el cambio anterior, la app en Render respondía "Internal Server Error". La tabla se
  había creado en otra base y no existía en `MPRestaurante`, la base de la app (`Invalid object name
  'dbo.Sesiones_Web'`). express-session convertía ese error en 500 en cada petición a la API.
- **Cambio en la nube**: se ejecutó `sql/setup_sesiones_web.sql` en `MPRestaurante` (tabla vacía +
  `IX_Sesiones_Web_expira`). Se verificó que el store guarda, lee, renueva y borra una sesión de prueba, que
  después se eliminó. El login volvió a funcionar sin redesplegar.
- Ajuste en `lib/mssql-session-store.js`:
  - Al arrancar, comprueba que exista `dbo.Sesiones_Web` (`OBJECT_ID`). Si no existe, o si desaparece en uso
    (error 208), pasa a un `MemoryStore`. Deja un solo aviso en consola que indica ejecutar el script y
    reiniciar.
  - Un fallo de conexión no activa la memoria: devuelve el error y se reintenta en la siguiente petición.
- Pruebas: 3 tests nuevos (sin tabla al arrancar, tabla eliminada en uso, reintento tras fallo de
  conexión). Suite completa: 94/94. Se reprodujo el incidente con Express y una base sin la tabla: login 200 en
  lugar de 500.
- Estado: ✅ desplegado y verificado en producción (ver la entrada siguiente)

**15/12/2026** — Cierre: sesiones persistentes verificadas en producción
- Commits en `main`, subidos a GitHub y desplegados en Render:
  - `05e9d50`: sesiones en Azure SQL, `rolling: true` y borrador recuperable en Ingresos VS Egresos.
  - `93b3a3b`: respaldo en memoria si falta la tabla `Sesiones_Web`.
  - Con el primer push también subió `9d18418` (cuadre de noviembre 2026), que estaba pendiente.
- Verificado en producción:
  - el login funciona;
  - `dbo.Sesiones_Web` (base `MPRestaurante`) registra las sesiones activas;
  - `SESSION_SECRET` está definido en Render.
- Resuelve el "No autorizado" que veía Francisco Senmache al grabar esquemas (`updates/pendientes.md`,
  14/12/2026):
  - la sesión ya no se pierde con los reinicios de Render;
  - se renueva con el uso (8 h de inactividad);
  - si aun así vence, el guardado pide la contraseña en la misma página y el borrador queda respaldado en el
    navegador.
- Lección: antes de desplegar un cambio que dependa de una tabla nueva, comprobar que exista en la base de la
  app (`SELECT DB_NAME()` y `OBJECT_ID(...)`) y no solo que el script se haya ejecutado.
- Estado: ✅ completado

**23/12/2026** — Nuevo módulo Costeo de Platos › Costo VS Venta
- Menú: Control › **Costeo de Platos** (justo debajo de Auditoría) › **Costo VS Venta**. Permiso nuevo
  `costeo_platos` (`Modulos.id = 15`), asignado al rol Administrador. Para otros roles se asigna desde Roles;
  los usuarios deben volver a iniciar sesión para verlo.
- **Tablas nuevas creadas en Azure SQL (base `MPRestaurante`, 23/12/2026)** con `sql/setup_costeo_platos.sql`
  (re-ejecutable, verificado con `OBJECT_ID`):
  1. `dbo.CP_CostosExtra`: costos personalizados por plato (aceite, gas, empaque…), en monto fijo o % de la receta.
  2. `dbo.CP_Parametros`: food cost objetivo, food cost de alerta y % de costo indirecto general por empresa.
  - Además: fila `costeo_platos` en `dbo.Modulos` y su permiso en `dbo.Roles_Permisos` (Administrador).
  - Ninguna tabla del ERP se modificó: `Productos`, `Recetas`, `Lineas`, `Clases`, `Tablas`, `Docdet`,
    `Doccab` y `Ticket_c` solo se leen. Las pruebas de escritura se borraron y el identity se reinició (tablas
    vacías al cierre).
- Fuentes y reglas acordadas con el cliente:
  - Platos = `Productos.Tipo = 3` con el prefijo de la empresa; insumos tipo 1 y 2.
  - Costo del insumo: costo promedio (`Costo`) por defecto, con selector para el último costo (`CosReal`).
  - Unidades convertidas con `Tablas` 536 (gramos↔kilos, ml↔litros, onzas). Unidad 2 = Kilos, 0 = igual a la
    receta, Porciones = Unidad. También usa el contenido de envases de 536 (onzas por botella, unidades por caja)
    y, si el insumo está en Unidad, el contenido del nombre ("750ML", "5KG"). Lo que no se puede convertir va
    1:1 con aviso.
  - Insumos tipo 2 expandidos por su propia receta (3 niveles, protección de ciclos; sin receta = su costo).
  - `Productos.Costo` del plato solo se muestra como "costo registrado en ERP".
  - Precio = `PventaMa` (sin IGV); con IGV usa `Valores.Igvv` si el plato es afecto.
  - Ventas = misma lógica que `v_ventas100` (comprobado: 0 diferencias en noviembre 2026, Mar Picante).
- Fórmulas: margen % = (P − C) / P; food cost % = C / P; markup % = (P − C) / C; contribución = venta neta − C ×
  unidades; precio sugerido = C / food cost objetivo. Costo C = receta + costos personalizados + indirecto.
- Potenciadores: semáforo por plato (pérdida, crítico, atención, saludable, sin costo); ingeniería de menú
  (Kasavana-Smith: Estrella, Caballo de batalla, Rompecabezas, Perro); ranking top/bottom 10 por contribución;
  ficha del plato con receta ilustrada, costos personalizados editables, precio real vs PventaMa, tendencia de
  12 meses y simulador "¿y si…?" (no guarda nada); avisos de datos; exportación Excel y PDF.
- Archivos: `lib/costeo-platos-report.js`, `test/costeo-platos-report.test.js` (12 pruebas; suite 106/106),
  endpoints al final de `server.js`, `public/js/costeo-platos.js`, `public/css/costeo-platos.css`, vista y menú
  en `public/dashboard.html`, una línea en `showView` de `public/script.js` (`?v=20261223`).
- Verificado en local contra Azure SQL (noviembre 2026), con el último costo como base: food cost ponderado de
  Cocineria 47.0 %, Mar Picante 28.9 % y Abruzzo 28.5 % (con el costo promedio: Cocineria 40.9 % y Abruzzo
  29.4 %; Mar Picante sale distorsionado por el arroz, ver la siguiente viñeta). Se probaron los 403 por empresa
  y las validaciones, y se revisó la vista en el navegador (claro y oscuro).
- Hallazgo de datos (ver `updates/pendientes.md`): 4 insumos con costo promedio incoherente. El más grave es
  ARROZ X KG (041964, `Costo` 15,840.38 vs `CosReal` 3.20), presente en 1,507 platos de Mar Picante: con el
  costo promedio, el food cost de Mar Picante sale en 2,892 %, y con el último costo en 28.9 %. La vista lo
  avisa y ofrece cambiar a último costo.
- Estado: ✅ subido a `main` el 24/12/2026 (`b0bf5ed`) y en producción, confirmado por el usuario.

**24/12/2026** — Auditoría › Subir a Tablas Documentos (solo Administrador)
- Sube un `.xlsx`: cada hoja se empareja con la tabla de `dbo` del mismo nombre y la fila 1 con sus columnas. Flujo:
  Analizar → Probar sin grabar (inserción real con ROLLBACK) → confirmar → Subir, todo en una transacción.
- Solo inserta. Sin botón para deshacer: queda el registro en `CT_Cargas`. Límites: 10 MB y 20,000 filas por hoja.
- Si un registro ya existe: detener (por defecto) u omitir. Se compara por clave primaria o índice único; si la
  tabla no tiene (`Docdet`), por todas las columnas del Excel, y ahí también se puede insertar de nuevo.
- En esa comparación el texto vacío equivale a NULL: Excel no los distingue y, sin esto, las líneas ya existentes de
  `Docdet` pasaban por nuevas.
- Texto obligatorio vacío: se graba como texto vacío con aviso (`Docdet.Lote` estaba vacío en las 5,000 filas muestreadas). En números, fechas
  y claves es error. Las columnas clave deben venir en el Excel aunque tengan valor por defecto (`Doccab.Empresa`).
- Plantilla descargable por tabla (hasta 30): códigos en formato texto para no perder ceros iniciales; las columnas
  obligatorias van en azul oscuro.
- Autonuméricas: las genera la base, salvo que se marque conservar las del Excel.
- Protegidas: usuarios, roles, permisos, empresas, accesos, sesiones, `Actualizaciones_ERP` y `CT_Cargas`.
- Cada carga abre y cierra su propia conexión: las tablas temporales sobreviven en una conexión reutilizada.
- Archivos: `lib/carga-tablas.js`, `test/carga-tablas.test.js` (8 pruebas; suite 114/114), `server.js`,
  `public/js/carga-tablas.js`, `public/css/carga-tablas.css`, `sql/setup_carga_tablas.sql`.
- Verificado en local contra Azure SQL: grabación solo en `CT_Prueba`; Doccab, Docdet y Caja solo en modo prueba.
  Se borraron los datos de prueba.
- Estado: ✅ implementado, probado en local y con visto bueno del usuario; subido a `main` el
  24/12/2026 y en producción, confirmado por el usuario. No requiere pasos en la base: `CT_Cargas` y `CT_Prueba` ya existen en Azure SQL.

**24/12/2026** — Subir a Tablas Documentos: rediseño visual
- Solo aspecto: no cambian `server.js`, `lib/carga-tablas.js`, la base ni las reglas (analizar → probar → confirmar → subir).
- Cabecera como la de Estados de Resultados, línea de 4 pasos (actual, hecho, con error), zona de archivo, guía visual del
  Excel, plantillas siempre visibles, resumen del análisis, tarjeta por hoja con interruptor y opciones explicadas,
  tarjeta de subida con candado hasta que la prueba sale bien, y resultado con barra por tabla.
- Dos agregados de uso: se puede arrastrar el `.xlsx`, y al cambiar opciones después de una prueba se avisa que hay que
  volver a probar (antes quedaba a la vista el mensaje de la prueba anterior).
- Archivos: `public/dashboard.html`, `public/js/carga-tablas.js`, `public/css/carga-tablas.css` (`?v=20261224b`).
- Verificado en Chrome con respuestas simuladas, sin tocar Azure SQL (claro, oscuro y móvil): el mismo recorrido envía
  peticiones idénticas a las de la versión anterior. Suite 114/114.
- Ajustes durante la revisión: el paso 1 se marca al entrar; el interruptor apagado se distingue (`input:read-only` de
  `style.css` también alcanza a casillas y radios); en móvil, iconos de pasos redondos y mensaje fijo sin tapar el menú.
- Estado: ✅ implementado, probado en local y con visto bueno del usuario; subido a `main` el 24/12/2026
  (`8ca7da1`); falta verificar el despliegue.

**25/12/2026** — Corrección de datos: fecha de 66 boletas en `Doccab`
- A pedido del usuario, `Fecha` pasó de 22/12/2026 a 23/12/2026 en B001-152418 a B001-152483 (Empresa 2, Turno 2).
- Verificado en Azure SQL: 66 filas con la fecha nueva y las demás columnas sin cambios.
- Para deshacer: `sql/respaldos/doccab_fecha_B001-152418_152483_deshacer_2026-12-25.sql`.
- Mismo cambio, el mismo día, en 7 documentos más: F001-012473 a F001-012475 y N002-003783 a N002-003786 (Empresa 2, Turno 2).
  Para deshacer: `sql/respaldos/doccab_fecha_F001-012473_N002-003786_deshacer_2026-12-25.sql`.
- Luego, también a pedido del usuario, mismo cambio de día (se conservó la hora) en `Ticket_c` (73) y `Pagos_Tickets` (71), tickets
  T001-261447 a T001-261522, y en `Caja` (15 filas de esas boletas y facturas).
  Para deshacer: `sql/respaldos/tickets_pagos_caja_fecha_T001-261447_261522_deshacer_2026-12-25.sql`.
- Por último, `ventas_Est`: 71 filas de esos documentos (Cocineria, turno 2) pasaron al 23/12, en `Fecha` (hora 23:59 conservada) y `Dia`.
  Para deshacer: `sql/respaldos/ventas_est_fecha_cocineria_deshacer_2026-12-25.sql`.
- Con la confirmación del usuario de que esas ventas son del 23/12: los 4 abonos de `CtaBanco` del cierre D001-077730 (6,074.40) y
  `CtaCliente.FechaF` de los 73 documentos (7,600.85) también pasaron al 23/12. Banco + efectivo (1,526.45) = ventas del turno.
  Para deshacer: `sql/respaldos/ctabanco_D001-077730_ctacliente_fecha_deshacer_2026-12-25.sql`.

**25/12/2026** — Corrección de datos: Mar Picante 1, ventas del 21/12 que pasan al 22/12
- A pedido del usuario, `Fecha` pasó del 21 al 22/12/2026 (misma hora) en `Doccab` (73), `Ticket_c` (73), `Pagos_Tickets` (76) y `Caja` (35):
  B001-238992 a 239056, F001-033824 a 033830, N003-005318 y tickets T002-098456 a 098531 (Empresa 4, turno 1).
  Para deshacer: `sql/respaldos/mar_picante_1_fecha_21_a_22_deshacer_2026-12-25.sql`.
- También pasaron al 22/12: `ventas_Est` (76 filas, 14,038.50, en `Fecha` y `Dia`), `CtaBanco` cierre D001-077684 (8,300.00) y
  `CtaCliente.FechaF` (73 documentos). Banco + efectivo (5,738.50) = ventas del turno.
  Para deshacer: `sql/respaldos/mar_picante_1_ventas_est_banco_cliente_21_a_22_deshacer_2026-12-25.sql`.
- Revisado Mar Picante 1 del 01/10 al 24/12/2026: no hay otro cierre corrido un día.

**25/12/2026** — Corrección de datos: 3 cierres de Cocineria y Abruzzo corridos un día
- A pedido del usuario, pasaron al día siguiente (misma hora) en las 7 tablas (`Doccab`, `Ticket_c`, `Pagos_Tickets`, `Caja`, `ventas_Est` con
  `Dia`, `CtaBanco` y `CtaCliente.FechaF`):
  - Cocineria turno 2, T001-261335 a 261399 (6,515.35; cierre D001-077686): 21→22/12.
  - Abruzzo, T005-030438 a 030486 (7,448.00; cierre D001-077683): 21→22/12.
  - Abruzzo, T005-030487 a 030541 (8,313.50; cierre D001-077731): 22→23/12.
- Verificado: las demás columnas sin cambios y banco + efectivo = ventas en cada cierre. No se tocaron documentos de 2022, 2023 y 2025 con la misma numeración.
- Para deshacer: `sql/respaldos/cocineria_abruzzo_3_cierres_fecha_deshacer_2026-12-25.sql`.
- Conforme del usuario el 25/12/2026. Cocineria no tiene ventas del turno 1 el 24/12 porque no trabajó ese turno.
- Posible causa (sin confirmar): `sp_abonos_banco` pone 23:59 del día anterior a todo cierre hecho entre las 00:00 y las 14:59 (hora de Perú;
  el código comenta que antes el límite era 12). Un turno de día cerrado antes de las 15:00 quedaría con fecha de ayer. Falta contrastarlo con la hora
  real de esos cierres y ver si el resto del ERP usa la misma regla. Por decisión del usuario, el procedimiento se deja como está.

**25/12/2026** — Subir a Tablas Documentos: reconocer documentos ya subidos en `Caja` y `Pagos_Tickets`
- Problema: su única clave es autonumérica (`Numero`, `Operacion`) y la base genera números nuevos. Solo se detectaban filas idénticas en todo; si
  cambiaba la fecha u otro dato, un documento ya subido pasaba por nuevo.
- Solución: reglas fijas en `REGLAS_DOCUMENTO` (`lib/carga-tablas.js`). `Pagos_Tickets` por `NroTicket`; `Caja` por `Documento + Tipo + Razon + Cajero +
  TipoCaja` (el documento solo se repite entre empresas y años). Se comparan cantidad de filas y montos; la fecha no cuenta.
- Ya existe igual: se detiene o se omite. Existe con otro monto o cantidad de filas, o solo como eliminado: siempre se detiene.
- `Caja` sin `Documento`: solo avisa (decisión del usuario), salvo que la fila sea idéntica a una de la base, que se sigue detectando como antes.
- Conservar los números del Excel se detiene si el número ya pertenece a otro registro.
- Analizar consulta la base (solo lectura) y muestra por hoja cuántos registros son nuevos, ya existen o difieren, y avisa si unas hojas ya están y
  otras no. Si esa consulta falla, el análisis sigue. Probar y Subir repiten el control dentro de la transacción.
- Archivos: `lib/carga-tablas.js`, `server.js`, `public/js/carga-tablas.js`, `public/css/carga-tablas.css`, `public/dashboard.html` (`?v=20261225`), pruebas.
- Verificado: suite 116/116; Excel real de Mar Picante solo con Analizar (Caja 35 de 35, Pagos_Tickets 71 tickets de 71); grabación y casos de conflicto
  en tablas de prueba propias, ya borradas; pantalla en Chrome con respuestas simuladas (claro, oscuro y móvil).
- Estado: ✅ implementado y probado en local; el commit y el despliegue los hace el usuario (requiere reiniciar el servidor; sin pasos en la base).
  Falta probar la pantalla con una sesión real.
- Otra etapa: `CtaCliente` tiene el mismo problema; su regla se definirá aparte porque no tiene columna de empresa.

**26/12/2026** — Productos Almacén, baja lógica y selección de empresa
- La baja existente marca `Productos.Eliminado = 1`. La ficha, la actualización y la baja solo aceptan registros activos.
  La confirmación identifica producto y empresa. Si el saldo es positivo o negativo, lo muestra y permite continuar.
  `DELETE /api/productos/:id?stock=14.25` requiere el saldo mostrado, incluido cero. Si cambia o ya se dio de baja,
  responde 409 y el panel actualiza el listado. La operación conserva el stock y la fila.
- Al editar se muestra y bloquea la empresa del prefijo de `CodPro`. Al crear se usa el filtro y se respetan los permisos,
  incluso con una sola empresa. Se guarda `TemMax` y se preservan stock, mínimo y registro sanitario al editar.
- Barra de búsqueda y empresa, estados de stock, acciones accesibles, tarjetas móviles y formulario por secciones.
  El cambio de afectación al IGV recalcula ambos importes con las tasas configuradas.
- Archivos modificados en `public/` (dashboard, script general y nuevos JS/CSS de productos), `server.js` y `test/productos.test.js`.
- Verificación local con `npm test` (120/120, SQL simulado para productos) y Chrome con respuestas simuladas en escritorio claro y móvil oscuro.
  Se probaron altas, edición entre empresas, cancelación y bajas con 14.25, -59 y 0.
- Pendiente de despliegue y verificación con sesión real y datos de prueba en Azure SQL. Actualizar servidor y panel juntos,
  reiniciar el proceso y recargar las pestañas abiertas. No requiere migración de esquema.

**26/12/2026** — Gestión de Recetas: productos Tipo 2 (Insumo - Producto)
- El buscador del paso 1 trae platos (tipo 3) de la empresa e Insumo - Producto (tipo 2) propios y del prefijo `07`, con filtro y etiqueta de tipo.
- Los `07` (107 activos) son compartidos por Cocineria, Mar Picante y Abruzzo: cada uno tiene una sola receta, editable con acceso a cualquiera
  de las tres. La pantalla lo avisa al abrir y al guardar. Una receta `07` solo admite insumos `07`.
- Mar Picante y Abruzzo ahora también pueden usar los tipo 2 `07` como insumo de sus platos.
- La receta de un tipo 2 se ingresa por 1 unidad del producto (confirmado por el usuario), igual que la calcula Costo VS Venta. Al guardarla,
  ese estudio usa el costo de la receta en lugar del costo del ERP.
- El servidor valida que el producto exista, esté activo y sea tipo 2 o 3, y rechaza ciclos (`lib/recetas.js`). Guardar exige la lista de insumos,
  y si la receta no se pudo abrir la pantalla no deja guardar, para no sobrescribirla vacía.
- Stock: el ERP descuenta un solo nivel (`sp_actualiza_insumos`). Vender un plato baja el stock del tipo 2, no el de los insumos de su receta.
- `Recetas.Cantidad` guarda 2 decimales: se rechaza menos de 0.01 y se avisa en productos por Gramos u Onzas (6 y 9 en `07`) o sin unidad (2 en `07`).
- Archivos: `server.js`, `lib/recetas.js`, `public/dashboard.html`, `public/script.js` (`?v=20261226b`), `public/style.css` (`?v=20261226`), `test/recetas.test.js`.
- Verificado: suite 126/126; Chrome con lecturas reales de Azure SQL y guardado simulado (claro, oscuro y ancho móvil). No se grabó nada en la base.
- Estado: ✅ implementado y probado en local; en `main` (`1f72be7`). El criterio de los `07` compartidos quedó sin efecto el 27/12/2026 (ver abajo).

**27/12/2026** — Gestión de Recetas: los productos `07` son solo de Cocineria
- Corrige lo del 26/12: el usuario aclaró que los `07` no son de las tres empresas. Solo cambia código; no se tocan datos.
- Comprobado en Azure SQL (solo lectura): 923 productos de Cocineria usan insumos `07`, ninguna receta de Mar Picante ni Abruzzo los usa y ningún
  `07` tiene receta propia todavía.
- Abrir o guardar la receta de un `07` exige acceso a Cocineria (si no, 403). Los `07` solo salen en los buscadores con Cocineria; Mar Picante
  y Abruzzo ven solo lo propio.
- La receta de un `07` admite insumos `07` y `02` (confirmado por el usuario). Se quitaron los avisos de "Receta compartida".
- Nuevo: al guardar, el servidor rechaza insumos de otra empresa. Antes solo lo evitaba el buscador.
- Archivos: `server.js`, `public/script.js` (`?v=20261227`), `public/dashboard.html`, `test/recetas.test.js`.
- Verificado: suite 127/127; pantalla en Chrome sin ventana, con lecturas reales de Azure SQL y guardado simulado. No se grabó nada en la base.
- Fuera de este cambio: Productos Almacén no muestra los `07` ni en Cocineria (filtra por `02`), así que su unidad no se puede corregir desde el
  panel. Los 156 `07` activos de tipo 3 siguen sin receta: los revisados son artículos, no platos.
- Estado: ✅ implementado y probado en local; en `main` (`57943a0`). ✅ desplegado, confirmado por el usuario el 27/12/2026; se guardó una receta real sin problemas.

**27/12/2026** — Productos Almacén: Insumos e Insumo - Producto por empresa
- Cocineria ahora ve también sus `07` de tipo 1 (823) y 2 (107); se abren, editan y dan de baja solo con acceso a Cocineria. Los `07` de tipo Producto
  (156) y Servicio (16) no se muestran hasta nuevo aviso del usuario.
- Los productos nuevos de Cocineria llevan siempre código `02`, por decisión de la alta dirección: el `07` se usó solo un tiempo. El servidor rechaza
  altas `07`; los existentes conservan su código.
- Listado con filtro por tipo y columnas Tipo y Unidad.
- Corrige un riesgo: la ficha recalculaba el costo (costo real / 1.18) al abrirse, y guardar cualquier cambio lo alteraba en casi todos los insumos.
  Ahora costo, precio y comisión solo se graban si el usuario los cambia, en todos los tipos (849 productos tienen comisiones distintas por columna y
  antes se igualaban al guardar). No se revisó si ediciones anteriores ya habían alterado costos.
- Costo de los tipos 1 y 2: se ingresa sin IGV (confirmado por el usuario) y se graba igual en `Costo` y `CosReal`, como `sp_Productos_Modificar`.
- La ficha conserva la unidad 2 (Kilos, sin fila en `Tablas`), "Sin unidad" y las clases ajenas a la línea.
- Muestra en cuántas recetas activas se usa el producto y avisa al cambiar su unidad o darlo de baja. El servidor rechaza cambios de tipo que dejen
  una receta inválida.
- Archivos: `server.js`, `lib/productos.js` (nuevo), `public/js/productos.js` y `public/css/productos.css` (`?v=20261227`), `public/dashboard.html`,
  `test/productos.test.js`, `test/recetas.test.js`.
- Verificado: suite 132/132; Chrome sin ventana con lecturas reales de Azure SQL y escrituras simuladas (claro, oscuro y ancho móvil). No se grabó nada.
- Estado: ✅ implementado y probado en local; en `main` (`df179fc`). ✅ desplegado, confirmado por el usuario el 27/12/2026. Una pestaña abierta
  con la versión anterior recibe un aviso de recargar al guardar una edición.

**27/12/2026** — Despliegue confirmado por el usuario
- Todo lo registrado hasta aquí en este archivo está desplegado. Los estados "falta desplegar" de entradas anteriores quedan como historial.
- Gestión de Recetas: se guardó una receta real con sesión real, sin problemas.
- Las pruebas funcionales y revisiones con el cliente que siguen abiertas están en la sección 7.

**27/12/2026** — Gestión de Recetas: rediseño para escritorio, tablet y celular
- Solo cambia la pantalla: el servidor, la base, las reglas y los datos que se envían al guardar siguen igual.
- Al elegir un producto en el buscador, la receta se abre directamente. Empresa, tipo y buscador se ocultan hasta pulsar "Cambiar producto".
- Cantidad editable en cada fila (acepta coma o punto, máximo 2 decimales), quitar con "Deshacer", marcas de "Nuevo" y "Antes 0.30", y estado de cambios.
- Guardar siempre a la vista y activo solo si hay cambios válidos. La confirmación detalla agregados, modificados y quitados, y avisa si la receta queda vacía.
- Distribución según el ancho útil (cambia con el menú lateral): desde 900 px, lista y panel lateral fijo; de 600 a 899 px, una columna; menos de 600 px,
  tarjetas, botones de 46 px, campos de 16 px y barra de guardar fija abajo.
- Corrige: editar el texto tras elegir un producto o insumo conservaba el código anterior; cambiar de producto perdía los cambios sin avisar; la unidad 2
  salía como "UND" en lugar de Kilos; una sesión vencida ahora permite reingresar sin perder la receta.
- Si se vuelve a agregar un insumo cuya unidad cambió en Productos, se actualizan juntas la cantidad y la unidad, tras confirmarlo.
- Archivos: `public/js/recetas.js` y `public/css/recetas.css` (nuevos, `?v=20261227`), `public/dashboard.html`, `public/script.js` (`?v=20261227b`) y
  `public/style.css` (`?v=20261227`; el alto general usa `100dvh` para que la barra del navegador del celular no tape el pie, en todos los módulos).
- Verificado: suite 132/132; navegador con respuestas simuladas a 360, 768, 1024 y 1440 px (Chrome) y 390 px (motor de Safari), claro y oscuro. No se grabó nada en la base.
- Segunda etapa acordada: mostrar el costo de la receta en pantalla.
- Estado: ✅ implementado y probado en local; en `main` (`8dcd14f`). ✅ desplegado sin problemas, confirmado por el usuario el 27/12/2026.

**31/12/2026** — Auditoría › Descarga de Tablas Sistema (nuevo, solo Administrador)
- Descarga cualquier tabla de `dbo` en .xlsx o .csv: buscador, vista previa de 20 filas, columnas elegibles y filtro por fecha. CSV separado por coma, con
  opción de punto y coma o tabulación.
- Lectura y envío por partes: la tabla no se carga completa en memoria y, si quien descarga va lento, la lectura en Azure espera. Una descarga a la vez, con
  conexión propia, avance y cancelación. Se corta sola tras 2 minutos sin avance. Excel hasta 500,000 filas; CSV sin límite.
- Si se corta a la mitad, el navegador la marca como fallida. No se incluyen `Sesiones_Web`, las columnas de contraseña ni las claves `Autoriza…` de `Valores`.
- `archiver` 4.0.2 pasa a dependencia directa (ya la instalaba `exceljs`). Sus partes se envían siempre como flujo: con textos o buffers el .xlsx sale dañado.
- Registro en `DT_Descargas` (usuario, tabla, filtros, filas y estado). Sin esa tabla no se permite descargar.
- Archivos: `lib/descarga-tablas.js`, `public/js/descarga-tablas.js`, `public/css/descarga-tablas.css` (`?v=20261231`), `sql/setup_descarga_tablas.sql`,
  `test/descarga-tablas.test.js`, `server.js`, `public/dashboard.html`, `public/script.js` (`?v=20261231`), `package.json`.
- Verificado: suite 140/140; Chrome con lecturas reales de Azure SQL y registro simulado (`Productos`, `CtaBanco` y `t_MovProductos`, 104,485 filas), cancelación,
  cierre del navegador y acceso de un operador (403).
- Medido el 31/12/2026 con los turnos cerrados, servidor local: `Doccab` completa en Excel (370,351 filas, 36.5 MB) en 7.6 s; `Transacciones` en CSV, unas 73,000
  filas por segundo (cortada a los 40 s). Memoria máxima 266 MB; la app siguió respondiendo en menos de 10 ms.
- Estado: ✅ implementado y probado en local; `DT_Descargas` creada en Azure por el usuario. ✅ desplegado el 02/01/2027 junto con `f3046ef` (ya estaba en `main`, `5267702`).

**31/12/2026** — IGV de ventas al 15 % (`Valores.Igvv`) sin cambiar los precios de carta
- El usuario ejecutó `sql/cambio_igvv_15_precios.sql` en Azure a las 19:44 (hora de Lima), con los turnos cerrados. `Igv` sigue en 18.
- Verificado con lecturas: 11,791 `PventaMa`, 11,701 `PventaMi` y 43,495 tarifas `PreTema` afectas, ningún precio final distinto. No afectos sin cambios.
- Respaldo: `Productos_antes_igv15` y `Precios_antes_igv15` (no borrar).
- Estado: ✅ en Azure / ⏳ confirmar en cada POS, tras la primera descarga, que su `Igvv` local sea 15.

**02/01/2027** — Costo VS Venta: IGV según la fecha de la venta
- La venta neta usa 10 % hasta el 15/02/2026, 10.5 % desde el 16/02/2026 y 15 % desde el 01/01/2027, en el resumen, la ficha, la tendencia mensual y las exportaciones. Un período que
  cruza un cambio aplica a cada venta su tasa. Antes usaba el `Igvv` actual para todo el historial.
- Las tasas están en `TASAS_IGV_VENTA` (`lib/costeo-platos-report.js`). Si `Valores.Igvv` vuelve a cambiar, hay que agregar ahí el nuevo tramo.
- La fecha es la del día operativo (hasta las 6 a. m.), la misma del filtro. Comprobado en los comprobantes: el 31/12 salió todo a 10.5 % y el 01/01 todo a 15 %. El 10/02/2026 salió a 10.5 % de
  forma aislada y se calcula con 10 %.
- El precio de carta, el precio sugerido, el margen de carta y el simulador siguen con el `PventaMa` y el `Igvv` actuales.
- El descuento compara precios finales con IGV: `PventaMa` ya está en base 15 % y compararlo sin IGV con ventas de 2026 ocultaría hasta 4 puntos.
- La vista, el Excel y el PDF indican la tasa de las ventas del período.
- Archivos: `lib/costeo-platos-report.js`, `server.js`, `public/js/costeo-platos.js` (`?v=20270102`), `public/dashboard.html`, `test/costeo-platos-report.test.js`.
- Verificado: suite 143/143; endpoints con lecturas reales de Azure SQL en las 3 empresas (noviembre 2026, 31/12, 01/01 y 15/12 al 01/01), Excel y PDF. Venta
  neta de noviembre: Cocineria 296,372.67, Mar Picante 304,561.76 y Abruzzo 172,670.59. No se revisó la vista en el navegador.
- Estado: ✅ en `main` (`f3046ef`) y desplegado, confirmado por el usuario el 02/01/2027.

---

## 7. Próximos pasos

1. Ejecutar `sql/setup_roles_empresa.sql` en Azure SQL y conservar su salida como evidencia de migración.
2. Ejecutar `sql/verificacion_roles_empresa.sql`; antes de habilitar usuarios restringidos, su consulta de "sin empresa" debe quedar vacía y las equivalencias de `Tablas(200)` deben aparecer como `OK`.
3. Asignar empresas a cada Operador/Supervisor desde Usuarios del Sistema y pedirles volver a iniciar sesión para renovar su alcance.
4. Realizar pruebas funcionales por rol, incluidas peticiones alteradas con empresas no asignadas (deben devolver 403).
5. Ejecutar una descarga autenticada de Excel y PDF de Estadística de Venta contra
   Azure SQL con datos reales y contrastar los totales con la vista web.
6. Completar una prueba HTTP autenticada de Comparativo Banco para confirmar el 403
   desde el endpoint con una empresa no asignada; la resolución y el rechazo ya cuentan
   con cobertura automatizada, y los datos/exportaciones fueron contrastados en Azure SQL.
7. Ejecutar `sql/setup_estados_resultados.sql` en Azure SQL, volver a iniciar sesión y asignar el
   permiso `estados_resultados` a otros roles si corresponde.
8. Tarjeta Total y Análisis por horas (07/12/2026): ✅ desplegado.
9. Probar la pestaña "Análisis por horas" dentro del dashboard con una sesión real y revisar con el
   cliente la lectura de los indicadores (por ejemplo, Cocineria: el 50% de las mesas de la mañana ya no
   reabre desde las 15:00).
10. Ingresos VS Egresos: ✅ desplegado. La tabla `IvE_Esquemas` ya existe en Azure SQL desde el 11/12/2026.
    Falta crear con el cliente el esquema predeterminado de cada empresa (por ejemplo, aceptando
    las sugerencias de CtaBancos).
11. Confirmar en producción Estadística de Venta, Cocineria, nov 2026: EFECTIVO 83,057.88 y DEPÓSITOS
    248,401.92, con la fila "Ventas sin documento (Notas de Venta)".
12. Cuadre de noviembre 2026 (ver `updates/pendientes.md`): Mar Picante 1 y Abruzzo ya cuadran desde el
    14/12/2026. Falta revisar con el cliente las salidas de BBVA MP(4) (BAN1-002492, BAN1-002538) y el P.E de
    octubre BAN1-002539, y decidir si se ajusta `sp_abonos_banco` para que un cierre tardío de fin de mes no
    pase el abono al mes siguiente (requiere respaldo y plan propio).
13. Sesiones persistentes: ✅ desplegadas y verificadas el 15/12/2026. Queda confirmar con Francisco Senmache
    que ya graba esquemas de Ingresos VS Egresos sin "No autorizado". Si en los logs de Render aparece "la tabla
    dbo.Sesiones_Web no existe", las sesiones están en memoria: ejecutar `sql/setup_sesiones_web.sql` y reiniciar.
14. Costo VS Venta: ✅ en producción (24/12/2026, `b0bf5ed`), confirmado por el usuario. Las tablas
    `CP_CostosExtra` y `CP_Parametros` ya existen en Azure SQL. Asignar el permiso `costeo_platos` a otros roles
    si corresponde y pedir volver a iniciar sesión. Revisar con el cliente el costo del ARROZ X KG (041964).
    IGV según la fecha de la venta (02/01/2027): ✅ desplegado (`f3046ef`).
15. Subir a Tablas Documentos: ✅ en producción (24/12/2026, `0bbaaea`), confirmado por el usuario. El rediseño visual se
    subió a `main` el 24/12/2026 (`8ca7da1`) y ya está desplegado.
16. Subir a Tablas Documentos, reconocimiento por documento (25/12/2026): ✅ desplegado. Falta analizar con una sesión real un Excel ya subido: `Caja` y
    `Pagos_Tickets` deben figurar como ya existentes. No hace falta pulsar Subir.
17. Definir la regla por documento de `CtaCliente` para esa misma pantalla (no tiene columna de empresa).
18. `sp_abonos_banco`: confirmar si el límite de las 15:00 causó los cierres con fecha del día anterior. Por ahora se deja como está.

19. Gestión de Recetas, tipo 2 y `07` solo de Cocineria (26 y 27/12/2026): ✅ desplegado y con una receta real guardada sin problemas. Falta revisar con el
    cliente la unidad de los `07` en Gramos, Onzas o sin unidad: ya se puede corregir desde Productos Almacén.
20. Productos Almacén, Insumos e Insumo - Producto (27/12/2026): ✅ desplegado. Falta, con sesión real, cambiar solo el nombre
    de un insumo y comprobar que su costo no varía.
21. Gestión de Recetas, rediseño (27/12/2026): ✅ desplegado sin problemas (`8dcd14f`). Queda confirmar la vista en un celular real.
22. Gestión de Recetas, segunda etapa: mostrar el costo de la receta. Requiere cambiar el servidor y tener en cuenta los costos por corregir del ERP.

---

## 8. Notas

- El archivo `data.json` en la raíz contiene datos legacy/hardcodeados del
  "Control de Equipos" (áreas/sedes/computadoras) que parece preexistir a la migración
  a Azure SQL; el backend lee de BD vía `/api/structure`.
- Las sesiones web se guardan en Azure SQL (`Sesiones_Web`) desde el 15/12/2026: reiniciar el servidor ya no
  cierra las sesiones. Los refresh tokens JWT de la app móvil siguen en memoria (`AlmacenRefreshTokens`).
- Existe una suite `node:test` para Productos Almacén, Estadística de Venta, Comparativo Banco, Ventas por Tipo de Mesa (incluido el análisis por horas), Estado de Resultados, Ingresos VS Egresos, Costo VS Venta y Subir a Tablas Documentos; aún no
  hay cobertura general del resto del sistema ni linter configurado.
- Los assets del dashboard llevan versión (`style.css?v=…`, `script.js?v=…`, `js/ive-agrupacion.js?v=…`, hoy `script.js` en `20261227b`, `js/recetas.js` y `css/recetas.css` en `20261227`, `js/productos.js` y `css/productos.css` en `20261227`, `js/carga-tablas.js` y `css/carga-tablas.css` en `20261225`, `style.css` en `20261227`, `css/costeo-platos.css` en `20261223` y `js/costeo-platos.js` en `20270102`, `js/ive-agrupacion.js` en `20261211`):
  al modificar cualquiera de ellos, subir ese valor en `public/dashboard.html` para evitar cachés viejas.
- La migración de roles y empresas está preparada en `sql/`, pero no se ha ejecutado
  desde este entorno contra Azure SQL; los pasos de activación permanecen en la sección 7.
