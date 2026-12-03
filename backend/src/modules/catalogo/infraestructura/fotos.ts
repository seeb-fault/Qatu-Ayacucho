import type { Pool, PoolClient } from 'pg';
import { claveObjeto } from '../../../shared/infraestructura/almacen';
import { encolarBorrado, type ArchivosExternos } from '../../../shared/infraestructura/archivos-externos';
import { ErrorCatalogo } from '../dominio/oferta';
import { MAXIMO_FOTOS, type FotoGuardada, type FotoProcesada, type RepositorioFotos, type Variante } from '../dominio/fotos';

const columnas = `id, posicion, ancho, alto, bytes, creada_en AS "creadaEn"`;
const aFoto = (f: any): FotoGuardada => ({ id: f.id, posicion: f.posicion, ancho: f.ancho, alto: f.alto, bytes: f.bytes, creadaEn: new Date(f.creadaEn).toISOString() });
const claves = (id: string) => ({ grande: claveObjeto('catalogo', 'fotos', id), miniatura: claveObjeto('catalogo', 'miniaturas', id) });

/**
 * Fotos en PostgreSQL o en el almacén externo (013), según QATU_ALMACEN. Con almacén, los objetos se suben antes de
 * la transacción que los registra; si esta no se confirma, se encolan para borrarlos.
 */
export class PostgresFotos implements RepositorioFotos {
  constructor(private readonly pool: Pool, private readonly archivos?: ArchivosExternos) {}

  private async transaccion<T>(accion: (c: PoolClient) => Promise<T>, siFalla: () => Promise<void> = async () => {}) {
    const c = await this.pool.connect();
    try { await c.query('BEGIN'); const r = await accion(c); await c.query('COMMIT'); return r; }
    catch (error) { await c.query('ROLLBACK'); await siFalla(); throw error; }
    finally { c.release(); }
  }

  /** Bloquea la oferta: agregar, quitar y ordenar no se pisan entre sí. */
  private async bloquear(c: PoolClient, publicacionId: string) {
    await c.query('SELECT id FROM catalogo_publicaciones WHERE id=$1 FOR UPDATE', [publicacionId]);
  }

  private async listar(c: Pick<Pool, 'query'>, publicacionId: string) {
    return (await c.query(`SELECT ${columnas} FROM catalogo_fotos WHERE publicacion_id=$1 ORDER BY posicion`, [publicacionId])).rows.map(aFoto);
  }

  deOferta(publicacionId: string) { return this.listar(this.pool, publicacionId); }

  async agregar(publicacionId: string, fotos: FotoProcesada[]) {
    const externo = this.archivos?.almacen
      ? fotos.flatMap(f => { const k = claves(f.id); return [{ clave: k.grande, datos: f.grande }, { clave: k.miniatura, datos: f.miniatura }]; })
      : [];
    if (externo.length) await this.archivos!.subir(externo);
    return this.transaccion(async c => {
      await this.bloquear(c, publicacionId);
      const actuales = await this.listar(c, publicacionId);
      if (actuales.length + fotos.length > MAXIMO_FOTOS) throw new ErrorCatalogo('CUPO_FOTOS', 409, `Cada oferta admite como máximo ${MAXIMO_FOTOS} fotos; quedan ${MAXIMO_FOTOS - actuales.length}.`);
      let posicion = actuales.length;
      for (const f of fotos) {
        const k = externo.length ? claves(f.id) : null;
        await c.query(`INSERT INTO catalogo_fotos(id,publicacion_id,posicion,ancho,alto,bytes,grande,miniatura,objeto_grande,objeto_miniatura) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
          [f.id, publicacionId, posicion++, f.ancho, f.alto, f.grande.length, k ? null : f.grande, k ? null : f.miniatura, k?.grande ?? null, k?.miniatura ?? null]);
      }
      return this.listar(c, publicacionId);
    }, () => this.archivos?.descartar(externo.map(o => o.clave)) ?? Promise.resolve());
  }

  async quitar(publicacionId: string, fotoId: string) {
    let quitada = false;
    await this.transaccion(async c => {
      await this.bloquear(c, publicacionId);
      const r = await c.query('DELETE FROM catalogo_fotos WHERE id=$1 AND publicacion_id=$2 RETURNING objeto_grande, objeto_miniatura', [fotoId, publicacionId]);
      if (!r.rows[0]) return;
      quitada = true;
      // Las demás suben un lugar; la restricción de posición se comprueba al confirmar.
      await c.query(`UPDATE catalogo_fotos f SET posicion=o.n FROM (SELECT id, (row_number() OVER (ORDER BY posicion) - 1)::smallint AS n FROM catalogo_fotos WHERE publicacion_id=$1) o
        WHERE f.id=o.id AND f.posicion<>o.n`, [publicacionId]);
      await encolarBorrado(c, [r.rows[0].objeto_grande, r.rows[0].objeto_miniatura].filter(Boolean));
    });
    if (quitada) void this.archivos?.procesarCola().catch(() => undefined);
    return quitada;
  }

  async ordenar(publicacionId: string, ids: string[]) {
    return this.transaccion(async c => {
      await this.bloquear(c, publicacionId);
      const actuales = await this.listar(c, publicacionId);
      if (ids.length !== actuales.length || new Set(ids).size !== ids.length || actuales.some(f => !ids.includes(f.id)))
        throw new ErrorCatalogo('FOTOS_DESACTUALIZADAS', 409, 'Las fotos cambiaron. Recarga antes de ordenarlas.');
      await c.query(`UPDATE catalogo_fotos f SET posicion=o.n FROM (SELECT id, (n - 1)::smallint AS n FROM unnest($2::uuid[]) WITH ORDINALITY AS t(id, n)) o
        WHERE f.id=o.id AND f.publicacion_id=$1`, [publicacionId, ids]);
      return this.listar(c, publicacionId);
    });
  }

  async contenido(publicacionId: string, fotoId: string, variante: Variante) {
    const columna = variante === 'grande' ? 'grande' : 'miniatura';
    const r = await this.pool.query(`SELECT ${columna} AS contenido, objeto_${columna} AS objeto FROM catalogo_fotos WHERE id=$1 AND publicacion_id=$2`, [fotoId, publicacionId]);
    const f = r.rows[0];
    if (!f) return null;
    if (f.contenido) return f.contenido as Buffer;
    if (!this.archivos) throw new Error('La foto está en el almacén externo y no hay almacén configurado.');
    return this.archivos.contenido({ contenido: null, objeto: f.objeto });
  }
}
