import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Check, LoaderCircle, Minus, Plus, Save, Search, ShieldCheck, UserRound } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { navGroups, type NavItem } from '@/components/layout/nav-config';
import { useAuth } from '@/features/auth/auth-context';
import { ACCIONES_MODULO, accionDenegada, MODULO_PERMISOS, type Accion } from '@/lib/permisos';
import { cn } from '@/lib/utils';
import { useGuardarPermisos, useUsuariosPermisos, type UsuarioPermisos } from './permisos-api';

const TOTAL_MODULOS = navGroups.reduce((n, g) => n + g.items.length, 0);
const todasLasClaves = [
  ...navGroups.map((g) => g.title),
  ...navGroups.flatMap((g) => g.items.filter((i) => ACCIONES_MODULO[i.to]).map((i) => i.to)),
];

function resumen(u: UsuarioPermisos) {
  if (u.accesoTotal) return { texto: 'Acceso total', tono: 'success' as const };
  const rutas = u.modulos.filter((m) => !m.startsWith('-')).length;
  if (!rutas) return { texto: 'Sin módulos', tono: 'neutral' as const };
  return { texto: `${rutas} de ${TOTAL_MODULOS} módulos`, tono: 'info' as const };
}

/**
 * Configuración → Permisos: qué módulos del menú ve cada usuario. No depende
 * del rol: un módulo no permitido no aparece en el menú y no se puede abrir.
 */
export function PermisosPage() {
  const { user, refreshUser } = useAuth();
  const usuarios = useUsuariosPermisos();
  const guardar = useGuardarPermisos();
  const [busqueda, setBusqueda] = useState('');
  const [params] = useSearchParams();
  const [seleccionId, setSeleccionId] = useState<string | null>(params.get('usuario'));
  const [accesoTotal, setAccesoTotal] = useState(false);
  const [autorizador, setAutorizador] = useState(false);
  const [modulos, setModulos] = useState<Set<string>>(new Set());
  // Por defecto se ven los grupos abiertos y los módulos cerrados.
  const [abiertos, setAbiertos] = useState<Set<string>>(() => new Set(navGroups.map((g) => g.title)));
  const [aviso, setAviso] = useState<{ ok: boolean; texto: string } | null>(null);

  const lista = usuarios.data ?? [];
  const seleccionado = lista.find((u) => u.id === seleccionId) ?? null;
  const q = busqueda.trim().toLowerCase();
  const filtrados = useMemo(
    () =>
      lista.filter(
        (u) => !q || u.fullName.toLowerCase().includes(q) || (u.documentId ?? '').includes(q),
      ),
    [lista, q],
  );

  // Al elegir otro usuario se cargan sus permisos guardados.
  useEffect(() => {
    if (!seleccionado) return;
    setAccesoTotal(seleccionado.accesoTotal);
    setAutorizador(seleccionado.autorizador);
    setModulos(new Set(seleccionado.modulos));
    setAviso(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seleccionado?.id]);

  const cambios =
    !!seleccionado &&
    (accesoTotal !== seleccionado.accesoTotal ||
      autorizador !== seleccionado.autorizador ||
      modulos.size !== seleccionado.modulos.length ||
      seleccionado.modulos.some((m) => !modulos.has(m)));

  function alternarAbierto(clave: string) {
    setAbiertos((prev) => {
      const s = new Set(prev);
      if (s.has(clave)) s.delete(clave);
      else s.add(clave);
      return s;
    });
  }

  async function onGuardar() {
    if (!seleccionado) return;
    setAviso(null);
    try {
      await guardar.mutateAsync({ id: seleccionado.id, accesoTotal, modulos: [...modulos], autorizador });
      setAviso({ ok: true, texto: `Permisos de ${seleccionado.fullName} guardados.` });
      // Si son los propios permisos, el menú se actualiza de inmediato.
      if (seleccionado.id === user?.id) await refreshUser();
    } catch (error) {
      const msg = (error as { response?: { data?: { message?: string | string[] } } }).response?.data?.message;
      setAviso({ ok: false, texto: (Array.isArray(msg) ? msg.join(' ') : msg) || 'No se pudieron guardar los permisos.' });
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <ShieldCheck className="size-9 text-foreground" />
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Permisos</h1>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Módulos que puede ver cada usuario y las acciones que puede hacer en cada uno, sin importar su rol.
          </p>
        </div>
      </div>

      {usuarios.isError ? (
        <Card className="p-6 text-sm text-red-700">No se pudo cargar la lista de usuarios.</Card>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[minmax(260px,340px)_1fr]">
          {/* Usuarios */}
          <Card className="flex max-h-[24rem] flex-col overflow-hidden lg:max-h-[calc(100dvh-12rem)]">
            <div className="border-b border-border p-3">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  className="h-9 pl-8"
                  value={busqueda}
                  onChange={(e) => setBusqueda(e.target.value)}
                  placeholder="Buscar por nombre o cédula…"
                  aria-label="Buscar usuario"
                />
              </div>
            </div>
            <ul className="scrollbar-app min-h-0 flex-1 divide-y divide-border overflow-auto">
              {usuarios.isLoading ? (
                <li className="flex items-center justify-center gap-2 p-6 text-sm text-muted-foreground">
                  <LoaderCircle className="size-4 animate-spin" /> Cargando…
                </li>
              ) : filtrados.length === 0 ? (
                <li className="p-6 text-center text-sm text-muted-foreground">Ningún usuario coincide.</li>
              ) : (
                filtrados.map((u) => {
                  const r = resumen(u);
                  return (
                    <li key={u.id}>
                      <button
                        type="button"
                        onClick={() => setSeleccionId(u.id)}
                        className={cn(
                          'flex w-full items-center gap-3 px-3 py-2.5 text-left transition-colors hover:bg-muted/50',
                          u.id === seleccionId && 'bg-muted',
                        )}
                      >
                        <UserRound className="size-5 shrink-0 text-muted-foreground" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium">
                            {u.fullName}
                            {u.id === user?.id && <span className="text-muted-foreground"> (tú)</span>}
                          </span>
                          <span className="block text-xs text-muted-foreground">
                            C.C. {u.documentId ?? '—'}
                            {!u.active && ' · Inactivo'}
                          </span>
                        </span>
                        <Badge tone={r.tono}>{r.texto}</Badge>
                      </button>
                    </li>
                  );
                })
              )}
            </ul>
          </Card>

          {/* Módulos del usuario elegido */}
          {!seleccionado ? (
            <Card className="flex min-h-60 items-center justify-center p-8 text-center text-sm text-muted-foreground">
              Selecciona un usuario para ver y cambiar sus módulos.
            </Card>
          ) : (
            <Card className="space-y-5 p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold">{seleccionado.fullName}</h2>
                  <p className="text-sm text-muted-foreground">C.C. {seleccionado.documentId ?? '—'}</p>
                </div>
                <Button onClick={onGuardar} disabled={!cambios || guardar.isPending}>
                  {guardar.isPending ? <LoaderCircle className="size-4 animate-spin" /> : <Save className="size-4" />}
                  Guardar permisos
                </Button>
              </div>

              {aviso && (
                <p
                  className={cn(
                    'rounded-md border px-3 py-2 text-sm font-medium',
                    aviso.ok ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-red-200 bg-red-50 text-red-700',
                  )}
                >
                  {aviso.texto}
                </p>
              )}

              <label className="flex cursor-pointer items-start gap-3 rounded-md border border-border bg-muted/30 p-3">
                <input
                  type="checkbox"
                  className="mt-0.5 size-5 accent-emerald-600"
                  checked={accesoTotal}
                  onChange={(e) => setAccesoTotal(e.target.checked)}
                />
                <span>
                  <span className="block text-sm font-semibold">Acceso total</span>
                  <span className="block text-xs text-muted-foreground">
                    Ve todos los módulos, incluidos los que se agreguen en el futuro.
                  </span>
                </span>
              </label>

              <label className="flex cursor-pointer items-start gap-3 rounded-md border border-amber-200 bg-amber-50/60 p-3">
                <input
                  type="checkbox"
                  className="mt-0.5 size-5 accent-amber-600"
                  checked={autorizador}
                  onChange={(e) => setAutorizador(e.target.checked)}
                />
                <span>
                  <span className="block text-sm font-semibold">Autorizador de operaciones</span>
                  <span className="block text-xs text-muted-foreground">
                    Puede autorizar acciones sensibles (cerrar órdenes, deshacer registros) ingresando su cédula y PIN
                    como código de autorización, sin importar su rol.
                  </span>
                </span>
              </label>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-muted-foreground">
                  Marca el módulo para que lo vea; despliega <b>+</b> para quitarle acciones puntuales (editar,
                  eliminar, cerrar…).
                </p>
                <div className="flex gap-1">
                  <Button variant="outline" size="sm" onClick={() => setAbiertos(new Set(todasLasClaves))}>
                    Expandir todo
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => setAbiertos(new Set())}>
                    Contraer todo
                  </Button>
                </div>
              </div>

              <ArbolPermisos
                modulos={modulos}
                accesoTotal={accesoTotal}
                abiertos={abiertos}
                onAlternarAbierto={alternarAbierto}
                onCambiar={setModulos}
                avisoPropio={seleccionado.id === user?.id}
              />

              {!cambios && (
                <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Check className="size-3.5" /> Sin cambios pendientes.
                </p>
              )}
            </Card>
          )}
        </div>
      )}
    </div>
  );
}

type Estado = 'si' | 'no' | 'parcial';

/** Casilla con estado intermedio (algunos hijos marcados), como en un árbol de permisos clásico. */
function Casilla({ estado, onChange, label }: { estado: Estado; onChange: () => void; label: string }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = estado === 'parcial';
  }, [estado]);
  return (
    <input
      ref={ref}
      type="checkbox"
      aria-label={label}
      className="size-4 shrink-0 cursor-pointer accent-emerald-600"
      checked={estado === 'si'}
      onChange={onChange}
    />
  );
}

/** Cuadrito +/− para desplegar o recoger una rama (o un hueco del mismo ancho si no tiene hijos). */
function Expansor({ abierto, onClick, visible = true }: { abierto: boolean; onClick: () => void; visible?: boolean }) {
  if (!visible) return <span className="size-3.5 shrink-0" />;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={abierto ? 'Recoger' : 'Desplegar'}
      className="grid size-3.5 shrink-0 place-items-center rounded-[2px] border border-slate-400 bg-card text-slate-600 hover:border-primary hover:text-primary"
    >
      {abierto ? <Minus className="size-2.5" strokeWidth={3} /> : <Plus className="size-2.5" strokeWidth={3} />}
    </button>
  );
}

/** Conector punteado horizontal de cada fila hija hacia la línea vertical de su rama. */
const conector = 'relative before:absolute before:-left-3 before:top-1/2 before:w-2.5 before:border-t before:border-dotted before:border-slate-400';
const rama = 'ml-[6px] border-l border-dotted border-slate-400 pl-3';

function ArbolPermisos({
  modulos,
  accesoTotal,
  abiertos,
  onAlternarAbierto,
  onCambiar,
  avisoPropio,
}: {
  modulos: Set<string>;
  accesoTotal: boolean;
  abiertos: Set<string>;
  onAlternarAbierto: (clave: string) => void;
  onCambiar: (s: Set<string>) => void;
  avisoPropio: boolean;
}) {
  const acciones = (ruta: string) => ACCIONES_MODULO[ruta] ?? [];
  const accionActiva = (ruta: string, a: Accion) =>
    accesoTotal || (modulos.has(ruta) && !modulos.has(accionDenegada(ruta, a)));

  function estadoModulo(ruta: string): Estado {
    if (accesoTotal) return 'si';
    if (!modulos.has(ruta)) return 'no';
    return acciones(ruta).some((a) => modulos.has(accionDenegada(ruta, a.accion))) ? 'parcial' : 'si';
  }

  function estadoGrupo(items: NavItem[]): Estado {
    const estados = items.map((i) => estadoModulo(i.to));
    if (estados.every((e) => e === 'si')) return 'si';
    if (estados.every((e) => e === 'no')) return 'no';
    return 'parcial';
  }

  const quitarDenegadas = (s: Set<string>, ruta: string) =>
    acciones(ruta).forEach((a) => s.delete(accionDenegada(ruta, a.accion)));

  /** Marcar un módulo da todas sus acciones; desmarcarlo quita el módulo completo. */
  function fijarModulo(s: Set<string>, ruta: string, dar: boolean) {
    quitarDenegadas(s, ruta);
    if (dar) s.add(ruta);
    else s.delete(ruta);
  }

  function alternarModulo(ruta: string) {
    const s = new Set(modulos);
    fijarModulo(s, ruta, estadoModulo(ruta) !== 'si');
    onCambiar(s);
  }

  function alternarGrupo(items: NavItem[]) {
    const s = new Set(modulos);
    const dar = estadoGrupo(items) !== 'si';
    items.forEach((i) => fijarModulo(s, i.to, dar));
    onCambiar(s);
  }

  function alternarAccion(ruta: string, accion: Accion) {
    const s = new Set(modulos);
    if (!s.has(ruta)) {
      // Marcar una acción de un módulo sin permiso da el módulo solo con esa acción.
      s.add(ruta);
      acciones(ruta).forEach((a) => a.accion !== accion && s.add(accionDenegada(ruta, a.accion)));
    } else {
      const clave = accionDenegada(ruta, accion);
      if (s.has(clave)) s.delete(clave);
      else s.add(clave);
    }
    onCambiar(s);
  }

  return (
    <div
      className={cn(
        'gap-6 rounded-md border border-border bg-background p-3 text-sm lg:columns-2',
        accesoTotal && 'pointer-events-none opacity-60',
      )}
    >
      {navGroups.map((g) => {
        const grupoAbierto = abiertos.has(g.title);
        const marcados = g.items.filter((i) => estadoModulo(i.to) !== 'no').length;
        return (
          <div key={g.title} className="mb-2 break-inside-avoid">
            <div className="flex items-center gap-1.5 py-0.5">
              <Expansor abierto={grupoAbierto} onClick={() => onAlternarAbierto(g.title)} />
              <Casilla estado={estadoGrupo(g.items)} onChange={() => alternarGrupo(g.items)} label={g.title} />
              <button
                type="button"
                onClick={() => onAlternarAbierto(g.title)}
                className="flex-1 text-left font-semibold"
              >
                {g.title}
              </button>
              <span className="text-xs tabular-nums text-muted-foreground">
                {marcados}/{g.items.length}
              </span>
            </div>

            {grupoAbierto && (
              <ul className={rama}>
                {g.items.map((item) => {
                  const lista = acciones(item.to);
                  const abierto = abiertos.has(item.to);
                  const Icon = item.icon;
                  return (
                    <li key={item.to}>
                      <div className={cn('flex items-center gap-1.5 py-0.5', conector)}>
                        <Expansor
                          abierto={abierto}
                          visible={lista.length > 0}
                          onClick={() => onAlternarAbierto(item.to)}
                        />
                        <Casilla
                          estado={estadoModulo(item.to)}
                          onChange={() => alternarModulo(item.to)}
                          label={item.label}
                        />
                        <Icon className="size-4 shrink-0 text-muted-foreground" />
                        <button
                          type="button"
                          onClick={() => (lista.length ? onAlternarAbierto(item.to) : alternarModulo(item.to))}
                          className="flex-1 text-left"
                        >
                          {item.label}
                        </button>
                        {item.to === MODULO_PERMISOS && avisoPropio && (
                          <span className="text-[10px] font-medium text-amber-700">no te lo quites</span>
                        )}
                      </div>
                      {abierto && lista.length > 0 && (
                        <ul className={cn(rama, 'ml-[13px]')}>
                          {lista.map((a) => (
                            <li key={a.accion} className={cn(conector)}>
                              <label className="flex cursor-pointer items-center gap-1.5 py-0.5 text-[13px]">
                                <span className="size-3.5 shrink-0" />
                                <Casilla
                                  estado={accionActiva(item.to, a.accion) ? 'si' : 'no'}
                                  onChange={() => alternarAccion(item.to, a.accion)}
                                  label={`${item.label}: ${a.label}`}
                                />
                                <span>{a.label}</span>
                              </label>
                            </li>
                          ))}
                        </ul>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        );
      })}
    </div>
  );
}
