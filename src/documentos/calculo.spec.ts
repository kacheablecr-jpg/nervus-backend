import { calcular, ErrorCalculo, LineaEntrada } from './calculo';

const BIEN = '2399999000000'; // empieza con 2: mercancía
const SERVICIO = '8399999000000'; // empieza con 8: servicio
const linea = (extra: Partial<LineaEntrada> = {}): LineaEntrada => ({
  cabys: BIEN,
  descripcion: 'Artículo',
  cantidad: 1,
  unidad: 'Unid',
  precioUnitario: 1000,
  impuesto: { tarifa: 13 },
  ...extra,
});
const efectivo = [{ codigo: '01' }];

describe('calcular (totales del comprobante)', () => {
  it('separa bienes y servicios gravados, y el IVA va sobre el neto de cada línea', () => {
    const { totales, detalles } = calcular({
      lineas: [
        linea({ cantidad: 2, precioUnitario: 1500, descuento: 300 }),
        linea({ cabys: SERVICIO, unidad: 'Sp', precioUnitario: 5000 }),
      ],
      mediosPago: efectivo,
    });
    expect(detalles[0]).toMatchObject({
      subtotal: 2700,
      precioUnitario: 1350,
      impuesto: { tarifa: 13, monto: 351 },
      montoTotal: 3051,
    });
    expect(totales).toMatchObject({
      totalMercGravadas: 2700,
      totalServGravados: 5000,
      totalGravado: 7700,
      totalVenta: 7700,
      totalVentaNeta: 7700,
      totalImpuesto: 1001,
      totalComprobante: 8701,
    });
    expect(totales.totalServExentos).toBeUndefined();
  });

  it('exento (tarifa 0) y no sujeto (sin impuesto) van en su renglón y TotalVenta cuadra con todos', () => {
    const { totales } = calcular({
      lineas: [
        linea(),
        linea({ impuesto: { tarifa: 0 }, precioUnitario: 400 }),
        linea({ cabys: SERVICIO, impuesto: null, precioUnitario: 600 }),
      ],
      mediosPago: efectivo,
    });
    expect(totales).toMatchObject({
      totalGravado: 1000,
      totalMercExentas: 400,
      totalExento: 400,
      totalServNoSujeto: 600,
      totalNoSujeto: 600,
      totalVenta: 2000,
      totalImpuesto: 130,
    });
    expect(totales.totalVenta).toBe(
      totales.totalGravado + totales.totalExento! + totales.totalNoSujeto!,
    );
  });

  it('un regalo va con su precio y descuento promocional del 100 %, sin sumar al total cobrado', () => {
    const { totales, detalles } = calcular({
      lineas: [linea(), linea({ descuento: 1000 })],
      mediosPago: efectivo,
    });
    expect(detalles[1]).toMatchObject({
      subtotal: 1000,
      descuento: 1000,
      codigoDescuento: '06',
      montoTotal: 0,
      impuesto: { monto: 0 },
    });
    expect(totales).toMatchObject({
      totalGravado: 2000,
      totalVenta: 2000,
      totalDescuentos: 1000,
      totalVentaNeta: 1000,
      totalImpuesto: 130,
      totalComprobante: 1130,
    });
  });

  it('el cargo de servicio y la propina van como otros cargos y suman al total', () => {
    const { totales } = calcular({
      lineas: [linea()],
      cargoServicio: 100,
      propina: 50,
      mediosPago: efectivo,
    });
    expect(totales.otrosCargos).toEqual([
      { tipo: '06', detalle: 'Impuesto de servicio', monto: 100 },
      {
        tipo: '99',
        tipoOtros: 'Propina voluntaria',
        detalle: 'Propina',
        monto: 50,
      },
    ]);
    expect(totales.totalComprobante).toBe(1280);
  });

  it('con varios medios de pago exige el monto de cada uno y que sumen el total', () => {
    const lineas = [linea()];
    expect(() =>
      calcular({ lineas, mediosPago: [{ codigo: '01' }, { codigo: '02' }] }),
    ).toThrow('cada uno necesita su monto');
    expect(() =>
      calcular({
        lineas,
        mediosPago: [
          { codigo: '01', monto: 500 },
          { codigo: '02', monto: 500 },
        ],
      }),
    ).toThrow('suman 1000.00');
    expect(
      calcular({
        lineas,
        mediosPago: [
          { codigo: '01', monto: 630 },
          { codigo: '02', monto: 500 },
        ],
      }).totales.medioPago,
    ).toEqual([
      { code: '01', otro: undefined, total: 630 },
      { code: '02', otro: undefined, total: 500 },
    ]);
  });

  it('rechaza datos que Hacienda no acepta, con un mensaje claro', () => {
    expect(() => calcular({ lineas: [], mediosPago: efectivo })).toThrow(
      ErrorCalculo,
    );
    expect(() =>
      calcular({ lineas: [linea({ cabys: '123' })], mediosPago: efectivo }),
    ).toThrow('13 dígitos');
    expect(() =>
      calcular({
        lineas: [linea({ impuesto: { tarifa: 10 } })],
        mediosPago: efectivo,
      }),
    ).toThrow('10 % no existe');
    expect(() =>
      calcular({ lineas: [linea({ descuento: 1001 })], mediosPago: efectivo }),
    ).toThrow('descuento');
    expect(() =>
      calcular({ lineas: [linea()], mediosPago: [{ codigo: '99' }] }),
    ).toThrow('descripción');
  });
});
