import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { CoreModule } from './core.module';
import { NERVUS_ENV } from './config/env';
import type { NervusEnv } from './config/env';
import { AuthModule } from './auth/auth.module';
import { EmisoresModule } from './emisores/emisores.module';
import { DocumentosModule } from './documentos/documentos.module';
import { Usuario } from './entities/usuario.entity';
import { Emisor } from './entities/emisor.entity';
import { ApiKey } from './entities/api-key.entity';
import { Receptor } from './entities/receptor.entity';
import { Documento } from './entities/documento.entity';

@Module({
  imports: [
    CoreModule,
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 300 }]),
    TypeOrmModule.forRootAsync({
      useFactory: (env: NervusEnv) => ({
        type: 'postgres',
        url: env.databaseUrl,
        ssl: env.databaseSsl ? { rejectUnauthorized: false } : false,
        entities: [Usuario, Emisor, ApiKey, Receptor, Documento],
        synchronize: false,
        logging: ['error'],
        extra: { max: 10 },
      }),
      inject: [NERVUS_ENV],
    }),
    AuthModule,
    EmisoresModule,
    DocumentosModule,
  ],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
