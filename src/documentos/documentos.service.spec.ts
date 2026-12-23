import { BadRequestException, ConflictException } from '@nestjs/common';
import * as forge from 'node-forge';
import { DocumentosService, huellaDeEntrada } from './documentos.service';
import { CrearDocumentoDto } from './documentos.dto';
import { SignerService } from '../hacienda/signer.service';
import { XmlBuilderService } from '../hacienda/xml-builder.service';
import { Emisor } from '../entities/emisor.entity';
import { Documento } from '../entities/documento.entity';
import { HaciendaEnv } from '../hacienda/tipos';

type Datos = Record<string, unknown>;

/** Certificado .p12 de prueba (autofirmado) para firmar de verdad. */
function certificadoDePrueba(pin: string): string {
  const keys = forge.pki.rsa.generateKeyPair(2048);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = '01';
  cert.validity.notBefore = new Date();
  cert.validity.notAfter = new Date(Date.now() + 365 * 86_400_000);
  const nombre = [{ name: 'commonName', value: 'PRUEBA NERVUS' }];
  cert.setSubject(nombre);
  cert.setIssuer(nombre);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  const p12 = forge.pkcs12.toPkcs12Asn1(keys.privateKey, [cert], pin, {
    algorithm: '3des',
  });
  return forge.util.encode64(forge.asn1.toDer(p12).getBytes());
}

const PIN = '1234';
let CERT: string;
beforeAll(() => {
  CERT = certificadoDePrueba(PIN);
});

const emisorBase = (): Emisor => ({
  id: 7,
  codigo: 'soda-prueba',
  razonSocial: 'Soda Prueba S.A.',
  nombreComercial: 'Soda Prueba',
  tipoId: '02',
  cedula: '3101123456',
  actividad: '561003',
  correo: 'soda@example.com',
  telefono: '22223333',
  provincia: '1',
  canton: '01',
  distrito: '01',
  barrio: null,
  otrasSenas: 'San José centro',
  sucursal: '001',
  terminal: '00001',
  ambiente: HaciendaEnv.STAGING,
  atvUsuarioEnc: 'x',
  atvClaveEnc: 'x',
  certificadoEnc: 'x',
  pinEnc: 'x',
  certificadoVence: null,
  ultimoFe: 41,
  ultimoTe: 0,
  ultimoNc: 0,
  ultimoNd: 0,
  activo: true,
  createdAt: new Date(),
  updatedAt: new Date(),
});

const factura = (
  extra: Partial<CrearDocumentoDto> = {},
): CrearDocumentoDto => ({
  referencia: 'V-1001',
  tipo: 'FE',
  receptor: {
    tipoId: '01',
    identificacion: '112340567',
    nombre: 'Ana Cliente',
    correo: 'ana@example.com',
  },
  mediosPago: [{ codigo: '02' }],
  lineas: [
    {
      cabys: '2399999000000',
      descripcion: 'Café 250 g',
      cantidad: 2,
      unidad: 'Unid',
      precioUnitario: 2500,
      impuesto: { tarifa: 13 },
    },
    {
      cabys: '6331000000000',
      descripcion: 'Servicio de mesa',
      cantidad: 1,
      unidad: 'Sp',
      precioUnitario: 1000,
      impuesto: { tarifa: 13 },
    },
  ],
  totalEsperado: 6780,
  ...extra,
});

function armar(opts: { existentes?: Partial<Documento>[] } = {}) {
  const guardados: Documento[] = [];
  const actualizaciones: { id: number; cambios: Datos }[] = [];
  const emisor = emisorBase();
  const docs = {
    findOne: jest.fn(({ where }: { where: Datos }) => {
      const todos = [...(opts.existentes ?? []), ...guardados] as Documento[];
      return Promise.resolve(
        todos.find((d) =>
          Object.entries(where).every(
            ([k, v]) => (d as unknown as Datos)[k] === v,
          ),
        ) ?? null,
      );
    }),
    find: jest.fn(() => Promise.resolve([])),
  };
  const manager = {
    findOne: jest.fn(() => Promise.resolve({ ...emisor })),
    update: jest.fn((_e: unknown, id: number, cambios: Datos) => {
      actualizaciones.push({ id, cambios });
      Object.assign(emisor, cambios);
      return Promise.resolve();
    }),
    create: jest.fn((_e: unknown, datos: Datos) => datos),
    save: jest.fn((_e: unknown, datos: Datos) => {
      const doc = {
        ...datos,
        id: guardados.length + 1,
        createdAt: new Date(),
      } as unknown as Documento;
      guardados.push(doc);
      return Promise.resolve(doc);
    }),
  };
  const ds = {
    transaction: jest.fn((cb: (m: typeof manager) => unknown) => cb(manager)),
  };
  const emisores = {
    buscar: jest.fn(() => Promise.resolve(emisor)),
    credenciales: jest.fn(() => ({
      atvUsuario: 'u',
      atvClave: 'c',
      certificadoB64: CERT,
      pin: PIN,
    })),
  };
  const receptores = { recordar: jest.fn(() => Promise.resolve()) };
  const cola = { despertar: jest.fn() };
  const service = new DocumentosService(
    docs as never,
    ds as never,
    emisores as never,
    receptores as never,
    new SignerService(),
    new XmlBuilderService(),
    cola as never,
    { proveedorSistemas: '109520418' } as never,
  );
  return { service, guardados, actualizaciones, cola, receptores, emisor };
}

describe('DocumentosService.emitir', () => {
  it('emite una FE: toma el siguiente consecutivo, firma el XML con los totales separados y la deja en cola', async () => {
    const { service, guardados, actualizaciones, cola, receptores } = armar();
    const r = await service.emitir(7, factura(), {
      origen: 'api',
      apiKeyId: 3,
    });
    expect(r.repetido).toBe(false);
    expect(r.documento).toMatchObject({
      estado: 'pendiente',
      consecutivo: '00100001010000000042',
      totalComprobante: 6780,
      totalImpuesto: 780,
    });
    expect(actualizaciones).toEqual([{ id: 7, cambios: { ultimoFe: 42 } }]);
    const xml = guardados[0].xmlFirmado;
    expect(xml).toContain(
      '<TotalMercanciasGravadas>5000.00</TotalMercanciasGravadas>',
    );
    expect(xml).toContain('<TotalServGravados>1000.00</TotalServGravados>');
    expect(xml).toContain('<ProveedorSistemas>109520418</ProveedorSistemas>');
    expect(xml).toContain('<TipoMedioPago>02</TipoMedioPago>');
    expect(xml).toContain('<ds:Signature');
    expect(guardados[0]).toMatchObject({
      apiKeyId: 3,
      origen: 'api',
      receptor: { nombre: 'Ana Cliente', correo: 'ana@example.com' },
    });
    expect(cola.despertar).toHaveBeenCalled();
    expect(receptores.recordar).toHaveBeenCalledWith(
      7,
      expect.objectContaining({ identificacion: '112340567' }),
    );
  });

  it('la misma referencia con los mismos datos devuelve el mismo documento y no gasta otro consecutivo', async () => {
    const dto = factura();
    const previo = {
      id: 9,
      emisorId: 7,
      tipo: 'FE',
      referencia: 'V-1001',
      huellaEntrada: huellaDeEntrada(dto),
      clave: 'c',
      estado: 'aceptado',
      totalComprobante: '6780',
      totalImpuesto: '780',
    };
    const { service, actualizaciones } = armar({
      existentes: [previo as never],
    });
    const r = await service.emitir(7, dto, { origen: 'api' });
    expect(r).toMatchObject({
      repetido: true,
      documento: { id: 9, estado: 'aceptado' },
    });
    expect(actualizaciones).toHaveLength(0);
  });

  it('la misma referencia con otros datos se rechaza', async () => {
    const previo = {
      id: 9,
      emisorId: 7,
      tipo: 'FE',
      referencia: 'V-1001',
      huellaEntrada: 'otra',
      clave: 'c',
    };
    const { service } = armar({ existentes: [previo as never] });
    await expect(
      service.emitir(7, factura(), { origen: 'api' }),
    ).rejects.toThrow(ConflictException);
  });

  it('si el total de su sistema no coincide no emite nada', async () => {
    const { service, actualizaciones } = armar();
    await expect(
      service.emitir(7, factura({ totalEsperado: 6000 }), { origen: 'api' }),
    ).rejects.toThrow('no coincide');
    expect(actualizaciones).toHaveLength(0);
  });

  it('un PIN equivocado se detecta antes de tomar consecutivo', async () => {
    const { service, actualizaciones } = armar();
    (
      service as unknown as { emisores: { credenciales: () => unknown } }
    ).emisores.credenciales = () => ({
      atvUsuario: 'u',
      atvClave: 'c',
      certificadoB64: CERT,
      pin: 'mal',
    });
    await expect(
      service.emitir(7, factura(), { origen: 'api' }),
    ).rejects.toThrow('PIN');
    expect(actualizaciones).toHaveLength(0);
  });

  it('reglas por tipo: FE sin cliente, TE con cliente y NC sin referencia se rechazan', async () => {
    const { service } = armar();
    await expect(
      service.emitir(7, factura({ receptor: undefined }), { origen: 'api' }),
    ).rejects.toThrow('necesita los datos del cliente');
    await expect(
      service.emitir(7, factura({ tipo: 'TE' }), { origen: 'api' }),
    ).rejects.toThrow('no lleva cliente');
    await expect(
      service.emitir(7, factura({ tipo: 'NC', referencia: 'NC-1' }), {
        origen: 'api',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('una NC no puede acreditar más de lo facturado', async () => {
    const original = {
      id: 20,
      emisorId: 7,
      tipo: 'FE',
      clave: '5'.repeat(50),
      estado: 'aceptado',
      moneda: 'CRC',
      totalComprobante: '1000',
      fechaEmision: new Date(),
      referencia: 'V-1',
    };
    const { service } = armar({ existentes: [original as never] });
    const nota = factura({
      tipo: 'NC',
      referencia: 'NC-1',
      totalEsperado: undefined,
      docReferencia: {
        clave: original.clave,
        codigo: '01',
        razon: 'Anulación',
      },
    });
    await expect(service.emitir(7, nota, { origen: 'api' })).rejects.toThrow(
      'supera lo que queda',
    );
  });
});
