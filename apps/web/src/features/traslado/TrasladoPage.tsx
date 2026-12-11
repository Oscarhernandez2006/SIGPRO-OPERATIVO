import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { isAxiosError } from 'axios';
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  Gauge,
  Inbox,
  LayoutGrid,
  List,
  LoaderCircle,
  Lock,
  RefreshCw,
  RotateCcw,
  ScanBarcode,
  Search,
  Trash2,
  Truck,
  TriangleAlert,
  X,
} from 'lucide-react';
import { useBascula } from '@/components/bascula/Bascula';
import { isDesktop } from '@/lib/device';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Combobox } from '@/components/ui/combobox';
import { Input } from '@/components/ui/input';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { cn, formatFechaDia, soloDecimal } from '@/lib/utils';
import { usePermiso } from '@/lib/permisos';
import {
  TIPO_ORDEN_TRASLADO,
  formatOT,
  useCerrarTraslado,
  useItemsTraslado,
  useOrdenesTrasladoActivas,
  useQuitarTraslado,
  type ItemTraslado,
  type OrdenTraslado,
} from '../registrar/orden-traslado-api';
import { Mensaje } from '../rotulado/ui';
import { useAuth } from '../auth/auth-context';
import { SupervisorPinDialog } from '@/components/ui/SupervisorPinDialog';
import { PreordenesDialog } from '../picking/PreordenesDialog';
import {
  autorizarCierre,
  useAgregarArrume,
  useArrumeAbierto,
  useArrumes,
  useCancelarArrume,
  useEliminarArrume,
  useIniciarArrume,
  useInvalidarArrume,
  usePicking,
  useReabrirArrume,
  useRepesarArrume,
  useTerminarArrume,
  type Arrume,
  type ArrumeListado,
  type TipoPicking,
} from '../picking/picking-api';
import { CierreDespachoDialog } from '../guias-transporte/components';
import type { TiendaDespacho } from '../registrar/despacho-canales-api';

/** Registro de Despacho Posta cuyo lote no es el escrito en la terminal. */
const otroLote = (i: Pick<ItemTraslado, 'lote' | 'loteEsperado'>) =>
  !!i.loteEsperado && !!i.lote && i.loteEsperado.replace(/\s/g, '') !== i.lote.replace(/\s/g, '').toUpperCase();

/** Código de barras normalizado para comparar (sin guiones ni espacios). */
const codigoLimpio = (c: string) => c.toUpperCase().replace(/[^0-9A-Z]/g, '');

const kg = (n: number) =>
  n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const mensajeApi = (err: unknown, porDefecto: string) => {
  const m = isAxiosError(err) ? err.response?.data?.message : null;
  return Array.isArray(m) ? m.join(' ') : typeof m === 'string' ? m : porDefecto;
};

const pideTienda = (err: unknown) => isAxiosError(err) && err.response?.data?.error === 'ELEGIR_TIENDA';

/** Registros agrupados por producto: empaques (etiquetas), unidades y kilos netos. */
function agrupar(items: ItemTraslado[]) {
  const porProducto = new Map<
    string,
    { codigo: string; producto: string; empaques: number; unds: number; kg: number; tara: number; bruto: number; etiqueta: number }
  >();
  for (const i of items) {
    const g = porProducto.get(i.productoCodigo) ?? {
      codigo: i.productoCodigo,
      producto: i.productoNombre,
      empaques: 0,
      unds: 0,
      kg: 0,
      tara: 0,
      bruto: 0,
      etiqueta: 0,
    };
    g.empaques += 1;
    g.unds += i.unds;
    g.kg += i.netoKg;
    g.tara += i.taraKg;
    g.bruto += i.pesoKg;
    g.etiqueta += i.netoEtiquetaKg;
    porProducto.set(i.productoCodigo, g);
  }
  return [...porProducto.values()].sort((a, b) =>
    a.codigo.localeCompare(b.codigo, 'es', { numeric: true }),
  );
}

/** Un renglón por barcode pistoleado (pieza o canastilla), sin consolidar; el mismo producto queda junto. */
function TablaProductos({
  items,
  movimiento,
  pesoLabel = 'Peso (kg)',
  pesos,
  lote = pesos,
  enPicking,
  vacio = 'Aún no hay productos registrados en esta orden.',
}: {
  items: ItemTraslado[];
  vacio?: string;
  movimiento?: boolean;
  pesoLabel?: string;
  /** Muestra tara, bruto y neto de cada registro (Despacho Posta y Traslado con pesaje). */
  pesos?: boolean;
  /** Muestra la columna Lote (Despacho Posta). */
  lote?: boolean;
  /** Códigos (normalizados) alistados en las pre-órdenes: esas filas se ven en verde. */
  enPicking?: Set<string>;
}) {
  const filas = [...items].sort(
    (a, b) =>
      a.productoCodigo.localeCompare(b.productoCodigo, 'es', { numeric: true }) ||
      a.createdAt.localeCompare(b.createdAt),
  );
  if (!filas.length) return <Mensaje text={vacio} />;
  return (
    <table className="w-full min-w-[44rem] text-sm tabular-nums">
      <thead className="sticky top-0 bg-muted text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        <tr className="[&>th]:h-10 [&>th]:px-3">
          <th className="w-36">Código de barras</th>
          <th className="w-28">Tipo</th>
          <th className="w-24">Código</th>
          <th>Producto</th>
          <th className="w-20 text-center">Unds</th>
          {pesos ? (
            <>
              {lote && <th className="w-24">Lote</th>}
              <th className="w-24 text-right">Tara (kg)</th>
              <th className="w-28 text-right">Bruto (kg)</th>
              <th className="w-28 text-right">Neto (kg)</th>
              <th className="w-28 text-right">Etiqueta (kg)</th>
            </>
          ) : (
            <th className="w-32 text-right">{pesoLabel}</th>
          )}
          {movimiento && <th className="w-32 text-center">Movimiento</th>}
        </tr>
      </thead>
      <tbody className="divide-y divide-border">
        {filas.map((f) => (
          <tr
            key={f.id}
            title={
              pesos && otroLote(f)
                ? `No pertenece al lote ${f.loteEsperado}`
                : enPicking?.has(codigoLimpio(f.codigo))
                  ? 'Coincide con el picking (pre-órdenes)'
                  : undefined
            }
            className={cn(
              'h-11 [&>td]:px-3',
              pesos && otroLote(f)
                ? 'bg-red-100 text-red-800 hover:bg-red-200/70'
                : enPicking?.has(codigoLimpio(f.codigo))
                  ? 'bg-emerald-100 text-emerald-900 hover:bg-emerald-200/70'
                  : 'hover:bg-muted/40',
            )}
          >
            <td className="font-mono font-semibold text-primary">{f.codigo}</td>
            <td>
              <span
                className={cn(
                  'rounded-full px-2 py-0.5 text-xs font-bold uppercase',
                  f.tipo === 'canastilla' ? 'bg-amber-100 text-amber-800' : 'bg-muted text-muted-foreground',
                )}
              >
                {f.tipo}
              </span>
            </td>
            <td className="text-muted-foreground">{f.productoCodigo}</td>
            <td className="font-semibold uppercase">{f.productoNombre}</td>
            <td className="text-center">{f.unds}</td>
            {pesos ? (
              <>
                {lote && <td className={cn('font-semibold', otroLote(f) && 'text-red-700')}>{f.lote ?? '—'}</td>}
                <td className="text-right text-muted-foreground">{kg(f.taraKg)}</td>
                <td className="text-right">{kg(f.pesoKg)}</td>
                <td className="text-right font-bold text-emerald-700">{kg(f.netoKg)}</td>
                <td className="text-right text-muted-foreground">{kg(f.netoEtiquetaKg)}</td>
              </>
            ) : (
              <td className="text-right font-bold">{kg(f.netoKg)}</td>
            )}
            {movimiento && (
              <td className="text-center">
                <span className="rounded-full bg-sky-100 px-2 py-0.5 text-xs font-bold text-sky-800">SALIDA</span>
              </td>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const VISTA_KEY = 'registroProductos.vistaOrdenes';

/** Lista de órdenes activas con el mismo diseño de los módulos de Beneficio (lista o tarjetas). */
export function ListaOrdenes<O extends OrdenRegistro>({
  config,
  cargando,
  ordenes,
  seleccionadaId,
  onElegir,
  refrescando,
  onRefrescar,
  estadoTexto = 'activa(s)',
}: {
  config: Pick<ConfigRegistroProductos<O>, 'icono' | 'numero' | 'tipoTexto' | 'sinOrdenes'>;
  cargando: boolean;
  ordenes: O[];
  seleccionadaId: string | null;
  onElegir: (o: O) => void;
  refrescando: boolean;
  onRefrescar: () => void;
  estadoTexto?: string;
}) {
  const Icono = config.icono;
  const [busqueda, setBusqueda] = useState('');
  const [vista, setVista] = useState<'lista' | 'tarjetas'>(() =>
    localStorage.getItem(VISTA_KEY) === 'tarjetas' ? 'tarjetas' : 'lista',
  );
  function cambiarVista(v: 'lista' | 'tarjetas') {
    setVista(v);
    localStorage.setItem(VISTA_KEY, v);
  }
  const q = busqueda.trim().toUpperCase();
  const visibles = q
    ? ordenes.filter((o) => [config.numero(o), o.cliente.concepto, o.cliente.nit ?? '', o.tienda?.codigo ?? '', o.tienda?.nombre ?? ''].join(' ').toUpperCase().includes(q))
    : ordenes;

  return (
    <>
      <div className="flex shrink-0 flex-wrap items-center gap-3 rounded-xl border border-border bg-card px-4 py-3 shadow-sm">
        <span className="flex size-11 items-center justify-center rounded-lg bg-primary/10 text-primary">
          <Icono className="size-6" />
        </span>
        <div className="relative min-w-60 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={busqueda}
            onChange={(e) => setBusqueda(e.target.value)}
            placeholder="Buscar orden, cliente, NIT o tienda"
            className="h-11 pl-10 text-base"
          />
        </div>
        <span className="rounded-lg bg-muted px-3 py-2 text-sm font-medium text-muted-foreground">
          <b className="tabular-nums text-foreground">{visibles.length}</b> orden(es) {estadoTexto}
        </span>
        <div className="flex items-center gap-1 rounded-lg bg-muted p-1">
          <button
            type="button"
            onClick={() => cambiarVista('lista')}
            title="Ver en lista"
            aria-pressed={vista === 'lista'}
            className={cn('flex size-9 items-center justify-center rounded-md', vista === 'lista' ? 'bg-card text-primary shadow-sm' : 'text-muted-foreground hover:text-foreground')}
          >
            <List className="size-5" />
          </button>
          <button
            type="button"
            onClick={() => cambiarVista('tarjetas')}
            title="Ver en tarjetas"
            aria-pressed={vista === 'tarjetas'}
            className={cn('flex size-9 items-center justify-center rounded-md', vista === 'tarjetas' ? 'bg-card text-primary shadow-sm' : 'text-muted-foreground hover:text-foreground')}
          >
            <LayoutGrid className="size-5" />
          </button>
        </div>
        <Button variant="outline" className="size-11 p-0" onClick={onRefrescar} disabled={refrescando} title="Actualizar">
          <RefreshCw className={cn('size-5', refrescando && 'animate-spin')} />
        </Button>
      </div>

      <div className="scrollbar-app min-h-[25rem] flex-1 overflow-auto">
        {cargando ? (
          <div className="flex items-center justify-center gap-2 p-10 text-sm text-muted-foreground">
            <LoaderCircle className="size-4 animate-spin" /> Cargando…
          </div>
        ) : !visibles.length ? (
          <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border p-12 text-center text-muted-foreground">
            <Inbox className="size-8" />
            {q ? 'Ninguna orden coincide con la búsqueda.' : config.sinOrdenes}
          </div>
        ) : vista === 'lista' ? (
          <div className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
            <Table>
              <THead>
                <TR>
                  <TH className="h-10 w-32">Orden</TH>
                  <TH className="h-10">Cliente</TH>
                  <TH className="h-10">Tipo</TH>
                  <TH className="h-10 w-40">Fecha de proceso</TH>
                  <TH className="h-10 w-12" />
                </TR>
              </THead>
              <TBody>
                {visibles.map((o) => (
                  <TR
                    key={o.id}
                    onClick={() => onElegir(o)}
                    className={cn('h-16 cursor-pointer', o.id === seleccionadaId && 'bg-primary/5')}
                  >
                    <TD className="relative py-2">
                      <span className="absolute inset-y-0 left-0 w-1 bg-primary" />
                      <span className="text-lg font-bold tabular-nums text-primary">{config.numero(o)}</span>
                    </TD>
                    <TD className="max-w-96 py-2">
                      <div className="truncate text-base font-semibold uppercase">{o.cliente.concepto}</div>
                      {o.tienda && <div className="text-sm font-semibold text-primary">{o.tienda.codigo} - {o.tienda.nombre} · Sin picking</div>}
                      <div className="text-xs text-muted-foreground">{o.cliente.nit ? `NIT ${o.cliente.nit}` : 'Sin NIT'}</div>
                    </TD>
                    <TD className="py-2 text-sm uppercase text-muted-foreground">{config.tipoTexto}</TD>
                    <TD className="py-2 text-base tabular-nums">{formatFechaDia(o.processDate)}</TD>
                    <TD className="py-2 text-muted-foreground">
                      <ChevronRight className="size-5" />
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </div>
        ) : (
          <ul className="grid gap-3 xl:grid-cols-2">
            {visibles.map((o) => (
              <li key={o.id}>
                <button
                  onClick={() => onElegir(o)}
                  className={cn(
                    'group flex w-full items-center gap-3 rounded-xl border bg-card p-3 text-left sm:p-5 shadow-sm transition-all hover:border-primary/50 hover:shadow-md active:scale-[0.995]',
                    o.id === seleccionadaId ? 'border-primary ring-2 ring-primary/20' : 'border-border',
                  )}
                >
                  <span className="rounded-lg bg-primary/10 px-2 py-1.5 text-xl font-bold tabular-nums text-primary sm:px-3 sm:text-2xl">{config.numero(o)}</span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-lg font-bold uppercase">{o.cliente.concepto}</div>
                    {o.tienda && <div className="text-sm font-semibold text-primary">{o.tienda.codigo} - {o.tienda.nombre} · Sin picking</div>}
                    <div className="text-sm text-muted-foreground">
                      {config.tipoTexto} · Proceso {formatFechaDia(o.processDate)}
                    </div>
                  </div>
                  <span className="flex shrink-0 items-center gap-1 rounded-lg bg-primary px-3 py-2.5 text-base font-semibold sm:px-4 text-primary-foreground group-hover:bg-primary/90">
                    Abrir
                    <ChevronRight className="size-5" />
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}

export function TrasladoPage() {
  return <RegistroProductosPage config={CONFIG_TRASLADO} />;
}

export interface OrdenRegistro {
  id: string;
  processDate: string;
  cliente: { id?: string; concepto: string; nit: string | null };
  tienda?: TiendaDespacho | null;
}

type Mutacion<V> = {
  mutate: (v: V, opts?: { onSuccess?: () => void; onError?: (err: unknown) => void }) => void;
  mutateAsync: (v: V) => Promise<unknown>;
  isPending: boolean;
};

/** Lo que cambia entre Traslado y Despacho Posta (misma pantalla, distinta orden). */
export interface ConfigRegistroProductos<O extends OrdenRegistro> {
  icono: React.ComponentType<{ className?: string }>;
  tabOrdenes: string;
  tipoTexto: string;
  numero: (o: O) => string;
  sinOrdenes: string;
  tituloCierre: string;
  /** Indicadores de Registro como en Despacho: Canastillas, Unds, Tara, Neto, Bruto, Diff. */
  indicadoresDespacho?: boolean;
  useOrdenes: () => { data?: O[]; isLoading: boolean; isFetching: boolean; refetch: () => unknown };
  useItems: (ordenId: string | null) => { data?: ItemTraslado[] };
  useQuitar: (ordenId: string) => Mutacion<string>;
  /** Cierre simple (confirmación). Si no está, se cierra con `cierreDespacho`. */
  useCerrar?: () => Mutacion<{ id: string; pin?: string }>;
  /** Orden de despacho a cliente: al cerrar se elige el punto de envío y la guía de transporte. */
  cierreDespacho?: boolean;
  /** Pesa el arrume completo en báscula y luego pistolea cada etiqueta. */
  pesajeIndividualPorEtiqueta?: boolean;
  /** Despacho Posta permite abrir un arrume sin báscula; Traslado siempre exige peso bruto. */
  permitirArrumeSinPesar?: boolean;
  /** La orden se alista con picking en la terminal y se despacha por arrumes pesados en la báscula. */
  pickingTipo: TipoPicking;
  /** Módulo de permisos cuyas acciones (eliminar, cerrar) habilitan los botones; sin él se permite todo. */
  modulo?: string;
  /** Traslado: cada etiqueta se pesa en la báscula al pistolearla (sale de inventario con ese peso, no con el de la etiqueta). */
  pesarAlTrasladar?: boolean;
  /** Traslado: se pistolea la etiqueta directo a la orden (queda en proceso hasta acondicionarse). */
  useRegistrar?: (ordenId: string) => {
    mutateAsync: (v: { codigo: string; pesoKg?: number; taraKg?: number }) => Promise<ItemTraslado>;
    isPending: boolean;
  };
}

const CONFIG_TRASLADO: ConfigRegistroProductos<OrdenTraslado> = {
  icono: Truck,
  tabOrdenes: 'Órdenes de traslado',
  tipoTexto: TIPO_ORDEN_TRASLADO,
  numero: (o) => formatOT(o.otNumber),
  sinOrdenes: 'No hay órdenes de traslado activas. Créalas en Administrativo → Orden de Traslado.',
  tituloCierre: 'Cerrar orden de traslado',
  useOrdenes: useOrdenesTrasladoActivas,
  useItems: useItemsTraslado,
  useQuitar: useQuitarTraslado,
  useCerrar: useCerrarTraslado,
  pickingTipo: 'traslado',
  indicadoresDespacho: true,
  pesajeIndividualPorEtiqueta: true,
  permitirArrumeSinPesar: true,
};

const SIN_REGISTRO = {
  mutateAsync: async (): Promise<ItemTraslado> => {
    throw new Error('Sin registro directo.');
  },
  isPending: false,
};
const useSinRegistro = () => SIN_REGISTRO;

const SIN_CIERRE: Mutacion<{ id: string; pin?: string }> = {
  mutate: () => undefined,
  mutateAsync: async () => undefined,
  isPending: false,
};
const useSinCierre = () => SIN_CIERRE;

/** Registro a quitar de la orden (del listado o de la lista del arrume). */
type PorQuitar = { id: string; codigo: string; productoCodigo: string; productoNombre: string; unds: number; kg: number };

const excede = (a: Arrume) => Math.abs(a.diferenciaKg) > a.toleranciaKg;
const tolerancia = (a: Arrume) => a.toleranciaKg.toFixed(1);

export function RegistroProductosPage<O extends OrdenRegistro>({
  config,
}: {
  config: ConfigRegistroProductos<O>;
}) {
  const tipo = config.pickingTipo;
  const { user } = useAuth();
  const [vista, setVista] = useState<'ordenes' | 'orden'>('ordenes');
  const [orden, setOrden] = useState<O | null>(null);
  // Despacho Posta: arrume en la báscula (tara base + tara de cada etiqueta, salvo cero 0→) y se pistolean sus canastillas.
  const modoPesajeIndividual = Boolean(config.pesajeIndividualPorEtiqueta);
  const pesarAlTrasladar = Boolean(config.pesarAlTrasladar);
  const [tabPosta, setTabPosta] = useState<'registro' | 'reporte' | 'arrumes' | 'totales'>('registro');
  const [loteEscrito, setLoteEscrito] = useState('');
  // Posta: con el modo eliminar activo, cada código pistoleado sale de la orden.
  const [modoEliminar, setModoEliminar] = useState(false);
  const ordenId = orden?.id ?? '';
  const ordenes = config.useOrdenes();
  const items = config.useItems(orden?.id ?? null);
  const quitar = config.useQuitar(ordenId);
  const cerrar = (config.useCerrar ?? useSinCierre)();
  const registrar = (config.useRegistrar ?? useSinRegistro)(ordenId);
  const { exigir: exigirModulo } = usePermiso(config.modulo ?? '');
  const exigir = (accion: 'eliminar' | 'cerrar') => !config.modulo || exigirModulo(accion);

  const arrumeQ = useArrumeAbierto(tipo, orden?.id ?? null);
  const arrume = arrumeQ.data?.arrume ?? null;
  const mermaOrdenKg = arrumeQ.data?.mermaKg ?? 0;
  // Arrume vigente para el pistoleo (incluye el recién creado mientras se recarga la consulta).
  const arrumeActual = useRef<Arrume | null>(null);
  const identidadArrume = `${tipo}:${ordenId}:${user?.id ?? ''}`;
  const identidadActual = useRef(identidadArrume);
  if (identidadActual.current !== identidadArrume) {
    identidadActual.current = identidadArrume;
    arrumeActual.current = null;
  }
  if (!arrumeQ.isFetching) arrumeActual.current = arrume;
  const iniciar = useIniciarArrume(tipo, ordenId);
  const repesar = useRepesarArrume(tipo, ordenId);
  const agregar = useAgregarArrume(tipo, ordenId);
  const terminar = useTerminarArrume(tipo, ordenId);
  const cancelarArrume = useCancelarArrume(tipo, ordenId);
  const invalidarArrume = useInvalidarArrume(tipo, ordenId);
  // Pestaña Arrumes: volver a un arrume ya confirmado (se olvidó una canastilla) o eliminarlo completo.
  const arrumesQ = useArrumes(tipo, orden?.id ?? null, modoPesajeIndividual);
  const reabrirArrume = useReabrirArrume(tipo, ordenId);
  const eliminarArrume = useEliminarArrume(tipo, ordenId);
  const [confirmarEliminarArrume, setConfirmarEliminarArrume] = useState<ArrumeListado | null>(null);
  const [arrumeDesplegado, setArrumeDesplegado] = useState<string | null>(null);

  const [codigo, setCodigo] = useState('');
  const { peso, setPeso, leyendo, error: errorBascula, leerBascula } = useBascula('0.00', {
    esperarEstable: pesarAlTrasladar || (modoPesajeIndividual && tipo === 'traslado'),
  });
  const [sinBascula, setSinBascula] = useState(
    () => Boolean(config.permitirArrumeSinPesar) && !isDesktop(),
  );
  // Posta: cero activo (0→) = no se descuenta la tara de cada etiqueta pistoleada.
  const [cero, setCero] = useState(false);
  // Posta: tara base del arrume (canastilla base), se descuenta una sola vez.
  const [estiba, setEstiba] = useState('0');
  // Traslado con pesaje: tara que se descuenta a cada lectura (canastilla/caja) y último registro pesado.
  const [taraTraslado, setTaraTraslado] = useState('0');
  const [ultimoPesado, setUltimoPesado] = useState<ItemTraslado | null>(null);
  const [alerta, setAlerta] = useState<{ id: number; texto: string; ok?: boolean; aviso?: boolean } | null>(null);
  const [alertaDiferencia, setAlertaDiferencia] = useState<string | null>(null);
  const [confirmarQuitar, setConfirmarQuitar] = useState<PorQuitar | null>(null);
  const [confirmarCancelar, setConfirmarCancelar] = useState(false);
  // Posta: peso leído de la báscula esperando que se confirme como bruto del arrume.
  const [confirmarBruto, setConfirmarBruto] = useState<number | null>(null);
  const [confirmarCierre, setConfirmarCierre] = useState(false);
  // Cierre con pre-órdenes sin alistar al 100 %: pide la clave del supervisor antes de cerrar.
  const [pedirPinCierre, setPedirPinCierre] = useState(false);
  const [pinCierre, setPinCierre] = useState<string | undefined>(undefined);
  const [ordenCompra, setOrdenCompra] = useState(false);
  // Etiqueta fuera del picking esperando la clave del supervisor.
  const [fueraPicking, setFueraPicking] = useState<{ codigo: string; mensaje: string } | null>(null);
  const picking = usePicking(tipo, orden?.tienda ? null : orden?.id ?? null);
  const registrandoCodigo =
    agregar.isPending || registrar.isPending || ((modoPesajeIndividual || pesarAlTrasladar) && (iniciar.isPending || leyendo));
  // Posta con varias pre-órdenes (tiendas): la canastilla autorizada va a la remisión de una tienda.
  const tiendasFuera = tipo === 'posta' ? (picking.data?.preordenes ?? []) : [];
  const elegirTienda = tiendasFuera.length >= 2;
  const [tiendaFuera, setTiendaFuera] = useState('');
  // Posta: etiqueta que no está en ninguna pre-orden y la orden tiene varias tiendas.
  const [tiendaPara, setTiendaPara] = useState<{ codigo: string; mensaje: string } | null>(null);
  const preordenesIncompletas = (picking.data?.preordenes ?? []).filter(
    (p) => p.porcentaje != null && p.porcentaje < 100,
  );
  const codigoRef = useRef<HTMLInputElement>(null);
  const codigosPicking = useMemo(
    () => new Set((picking.data?.items ?? []).map((i) => codigoLimpio(i.codigo))),
    [picking.data],
  );

  const lista = items.data ?? [];
  const listaArrumes = arrumesQ.data ?? [];
  // Registro muestra el arrume abierto del operario; Reporte, los arrumes que ya confirmó.
  const idsArrume = useMemo(() => new Set((arrume?.items ?? []).map((i) => i.id)), [arrume]);
  const listaRegistro = modoPesajeIndividual ? lista.filter((i) => idsArrume.has(i.id)) : lista;
  const idsArrumesEnCurso = useMemo(
    () => new Set(listaArrumes.filter((a) => !a.terminadoAt).flatMap((a) => a.items.map((i) => i.id))),
    [listaArrumes],
  );
  const listaReporte = modoPesajeIndividual
    ? lista.filter((i) => (tipo === 'posta' ? i.pendienteArrume === false : !idsArrumesEnCurso.has(i.id)))
    : lista.filter((i) => !idsArrume.has(i.id));
  const listaTab = !modoPesajeIndividual
    ? lista
    : tabPosta === 'registro'
      ? listaRegistro
      : tabPosta === 'reporte' || tabPosta === 'totales'
        ? listaReporte
        : lista;
  const estibaKg = Number(estiba) || 0;
  const totales = useMemo(
    () => ({
      empaques: lista.length,
      unds: lista.reduce((s, i) => s + i.unds, 0),
      kg: lista.reduce((s, i) => s + i.netoKg, 0),
      tara: lista.reduce((s, i) => s + i.taraKg, 0),
      bruto: lista.reduce((s, i) => s + i.pesoKg, 0),
      etiquetaKg: lista.reduce((s, i) => s + i.netoEtiquetaKg, 0),
      // Diferencia entre el peso registrado en báscula y el peso neto de las etiquetas.
      diff: lista.reduce((s, i) => s + (i.netoKg - i.netoEtiquetaKg), 0),
    }),
    [lista],
  );

  useEffect(() => {
    if (errorBascula) setAlerta({ id: Date.now(), texto: errorBascula });
  }, [errorBascula]);

  useEffect(() => {
    if (!alerta) return;
    const t = setTimeout(() => setAlerta(null), alerta.aviso ? 6000 : 3500);
    return () => clearTimeout(t);
  }, [alerta]);

  function avisar(texto: string, ok = false) {
    setAlerta({ id: Date.now(), texto, ok });
  }

  function advertir(texto: string) {
    setAlerta({ id: Date.now(), texto, aviso: true });
  }

  function enfocarCodigo() {
    setTimeout(() => codigoRef.current?.focus(), 0);
  }

  function elegirOrden(o: O) {
    setOrden(o);
    setCodigo('');
    setLoteEscrito('');
    setModoEliminar(false);
    setTabPosta('registro');
    setCero(false);
    setPeso('0.00');
    setEstiba('0');
    setUltimoPesado(null);
    setVista('orden');
  }

  /**
   * Despacho Posta: el bruto confirmado abre el arrume y cada canastilla pistoleada descuenta
   * su neto (y su tara). Traslado mete la canastilla al arrume ya pesado.
   */
  async function pistolear(valor: string, pin?: string, pickingId?: string) {
    if (modoPesajeIndividual) {
      const rechazar = (texto: string) => {
        setCodigo('');
        avisar(texto);
        enfocarCodigo();
        return null;
      };
      if (arrumeQ.isLoading || arrumeQ.isError) {
        return rechazar(arrumeQ.isError ? 'No se pudo consultar tu arrume. Reintenta antes de pistolear.' : 'Espera a que cargue tu arrume.');
      }
      let a = arrumeActual.current;
      if (!a) {
        const permitirSinPesar = Boolean(config.permitirArrumeSinPesar);
        const v = sinBascula && permitirSinPesar ? null : await leerBascula();
        if (v != null && v > 0) {
          setConfirmarBruto(v);
          return rechazar('Confirma el peso bruto del arrume y vuelve a pistolear la etiqueta.');
        }
        if ((v == null || v <= 0) && tipo === 'traslado' && Number(peso) > 0) {
          setConfirmarBruto(Number(peso));
          return rechazar('Confirma el peso bruto del arrume y vuelve a pistolear la etiqueta.');
        }
        if (!permitirSinPesar && (v == null || v <= 0)) {
          const manual = Number(peso);
          if (manual > 0) {
            setConfirmarBruto(manual);
            return rechazar('Confirma el peso bruto del arrume y vuelve a pistolear la etiqueta.');
          }
          return rechazar(
            v == null
              ? 'La báscula no respondió. Digita el peso bruto del arrume y vuelve a pistolear.'
              : 'El peso bruto del arrume debe ser mayor que cero.',
          );
        }
        if (v == null) setSinBascula(true);
        try {
          a = await iniciar.mutateAsync({ pesoBrutoKg: 0, taraCanastillaKg: 0, taraEstibaKg: 0 });
          if (identidadActual.current === identidadArrume) arrumeActual.current = a;
        } catch (err) {
          return rechazar(mensajeApi(err, 'No se pudo abrir el arrume sin pesar.'));
        }
      }
      try {
        const r = await agregar.mutateAsync({
          id: a.id,
          codigo: valor,
          pin,
          pickingId,
          loteEsperado: loteEscrito.trim() || undefined,
          cero,
        });
        setCodigo('');
        if (otroLote(r.item)) {
          avisar(`${r.item.productoNombre} registrado, pero es del lote ${r.item.lote}: no pertenece al lote ${r.item.loteEsperado}.`);
        } else {
          avisar(`${r.item.productoNombre} · ${kg(r.item.netoEtiquetaKg)} kg en el arrume N.º ${r.arrume.numero}.`, true);
        }
        if (r.advertenciaInventario) setTimeout(() => avisar(r.advertenciaInventario!), 1500);
        enfocarCodigo();
        return null;
      } catch (err) {
        if (!pickingId && pideTienda(err)) {
          setTiendaPara({ codigo: valor, mensaje: mensajeApi(err, `${valor} no se alistó en ninguna pre-orden.`) });
          return null;
        }
        const texto = mensajeApi(err, 'No se pudo registrar el producto.');
        if (!pin) rechazar(texto);
        return texto;
      }
    }

    try {
      let pesaje: { pesoKg: number; taraKg: number } | undefined;
      if (pesarAlTrasladar) {
        // Todo lo que entra a la OT se pesa: se lee la báscula en el momento del pistoleo. Si la
        // báscula no responde, vale el peso digitado en la casilla (p. ej. báscula sin conexión).
        const leido = await leerBascula();
        const bruto = leido ?? Number(peso);
        const tara = Number(taraTraslado) || 0;
        const rechazar = (texto: string) => {
          setCodigo('');
          avisar(texto);
          enfocarCodigo();
          return null;
        };
        if (!Number.isFinite(bruto) || bruto <= 0) {
          return rechazar(leido == null ? 'La báscula no respondió: pon el producto en la báscula y vuelve a pistolear, o digita el peso.' : 'Pon el producto en la báscula antes de pistolear la etiqueta.');
        }
        if (bruto - tara <= 0) return rechazar(`El peso (${kg(bruto)} kg) debe ser mayor que la tara (${kg(tara)} kg).`);
        pesaje = { pesoKg: bruto, taraKg: tara };
      }
      const r = await registrar.mutateAsync({ codigo: valor, ...pesaje });
      setCodigo('');
      if (pesaje) {
        setUltimoPesado(r);
        const dif = r.netoKg - r.netoEtiquetaKg;
        avisar(`${r.productoNombre} · etiqueta ${kg(r.netoEtiquetaKg)} kg · báscula ${kg(r.netoKg)} kg (${dif >= 0 ? '+' : ''}${kg(dif)}).`, true);
      } else {
        avisar(`${r.productoNombre} · ${kg(r.netoEtiquetaKg)} kg en la orden.`, true);
      }
      enfocarCodigo();
      return null;
    } catch (err) {
      const texto = mensajeApi(err, 'No se pudo registrar el producto.');
      if (!pin) {
        setCodigo('');
        avisar(texto);
        enfocarCodigo();
      }
      return texto;
    }
  }

  /** Modo eliminar (posta): el código pistoleado sale de la orden y regresa al inventario. */
  async function eliminarPorCodigo(valor: string) {
    const item = lista.find((i) => codigoLimpio(i.codigo) === codigoLimpio(valor));
    setCodigo('');
    if (!item) {
      avisar(`${valor} no está registrado en esta orden.`);
      return enfocarCodigo();
    }
    try {
      await quitar.mutateAsync(item.id);
      invalidarArrume();
      avisar(`${item.productoNombre} (${item.codigo}) eliminado de la orden: regresa al inventario.`, true);
    } catch (err) {
      avisar(mensajeApi(err, 'No se pudo eliminar la etiqueta.'));
    }
    enfocarCodigo();
  }

  function leerCodigo() {
    const valor = codigo.trim().toUpperCase();
    if (!valor || registrandoCodigo || quitar.isPending) return;
    if (modoEliminar) void eliminarPorCodigo(valor);
    else void pistolear(valor);
  }

  /** El supervisor autoriza meter un producto que no está en el picking. */
  async function autorizarFueraPicking(pin: string) {
    if (!fueraPicking) return null;
    if (elegirTienda && !tiendaFuera) {
      return modoPesajeIndividual
        ? 'Elige la tienda a la que va el producto.'
        : 'Elige la tienda a la que va la canastilla.';
    }
    const error = await pistolear(fueraPicking.codigo, pin, tiendaFuera || undefined);
    if (!error) setFueraPicking(null);
    return error;
  }

  /** Paso 3: cuadra el arrume (Traslado: con más de 1 kg de diferencia no se termina; Posta: queda la merma). */
  function terminarArrume() {
    if (!arrume) return;
    if (!arrume.canastillas) return avisar('Pistolea las canastillas del arrume antes de terminarlo.');
    if (modoPesajeIndividual) {
      return terminar.mutate(arrume.id, {
        onSuccess: (a) => {
          avisar(
            tipo === 'posta'
              ? `Arrume N.º ${a.numero} confirmado: ${a.canastillas} canastilla(s) · merma ${kg(a.diferenciaKg)} kg.`
              : `Arrume N.º ${a.numero} terminado: ${a.canastillas} etiqueta(s) · neto ${kg(a.netoKg)} kg.`,
            true,
          );
          setPeso('0.00');
          enfocarCodigo();
        },
        onError: (err) =>
          isAxiosError(err) && err.response?.data?.error === 'DIFERENCIA_ARRUME'
            ? setAlertaDiferencia(mensajeApi(err, 'Hay una diferencia superior a 1.0 kilos.'))
            : avisar(mensajeApi(err, 'No se pudo confirmar el arrume.')),
      });
    }
    if (excede(arrume)) {
      return setAlertaDiferencia(
        `Hay una diferencia superior a ${tolerancia(arrume)} kilos (${kg(arrume.diferenciaKg)} kg) entre el peso del arrume y el de las etiquetas.`,
      );
    }
    terminar.mutate(arrume.id, {
      onSuccess: (a) => {
        avisar(
          `Arrume N.º ${a.numero} terminado: ${a.canastillas} canastilla(s) · neto ${kg(a.netoKg)} kg (diferencia ${kg(a.diferenciaKg)} kg).`,
          true,
        );
        setPeso('0.00');
        setEstiba('0');
      },
      onError: (err) =>
        isAxiosError(err) && err.response?.data?.error === 'DIFERENCIA_ARRUME'
          ? setAlertaDiferencia(mensajeApi(err, 'Hay una diferencia superior a 1.0 kilos.'))
          : avisar(mensajeApi(err, 'No se pudo terminar el arrume.')),
    });
  }

  function pedirCierre() {
    if (arrume && modoPesajeIndividual) {
      return avisar(`No se puede cerrar la orden: confirma o cancela el arrume N.º ${arrume.numero}.`);
    }
    if (arrume) {
      return setAlertaDiferencia(
        arrume.canastillas && excede(arrume)
          ? `No se puede cerrar la orden. Hay una diferencia superior a ${tolerancia(arrume)} kilos (${kg(arrume.diferenciaKg)} kg) en el arrume N.º ${arrume.numero}. Corrige la diferencia y termina el arrume.`
          : `No se puede cerrar la orden: el arrume N.º ${arrume.numero} no está terminado. Termínalo o cancélalo.`,
      );
    }
    setPinCierre(undefined);
    if (preordenesIncompletas.length) return setPedirPinCierre(true);
    setConfirmarCierre(true);
  }

  async function autorizarCierreConPin(pin: string) {
    if (!orden) return null;
    try {
      await autorizarCierre(tipo, orden.id, pin);
    } catch (err) {
      return mensajeApi(err, 'No se pudo validar la clave del supervisor.');
    }
    setPinCierre(pin);
    setPedirPinCierre(false);
    setConfirmarCierre(true);
    return null;
  }

  const indicadores = modoPesajeIndividual
    ? (() => {
        // Registro = arrume en curso; Reporte y Totales = arrumes confirmados (peso con que quedaron).
        const enCurso = tabPosta === 'registro';
        const c = arrumeQ.data?.confirmados;
        // Pestaña Arrumes: suma de todos los arrumes de la orden (en báscula y confirmados).
        const todos = listaArrumes;
        const v = tabPosta === 'arrumes'
          ? {
              canastillas: todos.reduce((s, a) => s + a.canastillas, 0),
              unds: todos.reduce((s, a) => s + a.items.reduce((u, i) => u + i.unds, 0), 0),
              tara: todos.reduce((s, a) => s + a.taraTotalKg, 0),
              neto: todos.reduce((s, a) => s + (tipo === 'posta' ? a.netoEtiquetasKg : a.netoKg), 0),
              bruto: todos.reduce((s, a) => s + a.pesoBrutoKg, 0),
              merma: todos.reduce((s, a) => s + a.diferenciaKg, 0),
            }
          : enCurso
          ? {
              canastillas: arrume?.canastillas ?? 0,
              unds: (arrume?.items ?? []).reduce((s, i) => s + i.unds, 0),
              tara: arrume?.taraTotalKg ?? 0,
              neto: tipo === 'posta' ? arrume?.netoEtiquetasKg ?? 0 : arrume?.netoKg ?? 0,
              bruto: arrume?.pesoBrutoKg ?? 0,
              merma: arrume?.diferenciaKg ?? 0,
            }
          : {
              canastillas: c?.canastillas ?? 0,
              unds: c?.unds ?? 0,
              tara: c?.taraTotalKg ?? 0,
              neto: tipo === 'posta' ? c?.netoEtiquetasKg ?? 0 : c?.netoKg ?? 0,
              bruto: c?.pesoBrutoKg ?? 0,
              merma: c?.diferenciaKg ?? mermaOrdenKg,
            };
        return [
          { label: 'Canastillas', valor: String(v.canastillas) },
          { label: 'Unds', valor: String(v.unds) },
          { label: 'Tara (kg)', valor: kg(v.tara) },
          { label: 'Neto (kg)', valor: kg(v.neto), color: 'text-emerald-700' },
          { label: 'Bruto (kg)', valor: kg(v.bruto), color: 'text-red-600' },
          { label: tipo === 'posta' ? 'Merma (kg)' : 'Diferencia (kg)', valor: kg(v.merma), color: 'text-blue-700' },
        ];
      })()
    : config.indicadoresDespacho
    ? [
        { label: 'Canastillas', valor: String(totales.empaques) },
        { label: 'Unds', valor: String(totales.unds) },
        { label: 'Tara (kg)', valor: kg(totales.tara) },
        { label: 'Neto (kg)', valor: kg(totales.kg), color: 'text-emerald-700' },
        { label: 'Bruto (kg)', valor: kg(totales.bruto), color: 'text-red-600' },
        { label: 'Diferencia (kg)', valor: kg(totales.diff), color: 'text-blue-700' },
      ]
    : pesarAlTrasladar
    ? [
        { label: 'Etiquetas', valor: String(totales.empaques) },
        { label: 'Unds', valor: String(totales.unds) },
        { label: 'Etiqueta (kg)', valor: kg(totales.etiquetaKg) },
        { label: 'Báscula (kg)', valor: kg(totales.kg), color: 'text-emerald-700' },
        { label: 'Diferencia (kg)', valor: kg(totales.diff), color: Math.abs(totales.diff) > 0.5 * Math.max(totales.empaques, 1) ? 'text-red-600' : 'text-blue-700' },
      ]
    : [
        { label: 'Etiquetas', valor: String(totales.empaques) },
        { label: 'Unds', valor: String(totales.unds) },
        { label: 'Neto (kg)', valor: kg(totales.kg), color: 'text-emerald-700' },
      ];

  const Icono = config.icono;
  const bloqueado = registrandoCodigo;

  /** Posta: la tara (canastilla base) se descuenta una vez por arrume; si ya está abierto, se actualiza. */
  function actualizarTara() {
    if (!arrume) return;
    const taraActual = tipo === 'traslado' ? arrume.taraCanastillaKg : arrume.taraEstibaKg;
    if (estibaKg === taraActual) return;
    repesar.mutate(
      {
        id: arrume.id,
        pesoBrutoKg: arrume.pesoBrutoKg,
        taraCanastillaKg: tipo === 'traslado' ? estibaKg : arrume.taraCanastillaKg,
        taraEstibaKg: tipo === 'traslado' ? arrume.taraEstibaKg : estibaKg,
      },
      { onError: (err) => avisar(mensajeApi(err, 'No se pudo actualizar la tara del arrume.')) },
    );
  }

  /**
   * Pestaña Arrumes: vuelve a abrir un arrume ya confirmado. Queda en la báscula con el peso
   * bruto y la tara que se le registraron (no se vuelve a pesar) y se le pistolean las que faltaron.
   */
  function volverAArrume(a: ArrumeListado) {
    if (arrume && arrume.canastillas > 0 && arrume.id !== a.id) {
      return avisar(`Confirma o cancela el arrume N.º ${arrume.numero} que está en la báscula antes de volver al N.º ${a.numero}.`);
    }
    reabrirArrume.mutate(a.id, {
      onSuccess: (r) => {
        if (identidadActual.current === identidadArrume) arrumeActual.current = r;
        setEstiba(String(tipo === 'traslado' ? r.taraCanastillaKg : r.taraEstibaKg));
        setPeso(r.pesoBrutoKg.toFixed(2));
        setModoEliminar(false);
        setTabPosta('registro');
        advertir(`Arrume N.º ${r.numero} de nuevo en la báscula con ${kg(r.pesoBrutoKg)} kg (su peso registrado). Pistolea las canastillas que faltaron y confírmalo.`);
        enfocarCodigo();
      },
      onError: (err) => avisar(mensajeApi(err, 'No se pudo volver al arrume.')),
    });
  }

  /** Lee el peso bruto del arrume o vuelve a pesarlo si ya está abierto. */
  async function leerBasculaArrume() {
    const v = await leerBascula();
    if (v == null && !arrume) {
      if (tipo === 'traslado' && Number(peso) > 0) {
        setConfirmarBruto(Number(peso));
      } else if (config.permitirArrumeSinPesar) {
        setSinBascula(true);
        setConfirmarBruto(0);
      } else if (Number(peso) > 0) {
        setSinBascula(false);
        setConfirmarBruto(Number(peso));
      } else {
        avisar('La báscula no respondió. Digita el peso bruto del arrume y vuelve a leerlo.');
      }
      return;
    }
    if (v != null) setSinBascula(false);
    if (v != null && !arrume) {
      if (v <= 0 && tipo === 'traslado' && Number(peso) > 0) setConfirmarBruto(Number(peso));
      else if (v <= 0 && !config.permitirArrumeSinPesar) {
        if (Number(peso) > 0) setConfirmarBruto(Number(peso));
        else avisar('El peso bruto del arrume debe ser mayor que cero.');
      }
      else if (v < 0) avisar('El peso de la báscula no puede ser negativo.');
      else setConfirmarBruto(v);
      return;
    }
    if (v != null && arrume) {
      if (v <= 0 && !config.permitirArrumeSinPesar) avisar('El peso bruto del arrume debe ser mayor que cero.');
      else if (v < 0) avisar('El peso de la báscula no puede ser negativo.');
      else
        repesar.mutate(
          {
            id: arrume.id,
            pesoBrutoKg: v,
            taraCanastillaKg: tipo === 'traslado' ? estibaKg : arrume.taraCanastillaKg,
            taraEstibaKg: tipo === 'traslado' ? arrume.taraEstibaKg : estibaKg,
          },
          {
            onSuccess: (a) => avisar(`Arrume N.º ${a.numero} pesado de nuevo: ${kg(a.pesoBrutoKg)} kg.`, true),
            onError: (err) => avisar(mensajeApi(err, 'No se pudo guardar el peso del arrume.')),
          },
        );
    }
    enfocarCodigo();
  }

  /** Confirma el bruto capturado y abre el arrume con su tara correspondiente. */
  function abrirArrume() {
    if (confirmarBruto == null) return;
    const sinPesar = confirmarBruto === 0;
    if (sinPesar && !config.permitirArrumeSinPesar) return avisar('El peso bruto del arrume debe ser mayor que cero.');
    if (!sinPesar && confirmarBruto - estibaKg <= 0) return avisar('El peso bruto debe ser mayor que la tara.');
    iniciar.mutate(
      {
        pesoBrutoKg: confirmarBruto,
        taraCanastillaKg: tipo === 'traslado' ? estibaKg : 0,
        taraEstibaKg: tipo === 'traslado' || sinPesar ? 0 : estibaKg,
      },
      {
        onSuccess: (a) => {
          if (identidadActual.current === identidadArrume) arrumeActual.current = a;
          setConfirmarBruto(null);
          avisar(`Arrume N.º ${a.numero}: bruto ${kg(a.pesoBrutoKg)} kg. Ahora pistolea sus etiquetas.`, true);
          enfocarCodigo();
        },
        onError: (err) => avisar(mensajeApi(err, 'No se pudo confirmar el peso bruto.')),
      },
    );
  }

  /** Despacho Posta (diseño FrigoAPP): arrume en la báscula, se confirma el bruto, se pistolean sus canastillas y se confirma. */
  const vistaPosta = (o: O) => (
    <>
      <div className="flex shrink-0 flex-wrap items-center gap-3 rounded-xl border border-border bg-card px-3 py-2 shadow-sm sm:gap-4">
        <Button
          variant="outline"
          className="h-12 px-3 text-base sm:px-4"
          onClick={() => setVista('ordenes')}
          title={`Volver a ${config.tabOrdenes.toLowerCase()}`}
        >
          <ArrowLeft className="size-5" />
          Órdenes
        </Button>
        <span className="flex size-12 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
          <Icono className="size-7" />
        </span>
        <div className="shrink-0">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Orden No.</p>
          <p className="text-2xl font-bold leading-tight tabular-nums text-red-600">{config.numero(o)}</p>
        </div>
        <div className="min-w-48 flex-1">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Cliente</p>
          <p className="truncate text-lg font-semibold uppercase leading-tight">{o.cliente.concepto}</p>
          {o.tienda && <p className="text-sm font-semibold text-primary">{o.tienda.codigo} - {o.tienda.nombre} · Sin picking</p>}
        </div>
        <Button
          variant="outline"
          className={cn('h-12 px-4 text-base', (!modoPesajeIndividual || o.tienda) && 'hidden')}
          onClick={() => setOrdenCompra(true)}
          title="Órdenes de compra del cliente (una pre-orden por tienda): la terminal muestra el avance del picking"
        >
          <ClipboardList className="size-5" />
          Pre-órdenes
          {!!picking.data?.preordenes.length && (
            <span className="rounded-md bg-muted px-1.5 text-sm tabular-nums">
              {picking.data.preordenes.length}
              {picking.data.porcentaje != null ? ` · ${picking.data.porcentaje.toLocaleString('en-US')}%` : ''}
            </span>
          )}
        </Button>
        <Button
          variant={lista.length ? 'default' : 'outline'}
          className="h-12 px-4 text-base"
          onClick={() => exigir('cerrar') && pedirCierre()}
          disabled={!lista.length || cerrar.isPending}
          title={lista.length ? 'Cerrar la orden' : 'La orden no tiene productos'}
        >
          {cerrar.isPending ? <LoaderCircle className="size-5 animate-spin" /> : <Lock className="size-5" />}
          Cerrar orden
        </Button>
      </div>


      {/* Captura: lote/cero en Posta; tara, báscula y etiquetas en el arrume. */}
      <div className="flex shrink-0 flex-wrap items-end gap-2 rounded-xl border border-border bg-card p-3 shadow-sm">
        {modoPesajeIndividual && tipo === 'posta' && (
          <>
        <div className="w-40">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Lote</span>
          <input
            value={loteEscrito}
            onChange={(e) => setLoteEscrito(e.target.value.toUpperCase().replace(/[^0-9A-Z-]/g, ''))}
            onKeyDown={(e) => {
              if (e.key === 'Enter') enfocarCodigo();
            }}
            aria-label="Lote que se está despachando"
            className="mt-1 h-12 w-full rounded-lg border-2 border-input bg-background px-3 text-lg font-bold uppercase tabular-nums outline-none placeholder:font-normal focus:border-primary"
          />
        </div>
        <div>
          <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Cero</span>
          <button
            type="button"
            onClick={() => {
              setCero((c) => !c);
              enfocarCodigo();
            }}
            aria-pressed={cero}
            title={
              cero
                ? 'Cero activo: la tara de las etiquetas NO se descuenta del bruto. Presiona para desactivarlo.'
                : 'Cero inactivo: se descuenta la tara de cada etiqueta del bruto. Presiona para activarlo.'
            }
            aria-label={cero ? 'Desactivar cero' : 'Activar cero'}
            className={cn(
              'mt-1 flex h-12 min-w-16 items-center justify-center rounded-lg border-2 px-3 text-lg font-bold tabular-nums transition-colors',
              cero
                ? 'border-primary bg-primary text-primary-foreground shadow-sm'
                : 'border-input bg-background text-muted-foreground hover:bg-muted hover:text-foreground',
            )}
          >
            {cero ? '0→' : '0'}
          </button>
        </div>
          </>
        )}
        <label className="block min-w-64 flex-1">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Código de barras</span>
          <div className="mt-1 flex h-12 items-center gap-2 rounded-lg border-2 border-input bg-background px-3 focus-within:border-primary">
            <ScanBarcode className="size-5 shrink-0 text-muted-foreground" />
            <input
              ref={codigoRef}
              value={codigo}
              onChange={(e) => setCodigo(e.target.value.toUpperCase().replace(/[^0-9A-Z-]/g, ''))}
              onKeyDown={(e) => {
                if (e.key === 'Enter') leerCodigo();
              }}
              autoFocus
              disabled={bloqueado}
              placeholder={modoEliminar ? 'Pistolea la etiqueta a eliminar' : 'Pistolea la etiqueta'}
              className="h-full w-full min-w-0 bg-transparent text-lg font-bold tabular-nums outline-none placeholder:text-base placeholder:font-normal"
            />
            {(registrandoCodigo || quitar.isPending) && (
              <LoaderCircle className="size-5 shrink-0 animate-spin text-muted-foreground" />
            )}
          </div>
        </label>
        <Button
          variant="outline"
          className={cn(
            'h-12 w-12 p-0',
            modoEliminar
              ? 'border-red-600 bg-red-600 text-white hover:bg-red-700 hover:text-white'
              : 'text-muted-foreground hover:bg-muted hover:text-foreground',
          )}
          onClick={() => {
            if (!modoEliminar && !exigir('eliminar')) return;
            setModoEliminar((m) => !m);
            setCodigo('');
            enfocarCodigo();
          }}
          aria-pressed={modoEliminar}
          title={modoEliminar ? 'Dejar de eliminar: volver a registrar en la orden' : 'Eliminar etiquetas de la orden'}
          aria-label={modoEliminar ? 'Dejar de eliminar etiquetas' : 'Eliminar etiquetas de la orden'}
        >
          <Trash2 className="size-5" />
        </Button>
        {pesarAlTrasladar && (
          <>
        <div className="w-24">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Tara (kg)</span>
          <input
            value={taraTraslado}
            onChange={(e) => setTaraTraslado(soloDecimal(e.target.value))}
            onFocus={(e) => e.currentTarget.select()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') enfocarCodigo();
            }}
            inputMode="decimal"
            title="Tara que se descuenta de cada lectura de la báscula (canastilla o caja)"
            aria-label="Tara en kg"
            className="mt-1 h-12 w-full rounded-lg border-2 border-input bg-background px-3 text-right text-lg font-bold tabular-nums outline-none focus:border-primary"
          />
        </div>
        <div className="w-36">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Báscula (kg)</span>
          <input
            value={peso}
            onChange={(e) => setPeso(soloDecimal(e.target.value))}
            onFocus={(e) => e.currentTarget.select()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') enfocarCodigo();
            }}
            inputMode="decimal"
            title="Se lee de la báscula al pistolear cada etiqueta; si la báscula no responde, vale este valor"
            aria-label="Peso de la báscula en kg"
            className="mt-1 h-12 w-full rounded-lg border-2 border-input bg-background px-3 text-right text-2xl font-bold tabular-nums outline-none focus:border-primary"
          />
        </div>
        <Button
          variant="outline"
          className="h-12 w-12 p-0"
          onClick={() => void leerBascula().then(() => enfocarCodigo())}
          disabled={leyendo}
          title="Leer báscula"
          aria-label="Leer báscula"
        >
          {leyendo ? <LoaderCircle className="size-5 animate-spin" /> : <Gauge className="size-5" />}
        </Button>
        <div className="min-w-56 rounded-lg border-2 border-dashed border-border px-3 py-1.5 text-sm tabular-nums" aria-live="polite">
          <span className="block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Último pesado</span>
          {ultimoPesado ? (
            <span className="font-semibold">
              {ultimoPesado.productoNombre}: etiqueta {kg(ultimoPesado.netoEtiquetaKg)} · báscula{' '}
              <span className="text-emerald-700">{kg(ultimoPesado.netoKg)}</span>{' '}
              <span className={cn('text-xs', Math.abs(ultimoPesado.netoKg - ultimoPesado.netoEtiquetaKg) > 0.5 ? 'text-red-600' : 'text-muted-foreground')}>
                ({ultimoPesado.netoKg - ultimoPesado.netoEtiquetaKg >= 0 ? '+' : ''}{kg(ultimoPesado.netoKg - ultimoPesado.netoEtiquetaKg)} kg)
              </span>
            </span>
          ) : (
            <span className="text-muted-foreground">Pon el producto en la báscula y pistolea su etiqueta.</span>
          )}
        </div>
          </>
        )}
        {modoPesajeIndividual && (
          <>
        <div className="w-24">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
            {tipo === 'traslado' ? 'Tara por pieza (kg)' : 'Tara (kg)'}
          </span>
          <input
            value={estiba}
            onChange={(e) => setEstiba(soloDecimal(e.target.value))}
            onFocus={(e) => e.currentTarget.select()}
            onBlur={actualizarTara}
            onKeyDown={(e) => {
              if (e.key === 'Enter') enfocarCodigo();
            }}
            inputMode="decimal"
            title={
              tipo === 'traslado'
                ? 'Tara que se descuenta por cada etiqueta pistoleada del arrume'
                : 'Tara de la canastilla base: se descuenta una sola vez por arrume'
            }
            aria-label={tipo === 'traslado' ? 'Tara por pieza en kg' : 'Tara de la canastilla base en kg'}
            className="mt-1 h-12 w-full rounded-lg border-2 border-input bg-background px-3 text-right text-lg font-bold tabular-nums outline-none focus:border-primary"
          />
        </div>
        <div className="w-40">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
            {tipo === 'traslado' ? 'Bruto arrume (kg)' : 'Báscula (kg)'}
          </span>
          <input
            value={arrume ? arrume.pesoBrutoKg.toFixed(2) : peso}
            onChange={(e) => setPeso(soloDecimal(e.target.value))}
            onFocus={(e) => e.currentTarget.select()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') enfocarCodigo();
            }}
            readOnly={tipo === 'posta' || Boolean(arrume)}
            tabIndex={tipo === 'traslado' && !arrume ? 0 : -1}
            inputMode="decimal"
            aria-label={tipo === 'traslado' ? 'Peso bruto del arrume en kg' : 'Peso de la báscula en kg'}
            className={cn(
              'mt-1 h-12 w-full rounded-lg border-2 border-input px-3 text-right text-2xl font-bold tabular-nums outline-none',
              tipo === 'traslado' && !arrume ? 'bg-background focus:border-primary' : 'bg-muted/30',
            )}
          />
        </div>
        <Button
          variant="outline"
          className="h-12 w-12 p-0"
          onClick={leerBasculaArrume}
          disabled={leyendo || repesar.isPending}
          title={arrume ? `Volver a pesar el arrume N.º ${arrume.numero}` : 'Leer báscula y confirmar el peso bruto del arrume'}
          aria-label="Leer báscula"
        >
          {leyendo ? <LoaderCircle className="size-5 animate-spin" /> : <Gauge className="size-5" />}
        </Button>
        <Button
          className="h-12 w-12 bg-emerald-600 p-0 text-white hover:bg-emerald-700"
          onClick={terminarArrume}
          disabled={!arrume || !arrume.canastillas || terminar.isPending}
          title={
            arrume
              ? `Confirmar el arrume N.º ${arrume.numero}: sus canastillas pasan de Registro a Reporte`
              : 'Sube el arrume a la báscula y pistolea sus canastillas para confirmarlo'
          }
          aria-label="Confirmar arrume"
        >
          {terminar.isPending ? <LoaderCircle className="size-6 animate-spin" /> : <Check className="size-6" strokeWidth={3} />}
        </Button>
          </>
        )}
      </div>

      {modoEliminar && (
        <div role="status" className="flex shrink-0 items-center gap-2 rounded-xl border border-red-300 bg-red-50 px-4 py-2 text-red-800">
          <Trash2 className="size-5 shrink-0" />
          <p className="flex-1 text-sm font-semibold">
            Eliminando etiquetas: cada código que pistolees sale de la orden y regresa al inventario.
          </p>
          <span className="text-xs font-medium">Vuelve a presionar el botón de eliminar para registrar de nuevo.</span>
        </div>
      )}

      <div className="flex min-h-[28rem] flex-1 flex-col rounded-xl border border-border bg-card shadow-sm lg:min-h-0">
        <div className="scrollbar-app flex shrink-0 gap-1 overflow-x-auto border-b border-border px-3 pt-2">
          {(
            [
              ['ordenes', config.tabOrdenes],
              ['registro', 'Registro'],
              ...(modoPesajeIndividual ? ([['reporte', 'Reporte'], ['arrumes', 'Arrumes']] as const) : []),
              ['totales', 'Totales'],
            ] as const
          ).map(([id, texto]) => {
            const activa = id !== 'ordenes' && tabPosta === id;
            const cuenta = !modoPesajeIndividual
              ? null
              : id === 'registro'
                ? listaRegistro.length
                : id === 'reporte'
                  ? listaReporte.length
                  : id === 'arrumes'
                    ? listaArrumes.length
                    : null;
            return (
              <button
                key={id}
                type="button"
                onClick={() => (id === 'ordenes' ? setVista('ordenes') : setTabPosta(id))}
                className={cn(
                  '-mb-px shrink-0 whitespace-nowrap rounded-t-lg border-b-2 px-4 py-2 text-sm font-semibold uppercase tracking-wide transition-colors',
                  activa ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground',
                )}
              >
                {texto}
                {cuenta != null && (
                  <span className="ml-1.5 rounded-md bg-muted px-1.5 text-xs tabular-nums">{cuenta}</span>
                )}
              </button>
            );
          })}
        </div>

        <div className="flex min-h-0 flex-1 flex-col px-3 pb-2 pt-2">
          {tabPosta === 'arrumes' ? (
            <>
              <h3 className="shrink-0 pb-1.5 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
                Arrumes de la orden{' '}
                <span className="tabular-nums text-foreground">({listaArrumes.length})</span>
                <span className="ml-2 normal-case tracking-normal">
                  · Vuelve a un arrume confirmado si se te olvidó una canastilla: queda en la báscula con su peso registrado.
                </span>
              </h3>
              <div className="scrollbar-app min-h-0 flex-1 overflow-auto rounded-lg border border-border">
                {arrumesQ.isLoading ? (
                  <Mensaje text="Cargando arrumes…" />
                ) : arrumesQ.isError ? (
                  <div className="p-4 text-center text-sm text-red-700" role="alert">
                    No se pudieron cargar los arrumes.{' '}
                    <button type="button" className="font-semibold underline" onClick={() => void arrumesQ.refetch()}>Reintentar</button>
                  </div>
                ) : !listaArrumes.length ? (
                  <Mensaje text="Aún no hay arrumes en esta orden." />
                ) : (
                  <table className="w-full min-w-[52rem] text-sm tabular-nums">
                    <thead className="sticky top-0 bg-muted text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      <tr className="[&>th]:h-10 [&>th]:px-3">
                        <th className="w-8" />
                        <th className="w-20">N.º</th>
                        <th>Operario</th>
                        <th className="w-28">Estado</th>
                        <th className="w-24 text-center">Canastillas</th>
                        <th className="w-28 text-right">Bruto (kg)</th>
                        <th className="w-24 text-right">Tara (kg)</th>
                        <th className="w-28 text-right">Neto (kg)</th>
                        <th className="w-28 text-right">Etiquetas (kg)</th>
                        <th className="w-28 text-right">{tipo === 'posta' ? 'Merma (kg)' : 'Diferencia (kg)'}</th>
                        <th className="w-20">Hora</th>
                        <th className="w-64 text-right">Acciones</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {[...listaArrumes].reverse().map((a) => {
                        const abierto = !a.terminadoAt;
                        const desplegado = arrumeDesplegado === a.id;
                        const ocupado = reabrirArrume.isPending || eliminarArrume.isPending;
                        return (
                          <Fragment key={a.id}>
                            <tr className={cn('h-12 hover:bg-muted/40 [&>td]:px-3', abierto && 'bg-primary/5')}>
                              <td>
                                <button
                                  type="button"
                                  onClick={() => setArrumeDesplegado(desplegado ? null : a.id)}
                                  aria-expanded={desplegado}
                                  aria-label={desplegado ? 'Ocultar canastillas' : 'Ver canastillas'}
                                  className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                                >
                                  {desplegado ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
                                </button>
                              </td>
                              <td className="text-base font-bold text-primary">N.º {a.numero}</td>
                              <td>{a.operario}{a.mio ? ' (tú)' : ''}</td>
                              <td>
                                <span
                                  className={cn(
                                    'rounded-full px-2 py-0.5 text-xs font-bold uppercase',
                                    abierto ? 'bg-primary text-primary-foreground' : 'bg-emerald-100 text-emerald-800',
                                  )}
                                >
                                  {abierto ? 'En báscula' : 'Confirmado'}
                                </span>
                              </td>
                              <td className="text-center font-semibold">{a.canastillas}</td>
                              <td className="text-right font-semibold">{a.pesoBrutoKg ? kg(a.pesoBrutoKg) : 'Sin pesar'}</td>
                              <td className="text-right text-muted-foreground">{kg(a.taraTotalKg)}</td>
                              <td className="text-right">{kg(a.netoKg)}</td>
                              <td className="text-right font-bold text-emerald-700">{kg(a.netoEtiquetasKg)}</td>
                              <td className={cn('text-right font-semibold', Math.abs(a.diferenciaKg) > a.toleranciaKg ? 'text-red-700' : 'text-muted-foreground')}>
                                {kg(a.diferenciaKg)}
                              </td>
                              <td className="text-muted-foreground">
                                {new Date(a.createdAt).toLocaleTimeString('es-CO', { timeZone: 'America/Bogota', hour: '2-digit', minute: '2-digit' })}
                              </td>
                              <td>
                                <div className="flex justify-end gap-1.5">
                                  {!a.mio ? (
                                    <span className="text-xs text-muted-foreground">Otro operario</span>
                                  ) : abierto ? (
                                    <Button size="sm" variant="outline" onClick={() => setTabPosta('registro')}>
                                      <ScanBarcode className="size-4" />
                                      Ir a Registro
                                    </Button>
                                  ) : (
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      disabled={ocupado}
                                      onClick={() => volverAArrume(a)}
                                      title={`Volver a abrir el arrume N.º ${a.numero} con sus ${kg(a.pesoBrutoKg)} kg para pistolear más canastillas`}
                                    >
                                      {reabrirArrume.isPending && reabrirArrume.variables === a.id ? (
                                        <LoaderCircle className="size-4 animate-spin" />
                                      ) : (
                                        <RotateCcw className="size-4" />
                                      )}
                                      Volver a este arrume
                                    </Button>
                                  )}
                                  {a.mio && <Button
                                    size="sm"
                                    variant="outline"
                                    className="text-red-700 hover:bg-red-50 hover:text-red-800"
                                    disabled={ocupado}
                                    onClick={() => exigir('eliminar') && setConfirmarEliminarArrume(a)}
                                    title={`Eliminar el arrume N.º ${a.numero} completo: sus canastillas vuelven al inventario`}
                                  >
                                    <Trash2 className="size-4" />
                                    Eliminar
                                  </Button>}
                                </div>
                              </td>
                            </tr>
                            {desplegado && (
                              <tr className="bg-muted/20">
                                <td />
                                <td colSpan={11} className="px-3 py-2">
                                  {!a.items.length ? (
                                    <p className="text-sm text-muted-foreground">Este arrume no tiene canastillas pistoleadas.</p>
                                  ) : (
                                    <table className="w-full text-xs tabular-nums">
                                      <thead className="text-left uppercase tracking-wide text-muted-foreground">
                                        <tr className="[&>th]:px-2 [&>th]:py-1">
                                          <th className="w-40">Código de barras</th>
                                          <th className="w-24">Código</th>
                                          <th>Producto</th>
                                          <th className="w-16 text-center">Unds</th>
                                          <th className="w-28 text-right">Neto etiqueta (kg)</th>
                                        </tr>
                                      </thead>
                                      <tbody className="divide-y divide-border/60">
                                        {a.items.map((i) => (
                                          <tr key={i.id} className="[&>td]:px-2 [&>td]:py-1">
                                            <td className="font-semibold">{i.codigo}</td>
                                            <td className="text-muted-foreground">{i.productoCodigo}</td>
                                            <td className="uppercase">{i.productoNombre}</td>
                                            <td className="text-center">{i.unds}</td>
                                            <td className="text-right font-semibold">{kg(i.netoEtiquetaKg)}</td>
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                  )}
                                </td>
                              </tr>
                            )}
                          </Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
            </>
          ) : (
            <>
          <h3 className="shrink-0 pb-1.5 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
            Productos{' '}
            <span className="tabular-nums text-foreground">
              ({listaTab.length} registro(s) · {agrupar(listaTab).length} referencia(s))
            </span>
          </h3>
          <div className="scrollbar-app min-h-0 flex-1 overflow-auto rounded-lg border border-border">
            {tabPosta !== 'totales' ? (
              <TablaProductos
                items={listaTab}
                pesos={modoPesajeIndividual || pesarAlTrasladar}
                lote={modoPesajeIndividual && tipo === 'posta'}
                enPicking={codigosPicking}
                vacio={
                  !modoPesajeIndividual
                    ? undefined
                    : tabPosta === 'registro'
                      ? arrume
                        ? `Pistolea las canastillas del arrume N.º ${arrume.numero} y confírmalo con ✓.`
                        : 'Sube el arrume a la báscula, lee el peso y pistolea sus canastillas.'
                      : 'Aún no hay arrumes confirmados en esta orden.'
                }
              />
            ) : !listaTab.length ? (
              <Mensaje
                text={modoPesajeIndividual ? 'Aún no hay arrumes confirmados en esta orden.' : 'Aún no hay productos registrados en esta orden.'}
              />
            ) : (
              <table className="w-full min-w-[40rem] text-sm tabular-nums">
                <thead className="sticky top-0 bg-muted text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  <tr className="[&>th]:h-10 [&>th]:px-3">
                    <th className="w-24">Código</th>
                    <th>Producto</th>
                    <th className="w-28 text-center">Canastillas</th>
                    <th className="w-20 text-center">Unds</th>
                    <th className="w-24 text-right">Tara (kg)</th>
                    <th className="w-28 text-right">Bruto (kg)</th>
                    <th className="w-28 text-right">Neto (kg)</th>
                    {(pesarAlTrasladar || (modoPesajeIndividual && tipo === 'traslado')) && (
                      <th className="w-28 text-right">Etiqueta (kg)</th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {agrupar(listaTab).map((g) => (
                    <tr key={g.codigo} className="h-11 hover:bg-muted/40 [&>td]:px-3">
                      <td className="text-muted-foreground">{g.codigo}</td>
                      <td className="font-semibold uppercase">{g.producto}</td>
                      <td className="text-center">{g.empaques}</td>
                      <td className="text-center">{g.unds}</td>
                      <td className="text-right text-muted-foreground">{kg(g.tara)}</td>
                      <td className="text-right">
                        {kg(modoPesajeIndividual && tipo === 'posta' ? g.etiqueta + g.tara : g.bruto)}
                      </td>
                      <td className="text-right font-bold text-emerald-700">
                        {kg(modoPesajeIndividual && tipo === 'posta' ? g.etiqueta : g.kg)}
                      </td>
                      {(pesarAlTrasladar || (modoPesajeIndividual && tipo === 'traslado')) && (
                        <td className="text-right text-muted-foreground">{kg(g.etiqueta)}</td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
            </>
          )}
        </div>

        <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5 border-t border-border px-3 py-2">
          {modoPesajeIndividual && (
            <span className="mr-auto text-sm font-bold uppercase tracking-wide text-primary">
              {tabPosta === 'registro'
                ? arrume
                  ? `Arrume N.º ${arrume.numero}`
                  : 'Sin arrume en la báscula'
                : tabPosta === 'arrumes'
                  ? `${listaArrumes.length} arrume(s) · ${arrume ? `N.º ${arrume.numero} en báscula` : 'ninguno en báscula'}`
                  : `${arrumeQ.data?.confirmados?.arrumes ?? 0} arrume(s) confirmado(s)`}
            </span>
          )}
          {indicadores.map((c) => (
            <div key={c.label} className="flex w-40 items-baseline justify-between gap-2 rounded-md bg-muted/40 px-2.5 py-1">
              <span className="truncate text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{c.label}</span>
              <span className={cn('text-base font-bold tabular-nums', c.color)}>{c.valor}</span>
            </div>
          ))}
        </div>
      </div>
    </>
  );


  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      {alerta && (
        <div key={alerta.id} className="pointer-events-none fixed left-1/2 top-24 z-50 flex w-[30rem] max-w-[calc(100vw-3rem)] -translate-x-1/2 flex-col">
          <div
            role="alert"
            className={cn(
              'pointer-events-auto flex items-center gap-2 rounded-xl border bg-white px-4 py-3 text-sm font-medium shadow-lg animate-in fade-in-0 slide-in-from-top-2',
              alerta.ok ? 'border-emerald-200 text-emerald-700' : alerta.aviso ? 'border-amber-200 text-amber-700' : 'border-red-200 text-red-700',
            )}
          >
            {alerta.ok ? <CheckCircle2 className="size-4 shrink-0" /> : <TriangleAlert className="size-4 shrink-0" />}
            <span className="flex-1">{alerta.texto}</span>
            <button type="button" onClick={() => setAlerta(null)} aria-label="Cerrar" className="shrink-0 opacity-60 hover:opacity-100">
              <X className="size-4" />
            </button>
          </div>
        </div>
      )}

      {vista === 'ordenes' || !orden ? (
        <ListaOrdenes
          config={config}
          cargando={ordenes.isLoading}
          ordenes={ordenes.data ?? []}
          seleccionadaId={orden?.id ?? null}
          onElegir={elegirOrden}
          refrescando={ordenes.isFetching}
          onRefrescar={() => void ordenes.refetch()}
        />
      ) : (
        vistaPosta(orden)
      )}

      {ordenCompra && orden && !orden.tienda && (
        <PreordenesDialog
          tipo={tipo}
          ordenId={orden.id}
          numero={config.numero(orden)}
          onClose={() => {
            setOrdenCompra(false);
            enfocarCodigo();
          }}
          onMensaje={(texto) => avisar(texto, true)}
        />
      )}

      {confirmarBruto != null && (
        <Dialog open onClose={() => setConfirmarBruto(null)} title="Confirmar peso bruto" className="max-w-md">
          <div className="space-y-4">
            <div className="rounded-xl border-2 border-primary/40 bg-muted/30 px-4 py-3 text-right">
              <p className="text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {tipo === 'traslado' ? 'Peso bruto del arrume' : 'Peso bruto (báscula)'}
              </p>
              <p className="text-5xl font-bold tabular-nums">
                {kg(confirmarBruto)} <span className="text-2xl font-semibold text-muted-foreground">kg</span>
              </p>
            </div>
            {tipo === 'posta' ? (
              <div className="grid grid-cols-3 gap-2 text-sm">
                <div className="rounded-lg bg-muted px-3 py-2">
                  <p className="text-[11px] font-semibold uppercase text-muted-foreground">Lote</p>
                  <p className="truncate font-bold">{loteEscrito.trim() || '—'}</p>
                </div>
                <label className="block rounded-lg bg-muted px-3 py-2">
                  <span className="text-[11px] font-semibold uppercase text-muted-foreground">Tara (kg)</span>
                  <input
                    value={estiba}
                    onChange={(e) => setEstiba(soloDecimal(e.target.value))}
                    onFocus={(e) => e.currentTarget.select()}
                    inputMode="decimal"
                    aria-label="Tara de la canastilla base en kg"
                    className="w-full bg-transparent text-right font-bold tabular-nums outline-none"
                  />
                </label>
                <div className="rounded-lg bg-muted px-3 py-2 text-right">
                  <p className="text-left text-[11px] font-semibold uppercase text-muted-foreground">Cero</p>
                  <p className="font-bold tabular-nums">{cero ? '0→ activo' : 'Inactivo'}</p>
                </div>
              </div>
            ) : (
              <label className="block rounded-lg bg-muted px-3 py-2 text-sm">
                <span className="text-[11px] font-semibold uppercase text-muted-foreground">Tara por pieza (kg)</span>
                <input
                  value={estiba}
                  onChange={(e) => setEstiba(soloDecimal(e.target.value))}
                  onFocus={(e) => e.currentTarget.select()}
                  inputMode="decimal"
                  aria-label="Tara por pieza en kg"
                  className="w-full bg-transparent text-right font-bold tabular-nums outline-none"
                />
              </label>
            )}
            {confirmarBruto === 0 ? (
              <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-sm font-medium text-amber-700 dark:text-amber-400">
                {tipo === 'traslado'
                  ? 'Arrume sin pesar: se conservan los pesos netos de las etiquetas, sin ajuste por báscula.'
                  : 'Arrume sin pesar: los productos que pistolees salen de inventario con el peso neto de su etiqueta, sin calcular merma. La remisión se genera igual.'}
              </p>
            ) : tipo === 'traslado' ? (
              <p className="text-sm text-muted-foreground">
                Se descuentan la tara por pieza y la tara total del arrume. Al terminar, el neto pesado se reparte entre
                las etiquetas; la diferencia con el neto de etiquetas no puede superar 1 kg.
              </p>
            ) : (
              <p className="text-sm text-muted-foreground">
                A este bruto se le descuenta la tara una vez y, por cada etiqueta pistoleada, su peso neto
                {cero ? ' (con el cero activo no se descuenta la tara de la etiqueta)' : ' y la tara de la etiqueta'}. Lo que
                quede es la merma del arrume.
              </p>
            )}
            <div className="grid grid-cols-2 gap-3">
              <Button variant="outline" className="h-12 text-base" onClick={() => setConfirmarBruto(null)}>
                Cancelar
              </Button>
              <Button className="h-12 text-base" onClick={abrirArrume} disabled={iniciar.isPending} autoFocus>
                {iniciar.isPending ? <LoaderCircle className="size-5 animate-spin" /> : <Check className="size-5" />}
                Confirmar peso bruto
              </Button>
            </div>
          </div>
        </Dialog>
      )}

      {tiendaPara && (
        <Dialog
          open
          onClose={() => {
            setTiendaPara(null);
            setCodigo('');
            enfocarCodigo();
          }}
          title="¿A qué tienda va?"
          className="max-w-lg"
        >
          <div className="space-y-3">
            <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900">{tiendaPara.mensaje}</p>
            <div className="grid gap-2">
              {tiendasFuera.map((p) => (
                <Button
                  key={p.id}
                  variant="outline"
                  className="h-12 justify-start text-base"
                  disabled={registrandoCodigo}
                  onClick={async () => {
                    const codigoTienda = tiendaPara.codigo;
                    setTiendaPara(null);
                    await pistolear(codigoTienda, undefined, p.id);
                  }}
                >
                  {[p.tiendaCodigo, p.tiendaNombre].filter(Boolean).join(' - ') || p.nombre}
                </Button>
              ))}
            </div>
          </div>
        </Dialog>
      )}

      {fueraPicking && (
        <SupervisorPinDialog
          open
          title={modoPesajeIndividual ? 'Producto no alistado' : 'Canastilla no prealistada'}
          description={
            <div className="space-y-2">
              <p className="flex items-start gap-2 rounded-lg bg-red-50 px-3 py-2 font-medium text-red-700">
                <TriangleAlert className="mt-0.5 size-4 shrink-0" />
                {fueraPicking.mensaje}
              </p>
              <p>
                No se registra en la orden. Si este producto debe ir a este cliente, un supervisor puede
                autorizarlo con su clave.
              </p>
              {elegirTienda && (
                <div className="space-y-1.5 pt-1 text-left">
                  <label htmlFor="tienda-fuera" className="text-sm font-semibold text-foreground">
                    ¿A qué tienda va?
                  </label>
                  <Combobox
                    id="tienda-fuera"
                    inputClassName="h-10"
                    options={tiendasFuera.map((p) => ({
                      value: p.id,
                      label: [p.tiendaCodigo, p.tiendaNombre].filter(Boolean).join(' - ') || p.nombre,
                    }))}
                    value={tiendaFuera}
                    onChange={setTiendaFuera}
                    placeholder="Buscar tienda…"
                    emptyText="No hay una tienda con ese nombre en las pre-órdenes"
                  />
                </div>
              )}
            </div>
          }
          accion="Autorizar"
          onClose={() => {
            setFueraPicking(null);
            setCodigo('');
            enfocarCodigo();
          }}
          onConfirm={autorizarFueraPicking}
        />
      )}

      {alertaDiferencia && (
        <Dialog open onClose={() => setAlertaDiferencia(null)} title="Diferencia en el arrume" className="max-w-lg">
          <div className="space-y-4">
            <p className="flex items-start gap-2 rounded-lg bg-red-50 px-3 py-3 text-base font-semibold text-red-700">
              <TriangleAlert className="mt-0.5 size-5 shrink-0" />
              {alertaDiferencia}
            </p>
            <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
              <li>Pistolea las canastillas del arrume que falten.</li>
              <li>Quita las que no están en la báscula.</li>
              <li>Si se movió el arrume, vuelve a pesarlo o revisa las taras.</li>
            </ul>
            <div className="flex justify-end">
              <Button
                onClick={() => {
                  setAlertaDiferencia(null);
                  enfocarCodigo();
                }}
              >
                Entendido
              </Button>
            </div>
          </div>
        </Dialog>
      )}

      {confirmarEliminarArrume && (
        <Dialog
          open
          onClose={() => setConfirmarEliminarArrume(null)}
          title={`¿Eliminar el arrume N.º ${confirmarEliminarArrume.numero} completo?`}
          className="max-w-lg"
        >
          <div className="space-y-4">
            <p className="text-base">
              Se borra el arrume{confirmarEliminarArrume.pesoBrutoKg ? ` (${kg(confirmarEliminarArrume.pesoBrutoKg)} kg en báscula)` : ''}
              {confirmarEliminarArrume.canastillas ? (
                <>
                  {' '}y sus <b>{confirmarEliminarArrume.canastillas}</b> canastilla(s) salen de la orden y regresan al inventario
                </>
              ) : null}
              .{confirmarEliminarArrume.terminadoAt ? ' Este arrume ya estaba confirmado.' : ''}
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setConfirmarEliminarArrume(null)}>
                No
              </Button>
              <Button
                variant="destructive"
                disabled={eliminarArrume.isPending}
                onClick={() =>
                  eliminarArrume.mutate(confirmarEliminarArrume.id, {
                    onSuccess: (r) => {
                      const n = confirmarEliminarArrume.numero;
                      setConfirmarEliminarArrume(null);
                      if (arrumeActual.current?.id === confirmarEliminarArrume.id) arrumeActual.current = null;
                      avisar(`Arrume N.º ${n} eliminado: ${r.canastillas} canastilla(s) regresan al inventario.`, true);
                    },
                    onError: (err) => {
                      setConfirmarEliminarArrume(null);
                      avisar(mensajeApi(err, 'No se pudo eliminar el arrume.'));
                    },
                  })
                }
              >
                <Trash2 className="size-4" />
                Sí, eliminar
              </Button>
            </div>
          </div>
        </Dialog>
      )}

      {confirmarCancelar && arrume && (
        <Dialog open onClose={() => setConfirmarCancelar(false)} title={`¿Cancelar el arrume N.º ${arrume.numero}?`} className="max-w-lg">
          <div className="space-y-4">
            <p className="text-base">
              Se borra el peso del arrume
              {arrume.canastillas ? (
                <>
                  {' '}y salen de la orden sus <b>{arrume.canastillas}</b> canastilla(s) pistoleada(s)
                </>
              ) : null}
              .
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setConfirmarCancelar(false)}>
                No
              </Button>
              <Button
                variant="destructive"
                disabled={cancelarArrume.isPending}
                onClick={() =>
                  cancelarArrume.mutate(arrume.id, {
                    onSuccess: () => {
                      setConfirmarCancelar(false);
                      avisar('Arrume cancelado.', true);
                    },
                    onError: (err) => {
                      setConfirmarCancelar(false);
                      avisar(mensajeApi(err, 'No se pudo cancelar el arrume.'));
                    },
                  })
                }
              >
                <Trash2 className="size-4" />
                Sí, cancelar
              </Button>
            </div>
          </div>
        </Dialog>
      )}

      {confirmarQuitar && (
        <Dialog open onClose={() => setConfirmarQuitar(null)} title="¿Quitar el registro?" className="max-w-lg">
          <div className="space-y-4">
            <p className="text-base">
              {confirmarQuitar.productoCodigo} · <b>{confirmarQuitar.productoNombre}</b> ·{' '}
              {confirmarQuitar.unds} und · {kg(confirmarQuitar.kg)} kg ({confirmarQuitar.codigo}). Sale de la orden y
              vuelve a quedar disponible en el inventario.
              {' Si era de un arrume ya terminado, el arrume se abre de nuevo para volver a pesarlo.'}
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setConfirmarQuitar(null)}>
                No
              </Button>
              <Button
                variant="destructive"
                disabled={quitar.isPending}
                onClick={() =>
                  quitar.mutate(confirmarQuitar.id, {
                    onSuccess: () => {
                      setConfirmarQuitar(null);
                      invalidarArrume();
                      avisar('Registro quitado.', true);
                    },
                    onError: (err) => {
                      setConfirmarQuitar(null);
                      avisar(mensajeApi(err, 'No se pudo quitar el registro.'));
                    },
                  })
                }
              >
                <Trash2 className="size-4" />
                Sí, quitar
              </Button>
            </div>
          </div>
        </Dialog>
      )}

      {pedirPinCierre && orden && (
        <SupervisorPinDialog
          open
          title="Pre-órdenes sin completar"
          description={
            <div className="space-y-2">
              <p className="flex items-start gap-2 rounded-lg bg-red-50 px-3 py-2 font-medium text-red-700">
                <TriangleAlert className="mt-0.5 size-4 shrink-0" />
                La orden {config.numero(orden)} no se puede cerrar: hay {preordenesIncompletas.length} pre-orden(es)
                sin alistar al 100 %.
              </p>
              <ul className="scrollbar-app max-h-48 space-y-1 overflow-auto rounded-lg border border-border px-3 py-2">
                {preordenesIncompletas.map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-3">
                    <span className="truncate font-semibold uppercase text-foreground">{p.nombre}</span>
                    <span className="shrink-0 font-bold tabular-nums text-red-600">
                      {(p.porcentaje ?? 0).toLocaleString('en-US')} %
                    </span>
                  </li>
                ))}
              </ul>
              <p>Para cerrarla así, un supervisor debe autorizarlo con su clave.</p>
            </div>
          }
          accion="Autorizar cierre"
          onClose={() => setPedirPinCierre(false)}
          onConfirm={autorizarCierreConPin}
        />
      )}

      {confirmarCierre && orden && config.cierreDespacho && orden.cliente.id && (
        <CierreDespachoDialog
          ordenId={orden.id}
          pin={pinCierre}
          numero={config.numero(orden)}
          cliente={{ id: orden.cliente.id, concepto: orden.cliente.concepto, nit: orden.cliente.nit }}
          tienda={orden.tienda}
          resumen={
            <p>
              Lleva {totales.empaques} canastilla(s)/empaque(s), {totales.unds} pieza(s) y {kg(totales.kg)} kg.
              Al cerrarla queda finalizada y ya no se le pueden agregar ni quitar productos.
            </p>
          }
          onClose={() => setConfirmarCierre(false)}
          onCerrada={(texto) => {
            setConfirmarCierre(false);
            avisar(texto, true);
            setOrden(null);
            setCodigo('');
            setVista('ordenes');
          }}
          onError={(texto) => {
            setConfirmarCierre(false);
            avisar(texto);
          }}
        />
      )}

      {confirmarCierre && orden && !config.cierreDespacho && (
        <Dialog open onClose={() => setConfirmarCierre(false)} title={config.tituloCierre} className="max-w-lg">
          <div className="space-y-4">
            <p className="text-lg font-semibold">
              ¿Está seguro de cerrar la orden con consecutivo{' '}
              <span className="text-red-600">{config.numero(orden)}</span>?
            </p>
            <p className="text-base">
              Lleva {totales.empaques} canastilla(s)/empaque(s), {totales.unds} pieza(s) y {kg(totales.kg)} kg.
              Al cerrarla queda finalizada, sale de la lista de órdenes y ya no se le pueden
              agregar ni quitar productos.
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setConfirmarCierre(false)}>
                Cancelar
              </Button>
              <Button
                disabled={cerrar.isPending}
                onClick={() =>
                  cerrar.mutate({ id: orden.id, pin: pinCierre }, {
                    onSuccess: () => {
                      setConfirmarCierre(false);
                      avisar(`Orden ${config.numero(orden)} cerrada.`, true);
                      setOrden(null);
                      setCodigo('');
                      setVista('ordenes');
                    },
                    onError: (err) => {
                      setConfirmarCierre(false);
                      if (isAxiosError(err) && err.response?.data?.error === 'PREORDENES_INCOMPLETAS') {
                        void picking.refetch();
                        return setPedirPinCierre(true);
                      }
                      avisar(mensajeApi(err, 'No se pudo cerrar la orden.'));
                    },
                  })
                }
              >
                <Lock className="size-4" />
                Cerrar orden
              </Button>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  );
}
