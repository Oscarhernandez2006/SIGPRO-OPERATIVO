import { lotesFrigoApp, parseReciboPosta, wherePostaPorCodigo } from './recibo-despacho';

describe('rótulos de producto recibido en posta', () => {
  it('lee el rótulo de FrigoAPP con guion, sin guion o con otro signo del lector', () => {
    expect(lotesFrigoApp('25622-3021')).toEqual(['25622-3021']);
    expect(lotesFrigoApp("25622'3021")).toEqual(['25622-3021']);
    expect(lotesFrigoApp(' 25622 3021 ')).toEqual(['25622-3021']);
    expect(lotesFrigoApp('256223021')).toContain('25622-3021');
  });

  it('no confunde los códigos del software con rótulos de FrigoAPP', () => {
    expect(lotesFrigoApp('30000012')).toBeNull();
    expect(lotesFrigoApp('OP4130004')).toBeNull();
    expect(lotesFrigoApp('RP15-01')).toBeNull();
    expect(wherePostaPorCodigo('planta', '30000012')).toBeNull();
  });

  it('lee el rótulo RP aunque el lector cambie el guion', () => {
    expect(parseReciboPosta('RP15-01')).toEqual({ receiptNumber: 15, codigo: 1 });
    expect(parseReciboPosta("rp15'01")).toEqual({ receiptNumber: 15, codigo: 1 });
    expect(wherePostaPorCodigo('planta', '25622-3021')).toMatchObject({ lote: { in: ['25622-3021'] } });
  });
});
