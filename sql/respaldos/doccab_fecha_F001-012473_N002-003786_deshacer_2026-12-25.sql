-- Deshace el cambio de Doccab.Fecha (2026-12-22 -> 2026-12-23) hecho el 25/12/2026 en 7 documentos.
-- Empresa 2, Turno 2, F001-012473 a 012475 y N002-003783 a 003786. Todos tenían Fecha = 2026-12-22 00:00.
SET XACT_ABORT ON;
BEGIN TRANSACTION;
UPDATE dbo.Doccab SET Fecha = '20261222'
WHERE Empresa = 2 AND Turno = 2 AND Fecha = '20261223' AND RTRIM(Numero) IN (
  'F001-012473',
  'F001-012474',
  'F001-012475',
  'N002-003783',
  'N002-003784',
  'N002-003785',
  'N002-003786'
);
IF @@ROWCOUNT <> 7
BEGIN
    ROLLBACK TRANSACTION;
    THROW 50031, 'No se afectaron exactamente 7 filas; se revirtió.', 1;
END
COMMIT TRANSACTION;
