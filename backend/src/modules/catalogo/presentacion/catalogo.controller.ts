import { Body, type CanActivate, Controller, Delete, type ExecutionContext, Get, Header, HttpCode, Inject, Injectable, Param, Patch, Post, Put, Query, Req, Res, UploadedFiles, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import { ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { Doc, lista, ref } from '../../../shared/presentacion/openapi';
import { Catalogo } from '../aplicacion/catalogo';
import { AltaPublicacion, EdicionPublicacion, Moderacion, OrdenFotos, SubidaFotos, Ubicacion, filtrosCatalogo } from './openapi';
import { MAXIMO_BYTES_FOTO, MAXIMO_FOTOS } from '../dominio/fotos';
const token=(r:Request)=>r.headers.cookie?.split(';').map(v=>v.trim()).find(v=>v.startsWith('qatu_sesion='))?.slice('qatu_sesion='.length)??'';
const PROPIA = { 404: 'La oferta no existe o no es tuya' };
/** Lecturas públicas cacheables por el navegador o una CDN (estrategia de caché, Sprint 2). Lo privado sigue con no-store. */
const REFERENCIA = 'public, max-age=3600', PUBLICA = 'public, max-age=30';
/** Comprueba sesión y propiedad de la oferta antes de leer los archivos: nadie ajeno llega a subir bytes. */
@Injectable()
export class DuenoFotosGuard implements CanActivate {
 constructor(@Inject(Catalogo) private readonly catalogo:Catalogo) {}
 async canActivate(context:ExecutionContext) {
  const request=context.switchToHttp().getRequest<Request>();
  await this.catalogo.exigirDuenoFotos(token(request),String(request.params.id));
  return true;
 }
}
/**
 * Fotos de las publicaciones (013.2). Se sirven desde la API con extensión .webp: una CDN delante del sitio las guarda
 * como archivo estático. El id de cada foto no se reutiliza, así que su contenido nunca cambia.
 */
const FOTO_PUBLICA='public, max-age=86400, stale-while-revalidate=604800';
const EDITABLE={ 403: 'Tu verificación no está aprobada', 404: 'La oferta no existe o no es tuya', 409: 'La oferta fue retirada por moderación (OFERTA_RETIRADA)' };
@ApiTags('Catálogo')
@Controller('publicaciones/:id/fotos')
export class FotosController {
 constructor(@Inject(Catalogo) private readonly catalogo:Catalogo) {}
 @Doc({ resumen: 'Ver las fotos de mi oferta', detalle: 'Solo el dueño, también si la oferta está inactiva.', devuelve: ref('FotosPropias'), errores: PROPIA })
 @Get() listar(@Req() r:Request,@Param('id') id:string) {return this.catalogo.fotosPropias(token(r),id);}
 @Doc({
  resumen: 'Subir fotos a mi oferta',
  detalle: 'Hasta 5 por oferta, de hasta 5 MiB cada una. Se valida el formato real, se aplica la orientación de la cámara y se recodifican a WebP sin metadatos (se descartan EXIF y GPS), en 1280 px y 480 px. Se agregan al final; la primera foto es la portada.',
  multipart: SubidaFotos, devuelve: ref('FotosPropias'),
  errores: { 400: 'Formato no admitido, archivo dañado o de más de 40 megapíxeles (FOTO_INVALIDA)', ...EDITABLE, 409: 'Se superaría el máximo de 5 fotos (CUPO_FOTOS) o la oferta fue retirada', 413: 'Una foto supera 5 MiB' },
 })
 @Post()
 @UseGuards(DuenoFotosGuard)
 @UseInterceptors(FileFieldsInterceptor([{ name: 'fotos', maxCount: MAXIMO_FOTOS }], { limits: { fileSize: MAXIMO_BYTES_FOTO, files: MAXIMO_FOTOS, fields: 0, parts: MAXIMO_FOTOS, fieldNameSize: 20 } }))
 subir(@Req() r:Request,@Param('id') id:string,@Body() body:unknown,@UploadedFiles() archivos:{fotos?:{buffer:Buffer;mimetype:string;size:number}[]}) {
  return this.catalogo.subirFotos(token(r),id,body,archivos?.fotos??[]);
 }
 @Doc({ resumen: 'Ordenar las fotos de mi oferta', detalle: 'La primera queda como portada en la búsqueda y en el detalle.', cuerpo: OrdenFotos, devuelve: ref('FotosPropias'), errores: { ...EDITABLE, 409: 'Las fotos cambiaron (FOTOS_DESACTUALIZADAS) o la oferta fue retirada' } })
 @Put('orden') ordenar(@Req() r:Request,@Param('id') id:string,@Body() d:unknown) {return this.catalogo.ordenarFotos(token(r),id,d);}
 @Doc({ resumen: 'Quitar una foto de mi oferta', detalle: 'Se borra del almacén; las demás suben un lugar.', errores: { ...EDITABLE, 404: 'La foto o la oferta no existe, o no es tuya' } })
 @Delete(':fotoId') @HttpCode(204) quitar(@Req() r:Request,@Param('id') id:string,@Param('fotoId') fotoId:string) {return this.catalogo.quitarFoto(token(r),id,fotoId);}
 @Doc({
  acceso: 'opcional', resumen: 'Ver una foto de una publicación',
  detalle: '`grande.webp` (hasta 1280 px) o `miniatura.webp` (hasta 480 px). De una oferta visible es pública y cacheable por un día; de una inactiva o retirada, solo la ven su dueño y los administradores, sin caché compartida.',
  archivo: ['image/webp'], errores: { 404: 'No existe o no es visible para quien consulta' },
 })
 @Get(':fotoId/:archivo')
 async archivo(@Req() r:Request,@Param('id') id:string,@Param('fotoId') fotoId:string,@Param('archivo') archivo:string,@Res() response:Response) {
  const foto=await this.catalogo.archivoFoto(token(r),id,fotoId,archivo);
  response.setHeader('Content-Type','image/webp');
  response.setHeader('Cache-Control',foto.publica?FOTO_PUBLICA:'private, no-store');
  response.setHeader('Content-Security-Policy',"default-src 'none'; sandbox");
  response.setHeader('Content-Length',String(foto.contenido.length));
  response.end(foto.contenido);
 }
}
@ApiTags('Catálogo')
@Controller('publicaciones')
export class CatalogoController {
 constructor(@Inject(Catalogo) private readonly catalogo:Catalogo) {}
 @Doc({ acceso: 'publico', resumen: 'Ver categorías y distritos', devuelve: ref('OpcionesCatalogo') })
 @Header('Cache-Control', REFERENCIA) @Get('opciones') opciones() {return this.catalogo.opciones();}
 @Doc({ resumen: 'Listar mis publicaciones', detalle: 'Incluye las inactivas y las retiradas por moderación. Mismos filtros que la búsqueda.', consultas: filtrosCatalogo, devuelve: ref('PaginaPublicacionesPropias'), errores: { 404: 'Aún no tienes perfil de proveedor' } })
 @Get('mias') propias(@Req() r:Request,@Query() q:unknown) {return this.catalogo.propias(token(r),q);}
 @Doc({
  acceso: 'publico', resumen: 'Buscar publicaciones',
  detalle: 'Solo ofertas activas, permitidas y de proveedores habilitados. Los filtros se combinan (AND); la búsqueda ignora tildes. Una página mayor al total devuelve items vacíos. Parámetros repetidos o desconocidos: 400.',
  consultas: filtrosCatalogo, devuelve: ref('PaginaPublicaciones'),
 })
 @Header('Cache-Control', PUBLICA) @Get() listar(@Query() q:unknown) {return this.catalogo.listar(q);}
 @Doc({ resumen: 'Ver la ubicación exacta de mi oferta', detalle: 'Solo el dueño: el punto guardado y el que ve el público.', devuelve: ref('UbicacionPropia'), errores: PROPIA })
 @Get(':id/ubicacion') ubicacion(@Req() r:Request,@Param('id') id:string) {return this.catalogo.ubicacionPropia(token(r),id);}
 @Doc({ resumen: 'Marcar la ubicación de mi oferta', detalle: 'El punto debe estar en la zona de servicio de Qatu (Huamanga y alrededores).', cuerpo: Ubicacion, devuelve: ref('UbicacionGuardada'), errores: { 400: 'Fuera de la zona de servicio o datos inválidos', ...PROPIA } })
 @Put(':id/ubicacion') ubicar(@Req() r:Request,@Param('id') id:string,@Body() d:unknown) {return this.catalogo.ubicar(token(r),id,d);}
 @Doc({ resumen: 'Quitar la ubicación de mi oferta', errores: PROPIA })
 @Delete(':id/ubicacion') @HttpCode(204) quitarUbicacion(@Req() r:Request,@Param('id') id:string) {return this.catalogo.quitarUbicacion(token(r),id);}
 @Doc({ acceso: 'publico', resumen: 'Ver el detalle de una publicación', devuelve: ref('Publicacion'), errores: { 404: 'No existe o no está visible' } })
 @Header('Cache-Control', PUBLICA) @Get(':id') consultar(@Param('id') id:string) {return this.catalogo.consultar(id);}
 @Doc({
  resumen: 'Publicar una oferta',
  detalle: 'Requiere perfil de proveedor aprobado y público, y WhatsApp visible en Mi cuenta. Herramienta: precio fijo por día. Servicio: precio fijo por servicio o cotización.',
  cuerpo: AltaPublicacion, devuelve: ref('PublicacionPropia'),
  errores: { 403: 'Verificación no aprobada o perfil no público (PROVEEDOR_NO_HABILITADO)', 404: 'Aún no tienes perfil de proveedor', 409: 'Falta tu WhatsApp visible (WHATSAPP_REQUERIDO)' },
 })
 @Post() crear(@Req() r:Request,@Body() d:unknown) {return this.catalogo.crear(token(r),d);}
 @Doc({
  resumen: 'Editar mi oferta',
  detalle: 'El tipo no cambia. No hay borrado: se desactiva. Una oferta retirada por moderación no se puede reactivar.',
  cuerpo: EdicionPublicacion, devuelve: ref('PublicacionPropia'),
  errores: { 403: 'La oferta es de otro proveedor o tu verificación no está aprobada', 404: 'La oferta no existe', 409: 'La versión cambió o la oferta fue retirada (OFERTA_RETIRADA)' },
 })
 @Patch(':id') editar(@Req() r:Request,@Param('id') id:string,@Body() d:unknown) {return this.catalogo.editar(token(r),id,d);}
}
@ApiTags('Administración')
@Controller('admin/publicaciones')
export class ModeracionController {
 constructor(@Inject(Catalogo) private readonly catalogo:Catalogo) {}
 @Doc({ acceso: 'admin', resumen: 'Listar todas las publicaciones', detalle: 'Incluye inactivas y retiradas.', consultas: filtrosCatalogo, devuelve: ref('PaginaPublicacionesPropias') })
 @Get() listar(@Req() r:Request,@Query() q:unknown) {return this.catalogo.administrativas(token(r),q);}
 @Doc({ acceso: 'admin', resumen: 'Ver el historial de moderación de una publicación', devuelve: lista(ref('EventoModeracion')), errores: { 404: 'La oferta no existe' } })
 @Get(':id/auditoria') auditoria(@Req() r:Request,@Param('id') id:string) {return this.catalogo.auditoria(token(r),id);}
 @Doc({
  acceso: 'admin', resumen: 'Permitir o retirar una publicación',
  detalle: 'Queda auditado con motivo. Volver a permitirla no la reactiva si el dueño la dejó inactiva.',
  cuerpo: Moderacion, devuelve: ref('PublicacionPropia'), errores: { 404: 'La oferta no existe', 409: 'La versión cambió' },
 })
 @Patch(':id/moderacion') moderar(@Req() r:Request,@Param('id') id:string,@Body() d:unknown) {return this.catalogo.moderar(token(r),id,d);}
}
