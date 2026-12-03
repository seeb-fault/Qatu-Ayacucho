/** Fotos de las publicaciones (013.2): hasta 5 por oferta; la primera es la portada. */
export const MAXIMO_FOTOS = 5;
export const MAXIMO_BYTES_FOTO = 5 * 1024 * 1024;
export type Variante = 'grande' | 'miniatura';

export class FotoRechazada extends Error {
  constructor(readonly motivo: 'TAMANO' | 'FORMATO') { super(motivo); }
}
/** Procesa una foto recibida (validar, quitar metadatos, generar tamaños). */
export type ProcesarFoto = (archivo: { buffer: Uint8Array; mimetype: string; size: number }) => Promise<FotoProcesada>;

export interface FotoProcesada { id: string; ancho: number; alto: number; grande: Buffer; miniatura: Buffer }
export interface FotoGuardada { id: string; posicion: number; ancho: number; alto: number; bytes: number; creadaEn: string }

export interface RepositorioFotos {
  /** Fotos de una oferta, en orden (la primera es la portada). */
  deOferta(publicacionId: string): Promise<FotoGuardada[]>;
  /** Agrega al final; respeta el máximo por oferta bajo un bloqueo de la publicación. */
  agregar(publicacionId: string, fotos: FotoProcesada[]): Promise<FotoGuardada[]>;
  /** false si la foto no es de esa oferta. */
  quitar(publicacionId: string, fotoId: string): Promise<boolean>;
  /** `ids` debe contener exactamente las fotos actuales de la oferta. */
  ordenar(publicacionId: string, ids: string[]): Promise<FotoGuardada[]>;
  contenido(publicacionId: string, fotoId: string, variante: Variante): Promise<Buffer | null>;
}

/** URL pública de una foto. Lleva extensión para que la CDN la trate como archivo estático y la guarde. */
export const urlFoto = (publicacionId: string, fotoId: string, variante: Variante) => `/api/v1/publicaciones/${publicacionId}/fotos/${fotoId}/${variante}.webp`;
