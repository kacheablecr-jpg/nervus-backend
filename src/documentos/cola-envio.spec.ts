import { ColaEnvio } from './cola-envio';
import { MAX_INTENTOS } from './respuesta-hacienda';

type Datos = Record<string, unknown>;

const docBase = (extra: Datos = {}) => ({
  id: 1,
  emisorId: 7,
  clave: '5'.repeat(50),
  estado: 'pendiente',
  intentos: 0,
  enviadoAt: null,
  apiKeyId: 3,
  fechaEmision: new Date(),
  xmlFirmado: '<x/>',
  receptor: {
    tipoId: '01',
    identificacion: '112340567',
    correo: 'ana@example.com',
  },
  ...extra,
});

function armar(doc: Datos & { id: number }, hacienda: Datos) {
  const cambios: Datos[] = [];
  const docs = {
    findOne: jest.fn(() => Promise.resolve(doc)),
    update: jest.fn((id: number, c: Datos) => {
      cambios.push(c);
      return Promise.resolve();
    }),
    find: jest.fn(() => Promise.resolve([])),
  };
  const ds = { query: jest.fn(() => Promise.resolve([{ id: doc.id }])) };
  const emisores = {
    buscar: jest.fn(() =>
      Promise.resolve({
        id: 7,
        ambiente: 'pruebas',
        tipoId: '02',
        cedula: '3101123456',
      }),
    ),
    credenciales: jest.fn(() => ({ atvUsuario: 'u', atvClave: 'c' })),
  };
  const api = { getToken: jest.fn(() => Promise.resolve('tok')), ...hacienda };
  const cola = new ColaEnvio(
    docs as never,
    ds as never,
    emisores as never,
    api as never,
    { enviarComprobante: jest.fn() } as never,
    { avisar: jest.fn() } as never,
  );
  return { cola, cambios, api };
}

describe('ColaEnvio', () => {
  it('Hacienda recibe (202): queda "enviado", no aceptado, hasta consultar', async () => {
    const { cola, cambios } = armar(docBase(), {
      enviarComprobante: jest.fn(() => Promise.resolve({ status: 202 })),
    });
    await cola.ciclo();
    expect(cambios[0]).toMatchObject({ estado: 'enviado' });
  });

  it('rechazado por Hacienda queda rechazado, con el motivo, y avisa al proveedor', async () => {
    const respuesta = Buffer.from(
      '<MensajeHacienda><Mensaje>3</Mensaje><DetalleMensaje>Error -110</DetalleMensaje></MensajeHacienda>',
    ).toString('base64');
    const { cola, cambios } = armar(
      docBase({ estado: 'enviado', enviadoAt: new Date() }),
      {
        consultarEstado: jest.fn(() =>
          Promise.resolve({
            ind_estado: 'rechazado',
            respuesta_xml: respuesta,
          }),
        ),
      },
    );
    await cola.ciclo();
    expect(cambios[0]).toMatchObject({
      estado: 'rechazado',
      mensajeHacienda: 'Error -110',
      correoPendiente: false,
      webhookPendiente: true,
    });
  });

  it('aceptado queda aceptado y deja el correo al cliente pendiente', async () => {
    const { cola, cambios } = armar(
      docBase({ estado: 'enviado', enviadoAt: new Date() }),
      {
        consultarEstado: jest.fn(() =>
          Promise.resolve({ ind_estado: 'aceptado', respuesta_xml: null }),
        ),
      },
    );
    await cola.ciclo();
    expect(cambios[0]).toMatchObject({
      estado: 'aceptado',
      correoPendiente: true,
    });
  });

  it('Hacienda caída (500): se reintenta más tarde con la misma clave, sin gastar consecutivo', async () => {
    const { cola, cambios } = armar(docBase(), {
      enviarComprobante: jest.fn(() => Promise.resolve({ status: 500 })),
    });
    await cola.ciclo();
    expect(cambios[0]).toMatchObject({ intentos: 1 });
    expect(cambios[0].estado).toBeUndefined();
    expect((cambios[0].proximoIntento as Date).getTime()).toBeGreaterThan(
      Date.now(),
    );
  });

  it('tras el último intento queda en error para revisión', async () => {
    const { cola, cambios } = armar(docBase({ intentos: MAX_INTENTOS - 1 }), {
      enviarComprobante: jest.fn(() => Promise.reject(new Error('sin red'))),
    });
    await cola.ciclo();
    expect(cambios[0]).toMatchObject({
      estado: 'error',
      intentos: MAX_INTENTOS,
    });
  });

  it('400 en la recepción (documento inválido) queda en error con la causa', async () => {
    const { cola, cambios } = armar(docBase(), {
      enviarComprobante: jest.fn(() =>
        Promise.resolve({
          status: 400,
          causa: 'La fecha de emisión es inválida',
        }),
      ),
    });
    await cola.ciclo();
    expect(cambios[0]).toMatchObject({ estado: 'error' });
    expect(cambios[0].ultimoError).toContain('La fecha de emisión es inválida');
  });

  it('si Hacienda no tiene la clave después de 5 minutos, se envía de nuevo', async () => {
    const { cola, cambios } = armar(
      docBase({
        estado: 'enviado',
        enviadoAt: new Date(Date.now() - 10 * 60_000),
      }),
      {
        consultarEstado: jest.fn(() =>
          Promise.resolve({
            ind_estado: 'error',
            mensaje: 'Clave no encontrada',
          }),
        ),
      },
    );
    await cola.ciclo();
    expect(cambios[0]).toMatchObject({ estado: 'pendiente' });
  });
});
