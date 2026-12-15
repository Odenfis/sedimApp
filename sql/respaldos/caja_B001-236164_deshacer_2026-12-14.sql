-- Deshace la inserción del 2026-12-14 en Caja de la boleta B001-236164 (Numero 477182, 204.00, 09/11/2026 12:54).
-- Antes de esa fecha la boleta no tenía fila en Caja. Ejecutar solo si hay que revertir la corrección.
SET XACT_ABORT ON;
BEGIN TRANSACTION;

DELETE FROM dbo.Caja
WHERE Numero = 477182 AND RTRIM(Documento) = 'B001-236164' AND Tipo = 2 AND Razon = 1 AND Monto = 204 AND Cajero = 4;

IF @@ROWCOUNT <> 1
BEGIN
    ROLLBACK TRANSACTION;
    THROW 50024, 'No se encontró exactamente 1 fila para deshacer; no se borró nada.', 1;
END

COMMIT TRANSACTION;
