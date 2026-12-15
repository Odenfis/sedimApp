-- Inserta en Caja la fila de ingreso por venta que le falta a la boleta B001-236164 (Mar Picante 1, 09/11/2026).
-- La venta existe en Doccab, ventas_Est (Efectivo), Pagos_Tickets (ticket T002-095088) y CtaCliente; solo faltaba Caja.
-- El cajero confirmó que los 204.00 entraron en el turno Día del 09/11/2026.
-- Efecto esperado: Caja de Mar Picante 1 en nov 2026 (Ingresos VS Egresos) sube de 114,432.00 a 114,636.00.
-- Para deshacer: ver sql/respaldos/caja_B001-236164_deshacer_2026-12-14.sql
SET XACT_ABORT ON;
BEGIN TRANSACTION;

IF EXISTS (SELECT 1 FROM dbo.Caja WHERE RTRIM(Documento) = 'B001-236164')
BEGIN
    ROLLBACK TRANSACTION;
    THROW 50021, 'B001-236164 ya tiene fila en Caja; no se insertó nada.', 1;
END

IF NOT EXISTS (SELECT 1 FROM dbo.Doccab
               WHERE RTRIM(Numero) = 'B001-236164' AND Total = 204 AND Empresa = 4 AND ISNULL(Eliminado, 0) = 0)
BEGIN
    ROLLBACK TRANSACTION;
    THROW 50022, 'La boleta B001-236164 no coincide con lo esperado (204.00, empresa 4, vigente); no se insertó nada.', 1;
END

INSERT INTO dbo.Caja (Documento, Tipo, Razon, Fecha, Destinatario, Empresa, Moneda, Cambio, Monto, Eliminado, Cajero, TipoCaja, Procesado)
VALUES ('B001-236164', 2, 1, '2026-11-09T12:54:00', '11123', 'JEANPIERRE JULINHO CERNA SAENZ', 1, 0, 204.00, 0, 4, 1, 1);

IF @@ROWCOUNT <> 1
BEGIN
    ROLLBACK TRANSACTION;
    THROW 50023, 'El INSERT no afectó exactamente 1 fila; se revirtió.', 1;
END

SELECT CAST(SCOPE_IDENTITY() AS int) AS NumeroInsertado;

COMMIT TRANSACTION;
