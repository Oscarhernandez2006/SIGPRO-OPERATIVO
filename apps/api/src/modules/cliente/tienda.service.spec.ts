import { Test } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { PrismaService } from '../../prisma/prisma.service';
import { TiendaService } from './tienda.service';
import { CreateTiendaDto, UpdateTiendaDto } from './dto/tienda.dto';

async function servicio() {
  const tienda = { id: 'tienda', clienteId: 'cliente', codigo: '01', nombre: 'CENTRO' };
  const db = {
    cliente: { findUnique: jest.fn().mockResolvedValue({ id: 'cliente' }) },
    clienteTienda: {
      findUnique: jest.fn().mockResolvedValue(tienda),
      create: jest.fn().mockImplementation(async ({ data }) => ({ id: 'nueva', ...data })),
      update: jest.fn().mockImplementation(async ({ data }) => ({ ...tienda, ...data })),
    },
    picking: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    bodegaTransferItem: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    $executeRaw: jest.fn(),
    $transaction: jest.fn(),
  };
  db.$transaction.mockImplementation(async (fn) => fn(db));
  const module = await Test.createTestingModule({
    providers: [TiendaService, { provide: PrismaService, useValue: db }],
  }).compile();
  return { db, service: module.get(TiendaService) };
}

describe('Códigos reales de tienda', () => {
  it('crea con el código indicado, conservando ceros y letras', async () => {
    const { service, db } = await servicio();
    await expect(service.create('cliente', { codigo: '00-A', nombre: 'CENTRO' }))
      .resolves.toMatchObject({ codigo: '00-A', clienteId: 'cliente' });
    expect(db.clienteTienda.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ codigo: '00-A' }),
    }));
  });

  it('permite corregir solo el código y propaga únicamente referencias de esa tienda', async () => {
    const { service, db } = await servicio();
    await expect(service.update('tienda', { codigo: '258' })).resolves.toMatchObject({ codigo: '258', nombre: 'CENTRO' });
    expect(db.clienteTienda.update).toHaveBeenCalledWith(expect.objectContaining({ data: { codigo: '258' } }));
    expect(db.picking.updateMany).toHaveBeenCalledWith({
      where: {
        tiendaCodigo: '01', tiendaNombre: { equals: 'CENTRO', mode: 'insensitive' },
        OR: [{ canalDispatchOrder: { clienteId: 'cliente' } }, { transferOrder: { clienteId: 'cliente' } }],
      },
      data: { tiendaCodigo: '258' },
    });
    expect(db.bodegaTransferItem.updateMany).toHaveBeenCalledWith({
      where: { tiendaCodigo: '01', OR: [{ etiqueta: { tiendaId: 'tienda' } }, { acondEtiqueta: { tiendaId: 'tienda' } }] },
      data: { tiendaCodigo: '258' },
    });
    expect(db.cliente.findUnique).not.toHaveBeenCalled();
  });

  it('editar otros datos conserva el código y no cambia referencias', async () => {
    const { service, db } = await servicio();
    await service.update('tienda', { nombre: 'CENTRO NUEVO', active: false });
    expect(db.clienteTienda.update).toHaveBeenCalledWith(expect.objectContaining({ data: { nombre: 'CENTRO NUEVO', active: false } }));
    expect(db.picking.updateMany).not.toHaveBeenCalled();
    expect(db.bodegaTransferItem.updateMany).not.toHaveBeenCalled();
  });

  it('notifica un código duplicado y no propaga cambios si falla', async () => {
    const { service, db } = await servicio();
    db.clienteTienda.update.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('Duplicado', {
      code: 'P2002', clientVersion: '6', meta: { target: ['cliente_id', 'codigo'] },
    }));
    await expect(service.update('tienda', { codigo: '258' })).rejects.toThrow('Ya existe una tienda con el código 258');
    expect(db.picking.updateMany).not.toHaveBeenCalled();
  });

  it.each([
    plainToInstance(CreateTiendaDto, { codigo: '   ', nombre: 'CENTRO' }),
    plainToInstance(UpdateTiendaDto, { codigo: '   ', nombre: 'CENTRO' }),
  ])('rechaza código vacío después de normalizar', async (datos) => {
    expect((await validate(datos)).some((e) => e.property === 'codigo')).toBe(true);
  });

  it('exige código al crear y no lo exige para editar otros datos', async () => {
    expect((await validate(plainToInstance(CreateTiendaDto, { nombre: 'CENTRO' }))).some((e) => e.property === 'codigo')).toBe(true);
    expect(await validate(plainToInstance(UpdateTiendaDto, { direccion: 'CALLE 1' }))).toHaveLength(0);
  });
});
