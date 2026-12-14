import { useEffect, useMemo, useState } from 'react';
import { isAxiosError } from 'axios';
import { Building2, FileDown, LoaderCircle, Lock, MapPin, Search, Store } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Combobox } from '@/components/ui/combobox';
import { Input, Label } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { avisarSinPermiso, moduloDeRuta, tieneAccion } from '@/lib/permisos';
import { useLocation } from 'react-router-dom';
import { useAuth } from '../auth/auth-context';
import { usePuntosEnvio } from '../clientes/api';
import { useConductores } from '../peso-en-camion/api';
import { useCerrarDespachoCanales } from '../registrar/despacho-canales-api';
import {
  descargarGuiaDespacho,
  formatGM,
  useTiendasRemision,
  type GuiaInput,
  type GuiaTransporte,
} from './api';

export function mensajeApi(err: unknown, porDefecto: string) {
  const m = isAxiosError(err) ? err.response?.data?.message : null;
  return Array.isArray(m) ? m.join(' ') : typeof m === 'string' ? m : porDefecto;
}

export const hoyISO = () => new Date().toLocaleDateString('en-CA');

export interface GuiaValores {
  fecha: string;
  tipoVehiculo: string;
  placa: string;
  conductor: string;
  cedula: string;
  observacion: string;
}

export const guiaVacia = (): GuiaValores => ({
  fecha: hoyISO(),
  tipoVehiculo: '',
  placa: '',
  conductor: '',
  cedula: '',
  observacion: '',
});

export const guiaValida = (v: GuiaValores) =>
  TIPOS_VEHICULO.includes(v.tipoVehiculo) && v.placa.trim().length >= 3 && v.conductor.trim().length >= 3;

export const guiaPayload = (v: GuiaValores): GuiaInput => ({
  fecha: v.fecha || undefined,
  tipoVehiculo: v.tipoVehiculo.trim(),
  placa: v.placa.trim(),
  conductor: v.conductor.trim(),
  cedula: v.cedula.trim(),
  observacion: v.observacion.trim(),
});

const TIPOS_VEHICULO = ['CAMIÓN', 'FURGÓN', 'TURBO', 'TRACTOMULA', 'CAMIONETA', 'SENCILLO', 'DOBLETROQUE'];

/** Campos de la guía de transporte (vehículo y conductor), compartidos por el módulo y el cierre. */
export function GuiaCampos({
  valores,
  onChange,
  numero,
}: {
  valores: GuiaValores;
  onChange: (v: GuiaValores) => void;
  numero?: string;
}) {
  const conductores = useConductores('');
  const opcionesConductor = useMemo(() => {
    const nombres = new Set((conductores.data ?? []).map((c) => c.concepto.trim().toUpperCase()));
    // Una guía guardada con un conductor que ya no está en la lista lo conserva.
    if (valores.conductor.trim()) nombres.add(valores.conductor.trim().toUpperCase());
    return [...nombres].sort((a, b) => a.localeCompare(b, 'es')).map((n) => ({ value: n, label: n }));
  }, [conductores.data, valores.conductor]);
  const set = (k: keyof GuiaValores) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    onChange({ ...valores, [k]: e.target.value });

  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
      <div className="space-y-1.5">
        <Label htmlFor="guia-numero">Guía No.</Label>
        <Input id="guia-numero" className="h-10 font-bold tabular-nums" value={numero ?? '—'} disabled />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="guia-fecha">Fecha</Label>
        <Input id="guia-fecha" type="date" className="h-10" value={valores.fecha} onChange={set('fecha')} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="guia-tipo">Tipo de vehículo</Label>
        <Combobox
          id="guia-tipo"
          inputClassName="h-10"
          options={TIPOS_VEHICULO.map((t) => ({ value: t, label: t }))}
          value={valores.tipoVehiculo}
          onChange={(tipoVehiculo) => onChange({ ...valores, tipoVehiculo })}
          placeholder="Buscar tipo de vehículo…"
          emptyText="No hay un tipo de vehículo con ese nombre"
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="guia-placa">Placa</Label>
        <Input
          id="guia-placa"
          className="h-10 font-semibold uppercase tracking-wider"
          value={valores.placa}
          onChange={set('placa')}
          maxLength={12}
        />
      </div>
      <div className="space-y-1.5 lg:col-span-2">
        <Label htmlFor="guia-conductor">Conductor</Label>
        <Combobox
          id="guia-conductor"
          inputClassName="h-10"
          options={opcionesConductor}
          value={valores.conductor.trim().toUpperCase()}
          onChange={(conductor) => onChange({ ...valores, conductor })}
          placeholder={conductores.isLoading ? 'Cargando conductores…' : 'Buscar conductor…'}
          emptyText="No hay un conductor registrado con ese nombre"
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="guia-cedula">Cédula conductor</Label>
        <Input
          id="guia-cedula"
          className="h-10 tabular-nums"
          value={valores.cedula}
          onChange={set('cedula')}
          maxLength={20}
          placeholder="N/A"
        />
      </div>
      <div className="space-y-1.5 sm:col-span-2 lg:col-span-3">
        <Label htmlFor="guia-observacion">Observaciones</Label>
        <textarea
          id="guia-observacion"
          className="min-h-16 w-full rounded-md border border-input bg-background px-3 py-2 text-sm uppercase shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          value={valores.observacion}
          onChange={set('observacion')}
          maxLength={500}
        />
      </div>
    </div>
  );
}

function Opcion({
  activo,
  onClick,
  icono: Icono,
  titulo,
  detalle,
}: {
  activo: boolean;
  onClick: () => void;
  icono: React.ComponentType<{ className?: string }>;
  titulo: string;
  detalle?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'flex w-full items-start gap-3 rounded-lg border-2 px-3 py-2.5 text-left transition-colors',
        activo ? 'border-primary bg-primary/5' : 'border-border hover:border-primary/40',
      )}
    >
      <Icono className={cn('mt-0.5 size-5 shrink-0', activo ? 'text-primary' : 'text-muted-foreground')} />
      <span className="min-w-0">
        <span className="block font-semibold uppercase">{titulo}</span>
        {detalle && <span className="block truncate text-xs text-muted-foreground">{detalle}</span>}
      </span>
    </button>
  );
}

/** Una guía usada no se repite, pero sus datos (vehículo y conductor) se copian a la nueva. */
export function CopiarGuia({ guias, onCopiar }: { guias: GuiaTransporte[]; onCopiar: (v: GuiaValores) => void }) {
  const [id, setId] = useState('');
  if (!guias.length) return null;
  return (
    <div className="space-y-1.5">
      <Label htmlFor="guia-copiar">Copiar datos de una guía anterior (opcional)</Label>
      <Combobox
        id="guia-copiar"
        inputClassName="h-10"
        options={guias.map((g) => ({
          value: g.id,
          label: `${formatGM(g)} · ${g.placa} · ${g.conductor} · ${g.tipoVehiculo}`,
        }))}
        value={id}
        onChange={(v) => {
          setId(v);
          const g = guias.find((x) => x.id === v);
          if (g) {
            onCopiar({
              ...guiaVacia(),
              tipoVehiculo: g.tipoVehiculo,
              placa: g.placa,
              conductor: g.conductor,
              cedula: g.cedula ?? '',
            });
          }
        }}
        placeholder="Buscar guía por número, placa o conductor…"
        emptyText="No hay una guía con ese dato"
      />
    </div>
  );
}

/**
 * Cierre de una orden de despacho de canales (caliente, frío o posta): se elige a dónde se envía
 * (al cliente o a uno de sus puntos de envío) y se genera la remisión. Posta al cliente con tiendas:
 * una remisión por tienda. La guía de movilización se crea después en Guías de transporte y se asocia.
 */
export function CierreDespachoDialog({
  ordenId,
  numero,
  cliente,
  tienda,
  puntoEnvioInicial,
  resumen,
  onClose,
  onCerrada,
  onError,
  pin,
}: {
  ordenId: string;
  numero: string;
  cliente: { id: string; concepto: string; nit: string | null };
  tienda?: { codigo: string; nombre: string; direccion: string | null; ciudad: string | null } | null;
  /** Punto de envío registrado con la orden (administrativo): queda propuesto, se puede cambiar. */
  puntoEnvioInicial?: string | null;
  resumen: React.ReactNode;
  onClose: () => void;
  onCerrada: (mensaje: string) => void;
  onError: (mensaje: string) => void;
  /** Clave del supervisor que autorizó cerrar con pre-órdenes incompletas. */
  pin?: string;
}) {
  const { user } = useAuth();
  const cerrar = useCerrarDespachoCanales();
  const puntos = usePuntosEnvio(cliente.id);
  const activos = (puntos.data ?? []).filter((p) => p.active);
  const [puntoId, setPuntoId] = useState<string | null>(puntoEnvioInicial ?? null);
  const [descargando, setDescargando] = useState(false);
  const [buscar, setBuscar] = useState('');
  const filtrados = useMemo(() => {
    const q = buscar.trim().toLowerCase();
    if (!q) return activos;
    return activos.filter((p) =>
      [p.razonSocial, p.nit, p.direccion, p.municipio, p.departamento, p.telefono].some((v) =>
        v?.toLowerCase().includes(q),
      ),
    );
  }, [activos, buscar]);
  const tiendasRemision = useTiendasRemision(ordenId, true);
  const porTienda = !tienda && !puntoId && !!tiendasRemision.data?.porTienda;
  const tiendas = tiendasRemision.data?.tiendas ?? [];
  const sinTienda = tiendasRemision.data?.sinTienda ?? 0;
  const listo = !tiendasRemision.isLoading && !(porTienda && sinTienda > 0);
  const ocupado = cerrar.isPending || descargando;
  const modulo = moduloDeRuta(useLocation().pathname);
  const puedeCerrar = !modulo?.startsWith('/despacho-') || tieneAccion(user, modulo, 'cerrar');

  useEffect(() => {
    if (puedeCerrar || !modulo) return;
    avisarSinPermiso({ modulo, accion: 'cerrar' });
    onClose();
  }, [puedeCerrar, modulo, onClose]);

  async function confirmar() {
    let r;
    try {
      r = await cerrar.mutateAsync({ dcId: ordenId, pin, puntoEnvioId: tienda ? undefined : puntoId ?? undefined });
    } catch (err) {
      onError(mensajeApi(err, 'No se pudo cerrar la orden.'));
      return;
    }
    if (r.remisiones > 1) {
      onCerrada(
        `Orden ${numero} cerrada: ${r.remisiones} remisiones (una por tienda). Asócialas a su guía en Guías de transporte y descárgalas en Informes → Despachos.`,
      );
      return;
    }
    setDescargando(true);
    try {
      await descargarGuiaDespacho(ordenId, user?.fullName ?? '');
      onCerrada(`Orden ${numero} cerrada. Se descargó la remisión; asocia la guía de movilización en Guías de transporte.`);
    } catch {
      onCerrada(`Orden ${numero} cerrada. No se pudo descargar la remisión: descárgala en Informes → Despachos.`);
    } finally {
      setDescargando(false);
    }
  }

  if (!puedeCerrar) return null;

  return (
    <Dialog
      open
      onClose={ocupado ? () => undefined : onClose}
      title={`Cerrar orden ${numero}`}
      description="¿A dónde se envía el despacho? Al cerrar se genera la remisión."
      className="max-w-5xl"
    >
      <div className="space-y-4">
        <div className="text-sm">{resumen}</div>
        <Opcion
          activo={!puntoId}
          onClick={() => setPuntoId(null)}
          icono={Building2}
          titulo={tienda ? `${cliente.concepto} · ${tienda.codigo} - ${tienda.nombre}` : cliente.concepto}
          detalle={tienda ? [tienda.direccion, tienda.ciudad, 'Carga directa · Sin picking'].filter(Boolean).join(' · ') : cliente.nit ? `NIT ${cliente.nit}` : undefined}
        />
        {!tienda && <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="flex items-center gap-1.5 text-sm font-semibold uppercase">
              <MapPin className="size-4 text-primary" /> Punto de envío:
            </p>
            <div className="relative w-full sm:w-80">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={buscar}
                onChange={(e) => setBuscar(e.target.value)}
                placeholder="Buscar por nombre, NIT, dirección o municipio…"
                className="pl-9"
              />
            </div>
          </div>
          {puntos.isLoading ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <LoaderCircle className="size-4 animate-spin" /> Cargando puntos de envío…
            </p>
          ) : activos.length === 0 ? (
            <p className="rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">
              Este cliente no tiene puntos de envío. Se configuran en Clientes → Puntos de envío.
            </p>
          ) : (
            <div className="scrollbar-app max-h-[40vh] overflow-auto rounded-lg border border-border">
              <table className="w-full min-w-[48rem] text-sm">
                <thead className="sticky top-0 bg-muted text-left text-xs uppercase text-muted-foreground">
                  <tr>
                    <th className="w-10 px-3 py-2" />
                    <th className="px-3 py-2">Razón social</th>
                    <th className="px-3 py-2">NIT</th>
                    <th className="px-3 py-2">Dirección</th>
                    <th className="px-3 py-2">Municipio / Depto.</th>
                    <th className="px-3 py-2">Teléfono</th>
                  </tr>
                </thead>
                <tbody>
                  {filtrados.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-3 py-6 text-center text-muted-foreground">
                        Ningún punto de envío coincide con la búsqueda.
                      </td>
                    </tr>
                  ) : (
                    filtrados.map((p) => {
                      const sel = puntoId === p.id;
                      return (
                        <tr
                          key={p.id}
                          onClick={() => setPuntoId(sel ? null : p.id)}
                          className={cn(
                            'cursor-pointer border-t border-border transition-colors',
                            sel ? 'bg-primary/10' : 'hover:bg-muted/50',
                          )}
                        >
                          <td className="px-3 py-2">
                            <span
                              className={cn(
                                'flex size-4 items-center justify-center rounded-full border-2',
                                sel ? 'border-primary' : 'border-muted-foreground/40',
                              )}
                            >
                              {sel && <span className="size-2 rounded-full bg-primary" />}
                            </span>
                          </td>
                          <td className="px-3 py-2 font-semibold uppercase">{p.razonSocial}</td>
                          <td className="px-3 py-2">{p.nit ?? '—'}</td>
                          <td className="px-3 py-2">{p.direccion ?? '—'}</td>
                          <td className="px-3 py-2">
                            {[p.municipio, p.departamento].filter(Boolean).join(' - ') || '—'}
                          </td>
                          <td className="px-3 py-2">{p.telefono ?? '—'}</td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            Si no eliges un punto de envío, el despacho sale a nombre de {cliente.concepto}.
          </p>
        </div>}
        {porTienda && (
          <div className="space-y-2 rounded-lg border border-border p-3">
            <p className="flex items-center gap-1.5 text-sm font-semibold uppercase">
              <Store className="size-4 text-primary" /> Remisiones por tienda ({tiendas.length})
            </p>
            {sinTienda > 0 && (
              <p className="rounded-md bg-red-50 px-3 py-2 text-sm font-medium text-red-700">
                {sinTienda} producto(s) de la orden no tienen tienda. Quítalos y pistoléalos de nuevo eligiendo la
                tienda para poder cerrar.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              {tiendas.map((t, k) => (
                <span key={t.pickingId} className="rounded-md bg-muted px-2 py-1 text-xs">
                  <b>T{String(k + 1).padStart(2, '0')}</b> · {t.nombre} · {t.empaques} emp. · {t.kg.toFixed(2)} kg
                </span>
              ))}
            </div>
          </div>
        )}
        <p className="rounded-md bg-sky-50 px-3 py-2 text-xs text-sky-800">
          La guía de movilización no se pide al cerrar: créala después en Guías de transporte y asóciala a esta orden.
        </p>
        <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-4">
          <Button variant="outline" onClick={onClose} disabled={ocupado}>
            Cancelar
          </Button>
          <Button disabled={!listo || ocupado} onClick={() => void confirmar()}>
            {ocupado ? <LoaderCircle className="size-4 animate-spin" /> : <Lock className="size-4" />}
            {cerrar.isPending
              ? 'Cerrando…'
              : descargando
                ? 'Generando remisión…'
                : porTienda
                  ? `Cerrar y generar ${tiendas.length} remisiones`
                  : 'Cerrar y generar remisión'}
            {!ocupado && <FileDown className="size-4" />}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
