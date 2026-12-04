import { createHash } from 'node:crypto';
import { createClient } from 'redis';
import { CacheMemoria, type Cache } from './cache';

/** Lo que la caché necesita de Redis: tres comandos. Permite probarla sin servidor. */
export interface ClienteCache {
  get(clave: string): Promise<string | null>;
  set(clave: string, valor: string, opciones: { expiration: { type: 'EX'; value: number } }): Promise<unknown>;
  incr(clave: string): Promise<number>;
}

const ESPERA_MS = 250;
const conTiempo = <T>(p: Promise<T>) => Promise.race([p, new Promise<never>((_, no) => setTimeout(() => no(new Error('Redis no respondió a tiempo.')), ESPERA_MS).unref())]);

/**
 * Caché compartida en Redis (015, ADR-003): todas las réplicas de la API ven la misma caché y la misma invalidación.
 * - Las claves llevan una generación: `invalidar()` la incrementa y las entradas anteriores quedan huérfanas hasta que
 *   vence su TTL. Así no hace falta recorrer claves (SCAN/DEL) y la invalidación es un solo comando atómico.
 * - Redis es una optimización, no una dependencia: si no responde en 250 ms o falla, se lee de la fuente y las
 *   lecturas dejan de consultarlo durante 5 s (así una caída no suma esperas a cada búsqueda).
 * - Peticiones simultáneas con la misma clave en este proceso comparten una sola lectura (evita la estampida).
 * - Los valores se guardan como JSON: solo sirve para datos que sobreviven a JSON (sin Date ni clases).
 */
export class CacheRedis<V> implements Cache<V> {
  private readonly enCurso = new Map<string, Promise<V>>();
  private aciertos = 0;
  private fallos = 0;
  private errores = 0;
  private pausaHasta = 0;

  constructor(private readonly cliente: ClienteCache, private readonly espacio: string, private readonly ttlMs: number,
    private readonly avisar: (error: unknown) => void = () => {}, private readonly ahora: () => number = Date.now) {
    if (!Number.isInteger(ttlMs) || ttlMs < 0) throw new Error('El TTL de la caché debe ser un entero no negativo.');
    if (!/^[a-z0-9:-]{1,60}$/.test(espacio)) throw new Error('Espacio de caché inválido.');
  }

  get activa() { return this.ttlMs > 0; }
  private get claveGeneracion() { return `qatu:cache:${this.espacio}:generacion`; }

  async obtener(clave: string, cargar: () => Promise<V>): Promise<V> {
    if (!this.activa || this.ahora() < this.pausaHasta) return cargar();
    let completa: string;
    try {
      const generacion = (await conTiempo(this.cliente.get(this.claveGeneracion))) ?? '0';
      completa = `qatu:cache:${this.espacio}:${generacion}:${createHash('sha256').update(clave).digest('base64url')}`;
      const guardado = await conTiempo(this.cliente.get(completa));
      if (guardado !== null) { this.aciertos++; return JSON.parse(guardado) as V; }
    } catch (error) {
      this.fallar(error);
      return cargar();
    }
    this.fallos++;
    const previa = this.enCurso.get(completa);
    if (previa) return previa;
    const lectura = cargar().then(valor => {
      // Guardar es asíncrono: la respuesta no espera a Redis. Un error de la fuente no se guarda.
      conTiempo(this.cliente.set(completa, JSON.stringify(valor), { expiration: { type: 'EX', value: Math.max(1, Math.ceil(this.ttlMs / 1000)) } }))
        .catch(error => this.fallar(error));
      return valor;
    }).finally(() => this.enCurso.delete(completa));
    this.enCurso.set(completa, lectura);
    return lectura;
  }

  /**
   * Se espera: la escritura no responde hasta que las demás réplicas dejan de ver la búsqueda anterior.
   * Se intenta aunque Redis esté en pausa: invalidar importa más que ahorrar una espera, y las escrituras son pocas.
   */
  async invalidar() {
    if (!this.activa) return;
    try { await conTiempo(this.cliente.incr(this.claveGeneracion)); }
    catch (error) { this.fallar(error); }
  }

  private fallar(error: unknown) { this.errores++; this.pausaHasta = this.ahora() + 5000; this.avisar(error); }

  estadisticas() { return { aciertos: this.aciertos, fallos: this.fallos, errores: this.errores }; }
}

type Conexion = ReturnType<typeof createClient>;
let conexion: Conexion | null = null;
let ultimoAviso = 0;

/** Registra errores de Redis como mucho una vez por minuto, sin la URL (puede llevar contraseña). */
function avisarRedis(error: unknown) {
  if (Date.now() - ultimoAviso < 60_000) return;
  ultimoAviso = Date.now();
  console.error('Caché Redis no disponible; se lee de PostgreSQL:', error instanceof Error ? error.message : 'error desconocido');
}

/** URL de Redis del proceso: QATU_REDIS_URL (redis:// o rediss://). Vacía = caché en memoria del proceso. */
export function urlRedis(entorno: NodeJS.ProcessEnv = process.env): string | null {
  const url = entorno.QATU_REDIS_URL?.trim();
  if (!url) return null;
  if (!/^rediss?:\/\/[^\s]+$/.test(url)) throw new Error('QATU_REDIS_URL debe empezar con redis:// o rediss://.');
  return url;
}

/** Conexión única por proceso. No bloquea el arranque: mientras no conecte, la caché lee de la fuente. */
function conexionRedis(url: string): Conexion {
  if (conexion) return conexion;
  conexion = createClient({ url, disableOfflineQueue: true, socket: { connectTimeout: 2000, reconnectStrategy: intentos => Math.min(200 * (intentos + 1), 5000) } });
  conexion.on('error', avisarRedis);
  conexion.connect().catch(avisarRedis);
  return conexion;
}

/** Caché de lecturas públicas: Redis si QATU_REDIS_URL está configurada; si no, en memoria del proceso. */
export function crearCache<V>(espacio: string, ttlMs: number, maximo: number): Cache<V> {
  const url = urlRedis();
  if (!url || ttlMs === 0) return new CacheMemoria<V>(ttlMs, maximo);
  return new CacheRedis<V>(conexionRedis(url) as unknown as ClienteCache, espacio, ttlMs, avisarRedis);
}

/** Para /salud: qué caché usa el proceso y si Redis responde. Nunca hace fallar la salud: Redis es opcional. */
export async function estadoCache(): Promise<'memoria' | 'redis' | 'redis_no_disponible'> {
  if (!conexion) return 'memoria';
  try { await conTiempo(conexion.ping()); return 'redis'; } catch { return 'redis_no_disponible'; }
}

export async function cerrarCache() {
  const c = conexion; conexion = null;
  if (c?.isOpen) await c.quit().catch(() => c.destroy());
}
