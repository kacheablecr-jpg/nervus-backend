/** Tipos de comprobante v4.4: el valor es el código que va en la clave y en el consecutivo. */
export enum DocType {
  FE = '01',
  NDE = '02',
  NCE = '03',
  TE = '04',
  FEC = '08',
}

/** Ambiente de Hacienda del emisor. */
export enum HaciendaEnv {
  STAGING = 'pruebas',
  PRODUCTION = 'produccion',
}

/** Datos de la exoneración de una línea (mismo formato que el motor de POS ONE+). */
export interface ExonerationData {
  documentType: string;
  documentTypeOther?: string | null;
  documentNumber: string;
  lawArticle?: number | null;
  lawSubsection?: number | null;
  institution: string;
  institutionOther?: string | null;
  /** Fecha y hora de emisión en hora de Costa Rica (YYYY-MM-DDTHH:mm:ss) */
  issuedAt: string;
}
