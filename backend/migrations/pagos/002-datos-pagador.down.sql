ALTER TABLE pagos_intentos DROP CONSTRAINT pagos_intentos_pagador_completo,
  DROP COLUMN pagador_nombres, DROP COLUMN pagador_apellidos, DROP COLUMN pagador_documento_tipo,
  DROP COLUMN pagador_documento_numero, DROP COLUMN pagador_celular;
