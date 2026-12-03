DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM catalogo_fotos WHERE objeto_grande IS NOT NULL) THEN RAISE EXCEPTION 'Hay fotos de ofertas en el almacén externo: bórralas antes de revertir.'; END IF;
END $$;
DROP TABLE IF EXISTS catalogo_fotos;
