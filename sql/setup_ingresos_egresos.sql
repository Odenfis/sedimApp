-- ============================================================
--  ESTADOS RESULTADOS › INGRESOS VS EGRESOS
--  Tabla de esquemas de agrupación (equivalencias entre categorías/razones de Caja y Banco).
--  Ejecutar una sola vez en Azure SQL. Es re-ejecutable (usa guardas IF NOT EXISTS).
--  No modifica sp_Balance_Calculo_anterior, t_balance ni las tablas del ERP.
--  Permiso: reutiliza el módulo 'estados_resultados' (sql/setup_estados_resultados.sql).
-- ============================================================

IF OBJECT_ID('dbo.IvE_Esquemas', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.IvE_Esquemas (
        id                INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_IvE_Esquemas PRIMARY KEY,
        empresa           INT            NOT NULL,              -- Empresas_Acceso.tabla200_numero
        nombre            NVARCHAR(60)   NOT NULL,
        reglas            NVARCHAR(MAX)  NOT NULL,              -- JSON { reglas: [...], ignoradas: [...] } validado en Node
        es_predeterminado BIT            NOT NULL CONSTRAINT DF_IvE_Esquemas_pred DEFAULT (0),
        activo            BIT            NOT NULL CONSTRAINT DF_IvE_Esquemas_activo DEFAULT (1),
        version           INT            NOT NULL CONSTRAINT DF_IvE_Esquemas_version DEFAULT (1),
        creado_por        NVARCHAR(100)  NULL,
        creado_en         DATETIME2(0)   NOT NULL CONSTRAINT DF_IvE_Esquemas_creado DEFAULT (SYSUTCDATETIME()),
        actualizado_por   NVARCHAR(100)  NULL,
        actualizado_en    DATETIME2(0)   NULL,
        CONSTRAINT CK_IvE_Esquemas_reglas_json CHECK (ISJSON(reglas) = 1)
    );
END;
GO

-- Un nombre activo único por empresa.
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_IvE_Esquemas_nombre' AND object_id = OBJECT_ID('dbo.IvE_Esquemas'))
    CREATE UNIQUE INDEX UX_IvE_Esquemas_nombre ON dbo.IvE_Esquemas (empresa, nombre) WHERE activo = 1;
GO

-- Como máximo un esquema predeterminado activo por empresa.
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_IvE_Esquemas_predeterminado' AND object_id = OBJECT_ID('dbo.IvE_Esquemas'))
    CREATE UNIQUE INDEX UX_IvE_Esquemas_predeterminado ON dbo.IvE_Esquemas (empresa) WHERE activo = 1 AND es_predeterminado = 1;
GO

-- Verificación rápida
SELECT c.name AS columna, t.name AS tipo, c.max_length, c.is_nullable
FROM sys.columns c JOIN sys.types t ON t.user_type_id = c.user_type_id
WHERE c.object_id = OBJECT_ID('dbo.IvE_Esquemas') ORDER BY c.column_id;
