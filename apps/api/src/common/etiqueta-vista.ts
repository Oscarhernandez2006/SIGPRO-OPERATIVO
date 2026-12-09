import type { PrismaClient } from '@prisma/client';
import { clienteRetomaId, datosRetoma } from './bodega-retoma';
import { vistaGlobal, vistaProductosCliente, type ProductoBase, type VistaCliente, type VistaProducto } from './producto-cliente';

/**
 * Cómo se muestra/imprime cada etiqueta: con la vista del cliente de la orden o, si la etiqueta
 * se hizo en RETOMA, como si fuera de Agropecuaria (su vista del producto y su tienda principal).
 */
export interface VistaEtiquetas {
  producto: (p: ProductoBase, retoma: boolean) => VistaProducto;
  tienda: <T extends { codigo: string; nombre: string }>(t: T, retoma: boolean) => { codigo: string; nombre: string };
}

type Db = Pick<PrismaClient, 'clienteProducto' | 'bodega' | 'clienteTienda' | 'cliente'>;

export async function vistaEtiquetas(
  db: Db,
  clienteId: string | null | undefined,
  productIds: Iterable<string>,
  hayRetoma = true,
): Promise<VistaEtiquetas> {
  const ids = [...new Set(productIds)];
  const ver = await vistaProductosCliente(db, clienteId, ids);
  let verRetoma: VistaCliente = vistaGlobal;
  let tiendaRetoma: { codigo: string; nombre: string } | null = null;
  if (hayRetoma && ids.length) {
    const retomaId = await clienteRetomaId(db);
    if (retomaId) {
      verRetoma = await vistaProductosCliente(db, retomaId, ids);
      tiendaRetoma = await datosRetoma(db)
        .then((d) => d.tienda)
        .catch(() => null);
    }
  }
  return {
    producto: (p, retoma) => (retoma ? verRetoma(p) : ver(p)),
    tienda: (t, retoma) => (retoma && tiendaRetoma ? tiendaRetoma : { codigo: t.codigo, nombre: t.nombre }),
  };
}
