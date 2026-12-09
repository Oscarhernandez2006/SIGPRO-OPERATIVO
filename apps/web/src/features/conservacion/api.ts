import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';

export interface ConservacionCliente {
  id: string;
  concepto: string;
  nit: string | null;
  productos: number;
  /** Productos sin caducidad refrigerada o con congelado menor que refrigerado. */
  alertas: number;
}

export const TIPOS_CONSERVACION = ['TERMINADO', 'EN PROCESO', 'MATERIA PRIMA', 'SUBPRODUCTO'];

export interface DatosConservacion {
  tipo: string;
  /** Nombre con que el cliente conoce el producto (sale en su etiqueta e informes). */
  refPluSku: string | null;
  /** PLU propio del cliente; null = el código global del producto. */
  plu: string | null;
  refrigeradoDias: number;
  refrigeradoTemp: string;
  congeladoDias: number;
  congeladoTemp: string;
  /** Piezas Desposte: piezas que salen por canal y unidades por caja/canastilla. */
  piezasPorCanal: number;
  undsPorCaja: number;
}

/** Código que ve el cliente en etiquetas e informes: su PLU o, si no tiene, el código global. */
export const codigoCliente = (p: { codigo: string; plu?: string | null }) => p.plu?.trim() || p.codigo;

/** Nombre que ve el cliente: el suyo (Ref PLU/SKU) o el global del producto. */
export const nombreCliente = (p: { nombre: string; refPluSku?: string | null }) => p.refPluSku?.trim() || p.nombre;

export interface ProductoAsignado extends DatosConservacion {
  id: string;
  codigo: string;
  nombre: string;
  categoria: string | null;
  active: boolean;
}

export function useConservacionClientes() {
  return useQuery({
    queryKey: ['conservacion', 'clientes'],
    queryFn: async () =>
      (await api.get<ConservacionCliente[]>('/conservacion/clientes')).data,
  });
}

export function useProductosCliente(clienteId: string) {
  return useQuery({
    queryKey: ['conservacion', 'productos', clienteId],
    queryFn: async () =>
      (
        await api.get<ProductoAsignado[]>(
          `/conservacion/clientes/${clienteId}/productos`,
        )
      ).data,
    enabled: !!clienteId,
  });
}

export function useAsignarProducto(clienteId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: Partial<DatosConservacion> & { productId: string }) =>
      (await api.post(`/conservacion/clientes/${clienteId}/productos`, input)).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['conservacion'] }),
  });
}

export function useActualizarConservacion(clienteId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      productId,
      ...datos
    }: Partial<DatosConservacion> & { productId: string }) =>
      (
        await api.patch(
          `/conservacion/clientes/${clienteId}/productos/${productId}`,
          datos,
        )
      ).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['conservacion'] }),
  });
}

export function useCopiarConservacion(clienteId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { origenId: string; sobrescribir: boolean }) =>
      (
        await api.post<{ creados: number; actualizados: number; omitidos: number }>(
          `/conservacion/clientes/${clienteId}/copiar`,
          input,
        )
      ).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['conservacion'] }),
  });
}

export function useQuitarProducto(clienteId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (productId: string) =>
      (await api.delete(`/conservacion/clientes/${clienteId}/productos/${productId}`)).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['conservacion'] }),
  });
}
