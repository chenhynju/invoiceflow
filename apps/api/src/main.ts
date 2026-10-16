import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { SaasService } from './saas/saas.service';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  // Private backend: Vercel proxy must supply the server-side API key.
  if (process.env.NODE_ENV === 'production' && !process.env.API_ACCESS_KEY) throw new Error('API_ACCESS_KEY required');
  app.use((req: any, res: any, next: any) => {
    if (process.env.API_ACCESS_KEY && req.headers['x-api-key'] !== process.env.API_ACCESS_KEY) return res.status(401).json({ message: 'Unauthorized' });
    next();
  });
  const saas = app.get(SaasService);
  app.use((req: any, res: any, next: any) => {
    saas.middleware(req, res, next).catch((error: any) => {
      const status = typeof error.getStatus === 'function' ? error.getStatus() : 500;
      res.status(status).json({ message: status < 500 ? error.message : '请求处理失败' });
    });
  });
  // 全局前缀
  app.setGlobalPrefix('api/v1');

  // 全局管道：DTO 校验 + 自动转换
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: true,
    }),
  );

  // CORS：开发环境支持 3001/3002 两个前端端口（3001 可能被其他项目占用）
  const corsOrigins = (process.env.WEB_URL
    ? process.env.WEB_URL.split(',')
    : ['http://localhost:3001', 'http://localhost:3002']
  ).map((s) => s.trim());
  app.enableCors({
    origin: corsOrigins,
    credentials: true,
  });

  // Swagger 文档
  const config = new DocumentBuilder()
    .setTitle('InvoiceFlow API')
    .setDescription('发票与业务文档提取系统')
    .setVersion('0.1.0')
    .build();
  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('docs', app, document);

  const port = process.env.APP_PORT || 3010;
  await app.listen(port, process.env.APP_HOST || '127.0.0.1');
  // eslint-disable-next-line no-console
  console.log(`InvoiceFlow API running on http://localhost:${port}`);
}

bootstrap();
