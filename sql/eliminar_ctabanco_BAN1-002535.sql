-- Elimina de CtaBanco el abono BAN1-002535 (Numero 68229), creado por error humano según el cliente.
-- Respaldo previo: sql/respaldos/ctabanco_BAN1-002535_2026-12-14.sql
-- Efecto esperado: el saldo de BBVA MP(4) (0000000101010) pasa de 0.00 a -1,011.00.
-- Ingresos VS Egresos no cambia (solo suma Clase 4).
SET XACT_ABORT ON;
BEGIN TRANSACTION;

IF (SELECT COUNT(*) FROM dbo.CtaBanco
    WHERE Numero = 68229 AND RTRIM(Documento) = 'BAN1-002535' AND RTRIM(Cuenta) = '0000000101010'
      AND Tipo = 2 AND Clase = 5 AND Monto = 1011 AND Fecha = '2026-11-16T00:00:00') <> 1
BEGIN
    ROLLBACK TRANSACTION;
    THROW 50001, 'La fila BAN1-002535 no coincide con lo esperado; no se eliminó nada.', 1;
END

IF EXISTS (SELECT 1 FROM dbo.Caja WHERE RTRIM(Documento) = 'BAN1-002535')
BEGIN
    ROLLBACK TRANSACTION;
    THROW 50002, 'Existe una fila en Caja con BAN1-002535; revisar antes de eliminar.', 1;
END

DELETE FROM dbo.CtaBanco
WHERE Numero = 68229 AND RTRIM(Documento) = 'BAN1-002535' AND RTRIM(Cuenta) = '0000000101010'
  AND Tipo = 2 AND Clase = 5 AND Monto = 1011 AND Fecha = '2026-11-16T00:00:00';

IF @@ROWCOUNT <> 1
BEGIN
    ROLLBACK TRANSACTION;
    THROW 50003, 'El DELETE no afectó exactamente 1 fila; se revirtió.', 1;
END

COMMIT TRANSACTION;
