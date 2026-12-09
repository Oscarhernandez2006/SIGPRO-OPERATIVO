import { useState } from 'react';
import { Hash, RefreshCw, SlidersHorizontal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { MAX_NUMERO_ESTACION, useDevice } from '@/features/device/device-context';
import { isDesktop } from '@/lib/device';
import { cn } from '@/lib/utils';
import { BotonCopiarInforme, ConexionServidor, EstacionesPlanta, EstacionRemotaDetalle, EstacionResumen, InfoEquipo, SelectorEstacion } from './EstacionInfo';
import { BasculaCard, Estado, Fijado, ImpresoraCard, type Resultado } from './PerifericosEstacion';
import { PantallasProvider } from '@/features/pantalla/PantallasProvider';
import { PantallaDeEstacion, PantallasEnVivo } from '@/features/pantalla/PantallasEnVivo';

function mensajeError(err: unknown) {
  const m = (err as { response?: { data?: { message?: string | string[] } }; message?: string })?.response?.data
    ?.message;
  if (Array.isArray(m)) return m.join(' · ');
  return m ?? (err as Error)?.message ?? 'No se pudo guardar.';
}

/**
 * Parámetros de la estación: número de estación (registro único por planta), impresora de
 * etiquetas, báscula y diagnóstico del equipo. Impresora y báscula se guardan en el propio
 * equipo y los usan todos los módulos.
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

  return (
    <PantallasProvider token={autorizadoPor?.token}>
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <SlidersHorizontal className="size-9 text-foreground" />
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-semibold tracking-tight">Parámetros estación</h1>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Número de estación, impresora y báscula de este equipo, y su estado para revisar cualquier novedad. Lo que
            se elige queda guardado en el equipo y aplica a todos los módulos.
          </p>
        </div>
        <BotonCopiarInforme />
      </div>

      <SelectorEstacion seleccion={vista} onChange={setVista} />

      {remota ? (
        <>
          <EstacionRemotaDetalle estacion={remota} />
          {autorizadoPor?.token && <PantallaDeEstacion estacion={remota} />}
          <EstacionesPlanta onSeleccionar={setVista} />
        </>
      ) : (
        <>
      {!desktop && (
        <div className="rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-800">
          Estos parámetros solo se pueden configurar desde la app de escritorio instalada en la estación: el navegador
          no tiene acceso a las impresoras ni a los puertos COM del equipo.
        </div>
      )}

      <EstacionResumen autorizadoPor={autorizadoPor} />

      <div className="grid gap-6 xl:grid-cols-2">
        <ConexionServidor />
        {/* Número de estación */}
        <Card className="space-y-4 p-5">
        <div className="flex items-center gap-2">
          <Hash className="size-5" />
          <h2 className="text-lg font-semibold">Número de estación</h2>
          <Fijado valor={numeroEstacion ? String(numeroEstacion) : ''} vacio="Sin número" />
        </div>
        <p className="text-sm text-muted-foreground">
          Identifica la estación en Desposte y Acondicionamiento: va de primero en el código de barras de cada etiqueta
          y canastilla, y cada estación lleva su propia canastilla abierta. Es <strong>único en la planta</strong>: un
          número ocupado por otro equipo no se puede elegir. Solo hace falta en los equipos que etiquetan.
        </p>
        {!hostname ? (
          <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm font-medium text-amber-800">
            El número se asigna al nombre del equipo, así que solo se puede hacer desde la app de escritorio instalada
            en la estación.
          </div>
        ) : (
          <>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-9">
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
                      'flex h-16 flex-col items-center justify-center rounded-lg border transition-colors',
                      esMio(n)
                        ? 'border-primary bg-primary text-primary-foreground shadow-sm'
                        : ocupado
                          ? 'cursor-not-allowed border-border bg-muted text-muted-foreground'
                          : 'border-border bg-card hover:bg-muted',
                    )}
                  >
                    <span className="text-xl font-bold tabular-nums">{n}</span>
                    <span className="max-w-full truncate px-1 text-[10px] font-medium uppercase leading-tight">
                      {esMio(n) ? 'Este equipo' : ocupado ? dueno.equipo : 'Libre'}
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <span className="text-muted-foreground">
                Estación:{' '}
                <span className="font-semibold text-foreground">{numeroEstacion ? nombreEstacion : '—'}</span>
              </span>
              <Button variant="outline" size="sm" onClick={() => void recargarEstaciones()} disabled={guardandoNumero}>
                <RefreshCw className="size-4" />
                Actualizar
              </Button>
              {numeroEstacion > 0 && (
                <Button variant="outline" size="sm" onClick={() => void quitarNumero()} disabled={guardandoNumero}>
                  Quitar número
                </Button>
              )}
            </div>
            {errorRegistro && (
              <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm font-medium text-red-700">
                {errorRegistro}
              </div>
            )}
            {!numeroEstacion && !errorRegistro && (
              <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm font-medium text-amber-800">
                Sin número este equipo no puede etiquetar en Desposte ni Acondicionamiento (los demás módulos funcionan
                normal).
              </div>
            )}
            <Estado resultado={resNumero} />
          </>
        )}
      </Card>
      </div>

      <InfoEquipo />

      <div className="grid gap-6 xl:grid-cols-2">
        <ImpresoraCard estacion={estacion} />
        <BasculaCard />
      </div>

      {autorizadoPor?.token && <PantallasEnVivo estaciones={estaciones.filter((e) => e.equipo.toUpperCase() !== hostname?.toUpperCase())} onSeleccionar={setVista} />}

      <EstacionesPlanta onSeleccionar={setVista} />
        </>
      )}
    </div>
    </PantallasProvider>
  );
}

