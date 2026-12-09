import { useEffect, useState } from 'react';
import { ArrowLeft, LoaderCircle, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Numpad } from '@/components/ui/numpad';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';

export interface Autorizacion {
  fullName: string;
  documentId: string;
  /** Token corto de supervisión (ver pantallas en vivo); lo entrega /auth/verify-modulo. */
  token?: string;
}

const MIN_CEDULA = 5;
const MAX_CEDULA = 15;
const MIN_PIN = 4;
const MAX_PIN = 12;

/**
 * Pide cédula + PIN de cualquier usuario activo con acceso al módulo indicado. Sirve para
 * autorizar pantallas que se abren sin sesión (Parámetros estación desde el ingreso).
 */
export function AutorizacionModuloDialog({
  open,
  modulo,
  titulo,
  descripcion,
  onClose,
  onAutorizado,
}: {
  open: boolean;
  modulo: string;
  titulo: string;
  descripcion: string;
  onClose: () => void;
  onAutorizado: (a: Autorizacion) => void;
}) {
  const [paso, setPaso] = useState<'cedula' | 'pin'>('cedula');
  const [cedula, setCedula] = useState('');
  const [pin, setPin] = useState('');
  const [nombre, setNombre] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  useEffect(() => {
    if (!open) {
      setPaso('cedula');
      setCedula('');
      setPin('');
      setNombre(null);
      setError(null);
    }
  }, [open]);

  async function continuar() {
    setOcupado(true);
    setError(null);
    try {
      const { data } = await api.post<{ exists: boolean; fullName: string | null }>('/auth/check-cedula', {
        documentId: cedula,
      });
      if (!data.exists) {
        setError('Esta cédula no está registrada en el sistema.');
        return;
      }
      setNombre(data.fullName);
      setPaso('pin');
    } catch {
      setError('No se pudo validar la cédula. Revisa la conexión con el servidor.');
    } finally {
      setOcupado(false);
    }
  }

  async function verificar() {
    setOcupado(true);
    setError(null);
    try {
      const { data } = await api.post<{ ok: boolean; fullName: string; documentId: string; token?: string }>('/auth/verify-modulo', {
        documentId: cedula,
        pin,
        modulo,
      });
      onAutorizado({ fullName: data.fullName, documentId: data.documentId, token: data.token });
    } catch (err) {
      const m = (err as { response?: { data?: { message?: string | string[] } } })?.response?.data?.message;
      setError(Array.isArray(m) ? m.join(' · ') : (m ?? 'No se pudo verificar el PIN.'));
      setPin('');
    } finally {
      setOcupado(false);
    }
  }

  function digito(d: string) {
    setError(null);
    if (paso === 'cedula') {
      if (cedula.length < MAX_CEDULA) setCedula((v) => v + d);
    } else if (pin.length < MAX_PIN) setPin((v) => v + d);
  }
  function borrar() {
    setError(null);
    if (paso === 'cedula') setCedula((v) => v.slice(0, -1));
    else setPin((v) => v.slice(0, -1));
  }
  function vaciar() {
    setError(null);
    if (paso === 'cedula') setCedula('');
    else setPin('');
  }

  // Teclado físico: dígitos, Backspace y Enter.
  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (ocupado || e.ctrlKey || e.metaKey) return;
      if (e.key >= '0' && e.key <= '9') {
        e.preventDefault();
        digito(e.key);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        borrar();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (paso === 'cedula' && cedula.length >= MIN_CEDULA) void continuar();
        else if (paso === 'pin' && pin.length >= MIN_PIN) void verificar();
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, paso, cedula, pin, ocupado]);

  const listo = paso === 'cedula' ? cedula.length >= MIN_CEDULA : pin.length >= MIN_PIN;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={titulo}
      description={descripcion}
      className="max-w-md sm:mt-3"
      scrollInterno
    >
      <div className="flex flex-col gap-3">
        <div className="flex items-center gap-2 rounded-lg bg-muted/60 px-3 py-2 text-sm">
          <ShieldCheck className="size-4 shrink-0 text-primary" />
          <span className="text-muted-foreground">
            Permiso requerido: <span className="font-semibold text-foreground">Parámetros estación</span>
          </span>
        </div>

        {paso === 'pin' && (
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="truncate font-semibold leading-tight">{nombre ?? `Cédula ${cedula}`}</p>
              <p className="text-sm text-muted-foreground">Ingresa tu PIN</p>
            </div>
            <Button
              variant="ghost"
              size="sm"
              disabled={ocupado}
              onClick={() => {
                setPaso('cedula');
                setPin('');
                setNombre(null);
                setError(null);
              }}
            >
              <ArrowLeft className="size-4" /> Cambiar cédula
            </Button>
          </div>
        )}

        {paso === 'cedula' ? (
          <div className="flex h-14 items-center justify-center rounded-xl border border-border bg-card px-3 text-2xl font-semibold tracking-[0.15em] tabular-nums">
            {cedula || <span className="text-lg tracking-normal text-muted-foreground/60">Número de cédula</span>}
          </div>
        ) : (
          <div className="flex h-14 items-center justify-center gap-3">
            {Array.from({ length: Math.max(pin.length, MIN_PIN) }).map((_, i) => (
              <span
                key={i}
                className={cn('size-4 rounded-full border-2', i < pin.length ? 'border-primary bg-primary' : 'border-border')}
              />
            ))}
          </div>
        )}

        {error && (
          <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-center text-sm font-medium text-red-700">
            {error}
          </p>
        )}

        <Numpad onDigit={digito} onBackspace={borrar} onClear={vaciar} disabled={ocupado} compacto />

        <Button
          size="lg"
          className="h-12 w-full"
          disabled={!listo || ocupado}
          onClick={() => (paso === 'cedula' ? void continuar() : void verificar())}
        >
          {ocupado ? <LoaderCircle className="size-5 animate-spin" /> : paso === 'cedula' ? 'Continuar' : 'Autorizar'}
        </Button>
      </div>
    </Dialog>
  );
}
