-- 013.2: fotos de las publicaciones. Son públicas (no se cifran): se guardan ya procesadas en WebP, sin metadatos,
-- en dos tamaños. El contenido está en PostgreSQL (grande/miniatura) o en el almacén externo (objeto_* = clave en R2),
-- nunca en ambos ni en ninguno. Borrar una foto encola sus objetos en objetos_por_borrar en la misma transacción.
CREATE TABLE catalogo_fotos (
  id uuid PRIMARY KEY,
  publicacion_id uuid NOT NULL REFERENCES catalogo_publicaciones(id),
  posicion smallint NOT NULL CHECK (posicion BETWEEN 0 AND 4),
  ancho integer NOT NULL CHECK (ancho BETWEEN 1 AND 1600),
  alto integer NOT NULL CHECK (alto BETWEEN 1 AND 1600),
  bytes integer NOT NULL CHECK (bytes > 0),
  grande bytea, miniatura bytea,
  objeto_grande text CHECK (objeto_grande IS NULL OR objeto_grande ~ '^catalogo/fotos/[0-9a-f-]{36}$'),
  objeto_miniatura text CHECK (objeto_miniatura IS NULL OR objeto_miniatura ~ '^catalogo/miniaturas/[0-9a-f-]{36}$'),
  creada_en timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT catalogo_fotos_contenido_u_objeto CHECK (
    (grande IS NOT NULL AND miniatura IS NOT NULL AND objeto_grande IS NULL AND objeto_miniatura IS NULL)
    OR (grande IS NULL AND miniatura IS NULL AND objeto_grande IS NOT NULL AND objeto_miniatura IS NOT NULL)),
  CONSTRAINT catalogo_fotos_posicion UNIQUE (publicacion_id, posicion) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX catalogo_fotos_oferta_idx ON catalogo_fotos (publicacion_id, posicion);
