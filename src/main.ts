import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Logger, LogLevel } from '@nestjs/common';

const DEFAULT_LOG_LEVEL = 'debug,log,warn,error,fatal';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, {
    logger: (process.env.LOG_LEVEL || DEFAULT_LOG_LEVEL).split(
      ',',
    ) as LogLevel[],
  });

  // Enable CORS
  app.enableCors({
    origin: process.env.CORS_ORIGIN || true,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  });

  // Setup Swagger/OpenAPI (public, so opt-in)
  if (process.env.SWAGGER_UI === 'true') {
    const config = new DocumentBuilder()
      .setTitle('Crypto Tracker API')
      .setDescription('API for cryptocurrency trading rule tracking')
      .setVersion('1.0')
      .addBearerAuth(
        {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT',
          description: 'Enter JWT token issued by external auth service',
        },
        'JWT-auth',
      )
      .build();
    const document = SwaggerModule.createDocument(app, config);
    SwaggerModule.setup('api', app, document);
  }

  await app.listen(process.env.PORT ?? 3000);
  Logger.log(`Server is running on port ${process.env.PORT ?? 3000}`);
}
bootstrap();
