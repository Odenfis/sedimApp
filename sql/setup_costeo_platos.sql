-- ============================================================
--  COSTEO DE PLATOS (Control › Costeo de Platos › Costo VS Venta)
--  Crea las tablas propias del estudio y el módulo/permiso 'costeo_platos'.
--  Ejecutar en la base de datos de la app (MPRestaurante, Azure SQL).
--  Re-ejecutable (guardas IF NOT EXISTS). No modifica Productos, Recetas,
--  Lineas, Clases ni ninguna tabla del ERP: solo las lee.
-- ============================================================

-- 1) Costos personalizados por plato (aceite, gas, empaque, etc.)
--    Tipo 'MONTO': S/ por plato (sin IGV). Tipo 'PCT': % sobre el costo de la receta.
IF OBJECT_ID('dbo.CP_CostosExtra', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.CP_CostosExtra (
        Id          INT IDENTITY(1, 1) NOT NULL,
        CodPro      CHAR(10)       NOT NULL,
        Concepto    NVARCHAR(80)   NOT NULL,
        Tipo        VARCHAR(5)     NOT NULL CONSTRAINT DF_CP_CostosExtra_Tipo DEFAULT ('MONTO'),
        Valor       DECIMAL(12, 4) NOT NULL,
        Icono       VARCHAR(40)    NULL,
        Activo      BIT            NOT NULL CONSTRAINT DF_CP_CostosExtra_Activo DEFAULT ((1)),
        UsuarioCrea NVARCHAR(100)  NULL,
        FechaCrea   DATETIME2(0)   NOT NULL CONSTRAINT DF_CP_CostosExtra_FechaCrea DEFAULT (SYSUTCDATETIME()),
        UsuarioMod  NVARCHAR(100)  NULL,
        FechaMod    DATETIME2(0)   NULL,
        CONSTRAINT PK_CP_CostosExtra PRIMARY KEY CLUSTERED (Id ASC),
        CONSTRAINT FK_CP_CostosExtra_Productos FOREIGN KEY (CodPro) REFERENCES dbo.Productos (CodPro),
        CONSTRAINT CK_CP_CostosExtra_Tipo CHECK (Tipo IN ('MONTO', 'PCT')),
        CONSTRAINT CK_CP_CostosExtra_Valor CHECK (Valor >= 0)
    );
    CREATE NONCLUSTERED INDEX IX_CP_CostosExtra_CodPro ON dbo.CP_CostosExtra (CodPro, Activo);
END;
GO

-- 2) Parámetros del estudio por empresa (Empresa = Tablas n_codtabla 200 / Empresas_Acceso.tabla200_numero)
IF OBJECT_ID('dbo.CP_Parametros', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.CP_Parametros (
        Empresa           INT           NOT NULL,
        FoodCostObjetivo  DECIMAL(5, 2) NOT NULL CONSTRAINT DF_CP_Parametros_FCObj DEFAULT ((30)),
        FoodCostAlerta    DECIMAL(5, 2) NOT NULL CONSTRAINT DF_CP_Parametros_FCAle DEFAULT ((38)),
        CostoIndirectoPct DECIMAL(5, 2) NOT NULL CONSTRAINT DF_CP_Parametros_Indir DEFAULT ((0)),
        Usuario           NVARCHAR(100) NULL,
        FechaMod          DATETIME2(0)  NOT NULL CONSTRAINT DF_CP_Parametros_FechaMod DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT PK_CP_Parametros PRIMARY KEY CLUSTERED (Empresa ASC),
        CONSTRAINT CK_CP_Parametros_Rangos CHECK (FoodCostObjetivo > 0 AND FoodCostObjetivo < 100
            AND FoodCostAlerta >= FoodCostObjetivo AND FoodCostAlerta < 100
            AND CostoIndirectoPct >= 0 AND CostoIndirectoPct < 100)
    );
END;
GO

-- 3) Módulo (permiso) y asignación al rol Administrador
IF NOT EXISTS (SELECT 1 FROM dbo.Modulos WHERE clave = 'costeo_platos')
BEGIN
    INSERT INTO dbo.Modulos (clave, nombre) VALUES ('costeo_platos', N'Costeo de Platos');
END;
GO

DECLARE @modulo_id INT = (SELECT id FROM dbo.Modulos WHERE clave = 'costeo_platos');
DECLARE @rol_admin INT = (SELECT TOP 1 id FROM dbo.Roles WHERE LOWER(nombre) = 'administrador');

IF @modulo_id IS NOT NULL AND @rol_admin IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM dbo.Roles_Permisos WHERE rol_id = @rol_admin AND modulo_id = @modulo_id)
BEGIN
    INSERT INTO dbo.Roles_Permisos (rol_id, modulo_id) VALUES (@rol_admin, @modulo_id);
END;
GO

-- Verificación (los usuarios deben volver a iniciar sesión para ver el módulo)
SELECT DB_NAME() AS base_datos,
       OBJECT_ID('dbo.CP_CostosExtra', 'U') AS cp_costos_extra,
       OBJECT_ID('dbo.CP_Parametros', 'U') AS cp_parametros;
SELECT m.id, m.clave, m.nombre, r.nombre AS rol
FROM dbo.Modulos m
LEFT JOIN dbo.Roles_Permisos rp ON rp.modulo_id = m.id
LEFT JOIN dbo.Roles r ON r.id = rp.rol_id
WHERE m.clave = 'costeo_platos';
