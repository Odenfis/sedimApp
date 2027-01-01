-- Cambio de Igvv de 10.5 a 15 (vigente desde el 01/01/2027) sin variar los precios finales de carta.
-- Ejecutar UNA vez, completo, en Azure SQL (MPRestaurante): con todos los turnos cerrados y antes de la
-- primera descarga del POS. No ejecutarlo en los POS locales.
SET XACT_ABORT ON;
SET NOCOUNT ON;

IF OBJECT_ID('dbo.Productos_antes_igv15','U') IS NOT NULL
   OR OBJECT_ID('dbo.Precios_antes_igv15','U') IS NOT NULL
    THROW 51001, 'El script ya se ejecutó: existen las tablas de respaldo.', 1;

-- Se necesitan 4 decimales para no perder centavos
IF EXISTS (
    SELECT 1 FROM sys.columns
    WHERE ((object_id = OBJECT_ID('dbo.Productos') AND name IN ('PventaMa','PventaMi'))
        OR (object_id = OBJECT_ID('dbo.Precios') AND name LIKE 'PreTema[1-6]'))
      AND TYPE_NAME(system_type_id) NOT IN ('money','smallmoney','float')
      AND scale < 4)
    THROW 51002, 'Hay columnas de precio con menos de 4 decimales. No se cambió nada.', 1;

BEGIN TRANSACTION;

-- 1. Nuevo IGV: solo si hoy está en 10.5 (no toca 'Igv' = 18)
UPDATE dbo.Valores SET n_valor = 15
WHERE c_valor = 'Igvv' AND ABS(n_valor - 10.5) < 0.001;
IF @@ROWCOUNT <> 1
    THROW 51003, 'Igvv no está en 10.5 o no hay una única fila. No se cambió nada.', 1;

-- 2. Respaldo de precios
SELECT CodPro, Afecto, PventaMa, PventaMi
INTO dbo.Productos_antes_igv15
FROM dbo.Productos WITH (TABLOCKX, HOLDLOCK);

SELECT Codpro, PreTema1, PreTema2, PreTema3, PreTema4, PreTema5, PreTema6
INTO dbo.Precios_antes_igv15
FROM dbo.Precios WITH (TABLOCKX, HOLDLOCK);

-- 3. Precio normal: precio final actual (10.5%) / 1.15
--    PventaMi acompaña a PventaMa solo donde hoy son iguales; si es distinto, no se toca.
UPDATE P
SET PventaMa = c.n,
    PventaMi = CASE WHEN P.PventaMi = P.PventaMa THEN c.n ELSE P.PventaMi END
FROM dbo.Productos P
CROSS APPLY (
    SELECT ROUND(CAST(FLOOR((CAST(P.PventaMa AS FLOAT) * (1E0 + 10.5E0/100E0)
           + 2.220446049250313E-16) * 100E0 + 0.5E0) / 100E0 AS DECIMAL(19,4)) / 1.15, 4) AS n
) c
WHERE P.Afecto <> 0 AND P.PventaMa > 0;

-- 4. Tarifas Feriado
UPDATE R
SET PreTema1 = c.n1, PreTema2 = c.n2, PreTema3 = c.n3,
    PreTema4 = c.n4, PreTema5 = c.n5, PreTema6 = c.n6
FROM dbo.Precios R
CROSS APPLY (
    SELECT MAX(CASE WHEN y.i=1 THEN y.n END) n1, MAX(CASE WHEN y.i=2 THEN y.n END) n2,
           MAX(CASE WHEN y.i=3 THEN y.n END) n3, MAX(CASE WHEN y.i=4 THEN y.n END) n4,
           MAX(CASE WHEN y.i=5 THEN y.n END) n5, MAX(CASE WHEN y.i=6 THEN y.n END) n6
    FROM (
        SELECT x.i, CASE WHEN x.v > 0 THEN
            ROUND(CAST(FLOOR((CAST(x.v AS FLOAT) * (1E0 + 10.5E0/100E0)
            + 2.220446049250313E-16) * 100E0 + 0.5E0) / 100E0 AS DECIMAL(19,4)) / 1.15, 4)
            ELSE x.v END n
        FROM (VALUES (1,R.PreTema1),(2,R.PreTema2),(3,R.PreTema3),
                     (4,R.PreTema4),(5,R.PreTema5),(6,R.PreTema6)) x(i,v)
    ) y
) c
WHERE EXISTS (
    SELECT 1 FROM dbo.Productos P
    WHERE P.CodPro COLLATE DATABASE_DEFAULT = R.Codpro COLLATE DATABASE_DEFAULT
      AND P.Afecto <> 0);

-- 5. Control: ningún precio final afecto puede variar
IF EXISTS (
    SELECT 1
    FROM (
        SELECT v.antes, v.despues
        FROM dbo.Productos_antes_igv15 a
        JOIN dbo.Productos p ON p.CodPro = a.CodPro
        CROSS APPLY (VALUES (a.PventaMa, p.PventaMa),
                            (CASE WHEN a.PventaMi = a.PventaMa THEN a.PventaMi END, p.PventaMi)) v(antes,despues)
        WHERE a.Afecto <> 0
        UNION ALL
        SELECT v.antes, v.despues
        FROM dbo.Precios_antes_igv15 a
        JOIN dbo.Precios r ON r.Codpro = a.Codpro
        CROSS APPLY (VALUES (a.PreTema1,r.PreTema1),(a.PreTema2,r.PreTema2),
                            (a.PreTema3,r.PreTema3),(a.PreTema4,r.PreTema4),
                            (a.PreTema5,r.PreTema5),(a.PreTema6,r.PreTema6)) v(antes,despues)
        WHERE EXISTS (SELECT 1 FROM dbo.Productos p
            WHERE p.CodPro COLLATE DATABASE_DEFAULT = a.Codpro COLLATE DATABASE_DEFAULT
              AND p.Afecto <> 0)
    ) t
    WHERE t.antes > 0
      AND ABS(FLOOR((CAST(t.antes AS FLOAT) * (1E0 + 10.5E0/100E0) + 2.220446049250313E-16) * 100E0 + 0.5E0)
            - FLOOR((CAST(t.despues AS FLOAT) * (1E0 + 15E0/100E0) + 2.220446049250313E-16) * 100E0 + 0.5E0)) > 0.1)
    THROW 51004, 'Algún precio final cambiaría. Se revirtió todo.', 1;

COMMIT;

-- 6. Resultado para revisar
SELECT c_valor, n_valor FROM dbo.Valores WHERE c_valor IN ('Igv','Igvv');

SELECT TOP 30 p.CodPro, p.Nombre, a.PventaMa BaseAntes, p.PventaMa BaseNueva, p.PventaMi MiNueva,
       ROUND(a.PventaMa * 1.105, 2) FinalAntes, ROUND(p.PventaMa * 1.15, 2) FinalNuevo
FROM dbo.Productos p
JOIN dbo.Productos_antes_igv15 a ON a.CodPro = p.CodPro
WHERE p.Afecto <> 0 AND p.PventaMa > 0
ORDER BY p.CodPro;
