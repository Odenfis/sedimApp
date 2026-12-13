-- ============================================================
--  sp_Balance_Calculo_anterior: agrega "Ventas sin documento (Notas de Venta)" como ingreso de Caja.
--  Pagos tipo 11 (Adelanto Nota Venta) de ventas_Est, por empresa/mes/anio.
--  Respaldo previo: sql/respaldos/sp_Balance_Calculo_anterior_2026-12-13.sql
-- ============================================================
ALTER procedure [dbo].[sp_Balance_Calculo_anterior]
 @empresa int,@mes int,@anio int
 as
 declare @monto money
 declare @estado char(20)
 delete t_balance
 --1 Ingresos Caja
 set @monto=(SELECT sum(monto) FROM     dbo.Caja 
			WHERE  (dbo.Caja.Tipo = 2) AND (dbo.Caja.Razon = 1) AND (YEAR(dbo.Caja.Fecha)=@anio)
			AND (month(dbo.Caja.Fecha)=@mes) and (dbo.caja.cajero=@empresa) AND (dbo.Caja.Eliminado = 0))
 insert into t_Balance values(@empresa,'1.Ingresos Caja','Caja','Venta',@monto)

 --1b Ingresos Caja: ventas sin documento (Adelanto Nota Venta, Pagos_Tickets tipo 11).
 --   No se abonan a CtaBanco; se reportan como efectivo/Caja. Misma fuente que Estadistica de Venta (ventas_Est).
 set @monto=(SELECT sum(v.Soles) FROM dbo.ventas_Est v
             INNER JOIN dbo.Tablas t ON t.n_codtabla=200 AND t.n_numero=@empresa
                    AND RTRIM(t.c_describe)=RTRIM(v.Empresa)
             WHERE v.Tipo=11 AND v.Anio=@anio AND v.Mes=@mes)
 if isnull(@monto,0)<>0
    insert into t_Balance values(@empresa,'1.Ingresos Caja','Caja','Ventas sin documento (Notas de Venta)',@monto)

 --2 Ingresos Banco
 set @monto=(SELECT sum(monto) FROM  dbo.CtaBanco INNER JOIN
             dbo.Bancos ON Bancos.Cuenta = CtaBanco.Cuenta
				WHERE (dbo.CtaBanco.Tipo = 2) AND (dbo.CtaBanco.Clase = 4) AND (RTRIM(CtaBanco.Detalle) <> 'Desde Caja') 
				AND (YEAR(dbo.CtaBanco.Fecha) = @anio)
				aND (MONTH(dbo.CtaBanco.Fecha) = @mes) AND bancos.empresa=@empresa)
 insert into t_Balance values(@empresa,'2.Ingresos Banco','Banco','Venta',@monto)

 --3 Egresos Caja
 set @estado='3.Egreso Caja'
 insert into t_balance (Empresa,Estado,Categoria,Razon,Monto)
 SELECT @empresa,@estado,t2.c_describe AS Categoria, t1.c_describe AS Razon,-sum(c.Monto)
 FROM     dbo.Caja AS c INNER JOIN
                  dbo.Tablas AS t1 ON t1.n_codtabla = 15 AND t1.n_numero = c.Razon INNER JOIN
                  dbo.Tablas AS t2 ON t2.n_codtabla = 49 AND t2.n_numero = CONVERT(int, t1.conversion) 
  WHERE  (c.Tipo = 1) AND (c.Eliminado = 0) AND (YEAR(c.Fecha) = @anio)
  and (month(c.Fecha) = @mes) AND (c.Razon <> 61) AND (c.Razon <> 2) and cajero=@empresa
  Group by t2.c_describe,t1.c_describe

  --4 Egresos Banco
  set @estado='4.Egreso Banco'
  insert into t_balance (Empresa,Estado,Categoria,Razon,Monto)
  SELECT @empresa,@estado, 'CtaBancos' AS Categoria, rtrim(t4.c_describe) AS Razon,-sum(ct.Monto)
   FROM     CtaBanco ct INNER JOIN
                  dbo.Tablas AS t4 ON t4.n_codtabla = 27 AND t4.n_numero = ct.Clase LEFT JOIN
                  dbo.Bancos b ON b.Cuenta = ct.Cuenta 
   WHERE  ct.tipo = 1 AND ct.Clase <> 1 AND (YEAR(ct.Fecha) = @anio)
    and (month(ct.Fecha) = @mes)  and (ct.Clase <> 4) AND (ct.Clase <> 43) and b.empresa=@empresa
    group by t4.c_describe

    insert into t_balance (Empresa,Estado,Categoria,Razon,Monto)
    SELECT  @empresa,@estado,rtrim(t7.c_describe) AS Categoria, rtrim(t6.c_describe)  AS Razon, -sum(ct.Monto) 
    FROM     CtaBanco ct INNER JOIN
                  dbo.Tablas AS t4 ON t4.n_codtabla = 27 AND t4.n_numero = ct.Clase LEFT JOIN
                  dbo.Proveedores p ON p.CodProv = ct.CodProv LEFT JOIN
                  dbo.Bancos b ON b.Cuenta = ct.Cuenta INNER JOIN
                  DetCom dc ON dc.Numero = ct.Documento AND dc.Codpro = ct.Codpro AND ROUND(subtotal * (1 +
                      (SELECT n_valor
                       FROM      Valores
                       WHERE   c_valor = 'Igv') / 100), 2) = ct.Monto INNER JOIN
                  Tablas t6 ON t6.n_codtabla = 15 AND t6.n_numero = dc.Clase INNER JOIN
                  Tablas t7 ON t7.n_codtabla = 49 AND t7.n_numero = t6.conversion 
                  where ct.tipo = 1 and ct.clase=1 and
                  (YEAR(ct.Fecha) = @anio) and (month(ct.Fecha) = @mes) and b.empresa=@empresa
                  group by t7.c_describe,t6.c_describe


GO
