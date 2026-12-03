# Modelo de datos — Almacenamiento y borde con Cloudflare

## `evidencias` y `documentos_proveedor` (migraciones `resenas/005-almacen-objetos` y `proveedores/003-almacen-objetos`)

| Columna | Cambio | Regla |
|---|---|---|
| objeto | nueva, `text` nulo, índice único parcial | clave en el almacén: `resenas/evidencias/<id>` o `proveedores/documentos/<id>` |
| contenido | sin cambio | bytes cifrados cuando el archivo está en PostgreSQL |
| iv, tag | sin cambio | siempre en PostgreSQL mientras el archivo esté vigente |

Restricciones `evidencias_contenido_u_objeto` y `documentos_contenido_u_objeto`:
- **Vigente:** IV de 12 bytes y etiqueta de 16, y exactamente uno de `contenido` u `objeto`.
- **Retirado:** `contenido`, `objeto`, `iv` y `tag` nulos.

Reemplazan a las restricciones anteriores. El `.down` se niega a revertir si queda algún archivo en el almacén.

## `objetos_por_borrar` (migración `compartido/001-objetos-por-borrar`)

| Columna | Tipo | Regla |
|---|---|---|
| objeto | text PK | clave del objeto a borrar |
| desde | timestamptz | cuándo se encoló |
| intentos | integer ≥ 0 | intentos fallidos |
| ultimo_error | text | último error del almacén, sin datos personales |

## `catalogo_fotos` (migración `catalogo/003-fotos`, etapa 2)

| Columna | Tipo | Regla |
|---|---|---|
| id | uuid PK | no se reutiliza: el contenido de una foto nunca cambia |
| publicacion_id | uuid → `catalogo_publicaciones` | |
| posicion | smallint 0–4, único por oferta (diferible) | 0 es la portada |
| ancho, alto | integer 1–1600 | de la versión grande |
| bytes | integer > 0 | de la versión grande |
| grande, miniatura | bytea nulo | WebP, cuando las fotos están en PostgreSQL |
| objeto_grande, objeto_miniatura | text nulo | `catalogo/fotos/<id>` y `catalogo/miniaturas/<id>`, cuando están en el almacén |
| creada_en | timestamptz | |

Restricción `catalogo_fotos_contenido_u_objeto`: los dos tamaños en PostgreSQL o los dos en el almacén, nunca mezclados ni vacíos. Quitar una foto borra la fila y encola sus dos objetos en `objetos_por_borrar`.

## Objetos en R2

Bucket privado: `proveedores/documentos/<id>` y `resenas/evidencias/<id>`, con los bytes cifrados (AES-256-GCM; dato autenticado: el id). Sin metadatos ni nombres de archivo originales.

Etapa 2, en el mismo bucket: `catalogo/fotos/<id>` y `catalogo/miniaturas/<id>`, WebP sin cifrar (son públicas) y sin metadatos. El bucket sigue sin acceso público: las sirve la API.
