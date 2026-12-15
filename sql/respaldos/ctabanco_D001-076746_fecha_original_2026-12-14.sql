-- Deshace sql/corregir_fecha_ctabanco_D001-076746.sql: devuelve las filas 69412 y 69413 de CtaBanco
-- (Abruzzo, D001-076746) a su fecha original 01/12/2026 13:47.
SET XACT_ABORT ON;
BEGIN TRANSACTION;

UPDATE dbo.CtaBanco
SET Fecha = '2026-12-01T13:47:00'
WHERE Numero IN (69412, 69413) AND Documento = 'D001-076746' AND Fecha = '2026-11-30T23:59:00';

IF @@ROWCOUNT <> 2
BEGIN
    ROLLBACK;
    THROW 50001, 'No se encontraron exactamente 2 filas para restaurar. No se cambió nada.', 1;
END

COMMIT;
