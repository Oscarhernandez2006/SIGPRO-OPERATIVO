import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  Globe,
  Hash,
  LayoutDashboard,
  LoaderCircle,
  MonitorSmartphone,
  Printer,
  RefreshCw,
  Scale,
  Server,
  SlidersHorizontal,
  XCircle,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { MAX_NUMERO_ESTACION, useDevice } from '@/features/device/device-context';
import { getSavedPrinterName, getSavedScalePort, isDesktop } from '@/lib/device';
import { cn } from '@/lib/utils';
import {
  BotonCopiarInforme,
  ConexionServidor,
  EstacionesPlanta,
  EstacionRemotaDetalle,
  EstacionResumen,
  InfoEquipo,
  probarServidor,
  SelectorEstacion,
} from './EstacionInfo';
import { BasculaCard, Estado, Fijado, ImpresoraCard, type Resultado } from './PerifericosEstacion';
import { PantallasProvider } from '@/features/pantalla/PantallasProvider';
import { PantallaDeEstacion, PantallasEnVivo } from '@/features/pantalla/PantallasEnVivo';

function mensajeError(err: unknown) {
  const m = (err as { response?: { data?: { message?: string | string[] } }; message?: string })?.response?.data
    ?.message;
  if (Array.isArray(m)) return m.join(' · ');
  return m ?? (err as Error)?.message ?? 'No se pudo guardar.';
}

type Seccion = 'resumen' | 'numero' | 'impresora' | 'bascula' | 'conexion' | 'planta';
type Tono = 'ok' | 'aviso' | 'error' | 'neutro';

const SECCIONES: { id: Seccion; titulo: string; descripcion: string; icono: typeof Hash }[] = [
  { id: 'resumen', titulo: 'Resumen', descripcion: 'Estado general y lo que falta', icono: LayoutDashboard },
  { id: 'numero', titulo: 'Número de estación', descripcion: 'Identifica el equipo al etiquetar', icono: Hash },
  { id: 'impresora', titulo: 'Impresora', descripcion: 'Etiquetas y presintos', icono: Printer },
  { id: 'bascula', titulo: 'Báscula', descripcion: 'Puerto y lectura de peso', icono: Scale },
  { id: 'conexion', titulo: 'Conexión y equipo', descripcion: 'Servidor, red y ficha técnica', icono: Server },
  { id: 'planta', titulo: 'Estaciones de la planta', descripcion: 'Todos los equipos y pantallas', icono: Globe },
];

const TONO_PUNTO: Record<Tono, string> = {
  ok: 'bg-emerald-500',
  aviso: 'bg-amber-500',
  error: 'bg-red-500',
  neutro: 'bg-muted-foreground/40',
};

const TONO_TARJETA: Record<Tono, string> = {
  ok: 'border-emerald-200 bg-emerald-50/60',
  aviso: 'border-amber-200 bg-amber-50/70',
  error: 'border-red-200 bg-red-50/70',
  neutro: 'border-border bg-card',
};

/** Estado de la conexión con el servidor para la franja de arriba (ping liviano cada 15 s). */
function useServidor() {
  const [estado, setEstado] = useState<{ ok: boolean; ms: number } | null>(null);
  useEffect(() => {
    let vivo = true;
    const probar = async () => {
      if (document.visibilityState !== 'visible') return;
      const r = await probarServidor();
      if (vivo) setEstado({ ok: r.ok, ms: r.ms });
    };
    void probar();
    const timer = setInterval(() => void probar(), 15_000);
    return () => {
      vivo = false;
      clearInterval(timer);
    };
  }, []);
  return estado;
}

/** Impresora y báscula fijadas en el equipo (se releen al cambiar de sección y cada pocos segundos). */
function usePerifericos(seccion: Seccion) {
  const leer = useCallback(() => ({ impresora: getSavedPrinterName() ?? '', bascula: getSavedScalePort() ?? '' }), []);
  const [valor, setValor] = useState(leer);
  useEffect(() => {
    setValor(leer());
    const timer = setInterval(() => setValor(leer()), 3000);
    return () => clearInterval(timer);
  }, [seccion, leer]);
  return valor;
}

function Indicador({
  icono: Icono,
  titulo,
  valor,
  detalle,
  tono,
  activo,
  onClick,
}: {
  icono: typeof Hash;
  titulo: string;
  valor: string;
  detalle: string;
  tono: Tono;
  activo: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'group flex min-w-0 items-center gap-3 rounded-xl border p-3 text-left transition-all hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        TONO_TARJETA[tono],
        activo && 'ring-2 ring-primary',
      )}
    >
      <span className="relative flex size-11 shrink-0 items-center justify-center rounded-lg bg-background shadow-sm">
        <Icono className="size-5 text-foreground/80" />
        <span className={cn('absolute -right-0.5 -top-0.5 size-3 rounded-full ring-2 ring-background', TONO_PUNTO[tono])} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{titulo}</span>
        <span className="block truncate text-base font-semibold text-foreground" title={valor}>{valor}</span>
        <span className="block truncate text-xs text-muted-foreground" title={detalle}>{detalle}</span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
    </button>
  );
}

function EncabezadoSeccion({ seccion }: { seccion: Seccion }) {
  const s = SECCIONES.find((x) => x.id === seccion)!;
  const Icono = s.icono;
  return (
    <div className="flex items-center gap-3">
      <span className="flex size-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
        <Icono className="size-5" />
      </span>
      <div>
        <h2 className="text-xl font-semibold tracking-tight">{s.titulo}</h2>
        <p className="text-sm text-muted-foreground">{s.descripcion}</p>
      </div>
    </div>
  );
}

/**
 * Parámetros de la estación 2.0: franja de estado (número, impresora, báscula y servidor), menú de
 * secciones a la izquierda y solo la sección elegida a la derecha. Impresora y báscula se guardan
 * en el propio equipo y las usan todos los módulos; el número de estación es único en la planta.
 */
export function ParametrosEstacionPage({ autorizadoPor }: { autorizadoPor?: { fullName: string; documentId: string; token?: string } }) {
  const desktop = isDesktop();
  const {
    hostname,
    estacion: nombreEstacion,
    numeroEstacion,
    estaciones,
    errorRegistro,
    recargarEstaciones,
    asignarNumeroEstacion,
    quitarNumeroEstacion,
  } = useDevice();
  const estacion = nombreEstacion ?? hostname ?? 'Estación';

  // 0 = este equipo; otro número = ver la ficha de esa estación (solo lectura).
  const [vista, setVista] = useState(0);
  const remota = vista ? (estaciones.find((e) => e.numero === vista) ?? null) : null;
  const [seccion, setSeccion] = useState<Seccion>('resumen');
  const servidor = useServidor();
  const { impresora, bascula } = usePerifericos(seccion);

  // ---- Número de estación ----
  const [guardandoNumero, setGuardandoNumero] = useState(false);
  const [resNumero, setResNumero] = useState<Resultado>(null);
  const duenoDe = (n: number) => estaciones.find((e) => e.numero === n);
  const esMio = (n: number) => numeroEstacion === n;
  const firma = autorizadoPor ? `${autorizadoPor.fullName} · CC ${autorizadoPor.documentId}` : undefined;

  async function elegirNumero(n: number) {
    if (esMio(n) || guardandoNumero) return;
    setGuardandoNumero(true);
    setResNumero(null);
    try {
      await asignarNumeroEstacion(n, firma);
      setResNumero({ ok: true, texto: `Guardado. Este equipo es la estación ${n}: sus códigos de barras empiezan por ${n}.` });
    } catch (err) {
      setResNumero({ ok: false, texto: mensajeError(err) });
    } finally {
      setGuardandoNumero(false);
    }
  }

  async function quitarNumero() {
    setGuardandoNumero(true);
    setResNumero(null);
    try {
      await quitarNumeroEstacion();
      setResNumero({ ok: true, texto: 'Número quitado. Este equipo ya no etiqueta hasta que se le asigne otro.' });
    } catch (err) {
      setResNumero({ ok: false, texto: mensajeError(err) });
    } finally {
      setGuardandoNumero(false);
    }
  }

  // ---- Estado de cada parámetro (franja de arriba, menú y resumen) ----
  const tonoNumero: Tono = errorRegistro ? 'error' : numeroEstacion ? 'ok' : 'aviso';
  const tonoImpresora: Tono = !desktop ? 'neutro' : impresora ? 'ok' : 'aviso';
  const tonoBascula: Tono = !desktop ? 'neutro' : bascula ? 'ok' : 'neutro';
  const tonoServidor: Tono = !servidor ? 'neutro' : !servidor.ok ? 'error' : servidor.ms < 500 ? 'ok' : 'aviso';
  const pendientes: { texto: string; ayuda: string; seccion: Seccion; grave: boolean }[] = [
    ...(servidor && !servidor.ok ? [{ texto: 'No hay conexión con el servidor', ayuda: 'Revisa la red del equipo o la VPN.', seccion: 'conexion' as Seccion, grave: true }] : []),
    ...(!desktop ? [{ texto: 'Abierto desde el navegador', ayuda: 'La impresora, la báscula y el número solo se configuran en la app de escritorio de la estación.', seccion: 'resumen' as Seccion, grave: false }] : []),
    ...(desktop && !numeroEstacion ? [{ texto: 'Sin número de estación', ayuda: 'Sin número no puede etiquetar en Desposte ni Acondicionamiento.', seccion: 'numero' as Seccion, grave: false }] : []),
    ...(desktop && !impresora ? [{ texto: 'Sin impresora de etiquetas', ayuda: 'Los presintos y etiquetas se descargarán como archivo en vez de imprimirse.', seccion: 'impresora' as Seccion, grave: false }] : []),
  ];

  const contenido = () => {
    switch (seccion) {
      case 'resumen':
        return (
          <div className="space-y-5">
            <EstacionResumen autorizadoPor={autorizadoPor} />
            <Card className="p-5">
              <h3 className="mb-3 flex items-center gap-2 text-base font-semibold">
                {pendientes.length ? <AlertTriangle className="size-5 text-amber-600" /> : <CheckCircle2 className="size-5 text-emerald-600" />}
                {pendientes.length ? `Pendientes de este equipo (${pendientes.length})` : 'Este equipo está listo'}
              </h3>
              {pendientes.length ? (
                <ul className="divide-y divide-border rounded-lg border border-border">
                  {pendientes.map((p) => (
                    <li key={p.texto} className="flex items-center gap-3 px-4 py-3">
                      {p.grave ? <XCircle className="size-5 shrink-0 text-red-600" /> : <AlertTriangle className="size-5 shrink-0 text-amber-600" />}
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold">{p.texto}</p>
                        <p className="text-xs text-muted-foreground">{p.ayuda}</p>
                      </div>
                      {p.seccion !== 'resumen' && (
                        <Button size="sm" variant="outline" onClick={() => setSeccion(p.seccion)}>
                          Configurar <ChevronRight className="size-4" />
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">
                  Tiene número de estación, impresora y conexión con el servidor: puede etiquetar e imprimir sin problema.
                </p>
              )}
              <div className="mt-4 grid gap-2 sm:grid-cols-2">
                {SECCIONES.filter((s) => s.id !== 'resumen').map((s) => {
                  const Icono = s.icono;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => setSeccion(s.id)}
                      className="flex items-center gap-3 rounded-lg border border-border px-3 py-2.5 text-left transition-colors hover:bg-muted"
                    >
                      <Icono className="size-4 text-muted-foreground" />
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-medium">{s.titulo}</span>
                        <span className="block truncate text-xs text-muted-foreground">{s.descripcion}</span>
                      </span>
                      <ChevronRight className="size-4 text-muted-foreground" />
                    </button>
                  );
                })}
              </div>
            </Card>
          </div>
        );
      case 'numero':
        return (
          <Card className="space-y-4 p-5">
            <div className="flex items-start gap-3">
              <p className="flex-1 text-sm text-muted-foreground">
                Identifica la estación en Desposte y Acondicionamiento: va de primero en el código de barras de cada etiqueta
                y canastilla, y cada estación lleva su propia canastilla abierta. Es <strong>único en la planta</strong>: un
                número ocupado por otro equipo no se puede elegir. Solo hace falta en los equipos que etiquetan.
              </p>
              <Fijado valor={numeroEstacion ? String(numeroEstacion) : ''} vacio="Sin número" />
            </div>
            {!hostname ? (
              <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm font-medium text-amber-800">
                El número se asigna al nombre del equipo, así que solo se puede hacer desde la app de escritorio instalada
                en la estación.
              </div>
            ) : (
              <>
                <div className="grid grid-cols-3 gap-2 sm:grid-cols-5 lg:grid-cols-9">
                  {Array.from({ length: MAX_NUMERO_ESTACION }, (_, i) => i + 1).map((n) => {
                    const dueno = duenoDe(n);
                    const ocupado = !!dueno && !esMio(n);
                    return (
                      <button
                        key={n}
                        type="button"
                        onClick={() => void elegirNumero(n)}
                        disabled={ocupado || guardandoNumero}
                        aria-pressed={esMio(n)}
                        title={ocupado ? `Ocupado por ${dueno.equipo}` : undefined}
                        className={cn(
                          'flex h-20 flex-col items-center justify-center rounded-xl border-2 transition-colors',
                          esMio(n)
                            ? 'border-primary bg-primary text-primary-foreground shadow-sm'
                            : ocupado
                              ? 'cursor-not-allowed border-transparent bg-muted text-muted-foreground'
                              : 'border-dashed border-border bg-card hover:border-primary hover:bg-primary/5',
                        )}
                      >
                        <span className="text-2xl font-bold tabular-nums">{n}</span>
                        <span className="max-w-full truncate px-1 text-[10px] font-medium uppercase leading-tight">
                          {esMio(n) ? 'Este equipo' : ocupado ? dueno.equipo : 'Libre'}
                        </span>
                      </button>
                    );
                  })}
                </div>
                <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-muted-foreground">
                  <span className="flex items-center gap-1.5"><span className="size-3 rounded bg-primary" /> Este equipo</span>
                  <span className="flex items-center gap-1.5"><span className="size-3 rounded border-2 border-dashed border-border" /> Libre</span>
                  <span className="flex items-center gap-1.5"><span className="size-3 rounded bg-muted ring-1 ring-border" /> Ocupado por otro equipo</span>
                  <span className="ml-auto flex gap-2">
                    <Button variant="outline" size="sm" onClick={() => void recargarEstaciones()} disabled={guardandoNumero}>
                      <RefreshCw className="size-4" />
                      Actualizar
                    </Button>
                    {numeroEstacion > 0 && (
                      <Button variant="outline" size="sm" onClick={() => void quitarNumero()} disabled={guardandoNumero}>
                        Quitar número
                      </Button>
                    )}
                  </span>
                </div>
                {errorRegistro && (
                  <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm font-medium text-red-700">{errorRegistro}</div>
                )}
                {!numeroEstacion && !errorRegistro && (
                  <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm font-medium text-amber-800">
                    Sin número este equipo no puede etiquetar en Desposte ni Acondicionamiento (los demás módulos funcionan normal).
                  </div>
                )}
                <Estado resultado={resNumero} />
              </>
            )}
          </Card>
        );
      case 'impresora':
        return <ImpresoraCard estacion={estacion} />;
      case 'bascula':
        return <BasculaCard />;
      case 'conexion':
        return (
          <div className="space-y-5">
            <ConexionServidor />
            <InfoEquipo />
          </div>
        );
      case 'planta':
        return (
          <div className="space-y-5">
            <EstacionesPlanta onSeleccionar={setVista} />
            {autorizadoPor?.token && (
              <PantallasEnVivo estaciones={estaciones.filter((e) => e.equipo.toUpperCase() !== hostname?.toUpperCase())} onSeleccionar={setVista} />
            )}
          </div>
        );
    }
  };

  return (
    <PantallasProvider token={autorizadoPor?.token}>
      <div className="space-y-5">
        {/* Encabezado */}
        <div className="flex flex-wrap items-center gap-3">
          <span className="flex size-12 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-sm">
            <SlidersHorizontal className="size-6" />
          </span>
          <div className="min-w-0 flex-1">
            <h1 className="text-2xl font-semibold tracking-tight">Parámetros estación</h1>
            <p className="text-sm text-muted-foreground">Lo que se elige queda guardado en este equipo y aplica a todos los módulos.</p>
          </div>
          <BotonCopiarInforme />
        </div>

        <SelectorEstacion seleccion={vista} onChange={setVista} />

        {remota ? (
          <div className="space-y-5">
            <EstacionRemotaDetalle estacion={remota} />
            {autorizadoPor?.token && <PantallaDeEstacion estacion={remota} />}
            <EstacionesPlanta onSeleccionar={setVista} />
          </div>
        ) : (
          <>
            {!desktop && (
              <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-800">
                <MonitorSmartphone className="mt-0.5 size-4 shrink-0" />
                Estos parámetros solo se pueden configurar desde la app de escritorio instalada en la estación: el navegador no
                tiene acceso a las impresoras ni a los puertos COM del equipo.
              </div>
            )}

            {/* Franja de estado: cada indicador lleva a su sección */}
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <Indicador
                icono={Hash}
                titulo="Número de estación"
                valor={numeroEstacion ? `Estación ${numeroEstacion}` : 'Sin número'}
                detalle={errorRegistro ? 'Sin registro en el servidor' : numeroEstacion ? (nombreEstacion ?? hostname ?? '') : 'Necesario para etiquetar'}
                tono={tonoNumero}
                activo={seccion === 'numero'}
                onClick={() => setSeccion('numero')}
              />
              <Indicador
                icono={Printer}
                titulo="Impresora"
                valor={impresora || 'Sin configurar'}
                detalle={!desktop ? 'Solo en la app de escritorio' : impresora ? 'Fija en este equipo' : 'Se descargará como archivo'}
                tono={tonoImpresora}
                activo={seccion === 'impresora'}
                onClick={() => setSeccion('impresora')}
              />
              <Indicador
                icono={Scale}
                titulo="Báscula"
                valor={bascula || 'Automática'}
                detalle={!desktop ? 'Solo en la app de escritorio' : bascula ? 'Puerto fijo' : 'Busca el puerto al pesar'}
                tono={tonoBascula}
                activo={seccion === 'bascula'}
                onClick={() => setSeccion('bascula')}
              />
              <Indicador
                icono={Server}
                titulo="Servidor"
                valor={!servidor ? 'Probando…' : servidor.ok ? 'En línea' : 'Sin conexión'}
                detalle={!servidor ? 'Midiendo la conexión' : servidor.ok ? `Responde en ${servidor.ms} ms` : 'Revisa la red o la VPN'}
                tono={tonoServidor}
                activo={seccion === 'conexion'}
                onClick={() => setSeccion('conexion')}
              />
            </div>

            {/* Menú de secciones + contenido */}
            <div className="grid gap-5 lg:grid-cols-[240px_minmax(0,1fr)]">
              <nav className="lg:sticky lg:top-0 lg:self-start" aria-label="Secciones de parámetros">
                <ul className="flex gap-1 overflow-x-auto rounded-xl border border-border bg-card p-1.5 lg:flex-col lg:overflow-visible">
                  {SECCIONES.map((s) => {
                    const Icono = s.icono;
                    const tono: Tono | null =
                      s.id === 'numero' ? tonoNumero : s.id === 'impresora' ? tonoImpresora : s.id === 'bascula' ? tonoBascula : s.id === 'conexion' ? tonoServidor : null;
                    const activa = seccion === s.id;
                    return (
                      <li key={s.id} className="shrink-0">
                        <button
                          type="button"
                          onClick={() => setSeccion(s.id)}
                          aria-current={activa ? 'page' : undefined}
                          className={cn(
                            'flex w-full items-center gap-2.5 whitespace-nowrap rounded-lg px-3 py-2.5 text-left text-sm font-medium transition-colors',
                            activa ? 'bg-primary text-primary-foreground shadow-sm' : 'text-foreground/80 hover:bg-muted',
                          )}
                        >
                          <Icono className="size-4 shrink-0" />
                          <span className="flex-1">{s.titulo}</span>
                          {s.id === 'resumen' && pendientes.length > 0 && (
                            <span className={cn('rounded-full px-1.5 text-[11px] font-bold', activa ? 'bg-primary-foreground/20' : 'bg-amber-100 text-amber-800')}>
                              {pendientes.length}
                            </span>
                          )}
                          {tono && tono !== 'neutro' && <span className={cn('size-2 rounded-full', TONO_PUNTO[tono])} />}
                          {s.id === 'conexion' && !servidor && <LoaderCircle className="size-3 animate-spin opacity-60" />}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </nav>
              <section className="min-w-0 space-y-4">
                {(seccion === 'resumen' || seccion === 'numero') && <EncabezadoSeccion seccion={seccion} />}
                {contenido()}
              </section>
            </div>
          </>
        )}
      </div>
    </PantallasProvider>
  );
}
