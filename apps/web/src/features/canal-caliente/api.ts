import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';

export type CanalTipo =
  | 'canal_completa'
  | 'media_canal_con_cola'
  | 'media_canal_sin_cola'
  | 'media_canal';

export const CANAL_TIPO_LABEL: Record<CanalTipo, string> = {
  canal_completa: 'Canal completa',
  media_canal_con_cola: 'Media canal con cola',
  media_canal_sin_cola: 'Media canal sin cola',
  media_canal: 'Media canal',
};

export type CanalPiezaTipo = 'canal' | 'cizq' | 'cder';

export const PIEZA_LABEL: Record<CanalPiezaTipo, string> = {
  canal: 'CANAL',
  cizq: 'CIZQ',
  cder: 'CDER',
};

export type CanalAnimalTipo =
  | 'vaca'
  | 'novilla'
  | 'toro'
  | 'novillo'
  | 'bufala'
  | 'bufalo';

export const CANAL_ANIMAL_TIPO_LABEL: Record<CanalAnimalTipo, string> = {
  vaca: 'VACA',
  novilla: 'NOVILLA',
  toro: 'TORO',
  novillo: 'NOVILLO',
  bufala: 'BUFALA',
  bufalo: 'BUFALO',
};

export interface ClienteBodega {
  id: string;
  code: number;
  concepto: string;
}

/** Clientes registrados, para asignar la pieza al cliente que la compró (aunque luego la revenda a otro). */
export function useClientesBodega(search: string) {
  return useQuery({
    queryKey: ['clientes', 'bodega', search],
    queryFn: async () =>
      (
        await api.get<ClienteBodega[]>('/clientes', {
          params: search ? { search } : {},
        })
      ).data,
  });
}

export const CAVAS = [
  'CAVA 1',
  'CAVA 2',
  'CAVA 3',
  'CAVA 4',
  'CAVA 5',
  'SALA DE OREO',
  'CAVA DESPACHO',
];

export interface CanalLote {
  ordenBeneficioId: string;
  reference: number;
  cliente: string;
  clienteNit: string | null;
  guias: string[];
  date: string;
  consecutivoBase: number;
  animalCount: number;
  /** Animales con todas sus piezas pesadas. */
  animalesPesados: number;
  piezasEsperadas: number;
  piezasPesadas: number;
  pesoCanalKg?: number;
  /** % canal / pie de los animales completos. */
  rendimiento?: number | null;
}

export interface CanalPiezaEstado {
  pieza: CanalPiezaTipo;
  pesado: boolean;
  piezaId: string | null;
  pesoKg: number | null;
  turno: number | null;
  weighedAt: string | null;
  operatorName: string | null;
  bodega: string | null;
  cava: string | null;
  destino: string | null;
  observaciones: string | null;
}

export interface CanalAnimal {
  eventoId: string;
  sequence: number;
  consecutivo: number;
  stunnedAt: string;
  canalTipo: CanalTipo | null;
  conCola: boolean | null;
  canalAnimalTipo: CanalAnimalTipo | null;
  expendio: string | null;
  pesoPieKg?: number | null;
  tipoPie?: string | null;
  piezas: CanalPiezaEstado[];
}

export interface CanalLoteDetail {
  ordenBeneficioId: string;
  reference: number;
  cliente: string;
  clienteNit: string | null;
  guias: string[];
  date: string;
  consecutivoBase: number;
  animalCount: number;
  cerrada: boolean;
  animales: CanalAnimal[];
}

export interface CanalAnimalRow {
  eventoId: string;
  consecutivo: number;
  reference: number;
  cliente: string;
  canalTipo: CanalTipo | null;
  canalAnimalTipo: CanalAnimalTipo | null;
  piezasPesadas: number;
  piezasEsperadas: number;
  pesoTotalKg: number;
}

export interface CanalPiezaRow {
  piezaId: string;
  reference: number;
  cliente: string;
  sequence: number;
  consecutivo: number;
  pieza: CanalPiezaTipo;
  pesoKg: number;
  turno: number | null;
  weighedAt: string;
  operatorName: string;
  canalTipo: CanalTipo | null;
  conCola: boolean | null;
  canalAnimalTipo: CanalAnimalTipo | null;
  destino: string | null;
  observaciones: string | null;
  date: string;
  guias: string[];
  expendio: string | null;
  /** Veces que se corrigió el peso/destino de esta pieza. */
  ediciones: number;
  despachada: boolean;
}

export interface CanalReporte {
  clientes: {
    cliente: string;
    animales: number;
    piezas: number;
    pesoKg: number;
  }[];
  totalPiezas: number;
  totalPesoKg: number;
}

export function useCanalLotes(date: string) {
  return useQuery({
    queryKey: ['canal-caliente', 'lotes', date],
    queryFn: async () =>
      (
        await api.get<CanalLote[]>('/canal-caliente/lotes', {
          params: { date },
        })
      ).data,
    refetchInterval: 4000,
  });
}

export function useCanalLoteDetail(ordenBeneficioId: string | null) {
  return useQuery({
    enabled: !!ordenBeneficioId,
    queryKey: ['canal-caliente', 'lote', ordenBeneficioId],
    queryFn: async () =>
      (
        await api.get<CanalLoteDetail>(
          `/canal-caliente/lotes/${ordenBeneficioId}`,
        )
      ).data,
    refetchInterval: 4000,
  });
}

export function useCanalAnimales(date: string, enabled = true) {
  return useQuery({
    enabled,
    queryKey: ['canal-caliente', 'animales', date],
    queryFn: async () =>
      (
        await api.get<CanalAnimalRow[]>('/canal-caliente/animales', {
          params: { date },
        })
      ).data,
    refetchInterval: 4000,
  });
}

export function useCanalPiezas(date: string, enabled = true) {
  return useQuery({
    enabled,
    queryKey: ['canal-caliente', 'piezas', date],
    queryFn: async () =>
      (
        await api.get<CanalPiezaRow[]>('/canal-caliente/piezas', {
          params: { date },
        })
      ).data,
    refetchInterval: 4000,
  });
}

export function useCanalReporte(date: string, enabled = true) {
  return useQuery({
    enabled,
    queryKey: ['canal-caliente', 'reporte', date],
    queryFn: async () =>
      (
        await api.get<CanalReporte>('/canal-caliente/reporte', {
          params: { date },
        })
      ).data,
    refetchInterval: 4000,
  });
}

/** Piezas esperadas según el tipo de canal (debe reflejar la misma lógica que el backend). */
function piezasEsperadasCliente(tipo: CanalTipo): CanalPiezaTipo[] {
  return tipo === 'canal_completa' ? ['canal'] : ['cizq', 'cder'];
}

/** Aplica un cambio local a los animales de todos los detalles de lote en caché, para que el click se sienta instantáneo mientras el PATCH viaja en segundo plano. */
function aplicarOptimista(
  qc: ReturnType<typeof useQueryClient>,
  eventoId: string,
  cambios: Partial<CanalAnimal> | ((animal: CanalAnimal) => Partial<CanalAnimal>),
) {
  const queries = qc.getQueriesData<CanalLoteDetail>({
    queryKey: ['canal-caliente', 'lote'],
  });
  const previous: [readonly unknown[], CanalLoteDetail][] = [];
  for (const [key, data] of queries) {
    if (!data) continue;
    if (!data.animales.some((a) => a.eventoId === eventoId)) continue;
    previous.push([key, data]);
    qc.setQueryData<CanalLoteDetail>(key, {
      ...data,
      animales: data.animales.map((a) =>
        a.eventoId === eventoId
          ? { ...a, ...(typeof cambios === 'function' ? cambios(a) : cambios) }
          : a,
      ),
    });
  }
  return previous;
}

function revertirOptimista(
  qc: ReturnType<typeof useQueryClient>,
  previous: [readonly unknown[], CanalLoteDetail][] | undefined,
) {
  previous?.forEach(([key, data]) => qc.setQueryData(key, data));
}

export function useSetCanalTipo() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: { eventoId: string; tipo: CanalTipo }) =>
      (
        await api.patch<CanalLoteDetail>(
          `/canal-caliente/animales/${payload.eventoId}/tipo`,
          { tipo: payload.tipo },
        )
      ).data,
    onMutate: async (payload) => {
      // Evita que un refetch en curso (polling) pise el cambio optimista con datos viejos.
      await qc.cancelQueries({ queryKey: ['canal-caliente', 'lote'] });
      return {
      previous: aplicarOptimista(qc, payload.eventoId, (animal) => {
        const esperadas = piezasEsperadasCliente(payload.tipo);
        // Si ya hay piezas cargadas (pesadas o no) del mismo conjunto, se
        // conservan; si no, se sintetizan vacías para no esperar al server.
        const piezas =
          animal.piezas.length &&
          esperadas.every((p) => animal.piezas.some((e) => e.pieza === p))
            ? animal.piezas.filter((p) => esperadas.includes(p.pieza))
            : esperadas.map((pieza) => ({
                pieza,
                pesado: false,
                piezaId: null,
                pesoKg: null,
                turno: null,
                weighedAt: null,
                operatorName: null,
                bodega: null,
                cava: null,
                destino: null,
                observaciones: null,
              }));
        return { canalTipo: payload.tipo, piezas };
      }),
      };
    },
    onError: (_err, _payload, context) => revertirOptimista(qc, context?.previous),
    onSuccess: (data) => {
      qc.setQueryData(['canal-caliente', 'lote', data.ordenBeneficioId], data);
      qc.invalidateQueries({ queryKey: ['canal-caliente'] });
    },
  });
}

export function useSetConCola() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: { eventoId: string; conCola: boolean }) =>
      (
        await api.patch<CanalLoteDetail>(
          `/canal-caliente/animales/${payload.eventoId}/con-cola`,
          { conCola: payload.conCola },
        )
      ).data,
    onMutate: (payload) => ({
      previous: aplicarOptimista(qc, payload.eventoId, { conCola: payload.conCola }),
    }),
    onError: (_err, _payload, context) => revertirOptimista(qc, context?.previous),
    onSuccess: (data) => {
      qc.setQueryData(['canal-caliente', 'lote', data.ordenBeneficioId], data);
      qc.invalidateQueries({ queryKey: ['canal-caliente'] });
    },
  });
}

export function useRegistrarCanal() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      eventoId: string;
      pieza: CanalPiezaTipo;
      pesoKg: number;
    }) =>
      (
        await api.post<{ ok: boolean; piezaId: string }>(
          '/canal-caliente',
          payload,
        )
      ).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['canal-caliente'] });
    },
  });
}

export function useDeshacerCanal() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (piezaId: string) =>
      (await api.post<{ ok: boolean }>(`/canal-caliente/undo/${piezaId}`)).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['canal-caliente'] });
    },
  });
}

export function useClasificarAnimal() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      eventoId: string;
      tipo?: CanalAnimalTipo;
      expendio?: string;
    }) => {
      const { eventoId, ...body } = payload;
      return (
        await api.patch<{ ok: boolean }>(
          `/canal-caliente/animales/${eventoId}`,
          body,
        )
      ).data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['canal-caliente'] });
    },
  });
}

/** Clasifica una PIEZA pesada (CIZQ, CDER o completa): cada mitad puede ir a una bodega/cava distinta. */
export function useClasificarPieza() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      piezaId: string;
      bodega?: string;
      cava?: string;
      destino?: string;
      observaciones?: string;
    }) => {
      const { piezaId, ...body } = payload;
      return (
        await api.patch<{ ok: boolean }>(
          `/canal-caliente/piezas/${piezaId}`,
          body,
        )
      ).data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['canal-caliente'] });
      qc.invalidateQueries({ queryKey: ['inventarios'] });
    },
  });
}

/** Corrige el peso en caliente, destino, pieza (CIZQ ↔ CDER) y/o tipo del animal de una pieza pesada (queda auditado). */
export function useEditarPiezaCanal() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      piezaId,
      ...body
    }: {
      piezaId: string;
      pesoKg?: number;
      destino?: string;
      pieza?: CanalPiezaTipo;
      tipo?: CanalAnimalTipo;
      observaciones?: string;
    }) =>
      (
        await api.patch<{
          ok: boolean;
          pesoKg: number;
          destino: string | null;
          pieza: CanalPiezaTipo;
          tipo: CanalAnimalTipo | null;
          observaciones: string | null;
        }>(
          `/canal-caliente/piezas/${piezaId}/editar`,
          body,
        )
      ).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['canal-caliente'] });
      qc.invalidateQueries({ queryKey: ['inventarios'] });
    },
  });
}

/** Cierra la orden en Canal Caliente (exige todos los animales pesados). */
export function useCerrarCanalLote() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (ordenBeneficioId: string) =>
      (await api.patch<CanalLoteDetail>(`/canal-caliente/lotes/${ordenBeneficioId}/cerrar`)).data,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['canal-caliente'] });
    },
  });
}
