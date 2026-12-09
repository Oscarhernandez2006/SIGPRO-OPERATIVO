import { useNavigate } from 'react-router-dom';
import { MenuModulos } from '@/components/layout/MenuModulos';

export function DashboardPage() {
  const navigate = useNavigate();

  return (
    <div className="flex h-full flex-col">
      <h1 className="mx-auto mb-3 w-full max-w-6xl shrink-0 text-center text-2xl font-semibold tracking-tight alto-sm:mb-2 alto-sm:text-xl">
        Módulos Operativos
      </h1>
      <div className="min-h-0 flex-1">
        <MenuModulos onElegir={(ruta) => navigate(ruta)} />
      </div>
    </div>
  );
}
