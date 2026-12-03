-- Datos del pagador de cada intento, para el comprobante y la validación antifraude de la pasarela.
-- Son opcionales: los intentos anteriores y los clientes de API que no los envían siguen siendo válidos.
ALTER TABLE pagos_intentos
  ADD COLUMN pagador_nombres text CHECK (pagador_nombres IS NULL OR char_length(pagador_nombres) BETWEEN 2 AND 60),
  ADD COLUMN pagador_apellidos text CHECK (pagador_apellidos IS NULL OR char_length(pagador_apellidos) BETWEEN 2 AND 60),
  ADD COLUMN pagador_documento_tipo text CHECK (pagador_documento_tipo IS NULL OR pagador_documento_tipo IN ('DNI','CE')),
  ADD COLUMN pagador_documento_numero text CHECK (pagador_documento_numero IS NULL OR pagador_documento_numero ~ '^[A-Z0-9]{8,12}$'),
  ADD COLUMN pagador_celular text CHECK (pagador_celular IS NULL OR pagador_celular ~ '^9[0-9]{8}$'),
  ADD CONSTRAINT pagos_intentos_pagador_completo CHECK (
    (pagador_nombres IS NULL) = (pagador_apellidos IS NULL) AND (pagador_nombres IS NULL) = (pagador_documento_tipo IS NULL)
    AND (pagador_nombres IS NULL) = (pagador_documento_numero IS NULL) AND (pagador_nombres IS NULL) = (pagador_celular IS NULL));
