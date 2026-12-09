import { useState, type ReactNode } from 'react';
import { Eye, Inbox, LoaderCircle, Lock, Printer, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { formatFechaDia } from '@/lib/utils';
import { formatReferencia, type PesoCamionGuia } from './api';

function kg(n: number | null) {
  return n == null
    ? '—'
    : `${n.toLocaleString('es-CO', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} kg`;
}

function Placa({ placa }: { placa: string | null }) {
  return placa ? (
    <span className="inline-block rounded-md border-2 border-[#1a1a1a] bg-[#FFD100] px-2 py-0.5 font-mono text-[0.95rem] font-bold tracking-wider text-[#1a1a1a] shadow-sm">
      {placa}
    </span>
  ) : (
    <>—</>
  );
}

/** Guías cerradas en camión: solo para consultar su información (no se editan). */
export function GuiasCerradas({
  guias,
  loading,
  onImprimir,
}: {
  guias: PesoCamionGuia[];
  loading: boolean;
  onImprimir: (g: PesoCamionGuia) => void;
}) {
  const [busqueda, setBusqueda] = useState('');
  const [detalle, setDetalle] = useState<PesoCamionGuia | null>(null);
  const q = busqueda.trim().toLowerCase();
  const visibles = q
    ? guias.filter((g) =>
        [formatReferencia(g.reference), g.referenciaLote, g.placa, g.guia, g.procedencia, g.proveedor, g.cliente, g.conductor, g.date]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
          .includes(q),
      )
    : guias;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-2 px-4 py-3 sm:gap-3">
        <div className="relative w-full max-w-md">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={busqueda}
            onChange={(e) => setBusqueda(e.target.value)}
            placeholder="Buscar BC, guía, placa, proveedor, cliente, fecha…"
            className="h-10 pl-9"
          />
        </div>
        <span className="ml-auto flex items-center gap-1.5 text-sm text-muted-foreground">
          <Lock className="size-3.5" /> Solo consulta ·{' '}
          {q ? `${visibles.length} de ${guias.length}` : guias.length} guía{guias.length === 1 ? '' : 's'} cerrada
          {guias.length === 1 ? '' : 's'}
        </span>
      </div>
      <div className="scrollbar-app min-h-0 flex-1 overflow-auto border-t border-border">
        <table className="w-full min-w-[60rem] text-sm">
          <thead className="sticky top-0 z-10 bg-muted/80 backdrop-blur">
            <tr className="border-b border-border text-left text-[0.8rem] font-semibold text-foreground/70 [&>th]:h-10 [&>th]:px-3 [&>th]:whitespace-nowrap">
              <th>Registro</th>
              <th>Fecha</th>
              <th>Placa / guía</th>
              <th>Procedencia / proveedor</th>
              <th>Cliente</th>
              <th className="text-right">Animales</th>
              <th className="text-right">Entrada</th>
              <th className="text-right">Salida</th>
              <th className="text-right">Neto</th>
              <th className="w-10" />
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={10} className="py-16 text-center text-muted-foreground">
                  <LoaderCircle className="mx-auto size-6 animate-spin" />
                </td>
              </tr>
            ) : visibles.length === 0 ? (
              <tr>
                <td colSpan={10} className="py-16">
                  <div className="flex flex-col items-center gap-2 text-center text-muted-foreground">
                    <Inbox className="size-8" />
                    <p className="text-sm font-medium">
                      {q ? 'Ninguna guía cerrada coincide con la búsqueda' : 'No hay guías cerradas'}
                    </p>
                  </div>
                </td>
              </tr>
            ) : (
              visibles.map((g) => (
                <tr
                  key={g.id}
                  onClick={() => setDetalle(g)}
                  title="Ver la información de la guía"
                  className="cursor-pointer border-b border-border transition-colors even:bg-muted/25 hover:bg-muted/60 [&>td]:px-3 [&>td]:py-2.5"
                >
                  <td className="whitespace-nowrap">
                    <p className="font-semibold tabular-nums">{formatReferencia(g.reference)}</p>
                    <p className="text-xs text-muted-foreground">{g.referenciaLote ?? 'Sin referencia'}</p>
                  </td>
                  <td className="whitespace-nowrap tabular-nums">{formatFechaDia(g.date)}</td>
                  <td>
                    <Placa placa={g.placa} />
                    {g.guia && <p className="mt-0.5 text-xs text-muted-foreground">Guía {g.guia}</p>}
                  </td>
                  <td className="max-w-72">
                    <p className="truncate font-medium">{g.procedencia ?? '—'}</p>
                    <p className="truncate text-xs text-muted-foreground">{g.proveedor ?? 'Sin proveedor'}</p>
                  </td>
                  <td className="max-w-56">
                    <p className="truncate">{g.cliente ?? '—'}</p>
                    {g.conductor && <p className="truncate text-xs text-muted-foreground">{g.conductor}</p>}
                  </td>
                  <td className="text-right font-semibold tabular-nums">{g.cantidad ?? '—'}</td>
                  <td className="whitespace-nowrap text-right tabular-nums">{kg(g.entrada)}</td>
                  <td className="whitespace-nowrap text-right tabular-nums">{kg(g.salida)}</td>
                  <td className="whitespace-nowrap text-right font-semibold tabular-nums">{kg(g.neto)}</td>
                  <td>
                    <Eye className="size-4 text-muted-foreground" />
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {detalle && <DetalleGuia g={detalle} onClose={() => setDetalle(null)} onImprimir={() => onImprimir(detalle)} />}
    </div>
  );
}

function Campo({ label, children, ancho }: { label: string; children: ReactNode; ancho?: boolean }) {
  return (
    <div className={ancho ? 'col-span-2 sm:col-span-3' : undefined}>
      <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className="mt-0.5 break-words text-base font-medium">{children}</div>
    </div>
  );
}

function DetalleGuia({ g, onClose, onImprimir }: { g: PesoCamionGuia; onClose: () => void; onImprimir: () => void }) {
  const neto = g.neto ?? (g.entrada != null && g.salida != null ? g.entrada - g.salida : null);
  const prom = g.pesoPromedioKg ?? (neto != null && g.cantidad ? neto / g.cantidad : null);
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Guía ${formatReferencia(g.reference)}${g.guia ? ` · ${g.guia}` : ''}`}
      description="Guía cerrada en camión · solo consulta"
      className="max-w-[min(94vw,44rem)]"
    >
      <div className="space-y-5">
        <div className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3">
          <Campo label="Fecha">{formatFechaDia(g.date)}</Campo>
          <Campo label="Guía de movilización">{g.guia ?? '—'}</Campo>
          <Campo label="Referencia ganado / finca">{g.referenciaLote ?? '—'}</Campo>
          <Campo label="Procedencia">{g.procedencia ?? '—'}</Campo>
          <Campo label="Proveedor">{g.proveedor ?? '—'}</Campo>
          <Campo label="Cliente">{g.cliente ?? '—'}</Campo>
          <Campo label="Placa">
            <Placa placa={g.placa} />
          </Campo>
          <Campo label="Conductor">{g.conductor ?? '—'}</Campo>
          <Campo label="Peso en Pie">{g.pieStatus === 'cerrada' ? 'Cerrada' : 'Abierta'}</Campo>
        </div>

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          {[
            ['Animales', g.cantidad != null ? String(g.cantidad) : '—'],
            ['Entrada', kg(g.entrada)],
            ['Salida', kg(g.salida)],
            ['Neto', kg(neto)],
            ['Promedio', kg(prom)],
          ].map(([label, valor]) => (
            <div key={label} className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-center">
              <div className="text-xs font-semibold uppercase text-muted-foreground">{label}</div>
              <div className="text-lg font-bold tabular-nums">{valor}</div>
            </div>
          ))}
        </div>

        <Campo label="Observaciones" ancho>
          <p className="whitespace-pre-wrap text-sm font-normal">{g.observaciones?.trim() || 'Sin observaciones.'}</p>
        </Campo>

        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onImprimir}>
            <Printer className="size-4" /> Imprimir recibo
          </Button>
          <Button onClick={onClose}>Cerrar</Button>
        </div>
      </div>
    </Dialog>
  );
}
