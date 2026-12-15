-- Abruzzo (empresa 6): el turno Día del 30/11/2026 se cerró el 01/12/2026 a las 13:47.
-- sp_abonos_banco solo retrocede la fecha si el cierre ocurre entre las 00:00 y las 12:59, así que los abonos
-- de ese turno quedaron con fecha de diciembre. Se pasan al 30/11/2026 23:59, la misma convención que usa el SP
-- para los cierres nocturnos (inicio del día del cierre menos 1 minuto).
-- Filas: CtaBanco 69412 (Niubiz 1,979.50) y 69413 (Rappi 40.00), documento D001-076746, cuenta BCP 570-7108558-0-89.
-- Coinciden con los pagos de los comprobantes del 30/11 (tipo 1: 1,979.50 en 16 pagos; tipo 9: 40.00 en 1 pago).
-- Para deshacer: sql/respaldos/ctabanco_D001-076746_fecha_original_2026-12-14.sql
SET XACT_ABORT ON;
BEGIN TRANSACTION;

IF (SELECT COUNT(*) FROM dbo.CtaBanco
    WHERE Numero IN (69412, 69413) AND Documento = 'D001-076746' AND Cuenta = '570-7108558-0-89'
      AND Tipo = 2 AND Clase = 4 AND Fecha = '2026-12-01T13:47:00'
      AND ((Numero = 69412 AND Monto = 1979.50 AND Detalle = 'Desde Caja Niubiz')
        OR (Numero = 69413 AND Monto = 40.00 AND Detalle = 'Desde Caja Rappi'))) <> 2
BEGIN
    ROLLBACK;
    THROW 50001, 'Las filas 69412/69413 no coinciden con lo esperado. No se cambió nada.', 1;
END

UPDATE dbo.CtaBanco
SET Fecha = '2026-11-30T23:59:00'
WHERE Numero IN (69412, 69413) AND Documento = 'D001-076746' AND Fecha = '2026-12-01T13:47:00';

IF @@ROWCOUNT <> 2
BEGIN
    ROLLBACK;
    THROW 50002, 'La actualización no afectó exactamente 2 filas. No se cambió nada.', 1;
END

COMMIT;
