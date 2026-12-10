import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from './prisma/prisma.module';
import { HealthController } from './health/health.controller';
import { AuthModule } from './modules/auth/auth.module';
import { PermisosModule } from './modules/permisos/permisos.module';
import { UsuariosModule } from './modules/usuarios/usuarios.module';
import { ClienteModule } from './modules/cliente/cliente.module';
import { ConductorModule } from './modules/conductor/conductor.module';
import { EstacionModule } from './modules/estacion/estacion.module';
import { PantallasModule } from './modules/pantallas/pantallas.module';
import { PesoCamionModule } from './modules/peso-camion/peso-camion.module';
import { PesoEnPieModule } from './modules/peso-en-pie/peso-en-pie.module';
import { SacrificioModule } from './modules/sacrificio/sacrificio.module';
import { PielesModule } from './modules/pieles/pieles.module';
import { CanalCalienteModule } from './modules/canal-caliente/canal-caliente.module';
import { ProductModule } from './modules/product/product.module';
import { ConservacionModule } from './modules/conservacion/conservacion.module';
import { ProductionOrderModule } from './modules/production-order/production-order.module';
import { ConditioningOrderModule } from './modules/conditioning-order/conditioning-order.module';
import { TransferOrderModule } from './modules/transfer-order/transfer-order.module';
import { DispatchOrderModule } from './modules/dispatch-order/dispatch-order.module';
import { CanalDispatchOrderModule } from './modules/canal-dispatch-order/canal-dispatch-order.module';
import { GuiaTransporteModule } from './modules/guia-transporte/guia-transporte.module';
import { PickingModule } from './modules/picking/picking.module';
import { InventariosModule } from './modules/inventarios/inventarios.module';
import { ClientModule } from './modules/client/client.module';
import { HistoricoSacrificioModule } from './modules/historico-sacrificio/historico-sacrificio.module';
import { ProcedenciaModule } from './modules/procedencia/procedencia.module';
import { ProveedorModule } from './modules/proveedor/proveedor.module';
import { InventoryOrderModule } from './modules/inventory-order/inventory-order.module';

// Base del operativo de estaciones. Los módulos de proceso (sacrificio, canal
// caliente, rotulado, etc.) se agregan aquí a medida que se migran desde PLANTA.
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['../../.env', '.env'],
    }),
    PrismaModule,
    AuthModule,
    PermisosModule,
    UsuariosModule,
    // Catálogos que usan las estaciones (clientes, conductores, procedencias, proveedores).
    ClienteModule,
    ConductorModule,
    EstacionModule,
    PantallasModule,
    ProcedenciaModule,
    ProveedorModule,
    // Beneficio
    PesoCamionModule,
    PesoEnPieModule,
    SacrificioModule,
    // Pieles y Canal Caliente sincronizan el histórico de beneficio al registrar; por eso viene HistoricoSacrificio.
    HistoricoSacrificioModule,
    PielesModule,
    CanalCalienteModule,
    // Desposte (etiquetado desposte y acondicionamiento) y las órdenes/catálogos que consulta.
    ProductModule,
    ConservacionModule,
    ProductionOrderModule,
    ConditioningOrderModule,
    TransferOrderModule,
    DispatchOrderModule,
    // Logística (canal fría, traslado acondicionamiento, despachos caliente/frío/posta): órdenes de
    // despacho de canales, picking/arrumes, guías de transporte y consulta de piezas en inventario.
    CanalDispatchOrderModule,
    GuiaTransporteModule,
    PickingModule,
    InventariosModule,
    ClientModule,
    // Órdenes de inventario (punteo) que la terminal móvil consulta y marca.
    InventoryOrderModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}