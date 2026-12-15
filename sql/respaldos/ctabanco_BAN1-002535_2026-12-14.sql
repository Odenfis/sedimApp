-- Respaldo de la fila de CtaBanco BAN1-002535 (Numero 68229) tomado el 2026-12-14, antes de eliminarla.
-- Motivo: el cliente indica que el registro se creó por error humano (abono manual "Desde Caja P.E",
-- cuenta BBVA MP(4) 0000000101010, Tipo 2, Clase 5, 1,011.00, 16/11/2026).
-- Para restaurar: ejecutar este script completo (reinserta la fila con el mismo Numero).
SET IDENTITY_INSERT dbo.CtaBanco ON;

INSERT INTO dbo.CtaBanco (Numero, Tipo, Clase, Cuenta, Documento, Monto, Fecha, Pendiente, Detalle, CodProv, Codpro)
VALUES (68229, 2, 5, '0000000101010', 'BAN1-002535', 1011.00, '2026-11-16T00:00:00', 0, 'Desde Caja P.E', '', '');

SET IDENTITY_INSERT dbo.CtaBanco OFF;
