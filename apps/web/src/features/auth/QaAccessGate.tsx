import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { LoaderCircle, LockKeyhole } from 'lucide-react';
import { Button } from '@/components/ui/button';

export function QaAccessGate({ children }: { children: ReactNode }) {
  const [connected, setConnected] = useState(window.location.protocol !== 'file:');
  const [loading, setLoading] = useState(!connected);
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);

  async function connect(value?: string) {
    setLoading(true);
    setError(null);
    try {
      if (!window.frigoDesktop?.connectQa) throw new Error('No está disponible el acceso seguro de QA.');
      const result = await window.frigoDesktop.connectQa(value);
      if (result.ok) {
        setPassword('');
        setConnected(true);
      } else {
        setError(result.error ?? null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo conectar con QA.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!connected) void connect();
    // Solo se intenta recuperar la clave guardada al iniciar.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (connected) return children;

  function submit(event: FormEvent) {
    event.preventDefault();
    if (password) void connect(password);
  }

  return (
    <div className="flex min-h-dvh items-center justify-center bg-muted/40 p-6">
      <form onSubmit={submit} className="w-full max-w-md space-y-4 rounded-2xl border bg-card p-6 shadow-xl">
        <LockKeyhole className="size-8 text-primary" />
        <h1 className="text-xl font-bold">Conectar a Operativo QA</h1>
        <p className="text-sm text-muted-foreground">
          Ingresa la clave de acceso QA. Se guardará cifrada en este equipo.
        </p>
        <label className="block text-sm font-medium" htmlFor="qa-password">Clave de acceso QA</label>
        <input
          id="qa-password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          className="h-11 w-full rounded-md border bg-background px-3"
          disabled={loading}
        />
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <Button type="submit" className="w-full" disabled={loading || !password}>
          {loading && <LoaderCircle className="size-4 animate-spin" />}
          Conectar
        </Button>
        {error && !password && (
          <Button type="button" variant="outline" className="w-full" disabled={loading} onClick={() => void connect()}>
            Reintentar con la clave guardada
          </Button>
        )}
      </form>
    </div>
  );
}
