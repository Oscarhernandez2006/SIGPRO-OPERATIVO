import { useEffect, useRef, useState } from 'react';
import {
  Save,
  Eraser,
  Pencil,
  Printer,
  Lock,
  Hash,
  Package,
  ArrowDownToLine,
  ArrowUpFromLine,
  Scale,
  Sigma,
  Inbox,
  LoaderCircle,
  RefreshCw,
  Dices,
  Trash2,
  Search,
  Check,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input, Label } from '@/components/ui/input';
import { Tabs, type TabItem } from '@/components/ui/tabs';
import { StatValue, StatInput } from '@/components/ui/stat';
import { useKeyboard } from '@/components/keyboard/keyboard-context';
import { KeyboardField } from '@/components/keyboard/KeyboardField';
import { PesoEnCamionIcon } from '@/components/icons/PesoEnCamionIcon';
import { useAuth } from '@/features/auth/auth-context';
import logoSantaCruz from '@/assets/logo-santacruz.png';
import { ProcedenciaModal } from './ProcedenciaModal';
import { ProveedorModal } from './ProveedorModal';
import { ClienteModal } from './ClienteModal';
import { ConductorModal } from './ConductorModal';
import { GuiasCerradas } from './GuiasCerradas';
import {
  usePesoCamionAbiertas,
  usePesoCamionCerradas,
  useCreatePesoCamion,
  useUpdatePesoCamion,
  useClosePesoCamion,
  useDeletePesoCamion,
  getNextTempGuia,
  formatReferencia,
  type PesoCamionGuia,
  type SavePesoCamionInput,
} from './api';
import { downloadReciboPdf, fechaHoraRecibo } from './recibo-print';
import { readScale, getSavedScalePort, getSavedScaleBaud } from '@/lib/device';
import { cn, plantToday as today, soloDecimal } from '@/lib/utils';
import { usePermiso } from '@/lib/permisos';

function kg(n: number) {
  return n.toLocaleString('es-CO', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
}

const fieldClass = 'h-9 pr-11';
const areaClass = cn(
  'flex min-h-[64px] w-full rounded-md border border-input bg-card px-3 py-2 pr-11 text-sm shadow-sm transition-colors',
  'placeholder:text-muted-foreground resize-none',
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
  'disabled:cursor-not-allowed disabled:opacity-50',
);

function num(s: string) {
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : 0;
}
function fmt(n: number) {
  return Number.isInteger(n) ? String(n) : n.toFixed(2);
}

// Nombre visible de una guía: su número de orden (consecutivo) y la referencia del ganado/finca.
function nombreGuia(g: PesoCamionGuia) {
  return g.referenciaLote
    ? `${formatReferencia(g.reference)} (ref. ${g.referenciaLote})`
    : formatReferencia(g.reference);
}

export function PesoEnCamionPage() {
  const keyboard = useKeyboard();
  const { user } = useAuth();
  const { exigir } = usePermiso('/peso-en-camion');
  const [tab, setTab] = useState('guias');

  const [fecha, setFecha] = useState(today());
  const [guia, setGuia] = useState('');
  const [referenciaLote, setReferenciaLote] = useState('');
  const [procedencia, setProcedencia] = useState('');
  const [procModalOpen, setProcModalOpen] = useState(false);
  const [proveedor, setProveedor] = useState('');
  const [provModalOpen, setProvModalOpen] = useState(false);
  const [cliente, setCliente] = useState('');
  const [cliModalOpen, setCliModalOpen] = useState(false);
  const [placa, setPlaca] = useState('');
  const [conductor, setConductor] = useState('');
  const [condModalOpen, setCondModalOpen] = useState(false);
  const [observaciones, setObservaciones] = useState('');
  const [cantidad, setCantidad] = useState('');
  const [entrada, setEntrada] = useState('');
  const [salida, setSalida] = useState('');
  // Campo que está tomando el peso de la báscula (puerto COM).
  const [readingField, setReadingField] = useState<'entrada' | 'salida' | null>(null);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  // Aviso breve de confirmación tras guardar (el formulario se limpia enseguida).
  const [notice, setNotice] = useState<string | null>(null);
  const noticeTimer = useRef<number | null>(null);

  // Guía cargada en el formulario para editar (null = guía nueva).
  const [editingId, setEditingId] = useState<string | null>(null);
  // Guía resaltada en la lista (para editar / imprimir / bloquear).
  const [selectedGuia, setSelectedGuia] = useState<PesoCamionGuia | null>(null);
  // El aviso de "guía seleccionada" se muestra unos segundos y se oculta solo.
  const [avisoSeleccion, setAvisoSeleccion] = useState(false);
  useEffect(() => {
    if (!selectedGuia) return setAvisoSeleccion(false);
    setAvisoSeleccion(true);
    const t = window.setTimeout(() => setAvisoSeleccion(false), 4000);
    return () => window.clearTimeout(t);
  }, [selectedGuia?.id]);

  const abiertas = usePesoCamionAbiertas();
  const cerradas = usePesoCamionCerradas();
  const createGuia = useCreatePesoCamion();
  const updateGuia = useUpdatePesoCamion();
  const closeGuia = useClosePesoCamion();
  const deleteGuia = useDeletePesoCamion();

  // Totales derivados (solo tienen sentido cuando ya hay peso de salida).
  const haySalida = salida.trim() !== '';
  const neto = haySalida ? num(entrada) - num(salida) : 0;
  const cantNum = num(cantidad);
  const prom = haySalida && cantNum > 0 ? neto / cantNum : 0;

  useEffect(() => {
    const payload = {
      date: fecha,
      guia: guia.trim(),
      neto,
      cantidad: cantNum,
      updatedAt: Date.now(),
    };

    window.localStorage.setItem('frigo:last-peso-camion', JSON.stringify(payload));
  }, [fecha, guia, neto, cantNum]);

  // Al editar cualquier campo, el guardado deja de estar vigente.
  useEffect(() => {
    setSaved(false);
  }, [
    fecha,
    guia,
    referenciaLote,
    procedencia,
    proveedor,
    cliente,
    placa,
    conductor,
    observaciones,
    cantidad,
    entrada,
    salida,
  ]);

  const savedText = saved ? 'text-emerald-600 font-medium' : undefined;

  function buildInput(): SavePesoCamionInput {
    return {
      date: fecha || undefined,
      guia: guia.trim() || undefined,
      referenciaLote: referenciaLote.trim() || undefined,
      procedencia: procedencia.trim() || undefined,
      proveedor: proveedor.trim() || undefined,
      cliente: cliente.trim() || undefined,
      placa: placa.trim() || undefined,
      conductor: conductor.trim() || undefined,
      observaciones: observaciones.trim() || undefined,
      cantidad: cantidad ? parseInt(cantidad, 10) : undefined,
      entrada: entrada ? parseFloat(entrada) : undefined,
      salida: salida ? parseFloat(salida) : undefined,
      neto,
      pesoPromedioKg: prom,
    };
  }

  // Vacía el formulario para empezar una guía nueva.
  function resetForm() {
    setEditingId(null);
    setSelectedGuia(null);
    setFecha(today());
    setGuia('');
    setReferenciaLote('');
    setProcedencia('');
    setProveedor('');
    setCliente('');
    setPlaca('');
    setConductor('');
    setObservaciones('');
    setCantidad('');
    setEntrada('');
    setSalida('');
    setSaved(false);
    setSaveError(null);
  }

  function showNotice(msg: string) {
    setNotice(msg);
    if (noticeTimer.current) window.clearTimeout(noticeTimer.current);
    noticeTimer.current = window.setTimeout(() => setNotice(null), 4000);
  }

  // Toma el peso desde la báscula (puerto COM) para Entrada/Salida.
  async function leerPeso(field: 'entrada' | 'salida') {
    if (readingField) return;
    setSaveError(null);
    setReadingField(field);
    try {
      const port = getSavedScalePort() ?? undefined;
      const baudRate = getSavedScaleBaud() ?? undefined;
      const result = await readScale({ timeoutMs: 5000, port, baudRate });
      if (result.ok && result.value !== null) {
        const value = result.value.toFixed(2);
        if (field === 'entrada') setEntrada(value);
        else setSalida(value);
        return;
      }
      if (result.trama) {
        setSaveError(`No se pudo tomar el peso. Última trama recibida: "${result.trama}"`);
        return;
      }
      throw new Error(result.error ?? 'scale_not_found');
    } catch (e) {
      setSaveError(
        (e as Error)?.message === 'scale_not_found'
          ? 'No se detectó la báscula. Revisa la conexión y el puerto COM.'
          : 'No se pudo leer la báscula. Revisa la conexión y el puerto COM.',
      );
    } finally {
      setReadingField(null);
    }
  }

  useEffect(
    () => () => {
      if (noticeTimer.current) window.clearTimeout(noticeTimer.current);
    },
    [],
  );

  async function guardar() {
    setSaveError(null);

    // Todos los campos son obligatorios salvo Observaciones/Detalles y Salida:
    // la salida se registra después (al retornar el camión) y se exige al cerrar.
    const faltantes: string[] = [];
    if (!guia.trim()) faltantes.push('Guía de movilización');
    if (!referenciaLote.trim()) faltantes.push('Referencia');
    if (!procedencia.trim()) faltantes.push('Procedencia');
    if (!proveedor.trim()) faltantes.push('Proveedor');
    if (!cliente.trim()) faltantes.push('Cliente');
    if (!placa.trim()) faltantes.push('Placa');
    if (!conductor.trim()) faltantes.push('Conductor');
    if (!cantidad.trim()) faltantes.push('Cant.');
    if (!entrada.trim()) faltantes.push('Entrada');
    if (faltantes.length > 0) {
      setSaveError(`Faltan campos obligatorios: ${faltantes.join(', ')}.`);
      return;
    }

    try {
      let guardada: PesoCamionGuia;
      if (editingId) {
        guardada = await updateGuia.mutateAsync({
          id: editingId,
          input: buildInput(),
        });
      } else {
        guardada = await createGuia.mutateAsync(buildInput());
      }
      // Limpia enseguida para poder capturar la siguiente guía.
      resetForm();
      showNotice(`Guía ${nombreGuia(guardada)} guardada. Listo para la siguiente.`);
    } catch (err) {
      const detail = (
        err as { response?: { data?: { message?: string | string[] } } }
      ).response?.data?.message;
      setSaveError(
        Array.isArray(detail) ? detail.join(' ') : detail || 'No se pudo guardar la guía.',
      );
    }
  }

  function loadGuia(g: PesoCamionGuia) {
    setEditingId(g.id);
    setSelectedGuia(g);
    setFecha(g.date);
    setGuia(g.guia ?? '');
    setReferenciaLote(g.referenciaLote ?? '');
    setProcedencia(g.procedencia ?? '');
    setProveedor(g.proveedor ?? '');
    setCliente(g.cliente ?? '');
    setPlaca(g.placa ?? '');
    setConductor(g.conductor ?? '');
    setObservaciones(g.observaciones ?? '');
    setCantidad(g.cantidad != null ? String(g.cantidad) : '');
    setEntrada(g.entrada != null ? String(g.entrada) : '');
    setSalida(g.salida != null ? String(g.salida) : '');
    setSaveError(null);
    setNotice(null);
  }

  function limpiar() {
    resetForm();
    setNotice(null);
  }

  // El lápiz carga la guía seleccionada en el formulario para editarla.
  function editar() {
    if (selectedGuia) loadGuia(selectedGuia);
  }

  // Genera un consecutivo de guía temporal (TEMP-1, TEMP-2…) para camiones sin guía.
  async function guiaTemporal() {
    try {
      setGuia(await getNextTempGuia());
    } catch {
      setSaveError('No se pudo generar la guía temporal.');
    }
  }

  // Clic en fila: selecciona; si ya estaba seleccionada, deselecciona.
  // Si se estaba editando esa misma guía, cancela la edición.
  function toggleSelect(g: PesoCamionGuia) {
    if (selectedGuia?.id === g.id) {
      if (editingId === g.id) resetForm();
      else setSelectedGuia(null);
    } else {
      setSelectedGuia(g);
    }
  }

  // El candado cierra la guía: sale de “Guías abiertas”.
  async function cerrar() {
    if (!selectedGuia) return;
    const id = selectedGuia.id;
    const nombre = nombreGuia(selectedGuia);
    if (!window.confirm(`¿Estás seguro que quieres cerrar la guía ${nombre} en Peso en Camión?`)) return;
    setSaveError(null);
    try {
      await closeGuia.mutateAsync(id);
      if (editingId === id) resetForm();
      setSelectedGuia(null);
      showNotice(`Guía ${nombre} cerrada.`);
    } catch (err) {
      const detail = (
        err as { response?: { data?: { message?: string | string[] } } }
      ).response?.data?.message;
      setSaveError(
        Array.isArray(detail) ? detail.join(' ') : detail || 'No se pudo cerrar la guía.',
      );
    }
  }

  // La papelera borra una guía abierta digitada por error.
  async function borrar() {
    if (!selectedGuia) return;
    const id = selectedGuia.id;
    const nombre = selectedGuia.guia ?? formatReferencia(selectedGuia.reference);
    if (
      !window.confirm(
        `¿Seguro que querés borrar la guía ${nombre} (${nombreGuia(selectedGuia)})? Esta acción no se puede deshacer.`,
      )
    )
      return;
    setSaveError(null);
    try {
      await deleteGuia.mutateAsync(id);
      if (editingId === id) resetForm();
      setSelectedGuia(null);
      showNotice(`Guía ${nombre} borrada.`);
    } catch (err) {
      const detail = (
        err as { response?: { data?: { message?: string | string[] } } }
      ).response?.data?.message;
      setSaveError(
        Array.isArray(detail) ? detail.join(' ') : detail || 'No se pudo borrar la guía.',
      );
    }
  }

  function reciboFromForm() {
    // Peso igual al guardado: su hora de báscula; peso nuevo aún sin guardar: la hora actual.
    const horaDe = (valor: string, guardado: number | null | undefined, at: string | null | undefined) =>
      num(valor) > 0 ? fechaHoraRecibo(guardado === num(valor) && at ? at : new Date().toISOString()) : '';
    return {
      guia,
      fecha,
      fechaIngreso: horaDe(entrada, selectedGuia?.entrada, selectedGuia?.entradaAt) || fecha,
      fechaSalida: horaDe(salida, selectedGuia?.salida, selectedGuia?.salidaAt),
      proveedor,
      procedencia,
      cliente,
      referencia: [
        selectedGuia ? formatReferencia(selectedGuia.reference) : '',
        referenciaLote.trim(),
      ]
        .filter(Boolean)
        .join(' · '),
      placa,
      conductor,
      entrada: kg(num(entrada)),
      salida: kg(num(salida)),
      neto: kg(neto),
      cantidad: cantidad || '0',
      prom: kg(prom),
      observaciones,
      operario: user?.fullName ?? '',
      impreso: new Date().toLocaleString('es-CO'),
      logoUrl: new URL(logoSantaCruz, window.location.href).href,
    };
  }

  function reciboFromGuia(g: PesoCamionGuia) {
    const gNeto = (g.entrada ?? 0) - (g.salida ?? 0);
    const gProm = g.cantidad && g.cantidad > 0 ? gNeto / g.cantidad : 0;
    return {
      guia: g.guia ?? '',
      fecha: g.date,
      fechaIngreso: fechaHoraRecibo(g.entradaAt) || g.date,
      fechaSalida: fechaHoraRecibo(g.salidaAt),
      proveedor: g.proveedor ?? '',
      procedencia: g.procedencia ?? '',
      cliente: g.cliente ?? '',
      referencia: [formatReferencia(g.reference), g.referenciaLote ?? '']
        .filter(Boolean)
        .join(' · '),
      placa: g.placa ?? '',
      conductor: g.conductor ?? '',
      entrada: kg(g.entrada ?? 0),
      salida: kg(g.salida ?? 0),
      neto: kg(gNeto),
      cantidad: g.cantidad != null ? String(g.cantidad) : '0',
      prom: kg(gProm),
      observaciones: g.observaciones ?? '',
      operario: user?.fullName ?? '',
      impreso: new Date().toLocaleString('es-CO'),
      logoUrl: new URL(logoSantaCruz, window.location.href).href,
    };
  }

  // Imprime la guía seleccionada (o el formulario si se está editando/creando).
  function imprimir() {
    const data =
      !editingId && selectedGuia ? reciboFromGuia(selectedGuia) : reciboFromForm();
    void downloadReciboPdf(data);
  }

  // En orden de llegada: la primera guía registrada arriba.
  const guiasAbiertas = [...(abiertas.data ?? [])].sort(
    (a, b) => a.date.localeCompare(b.date) || a.reference - b.reference,
  );
  const [busqueda, setBusqueda] = useState('');
  const q = busqueda.trim().toLowerCase();
  const guiasVisibles = q
    ? guiasAbiertas.filter((g) =>
        [formatReferencia(g.reference), g.referenciaLote, g.placa, g.guia, g.procedencia, g.proveedor, g.cliente, g.conductor]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
          .includes(q),
      )
    : guiasAbiertas;
  const tabs: TabItem[] = [
    { value: 'guias', label: `Guías abiertas (${guiasAbiertas.length})` },
    { value: 'cerradas', label: `Guías cerradas${cerradas.data ? ` (${cerradas.data.length})` : ''}` },
    { value: 'observaciones', label: 'Observaciones' },
  ];
  const saving = createGuia.isPending || updateGuia.isPending;

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 alto-md:gap-2.5">
      {/* Encabezado + barra de acciones */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-4 alto-md:gap-2">
        <div className="flex items-center gap-3">
          <PesoEnCamionIcon className="size-9 alto-md:size-8" />
          <div>
            <h1 className="text-2xl font-semibold tracking-tight alto-md:text-xl">
              Báscula Camionera
            </h1>
            <p className="mt-0.5 text-sm text-muted-foreground alto-md:hidden">
              Recibo de materia prima — pesaje en camión.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="lg"
            className="h-10 px-4 text-base sm:h-12 sm:px-6 [&_svg]:size-6 alto-md:sm:h-10 alto-md:sm:px-4"
            title="Guardar toda la información"
            onClick={guardar}
            disabled={saving}
          >
            {saving ? (
              <LoaderCircle className="size-5 animate-spin" />
            ) : (
              <Save className="size-5" />
            )}
            {editingId ? 'Actualizar' : 'Guardar'}
          </Button>
          <Button
            variant="outline"
            size="icon"
            className="size-10 sm:size-12 [&_svg]:size-6 sm:[&_svg]:size-7"
            title="Nueva guía / limpiar"
            onClick={limpiar}
          >
            <Eraser className="size-5" />
          </Button>
          <span className="mx-1 hidden h-10 w-px bg-border sm:block" />
          <Button
            variant="outline"
            size="icon"
            className="size-10 sm:size-12 [&_svg]:size-6 sm:[&_svg]:size-7"
            title="Editar guía seleccionada"
            onClick={() => exigir('editar') && editar()}
            disabled={!selectedGuia}
          >
            <Pencil className="size-5" />
          </Button>
          <Button
            variant="outline"
            size="icon"
            className="size-10 sm:size-12 [&_svg]:size-6 sm:[&_svg]:size-7"
            title="Imprimir recibo (PDF)"
            onClick={imprimir}
            disabled={!selectedGuia && !editingId}
          >
            <Printer className="size-5" />
          </Button>
          <Button
            variant="outline"
            size="icon"
            className="size-10 sm:size-12 [&_svg]:size-6 sm:[&_svg]:size-7"
            title="Cerrar guía seleccionada"
            onClick={() => exigir('cerrar') && cerrar()}
            disabled={!selectedGuia || closeGuia.isPending}
          >
            <Lock className="size-5" />
          </Button>
          <Button
            variant="outline"
            size="icon"
            className="size-10 sm:size-12 [&_svg]:size-6 sm:[&_svg]:size-7 text-red-600 hover:bg-red-50 hover:text-red-700"
            title="Borrar guía seleccionada"
            onClick={() => exigir('eliminar') && borrar()}
            disabled={!selectedGuia || deleteGuia.isPending}
          >
            {deleteGuia.isPending ? (
              <LoaderCircle className="size-5 animate-spin" />
            ) : (
              <Trash2 className="size-5" />
            )}
          </Button>
          <Button
            variant="outline"
            size="icon"
            className="size-10 sm:size-12 [&_svg]:size-6 sm:[&_svg]:size-7"
            title="Refrescar guías"
            onClick={() => {
              abiertas.refetch();
              cerradas.refetch();
            }}
            disabled={abiertas.isFetching}
          >
            <RefreshCw
              className={cn('size-5', abiertas.isFetching && 'animate-spin')}
            />
          </Button>
        </div>
      </div>

      {/* Avisos flotantes: no empujan el formulario ni la tabla */}
      <div className="pointer-events-none fixed left-1/2 top-20 z-50 flex w-[30rem] max-w-[calc(100vw-1.5rem)] sm:top-24 -translate-x-1/2 flex-col gap-2">
        {saveError && (
          <div className="pointer-events-auto flex items-start gap-3 rounded-xl border border-red-200 bg-white px-4 py-3 text-sm font-medium text-red-700 shadow-lg animate-in fade-in-0 slide-in-from-top-2">
            <span className="flex-1">{saveError}</span>
            <button type="button" onClick={() => setSaveError(null)} aria-label="Cerrar" className="shrink-0 text-red-400 hover:text-red-700">
              <X className="size-4" />
            </button>
          </div>
        )}
        {notice && (
          <div className="pointer-events-auto flex items-center gap-2 rounded-xl border border-emerald-200 bg-white px-4 py-3 text-sm font-medium text-emerald-700 shadow-lg animate-in fade-in-0 slide-in-from-top-2">
            <Save className="size-4 shrink-0" />
            {notice}
          </div>
        )}
        {editingId && (
          <div className="pointer-events-auto flex items-center gap-2 rounded-xl border border-amber-200 bg-white px-4 py-3 text-sm font-medium text-amber-700 shadow-lg">
            <Pencil className="size-4 shrink-0" />
            Editando la guía {selectedGuia ? nombreGuia(selectedGuia) : '—'}. Guardá para aplicar los cambios.
          </div>
        )}
        {!editingId && selectedGuia && avisoSeleccion && (
          <div className="pointer-events-auto flex items-center gap-2 rounded-xl border border-border bg-white px-4 py-3 text-sm font-medium text-foreground shadow-lg animate-in fade-in-0 slide-in-from-top-2">
            <Check className="size-4 shrink-0 text-primary" />
            <span>
              Guía {nombreGuia(selectedGuia)} seleccionada. Usá el lápiz para editarla, imprimir o la papelera para
              borrarla.
            </span>
          </div>
        )}
      </div>

      {/* Datos de la guía */}
      <Card className="shrink-0 p-4 alto-md:p-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[150px_1fr] alto-md:gap-2">
          <div className="space-y-1">
            <Label htmlFor="fecha">Fecha</Label>
            <Input
              id="fecha"
              type="date"
              className={fieldClass}
              value={fecha}
              onChange={(e) => setFecha(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="guia">Guía de movilización</Label>
            <KeyboardField
              extra={
                <button
                  type="button"
                  aria-label="Generar guía temporal"
                  title="Generar guía temporal (TEMP-…)"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={guiaTemporal}
                  className="flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                >
                  <Dices className="size-5" />
                </button>
              }
            >
              <Input
                id="guia"
                className={cn(fieldClass, 'pr-[4.75rem]', savedText)}
                placeholder="Escribí el número de guía…"
                value={guia}
                onChange={(e) => setGuia(e.target.value)}
                onDoubleClick={keyboard.open}
                autoComplete="off"
              />
            </KeyboardField>
          </div>
        </div>

        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3 alto-md:mt-2 alto-md:gap-2">
          <div className="space-y-1">
            <Label htmlFor="procedencia">Procedencia</Label>
            <Input
              id="procedencia"
              className={cn('h-9 cursor-pointer', savedText)}
              readOnly
              placeholder="Tocá para seleccionar…"
              value={procedencia}
              onClick={() => setProcModalOpen(true)}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="proveedor">Proveedor</Label>
            <Input
              id="proveedor"
              className={cn('h-9 cursor-pointer', savedText)}
              readOnly
              placeholder="Tocá para seleccionar…"
              value={proveedor}
              onClick={() => setProvModalOpen(true)}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="cliente">Cliente</Label>
            <Input
              id="cliente"
              className={cn('h-9 cursor-pointer', savedText)}
              readOnly
              placeholder="Tocá para seleccionar…"
              value={cliente}
              onClick={() => setCliModalOpen(true)}
            />
          </div>
        </div>

        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3 alto-md:mt-2 alto-md:gap-2">
          <div className="space-y-1">
            <Label htmlFor="placa">Placa</Label>
            <KeyboardField>
              <Input
                id="placa"
                className={cn(fieldClass, savedText)}
                placeholder="Placa del vehículo"
                value={placa}
                onChange={(e) => setPlaca(e.target.value.toUpperCase())}
                onDoubleClick={keyboard.open}
              />
            </KeyboardField>
          </div>
          <div className="space-y-1 sm:col-span-2">
            <Label htmlFor="conductor">Conductor</Label>
            <Input
              id="conductor"
              className={cn('h-9 cursor-pointer', savedText)}
              readOnly
              placeholder="Doble clic para seleccionar…"
              value={conductor}
              onDoubleClick={() => setCondModalOpen(true)}
            />
          </div>
        </div>
      </Card>

      {/* Totales */}
      <div className="grid shrink-0 auto-rows-fr grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6 alto-md:gap-2">
        {/* Referencia del ganado/finca (lote): campo adicional que digita el usuario */}
        <StatInput
          icon={Hash}
          label="Referencia"
          value={referenciaLote}
          onChange={(v) => setReferenciaLote(v.toUpperCase())}
          onKeyboard={keyboard.open}
          placeholder="—"
          inputMode="text"
        />
        <StatInput
          icon={Package}
          label="Cant."
          value={cantidad}
          onChange={(v) => setCantidad(v.replace(/[^\d]/g, ''))}
          onKeyboard={keyboard.open}
        />
        <StatInput
          icon={ArrowDownToLine}
          label={readingField === 'entrada' ? 'Entrada (leyendo…)' : 'Entrada (kg)'}
          tone="text-red-600"
          value={entrada}
          onChange={(v) => setEntrada(soloDecimal(v))}
          onKeyboard={() => leerPeso('entrada')}
        />
        <StatInput
          icon={ArrowUpFromLine}
          label={readingField === 'salida' ? 'Salida (leyendo…)' : 'Salida (kg)'}
          tone="text-blue-600"
          value={salida}
          onChange={(v) => setSalida(soloDecimal(v))}
          onKeyboard={() => leerPeso('salida')}
        />
        {/* Calculados */}
        <StatValue
          icon={Scale}
          label="Neto (kg)"
          tone="text-emerald-600"
          value={haySalida ? fmt(neto) : '—'}
        />
        <StatValue icon={Sigma} label="Prom. (kg)" value={haySalida ? fmt(prom) : '—'} />
      </div>

      {/* Guías abiertas / Observaciones */}
      {/* Alto mínimo: pestañas + buscador + encabezado + 5 filas sin scroll interno.
          En pantallas bajas (POS) el mínimo se reduce para que la tabla no quede fuera de la vista. */}
      <Card className="flex min-h-[25rem] flex-1 flex-col overflow-hidden alto-md:min-h-[12rem]">
        <div className="shrink-0 px-4 pt-2">
          <Tabs tabs={tabs} value={tab} onChange={setTab} />
        </div>

        {tab === 'guias' ? (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex shrink-0 flex-wrap items-center gap-2 px-4 py-3 sm:gap-3">
              <div className="relative w-full max-w-md">
                <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={busqueda}
                  onChange={(e) => setBusqueda(e.target.value)}
                  placeholder="Buscar placa, guía, proveedor, cliente…"
                  className="h-10 pl-9"
                />
              </div>
              <span className="ml-auto text-sm text-muted-foreground">
                {q ? `${guiasVisibles.length} de ${guiasAbiertas.length}` : guiasAbiertas.length} guía
                {guiasAbiertas.length === 1 ? '' : 's'} abierta{guiasAbiertas.length === 1 ? '' : 's'}
              </span>
            </div>
          <div className="scrollbar-app min-h-0 flex-1 overflow-auto border-t border-border">
            <table className="w-full min-w-[56rem] text-sm">
            <thead className="sticky top-0 z-10 bg-muted/80 backdrop-blur">
              <tr className="border-b border-border text-left text-[0.8rem] font-semibold text-foreground/70 [&>th]:h-10 [&>th]:px-3 [&>th]:whitespace-nowrap">
                <th className="w-10" />
                <th>Registro</th>
                <th>Placa</th>
                <th>Procedencia / proveedor</th>
                <th>Cliente</th>
                <th className="text-right">Animales</th>
                <th className="text-right">Entrada</th>
                <th className="text-right">Salida</th>
                <th>Estado</th>
              </tr>
            </thead>
            <tbody>
              {guiasVisibles.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-16 alto-md:py-6">
                    <div className="flex flex-col items-center gap-2 text-center text-muted-foreground">
                      <Inbox className="size-8" />
                      <p className="text-sm font-medium">
                        {q ? 'Ninguna guía coincide con la búsqueda' : 'No hay guías abiertas'}
                      </p>
                      {!q && <p className="text-sm">Guardá una guía y aparecerá acá para seleccionarla.</p>}
                    </div>
                  </td>
                </tr>
              ) : (
                guiasVisibles.map((g) => {
                  const sel = g.id === selectedGuia?.id;
                  const falta = g.salida == null;
                  return (
                    <tr
                      key={g.id}
                      onClick={() => toggleSelect(g)}
                      className={cn(
                        'cursor-pointer border-b border-border transition-colors even:bg-muted/25 [&>td]:px-3 [&>td]:py-2.5',
                        sel ? 'bg-primary/10 even:bg-primary/10 shadow-[inset_4px_0_0_var(--color-primary)]' : 'hover:bg-muted/60',
                      )}
                    >
                      <td>
                        <span
                          className={cn(
                            'flex size-6 items-center justify-center rounded-full border-2',
                            sel ? 'border-primary bg-primary text-primary-foreground' : 'border-border',
                          )}
                        >
                          {sel && <Check className="size-3.5" strokeWidth={3} />}
                        </span>
                      </td>
                      <td className="whitespace-nowrap">
                        <p className="font-semibold tabular-nums">{formatReferencia(g.reference)}</p>
                        <p className="text-xs text-muted-foreground">{g.referenciaLote ?? 'Sin referencia'}</p>
                      </td>
                      <td>
                        {g.placa ? (
                          <span className="inline-block rounded-md border-2 border-[#1a1a1a] bg-[#FFD100] px-2 py-0.5 font-mono text-[0.95rem] font-bold tracking-wider text-[#1a1a1a] shadow-sm">
                            {g.placa}
                          </span>
                        ) : (
                          '—'
                        )}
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
                      <td className="whitespace-nowrap text-right tabular-nums">
                        {g.entrada != null ? `${kg(g.entrada)} kg` : '—'}
                      </td>
                      <td className="whitespace-nowrap text-right tabular-nums">
                        {g.salida != null ? `${kg(g.salida)} kg` : <span className="text-muted-foreground">—</span>}
                      </td>
                      <td className="whitespace-nowrap">
                        <span
                          className={cn(
                            'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold',
                            falta ? 'bg-amber-100 text-amber-900' : 'bg-primary/10 text-primary',
                          )}
                        >
                          <span className={cn('size-1.5 rounded-full', falta ? 'bg-amber-500' : 'bg-primary')} />
                          {falta ? 'Falta salida' : 'Listo para cerrar'}
                        </span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
            </table>
          </div>
          </div>
        ) : tab === 'cerradas' ? (
          <GuiasCerradas
            guias={cerradas.data ?? []}
            loading={cerradas.isLoading}
            onImprimir={(g) => void downloadReciboPdf(reciboFromGuia(g))}
          />
        ) : (
          <div className="scrollbar-app min-h-0 flex-1 overflow-auto p-4">
            <KeyboardField align="top">
              <textarea
                className={cn(areaClass, 'min-h-[160px]', savedText)}
                placeholder="Observaciones de la guía…"
                value={observaciones}
                onChange={(e) => setObservaciones(e.target.value)}
                onDoubleClick={keyboard.open}
              />
            </KeyboardField>
          </div>
        )}
      </Card>

      <ProcedenciaModal
        open={procModalOpen}
        onClose={() => setProcModalOpen(false)}
        value={procedencia}
        onConfirm={(v) => {
          setProcedencia(v);
          setProcModalOpen(false);
        }}
      />

      <ProveedorModal
        open={provModalOpen}
        onClose={() => setProvModalOpen(false)}
        value={proveedor}
        onConfirm={(v) => {
          setProveedor(v);
          setProvModalOpen(false);
        }}
      />

      <ClienteModal
        open={cliModalOpen}
        onClose={() => setCliModalOpen(false)}
        value={cliente}
        onConfirm={(v) => {
          setCliente(v);
          setCliModalOpen(false);
        }}
      />

      <ConductorModal
        open={condModalOpen}
        onClose={() => setCondModalOpen(false)}
        value={conductor}
        onConfirm={(v) => {
          setConductor(v);
          setCondModalOpen(false);
        }}
      />
    </div>
  );
}

