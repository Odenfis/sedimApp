-- Elimina de CtaBanco 9 abonos manuales "Desde Caja P.E" (BBVA MP(4), nov 2026, total 8,601.30).
-- El cliente indica que corresponden a documentos eliminados que nunca se procesaron.
-- Respaldo previo: sql/respaldos/ctabanco_BAN1_POS_externo_9_docs_2026-12-14.sql
-- Efecto esperado: Banco de Mar Picante 1 en nov 2026 (Ingresos VS Egresos) baja de 235,484.80 a 226,883.50;
-- el saldo de BBVA MP(4) pasa de -1,011.00 a -9,612.30.
SET XACT_ABORT ON;
BEGIN TRANSACTION;

DECLARE @esperadas TABLE (Numero int PRIMARY KEY, Documento char(20), Monto money, Fecha smalldatetime);
INSERT INTO @esperadas VALUES
    (67620, 'BAN1-002494', 952.00, '2026-11-06T00:00:00'),
    (67621, 'BAN1-002495', 2261.20, '2026-11-07T00:00:00'),
    (67622, 'BAN1-002496', 925.50, '2026-11-08T00:00:00'),
    (67623, 'BAN1-002497', 674.50, '2026-11-09T00:00:00'),
    (67624, 'BAN1-002498', 176.00, '2026-11-11T00:00:00'),
    (68227, 'BAN1-002533', 386.00, '2026-11-13T00:00:00'),
    (68228, 'BAN1-002534', 1449.60, '2026-11-14T00:00:00'),
    (68230, 'BAN1-002536', 869.50, '2026-11-17T00:00:00'),
    (68237, 'BAN1-002537', 907.00, '2026-11-18T00:00:00');

IF (SELECT COUNT(*) FROM dbo.CtaBanco cb JOIN @esperadas e
      ON e.Numero = cb.Numero AND RTRIM(e.Documento) = RTRIM(cb.Documento) AND e.Monto = cb.Monto AND e.Fecha = cb.Fecha
    WHERE RTRIM(cb.Cuenta) = '0000000101010' AND cb.Tipo = 2 AND cb.Clase = 4 AND RTRIM(cb.Detalle) = 'Desde Caja P.E') <> 9
BEGIN
    ROLLBACK TRANSACTION;
    THROW 50011, 'Las 9 filas no coinciden con lo esperado; no se eliminó nada.', 1;
END

IF EXISTS (SELECT 1 FROM dbo.Caja WHERE RTRIM(Documento) IN ('BAN1-002494', 'BAN1-002495', 'BAN1-002496', 'BAN1-002497', 'BAN1-002498', 'BAN1-002533', 'BAN1-002534', 'BAN1-002536', 'BAN1-002537'))
BEGIN
    ROLLBACK TRANSACTION;
    THROW 50012, 'Existen filas en Caja con alguno de estos documentos; revisar antes de eliminar.', 1;
END

DELETE cb FROM dbo.CtaBanco cb JOIN @esperadas e
  ON e.Numero = cb.Numero AND RTRIM(e.Documento) = RTRIM(cb.Documento) AND e.Monto = cb.Monto AND e.Fecha = cb.Fecha
WHERE RTRIM(cb.Cuenta) = '0000000101010' AND cb.Tipo = 2 AND cb.Clase = 4 AND RTRIM(cb.Detalle) = 'Desde Caja P.E';

IF @@ROWCOUNT <> 9
BEGIN
    ROLLBACK TRANSACTION;
    THROW 50013, 'El DELETE no afectó exactamente 9 filas; se revirtió.', 1;
END

COMMIT TRANSACTION;
