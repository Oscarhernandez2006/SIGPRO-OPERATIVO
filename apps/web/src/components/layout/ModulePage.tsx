import type { ReactNode } from 'react';
import { Card } from '@/components/ui/card';
import { cn } from '@/lib/utils';

type ModulePageProps = {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
};

export function ModulePage({
  icon: Icon,
  title,
  subtitle,
  actions,
  children,
  className,
}: ModulePageProps) {
  return (
    <div className={cn('space-y-4 sm:space-y-6', className)}>
      <div className="flex flex-wrap items-center justify-between gap-3 sm:gap-4">
        <div className="flex min-w-0 items-center gap-3">
          <Icon className="size-8 shrink-0 text-foreground sm:size-9" />
          <div className="min-w-0">
            <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">{title}</h1>
            {subtitle && (
              <p className="mt-0.5 text-sm text-muted-foreground">{subtitle}</p>
            )}
          </div>
        </div>

        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>

      <Card className="overflow-hidden">
        {children}
      </Card>
    </div>
  );
}
