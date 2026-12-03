'use client';

import { useEffect, useRef, useState } from 'react';
import Icono from '@/components/descubrimiento/Icono';
import { apiFormulario, apiJson } from '@/lib/api/http';
import styles from './fotos.module.css';

interface Foto { id: string; posicion: number; ancho: number; alto: number; bytes: number; grande: string; miniatura: string }
interface Fotos { items: Foto[]; maximo: number; maximoBytes: number }

const TIPOS = ['image/jpeg', 'image/png', 'image/webp'];
const MIB = 1024 * 1024;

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

  function subir(lista: FileList | null) {
    const archivos = Array.from(lista ?? []);
    if (!archivos.length) return;
    // Revisión previa para avisar rápido; el servidor vuelve a validar el contenido real.
    if (archivos.length > libres) { setError(libres ? `Puedes agregar ${libres} foto${libres === 1 ? '' : 's'} más (máximo ${maximo}).` : `Ya tienes ${maximo} fotos. Quita una para agregar otra.`); return; }
    const mala = archivos.find(a => !TIPOS.includes(a.type) || a.size > (fotos?.maximoBytes ?? 5 * MIB));
    if (mala) { setError(`«${mala.name}» no se puede subir: usa fotos JPG, PNG o WebP de hasta 5 MB.`); return; }
    const form = new FormData();
    archivos.forEach(a => form.append('fotos', a, a.name));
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
      <input ref={entrada} id={`fotos-${publicacionId}`} className={styles.archivo} type="file" accept={TIPOS.join(',')} multiple disabled={ocupado || libres <= 0} onChange={e => subir(e.currentTarget.files)}/>
      <label htmlFor={`fotos-${publicacionId}`} className={'button primary' + (ocupado || libres <= 0 ? ' ' + styles.deshabilitado : '')}>
        <Icono nombre="plus" size={16}/>{estado === 'subiendo' ? 'Subiendo…' : libres > 0 ? `Agregar fotos (${libres} disponible${libres === 1 ? '' : 's'})` : 'Llegaste al máximo de fotos'}
      </label>
    </div>
  </section>;
}
