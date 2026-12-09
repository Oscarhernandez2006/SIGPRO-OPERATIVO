import { Component, type ErrorInfo, type ReactNode } from 'react';
import { TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface Props {
  /** Cambiar la clave (p. ej. la ruta) reinicia el estado de error. */
  claveReinicio: string;
  children: ReactNode;
}

interface State {
  error: Error | null;
}

/**
 * Evita que un fallo de render en un módulo deje la app en blanco: muestra el
 * error con opción de reintentar o volver al inicio.
 */
export class ErrorModulo extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[SIGPRO] Error en módulo:', error, info.componentStack);
  }

  componentDidUpdate(prev: Props) {
    if (prev.claveReinicio !== this.props.claveReinicio && this.state.error) {
      this.setState({ error: null });
    }
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="flex h-full items-center justify-center p-6">
        <div className="flex max-w-xl flex-col items-center gap-4 rounded-2xl border border-destructive/30 bg-card px-10 py-12 text-center shadow-sm">
          <span className="flex size-16 items-center justify-center rounded-full bg-red-50 text-destructive">
            <TriangleAlert className="size-8" />
          </span>
          <h1 className="text-xl font-bold">Este módulo tuvo un error</h1>
          <p className="text-sm text-muted-foreground">
            La pantalla no se pudo mostrar. Intenta de nuevo o vuelve al inicio; si se repite, avisa a sistemas con este
            detalle:
          </p>
          <pre className="max-h-40 w-full overflow-auto rounded-lg bg-muted/60 p-3 text-left text-xs">
            {error.message}
          </pre>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => this.setState({ error: null })}>
              Reintentar
            </Button>
            <Button onClick={() => (window.location.href = '/')}>Ir al inicio</Button>
          </div>
        </div>
      </div>
    );
  }
}
