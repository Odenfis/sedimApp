# Pendientes — sediApp

> Temas analizados que esperan una decisión del cliente o una corrección de datos.
> Al resolver uno, marcarlo y registrar el cambio en `updates/progress.md` (sección 6).

---

## 13/12/2026 — Diferencias de noviembre 2026 entre Estadística de Venta e Ingresos VS Egresos (Mar Picante 1 y Abruzzo)

Contexto: después de pasar el tipo 11 (Adelanto Nota Venta) a Efectivo / Caja, Cocineria cuadra al centavo
(ver `progress.md`, entrada del 13/12/2026). Mar Picante 1 y Abruzzo tienen diferencias en noviembre que no
vienen de los adelantos y ya existían antes de ese cambio.

| Empresa | Efectivo / Caja | Depósitos / Banco |
|---|---|---|
| Mar Picante 1 | 114,636.00 / 114,856.00 | 226,883.50 / 235,484.80 |
| Abruzzo | sin diferencia | 117,792.50 / 115,773.00 |

Las tres diferencias quedan explicadas al centavo. Hasta el 13/12/2026 solo se hicieron consultas de lectura.

**Estado al 14/12/2026:** Mar Picante 1 **cuadra al centavo** en noviembre (Caja 114,636.00 y Banco 226,883.50)
después de las correcciones de datos de los puntos 1 y 2. Abruzzo también **cuadra** (Banco 117,792.50) tras
corregir la fecha de los 2 abonos del cierre tardío (punto 3).

### 1. Mar Picante 1, Banco: +8,601.30 son abonos manuales "Desde Caja P.E"

| Medio | Ventas (ventas_Est) | Banco (CtaBanco) | Diferencia |
|---|---|---|---|
| Niubiz | 181,315.00 | 181,315.00 | 0 |
| Yape | 27,667.50 | 27,667.50 | 0 |
| OpenPay | 16,239.00 | 16,239.00 | 0 |
| Transf. BCP | 1,662.00 | 1,662.00 | 0 |
| Desde Caja P.E | — | 8,601.30 | +8,601.30 |
| **Total** | **226,883.50** | **235,484.80** | **+8,601.30 ✓** |

- Son 9 movimientos cargados a mano en la cuenta **BBVA MP(4)** (0000000101010), entre el 06/11 y el 18/11.
  Llevan documentos BAN1-0024xx/0025xx y no D001-xxxxx como los del cierre de caja. Ningún SP genera el
  detalle "Desde Caja P.E", así que los registró una persona.
- Por el nombre y por otro movimiento en esa cuenta ("BBVA VENTA EN POS EXTERNOS"), parecen cobros hechos en
  un **POS externo del BBVA** que no pasaron por el sistema de ventas.
- No hay doble conteo: esos montos no aparecen en Caja.
- En octubre hubo otro P.E por 896.90.
- [x] **BAN1-002535** (P.E del 16/11 por 1,011.00, Clase 5): el cliente confirmó que fue un error humano y se
  **eliminó de `CtaBanco` el 14/12/2026**. No afectaba el reporte, que solo suma la Clase 4. El saldo de BBVA
  MP(4) en el sistema queda en −1,011.00. Detalle en `progress.md`; respaldo en
  `sql/respaldos/ctabanco_BAN1-002535_2026-12-14.sql`.

**Pregunta para el cliente:** ¿esas ventas con POS externo se registraron en el sistema? Si no, Estadística
de Venta nunca las va a mostrar y la diferencia es correcta. Si se registraron con otro medio de pago,
entonces están contadas dos veces.

- [x] Respuesta del cliente sobre las ventas con POS externo BBVA: los 9 abonos corresponden a documentos
  eliminados que nunca se procesaron (problema del ERP ya corregido). **Se eliminaron de `CtaBanco` el
  14/12/2026.** Banco de noviembre queda en 226,883.50, igual a Estadística de Venta. Detalle en `progress.md`;
  respaldo en `sql/respaldos/ctabanco_BAN1_POS_externo_9_docs_2026-12-14.sql`.
- [ ] Revisar con el cliente las salidas de BBVA MP(4) que dependían de esos abonos: BAN1-002492 (4,400.00 a
  Caja MP1, 11/11) y BAN1-002538 (5,500.00 al BCP, 19/11). Con el borrado, el saldo de la cuenta en el sistema
  queda en −9,612.30.
- [ ] Revisar el P.E de octubre BAN1-002539 (896.90, 31/10), de la misma serie.

### 2. Mar Picante 1, Caja: +220.00 son errores de registro en Caja

| Documento | Venta | Caja | Efecto |
|---|---|---|---|
| B001-236781 (21/11) | 364.00 | 364.00 **dos veces** (Clientes Varios a las 13:54 y luego a nombre de un cliente a las 15:15) | **+364.00** |
| B001-236163 (09/11) | 30.00 | 30.00 + otra fila de 60.00 de otro cliente con el mismo número | **+60.00** |
| B001-236164 (09/11) | 204.00 | sin fila en Caja | **−204.00** |
| B001-236756 y B001-236762 | día 19 | Caja con fecha 21 | ±272.00, se compensa dentro del mes |

En B001-236781 parece que se cambió el cliente del comprobante y la primera fila de Caja no se eliminó. Es
un **sobrante real de S/ 364**. Además, en el 09/11 la fila de 60.00 parece de otro comprobante y a
B001-236164 le falta su fila en Caja. Conviene que el cajero lo revise.

- [x] Revisión del cajero de Mar Picante 1 y corrección de las filas de Caja.
  - El cajero quitó la fila duplicada de 364.00 de B001-236781 ("Clientes Varios") y la de 60.00 de
    B001-236163 (observado el 14/12/2026).
  - El 14/12/2026 insertamos la fila de Caja que le faltaba a B001-236164 (204.00, 09/11 12:54, Numero 477182),
    con la confirmación del cajero. Caja de noviembre queda en **114,636.00**, igual a las ventas en efectivo.
    Detalle en `progress.md`.
  - **Mar Picante 1 cuadra al centavo en noviembre:** Caja 114,636.00 y Banco 226,883.50.

### 3. Abruzzo, Banco: −2,019.50 es un cierre tardío que pasó el abono a diciembre

| Medio | Ventas | Banco | Diferencia |
|---|---|---|---|
| Niubiz | 81,084.50 | 79,105.00 | −1,979.50 |
| Rappi | 6,823.00 | 6,783.00 | −40.00 |

- El turno Día del **30/11** se cerró el **01/12 a las 13:47**.
- `sp_abonos_banco` pone como fecha del abono la hora del cierre. Solo la retrocede un día si el cierre
  ocurre entre las 00:00 y las 12:59. Como fue a las 13:47, los abonos de 1,979.50 (Niubiz) y 40.00 (Rappi)
  quedaron con **fecha de diciembre**.
- Las ventas siguen en noviembre, porque usan la fecha del comprobante.
- **No falta dinero.** En diciembre Banco va a tener 2,019.50 de más contra ventas, y en el acumulado de
  ambos meses cuadra.

- [x] **Corrección de datos (14/12/2026):** las filas 69412 (Niubiz 1,979.50) y 69413 (Rappi 40.00) de
  `CtaBanco`, documento D001-076746, pasaron de 01/12/2026 13:47 a **30/11/2026 23:59**. Banco de noviembre queda
  en 117,792.50, igual a Estadística de Venta; diciembre baja de 67,988.50 a 65,969.00. Detalle en
  `progress.md`.
- [ ] Decidir si se ajusta `sp_abonos_banco` para que no se repita (ver propuesta abajo).

### Resumen

- **No hay errores en los reportes:** muestran bien lo que hay en las tablas.
- ✅ **Mar Picante, Banco (+8,601.30):** el cliente confirmó que eran documentos eliminados que nunca se
  procesaron. Se eliminaron de `CtaBanco` los 9 abonos "Desde Caja P.E" y también BAN1-002535 (Clase 5,
  error humano) el 14/12/2026.
- ✅ **Mar Picante, Caja (+220.00):** el cajero quitó la fila duplicada de 364.00 y la de 60.00. El 14/12/2026
  se insertó la fila faltante de B001-236164 (204.00).
- ⏳ **Mar Picante, cuenta BBVA MP(4):** queda en −9,612.30 en el sistema. Falta revisar con el cliente
  BAN1-002492 (4,400.00), BAN1-002538 (5,500.00) y BAN1-002539 (896.90, octubre).
- ✅ **Abruzzo (−2,019.50):** el turno se cerró tarde y el abono se pasó al mes siguiente. El 14/12/2026 se
  corrigió la fecha de los 2 abonos y noviembre cuadra.
- ⏳ **`sp_abonos_banco`:** sin cambio. Volverá a pasar cada vez que un turno de fin de mes se cierre después de
  las 12:59 del día siguiente.

### Cambios hechos en la base de datos (14/12/2026)

Todos se probaron antes en seco con ROLLBACK y tienen script para deshacerlos.

| Cambio | Script aplicado | Para deshacer |
|---|---|---|
| Borrar BAN1-002535 de `CtaBanco` (1,011.00) | `sql/eliminar_ctabanco_BAN1-002535.sql` | `sql/respaldos/ctabanco_BAN1-002535_2026-12-14.sql` |
| Borrar 9 abonos "Desde Caja P.E" de `CtaBanco` (8,601.30) | `sql/eliminar_ctabanco_BAN1_POS_externo_9_docs.sql` | `sql/respaldos/ctabanco_BAN1_POS_externo_9_docs_2026-12-14.sql` |
| Insertar en `Caja` la fila de B001-236164 (204.00, Numero 477182) | `sql/insertar_caja_B001-236164.sql` | `sql/respaldos/caja_B001-236164_deshacer_2026-12-14.sql` |
| Abruzzo: pasar al 30/11/2026 23:59 la fecha de los abonos 69412 y 69413 (2,019.50) | `sql/corregir_fecha_ctabanco_D001-076746.sql` | `sql/respaldos/ctabanco_D001-076746_fecha_original_2026-12-14.sql` |

### Propuesta pendiente de aprobación

Ajustar `sp_abonos_banco` para que use la fecha de las ventas del turno y no la hora del cierre. Así un
cierre tardío no movería el abono de mes. Es un cambio en un SP de la nube: antes se respaldaría la
definición vigente en `sql/respaldos/`.

- Planilla de seguimiento de los documentos BAN1 de Mar Picante 1:
  `updates/seguimiento_BAN1_POS_externo_MP1_nov2026.xlsx`. Muestra la situación **antes** de los borrados del
  14/12/2026 y se conserva como evidencia.

---

## 14/12/2026 — "No autorizado" al grabar un esquema en Ingresos VS Egresos (Francisco Senmache)

Contexto: Francisco Senmache (`fsenmache`, rol administrador) personaliza el reporte de Ingresos VS Egresos
(crea grupos, etc.) y al grabar le aparece "No autorizado". Solo se hicieron consultas de lectura, sin cambios
en el sistema.

### Diagnóstico: se pierde la sesión, no es un problema de perfil

- **El perfil está bien.** Tiene rol administrador y el permiso `estados_resultados`, y ya grabó 7 esquemas
  sin problema (el último el 14/12 a las 12:38, hora de Lima). El fallo es intermitente.
- **"No autorizado" es un 401 de `isAuthenticated`** (`server.js:72-76`): la petición llega sin sesión válida.
  Si fuera un tema de rol o de empresa, el mensaje sería "Sin permisos" (403).
- **Por qué se pierde la sesión** (`server.js:33-38`):
  1. Las sesiones se guardan en la memoria del servidor (`MemoryStore` de express-session). Si el proceso se
     reinicia mientras el usuario trabaja (un despliegue, una caída o el hosting que despierta la app tras
     dormirla por inactividad), todas las sesiones se borran.
  2. Armar grupos ocurre solo en el navegador: puede pasar mucho tiempo sin peticiones al servidor y el
     primer contacto es el "Guardar", cuando la sesión ya no existe.
  3. La cookie dura 24 horas fijas desde el login y no se renueva con el uso.
  4. Al recibir el 401, el frontend solo muestra el mensaje (`public/script.js:5709-5711` y `5729-5731`). No
     avisa que hay que volver a entrar, y si el usuario recarga la página pierde lo que armó.

**Para no perder cambios mientras tanto:** abrir otra pestaña, iniciar sesión ahí y, sin recargar la pestaña
del reporte, volver a ella y presionar Guardar. Las dos pestañas comparten la cookie nueva.

### Corrección propuesta

- [x] **Guardar las sesiones en Azure SQL** en vez de en memoria, para que sobrevivan a los reinicios.
- [x] **Activar `rolling: true`** en la sesión, para que se renueve mientras la persona la usa.
- [x] **Guardar el borrador antes de mandarlo al servidor.** Si la respuesta es 401, el sistema pide volver a
  iniciar sesión y después recupera el borrador.

**15/12/2026 — Implementado, desplegado y verificado en producción** (commits `05e9d50` y `93b3a3b`; ver
`updates/progress.md` §6). La tabla `Sesiones_Web` ya registra las sesiones. Falta que Francisco confirme
que ya graba sin "No autorizado".

---

## 23/12/2026 — Costo VS Venta: datos de costos y recetas para revisar con el cliente

Encontrado al construir Costeo de Platos › Costo VS Venta. No se modificó ningún dato del ERP: el estudio
solo marca estos casos.

### 1. Insumos con costo promedio (`Costo`) incoherente con el último costo (`CosReal`), más de 10 veces

| Insumo | Costo promedio | Último costo |
|---|---|---|
| 041964 ARROZ X KG | 15,840.3767 | 3.1996 |
| 042290 CAFE INSTANTANEO | 0.5276 | 25.4237 |
| 070369 AGUA TONICA | 0.0141 | 3.7288 |
| 041792 X SUDADO NORMAL | 0.0444 | 14.8492 |

- El arroz está en 1,507 platos de Mar Picante. Con el costo promedio, el food cost de Mar Picante en
  noviembre sale en 2,892 %; con el último costo, en 28.9 %.
- [ ] Confirmar con el cliente el costo correcto de cada insumo y corregirlo en Productos (desde el ERP o con un
  script con respaldo).

### 2. Recetas con unidades o costos que no cuadran

- Insumos registrados en Onzas, pero con el costo de la botella entera (por ejemplo, LICOR KAHLUA a 59.75 por
  "onza" en Abruzzo, RUSO NEGRO).
- Cantidades que parecen estar en la unidad equivocada (por ejemplo, LOMO SALTADO de Cocineria: 0.38 Gramos de
  X PAPA).
- Bebidas con insumos en Litros y receta en Unidad (por ejemplo, MARACUYA POR VASO 0.5 Unidad de un insumo de
  S/ 40 por litro): salen en "Pérdida".
- Platos vendidos sin receta en noviembre: Cocineria 80, Mar Picante 71, Abruzzo 67.
- [ ] Revisar con el cliente los platos marcados como "Pérdida" o con aviso de unidad y corregir sus recetas
  en Gestión Recetas.

---

## 31/12/2026 — Costo VS Venta: aplicar la tasa de IGV según la fecha de la venta

Contexto: `Valores.Igvv` pasó de 10.5 a 15 el 31/12/2026 a las 19:44 (`sql/cambio_igvv_15_precios.sql`), para vender con la
nueva tasa desde el 01/01/2027. Los precios finales de carta no cambian.

- **Costo VS Venta (sedimApp)** usa el `Igvv` actual para todo el historial. Desde el cambio, las ventas netas de 2026
  salen 3.9 % más bajas (se dividen entre 1.15 en lugar de 1.105), y con ellas el margen y el food cost.
- [x] Aplicar la tasa según la fecha de la venta: 10.5 % hasta el 31/12/2026 y 15 % desde el 01/01/2027. Incluye la
  tendencia mensual y los períodos que cruzan ambos años (`lib/costeo-platos-report.js` y `cpCargarDatos` en `server.js`).
  **02/01/2027:** implementado y desplegado (`f3046ef`), confirmado por el usuario. Detalle en `progress.md`.
- [x] **Tramo del 10 %** (aprobado por el usuario el 02/01/2027): las ventas hasta el 15/02/2026 usan 10 %, como se emitieron los
  comprobantes. El 10/02/2026 salió a 10.5 % de forma aislada (del 11 al 15/02 volvió a 10 %); ese día se calcula con 10 %.
