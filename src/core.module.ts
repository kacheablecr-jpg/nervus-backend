import { Global, Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { NERVUS_ENV, loadEnv } from './config/env';
import type { NervusEnv } from './config/env';
import { SecretBox } from './common/secret-box';
import { HaciendaApiService } from './hacienda/hacienda-api.service';
import { SignerService } from './hacienda/signer.service';
import { XmlBuilderService } from './hacienda/xml-builder.service';

/** Configuración, cifrado y motor de Hacienda, compartidos por todos los módulos. */
@Global()
@Module({
  imports: [HttpModule],
  providers: [
    { provide: NERVUS_ENV, useFactory: () => loadEnv() },
    {
      provide: SecretBox,
      useFactory: (env: NervusEnv) => new SecretBox(env.encryptionKey),
      inject: [NERVUS_ENV],
    },
    HaciendaApiService,
    SignerService,
    XmlBuilderService,
  ],
  exports: [
    NERVUS_ENV,
    SecretBox,
    HaciendaApiService,
    SignerService,
    XmlBuilderService,
    HttpModule,
  ],
})
export class CoreModule {}
