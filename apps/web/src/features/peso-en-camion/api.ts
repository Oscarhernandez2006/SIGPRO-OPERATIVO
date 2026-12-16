import {
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { api } from '@/lib/api';

export interface Procedencia {
  id: string;
  code: number;
  nit: string | null;
  rspp: string | null;
  concepto: string;
}

export function useProcedencias(search: string) {
  return useQuery({
    queryKey: ['procedencias', search],
    queryFn: async () =>
      (
        await api.get<Procedencia[]>('/procedencias', {
          params: search ? { search } : {},
        })
      ).data,
  });
}

export function useCreateProcedencia() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { concepto: string; rspp: string; nit?: string }) =>
      (await api.post<Procedencia>('/procedencias', input)).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['procedencias'] }),
  });
}

export interface Proveedor {
  id: string;
  code: number;
  concepto: string;
  nit: string | null;
}

export function useProveedores(search: string) {
  return useQuery({
    queryKey: ['proveedores', search],
    queryFn: async () =>
      (
        await api.get<Proveedor[]>('/proveedores', {
          params: search ? { search } : {},
        })
      ).data,
  });
}

export function useProveedorNextCode(enabled: boolean) {
  return useQuery({
    enabled,
    queryKey: ['proveedores', 'next-code'],
    queryFn: async () =>
      (await api.get<{ next: number }>('/proveedores/next-code')).data,
  });
}

export function useCreateProveedor() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { concepto: string; nit?: string }) =>
      (await api.post<Proveedor>('/proveedores', input)).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['proveedores'] }),
  });
}

export interface Cliente {
  id: string;
  code: number;
  concepto: string;
  nit: string | null;
}

export function useClientes(search: string) {
  return useQuery({
    queryKey: ['clientes', search],
    queryFn: async () =>
      (
        await api.get<Cliente[]>('/clientes', {
          params: search ? { search } : {},
        })
      ).data,
  });
}

export function useClienteNextCode(enabled: boolean) {
  return useQuery({
    enabled,
    queryKey: ['clientes', 'next-code'],
    queryFn: async () =>
      (await api.get<{ next: number }>('/clientes/next-code')).data,
  });
}

export function useCreateCliente() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { concepto: string; nit?: string }) =>
      (await api.post<Cliente>('/clientes', input)).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['clientes'] }),
  });
}

export interface Conductor {
  id: string;
  code: number;
  concepto: string;
}

export function useConductores(search: string) {
  return useQuery({
    queryKey: ['conductores', search],
    queryFn: async () =>
      (
        await api.get<Conductor[]>('/conductores', {
          params: search ? { search } : {},
        })
      ).data,
  });
}

export function useConductorNextCode(enabled: boolean) {
  return useQuery({
    enabled,
    queryKey: ['conductores', 'next-code'],
    queryFn: async () =>
      (await api.get<{ next: number }>('/conductores/next-code')).data,
  });
}

export function useCreateConductor() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { concepto: string }) =>
      (await api.post<Conductor>('/conductores', input)).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['conductores'] }),
  });
}

/** Formatea el código a 6 dígitos con ceros a la izquierda. */
export function formatProcedenciaCode(code: number) {
  return String(code).padStart(6, '0');
}

// Referencia de producción: BC (Báscula Camión) + consecutivo global sin ceros (BC1, BC2…).
export function formatReferencia(n: number) {
  return `BC${n}`;
}

// ======================= GUÍA DE PESO EN CAMIÓN ==========================

export interface PesoCamionGuia {
  id: string;
  reference: number;
  /** Referencia del ganado/finca digitada por el usuario (la que se muestra). */
  referenciaLote: string | null;
  date: string;
  guia: string | null;
  procedencia: string | null;
  proveedor: string | null;
  cliente: string | null;
  placa: string | null;
  conductor: string | null;
  observaciones: string | null;
  cantidad: number | null;
  entrada: number | null;
  salida: number | null;
  neto: number | null;
  pesoPromedioKg: number | null;
  /** Fecha y hora del peso de báscula de entrada / salida (ISO). */
  entradaAt?: string | null;
  salidaAt?: string | null;
  status: 'abierta' | 'cerrada';
  /** Estado de la guía en Peso en Pie (independiente del camión). */
  pieStatus: 'abierta' | 'cerrada';
}

export interface SavePesoCamionInput {
  date?: string;
  guia?: string;
  referenciaLote?: string;
  procedencia?: string;
  proveedor?: string;
  cliente?: string;
  placa?: string;
  conductor?: string;
  observaciones?: string;
  cantidad?: number;
  entrada?: number;
  salida?: number;
  neto?: number;
  pesoPromedioKg?: number;
}

export function usePesoCamionAbiertas() {
  return useQuery({
    queryKey: ['peso-camion', 'abiertas'],
    queryFn: async () =>
      (
        await api.get<PesoCamionGuia[]>('/peso-camion', {
          params: { status: 'abierta' },
        })
      ).data,
  });
}

/** Guías ya cerradas en camión (solo consulta). */
export function usePesoCamionCerradas() {
  return useQuery({
    queryKey: ['peso-camion', 'cerradas'],
    queryFn: async () =>
      (
        await api.get<PesoCamionGuia[]>('/peso-camion', {
          params: { status: 'cerrada' },
        })
      ).data,
  });
}

/** Guías listas para Peso en Pie: cerradas en camión, con entrada/salida/cantidad y aún abiertas en pie. */
export function usePesoCamionPieAbiertas() {
  return useQuery({
    queryKey: ['peso-camion', 'pie-abiertas'],
    queryFn: async () =>
      (
        await api.get<PesoCamionGuia[]>('/peso-camion', {
          params: { pieStatus: 'abierta' },
        })
      ).data,
  });
}

export function usePesoCamionNextReference(date: string, enabled: boolean) {
  return useQuery({
    enabled,
    queryKey: ['peso-camion', 'next-reference', date],
    queryFn: async () =>
      (
        await api.get<{ next: number }>('/peso-camion/next-reference', {
          params: { date },
        })
      ).data,
  });
}

/** Obtiene el próximo consecutivo de guía temporal (TEMP-1, TEMP-2…). */
export async function getNextTempGuia() {
  return (await api.get<{ next: string }>('/peso-camion/next-temp')).data.next;
}

export function useCreatePesoCamion() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: SavePesoCamionInput) =>
      (await api.post<PesoCamionGuia>('/peso-camion', input)).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['peso-camion'] }),
  });
}

export function useUpdatePesoCamion() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      id,
      input,
    }: {
      id: string;
      input: SavePesoCamionInput;
    }) => (await api.patch<PesoCamionGuia>(`/peso-camion/${id}`, input)).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['peso-camion'] }),
  });
}

export function useClosePesoCamion() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) =>
      (await api.patch<PesoCamionGuia>(`/peso-camion/${id}/close`)).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['peso-camion'] }),
  });
}

/** Borra una guía abierta (solo si no tiene animales pesados en Peso en Pie). */
export function useDeletePesoCamion() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) =>
      (await api.delete<{ id: string; reference: number }>(`/peso-camion/${id}`)).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['peso-camion'] }),
  });
}

/** Cierra la guía solo en Peso en Pie; el camión sigue con su propio estado. */
export function useCloseGuiaPie() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) =>
      (await api.patch<PesoCamionGuia>(`/peso-camion/${id}/close-pie`)).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['peso-camion'] });
      qc.invalidateQueries({ queryKey: ['peso-en-pie'] });
    },
  });
}
