import { useEffect, useMemo, useState } from 'react';
import { isAxiosError } from 'axios';
import { Barcode, Gauge, LoaderCircle, Package, Printer, Trash2, TriangleAlert } from 'lucide-react';
import { useBascula } from '@/components/bascula/Bascula';
import { useKeyboard } from '@/components/keyboard/keyboard-context';
import { NumericKeypad } from '@/components/keyboard/NumericKeypad';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { imprimirEtiquetas } from './imprimir-etiquetas';
import { usePermiso } from '@/lib/permisos';
import { cn, soloDecimal } from '@/lib/utils';
import { useBodegas, type Tienda } from '../clientes/api';
import { codigoCliente, nombreCliente, useProductosCliente, type ProductoAsignado } from '../conservacion/api';
import { useDevice } from '../device/device-context';
import { registrarReimpresion } from '../registrar/orden-produccion-api';
import {
  formatOC,
  reservarCodigoCanastillaTirilla,
  useBorrarEtiquetaAcond,
  useCerrarCanastillaAcond,
  useCrearEtiquetaAcond,
  useEstadoRotuladoAcond,
  useEtiquetasAcond,
  useResumenAcondicionamiento,
  type CanastillaAcond,
  type EtiquetaAcond,
  type OrdenAcondicionamiento,
} from '../registrar/orden-acondicionamiento-api';
import {
  generarEtiquetaDesposteZpl,
  generarTirillaConCanastillaZpl,
  obtenerLogoEtiquetaZpl,
  type EtiquetaDesposteDatos,
} from './etiqueta-desposte-zpl';
import { AvisoSinEstacion, FieldBox, SelectBodega, SIN_IMPRESORA, useBodegaRetoma, useImpresoraEtiquetas } from './ui';

type Conservacion = 'refrigerado' | 'congelado';

const horaDe = (iso: string) =>
  new Date(iso).toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' });

const fechaCorta = (iso: string) => iso.slice(0, 10).split('-').reverse().join('/');

function sumarDias(iso: string, dias: number) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

const kg = (n: number) =>
  n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const mensajeApi = (err: unknown, porDefecto: string) => {
  const m = isAxiosError(err) ? err.response?.data?.message : null;
  return Array.isArray(m) ? m.join(' ') : typeof m === 'string' ? m : porDefecto;
};

/** Datos de una etiqueta de acondicionamiento (mismo formato que la de desposte). */
export function datosEtiquetaAcond(
  e: EtiquetaAcond & { canastilla?: { numero: number; unds: number } | null },
  ocNumber: number,
): EtiquetaDesposteDatos {
  return {
    tienda: e.tiendaCodigo,
    tiendaNombre: e.tiendaNombre,
    lote: formatOC(ocNumber),
    productoCodigo: e.productoCodigo,
    productoNombre: e.productoNombre,
    empaque: e.empaque,
    pieza: e.pieza,
    netoKg: e.netoKg,
    sacrificio: e.fechaSacrificio,
    produccion: e.fechaEmpaque,
    vencimiento: e.fechaVencimiento ?? e.fechaEmpaque,
    conservacion: e.conservacion,
    temperatura: e.temperatura,
    ref: e.ref ?? '',
    codigo: e.codigo,
    diseno: e.diseno,
    // Bruto = neto + tara: la etiqueta muestra tara, bruto y neto igual que la de desposte.
    taraKg: e.taraKg,
    // Código de una canastilla cerrada (reimpresión): pieza = unds, con su tara y bruto.
    ...(e.canastilla ? { canastilla: { numero: e.canastilla.numero, taraKg: e.taraKg, brutoKg: e.brutoKg } } : {}),
  };
}

type MemoriaEmbalaje = { alVacio?: boolean; tara?: string; ref?: string };
const claveMemoria = (ordenId: string) => `rotulado-acondicionamiento:${ordenId}`;

/** Lo último que digitó el operario en la OC (sesión de la app), igual que en desposte. */
function leerMemoriaEmbalaje(ordenId: string): MemoriaEmbalaje {
  try {
    return JSON.parse(sessionStorage.getItem(claveMemoria(ordenId)) ?? '{}') as MemoriaEmbalaje;
  } catch {
    return {};
  }
}

function guardarMemoriaEmbalaje(ordenId: string, valor: MemoriaEmbalaje) {
  try {
    sessionStorage.setItem(claveMemoria(ordenId), JSON.stringify(valor));
  } catch {
    // Sin almacenamiento disponible: solo se pierde la comodidad de recordar los datos.
  }
}

export function zplEtiquetaAcond(e: EtiquetaAcond, ocNumber: number, logo: string, copias = 1) {
  return generarEtiquetaDesposteZpl(datosEtiquetaAcond(e, ocNumber), logo, copias);
}

/** Etiqueta de la canastilla cerrada (al vacío): unds, neto total, tara y bruto. */
export function zplCanastillaAcond(
  c: CanastillaAcond,
  producto: { codigo: string; nombre: string; plu?: string | null; refPluSku?: string | null },
  ocNumber: number,
  logo: string,
  copias = 1,
) {
  if (!c.datos) return null;
  return generarEtiquetaDesposteZpl(
    {
      tienda: c.tiendaCodigo,
      tiendaNombre: c.tiendaNombre,
      lote: formatOC(ocNumber),
      productoCodigo: codigoCliente(producto),
      productoNombre: nombreCliente(producto),
      empaque: c.datos.empaque,
      pieza: c.unds,
      netoKg: c.netoKg,
      sacrificio: c.datos.fechaSacrificio,
      produccion: c.datos.fechaEmpaque,
      vencimiento: c.datos.fechaVencimiento ?? c.datos.fechaEmpaque,
      conservacion: c.datos.conservacion,
      temperatura: c.datos.temperatura,
      ref: c.datos.ref ?? '',
      codigo: c.codigo,
      canastilla: { numero: c.numero, taraKg: c.taraKg ?? 0, brutoKg: c.brutoKg ?? c.netoKg },
      diseno: c.diseno,
    },
    logo,
    copias,
  );
}

export function EmbalajeAcondicionamiento({
  orden,
  tienda,
  producto,
}: {
  orden: OrdenAcondicionamiento;
  tienda: Tienda;
  producto: ProductoAsignado;
}) {
  // Fecha de empaque = fecha de registro de la orden (no la del día en que se etiqueta).
  const empaque = orden.registrationDate.slice(0, 10);
  const [conservacion, setConservacion] = useState<Conservacion>(
    producto.refrigeradoDias > 0 || producto.congeladoDias === 0 ? 'refrigerado' : 'congelado',
  );
  const [memoria] = useState(() => leerMemoriaEmbalaje(orden.id));
  const [alVacio, setAlVacio] = useState(memoria.alVacio ?? /VAC[IÍ]O/i.test(producto.nombre));
  const [tara, setTara] = useState(memoria.tara ?? '0.00');
  const [tecladoTara, setTecladoTara] = useState(false);
  const [tecladoBruto, setTecladoBruto] = useState(false);
  const [tecladoNeto, setTecladoNeto] = useState(false);
  const [netoManual, setNetoManual] = useState<string | null>(null);
  const [ref, setRef] = useState(memoria.ref ?? '');
  useEffect(() => {
    guardarMemoriaEmbalaje(orden.id, { alVacio, tara, ref });
  }, [orden.id, alVacio, tara, ref]);
  const keyboard = useKeyboard();
  const { peso: bruto, setPeso: setBruto, leyendo, error, leerBascula } = useBascula('0.00', { esperarEstable: true });
  const [alerta, setAlerta] = useState<{ id: number; texto: string } | null>(null);

  useEffect(() => {
    if (error) setAlerta({ id: Date.now(), texto: error });
  }, [error]);

  useEffect(() => {
    if (!alerta) return;
    const t = setTimeout(() => setAlerta(null), 3000);
    return () => clearTimeout(t);
  }, [alerta]);

  // Bodega elegida: se mantiene en cada pesada y al cambiar de producto (se recuerda por sesión en la orden).
  const [bodegaId, setBodegaId] = useState(() => sessionStorage.getItem(`bodega-acond:${orden.id}`) ?? '');
  useEffect(() => {
    if (bodegaId) sessionStorage.setItem(`bodega-acond:${orden.id}`, bodegaId);
  }, [bodegaId, orden.id]);
  // RETOMA: lo etiquetado va a la bodega de retoma de Agropecuaria (17); se recuerda por sesión en la orden.
  const [retoma, setRetoma] = useState(() => sessionStorage.getItem(`retoma:${orden.id}`) === '1');
  useEffect(() => sessionStorage.setItem(`retoma:${orden.id}`, retoma ? '1' : '0'), [retoma, orden.id]);
  const bodegas = useBodegas(orden.cliente.id);
  const bodegasActivas = useMemo(
    () => (bodegas.data ?? []).filter((b) => b.active),
    [bodegas.data],
  );
  // Por defecto queda la predeterminada del cliente (Administrativo → Clientes → Bodegas) o, si
  // no tiene, la primera; el operario la puede cambiar y su elección se mantiene.
  const bodegaSel = bodegasActivas.some((b) => b.id === bodegaId)
    ? bodegaId
    : (bodegasActivas.find((b) => b.predeterminada)?.id ?? bodegasActivas[0]?.id ?? '');
  const [imprimir, setImprimir] = useState(true);
  const resumen = useResumenAcondicionamiento(orden.id);
  const sacrificio = resumen.data?.sacrificio ?? null;
  const etiquetasQuery = useEtiquetasAcond(orden.id, producto.id);
  const etiquetas = etiquetasQuery.data ?? [];
  const equipo = useDevice();
  const crearEtiqueta = useCrearEtiquetaAcond(orden.id);
  const borrarEtiqueta = useBorrarEtiquetaAcond(orden.id);
  const [seleccionada, setSeleccionada] = useState<string | null>(null);
  const { exigir } = usePermiso('/rotulado-acondicionamiento');
  const impresora = useImpresoraEtiquetas();
  const [imprimiendo, setImprimiendo] = useState(false);
  const [tirillaAbierta, setTirillaAbierta] = useState(false);
  const [piezasTirilla, setPiezasTirilla] = useState('');
  const [tecladoTirilla, setTecladoTirilla] = useState(false);
  const [errorTirilla, setErrorTirilla] = useState<string | null>(null);
  const [codigoCanastillaTirilla, setCodigoCanastillaTirilla] = useState<string | null>(null);

  // RETOMA: la etiqueta sale como si fuera para Agropecuaria (su tienda principal y su vista del
  // producto: PLU/nombre y conservación). La OC y el informe siguen siendo del cliente.
  const retomaInfo = useBodegaRetoma(true);
  const productosRetoma = useProductosCliente(retomaInfo.data?.clienteId ?? '');
  const productoRetoma = useMemo<ProductoAsignado>(
    () => productosRetoma.data?.find((p) => p.id === producto.id) ?? { ...producto, plu: null, refPluSku: null },
    [productosRetoma.data, producto],
  );
  const productoVista = retoma ? productoRetoma : producto;
  const tiendaRetoma = retomaInfo.data?.tienda ?? null;

  const dias = conservacion === 'refrigerado' ? productoVista.refrigeradoDias : productoVista.congeladoDias;
  const temp = conservacion === 'refrigerado' ? productoVista.refrigeradoTemp : productoVista.congeladoTemp;
  const vencimiento = sumarDias(empaque, dias);

  const taraKg = Number(tara.replace(',', '.')) || 0;
  const brutoKg = Number(bruto.replace(',', '.')) || 0;
  // Al vacío el neto es el bruto completo (la tara de la canastilla sale aparte en la etiqueta).
  const netoKg = alVacio ? brutoKg : Math.max(brutoKg - taraKg, 0);
  const netoTexto = netoKg.toFixed(2);
  function editarNeto(valor: string) {
    const texto = soloDecimal(valor).slice(0, 10).replace(/(\.\d{2})\d+$/, '$1');
    setNetoManual(texto);
    const neto = texto === '.' ? 0 : Number(texto);
    setBruto(String(Number((neto + (alVacio ? 0 : taraKg)).toFixed(5))));
  }
  const ultima = etiquetas[0] ?? null;
  const prefijo = orden.cliente.nit ?? '';

  const estadoQuery = useEstadoRotuladoAcond(orden.id, producto.id, equipo.estacion);
  const estado = estadoQuery.data;
  // La última etiqueta impresa puede ser la de una canastilla recién cerrada.
  const ultimaCanastilla = estado?.ultimaCanastilla ?? null;
  const ultimaEsCanastilla =
    !!ultimaCanastilla?.cerradaAt && (!ultima || ultimaCanastilla.cerradaAt > ultima.createdAt);
  const canastilla = estado?.canastilla?.unds ? estado.canastilla : null;
  const capacidad = estado?.undsPorCaja ?? 0;
  const llena = alVacio && !!canastilla && capacidad > 0 && canastilla.unds >= capacidad;
  const bloqueo = !canastilla
    ? null
    : canastilla.tiendaId !== tienda.id
      ? `La caja abierta es de la tienda ${canastilla.tiendaCodigo}. Ciérrala antes de seguir.`
      : llena
        ? `La caja está llena (${canastilla.unds}/${capacidad}). Ciérrala para seguir.`
        : null;
  const cerrarCanastilla = useCerrarCanastillaAcond(orden.id);
  const taraDistinta =
    canastilla?.taraPaquetes != null && Math.abs(Number(taraKg.toFixed(2)) - canastilla.taraPaquetes) > 0.001;
  // Todos los paquetes de una canastilla llevan la tara de la canastilla.
  useEffect(() => {
    if (canastilla?.taraPaquetes != null) {
      setTara(canastilla.taraPaquetes.toFixed(2));
      setNetoManual(null);
    }
  }, [canastilla?.id, canastilla?.taraPaquetes]);
  const [confirmarBorrado, setConfirmarBorrado] = useState<EtiquetaAcond | null>(null);

  function borrar(etiquetaId: string, reabrir: boolean) {
    borrarEtiqueta.mutate(
      { etiquetaId, reabrir },
      {
        onSuccess: () => {
          setSeleccionada(null);
          setConfirmarBorrado(null);
        },
        onError: (err) => {
          setConfirmarBorrado(null);
          setAlerta({ id: Date.now(), texto: mensajeApi(err, 'No se pudo borrar la etiqueta.') });
        },
      },
    );
  }

  async function imprimirCanastilla(c: CanastillaAcond, reimpresion = false) {
    if (!impresora) {
      setAlerta({ id: Date.now(), texto: SIN_IMPRESORA });
      return;
    }
    try {
      const logo = await obtenerLogoEtiquetaZpl();
      // Dos etiquetas al cerrar (una a cada lado de la canastilla); una al reimprimir.
      const zpl = zplCanastillaAcond((c.retoma || retoma) && tiendaRetoma ? { ...c, tiendaCodigo: tiendaRetoma.codigo, tiendaNombre: tiendaRetoma.nombre } : c, c.retoma || retoma ? productoRetoma : producto, orden.ocNumber, logo, reimpresion ? 1 : 2);
      if (!zpl) return;
      const r = await imprimirEtiquetas(impresora, zpl);
      if (r.ok && reimpresion) registrarReimpresion(c.codigo, equipo.estacion);
      setAlerta({
        id: Date.now(),
        texto: r.ok
          ? `Caja ${reimpresion ? 'reimpresa' : 'cerrada: 2 etiquetas impresas'}.`
          : r.error || 'No se pudo imprimir la etiqueta de la caja.',
      });
    } catch {
      setAlerta({ id: Date.now(), texto: 'No se pudo enviar la etiqueta de la caja a la impresora.' });
    }
  }

  async function cerrar(canastillaId: string) {
    try {
      const c = await cerrarCanastilla.mutateAsync({ canastillaId, estacion: equipo.estacion });
      setSeleccionada(null);
      await imprimirCanastilla(c);
    } catch (err) {
      setAlerta({ id: Date.now(), texto: mensajeApi(err, 'No se pudo cerrar la caja.') });
    }
  }

  async function imprimirEtiqueta(e: EtiquetaAcond, copias = 1) {
    const logo = await obtenerLogoEtiquetaZpl();
    return imprimirEtiquetas(impresora, zplEtiquetaAcond(e, orden.ocNumber, logo, copias));
  }

  function abrirTirilla() {
    if (!ref.trim()) {
      setAlerta({ id: Date.now(), texto: 'Ingresa la referencia para imprimir la tirilla.' });
      return;
    }
    if (!Number.isFinite(netoKg) || Number(netoKg.toFixed(2)) <= 0) {
      setAlerta({ id: Date.now(), texto: 'Ingresa un peso neto de al menos 0.01 kg para la tirilla.' });
      return;
    }
    if (!impresora) {
      setAlerta({ id: Date.now(), texto: SIN_IMPRESORA });
      return;
    }
    if (retoma && (!tiendaRetoma || productosRetoma.isLoading || productosRetoma.isError)) {
      setAlerta({ id: Date.now(), texto: 'No se pudieron cargar los datos de retoma para la tirilla.' });
      return;
    }
    setPiezasTirilla('');
    setTecladoTirilla(false);
    setErrorTirilla(null);
    setCodigoCanastillaTirilla(null);
    setTirillaAbierta(true);
  }

  async function imprimirTirilla() {
    if (imprimiendo) return;
    const cantidad = Number(piezasTirilla);
    if (!/^\d+$/.test(piezasTirilla) || !Number.isSafeInteger(cantidad) || cantidad < 1 || cantidad > 9999) {
      setErrorTirilla('Ingresa una cantidad entera entre 1 y 9999.');
      return;
    }
    const netoPorPieza = Number(netoKg.toFixed(2));
    if (!ref.trim() || !Number.isFinite(netoPorPieza) || netoPorPieza <= 0 || !impresora) {
      setErrorTirilla('Verifica la referencia, el peso neto y la impresora.');
      return;
    }
    setImprimiendo(true);
    setErrorTirilla(null);
    try {
      const logo = await obtenerLogoEtiquetaZpl();
      const destino = retoma && tiendaRetoma ? tiendaRetoma : tienda;
      const codigoCanastilla = codigoCanastillaTirilla ?? await reservarCodigoCanastillaTirilla(orden.id, equipo.estacion);
      setCodigoCanastillaTirilla(codigoCanastilla);
      const datos: EtiquetaDesposteDatos = {
        tienda: destino.codigo,
        tiendaNombre: destino.nombre,
        lote: formatOC(orden.ocNumber),
        productoCodigo: codigoCliente(productoVista),
        productoNombre: nombreCliente(productoVista),
        empaque: alVacio ? 'AL VACIO' : 'A GRANEL',
        pieza: cantidad,
        netoKg: netoPorPieza,
        taraKg,
        sacrificio: sacrificio ?? '',
        produccion: empaque,
        vencimiento: dias > 0 ? vencimiento : '',
        conservacion,
        temperatura: temp,
        ref: ref.trim(),
        codigo: ref.trim(),
      };
      const zpl = generarTirillaConCanastillaZpl(datos, codigoCanastilla, cantidad, logo);
      const resultado = await imprimirEtiquetas(impresora, zpl);
      if (!resultado.ok) {
        setErrorTirilla(resultado.error || 'No se pudo enviar la tirilla a la impresora.');
        return;
      }
      setTirillaAbierta(false);
      setTecladoTirilla(false);
      setAlerta({ id: Date.now(), texto: `Se enviaron ${cantidad} etiquetas genéricas y la etiqueta de canastilla ${codigoCanastilla}.` });
    } catch (error) {
      setErrorTirilla(mensajeApi(error, 'No se pudo generar o enviar la tirilla a la impresora.'));
    } finally {
      setImprimiendo(false);
    }
  }

  async function reimprimir(e: EtiquetaAcond) {
    if (imprimiendo) return;
    if (!impresora) {
      setAlerta({ id: Date.now(), texto: SIN_IMPRESORA });
      return;
    }
    setImprimiendo(true);
    try {
      const r = await imprimirEtiqueta(e);
      if (r.ok) registrarReimpresion(e.codigo, equipo.estacion);
      setAlerta({
        id: Date.now(),
        texto: r.ok ? `Pieza #${e.pieza} reimpresa.` : r.error || 'No se pudo reimprimir la etiqueta.',
      });
    } catch {
      setAlerta({ id: Date.now(), texto: 'No se pudo enviar la etiqueta a la impresora.' });
    } finally {
      setImprimiendo(false);
    }
  }

  async function etiquetar() {
    if (imprimiendo) return;
    const filaSel = etiquetas.find((e) => e.id === seleccionada);
    if (filaSel) {
      if (exigir('reimprimir')) await reimprimir(filaSel);
      return;
    }
    const canastSel = estado?.canastillas.find((c) => c.id === seleccionada);
    if (canastSel) {
      if (exigir('reimprimir')) await imprimirCanastilla(canastSel, true);
      return;
    }
    if (!alVacio) return;
    if (netoKg <= 0) return;
    await registrarEtiqueta(false);
  }

  /** A granel: pesa la caja, registra 1 pieza (sin etiqueta de pieza) y cierra enseguida (2 etiquetas de caja). */
  async function etiquetarCaja() {
    if (imprimiendo || cerrarCanastilla.isPending) return;
    // Caja que quedó abierta (p. ej. falló el cierre): se cierra primero.
    if (canastilla && canastilla.datos?.empaque === 'A GRANEL' && canastilla.tiendaId === tienda.id) {
      await cerrar(canastilla.id);
      return;
    }
    if (netoKg <= 0) return;
    await registrarEtiqueta(true);
  }

  async function registrarEtiqueta(caja: boolean) {
    if (resumen.data && !resumen.data.activa) {
      setAlerta({ id: Date.now(), texto: 'La orden de acondicionamiento ya está cerrada.' });
      return;
    }
    if (bloqueo) {
      setAlerta({ id: Date.now(), texto: bloqueo });
      return;
    }
    if (imprimir && !impresora) {
      setAlerta({ id: Date.now(), texto: SIN_IMPRESORA });
      return;
    }
    if (!sacrificio) {
      setAlerta({ id: Date.now(), texto: 'La orden de traslado no tiene productos trasladados.' });
      return;
    }
    if (taraDistinta && canastilla?.taraPaquetes != null) {
      setTara(canastilla.taraPaquetes.toFixed(2));
      setAlerta({
        id: Date.now(),
        texto: `La tara de la caja es ${canastilla.taraPaquetes.toFixed(2)} kg; todos sus empaques deben llevar la misma tara.`,
      });
      return;
    }
    setImprimiendo(true);
    try {
      const e = await crearEtiqueta.mutateAsync({
        productId: producto.id,
        tiendaId: tienda.id,
        bodegaId: retoma ? undefined : bodegaSel || undefined,
        retoma,
        taraKg: Number(taraKg.toFixed(2)),
        brutoKg: Number(brutoKg.toFixed(2)),
        netoKg: Number(netoKg.toFixed(2)),
        empaque: alVacio ? 'AL VACIO' : 'A GRANEL',
        conservacion,
        temperatura: temp,
        fechaEmpaque: empaque,
        fechaVencimiento: dias > 0 ? vencimiento : undefined,
        ref: ref || undefined,
        impresa: imprimir,
        estacion: equipo.estacion ?? undefined,
      });
      // La etiqueta de pieza solo se imprime al vacío; a granel sale la etiqueta de caja al cerrar.
      if (imprimir && !caja) {
        const r = await imprimirEtiqueta(e).catch(() => ({ ok: false, error: '' }));
        if (!r.ok) {
          setAlerta({
            id: Date.now(),
            texto: `La pieza #${e.pieza} quedó registrada pero no se imprimió${r.error ? `: ${r.error}` : ''}. Selecciónala en la tabla y presiona etiquetar para reimprimir.`,
          });
        }
      }
      const { data: nuevo } = await estadoQuery.refetch();
      // A granel: cierra la caja (canastilla) enseguida e imprime sus 2 etiquetas.
      if (caja && nuevo?.canastilla?.unds) await cerrar(nuevo.canastilla.id);
    } catch (err) {
      setAlerta({ id: Date.now(), texto: mensajeApi(err, 'No se pudo registrar la etiqueta.') });
    } finally {
      setImprimiendo(false);
    }
  }

  const canastillaSel = (estado?.canastillas ?? []).find((c) => c.id === seleccionada) ?? null;
  // Al vacío la tabla muestra los paquetes de la canastilla abierta y se vacía al cerrarla
  // (la canastilla queda con su etiqueta); a granel, cada caja registrada.
  const filas = [
    ...etiquetas
      .filter((e) => e.canastillaNumero == null || (!e.canastillaCerrada && e.empaque !== 'A GRANEL'))
      .map((e) => ({ tipo: 'etiqueta' as const, id: e.id, fecha: e.createdAt, e })),
    ...(estado?.canastillas ?? [])
      .filter((c) => c.datos?.empaque === 'A GRANEL')
      .map((c) => ({ tipo: 'canastilla' as const, id: c.id, fecha: c.cerradaAt ?? '', c })),
  ].sort((a, b) => b.fecha.localeCompare(a.fecha));
  // Solo se borran desde aquí los paquetes de la canastilla abierta; lo demás, desde el módulo Etiquetas.
  const filaSelFila = filas.find((f) => f.tipo === 'etiqueta' && f.id === seleccionada);
  const filaSel = filaSelFila?.tipo === 'etiqueta' ? filaSelFila.e : null;
  const borrable = !!filaSel && filaSel.canastillaNumero != null && !filaSel.canastillaCerrada;
  const etiquetaDeshabilitada =
    (netoKg <= 0 && !seleccionada) || (!!bloqueo && !seleccionada) || imprimiendo;

  return (
    <div className="grid gap-3 md:h-full md:min-h-0 md:grid-cols-[minmax(0,1fr)_13rem] lg:grid-cols-[minmax(0,1fr)_15rem] xl:grid-cols-[minmax(0,1fr)_340px]">
      {alerta && (
        <div key={alerta.id} className="pointer-events-none fixed inset-x-0 top-24 z-50 flex justify-center px-4">
          <div
            role="alert"
            className="flex w-[30rem] max-w-full items-start gap-3 rounded-xl border border-amber-200 bg-white px-4 py-3 shadow-lg animate-in fade-in-0 slide-in-from-top-2"
          >
            <TriangleAlert className="mt-0.5 size-5 shrink-0 text-amber-500" />
            <p className="text-sm font-medium text-foreground">{alerta.texto}</p>
          </div>
        </div>
      )}

      {/* Centro: producto, configuración y etiquetas */}
      <div className="flex min-h-0 flex-col gap-3">
        <div className="shrink-0 rounded-xl border border-border bg-card px-4 py-3 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="truncate text-xl font-bold uppercase" title={producto.nombre}>{nombreCliente(productoVista)}</div>
              <div className="text-sm text-muted-foreground">
                {productoVista.plu ? 'PLU' : 'Código'} <span className="tabular-nums">{codigoCliente(productoVista)}</span>{retoma && <span className="ml-2 rounded bg-red-600 px-1.5 py-0.5 text-[10px] font-bold text-white">RETOMA · {tiendaRetoma?.nombre ?? 'AGROPECUARIA'}</span>} · Lote{' '}
                <span className="tabular-nums">{formatOC(orden.ocNumber)}</span>
              </div>
            </div>
            <div className="text-right">
              <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Tienda</div>
              <div className="truncate text-lg font-bold uppercase text-primary">
                <span className="tabular-nums">{prefijo ? `${prefijo}-${tienda.codigo}` : tienda.codigo}</span> · {tienda.nombre}
              </div>
            </div>
          </div>
        </div>

        <div className="shrink-0 space-y-3 rounded-xl border border-border bg-card px-4 py-3 shadow-sm">
          <div className="grid grid-cols-2 gap-x-4 gap-y-2 lg:grid-cols-4">
            <Dato label="Sacrificio">
              {resumen.isLoading ? (
                <LoaderCircle className="size-4 animate-spin text-muted-foreground" />
              ) : sacrificio ? (
                fechaCorta(sacrificio)
              ) : (
                '—'
              )}
            </Dato>
            <Dato label="Empaque">{fechaCorta(empaque)}</Dato>
            <Dato label="Vencimiento">{dias > 0 ? fechaCorta(vencimiento) : '—'}</Dato>
            <Dato label="Días">{dias}</Dato>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-1">
              <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Conservación · {temp}</span>
              <div className="flex gap-1 rounded-lg bg-muted p-1">
                {(['refrigerado', 'congelado'] as const).map((c) => (
                  <button
                    key={c}
                    onClick={() => setConservacion(c)}
                    aria-pressed={conservacion === c}
                    className={cn(
                      'h-9 rounded-md px-3 text-sm font-semibold uppercase transition-colors',
                      conservacion === c
                        ? c === 'refrigerado'
                          ? 'bg-sky-500 text-white shadow-sm'
                          : 'bg-blue-700 text-white shadow-sm'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {c}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex flex-col gap-1">
              <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Empaque</span>
              <div className="flex gap-1 rounded-lg bg-muted p-1">
                {[
                  { v: true, t: 'Al vacío' },
                  { v: false, t: 'A granel' },
                ].map((o) => (
                  <button
                    key={o.t}
                    onClick={() => { setAlVacio(o.v); setNetoManual(null); }}
                    aria-pressed={alVacio === o.v}
                    className={cn(
                      'h-9 rounded-md px-3 text-sm font-semibold uppercase transition-colors',
                      alVacio === o.v ? 'bg-primary text-primary-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {o.t}
                  </button>
                ))}
              </div>
            </div>
            <FieldBox label="Ref." className="w-32">
              <input
                value={ref}
                onChange={(e) => setRef(e.target.value.replace(/\D/g, ''))}
                onDoubleClick={keyboard.open}
                inputMode="numeric"
                maxLength={30}
                className="h-9 w-full bg-transparent text-lg font-bold tabular-nums outline-none"
              />
            </FieldBox>
          </div>
          <SelectBodega
            bodegas={bodegasActivas}
            cargando={bodegas.isLoading}
            value={bodegaSel}
            onChange={setBodegaId}
            retoma={{ activo: retoma, onChange: setRetoma }}
            className="max-w-lg"
          />
        </div>

        {equipo.requiereNumero && <AvisoSinEstacion hostname={equipo.hostname} />}
        {bloqueo && (
          <div className="flex shrink-0 items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-900">
            <TriangleAlert className="size-5 shrink-0 text-amber-500" />
            {bloqueo}
          </div>
        )}

        {/* Etiquetas hechas */}
        <div className="flex min-h-[18rem] flex-1 flex-col rounded-xl border border-border bg-card shadow-sm">
          <div className="flex flex-wrap items-center gap-3 px-4 pb-2 pt-3">
            <h3 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
              Etiquetas <span className="tabular-nums text-foreground">({filas.length})</span>
            </h3>
            <label className="flex items-center gap-2 text-sm font-medium">
              <input type="checkbox" checked={imprimir} onChange={(e) => setImprimir(e.target.checked)} className="size-4 accent-[var(--primary)]" />
              Imprimir etiqueta de producto
            </label>
            {borrable && filaSel && (
              <Button
                variant="outline"
                className="ml-auto h-9 border-red-200 text-red-700 hover:bg-red-50"
                disabled={borrarEtiqueta.isPending}
                onClick={() => {
                  if (!exigir('eliminar')) return;
                  borrar(filaSel.id, false);
                }}
              >
                <Trash2 className="size-4" />
                Borrar #{filaSel.pieza}
              </Button>
            )}
          </div>
          <div className="scrollbar-app min-h-0 flex-1 overflow-auto text-sm">
            <table className="w-full whitespace-nowrap tabular-nums">
              <thead className="sticky top-0 bg-muted text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                <tr className="[&>th]:h-9 [&>th]:px-3">
                  <th>Pieza</th>
                  <th>Código de barras</th>
                  <th>Hora</th>
                  <th>Tienda</th>
                  <th>Unds</th>
                  <th className="text-right">Bruto</th>
                  <th className="text-right">Tara</th>
                  <th className="text-right">Neto</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filas.map((f) => (
                  <tr
                    key={f.id}
                    onClick={() => setSeleccionada((s) => (s === f.id ? null : f.id))}
                    title={
                      f.tipo === 'canastilla'
                        ? 'Tocá para reimprimir la etiqueta de la caja'
                        : f.e.canastillaNumero != null
                          ? 'Tocá para reimprimirla o borrarla'
                          : 'Tocá para reimprimirla (se borra desde el módulo Etiquetas)'
                    }
                    className={cn(
                      'h-10 cursor-pointer transition-colors [&>td]:px-3',
                      seleccionada === f.id ? 'bg-primary text-primary-foreground' : 'hover:bg-muted/40',
                    )}
                  >
                    {f.tipo === 'canastilla' ? (
                      <>
                        <td className="font-semibold">
                          <span className="inline-flex items-center gap-1">
                            <Package className="size-4" /> Caja
                          </span>
                        </td>
                        <td className="font-mono font-semibold">{f.c.codigo}</td>
                        <td>{f.c.cerradaAt ? horaDe(f.c.cerradaAt) : '—'}</td>
                        <td>{f.c.tiendaCodigo}</td>
                        <td>{f.c.unds}</td>
                        <td className="text-right">{kg(f.c.brutoKg ?? 0)}</td>
                        <td className="text-right">{kg(f.c.taraKg ?? 0)}</td>
                        <td className="text-right font-bold">{kg(f.c.netoKg)}</td>
                      </>
                    ) : (
                      <>
                        <td className="font-semibold">#{f.e.pieza}</td>
                        <td className="font-mono font-semibold">{f.e.codigo}</td>
                        <td>{horaDe(f.e.createdAt)}</td>
                        <td>{f.e.tiendaCodigo}</td>
                        <td>1</td>
                        <td className="text-right">{kg(f.e.brutoKg)}</td>
                        <td className="text-right">{kg(f.e.taraKg)}</td>
                        <td className="text-right font-bold">{kg(f.e.netoKg)}</td>
                      </>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
            {!filas.length && (
              <p className="p-6 text-center text-sm text-muted-foreground">
                {alVacio && ultimaCanastilla?.cerradaAt
                  ? `Caja cerrada (${ultimaCanastilla.unds} empaques · ${kg(ultimaCanastilla.netoKg)} kg). Pesa el siguiente empaque.`
                  : 'Aún no hay etiquetas de este producto.'}
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Panel de pesaje */}
      <div className="flex min-h-0 flex-col gap-3 overflow-auto rounded-xl border border-border bg-card p-4 shadow-sm">
        {/* Caja abierta */}
        <div
          className={cn('rounded-lg px-3 py-2', llena ? 'bg-amber-50 ring-1 ring-amber-300' : 'bg-muted/50')}
          title={capacidad ? `Cada caja al vacío lleva ${capacidad} empaques (unds x caja del producto).` : undefined}
        >
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Caja
            </span>
            <span className={cn('text-lg font-bold tabular-nums', llena ? 'text-amber-700' : 'text-foreground')}>
              {canastilla?.unds ?? 0}/{(alVacio ? capacidad : 1) || '—'} und
            </span>
          </div>
          <div className="mt-1 h-2 overflow-hidden rounded-full bg-background">
            <div
              className={cn('h-full rounded-full', llena ? 'bg-amber-500' : 'bg-primary')}
              style={{ width: `${capacidad ? Math.min(100, ((canastilla?.unds ?? 0) / (alVacio ? capacidad : 1)) * 100) : 0}%` }}
            />
          </div>
          <div className="mt-1 text-xs text-muted-foreground">
            Neto <b className="tabular-nums text-foreground">{kg(canastilla?.netoKg ?? 0)}</b> kg
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <FieldBox label="Tara (kg)">
            <input
              value={tara}
              onChange={(e) => { setTara(soloDecimal(e.target.value)); setNetoManual(null); }}
              onClick={() => setTecladoTara(true)}
              inputMode="none"
              className={cn(
                'h-10 w-full bg-transparent text-center text-xl font-bold tabular-nums lg:text-2xl outline-none',
                taraDistinta && 'text-red-600',
              )}
            />
            {tecladoTara && <NumericKeypad value={tara} onChange={(v) => { setTara(v); setNetoManual(null); }} onClose={() => setTecladoTara(false)} />}
          </FieldBox>
          <FieldBox label="Bruto (kg)">
            <input
              value={bruto}
              onChange={(e) => { setBruto(soloDecimal(e.target.value)); setNetoManual(null); }}
              onClick={() => setTecladoBruto(true)}
              inputMode="none"
              title="Digita el peso o léelo de la báscula"
              className="h-10 w-full bg-transparent text-center text-xl font-bold tabular-nums lg:text-2xl outline-none"
            />
            {tecladoBruto && <NumericKeypad value={bruto} onChange={(v) => { setBruto(v); setNetoManual(null); }} onClose={() => setTecladoBruto(false)} />}
          </FieldBox>
        </div>
        {taraDistinta && (
          <p className="-mt-1 text-xs font-medium text-red-600">La tara no coincide con la de la caja abierta.</p>
        )}

        <div>
          <label htmlFor="neto-acondicionamiento" className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Neto</label>
          <div
            title="Puedes digitar el neto; el bruto se ajusta según la tara y el empaque."
            className="mt-1 flex items-baseline justify-end gap-2 rounded-xl border-2 border-primary/40 bg-muted/30 px-4 py-3"
          >
            <input
              id="neto-acondicionamiento"
              value={netoManual ?? netoTexto}
              onChange={(e) => editarNeto(e.target.value)}
              onClick={() => setTecladoNeto(true)}
              onBlur={() => setNetoManual(null)}
              inputMode="none"
              maxLength={10}
              className="min-w-0 w-full bg-transparent text-right text-3xl font-bold tabular-nums outline-none lg:text-4xl xl:text-5xl"
            />
            <span className="text-xl font-semibold text-muted-foreground">kg</span>
            {tecladoNeto && <NumericKeypad value={netoManual ?? netoTexto} onChange={editarNeto} onClose={() => { setTecladoNeto(false); setNetoManual(null); }} />}
          </div>
        </div>
        {error && <p className="-mt-1 text-xs font-medium text-red-600">{error}</p>}

        <Button variant="outline" className="h-12 text-base" onClick={() => { setNetoManual(null); void leerBascula(); }} disabled={leyendo}>
          {leyendo ? <LoaderCircle className="size-5 animate-spin" /> : <Gauge className="size-5" />}
          {leyendo ? 'Esperando peso estable…' : 'Leer báscula'}
        </Button>
        {alVacio ? (
          <>
            <Button
              className="h-14 text-base"
              onClick={() => void etiquetar()}
              disabled={etiquetaDeshabilitada}
              title={seleccionada ? 'Reimprimir la etiqueta seleccionada' : (bloqueo ?? 'Etiquetar producto')}
            >
              {imprimiendo ? <LoaderCircle className="size-5 animate-spin" /> : <Barcode className="size-5" />}
              {seleccionada ? (canastillaSel ? 'Reimprimir caja' : 'Reimprimir etiqueta') : 'Etiqueta pieza'}
            </Button>
            <Button
              variant="outline"
              className={cn('h-12 text-base', bloqueo && 'animate-pulse border-amber-500 bg-amber-50 text-amber-900')}
              onClick={() => canastilla && void cerrar(canastilla.id)}
              disabled={imprimiendo || cerrarCanastilla.isPending || !canastilla}
              title={
                canastilla
                  ? `Cerrar ya la caja (${canastilla.unds} und) e imprimir su etiqueta`
                  : 'No hay caja abierta'
              }
            >
              {cerrarCanastilla.isPending ? <LoaderCircle className="size-5 animate-spin" /> : <Package className="size-5" />}
              Cerrar caja
            </Button>
          </>
        ) : seleccionada ? (
          <Button className="h-14 text-base" onClick={() => void etiquetar()} disabled={imprimiendo}>
            {imprimiendo ? <LoaderCircle className="size-5 animate-spin" /> : <Printer className="size-5" />}
            {canastillaSel ? 'Reimprimir caja' : 'Reimprimir etiqueta'}
          </Button>
        ) : (
          <Button
            className="h-14 text-base"
            onClick={() => void etiquetarCaja()}
            disabled={imprimiendo || cerrarCanastilla.isPending || netoKg <= 0 || !!bloqueo}
            title={bloqueo ?? 'Registrar la caja e imprimir sus 2 etiquetas'}
          >
            {cerrarCanastilla.isPending || imprimiendo ? <LoaderCircle className="size-5 animate-spin" /> : <Package className="size-5" />}
            Registrar caja
          </Button>
        )}
        <Button type="button" variant="outline" className="h-12 text-base" onClick={abrirTirilla} disabled={imprimiendo}>
          <Printer className="size-5" />
          Etiquetas en tirilla
        </Button>
        {/* A granel la caja se cierra sola; si quedó abierta (p. ej. falló la impresión), se cierra aquí. */}
        {!alVacio && !seleccionada && canastilla && (
          <Button
            variant="outline"
            className="h-12 animate-pulse border-amber-500 bg-amber-50 text-base text-amber-900"
            onClick={() => void cerrar(canastilla.id)}
            disabled={imprimiendo || cerrarCanastilla.isPending}
            title={`Cerrar la caja abierta (${canastilla.unds} und) e imprimir sus etiquetas`}
          >
            {cerrarCanastilla.isPending ? <LoaderCircle className="size-5 animate-spin" /> : <Package className="size-5" />}
            Cerrar caja
          </Button>
        )}

        <div className="mt-auto space-y-2">
          <button
            type="button"
            onClick={() => {
              if (!exigir('reimprimir')) return;
              if (ultimaEsCanastilla && ultimaCanastilla) void imprimirCanastilla(ultimaCanastilla, true);
              else if (ultima) void reimprimir(ultima);
            }}
            disabled={(!ultima && !ultimaEsCanastilla) || imprimiendo}
            title={ultima || ultimaEsCanastilla ? 'Tocá para reimprimir la última etiqueta' : undefined}
            className="flex w-full items-center justify-between gap-2 rounded-lg bg-muted/50 px-3 py-2 text-left hover:bg-muted disabled:cursor-default disabled:hover:bg-muted/50"
          >
            <span className="min-w-0">
              <span className="block text-xs font-semibold uppercase tracking-wide text-muted-foreground">Última etiqueta</span>
              <span className="block truncate text-sm tabular-nums">
                {ultimaEsCanastilla && ultimaCanastilla
                  ? `Caja · ${ultimaCanastilla.unds} und · ${kg(ultimaCanastilla.netoKg)} kg · ${horaDe(ultimaCanastilla.cerradaAt!)}`
                  : ultima
                    ? `#${ultima.pieza} · ${kg(ultima.netoKg)} kg · ${horaDe(ultima.createdAt)}`
                    : '—'}
              </span>
            </span>
            {(ultima || ultimaEsCanastilla) && <Printer className="size-4 shrink-0 text-muted-foreground" />}
          </button>
          <button
            type="button"
            onClick={() => ultimaCanastilla && exigir('reimprimir') && void imprimirCanastilla(ultimaCanastilla, true)}
            disabled={!ultimaCanastilla}
            title={ultimaCanastilla ? 'Tocá para reimprimir la etiqueta de la caja' : undefined}
            className="flex w-full items-center justify-between gap-2 rounded-lg bg-muted/50 px-3 py-2 text-left hover:bg-muted disabled:cursor-default disabled:hover:bg-muted/50"
          >
            <span className="min-w-0">
              <span className="block text-xs font-semibold uppercase tracking-wide text-muted-foreground">Último empaque</span>
              <span className="block truncate text-sm tabular-nums">
                {ultimaCanastilla
                  ? `Caja · T${ultimaCanastilla.tiendaCodigo} · ${ultimaCanastilla.unds} und · ${kg(ultimaCanastilla.netoKg)} kg`
                  : '—'}
              </span>
            </span>
            {ultimaCanastilla && <Printer className="size-4 shrink-0 text-muted-foreground" />}
          </button>
        </div>
      </div>

      {tirillaAbierta && (
        <Dialog open onClose={() => { setTirillaAbierta(false); setTecladoTirilla(false); }} sinCerrar={imprimiendo} title="Etiquetas en tirilla" className="max-w-md">
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Todas llevarán la referencia {ref} como código, {netoTexto} kg por etiqueta y la misma cantidad de piezas.
              Al final se imprime una canastilla genérica con el peso total y un código reservado.
              No crea inventario: el código de la canastilla no se puede despachar en SIGPRO.
            </p>
            <FieldBox label="Cantidad de piezas y etiquetas">
              <input
                autoFocus
                value={piezasTirilla}
                onChange={(e) => setPiezasTirilla(e.target.value.replace(/\D/g, '').slice(0, 4))}
                onClick={() => setTecladoTirilla(true)}
                inputMode="numeric"
                disabled={imprimiendo}
                className="h-12 w-full bg-transparent text-center text-2xl font-bold tabular-nums outline-none"
              />
              {tecladoTirilla && (
                <NumericKeypad value={piezasTirilla} onChange={(v) => setPiezasTirilla(v.replace(/\D/g, '').slice(0, 4))} onClose={() => setTecladoTirilla(false)} />
              )}
            </FieldBox>
            {errorTirilla && <p role="alert" className="text-sm font-medium text-red-600">{errorTirilla}</p>}
            <Button type="button" className="h-12 w-full text-base" disabled={imprimiendo} onClick={() => void imprimirTirilla()}>
              {imprimiendo ? <LoaderCircle className="size-5 animate-spin" /> : <Printer className="size-5" />}
              Imprimir tirilla
            </Button>
          </div>
        </Dialog>
      )}

      {confirmarBorrado && (
        <Dialog open onClose={() => setConfirmarBorrado(null)} title="¿Borrar esta etiqueta?" className="max-w-lg">
          <div className="space-y-4">
            <p className="text-base">
              El paquete <b>#{confirmarBorrado.pieza}</b> ({kg(confirmarBorrado.netoKg)} kg) está en la{' '}
              <b>caja</b> que ya estaba cerrada.
            </p>
            <p className="rounded-md border-2 border-amber-400 bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-900">
              Si lo borras, esa caja se reabre: habrá que cerrarla de nuevo y
              reimprimir su etiqueta.
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setConfirmarBorrado(null)}>
                No
              </Button>
              <Button variant="destructive" disabled={borrarEtiqueta.isPending} onClick={() => borrar(confirmarBorrado.id, true)}>
                <Trash2 className="size-4" />
                {borrarEtiqueta.isPending ? 'Borrando…' : 'Sí, borrar'}
              </Button>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  );
}

function Dato({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className="truncate text-base font-semibold tabular-nums">{children}</div>
    </div>
  );
}
