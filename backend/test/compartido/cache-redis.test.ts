import { describe, expect, test } from '@jest/globals';
import { createClient } from 'redis';
import { CacheRedis, urlRedis, type ClienteCache } from '../../src/shared/infraestructura/cache-redis';

/** Redis falso en memoria: guarda valores y TTL pedidos; `caido` hace fallar todo comando. */
function redisFalso() {
  const datos = new Map<string, string>(), ttls = new Map<string, number>();
  const estado = { caido: false, lento: false, comandos: 0 };
  const cmd = <T>(f: () => T): Promise<T> => {
    estado.comandos++;
    if (estado.caido) return Promise.reject(new Error('ECONNREFUSED'));
    if (estado.lento) return new Promise(() => {});
    return Promise.resolve(f());
  };
  const cliente: ClienteCache = {
    get: k => cmd(() => datos.get(k) ?? null),
    set: (k, v, o) => cmd(() => { datos.set(k, v); ttls.set(k, o.expiration.value); return 'OK'; }),
    incr: k => cmd(() => { const n = Number(datos.get(k) ?? 0) + 1; datos.set(k, String(n)); return n; }),
  };
  return { cliente, datos, ttls, estado };
}
const esperarGuardado = () => new Promise(r => setImmediate(r));

describe('CacheRedis', () => {
  test('guarda en Redis con el TTL en segundos y la segunda lectura no va a la fuente', async () => {
    const r = redisFalso(), cache = new CacheRedis<{ n: number }>(r.cliente, 'catalogo:busquedas', 30_000);
    let lecturas = 0;
    const cargar = async () => ({ n: ++lecturas });
    expect(await cache.obtener('a', cargar)).toEqual({ n: 1 });
    await esperarGuardado();
    expect(await cache.obtener('a', cargar)).toEqual({ n: 1 });
    expect(lecturas).toBe(1);
    expect([...r.ttls.values()]).toEqual([30]);
    expect([...r.datos.keys()].every(k => k.startsWith('qatu:cache:catalogo:busquedas:'))).toBe(true);
    expect(cache.estadisticas()).toEqual({ aciertos: 1, fallos: 1, errores: 0 });
  });

  test('invalidar cambia la generación: otra réplica con el mismo Redis deja de ver lo anterior', async () => {
    const r = redisFalso();
    const replicaA = new CacheRedis<number>(r.cliente, 'x', 30_000), replicaB = new CacheRedis<number>(r.cliente, 'x', 30_000);
    let n = 0;
    await replicaA.obtener('k', async () => ++n); await esperarGuardado();
    expect(await replicaB.obtener('k', async () => ++n)).toBe(1);
    await replicaA.invalidar();
    expect(await replicaB.obtener('k', async () => ++n)).toBe(2);
  });

  test('lecturas simultáneas de la misma clave comparten una sola carga', async () => {
    const r = redisFalso(), cache = new CacheRedis<number>(r.cliente, 'x', 30_000);
    let n = 0;
    const cargar = () => new Promise<number>(listo => setTimeout(() => listo(++n), 10));
    expect(await Promise.all([cache.obtener('k', cargar), cache.obtener('k', cargar), cache.obtener('k', cargar)])).toEqual([1, 1, 1]);
    expect(n).toBe(1);
  });

  test('un error de la fuente no se guarda', async () => {
    const r = redisFalso(), cache = new CacheRedis<number>(r.cliente, 'x', 30_000);
    await expect(cache.obtener('k', async () => { throw new Error('base caída'); })).rejects.toThrow('base caída');
    await esperarGuardado();
    expect(await cache.obtener('k', async () => 7)).toBe(7);
  });

  test('si Redis falla o no responde, se lee de la fuente, se avisa y se deja de consultar 5 s', async () => {
    const r = redisFalso(), avisos: unknown[] = [];
    let ahora = 1_000_000;
    const cache = new CacheRedis<number>(r.cliente, 'x', 30_000, e => avisos.push(e), () => ahora);
    r.estado.caido = true;
    expect(await cache.obtener('k', async () => 5)).toBe(5);
    const comandos = r.estado.comandos;
    expect(await cache.obtener('k', async () => 6)).toBe(6);
    expect(r.estado.comandos).toBe(comandos);
    await expect(cache.invalidar()).resolves.toBeUndefined();
    expect(r.estado.comandos).toBe(comandos + 1);
    ahora += 5001; r.estado.caido = false; r.estado.lento = true;
    const inicio = Date.now();
    expect(await cache.obtener('k', async () => 7)).toBe(7);
    expect(Date.now() - inicio).toBeLessThan(1000);
    expect(avisos.length).toBe(3);
    expect(cache.estadisticas().errores).toBe(3);
  });

  test('con TTL 0 no usa Redis', async () => {
    const r = redisFalso(), cache = new CacheRedis<number>(r.cliente, 'x', 0);
    expect(await cache.obtener('k', async () => 1)).toBe(1);
    await cache.invalidar();
    expect(r.estado.comandos).toBe(0);
  });

  test('QATU_REDIS_URL: vacía usa memoria; solo redis:// o rediss://', () => {
    expect(urlRedis({})).toBeNull();
    expect(urlRedis({ QATU_REDIS_URL: ' ' })).toBeNull();
    expect(urlRedis({ QATU_REDIS_URL: 'redis://redis:6379' })).toBe('redis://redis:6379');
    expect(() => urlRedis({ QATU_REDIS_URL: 'http://redis:6379' })).toThrow();
    expect(() => new CacheRedis(redisFalso().cliente, 'Con Espacios', 1000)).toThrow();
  });
});

(!process.env.TEST_REDIS_URL ? test.skip : test)('Redis real: guarda, comparte entre clientes e invalida', async () => {
  const [a, b] = [createClient({ url: process.env.TEST_REDIS_URL }), createClient({ url: process.env.TEST_REDIS_URL })];
  await Promise.all([a.connect(), b.connect()]);
  try {
    const espacio = 'prueba:' + Date.now();
    const replicaA = new CacheRedis<{ items: string[] }>(a as unknown as ClienteCache, espacio, 5_000);
    const replicaB = new CacheRedis<{ items: string[] }>(b as unknown as ClienteCache, espacio, 5_000);
    let n = 0;
    const cargar = async () => ({ items: ['oferta-' + ++n] });
    expect(await replicaA.obtener('q=taladro', cargar)).toEqual({ items: ['oferta-1'] });
    await new Promise(r => setTimeout(r, 50));
    expect(await replicaB.obtener('q=taladro', cargar)).toEqual({ items: ['oferta-1'] });
    const claves = await a.keys(`qatu:cache:${espacio}:*`);
    const datos = claves.find(k => !k.endsWith(':generacion'))!;
    expect(await a.ttl(datos)).toBeGreaterThan(0);
    await replicaB.invalidar();
    expect(await replicaA.obtener('q=taladro', cargar)).toEqual({ items: ['oferta-2'] });
    expect(replicaA.estadisticas().errores + replicaB.estadisticas().errores).toBe(0);
    await a.del(await a.keys(`qatu:cache:${espacio}:*`));
  } finally { await Promise.all([a.quit(), b.quit()]); }
});
