# Tareas — Almacenamiento y borde con Cloudflare

Estado: etapa 1 implementada (2026-11-16); etapa 2 implementada (2026-12-03); etapa 3 pendiente.

## Etapa 1

- [x] T001 Almacén compartido: interfaz, R2 con SigV4, memoria y elección por QATU_ALMACEN.
- [x] T002 Migraciones compartido/001-objetos-por-borrar, proveedores/003-almacen-objetos y resenas/005-almacen-objetos con sus .down; registrarlas en scripts/migraciones.ts.
- [x] T003 [US1] Documentos de proveedores y evidencias se suben a R2; lectura desde donde esté el archivo.
- [x] T004 [US2] Retención y purga encolan el objeto en la misma transacción; la cola se vacía con reintentos.
- [x] T005 [US3] Script archivos:mover y verificador de restauración con almacén.
- [x] T006 Pruebas: backend/test/almacen/almacen.test.ts (memoria y R2 real), entorno de pruebas sin R2 y suites de navegador con QATU_ALMACEN=memoria; registrar en quickstart.md.
- [x] T007 Política de privacidad: Cloudflare como encargado y transferencia internacional.
- [x] T008 Activar QATU_ALMACEN=r2 en desarrollo y mover los archivos existentes (con copia previa de la base).
- [ ] T009 Buckets y token de producción; verificación en dos pasos y alerta de presupuesto en Cloudflare.

## Etapa 2

- [x] T010 Migración catalogo/003-fotos con su .down; registrarla en scripts/migraciones.ts.
- [x] T012 [US4] Procesamiento con sharp: firma y decodificador, límite de píxeles, sin animaciones, orientación, WebP sin metadatos en 1280 y 480 px.
- [x] T013 [US4] Repositorio de fotos en PostgreSQL o R2 con cupo bajo bloqueo, orden, borrado encolado; portada en la búsqueda y galería en el detalle; la caché de la búsqueda se vacía en cada cambio.
- [x] T014 [US4] Rutas: listar, subir (guard del dueño antes de recibir bytes), ordenar, quitar y servir con caché pública o privada; Swagger y openapi.json.
- [x] T015 [US4] Web: editor de fotos en Mis ofertas, portada en las tarjetas y galería en el detalle.
- [x] T016 Pruebas: backend/test/catalogo/fotos.test.ts (procesamiento, aplicación y PostgreSQL real con almacén en memoria) y recorrido de navegador en frontend/tests/catalogo/publicaciones.spec.ts.
- [ ] T017 Validar en producción con R2: subir una foto, ver la portada y comprobar `cf-cache-status: HIT` en la segunda lectura con el proxy de Cloudflare activo.

## Etapa 3

- [ ] T011 Cloudflare delante de Traefik: SSL Full (strict), WAF, IP real con los rangos de Cloudflare y Turnstile.
