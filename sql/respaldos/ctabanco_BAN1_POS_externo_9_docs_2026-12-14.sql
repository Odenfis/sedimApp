-- Respaldo de 9 filas de CtaBanco "Desde Caja P.E" (cuenta BBVA MP(4) 0000000101010) tomado el 2026-12-14, antes de eliminarlas.
-- Motivo: el cliente indica que corresponden a documentos eliminados que nunca se procesaron (problema del ERP ya corregido).
-- Documentos: BAN1-002494..002498 y BAN1-002533, 002534, 002536, 002537. Total 8,601.30.
-- Para restaurar: ejecutar este script completo (reinserta las filas con el mismo Numero).
SET IDENTITY_INSERT dbo.CtaBanco ON;

INSERT INTO dbo.CtaBanco (Numero, Tipo, Clase, Cuenta, Documento, Monto, Fecha, Pendiente, Detalle, CodProv, Codpro)
VALUES
(67620, 2, 4, '0000000101010', 'BAN1-002494', 952.00, '2026-11-06T00:00:00', 1, 'Desde Caja P.E', '', ''),
(67621, 2, 4, '0000000101010', 'BAN1-002495', 2261.20, '2026-11-07T00:00:00', 1, 'Desde Caja P.E', '', ''),
(67622, 2, 4, '0000000101010', 'BAN1-002496', 925.50, '2026-11-08T00:00:00', 1, 'Desde Caja P.E', '', ''),
(67623, 2, 4, '0000000101010', 'BAN1-002497', 674.50, '2026-11-09T00:00:00', 1, 'Desde Caja P.E', '', ''),
(67624, 2, 4, '0000000101010', 'BAN1-002498', 176.00, '2026-11-11T00:00:00', 1, 'Desde Caja P.E', '', ''),
(68227, 2, 4, '0000000101010', 'BAN1-002533', 386.00, '2026-11-13T00:00:00', 1, 'Desde Caja P.E', '', ''),
(68228, 2, 4, '0000000101010', 'BAN1-002534', 1449.60, '2026-11-14T00:00:00', 1, 'Desde Caja P.E', '', ''),
(68230, 2, 4, '0000000101010', 'BAN1-002536', 869.50, '2026-11-17T00:00:00', 1, 'Desde Caja P.E', '', ''),
(68237, 2, 4, '0000000101010', 'BAN1-002537', 907.00, '2026-11-18T00:00:00', 1, 'Desde Caja P.E', '', '');

SET IDENTITY_INSERT dbo.CtaBanco OFF;
