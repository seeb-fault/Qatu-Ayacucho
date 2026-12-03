import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { detectarTipo, type ArchivoEntrante } from '../../../shared/infraestructura/archivos-cifrados';
import { FotoRechazada, MAXIMO_BYTES_FOTO, type FotoProcesada } from '../dominio/fotos';

const TIPOS = ['image/jpeg', 'image/png', 'image/webp'] as const;
const FORMATOS: Record<string, (typeof TIPOS)[number]> = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
/** 40 megapíxeles: más que cualquier cámara de celular, y un tope contra «bombas» de descompresión. */
const MAXIMO_PIXELES = 40_000_000;
export const LADO_GRANDE = 1280, LADO_MINIATURA = 480;

const esWebp = (b: Buffer) => b.length > 12 && b.subarray(0, 4).toString('ascii') === 'RIFF' && b.subarray(8, 12).toString('ascii') === 'WEBP';
/**
 * JPEG por su inicio (FF D8 FF). No se exige que termine en FF D9: muchos celulares guardan datos después de la imagen
 * (fotos en movimiento, mapas de profundidad). Igual se descartan: el decodificador lee solo la imagen y se recodifica.
 */
const esJpeg = (b: Buffer) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;

/**
 * Valida y vuelve a codificar una foto. El formato se reconoce por el contenido (firma y decodificador), no por el
 * nombre ni por lo que declara el navegador. Se recodifica a WebP sin metadatos: así no se publican EXIF ni GPS,
 * y el archivo que se sirve lo generó Qatu, no el usuario. Antes se aplica la orientación de la cámara.
 */
export async function procesarFoto(archivo: ArchivoEntrante): Promise<FotoProcesada> {
  const buffer = Buffer.from(archivo.buffer);
  if (!buffer.length || buffer.length !== archivo.size || buffer.length > MAXIMO_BYTES_FOTO) throw new FotoRechazada('TAMANO');
  const firma = esWebp(buffer) ? 'image/webp' : esJpeg(buffer) ? 'image/jpeg' : detectarTipo(buffer);
  if (!firma || !(TIPOS as readonly string[]).includes(firma) || firma !== archivo.mimetype) throw new FotoRechazada('FORMATO');
  try {
    const base = sharp(buffer, { limitInputPixels: MAXIMO_PIXELES, failOn: 'error' });
    const meta = await base.metadata();
    if (FORMATOS[meta.format ?? ''] !== firma || (meta.pages ?? 1) > 1) throw new FotoRechazada('FORMATO');
    const orientada = base.rotate();
    const [grande, miniatura] = await Promise.all([
      orientada.clone().resize({ width: LADO_GRANDE, height: LADO_GRANDE, fit: 'inside', withoutEnlargement: true }).webp({ quality: 80 }).toBuffer({ resolveWithObject: true }),
      orientada.clone().resize({ width: LADO_MINIATURA, height: LADO_MINIATURA, fit: 'inside', withoutEnlargement: true }).webp({ quality: 75 }).toBuffer(),
    ]);
    return { id: randomUUID(), ancho: grande.info.width, alto: grande.info.height, grande: grande.data, miniatura };
  } catch (error) {
    if (error instanceof FotoRechazada) throw error;
    // Archivo dañado, truncado o con más píxeles de los admitidos.
    throw new FotoRechazada('FORMATO');
  }
}
