// Reglas de Productos que no dependen de la base.

// Los códigos 07 son de Cocineria (02), que los usó un tiempo. Ese prefijo no figura en Empresas_Acceso y ya no se crean nuevos.
const PREFIJO_07 = '07';
const empresaDePrefijo = prefijo => prefijo === PREFIJO_07 ? '02' : prefijo;

// Tipos (Tablas n_codtabla = 10): 1 Insumo, 2 Insumo - Producto, 3 Producto, 4 Servicio.
const esInsumo = tipo => [1, 2].includes(Number(tipo));

/**
 * Revisa si un cambio de tipo deja inválida alguna receta o saca un 07 de los tipos que maneja el panel.
 * @param {{prefijo: string, tipo: number, enRecetas: number, insumosReceta: number}} actual
 * @param {number|string} nuevo tipo solicitado
 * @returns {string|null} motivo del rechazo, o null si se permite
 */
function rechazoCambioTipo(actual, nuevo) {
    const tipo = Number(nuevo);
    if (tipo === Number(actual.tipo)) return null;
    if (![1, 2, 3, 4].includes(tipo)) return 'Seleccione un tipo de producto válido.';
    if (actual.prefijo === PREFIJO_07 && !esInsumo(tipo)) return 'Los productos 07 solo pueden ser Insumo o Insumo - Producto.';
    if (actual.enRecetas > 0 && !esInsumo(tipo)) {
        return `No se puede cambiar el tipo: se usa como insumo en ${actual.enRecetas} receta(s).`;
    }
    if (actual.insumosReceta > 0 && ![2, 3].includes(tipo)) return 'No se puede cambiar el tipo: el producto tiene su propia receta.';
    return null;
}

module.exports = { PREFIJO_07, empresaDePrefijo, esInsumo, rechazoCambioTipo };
