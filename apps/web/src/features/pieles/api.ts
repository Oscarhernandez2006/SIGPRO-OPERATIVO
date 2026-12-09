import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';

export interface PielPendiente {
  eventoId: string;
  ordenBeneficioId: string;
  reference: number;
  cliente: string;
  guias: string[];
  date: string;
  consecutivo: number;
  stunnedAt: string;
}

export interface PielPesado {
  eventoId: string;
  cliente: string;
  guias: string[];
  consecutivo: number;
  pesoKg: number;
  pieladoAt: string | null;
  operatorName: string;
}

export interface PielLote {
  ordenBeneficioId: string;
  reference: number;
  cliente: string;
  guias: string[];
  date: string;
  consecutivoBase: number;
  animalCount: number;
  caidos: number;
  pesados: number;
  pesoTotalKg?: number;
}

export interface PielAnimal {
  eventoId: string;
  sequence: number;
  consecutivo: number;
  tipoAnimal?: string | null;
  stunnedAt: string;
  pesado: boolean;
  pesoKg: number | null;
  pieladoAt: string | null;
  operatorName: string | null;
  /** Veces que se corrigió el peso de la piel. */
  ediciones: number;
  ultimaEdicion: { pesoAnteriorKg: number; pesoNuevoKg: number; at: string; por: string } | null;
}

export interface PielLoteDetail extends PielLote {
  cerrada: boolean;
  animales: PielAnimal[];
}

/** Lotes abiertos en Pieles. Sin fecha: todos; con fecha: los de ese día (últimos 30 días). */
export function usePielesLotes(date: string | null = null) {
  return useQuery({
    queryKey: ['pieles', 'lotes', date ?? 'activos'],
    queryFn: async () =>
      (await api.get<PielLote[]>('/pieles/lotes', { params: date ? { date } : {} })).data,
    // Aparecen los lotes con animales caídos en cuanto se insensibilizan.
    refetchInterval: 4000,
  });
}

export function usePielLoteDetail(ordenBeneficioId: string | null) {
  return useQuery({
    enabled: !!ordenBeneficioId,
    queryKey: ['pieles', 'lote', ordenBeneficioId],
    queryFn: async () =>
      (await api.get<PielLoteDetail>(`/pieles/lotes/${ordenBeneficioId}`)).data,
    refetchInterval: 4000,
  });
}

export function usePielesPendientes() {
  return useQuery({
    queryKey: ['pieles', 'pendientes'],
    queryFn: async () =>
      (await api.get<PielPendiente[]>('/pieles/pendientes')).data,
    // Aparecen los animales caídos en cuanto se insensibilizan.
    refetchInterval: 4000,
  });
}

export function usePielesPesados() {
  return useQuery({
    queryKey: ['pieles', 'pesados'],
    queryFn: async () =>
      (await api.get<PielPesado[]>('/pieles/pesados')).data,
  });
}

export function useRegistrarPiel() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: { eventoId: string; pesoKg: number }) =>
      (await api.post<{ ok: boolean }>('/pieles', payload)).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['pieles'] });
    },
  });
}

export function useRegistrarPielLote() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      ordenBeneficioId: string;
      pesoTotalKg: number;
    }) =>
      (await api.post<{ ok: boolean; count: number }>('/pieles/lote', payload))
        .data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['pieles'] });
    },
  });
}

/** Corrige el peso de una piel ya registrada (queda en el historial y en la trazabilidad). */
export function useEditarPiel() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ eventoId, pesoKg }: { eventoId: string; pesoKg: number }) =>
      (await api.patch<{ ok: boolean; pesoAnteriorKg: number; pesoKg: number }>(`/pieles/${eventoId}`, { pesoKg })).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['pieles'] });
      qc.invalidateQueries({ queryKey: ['inventarios'] });
    },
  });
}

/** Cierra el lote en Pieles (exige todos los animales caídos y pesados). */
export function useCerrarPielesLote() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (ordenBeneficioId: string) =>
      (await api.patch<PielLoteDetail>(`/pieles/lotes/${ordenBeneficioId}/cerrar`)).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['pieles'] });
    },
  });
}
