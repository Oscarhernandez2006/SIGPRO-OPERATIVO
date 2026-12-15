# SIGPRO Operativo

Ejecutable de **estaciones de proceso** (báscula, impresora ZPL, pistola) de la
planta de beneficio bovino. Nace de separar PLANTA en dos:

- **PLANTA (web)**: consultas, órdenes, informes, talleres, históricos.
- **SIGPRO Operativo (este repo)**: los procesos que se hacen en las estaciones
  (peso, sacrificio, canal caliente, rotulado, despachos, recibos…), empaquetados
  como app de escritorio con Electron.

Ambos comparten la **misma base de datos** (usuarios, permisos, órdenes, canales).

## Entorno QA

Esta rama genera **SIGPRO Operativo QA**, con identificador, acceso directo y datos de
usuario separados de producción. No instala tareas ni ejecuta actualizaciones automáticas.
El ejecutable se conecta por HTTPS a la API aislada de QA en Dokploy, sin túnel SSH.
Al iniciar por primera vez solicita la clave adicional de QA y Windows la guarda cifrada.
La API requiere esa clave además del usuario y PIN; no debe apuntar a producción.
El proxy `deploy/qa-api-gateway.conf` conecta las rutas HTTPS `/operativo/api/` y
`/operativo/socket.io/` a la API privada. Traefik enruta las peticiones `OPTIONS`
al puerto interno 81 y las demás al 80, protegido con la clave en un secreto de Docker.

En despacho posta, la pestaña **Arrumes** permite consultar los arrumes de la orden, volver a
abrir uno confirmado para agregar canastillas o eliminarlo completo con el permiso correspondiente.
Cada operario usa su propia cuenta y puede tener un arrume abierto por orden; el listado muestra
su número y operario. Solo el dueño puede modificarlo, reabrirlo o eliminarlo. La orden no puede
cerrarse mientras quede cualquier arrume abierto. Las estaciones que compartan una cuenta comparten
también el arrume.

**Despliegue coordinado:** detener todas las versiones antiguas de la API operativa, respaldar la BD
y aplicar una sola vez la migración `20261212100000_arrume_posta_por_operario` a la base compartida
con el procedimiento de la sección Base de datos. Desplegar después la API y las estaciones nuevas.
La migración numera los arrumes existentes; las API antiguas no pueden crear arrumes de posta con el
nuevo esquema. Las copias de la migración en Administrativo y Operativo son idénticas: no aplicarlas
dos veces. No se ha aplicado automáticamente a ninguna base.

## Estructura

Misma base que PLANTA (pnpm monorepo):

| Paquete | Qué es |
| --- | --- |
| `apps/api` | NestJS + Prisma, prefijo `/api`. Base: auth, usuarios, permisos, health. |
| `apps/web` | React/Vite. Base: login, shell, menú, teclado en pantalla, báscula, impresora, parámetros de estación, usuarios, permisos. Módulos migrados: Beneficio (báscula camionera, báscula en pie, sacrificio, pieles, canal caliente), Desposte (etiquetado desposte y acondicionamiento) y Logística (canal fría, traslado porcionado, traslado inyectado, despacho caliente/frío/posta). |
| `apps/desktop` | Electron: envuelve el build de `apps/web`, expone báscula serial, impresión RAW (ZPL), teclado táctil y auto-update vía `window.frigoDesktop`. |
| `packages/database` | Schema Prisma y migraciones (copia del de PLANTA: la BD es compartida). |
| `packages/shared` | Enums/tipos compartidos entre API y web. |

## Puesta en marcha

```bash
pnpm install
cp .env.example .env        # DATABASE_URL apunta a la misma BD que PLANTA
pnpm db:generate
pnpm --filter @sigpro-operativo/shared build
pnpm dev:api                # http://localhost:3001/api
pnpm dev:web                # http://localhost:5174
pnpm dev:desktop            # Electron sobre el servidor de Vite
```

Los puertos son distintos a los de PLANTA (3000 / 5173) para poder tener los dos
proyectos corriendo a la vez mientras dura la migración.

### Web de pruebas en Dokploy

La API usa `Dockerfile` y la web `Dockerfile.web`, ambos desde la raíz. Configurar
`API_UPSTREAM` en la web con la dirección interna de la API; nginx reenvía `/api`
y `/socket.io` al mismo origen. Una instalación web no sustituye el puente de
Electron necesario para básculas e impresoras locales. Usar una base aislada para QA.

### Instalador de escritorio

```bash
pnpm build:desktop          # shared → web (base ./) → electron-builder (apps/desktop/release)
```

En esta rama el instalador se distribuye manualmente, sin publicación ni actualizador.

## Cómo migrar un módulo desde PLANTA

Para cada proceso de estación (ej. Canal Caliente):

1. **API**: copiar `apps/api/src/modules/<modulo>` y los helpers de
   `apps/api/src/common` que use (p. ej. `canal-barcode.ts`, `plant-date.ts`),
   y registrarlo en `apps/api/src/app.module.ts`.
2. **Web**: copiar `apps/web/src/features/<modulo>` y los componentes de
   `apps/web/src/components` que falten; agregar la ruta en `apps/web/src/App.tsx`.
3. **Menú y permisos**: agregar el grupo/ítem en
   `apps/web/src/components/layout/nav-config.tsx` y sus acciones en
   `ACCIONES_MODULO` de `apps/web/src/lib/permisos.ts`, **con las mismas rutas y
   claves que en PLANTA** (`/canal-caliente`, `-/canal-caliente:editar`…): la
   ruta es la clave guardada en `AppUser.modulos`, así los permisos ya asignados
   siguen valiendo sin tocar la BD.
4. **Shared**: si el módulo usa enums de `packages/shared`, ya están (es copia completa).
5. Compilar: `pnpm --filter @sigpro-operativo/api build` y
   `pnpm --filter @sigpro-operativo/web build`.

## Base de datos

El schema y las migraciones son copia de PLANTA. Mientras los dos proyectos
convivan, **los cambios de schema se hacen en PLANTA y se copian aquí**
(`packages/database/prisma`), nunca en los dos lados por separado. La BD de
producción no tiene `_prisma_migrations`: no usar `prisma migrate deploy`; cada
migración nueva se aplica a mano con
`npx prisma db execute --file <migration.sql> --schema prisma/schema.prisma`.

## Órdenes de acondicionamiento abiertas desde el administrativo

SIGPRO Web (administrativo) puede abrir una OC junto con su OT **antes** de que la OT reciba
postas. Para que la estación no vea una OC sin materia prima, Rotulado Acondicionamiento pide
las órdenes con `GET /conditioning-orders?status=activo&paraRotulado=true`
(`QueryConditioningOrderDto.paraRotulado`): solo devuelve las OC cuya orden de traslado ya está
cerrada (`facturado`). Sin el parámetro la lista sigue siendo la de siempre.
Además, como el administrativo puede **reabrir una OT** cuya OC ya etiquetó (solo para agregar
productos), `TransferOrderService.quitar` no deja quitar productos de una OT cuando alguna OC
suya tiene etiquetas.

## Traslado Porcionado y Traslado Inyectado

La OT guarda el tipo de acondicionamiento de su OC (`transfer_order.proceso`) y la estación la
muestra en uno de dos módulos (`GET /transfer-orders?status=activo&proceso=...`):

- **Traslado Porcionado** (`/traslado`, conserva los permisos del antiguo "Traslado
  Acondicionamiento"): igual que Despacho Posta. Se sube el arrume a la báscula, se confirma el
  bruto (con la tara de la canastilla base) y cada canastilla pistoleada descuenta del bruto su
  neto y la tara de su etiqueta (salvo con el cero 0→). Cada producto queda con el neto de su
  etiqueta y al confirmar el arrume (✓) la diferencia queda como su merma. A diferencia de Posta,
  el arrume siempre se pesa. Cada operario tiene su propio arrume abierto en la orden (como Posta)
  y solo se registra por arrume.
- **Traslado Inyectado** (`/traslado-inyectado`): se pistolean las etiquetas, cada una entra con
  el neto de su etiqueta (sin báscula), se cierra la orden y listo.
