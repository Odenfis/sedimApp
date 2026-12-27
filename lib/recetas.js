// Reglas de Gestión de Recetas que no dependen de la base.

const codigo = v => String(v || '').trim();

/**
 * Busca si algún insumo lleva de vuelta al producto cuya receta se guarda, directamente o por su propia receta.
 * @param {string} codProd producto cuya receta se guarda
 * @param {string[]} insumos códigos de los insumos propuestos
 * @param {{codProd: string, CodInsumo: string}[]} filas recetas existentes de los Insumo - Producto
 * @returns {string|null} el insumo propuesto que forma el ciclo, o null
 */
function insumoQueFormaCiclo(codProd, insumos, filas) {
    const objetivo = codigo(codProd);
    const recetas = new Map();
    for (const f of filas) {
        const prod = codigo(f.codProd);
        if (!recetas.has(prod)) recetas.set(prod, []);
        recetas.get(prod).push(codigo(f.CodInsumo));
    }
    for (const inicio of insumos.map(codigo)) {
        const vistos = new Set();
        const pendientes = [inicio];
        while (pendientes.length) {
            const actual = pendientes.pop();
            if (actual === objetivo) return inicio;
            if (vistos.has(actual)) continue;
            vistos.add(actual);
            pendientes.push(...(recetas.get(actual) || []));
        }
    }
    return null;
}

module.exports = { insumoQueFormaCiclo };
