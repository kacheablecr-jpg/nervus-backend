import { NestFactory } from '@nestjs/core';
import { Logger, ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { DataSource } from 'typeorm';
import helmet from 'helmet';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { NERVUS_ENV } from './config/env';
import type { NervusEnv } from './config/env';
import { prepararEsquema } from './database/esquema';
import { mensajeDe } from './common/errores-db';

async function bootstrap() {
  const logger = new Logger('Nervus');
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  const env = app.get<NervusEnv>(NERVUS_ENV);

  app.use(helmet());
  // Un certificado .p12 en base64 o un lote de 500 documentos caben en 5 MB
  app.useBodyParser('json', { limit: '5mb' });
  app.enableCors({ origin: env.corsOrigins, credentials: false });
  app.setGlobalPrefix('api');
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  await prepararEsquema(app.get(DataSource), env);

  const docs = new DocumentBuilder()
    .setTitle('Nervus: facturación electrónica')
    .setDescription(
      'API para que el sistema de venta de un proveedor emita comprobantes electrónicos de Costa Rica (v4.4) por medio de Nervus.',
    )
    .setVersion('2.0')
    .addBearerAuth()
    .addApiKey({ type: 'apiKey', name: 'X-Api-Key', in: 'header' }, 'llave')
    .build();
  SwaggerModule.setup('api/docs', app, SwaggerModule.createDocument(app, docs));

  await app.listen(env.port);
  logger.log(`Nervus en el puerto ${env.port}`);
}

bootstrap().catch((err) => {
  new Logger('Nervus').error(mensajeDe(err));
  process.exit(1);
});
