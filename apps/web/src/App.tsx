import { useEffect } from 'react';
import {
  createBrowserRouter,
  createHashRouter,
  Navigate,
  RouterProvider,
} from 'react-router-dom';
import { LoaderCircle, LogOut, ShieldOff } from 'lucide-react';
import { setWindowMode } from './lib/device';
import { tieneModulo } from './lib/permisos';
import { Button } from './components/ui/button';
import { AppShell } from './components/layout/AppShell';
import { navGroups } from './components/layout/nav-config';
import { KeyboardProvider } from './components/keyboard/keyboard-context';
import { OnScreenKeyboard } from './components/keyboard/OnScreenKeyboard';
import { AuthProvider, useAuth } from './features/auth/auth-context';
import { LoginPage } from './features/auth/LoginPage';
import { WelcomeScreen } from './features/auth/WelcomeScreen';
import { DeviceProvider } from './features/device/device-context';
import { CompartirPantalla } from './features/pantalla/CompartirPantalla';
import { DashboardPage } from './pages/DashboardPage';
import { PesoEnCamionPage } from './features/peso-en-camion/PesoEnCamionPage';
import { PesoEnPiePage } from './features/peso-en-pie/PesoEnPiePage';
import { SacrificioPage } from './features/sacrificio/SacrificioPage';
import { PielesPage } from './features/pieles/PielesPage';
import { CanalCalientePage } from './features/canal-caliente/CanalCalientePage';
import { RotuladoDespostePage } from './features/rotulado/RotuladoDespostePage';
import { RotuladoAcondicionamientoPage } from './features/rotulado/RotuladoAcondicionamientoPage';
import { CanalFriaPage } from './features/canal-fria/CanalFriaPage';
import { TrasladoInyectadoPage, TrasladoPorcionadoPage } from './features/traslado/TrasladoPage';
import { DespachoLogisticaPage } from './features/logistica/DespachoLogisticaPage';

// La app de escritorio empaquetada carga index.html desde file://, donde las
// rutas del navegador no funcionan; ahí se usa enrutado por hash (#/ruta).
const createRouter =
  window.location.protocol === 'file:' ? createHashRouter : createBrowserRouter;

// Rutas base del operativo de estaciones. Cada módulo de proceso que se migre
// desde PLANTA agrega aquí su ruta y su entrada en components/layout/nav-config.tsx.
// Configuración (parámetros, usuarios, permisos) vive en el administrativo.
const router = createRouter([
  {
    path: '/',
    element: <AppShell />,
    children: [
      { index: true, element: <DashboardPage /> },
      // Beneficio
      { path: 'peso-en-camion', element: <PesoEnCamionPage /> },
      { path: 'peso-en-pie', element: <PesoEnPiePage /> },
      { path: 'sacrificio', element: <SacrificioPage /> },
      { path: 'pieles', element: <PielesPage /> },
      { path: 'canal-caliente', element: <CanalCalientePage /> },
      // Desposte
      { path: 'rotulado-desposte', element: <RotuladoDespostePage /> },
      { path: 'rotulado-acondicionamiento', element: <RotuladoAcondicionamientoPage /> },
      // Logística
      { path: 'canal-fria', element: <CanalFriaPage /> },
      { path: 'traslado', element: <TrasladoPorcionadoPage /> },
      { path: 'traslado-inyectado', element: <TrasladoInyectadoPage /> },
      { path: 'despacho-caliente', element: <DespachoLogisticaPage key="caliente" tipo="caliente" /> },
      { path: 'despacho-frio', element: <DespachoLogisticaPage key="frio" tipo="frio" /> },
      { path: 'despacho-posta', element: <DespachoLogisticaPage key="posta" tipo="posta" /> },
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
]);

function Splash() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background">
      <LoaderCircle className="size-8 animate-spin text-muted-foreground" />
    </div>
  );
}

function SinModulos() {
  const { user, logout } = useAuth();
  return (
    <div className="flex min-h-screen items-center justify-center bg-muted/40 p-6">
      <div className="w-full max-w-md space-y-4 rounded-2xl border border-border bg-card p-6 text-center shadow-xl">
        <ShieldOff className="mx-auto size-12 text-amber-500" />
        <h1 className="text-xl font-semibold">Sin acceso al operativo</h1>
        <p className="text-sm text-muted-foreground">
          {user?.fullName}, tu usuario no tiene permiso a ningún módulo del operativo de estaciones. Pide en
          Administrativo → Permisos que te asignen los módulos de tu puesto.
        </p>
        <Button className="h-12 w-full" onClick={logout}>
          <LogOut className="size-4" />
          Volver al ingreso
        </Button>
      </div>
    </div>
  );
}

function Gate() {
  const { user, loading, showWelcome, dismissWelcome } = useAuth();
  // Sin sesión la ventana vuelve al tamaño fijo del login. Con sesión la maneja
  // AppShell según la ruta: inicio en ventana fija, módulos maximizados.
  useEffect(() => {
    if (loading || user) return;
    setWindowMode('login');
  }, [user, loading]);
  if (loading) return <Splash />;
  if (!user) return <LoginPage />;
  // Solo entra quien tenga al menos un módulo operativo (el API ya lo exige al iniciar sesión;
  // esto cubre a quien le quiten los permisos con la sesión abierta).
  if (!navGroups.some((g) => g.items.some((i) => tieneModulo(user, i.to)))) return <SinModulos />;
  if (showWelcome) return <WelcomeScreen onDone={dismissWelcome} />;
  return <RouterProvider router={router} />;
}

export function App() {
  return (
    <DeviceProvider>
      <AuthProvider>
        <KeyboardProvider>
          <Gate />
          <OnScreenKeyboard />
          <CompartirPantalla />
        </KeyboardProvider>
      </AuthProvider>
    </DeviceProvider>
  );
}
