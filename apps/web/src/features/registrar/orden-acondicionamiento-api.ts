import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import type { OrdenDespachoStatus } from './orden-despacho-api';
import type { OrdenTraslado } from './orden-traslado-api';

export type ConditioningProceso = 'inyectado' | 'porcionado';

export interface OrdenAcondicionamiento {
  id: string;
  ocNumber: number;
  registrationDate: string;
  processDate: string;
  proceso: ConditioningProceso;
  status: OrdenDespachoStatus;
  cliente: { id: string; nit: string | null; concepto: string };
  transferOrder: { id: string; otNumber: number };
}

// Consecutivo de Orden de Acondicionamiento: OC + 7 dígitos (OC0000001).
export function formatOC(n: number) {
  return `OC${n}`;
}

export function useOrdenAcondicionamientoNextNumber() {
  return useQuery({
    queryKey: ['conditioning-orders', 'next-number'],
    queryFn: async () =>
      (await api.get<{ next: number }>('/conditioning-orders/next-number')).data,
  });
}

/** Órdenes de traslado cerradas (finalizadas), de la más reciente a la más antigua. */
export function useOrdenesTrasladoCerradas() {
  return useQuery({
    queryKey: ['transfer-orders', 'cerradas'],
    queryFn: async () =>
      (
        await api.get<{ data: OrdenTraslado[] }>('/transfer-orders', {
          params: { status: 'facturado', pageSize: 100 },
        })
      ).data.data,
  });
}

export function useCreateOrdenAcondicionamiento() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      clienteId: string;
      transferOrderId: string;
      registrationDate: string;
      processDate: string;
      proceso: ConditioningProceso;
      status: OrdenDespachoStatus;
    }) => (await api.post<OrdenAcondicionamiento>('/conditioning-orders', input)).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['conditioning-orders'] }),
  });
}

// ---- Rotulado Acondicionamiento ----

export function useOrdenesAcondicionamientoActivas() {
  return useQuery({
    queryKey: ['conditioning-orders', 'activas'],
    queryFn: async () =>
      (
        await api.get<{ data: OrdenAcondicionamiento[] }>('/conditioning-orders', {
          params: { status: 'activo', paraRotulado: true, pageSize: 100 },
        })
      ).data.data,
    refetchInterval: 10000,
  });
}

export interface ResumenAcondicionamiento {
  ocNumber: number;
  otNumber: number;
  proceso: ConditioningProceso;
  activa: boolean;
  sacrificio: string | null;
  recibido: {
    productId: string;
    productoCodigo: string;
    productoNombre: string;
    empaques: number;
    unds: number;
    netoKg: number;
  }[];
  productos: { productoCodigo: string; productoNombre: string; unds: number; netoKg: number }[];
  recibidoKg: number;
  procesadoKg: number;
  mermaKg: number;
  mermaPct: number;
}

export function useResumenAcondicionamiento(ocId: string) {
  return useQuery({
    queryKey: ['conditioning-orders', ocId, 'resumen'],
    queryFn: async () =>
      (await api.get<ResumenAcondicionamiento>(`/conditioning-orders/${ocId}/resumen`)).data,
  });
}

export interface EtiquetaAcond {
  id: string;
  pieza: number;
  codigo: string;
  productId: string;
  productoCodigo: string;
  productoNombre: string;
  tiendaId: string;
  tiendaCodigo: string;
  tiendaNombre: string;
  /** Hecha con RETOMA: se imprime como de Agropecuaria (su tienda y su vista del producto). */
  retoma?: boolean;
  taraKg: number;
  brutoKg: number;
  netoKg: number;
  empaque: string;
  conservacion: string;
  temperatura: string;
  fechaSacrificio: string;
  fechaEmpaque: string;
  fechaVencimiento: string | null;
  ref: string | null;
  procesadoPara: string | null;
  impresa: boolean;
  estacion: string | null;
  /** Diseño con que se imprimió la etiqueta (1 = anterior). */
  diseno: number;
  bodega: string | null;
  usuario: string;
  createdAt: string;
  /** Canastilla (al vacío) donde va el paquete. */
  canastillaNumero: number | null;
  canastillaCerrada: boolean;
}

export interface CanastillaAcond {
  id: string;
  numero: number;
  codigo: string;
  tiendaId: string;
  tiendaCodigo: string;
  tiendaNombre: string;
  /** Hecha con RETOMA: se imprime como de Agropecuaria (su tienda y su vista del producto). */
  retoma?: boolean;
  unds: number;
  netoKg: number;
  /** Tara con que se pesaron sus paquetes. */
  taraPaquetes: number | null;
  taraKg: number | null;
  brutoKg: number | null;
  cerrada: boolean;
  cerradaAt: string | null;
  diseno: number;
  /** Estación dueña: solo ella la llena y la cierra (null = anterior). */
  estacion: string | null;
  datos: {
    empaque: string;
    conservacion: string;
    temperatura: string;
    fechaSacrificio: string;
    fechaEmpaque: string;
    fechaVencimiento: string | null;
    ref: string | null;
  } | null;
}

export interface EstadoRotuladoAcond {
  activa: boolean;
  /** Paquetes por canastilla (Unds x caja del producto). */
  undsPorCaja: number;
  canastilla: CanastillaAcond | null;
  ultimaCanastilla: CanastillaAcond | null;
  /** Canastillas cerradas del producto, la más reciente primero. */
  canastillas: CanastillaAcond[];
}

export function useEstadoRotuladoAcond(ocId: string, productId?: string, estacion?: string | null) {
  return useQuery({
    queryKey: ['conditioning-orders', ocId, 'estado', productId, estacion ?? null],
    queryFn: async () =>
      (
        await api.get<EstadoRotuladoAcond>(`/conditioning-orders/${ocId}/rotulado/estado`, {
          params: { productId, estacion: estacion || undefined },
        })
      ).data,
    enabled: !!productId,
    refetchInterval: 10000,
  });
}

export function useCerrarCanastillaAcond(ocId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ canastillaId, estacion }: { canastillaId: string; estacion?: string | null }) =>
      (
        await api.post<CanastillaAcond>(`/conditioning-orders/canastillas/${canastillaId}/cerrar`, {
          estacion: estacion || undefined,
        })
      ).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['conditioning-orders', ocId] }),
  });
}

export async function reservarCodigoCanastillaTirilla(ocId: string, estacion?: string | null) {
  return (
    await api.post<{ codigo: string }>(`/conditioning-orders/${ocId}/rotulado/tirilla/codigo-canastilla`, {
      estacion: estacion || undefined,
    })
  ).data.codigo;
}

export interface CrearEtiquetaAcondInput {
  productId: string;
  tiendaId: string;
  bodegaId?: string;
  /** RETOMA: la etiqueta va a la bodega de retoma de Agropecuaria (17), no a la del cliente. */
  retoma?: boolean;
  taraKg: number;
  brutoKg: number;
  netoKg: number;
  empaque: string;
  conservacion: string;
  temperatura: string;
  fechaEmpaque: string;
  fechaVencimiento?: string;
  ref?: string;
  procesadoPara?: string;
  impresa: boolean;
  estacion?: string;
}

export function useEtiquetasAcond(ocId: string, productId?: string) {
  return useQuery({
    queryKey: ['conditioning-orders', ocId, 'etiquetas', productId ?? 'todas'],
    queryFn: async () =>
      (
        await api.get<EtiquetaAcond[]>(`/conditioning-orders/${ocId}/etiquetas`, {
          params: productId ? { productId } : {},
        })
      ).data,
  });
}

export function useCrearEtiquetaAcond(ocId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: CrearEtiquetaAcondInput) =>
      (await api.post<EtiquetaAcond>(`/conditioning-orders/${ocId}/etiquetas`, input)).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['conditioning-orders', ocId] }),
  });
}

export function useBorrarEtiquetaAcond(ocId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ etiquetaId, reabrir }: { etiquetaId: string; reabrir?: boolean }) =>
      (await api.delete(`/conditioning-orders/etiquetas/${etiquetaId}`, { params: reabrir ? { reabrir: 'true' } : {} })).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['conditioning-orders', ocId] }),
  });
}

export function useCerrarAcondicionamiento() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (ocId: string) => (await api.patch(`/conditioning-orders/${ocId}/cerrar`)).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['conditioning-orders'] }),
  });
}

export interface OrigenAcond {
  codigo: string;
  tipo: 'pieza' | 'canastilla';
  productoCodigo: string;
  productoNombre: string;
  unds: number;
  netoKg: number;
  opNumber: number | null;
  sacrificio: string | null;
}

export interface EtiquetaAcondEncontrada extends EtiquetaAcond {
  /** Si el código es de una canastilla (al vacío): su número y paquetes. */
  canastilla: { numero: number; unds: number } | null;
  ocNumber: number;
  otNumber: number;
  cliente: string;
  clienteNit: string | null;
  origen: OrigenAcond[];
}

export async function buscarEtiquetaAcond(codigo: string) {
  return (
    await api.get<EtiquetaAcondEncontrada>('/conditioning-orders/rotulado/etiqueta', {
      params: { codigo },
    })
  ).data;
}
