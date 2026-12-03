import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { Pool } from 'pg';
import sharp from 'sharp';
import { test } from '@jest/globals';
import { crearApp } from '../../src/app';
import { Catalogo } from '../../src/modules/catalogo/aplicacion/catalogo';
import { FotoRechazada, type FotoGuardada, type FotoProcesada, type RepositorioFotos } from '../../src/modules/catalogo/dominio/fotos';
import type { Publicacion } from '../../src/modules/catalogo/dominio/oferta';
import { FotosConInvalidacion } from '../../src/modules/catalogo/infraestructura/cache';
import { PostgresFotos } from '../../src/modules/catalogo/infraestructura/fotos';
import { procesarFoto } from '../../src/modules/catalogo/infraestructura/imagenes';
import { AlmacenMemoria } from '../../src/shared/infraestructura/almacen';
import { ArchivosExternos } from '../../src/shared/infraestructura/archivos-externos';
import { caso } from '../caso';

/** Foto de cámara de prueba: JPEG con EXIF (marca, modelo y GPS) y orientación 6 (girada 90°). */
const fotoDeCamara = (ancho = 3000, alto = 2000) => sharp({ create: { width: ancho, height: alto, channels: 3, background: { r: 200, g: 120, b: 40 } } })
  .jpeg({ quality: 70 })
  .withExif({ IFD0: { Make: 'CamaraPrueba', Model: 'Modelo X' }, IFD3: { GPSLatitudeRef: 'S', GPSLatitude: '13/1 9/1 36/1', GPSLongitudeRef: 'W', GPSLongitude: '74/1 13/1 32/1' } })
  .withMetadata({ orientation: 6 })
  .toBuffer();
const png = (lado = 600) => sharp({ create: { width: lado, height: lado, channels: 4, background: { r: 0, g: 90, b: 200, alpha: 1 } } }).png().toBuffer();
const archivo = (buffer: Buffer, mimetype: string) => ({ buffer, mimetype, size: buffer.length });

test('procesar foto: WebP sin EXIF ni GPS, orientada y en dos tamaños', async () => {
  const original = await fotoDeCamara();
  assert.ok((await sharp(original).metadata()).exif, 'la foto de prueba debe traer EXIF');
  const f = await procesarFoto(archivo(original, 'image/jpeg'));
  for (const [variante, lado] of [[f.grande, 1280], [f.miniatura, 480]] as const) {
    const m = await sharp(variante).metadata();
    assert.equal(m.format, 'webp');
    assert.equal(m.exif, undefined, 'no debe quedar EXIF');
    assert.equal(m.icc, undefined);
    assert.ok(!variante.includes(Buffer.from('CamaraPrueba')), 'no debe quedar la marca de la cámara');
    // Orientación 6: la foto de 3000×2000 queda vertical.
    assert.equal(Math.max(m.width!, m.height!), lado);
    assert.ok(m.height! > m.width!, 'se aplicó la orientación de la cámara');
  }
  assert.deepEqual([f.ancho, f.alto], [853, 1280]);
  // Una foto pequeña no se agranda.
  const chica = await procesarFoto(archivo(await png(300), 'image/png'));
  assert.deepEqual([chica.ancho, chica.alto], [300, 300]);
  // Celulares que guardan datos después de la imagen (foto en movimiento): se acepta y la cola no llega al WebP.
  const conCola = Buffer.concat([await fotoDeCamara(800, 600), Buffer.from('MotionPhoto_Data'.repeat(400))]);
  const movimiento = await procesarFoto(archivo(conCola, 'image/jpeg'));
  assert.ok(!movimiento.grande.includes(Buffer.from('MotionPhoto_Data')));
  const webp = await sharp(await png()).webp().toBuffer();
  assert.equal((await procesarFoto(archivo(webp, 'image/webp'))).ancho, 600);
});

test('procesar foto: rechaza tipos falsos, archivos dañados, animaciones y tamaños fuera de rango', async () => {
  const rechazo = async (a: ReturnType<typeof archivo>, motivo: 'TAMANO' | 'FORMATO') =>
    assert.rejects(procesarFoto(a), (e: unknown) => e instanceof FotoRechazada && e.motivo === motivo);
  const jpeg = await fotoDeCamara(400, 300);
  await rechazo(archivo(jpeg, 'image/png'), 'FORMATO'); // el tipo declarado no coincide con el contenido
  await rechazo(archivo(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'image/jpeg'), 'FORMATO');
  await rechazo(archivo(Buffer.from('GIF89a' + 'x'.repeat(100)), 'image/gif'), 'FORMATO');
  await rechazo(archivo(Buffer.concat([jpeg.subarray(0, 200), Buffer.from([255, 217])]), 'image/jpeg'), 'FORMATO'); // truncado
  await rechazo(archivo(Buffer.alloc(0), 'image/jpeg'), 'TAMANO');
  await rechazo({ ...archivo(jpeg, 'image/jpeg'), size: jpeg.length + 1 }, 'TAMANO');
  await rechazo(archivo(Buffer.concat([jpeg, Buffer.alloc(5 * 1024 * 1024)]), 'image/jpeg'), 'TAMANO');
  // Cuadros distintos: el codificador funde los iguales y la imagen dejaría de ser animada.
  const marco = (background: string) => sharp({ create: { width: 20, height: 20, channels: 3, background } }).png().toBuffer();
  const animada = await sharp([await marco('red'), await marco('blue')], { join: { animated: true } }).webp().toBuffer();
  await rechazo(archivo(animada, 'image/webp'), 'FORMATO');
});

/** Repositorio de fotos en memoria para probar la aplicación sin base de datos. */
class FotosEnMemoria implements RepositorioFotos {
  readonly filas = new Map<string, (FotoProcesada & { publicacionId: string })[]>();
  private lista(id: string) { return this.filas.get(id) ?? []; }
  private vista(id: string): FotoGuardada[] { return this.lista(id).map((f, posicion) => ({ id: f.id, posicion, ancho: f.ancho, alto: f.alto, bytes: f.grande.length, creadaEn: new Date(0).toISOString() })); }
  async deOferta(id: string) { return this.vista(id); }
  async agregar(id: string, fotos: FotoProcesada[]) { this.filas.set(id, [...this.lista(id), ...fotos.map(f => ({ ...f, publicacionId: id }))]); return this.vista(id); }
  async quitar(id: string, fotoId: string) { const antes = this.lista(id).length; this.filas.set(id, this.lista(id).filter(f => f.id !== fotoId)); return this.lista(id).length < antes; }
  async ordenar(id: string, ids: string[]) { this.filas.set(id, ids.map(i => this.lista(id).find(f => f.id === i)!)); return this.vista(id); }
  async contenido(id: string, fotoId: string, variante: 'grande' | 'miniatura') { return this.lista(id).find(f => f.id === fotoId)?.[variante] ?? null; }
}

test('aplicación: portada, visibilidad pública o privada de cada foto e invalidación de la búsqueda', async () => {
  const proveedorId = randomUUID(), ajeno = randomUUID(), oferta: Publicacion = {
    id: randomUUID(), proveedorId, tipo: 'herramienta', categoriaId: 'perforacion', zonaId: 'ayacucho', titulo: 'Taladro de prueba', descripcion: 'Descripción suficientemente larga.',
    incluye: ['Brocas'], condiciones: ['Devolver limpio'], modalidadPrecio: 'fija', tarifaCentimos: 3500, unidad: 'día', activa: true, recursos: [{ id: randomUUID(), identificador: 'T1', activo: true }],
    version: 1, estadoModeracion: 'permitida', creadoEn: '', actualizadoEn: '', ubicacion: null, fotos: [],
  };
  const fotos = new FotosEnMemoria();
  let invalidaciones = 0;
  const repoFotos = new FotosConInvalidacion(fotos, () => invalidaciones++);
  const usuarios: Record<string, { id: string; roles: string[]; proveedor?: string }> = {
    dueno: { id: randomUUID(), roles: ['cliente'], proveedor: proveedorId }, otro: { id: randomUUID(), roles: ['cliente'], proveedor: ajeno }, admin: { id: randomUUID(), roles: ['admin'] },
  };
  const repo = {
    porId: async (id: string) => id === oferta.id ? { ...oferta, fotos: fotos.filas.get(id)?.map(f => ({ id: f.id, ancho: f.ancho, alto: f.alto })) ?? [] } : null,
  } as never;
  const identidad = { resolver: async (t: string) => { if (!usuarios[t]) throw new Error('sin sesión'); return usuarios[t]; }, tieneWhatsapp: async () => true };
  const proveedores = {
    propio: async (t: string) => { const p = usuarios[t]?.proveedor; if (!p) throw new Error('sin perfil'); return { id: p, visiblePublicamente: true, estadoVerificacion: 'aprobada' }; },
    habilitados: async () => [{ id: proveedorId, nombrePublico: 'Proveedor', estadoVerificacion: 'aprobada' }],
  };
  const catalogo = new Catalogo(repo, identidad, proveedores, { repo: repoFotos, procesar: procesarFoto });
  const jpeg = archivo(await fotoDeCamara(800, 600), 'image/jpeg');

  await caso('solo el dueño sube; cada cambio invalida la búsqueda', async () => {
    await assert.rejects(catalogo.subirFotos('otro', oferta.id, {}, [jpeg]), { code: 'OFERTA_NO_DISPONIBLE' } as never);
    await assert.rejects(catalogo.subirFotos('dueno', oferta.id, { extra: 1 }, [jpeg]), { code: 'ENTRADA_INVALIDA' } as never);
    await assert.rejects(catalogo.subirFotos('dueno', oferta.id, {}, [archivo(Buffer.from('no es foto'), 'image/jpeg')]), { code: 'FOTO_INVALIDA' } as never);
    const r = await catalogo.subirFotos('dueno', oferta.id, {}, [jpeg, archivo(await png(), 'image/png')]);
    assert.equal(r.items.length, 2);
    assert.equal(r.items[0].miniatura, `/api/v1/publicaciones/${oferta.id}/fotos/${r.items[0].id}/miniatura.webp`);
    assert.equal(invalidaciones, 1);
  });

  await caso('la portada pública es la primera foto; sin fotos, la ilustración', async () => {
    const detalle = await catalogo.consultar(oferta.id), [primera, segunda] = (await fotos.deOferta(oferta.id));
    assert.equal(detalle.imagen, `/api/v1/publicaciones/${oferta.id}/fotos/${primera.id}/miniatura.webp`);
    assert.equal(detalle.fotos.length, 2);
    await catalogo.ordenarFotos('dueno', oferta.id, { ids: [segunda.id, primera.id] });
    assert.equal((await catalogo.consultar(oferta.id)).fotos[0].id, segunda.id);
    assert.equal(invalidaciones, 2);
  });

  await caso('oferta visible: cualquiera ve la foto y es cacheable', async () => {
    const [f] = await fotos.deOferta(oferta.id);
    const r = await catalogo.archivoFoto('', oferta.id, f.id, 'grande.webp');
    assert.equal(r.publica, true);
    assert.equal((await sharp(r.contenido).metadata()).format, 'webp');
    await assert.rejects(catalogo.archivoFoto('', oferta.id, f.id, 'original.jpg'), { code: 'FOTO_NO_DISPONIBLE' } as never);
    await assert.rejects(catalogo.archivoFoto('', oferta.id, randomUUID(), 'grande.webp'), { code: 'FOTO_NO_DISPONIBLE' } as never);
  });

  await caso('oferta inactiva o retirada: solo el dueño y los administradores, sin caché pública', async () => {
    const [f] = await fotos.deOferta(oferta.id);
    for (const cambio of [{ activa: false }, { estadoModeracion: 'retirada' as const }]) {
      Object.assign(oferta, { activa: true, estadoModeracion: 'permitida' }, cambio);
      await assert.rejects(catalogo.archivoFoto('', oferta.id, f.id, 'miniatura.webp'), { code: 'FOTO_NO_DISPONIBLE' } as never);
      await assert.rejects(catalogo.archivoFoto('otro', oferta.id, f.id, 'miniatura.webp'), { code: 'FOTO_NO_DISPONIBLE' } as never);
      assert.equal((await catalogo.archivoFoto('dueno', oferta.id, f.id, 'miniatura.webp')).publica, false);
      assert.equal((await catalogo.archivoFoto('admin', oferta.id, f.id, 'miniatura.webp')).publica, false);
    }
    // Retirada por moderación: el dueño ya no puede cambiar sus fotos.
    await assert.rejects(catalogo.quitarFoto('dueno', oferta.id, f.id), { code: 'OFERTA_RETIRADA' } as never);
    Object.assign(oferta, { activa: true, estadoModeracion: 'permitida' });
  });

  await caso('quitar todas las fotos devuelve la ilustración como portada', async () => {
    for (const f of await fotos.deOferta(oferta.id)) await catalogo.quitarFoto('dueno', oferta.id, f.id);
    await assert.rejects(catalogo.quitarFoto('dueno', oferta.id, randomUUID()), { code: 'FOTO_NO_EXISTE' } as never);
    assert.equal((await catalogo.consultar(oferta.id)).imagen, '/ilustraciones/drill.svg');
  });
});

(!process.env.TEST_DATABASE_URL ? test.skip : test)('fotos de ofertas con PostgreSQL real: subida, cupo, orden, borrado y almacén externo', async () => {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  process.env.JWT_SECRET = 'secreto-exclusivo-fotos-ofertas-pruebas-2026-132'; process.env.NODE_ENV = 'test'; process.env.APP_ORIGIN = 'http://127.0.0.1:3100'; process.env.QATU_DESPACHO_EVENTOS = 'inactivo';
  const h = JSON.parse(execFileSync(process.execPath, ['--env-file-if-exists=.env', '--import', 'tsx', 'test/reservas/fixture-e2e.ts'], { encoding: 'utf8', env: { ...process.env, QATU_E2E_RESERVAS: '1' } }));
  const app = await crearApp(); await app.listen(0, '127.0.0.1'); const root = await app.getUrl() + '/api/v1';
  const pedir = (ruta: string, method = 'GET', body?: unknown, cookie = '') => fetch(root + ruta, { method, headers: { Origin: process.env.APP_ORIGIN!, 'Content-Type': 'application/json', Cookie: cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
  const subir = (ruta: string, archivos: { datos: Buffer; tipo: string }[], cookie = '') => {
    const form = new FormData();
    archivos.forEach((a, i) => form.append('fotos', new Blob([new Uint8Array(a.datos)], { type: a.tipo }), `foto-${i}`));
    return fetch(root + ruta, { method: 'POST', headers: { Origin: process.env.APP_ORIGIN!, Cookie: cookie }, body: form });
  };
  const login = async (email: string) => { const r = await pedir('/auth/login', 'POST', { email, password: h.password }); assert.equal(r.status, 200); return r.headers.get('set-cookie')!.split(';')[0]; };
  const ruta = '/publicaciones/' + h.publicacionId, jpeg = { datos: await fotoDeCamara(1600, 1200), tipo: 'image/jpeg' }, pngFoto = { datos: await png(), tipo: 'image/png' };
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  try {
    const [cliente, proveedor] = [await login(h.clienteEmail), await login(h.proveedorEmail)];
    let ids: string[] = [];

    await caso('solo el dueño sube fotos; se guardan procesadas', async () => {
      assert.equal((await subir(ruta + '/fotos', [jpeg])).status, 401);
      assert.equal((await subir(ruta + '/fotos', [jpeg], cliente)).status, 404);
      assert.equal((await subir(ruta + '/fotos', [{ datos: Buffer.from('texto'), tipo: 'image/jpeg' }], proveedor)).status, 400);
      const r = await subir(ruta + '/fotos', [jpeg, pngFoto], proveedor);
      assert.equal(r.status, 201, await r.clone().text());
      const cuerpo = await r.json();
      ids = cuerpo.items.map((f: { id: string }) => f.id);
      assert.deepEqual(cuerpo.items.map((f: { posicion: number }) => f.posicion), [0, 1]);
      assert.equal(cuerpo.maximo, 5);
    });

    await caso('el detalle y la búsqueda muestran la portada; la foto se sirve como WebP cacheable y sin EXIF', async () => {
      const detalle = await (await pedir(ruta)).json();
      assert.equal(detalle.imagen, `/api/v1${ruta}/fotos/${ids[0]}/miniatura.webp`);
      const lista = await (await pedir('/publicaciones?limit=50')).json();
      assert.equal(lista.items.find((p: { id: string }) => p.id === h.publicacionId).fotos.length, 2);
      const r = await pedir(`${ruta}/fotos/${ids[0]}/grande.webp`);
      assert.equal(r.status, 200);
      assert.equal(r.headers.get('content-type'), 'image/webp');
      assert.match(r.headers.get('cache-control')!, /^public, max-age=86400/);
      const m = await sharp(Buffer.from(await r.arrayBuffer())).metadata();
      assert.equal(m.exif, undefined);
      assert.deepEqual([m.width, m.height], [960, 1280]);
      assert.equal((await pedir(`${ruta}/fotos/${ids[0]}/original.jpg`)).status, 404);
      assert.equal((await pedir(`/publicaciones/${randomUUID()}/fotos/${ids[0]}/grande.webp`)).status, 404);
    });

    await caso('máximo 5 fotos por oferta', async () => {
      const r = await subir(ruta + '/fotos', [pngFoto, pngFoto, pngFoto, pngFoto], proveedor);
      assert.equal(r.status, 409);
      assert.equal((await r.json()).code, 'CUPO_FOTOS');
      assert.equal((await (await pedir(ruta + '/fotos', 'GET', undefined, proveedor)).json()).items.length, 2);
    });

    await caso('ordenar cambia la portada y exige todas las fotos actuales', async () => {
      assert.equal((await pedir(ruta + '/fotos/orden', 'PUT', { ids: [ids[1]] }, proveedor)).status, 409);
      assert.equal((await pedir(ruta + '/fotos/orden', 'PUT', { ids: [ids[1], ids[0]] }, cliente)).status, 404);
      const r = await pedir(ruta + '/fotos/orden', 'PUT', { ids: [ids[1], ids[0]] }, proveedor);
      assert.equal(r.status, 200);
      assert.equal((await (await pedir(ruta)).json()).imagen, `/api/v1${ruta}/fotos/${ids[1]}/miniatura.webp`);
    });

    await caso('quitar una foto compacta el orden y deja de servirla', async () => {
      assert.equal((await pedir(`${ruta}/fotos/${ids[1]}`, 'DELETE', {}, cliente)).status, 404);
      assert.equal((await pedir(`${ruta}/fotos/${ids[1]}`, 'DELETE', {}, proveedor)).status, 204);
      const restantes = (await (await pedir(ruta + '/fotos', 'GET', undefined, proveedor)).json()).items;
      assert.deepEqual(restantes.map((f: { id: string; posicion: number }) => [f.id, f.posicion]), [[ids[0], 0]]);
      assert.equal((await pedir(`${ruta}/fotos/${ids[1]}/grande.webp`)).status, 404);
      assert.equal((await pedir(`${ruta}/fotos/${ids[0]}`, 'DELETE', {}, proveedor)).status, 204);
      assert.match((await (await pedir(ruta)).json()).imagen, /^\/ilustraciones\//);
    });

    await caso('con almacén externo las fotos van al bucket y se borran de él al quitarlas', async () => {
      const archivos = new ArchivosExternos(pool, new AlmacenMemoria()), repo = new PostgresFotos(pool, archivos);
      const [foto] = [await procesarFoto({ buffer: pngFoto.datos, mimetype: 'image/png', size: pngFoto.datos.length })];
      await repo.agregar(h.publicacionId, [foto]);
      const fila = (await pool.query('SELECT grande, objeto_grande, objeto_miniatura FROM catalogo_fotos WHERE id=$1', [foto.id])).rows[0];
      assert.equal(fila.grande, null);
      assert.ok(AlmacenMemoria.objetos.get(fila.objeto_grande)!.equals(foto.grande));
      assert.ok((await repo.contenido(h.publicacionId, foto.id, 'miniatura'))!.equals(foto.miniatura));
      assert.equal(await repo.quitar(h.publicacionId, foto.id), true);
      await archivos.procesarCola();
      assert.equal(AlmacenMemoria.objetos.has(fila.objeto_grande), false);
      assert.equal(AlmacenMemoria.objetos.has(fila.objeto_miniatura), false);
    });
  } finally { await app.close(); await pool.end(); }
});
