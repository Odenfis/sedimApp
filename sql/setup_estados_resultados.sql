-- ============================================================
--  ESTADOS RESULTADOS (Control › Estados Resultados)
--  Módulo/permiso 'estados_resultados' para "Estado Resultados Restaurante".
--  Ejecutar una sola vez en la base de datos (Azure SQL).
--  El script es re-ejecutable (usa guardas IF NOT EXISTS).
--  No modifica sp_Estado_Resultados ni sus tablas.
-- ============================================================

-- 1) Nuevo módulo (permiso)
IF NOT EXISTS (SELECT 1 FROM dbo.Modulos WHERE clave = 'estados_resultados')
BEGIN
    INSERT INTO dbo.Modulos (clave, nombre) VALUES ('estados_resultados', N'Estados de Resultados');
END;
GO

-- 2) Asignar el permiso al rol Administrador
--    (para otros roles: INSERT INTO dbo.Roles_Permisos (rol_id, modulo_id) con el id del rol)
DECLARE @modulo_id INT = (SELECT id FROM dbo.Modulos WHERE clave = 'estados_resultados');
DECLARE @rol_admin INT = (SELECT TOP 1 id FROM dbo.Roles WHERE LOWER(nombre) = 'administrador');

IF @modulo_id IS NOT NULL AND @rol_admin IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM dbo.Roles_Permisos WHERE rol_id = @rol_admin AND modulo_id = @modulo_id)
BEGIN
    INSERT INTO dbo.Roles_Permisos (rol_id, modulo_id) VALUES (@rol_admin, @modulo_id);
END;
GO

-- Verificación rápida (los usuarios deben volver a iniciar sesión para ver el módulo)
SELECT m.id, m.clave, m.nombre, r.nombre AS rol
FROM dbo.Modulos m
LEFT JOIN dbo.Roles_Permisos rp ON rp.modulo_id = m.id
LEFT JOIN dbo.Roles r ON r.id = rp.rol_id
WHERE m.clave = 'estados_resultados';
