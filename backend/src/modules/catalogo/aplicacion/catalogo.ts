import { categorias, zonas, filtros, entradaOferta, uuid, objeto, version, texto, fallo, ErrorCatalogo, type Publicacion, type ProveedorCatalogo } from '../dominio/oferta';
import type { IdentidadCatalogo, ProveedoresCatalogo, RepositorioCatalogo } from '../dominio/puertos';
import { entradaUbicacion, puntoPublico } from '../dominio/ubicacion';
import { FotoRechazada, MAXIMO_BYTES_FOTO, MAXIMO_FOTOS, urlFoto, type FotoGuardada, type ProcesarFoto, type RepositorioFotos, type Variante } from '../dominio/fotos';
type ArchivoEntrante = { buffer: Uint8Array; mimetype: string; size: number };
const sinFotos: RepositorioFotos = { deOferta: async () => [], agregar: async () => [], quitar: async () => false, ordenar: async () => [], contenido: async () => null };
export class Catalogo {
  constructor(private readonly repo:RepositorioCatalogo,private readonly identidad:IdentidadCatalogo,private readonly proveedores:ProveedoresCatalogo,
    private readonly fotos:{repo:RepositorioFotos;procesar:ProcesarFoto}={repo:sinFotos,procesar:async()=>{throw new FotoRechazada('FORMATO');}}) {}
  opciones() { return {categorias,zonas}; }
  private async proveedor(token:string, publicar=false) {
    await this.identidad.resolver(token);
    const propio = await this.proveedores.propio(token);
    if (publicar && (propio.estadoVerificacion!=='aprobada' || !propio.visiblePublicamente)) throw new ErrorCatalogo('PROVEEDOR_NO_HABILITADO',403,'Para publicar necesitas verificación aprobada y un perfil público.');
    return propio;
  }
  private async admin(token:string) {
    const actor=await this.identidad.resolver(token);
    if (!actor.roles.includes('admin')) throw new ErrorCatalogo('SIN_PERMISO',403,'Esta acción requiere una cuenta administrativa.');
    return actor;
  }
  private publico(p:Publicacion,proveedor:ProveedorCatalogo) {
    const {activa,estadoModeracion,version,...datos}=p,fotos=this.conUrls(p);
    // Portada: la primera foto del proveedor; sin fotos, la ilustración de la categoría.
    return {...datos,fotos,recursos:datos.recursos.filter(r=>r.activo),moneda:'PEN',proveedor,imagen:fotos[0]?.miniatura??'/ilustraciones/'+categorias.find(c=>c.id===p.categoriaId)!.imagen+'.svg',zona:zonas.find(z=>z.id===p.zonaId)!};
  }
  private conUrls(p:{id:string;fotos?:{id:string;ancho:number;alto:number}[]}) {
    return (p.fotos??[]).map(f=>({id:f.id,ancho:f.ancho,alto:f.alto,grande:urlFoto(p.id,f.id,'grande'),miniatura:urlFoto(p.id,f.id,'miniatura')}));
  }
  async listar(value:unknown) {
    const f=filtros(value), proveedores=await this.proveedores.habilitados();
    const resultado=await this.repo.listar(f,{habilitados:proveedores.map(p=>p.id)});
    return {...resultado,items:resultado.items.map(p=>this.publico(p,proveedores.find(v=>v.id===p.proveedorId)!)),page:f.page,limit:f.limit};
  }
  async consultar(id:string) {
    const p=await this.repo.porId(uuid(id));
    const proveedor=p && (await this.proveedores.habilitados()).find(v=>v.id===p.proveedorId);
    if (!p || !p.activa || p.estadoModeracion!=='permitida' || !proveedor) throw new ErrorCatalogo('OFERTA_NO_DISPONIBLE',404,'Esta publicación no está disponible.');
    return this.publico(p,proveedor);
  }
  async propias(token:string,value:unknown) {
    const proveedor=await this.proveedor(token),f=filtros(value);
    const r=await this.repo.listar(f,{proveedorId:proveedor.id});
    return {...r,items:r.items.map(p=>({...p,fotos:this.conUrls(p)})),page:f.page,limit:f.limit};
  }
  async crear(token:string,value:unknown) {
    const proveedor=await this.proveedor(token,true);
    if (!await this.identidad.tieneWhatsapp((await this.identidad.resolver(token)).id)) throw new ErrorCatalogo('WHATSAPP_REQUERIDO',409,'Agrega tu WhatsApp en Mi cuenta y permite mostrarlo a tus clientes para publicar ofertas.');
    return this.repo.crear(proveedor.id,entradaOferta(value).datos);
  }
  async editar(token:string,id:string,value:unknown) {
    const proveedor=await this.proveedor(token,true),datos=entradaOferta(value,true);
    return this.repo.editar(uuid(id),proveedor.id,datos.versionActual!,datos.datos);
  }
  /** Solo el dueño de la oferta ve y cambia su punto exacto (011). */
  private async propia(token:string,id:string) {
    const proveedor=await this.proveedor(token),p=await this.repo.porId(uuid(id));
    if (!p || p.proveedorId!==proveedor.id) throw new ErrorCatalogo('OFERTA_NO_DISPONIBLE',404,'Esta publicación no está disponible.');
    return p;
  }
  /** Siempre un objeto JSON: `{ ubicacion: null }` si aún no se marcó (un null suelto llega como cuerpo vacío). */
  async ubicacionPropia(token:string,id:string) { return { ubicacion: await this.repo.ubicacion((await this.propia(token,id)).id) }; }
  async ubicar(token:string,id:string,value:unknown) {
    const p=await this.propia(token,id),d=entradaUbicacion(value);
    return this.repo.guardarUbicacion(p.id,{lat:d.lat,lng:d.lng,precision:d.precision,publica:puntoPublico(p.proveedorId,d,d.precision)});
  }
  async quitarUbicacion(token:string,id:string) { await this.repo.quitarUbicacion((await this.propia(token,id)).id); }
  /** Para Reservas: el punto exacto, que solo se entrega a la contraparte de una reserva activa. */
  async ubicacionExacta(publicacionId:string) { const u=await this.repo.ubicacion(publicacionId); return u?{lat:u.lat,lng:u.lng}:null; }
  async administrativas(token:string,value:unknown) { await this.admin(token); const f=filtros(value),r=await this.repo.listar(f,{admin:true});return {...r,items:r.items.map(p=>({...p,fotos:this.conUrls(p)})),page:f.page,limit:f.limit}; }
  /** Fotos (013.2): solo el dueño, con verificación aprobada, y nunca en una oferta retirada por moderación. */
  private async fotosEditables(token:string,id:string) {
    await this.proveedor(token,true);
    const p=await this.propia(token,id);
    if (p.estadoModeracion==='retirada') throw new ErrorCatalogo('OFERTA_RETIRADA',409,'La oferta fue retirada por moderación. No puedes cambiar sus fotos.');
    return p;
  }
  private vistaFotos(publicacionId:string,fotos:FotoGuardada[]) {
    return {items:fotos.map(f=>({...f,grande:urlFoto(publicacionId,f.id,'grande'),miniatura:urlFoto(publicacionId,f.id,'miniatura')})),maximo:MAXIMO_FOTOS,maximoBytes:MAXIMO_BYTES_FOTO};
  }
  /** Lo usa el guard antes de recibir archivos: solo el dueño llega a subir bytes. */
  async exigirDuenoFotos(token:string,id:string) { await this.fotosEditables(token,id); }
  async fotosPropias(token:string,id:string) { const p=await this.propia(token,id); return this.vistaFotos(p.id,await this.fotos.repo.deOferta(p.id)); }
  async subirFotos(token:string,id:string,body:unknown,recibidas:ArchivoEntrante[]) {
    if (body && typeof body==='object' && Object.keys(body).length) fallo('Revisa los datos de las fotos.');
    if (!recibidas.length || recibidas.length>MAXIMO_FOTOS) fallo(`Adjunta de 1 a ${MAXIMO_FOTOS} fotos.`);
    const p=await this.fotosEditables(token,id),procesadas=[];
    // Una a una: acota la memoria que usa el procesamiento.
    try { for (const a of recibidas) procesadas.push(await this.fotos.procesar(a)); }
    catch (error) {
      if (error instanceof FotoRechazada) throw new ErrorCatalogo('FOTO_INVALIDA',400,error.motivo==='TAMANO'?'Cada foto debe ocupar como máximo 5 MiB.':'Solo se admiten fotos JPG, PNG o WebP que se puedan abrir (sin animación y de hasta 40 megapíxeles).');
      throw error;
    }
    return this.vistaFotos(p.id,await this.fotos.repo.agregar(p.id,procesadas));
  }
  async quitarFoto(token:string,id:string,fotoId:string) {
    const p=await this.fotosEditables(token,id);
    if (!await this.fotos.repo.quitar(p.id,uuid(fotoId))) throw new ErrorCatalogo('FOTO_NO_EXISTE',404,'La foto no existe.');
  }
  async ordenarFotos(token:string,id:string,value:unknown) {
    const p=await this.fotosEditables(token,id),d=objeto(value,['ids']);
    if (!Array.isArray(d.ids) || d.ids.length>MAXIMO_FOTOS) fallo('Indica el nuevo orden de las fotos.');
    return this.vistaFotos(p.id,await this.fotos.repo.ordenar(p.id,d.ids.map(uuid)));
  }
  /**
   * Archivo de una foto. De una oferta visible lo ve cualquiera (y se puede guardar en caché pública);
   * de una inactiva o retirada, solo su dueño o un administrador, sin caché compartida.
   */
  async archivoFoto(token:string,id:string,fotoId:string,archivo:string) {
    const variante=({'grande.webp':'grande','miniatura.webp':'miniatura'} as Record<string,Variante>)[archivo];
    const noDisponible=()=>new ErrorCatalogo('FOTO_NO_DISPONIBLE',404,'La foto no está disponible.');
    if (!variante) throw noDisponible();
    const p=await this.repo.porId(uuid(id)),fid=uuid(fotoId);
    if (!p || !p.fotos?.some(f=>f.id===fid)) throw noDisponible();
    let publica=p.activa && p.estadoModeracion==='permitida' && (await this.proveedores.habilitados()).some(v=>v.id===p.proveedorId);
    if (!publica) {
      const actor=token?await this.identidad.resolver(token).catch(()=>null):null;
      const propia=actor && !actor.roles.includes('admin') ? await this.proveedores.propio(token).then(v=>v.id===p.proveedorId).catch(()=>false) : false;
      if (!actor || (!actor.roles.includes('admin') && !propia)) throw noDisponible();
    }
    const contenido=await this.fotos.repo.contenido(p.id,fid,variante);
    if (!contenido) throw noDisponible();
    return {contenido,publica};
  }
  async moderar(token:string,id:string,value:unknown) {
    const actor=await this.admin(token),d=objeto(value,['estado','motivo','versionActual']);
    if (!['permitida','retirada'].includes(String(d.estado))) throw new ErrorCatalogo('ENTRADA_INVALIDA',400,'Selecciona una decisión válida.');
    return this.repo.moderar(uuid(id),actor.id,version(d.versionActual),d.estado as 'permitida'|'retirada',texto(d.motivo,10,500));
  }
  async auditoria(token:string,id:string) { await this.admin(token); if (!await this.repo.porId(uuid(id))) throw new ErrorCatalogo('OFERTA_NO_EXISTE',404,'La oferta no existe.');return this.repo.auditoria(id); }
}
