-- ============================================================
--  AUDITORÍA › DESCARGA DE TABLAS SISTEMA
--  DT_Descargas: quién descargó qué tabla, con qué filtros y cuántas filas.
--  Ejecutar en MPRestaurante (Azure SQL). Re-ejecutable. No modifica tablas del ERP.
-- ============================================================
IF OBJECT_ID('dbo.DT_Descargas', 'U') IS NULL
    CREATE TABLE dbo.DT_Descargas (
        Id      INT IDENTITY(1, 1) NOT NULL CONSTRAINT PK_DT_Descargas PRIMARY KEY,
        Inicio  DATETIME2(0)  NOT NULL CONSTRAINT DF_DT_Descargas_Inicio DEFAULT (SYSUTCDATETIME()), -- UTC
        Fin     DATETIME2(0)  NULL,                                                                  -- UTC
        Usuario NVARCHAR(100) NOT NULL,
        Tabla   NVARCHAR(128) NOT NULL,
        Formato VARCHAR(4)    NOT NULL,
        Detalle NVARCHAR(MAX) NOT NULL, -- JSON: columnas, filtro de fechas, separador
        Filas   INT           NULL,
        Estado  VARCHAR(12)   NOT NULL CONSTRAINT DF_DT_Descargas_Estado DEFAULT ('en curso') -- en curso, completa, cancelada, error
    );
GO
