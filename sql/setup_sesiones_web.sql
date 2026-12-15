-- ============================================================
--  SESIONES WEB PERSISTENTES
--  Tabla donde express-session guarda las sesiones del dashboard (lib/mssql-session-store.js),
--  para que sobrevivan a los reinicios del servidor.
--  Ejecutar una sola vez en Azure SQL ANTES de desplegar el cambio. Es re-ejecutable.
--  No toca ninguna tabla del ERP.
-- ============================================================

IF OBJECT_ID('dbo.Sesiones_Web', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.Sesiones_Web (
        sid     NVARCHAR(255) NOT NULL CONSTRAINT PK_Sesiones_Web PRIMARY KEY,
        sess    NVARCHAR(MAX) NOT NULL,   -- JSON serializado por express-session
        expira  DATETIME2(0)  NOT NULL    -- UTC
    );
END;
GO

-- Limpieza periódica de sesiones vencidas (DELETE WHERE expira < SYSUTCDATETIME()).
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_Sesiones_Web_expira' AND object_id = OBJECT_ID('dbo.Sesiones_Web'))
    CREATE INDEX IX_Sesiones_Web_expira ON dbo.Sesiones_Web (expira);
GO

-- Verificación rápida
SELECT c.name AS columna, t.name AS tipo, c.max_length, c.is_nullable
FROM sys.columns c JOIN sys.types t ON t.user_type_id = c.user_type_id
WHERE c.object_id = OBJECT_ID('dbo.Sesiones_Web')
ORDER BY c.column_id;
