import 'reflect-metadata';
import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { UsuariosModule } from './modules/usuarios';
import { ProveedoresModule } from './modules/proveedores';
import { CatalogoModule } from './modules/catalogo';
import { ReservasModule } from './modules/reservas';
import { PagosModule } from './modules/pagos';
import { ResenasModule } from './modules/resenas';
import { BusquedaModule } from './modules/busqueda';
import { ErrorAplicacion } from './shared/dominio/error-aplicacion';
import { proxiesConfiables } from './shared/infraestructura/proxies';
import { AlmacenModule } from './shared/infraestructura/almacen.module';
import { SaludModule } from './shared/infraestructura/salud';
import { describirError } from './shared/infraestructura/base-datos';
import { documentacionHabilitada, publicarDocumentacion } from './shared/infraestructura/documentacion-api';

@Module({ imports: [AlmacenModule, SaludModule, UsuariosModule, ProveedoresModule, CatalogoModule, ReservasModule, PagosModule, ResenasModule, BusquedaModule] })
class AppModule {}

@Catch()
class Errores implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse<Response>();
    const status = error instanceof ErrorAplicacion ? error.status : error instanceof HttpException ? error.getStatus() : 503;
    const code = error instanceof ErrorAplicacion ? error.code : status === 503 ? 'SERVICIO_NO_DISPONIBLE' : 'SOLICITUD_INVALIDA';
    const mensaje = error instanceof ErrorAplicacion ? error.message : status === 503 ? 'El servicio no está disponible. Intenta nuevamente.' : 'No se pudo procesar la solicitud.';
    if (status === 503) console.error('Error inesperado en la petición ' + String(response.getHeader('X-Correlation-Id')) + ':', describirError(error));
    // Un error nunca se guarda en caché, aunque la ruta sea pública y cacheable (@Header se aplica antes del controlador).
    response.setHeader('Cache-Control', 'no-store');
    response.status(status).json({ code, mensaje, correlationId: response.getHeader('X-Correlation-Id') });
  }
}

export async function crearApp() {
  if (!process.env.DATABASE_URL || !process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32 || process.env.JWT_SECRET.includes('replace-with')) {
    throw new Error('Configura DATABASE_URL y un JWT_SECRET aleatorio de al menos 32 caracteres.');
  }
  const origin = process.env.APP_ORIGIN ?? 'http://127.0.0.1:3000';
  const parsedOrigin = new URL(origin);
  if (parsedOrigin.origin !== origin || (process.env.NODE_ENV === 'production' && parsedOrigin.protocol !== 'https:')) throw new Error('APP_ORIGIN debe ser un origen válido; en producción requiere HTTPS.');
  const proxies = proxiesConfiables(process.env.QATU_PROXIES_CONFIABLES);
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: false });
  app.disable('x-powered-by'); // No anunciar Express (OWASP ZAP 10037).
  // IP real del visitante solo detrás de un proxy inverso confiable (ver proxies.ts). Sin él, request.ip es la de Next
  // y los límites por IP son comunes a todo el sitio: en producción conviene configurarlo.
  if (proxies) app.set('trust proxy', proxies);
  else if (process.env.NODE_ENV === 'production') console.warn('QATU_PROXIES_CONFIABLES no está configurado: los límites por IP serán comunes a todos los visitantes.');
  app.enableShutdownHooks();
  app.setGlobalPrefix('api/v1');
  app.use((request: Request, response: Response, next: NextFunction) => {
    response.setHeader('X-Correlation-Id', randomUUID());
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method)) {
      // La pasarela no envía Origin. Su aviso solo indica qué cargo consultar por la API autenticada.
      if (request.method === 'POST' && request.path === '/api/v1/pagos/webhooks/culqi') { next(); return; }
      const cargaDocumental = request.method === 'POST' && request.is('multipart/form-data')
        && (request.path === '/api/v1/proveedores/me/verificaciones' || /^\/api\/v1\/reservas\/[0-9a-f-]{36}\/evidencias$/i.test(request.path) || /^\/api\/v1\/publicaciones\/[0-9a-f-]{36}\/fotos$/i.test(request.path));
      if (request.headers.origin !== origin || (!request.is('application/json') && !cargaDocumental) || request.headers['sec-fetch-site'] === 'cross-site') {
        response.status(403).json({ code: 'ORIGEN_INVALIDO', mensaje: 'Solicitud no permitida.', correlationId: response.getHeader('X-Correlation-Id') });
        return;
      }
    }
    next();
  });
  app.useGlobalFilters(new Errores());
  // Swagger (014): /api/v1/docs y /api/v1/docs/openapi.json. En producción solo con QATU_DOCS=1.
  if (documentacionHabilitada()) publicarDocumentacion(app);
  return app;
}
