'use client';

import { useEffect, useRef, useState } from 'react';
import Icono from '@/components/descubrimiento/Icono';
import { apiFormulario, apiJson } from '@/lib/api/http';
import styles from './fotos.module.css';

interface Foto { id: string; posicion: number; ancho: number; alto: number; bytes: number; grande: string; miniatura: string }
interface Fotos { items: Foto[]; maximo: number; maximoBytes: number }

const TIPOS = ['image/jpeg', 'image/png', 'image/webp'];
const MIB = 1024 * 1024;
/** Lado máximo al reducir en el navegador; el servidor guarda hasta 1280 px, así que no se pierde calidad visible. */
const LADO_REDUCIDO = 2560;

/**
 * Las fotos de celular suelen pasar de 5 MB. En vez de rechazarlas, el navegador las reduce a JPEG antes de subirlas
 * (aplica la orientación de la cámara). Devuelve null si el navegador no puede abrir la imagen.
 */
async function reducir(archivo: File, maximoBytes: number): Promise<File | null> {
  try {
    const imagen = await createImageBitmap(archivo);
    const escala = Math.min(1, LADO_REDUCIDO / Math.max(imagen.width, imagen.height));
    const lienzo = document.createElement('canvas');
    lienzo.width = Math.round(imagen.width * escala); lienzo.height = Math.round(imagen.height * escala);
    lienzo.getContext('2d')!.drawImage(imagen, 0, 0, lienzo.width, lienzo.height);
    imagen.close();
    for (const calidad of [0.88, 0.75, 0.6]) {
      const blob = await new Promise<Blob | null>(listo => lienzo.toBlob(listo, 'image/jpeg', calidad));
      if (blob && blob.size <= maximoBytes) return new File([blob], archivo.name.replace(/\.[^.]*$/, '') + '.jpg', { type: 'image/jpeg' });
    }
    return null;
  } catch { return null; }
}

/**
 * Fotos de la oferta (013.2). El proveedor sube hasta 5; la primera es la portada en la búsqueda y en el detalle.
 * Qatu las recodifica a WebP y les quita los metadatos (fecha, cámara y ubicación GPS) antes de publicarlas.
 */
export default function EditorFotos({ publicacionId, alCambiar }: { publicacionId: string; alCambiar?: () => void }) {
  const [fotos, setFotos] = useState<Fotos | null>(null);
  const [estado, setEstado] = useState<'cargando' | 'listo' | 'subiendo' | 'guardando'>('cargando');
  const [error, setError] = useState('');
  const [mensaje, setMensaje] = useState('');
  const entrada = useRef<HTMLInputElement>(null);
  const ruta = `/publicaciones/${publicacionId}/fotos`;

  useEffect(() => {
    let vigente = true;
    apiJson<Fotos>(ruta)
      .then(f => { if (vigente) setFotos(f); })
      .catch(e => { if (vigente) setError(e instanceof Error ? e.message : 'No se pudieron cargar las fotos.'); })
      .finally(() => { if (vigente) setEstado('listo'); });
    return () => { vigente = false; };
  }, [ruta]);

  const maximo = fotos?.maximo ?? 5, libres = maximo - (fotos?.items.length ?? 0);

  async function cambiar(accion: () => Promise<Fotos | void>, ok: string, cargando: 'subiendo' | 'guardando' = 'guardando') {
    setEstado(cargando); setError(''); setMensaje('');
    try {
      const r = await accion();
      setFotos(r ?? await apiJson<Fotos>(ruta));
      setMensaje(ok);
      alCambiar?.();
    } catch (e) { setError(e instanceof Error ? e.message : 'No se pudo completar la operación.'); }
    finally { setEstado('listo'); if (entrada.current) entrada.current.value = ''; }
  }

  async function subir(lista: FileList | null) {
    const elegidos = Array.from(lista ?? []);
    if (!elegidos.length) return;
    const archivos = elegidos;
    // Revisión previa para avisar rápido; el servidor vuelve a validar el contenido real.
    if (archivos.length > libres) { setError(libres ? `Puedes agregar ${libres} foto${libres === 1 ? '' : 's'} más (máximo ${maximo}).` : `Ya tienes ${maximo} fotos. Quita una para agregar otra.`); return; }
    const otroFormato = archivos.find(a => !TIPOS.includes(a.type));
    if (otroFormato) { setError(`«${otroFormato.name}» no es JPG, PNG ni WebP. Si es una foto de iPhone (HEIC), compártela como JPG o elige «Más compatible» en Ajustes › Cámara › Formatos.`); return; }
    const maximoBytes = fotos?.maximoBytes ?? 5 * MIB, listos: File[] = [];
    setEstado('subiendo'); setError(''); setMensaje('');
    for (const a of archivos) {
      const listo = a.size <= maximoBytes ? a : await reducir(a, maximoBytes);
      if (!listo) { setEstado('listo'); setError(`«${a.name}» pesa ${(a.size / MIB).toFixed(1)} MB y no pudimos reducirla. Prueba con otra foto o redúcela a menos de 5 MB.`); if (entrada.current) entrada.current.value = ''; return; }
      listos.push(listo);
    }
    const form = new FormData();
    listos.forEach(a => form.append('fotos', a, a.name));
    void cambiar(() => apiFormulario<Fotos>(ruta, form), archivos.length === 1 ? 'Foto agregada.' : `${archivos.length} fotos agregadas.`, 'subiendo');
  }

  function portada(id: string) {
    const ids = [id, ...fotos!.items.map(f => f.id).filter(v => v !== id)];
    void cambiar(() => apiJson<Fotos>(ruta + '/orden', 'PUT', { ids }), 'Portada actualizada.');
  }

  function mover(indice: number, paso: -1 | 1) {
    const ids = fotos!.items.map(f => f.id);
    [ids[indice], ids[indice + paso]] = [ids[indice + paso], ids[indice]];
    void cambiar(() => apiJson<Fotos>(ruta + '/orden', 'PUT', { ids }), 'Orden actualizado.');
  }

  const ocupado = estado !== 'listo';
  return <section className={styles.editor} aria-labelledby="titulo-fotos-editor" aria-busy={ocupado}>
    <h2 id="titulo-fotos-editor">Fotos de la oferta</h2>
    <p className={styles.ayuda}>Sube hasta {maximo} fotos reales de tu herramienta o de tus trabajos. La primera es la portada. Antes de publicarlas quitamos la fecha, el modelo de la cámara y la ubicación GPS que guardan los celulares.</p>
    {fotos && fotos.items.length > 0 && <ol className={styles.lista} aria-label="Fotos en orden">
      {fotos.items.map((f, i) => <li key={f.id} className={styles.foto}>
        <img src={f.miniatura} alt={`Foto ${i + 1}`} width={f.ancho} height={f.alto} loading="lazy"/>
        {i === 0 && <span className={styles.portada}>Portada</span>}
        <div className={styles.acciones}>
          {i > 0 && <button type="button" className="button outline small" disabled={ocupado} onClick={() => portada(f.id)} aria-label={`Usar la foto ${i + 1} como portada`}>Portada</button>}
          {i > 0 && <button type="button" className={styles.icono} disabled={ocupado} onClick={() => mover(i, -1)} aria-label={`Mover la foto ${i + 1} antes`}><Icono nombre="arrow" size={16}/></button>}
          {i < fotos.items.length - 1 && <button type="button" className={styles.icono} disabled={ocupado} onClick={() => mover(i, 1)} aria-label={`Mover la foto ${i + 1} después`}><Icono nombre="arrow" size={16}/></button>}
          <button type="button" className={styles.quitar} disabled={ocupado} onClick={() => void cambiar(() => apiJson(`${ruta}/${f.id}`, 'DELETE', {}), 'Foto quitada.')} aria-label={`Quitar la foto ${i + 1}`}><Icono nombre="close" size={16}/></button>
        </div>
      </li>)}
    </ol>}
    {fotos && fotos.items.length === 0 && <p className={styles.vacio}>Aún no tiene fotos: se muestra una ilustración de la categoría.</p>}
    {error && <p role="alert" className={styles.error}>{error}</p>}
    {mensaje && <p role="status" className={styles.exito}>{mensaje}</p>}
    <div>
      <input ref={entrada} id={`fotos-${publicacionId}`} className={styles.archivo} type="file" accept={TIPOS.join(',')} multiple disabled={ocupado || libres <= 0} onChange={e => void subir(e.currentTarget.files)}/>
      <label htmlFor={`fotos-${publicacionId}`} className={'button primary' + (ocupado || libres <= 0 ? ' ' + styles.deshabilitado : '')}>
        <Icono nombre="plus" size={16}/>{estado === 'subiendo' ? 'Subiendo…' : libres > 0 ? `Agregar fotos (${libres} disponible${libres === 1 ? '' : 's'})` : 'Llegaste al máximo de fotos'}
      </label>
    </div>
  </section>;
}
