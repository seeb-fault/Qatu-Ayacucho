export interface RecursoOferta { id?:string; identificador:string; activo:boolean }
export interface DatosPublicacion {
 tipo:'herramienta'|'servicio';categoriaId:string;zonaId:string;titulo:string;descripcion:string;incluye:string[];condiciones:string[];
 modalidadPrecio:'fija'|'cotizacion';tarifaCentimos:number|null;unidad:'día'|'servicio'|null;activa:boolean;recursos:RecursoOferta[];
}
/** Foto de una oferta (013.2): WebP sin metadatos, en 1280 px (grande) y 480 px (miniatura). */
export interface FotoPublicacion { id:string;ancho:number;alto:number;grande:string;miniatura:string }
export interface PublicacionPropia extends DatosPublicacion { id:string;proveedorId:string;version:number;estadoModeracion:'permitida'|'retirada';creadoEn:string;fotos?:FotoPublicacion[] }
export interface OpcionesCatalogo { categorias:{id:string;nombre:string;tipo:'herramienta'|'servicio';imagen:string}[];zonas:{id:string;nombre:string}[] }
export interface PaginaOfertas {items:PublicacionPropia[];page:number;limit:number;total:number}
export type UbicacionPublica = {lat:number;lng:number;precision:'exacta'|'aproximada'};
export interface PublicacionPublica extends DatosPublicacion {id:string;proveedorId:string;imagen:string;fotos?:FotoPublicacion[];ubicacion?:UbicacionPublica|null;zona:{id:string;nombre:string};proveedor:{id:string;nombrePublico:string;estadoVerificacion:string}}
