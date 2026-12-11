import { Beef, ThermometerSnowflake, ThermometerSun, Truck } from 'lucide-react';
import { PesoEnCamionIcon } from '@/components/icons/PesoEnCamionIcon';
import { PesoEnPieIcon } from '@/components/icons/PesoEnPieIcon';
import { SacrificioIcon } from '@/components/icons/SacrificioIcon';
import { PielesIcon } from '@/components/icons/PielesIcon';
import { CanalCalienteIcon } from '@/components/icons/CanalCalienteIcon';
import { CanalFriaIcon } from '@/components/icons/CanalFriaIcon';
import { RotuladoDesposteIcon } from '@/components/icons/RotuladoDesposteIcon';
import { RotuladoAcondicionamientoIcon } from '@/components/icons/RotuladoAcondicionamientoIcon';
import pesoEnCamionImg from '@/assets/modulos/peso-en-camion.png';
import pesoEnPieImg from '@/assets/modulos/peso-en-pie.png';
import sacrificioImg from '@/assets/modulos/sacrificio.png';
import pielesImg from '@/assets/modulos/pieles.png';
import canalCalienteImg from '@/assets/modulos/canal-caliente.png';
import etiquetadoImg from '@/assets/modulos/etiquetado.png';
import canalFriaImg from '@/assets/modulos/canal-fria.png';
import trasladoImg from '@/assets/modulos/traslado.png';
import despachoCalienteImg from '@/assets/modulos/despacho-caliente.png';
import despachoPostaImg from '@/assets/modulos/despacho-posta.png';

export type NavItem = {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  /** Ilustración del módulo para la tarjeta del inicio; si falta se usa `icon`. */
  imagen?: string;
  /** Módulo en pruebas: se muestra en el menú pero no se puede abrir. */
  proximamente?: boolean;
};

export interface NavGroup {
  title: string;
  items: NavItem[];
  /**
   * Columnas (de 6) que ocupa el grupo en la cuadrícula del inicio; permite
   * poner dos grupos en la misma fila. Sin valor, el grupo ocupa la fila completa.
   */
  columnas?: 2 | 3 | 4;
  /** Continúa el grupo anterior del mismo título: se pinta sin encabezado, en fila nueva. */
  continuacion?: boolean;
}

/**
 * Módulos del menú, por grupo. La ruta (`to`) es también la clave del permiso de
 * cada módulo, por lo que debe ser la misma que usa PLANTA para que los permisos
 * ya asignados sigan funcionando.
 *
 * Aquí van solo los módulos de estación (Recibo de Materia Prima, Beneficio,
 * Desposte, Logística...), que se agregan a medida que se migran. Configuración
 * (parámetros de estación, usuarios y permisos) pertenece al administrativo.
 */
export const navGroups: NavGroup[] = [
  {
    title: 'Beneficio',
    items: [
      { to: '/peso-en-camion', label: 'Báscula Camionera', icon: PesoEnCamionIcon, imagen: pesoEnCamionImg },
      { to: '/peso-en-pie', label: 'Báscula en Pie', icon: PesoEnPieIcon, imagen: pesoEnPieImg },
      { to: '/sacrificio', label: 'Sacrificio', icon: SacrificioIcon, imagen: sacrificioImg },
      { to: '/pieles', label: 'Pieles', icon: PielesIcon, imagen: pielesImg },
      { to: '/canal-caliente', label: 'Canal Caliente', icon: CanalCalienteIcon, imagen: canalCalienteImg },
    ],
  },
  {
    title: 'Desposte',
    columnas: 2,
    items: [
      { to: '/rotulado-desposte', label: 'Etiquetado Desposte', icon: RotuladoDesposteIcon, imagen: etiquetadoImg },
      { to: '/rotulado-acondicionamiento', label: 'Etiquetado Acondicionamiento', icon: RotuladoAcondicionamientoIcon, imagen: etiquetadoImg },
    ],
  },
  {
    title: 'Logística',
    columnas: 4,
    items: [
      { to: '/canal-fria', label: 'Canal Fría', icon: CanalFriaIcon, imagen: canalFriaImg },
      // '/traslado' conserva la ruta (y los permisos ya asignados) para Traslado Porcionado.
      { to: '/traslado', label: 'Traslado Porcionado', icon: Truck, imagen: trasladoImg },
      { to: '/traslado-inyectado', label: 'Traslado Inyectado', icon: Truck, imagen: trasladoImg },
    ],
  },
  {
    title: 'Logística',
    continuacion: true,
    items: [
      { to: '/despacho-caliente', label: 'Despacho Caliente', icon: ThermometerSun, imagen: despachoCalienteImg },
      { to: '/despacho-frio', label: 'Despacho Frío', icon: ThermometerSnowflake, imagen: canalFriaImg },
      { to: '/despacho-posta', label: 'Despacho Posta', icon: Beef, imagen: despachoPostaImg },
    ],
  },
];
