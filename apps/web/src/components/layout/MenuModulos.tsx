import { useMemo } from 'react';
import { cn } from '@/lib/utils';
import { useAuth } from '@/features/auth/auth-context';
import { tieneModulo } from '@/lib/permisos';
import { navGroups, type NavGroup, type NavItem } from './nav-config';

/** Qué se hace en cada módulo, para ubicarlo sin conocer el nombre exacto. */
const DESCRIPCION: Record<string, string> = {
  '/peso-en-camion': 'Pesaje de entrada y salida del camión con los animales',
  '/peso-en-pie': 'Peso de cada animal vivo y repesajes en corral',
  '/recibo-de-canales': 'Recibo de canales que llegan de otras plantas',
  '/recibo-en-posta': 'Recibo de producto en posta',
  '/sacrificio': 'Registro del sacrificio animal por animal',
  '/pieles': 'Peso de las pieles por animal',
  '/subproductos': 'Vísceras, retomas y su cava',
  '/canal-caliente': 'Peso de la canal e impresión del presinto',
  '/rotulado-desposte': 'Etiquetas de los cortes del desposte',
  '/rotulado-acondicionamiento': 'Etiquetas de producto acondicionado',
  '/etiquetas': 'Buscar una etiqueta, ver su trazabilidad o eliminarla',
  '/inventarios': 'Qué hay en cavas y bodegas',
  '/productos': 'Maestro de productos y cortes',
  '/conservacion': 'Días de vida útil por producto',
  '/traslado-bodegas': 'Mover producto de bodega a bodega',
  '/general-productos': 'Vista general de los productos en inventario',
  '/canal-fria': 'Peso en frío y traslado entre cavas',
  '/traslado': 'Traslado de producto a acondicionamiento porcionado: arrume pesado en báscula, como Despacho Posta',
  '/traslado-inyectado': 'Traslado de producto a acondicionamiento inyectado: se pistolean las etiquetas y se cierra la orden',
  '/despacho-caliente': 'Despacho de canales en caliente',
  '/despacho-frio': 'Despacho de canales y productos en frío',
  '/despacho-posta': 'Despacho de producto de posta',
  '/guias-transporte': 'Guías de transporte y remisiones de despacho',
  '/orden-beneficio': 'Crear y seguir las órdenes de beneficio',
  '/orden-despacho': 'Canales que pasan a desposte',
  '/despacho-canales': 'Órdenes de despacho de canales a clientes',
  '/orden-traslado': 'Órdenes de traslado a proceso',
  '/orden-inventario': 'Punteo de canastillas de una orden de producción',
  '/orden-produccion': 'Órdenes de producción del desposte',
  '/orden-acondicionamiento': 'Órdenes de acondicionamiento',
  '/recibo-canal': 'Órdenes para recibir canales externas',
  '/recibo-posta': 'Órdenes para recibir en posta',
  '/clientes': 'Clientes, tiendas, bodegas y puntos de envío',
  '/informes/beneficio': 'Informes de sacrificio, canal caliente y proceso general',
  '/informes/desposte': 'Informe de producción del desposte',
  '/informes/logistica': 'Informe de despachos',
  '/talleres/desposte': 'Rendimiento y resultado del desposte',
  '/talleres/acondicionamiento': 'Rendimiento del acondicionamiento',
  '/talleres/resultados': 'Utilidad y resultados del mes',
  '/talleres/precios': 'Precios de venta por producto',
  '/talleres/tarifas': 'Tarifas de proceso por cliente',
  '/talleres/costo-ganado': 'Costo del ganado por lote',
  '/talleres/historial': 'Talleres de meses anteriores',
  '/historico-sacrificio/dashboard': 'Resumen histórico de beneficio',
  '/historico-sacrificio/beneficio': 'Registro histórico de beneficio',
  '/historico-sacrificio/retomas': 'Registro histórico de retomas',
  '/historico-sacrificio/consolidados': 'Consolidados por periodo',
  '/historico-sacrificio/consolidados-retomas': 'Consolidados de retomas',
  '/historico-sacrificio/tarifa': 'Tarifa de sacrificio vigente',
  '/historico-sacrificio/datos': 'Datos maestros del histórico',
};

/** Grupos del menú con solo los módulos que el usuario tiene permitidos. */
export function useModulosPermitidos(): NavGroup[] {
  const { user } = useAuth();
  return useMemo(
    () =>
      navGroups
        .map((g) => ({ ...g, items: g.items.filter((i) => tieneModulo(user, i.to)) }))
        .filter((g) => g.items.length > 0),
    [user],
  );
}


/**
 * Lanzador de módulos en cuadrícula de tarjetas compactas (6 por fila), pensado
 * para pantallas táctiles y la ventana fija de la app: icono y nombre del módulo,
 * agrupados por área de trabajo. Un grupo puede ocupar solo parte de la fila
 * (`columnas`) para compartirla con el siguiente. La descripción va como tooltip.
 */
export function MenuModulos({ onElegir, actual }: { onElegir: (ruta: string) => void; actual?: string | null }) {
  const grupos = useModulosPermitidos();

  const anchoGrupo: Record<number, string> = { 2: 'col-span-2', 3: 'col-span-3', 4: 'col-span-4', 6: 'col-span-6' };
  const colsGrupo: Record<number, string> = { 2: 'grid-cols-2', 3: 'grid-cols-3', 4: 'grid-cols-4', 6: 'grid-cols-6' };

  return (
    <div className="scrollbar-app mx-auto h-full w-full max-w-6xl overflow-y-auto">
      {grupos.length === 0 ? (
        <p className="py-16 text-center text-muted-foreground">No tienes módulos asignados en esta estación.</p>
      ) : (
        <div className="grid grid-cols-6 gap-x-3 gap-y-4 alto-md:gap-y-3 alto-sm:gap-y-2">
          {grupos.map((g, idx) => {
            const cols = g.columnas ?? 6;
            return (
              <section key={`${g.title}-${idx}`} className={cn(anchoGrupo[cols], g.continuacion && 'col-start-1')}>
                {!g.continuacion && (
                  <h2 className="mb-2 px-1 text-base font-semibold text-foreground alto-md:mb-1 alto-sm:text-sm">{g.title}:</h2>
                )}
                <div className={cn('grid gap-3 alto-sm:gap-2', colsGrupo[cols])}>
                  {g.items.map((i) => (
                    <Tarjeta key={i.to} item={i} activo={i.to === actual} onClick={() => onElegir(i.to)} />
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}

function Tarjeta({ item, activo, onClick }: { item: NavItem; activo: boolean; onClick: () => void }) {
  const Icono = item.icon;
  const descripcion = DESCRIPCION[item.to];
  return (
    <button
      type="button"
      onClick={item.proximamente ? undefined : onClick}
      disabled={item.proximamente}
      title={item.proximamente ? 'Módulo en construcción: próximamente' : descripcion}
      className={cn(
        'group relative flex h-[11.5rem] flex-col items-center justify-center gap-2 rounded-2xl border p-3 text-center transition-all alto-md:h-40 alto-sm:h-36 alto-sm:gap-1.5 alto-sm:p-2',
        item.proximamente
          ? 'cursor-not-allowed border-dashed border-border bg-muted/20 opacity-60'
          : 'hover:-translate-y-0.5 hover:border-primary/40 hover:bg-primary/5 hover:shadow-md active:translate-y-0 active:bg-primary/10',
        !item.proximamente && (activo ? 'border-primary bg-primary/5' : 'border-border bg-card shadow-sm'),
      )}
    >
      {item.imagen ? (
        <img
          src={item.imagen}
          alt=""
          className="size-24 shrink-0 object-contain drop-shadow-sm transition-transform group-hover:scale-105 alto-md:size-20 alto-sm:size-[4.5rem]"
        />
      ) : (
        <span className="flex size-16 shrink-0 items-center justify-center rounded-xl bg-muted/60 text-foreground/80 transition-colors group-hover:bg-muted alto-md:size-14 alto-sm:size-12">
          <Icono className="size-9 alto-md:size-8 alto-sm:size-7" />
        </span>
      )}
      <span className="line-clamp-2 w-full text-sm font-semibold leading-tight alto-sm:text-xs">{item.label}</span>
      {item.proximamente ? (
        <span className="absolute right-2 top-2 rounded-full bg-amber-100 px-2 py-0.5 text-[0.65rem] font-semibold text-amber-800">Pronto</span>
      ) : (
        activo && <span className="absolute right-2 top-2 size-2.5 rounded-full bg-primary" aria-label="Abierto" />
      )}
    </button>
  );
}