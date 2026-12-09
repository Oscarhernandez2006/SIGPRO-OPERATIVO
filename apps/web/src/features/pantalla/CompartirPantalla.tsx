import { Eye } from 'lucide-react';
import { useDevice } from '@/features/device/device-context';
import { useCompartirPantalla, useQuienMeVe } from './compartir-pantalla';

/**
 * Se monta una vez en la app: deja la estación lista para transmitir su pantalla a los
 * supervisores autorizados y muestra un aviso visible mientras alguien la esté viendo.
 */
export function CompartirPantalla() {
  const { hostname } = useDevice();
  useCompartirPantalla(hostname);
  const viendo = useQuienMeVe();
  if (viendo.length === 0) return null;
  return (
    <div
      role="status"
      className="pointer-events-none fixed bottom-3 right-3 z-[70] flex items-center gap-2 rounded-full border border-red-300 bg-red-600 px-3 py-1.5 text-xs font-semibold text-white shadow-lg"
    >
      <span className="relative flex size-2"><span className="absolute inline-flex size-full animate-ping rounded-full bg-white opacity-75" /><span className="relative inline-flex size-2 rounded-full bg-white" /></span>
      <Eye className="size-3.5" />
      Pantalla compartida con {viendo.length === 1 ? viendo[0] : `${viendo.length} supervisores`}
    </div>
  );
}
