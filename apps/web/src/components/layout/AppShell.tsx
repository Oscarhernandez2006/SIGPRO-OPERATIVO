import { Activity, useEffect, useRef, useState, type ReactNode } from 'react';
import '@fontsource/montserrat/800.css';
import { Navigate, useLocation, useNavigate, useOutlet } from 'react-router-dom';
import { Home, LogOut, MonitorSmartphone, ScreenShare } from 'lucide-react';
import { cn } from '@/lib/utils';
import { fmtRustdeskId, setWindowMode } from '@/lib/device';
import logoSantaCruz from '@/assets/logo-santacruz.png';
import { useAuth } from '@/features/auth/auth-context';
import { useDevice } from '@/features/device/device-context';
import { AvisoActualizacion, useActualizacion } from '@/components/update/ActualizacionApp';
import { tieneModulo, moduloDeRuta, avisarSinPermiso } from '@/lib/permisos';
import { ROL_LABEL } from '@/lib/roles';
import { AvisoPermiso } from './AvisoPermiso';
import { ErrorModulo } from './ErrorModulo';
import { useModulosPermitidos } from './MenuModulos';

function initials(name: string) {
  return name
    .split(' ')
    .slice(0, 2)
    .map((n) => n[0]?.toUpperCase() ?? '')
    .join('');
}

export function AppShell() {
  const { user, logout } = useAuth();
  const { hostname, estacion: nombreEstacion, rustdesk, sincronizarRustdesk } = useDevice();
  const location = useLocation();
  const navigate = useNavigate();
  const area = user ? (ROL_LABEL[user.role] ?? user.role) : '';
  const estacion = nombreEstacion ?? hostname ?? 'Estación sin nombre';
  const { estado: actualizacion, version: versionApp } = useActualizacion();
  const rustdeskId = fmtRustdeskId(rustdesk?.id);

  // Con sesión abierta la estación aplica sola la configuración de soporte remoto del API
  // (y la vuelve a revisar cada media hora por si se rotó la contraseña).
  const userId = user?.id;
  useEffect(() => {
    if (!userId) return;
    const correr = () => void sincronizarRustdesk();
    correr();
    const timer = setInterval(correr, 30 * 60_000);
    return () => clearInterval(timer);
  }, [userId, sincronizarRustdesk]);

  const grupos = useModulosPermitidos();
  const modulos = grupos.flatMap((g) => g.items);
  const moduloActual = moduloDeRuta(location.pathname);
  const itemActual = modulos.find((i) => i.to === moduloActual) ?? null;
  const sinAcceso = !tieneModulo(user, moduloActual);
  const enInicio = location.pathname === '/';

  // Módulos visitados: quedan montados pero ocultos (Activity) y conservan lo que se estaba digitando.
  // Ocultos no corren efectos, así que no escuchan teclado, báscula ni recargas.
  const outlet = useOutlet();
  const abiertos = useRef(new Map<string, ReactNode>());
  const [, refrescar] = useState(0);
  if (moduloActual && outlet && !sinAcceso) abiertos.current.set(moduloActual, outlet);

  // La casita vuelve al inicio y descarta lo que había en los módulos.
  const irAlInicio = () => {
    abiertos.current.clear();
    refrescar((n) => n + 1);
    navigate('/');
  };

  // Inicio (tarjetas de módulos) en la ventana fija del login; dentro de un
  // módulo la ventana se maximiza para trabajar. La casita vuelve a la ventana.
  useEffect(() => {
    setWindowMode(enInicio ? 'login' : 'app');
  }, [enInicio]);

  useEffect(() => {
    if (sinAcceso && moduloActual) avisarSinPermiso({ modulo: moduloActual });
  }, [sinAcceso, moduloActual]);

  // Quien solo tiene un módulo entra directo a él.
  if (enInicio && modulos.length === 1) return <Navigate to={modulos[0].to} replace />;

  const Icono = itemActual?.icon;
  const barraBtn =
    'flex h-9 shrink-0 items-center gap-2 rounded-lg px-3 text-sm font-semibold transition-colors hover:bg-accent active:bg-accent sm:px-3.5';

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-background">
      <header className="flex h-12 shrink-0 items-center gap-1.5 border-b border-border bg-card px-2 text-foreground shadow-sm sm:h-14 sm:gap-2 sm:px-3">
        <div className="mr-1 flex shrink-0 items-center gap-2.5 sm:mr-3">
          <div className="brillo-diamante shrink-0 rounded-full">
            <img src={logoSantaCruz} alt="Agropecuaria Santa Cruz" className="size-9 object-contain sm:size-11" />
          </div>
          <span className="texto-diamante hidden font-['Montserrat'] text-2xl font-extrabold leading-none tracking-tight sm:inline lg:text-[1.65rem]">
            SIGPRO
          </span>
        </div>
        <button
          type="button"
          onClick={irAlInicio}
          aria-label="Inicio"
          title="Inicio (limpia los módulos abiertos)"
          className={cn(barraBtn, 'w-9 justify-center border border-border px-0 sm:px-0')}
        >
          <Home className="size-5 shrink-0" />
        </button>

        {Icono && (
          <div className="ml-1 flex min-w-0 items-center gap-2 border-l border-border pl-2 sm:ml-2 sm:gap-2.5 sm:pl-4">
            <Icono className="hidden size-5 shrink-0 text-muted-foreground sm:block" />
            <span className="truncate text-sm font-semibold sm:text-lg">{itemActual?.label}</span>
          </div>
        )}

        {/* ID de RustDesk, centrado en el espacio libre y grande para dictarlo a soporte. */}
        {rustdeskId && (
          <div
            className="mx-auto hidden h-9 items-center gap-2 rounded-lg border border-border bg-muted/60 px-3 sm:flex"
            title="ID de RustDesk de esta estación: dáselo a soporte para que entre de forma remota"
          >
            <ScreenShare className="size-5 shrink-0 text-muted-foreground" />
            <span className="font-mono text-lg font-bold tabular-nums tracking-wide lg:text-xl">{rustdeskId}</span>
          </div>
        )}

        <div className={cn('flex shrink-0 items-center gap-1.5 sm:gap-3', !rustdeskId && 'ml-auto')}>
          <div className="hidden max-w-60 lg:block">
            <AvisoActualizacion estado={actualizacion} />
          </div>
          <div className="hidden items-center gap-1.5 text-xs text-muted-foreground xl:flex" title="Equipo">
            <MonitorSmartphone className="size-3.5" />
            <span className="max-w-40 truncate">{estacion}</span>
            {versionApp && <span>· v{versionApp}</span>}
          </div>
          <div className="hidden items-center gap-2.5 sm:flex">
            <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold">
              {user ? initials(user.fullName) : '—'}
            </div>
            <div className="hidden min-w-0 leading-tight md:block">
              <p className="max-w-48 truncate text-sm font-medium">{user?.fullName ?? 'Usuario'}</p>
              <p className="truncate text-xs text-muted-foreground">{area}</p>
            </div>
          </div>
          <button type="button" onClick={logout} aria-label="Salir" className={cn(barraBtn, 'text-muted-foreground hover:text-foreground')}>
            <LogOut className="size-5" />
            <span className="hidden sm:inline">Salir</span>
          </button>
        </div>
      </header>

      <div className="relative flex flex-1 flex-col overflow-hidden">
        <main className={cn('scrollbar-app flex flex-1 flex-col overflow-y-auto px-3 py-4 sm:px-6 sm:py-5 alto-md:sm:py-3', enInicio && 'alto-sm:py-3')}>
          {/* flex-1 + min-h-0 (y no h-full): así las páginas pueden encoger y hacer scroll interno en sus tablas. */}
          <div className="app-contenido mx-auto flex min-h-0 w-full max-w-[1800px] flex-1 flex-col">
            {/* Entrar por URL a un módulo sin permiso lleva al inicio. */}
            {sinAcceso ? (
              <Navigate to="/" replace />
            ) : (
              <ErrorModulo claveReinicio={location.pathname}>
                {!moduloActual && outlet}
                {[...abiertos.current].map(([ruta, contenido]) => (
                  <Activity key={ruta} mode={ruta === moduloActual ? 'visible' : 'hidden'}>
                    {contenido}
                  </Activity>
                ))}
              </ErrorModulo>
            )}
          </div>
          {/* Espacio reservado cuando el teclado en pantalla está abierto. */}
          <div aria-hidden style={{ height: 'var(--osk-height, 0px)' }} />
        </main>
      </div>
      <AvisoPermiso />
    </div>
  );
}
