# Contrato — Almacenamiento y borde con Cloudflare

La etapa 1 no cambia la API HTTP de Qatu: las rutas de documentos (003) y evidencias (006.2) responden igual. Cambia dónde se guardan los bytes cifrados.

## Fotos de las ofertas (etapa 2)

| Ruta | Acceso | Resultado |
|---|---|---|
| `GET /api/v1/publicaciones/:id/fotos` | dueño | `{ items, maximo: 5, maximoBytes }`, en orden |
| `POST /api/v1/publicaciones/:id/fotos` | dueño aprobado; `multipart/form-data`, campo `fotos` (1–5) | 201 con la lista; 400 `FOTO_INVALIDA`, 409 `CUPO_FOTOS` u `OFERTA_RETIRADA`, 413 |
| `PUT /api/v1/publicaciones/:id/fotos/orden` | dueño aprobado; `{ ids }` con todas las fotos | lista en el nuevo orden; 409 `FOTOS_DESACTUALIZADAS` |
| `DELETE /api/v1/publicaciones/:id/fotos/:fotoId` | dueño aprobado | 204; 404 `FOTO_NO_EXISTE` |
| `GET /api/v1/publicaciones/:id/fotos/:fotoId/grande.webp` y `miniatura.webp` | público si la oferta es visible; si no, dueño o administrador | `image/webp`; `public, max-age=86400, stale-while-revalidate=604800` o `private, no-store` |

La vista pública de una oferta agrega `fotos` (`id`, `ancho`, `alto`, `grande`, `miniatura`) e `imagen` pasa a ser la miniatura de la portada, o la ilustración si no hay fotos.

## Configuración (`backend/.env`)

| Variable | Valor |
|---|---|
| `QATU_ALMACEN` | vacío o `postgres` (por defecto), `r2`, o `memoria` (solo pruebas) |
| `QATU_R2_ENDPOINT` | `https://<id de cuenta>.r2.cloudflarestorage.com` |
| `QATU_R2_ACCESS_KEY_ID`, `QATU_R2_SECRET_ACCESS_KEY` | token de cuenta con «Object Read & Write» solo sobre los buckets de Qatu |
| `QATU_R2_BUCKET_PRIVADO` | `qatu-privado-<entorno>` |
| `QATU_R2_BUCKET_PUBLICO` | reservada; la etapa 2 no la usa (las fotos van al bucket privado y las sirve la API) |

## Operaciones con R2 (S3, firma AWS SigV4, región `auto`)

| Operación | Petición | Respuestas esperadas |
|---|---|---|
| Guardar | `PUT /<bucket>/<clave>` | 200; cualquier otra es error |
| Leer | `GET /<bucket>/<clave>` | 200 con los bytes; 404 si no existe |
| Borrar | `DELETE /<bucket>/<clave>` | 204, 200 o 404 (idempotente) |

## Scripts

- `npm run archivos:mover -- --simular`: cuenta los archivos que siguen en PostgreSQL.
- `npm run archivos:mover`: los mueve, verificando cada uno.
- `npm run restauracion:verificar`: con `QATU_ALMACEN=r2`, también lee y descifra los archivos de R2.
