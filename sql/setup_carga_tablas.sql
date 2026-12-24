-- ============================================================
--  AUDITORÍA › SUBIR A TABLAS DOCUMENTOS
--  CT_Cargas: registro de cada carga. CT_Prueba: tabla para ensayar sin tocar el ERP.
--  Ejecutar en MPRestaurante (Azure SQL). Re-ejecutable. No modifica tablas del ERP.
-- ============================================================
IF OBJECT_ID('dbo.CT_Cargas', 'U') IS NULL
    CREATE TABLE dbo.CT_Cargas (
        Id              INT IDENTITY(1, 1) NOT NULL CONSTRAINT PK_CT_Cargas PRIMARY KEY,
        Fecha           DATETIME2(0)  NOT NULL CONSTRAINT DF_CT_Cargas_Fecha DEFAULT (SYSUTCDATETIME()), -- UTC
        Usuario         NVARCHAR(100) NOT NULL,
        Archivo         NVARCHAR(260) NOT NULL,
        Hash            CHAR(64)      NOT NULL,
        Detalle         NVARCHAR(MAX) NOT NULL, -- JSON: tabla, filas, insertadas, omitidas
        TotalInsertadas INT           NOT NULL
    );
GO

IF OBJECT_ID('dbo.CT_Prueba', 'U') IS NULL
    CREATE TABLE dbo.CT_Prueba (
        Codigo   CHAR(10)      NOT NULL CONSTRAINT PK_CT_Prueba PRIMARY KEY,
        Nombre   VARCHAR(50)   NOT NULL,
        Cantidad INT           NULL,
        Precio   MONEY         NULL,
        Tasa     DECIMAL(9, 2) NULL,
        Fecha    SMALLDATETIME NULL,
        Activo   BIT           NOT NULL CONSTRAINT DF_CT_Prueba_Activo DEFAULT ((1))
    );
GO
