import type { Prisma } from '@prisma/client';

/** Cliente dueño de una canal propia: el de su último traslado entre bodegas o, si no, el de su orden de beneficio. */
export const clienteCanal = (p: { cliente: string | null; evento: { ordenBeneficio: { cliente: string } } }) =>
  p.cliente ?? p.evento.ordenBeneficio.cliente;

/** Filtro de canales propias por su cliente dueño (ver `clienteCanal`). */
export const canalDeCliente = (cliente: string | { in: string[] }): Prisma.CanalPiezaWhereInput => ({
  OR: [{ cliente }, { cliente: null, evento: { ordenBeneficio: { cliente } } }],
});
