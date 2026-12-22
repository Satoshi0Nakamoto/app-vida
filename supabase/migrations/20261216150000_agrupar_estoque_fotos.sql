-- ============================================================================
-- MIGRATION: Agrupamento de Unidades no Estoque + Fotos Reais 512x512 WebP
-- ============================================================================

-- 1. Novas colunas em public.estoque_itens para peso unitário, códigos e foto_url segura
ALTER TABLE public.estoque_itens
  ADD COLUMN IF NOT EXISTS peso_volume_unitario numeric(10,3)
    CHECK (peso_volume_unitario IS NULL OR (peso_volume_unitario > 0 AND peso_volume_unitario <= 100000)),
  ADD COLUMN IF NOT EXISTS codigo_ean text
    CHECK (codigo_ean IS NULL OR (char_length(codigo_ean) <= 24 AND codigo_ean !~ '[<>]')),
  ADD COLUMN IF NOT EXISTS codigo_loja text
    CHECK (codigo_loja IS NULL OR (char_length(codigo_loja) <= 32 AND codigo_loja !~ '[<>]')),
  ADD COLUMN IF NOT EXISTS foto_url text
    CHECK (
      foto_url IS NULL
      OR (
        char_length(foto_url) <= 500
        AND foto_url ~ '^https://[a-z0-9-]+\.supabase\.co/storage/v1/object/public/alimentos-fotos/'
        AND foto_url !~* '(\.svg|\.html?|\.exe|\.js|\.php|javascript:|data:)($|\?)'
        AND foto_url !~ '[<>"'']'
      )
    );

-- 2. Coluna opcional foto_url em public.mapa_produtos_mercado + Tabela RLS por usuário para preferência visual
ALTER TABLE public.mapa_produtos_mercado
  ADD COLUMN IF NOT EXISTS foto_url text
    CHECK (
      foto_url IS NULL
      OR (
        char_length(foto_url) <= 500
        AND foto_url ~ '^https://[a-z0-9-]+\.supabase\.co/storage/v1/object/public/alimentos-fotos/'
        AND foto_url !~ '[<>"'']'
      )
    );

CREATE TABLE IF NOT EXISTS public.preferencias_fotos_produtos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  produto_chave text NOT NULL CHECK (char_length(btrim(produto_chave)) BETWEEN 1 AND 120 AND produto_chave !~ '[<>]'),
  nome_exibicao text NOT NULL CHECK (char_length(btrim(nome_exibicao)) BETWEEN 1 AND 120 AND nome_exibicao !~ '[<>]'),
  codigo_ean text CHECK (codigo_ean IS NULL OR (char_length(codigo_ean) <= 24 AND codigo_ean !~ '[<>]')),
  codigo_loja text CHECK (codigo_loja IS NULL OR (char_length(codigo_loja) <= 32 AND codigo_loja !~ '[<>]')),
  foto_url text NOT NULL CHECK (
    char_length(foto_url) <= 500
    AND foto_url ~ '^https://[a-z0-9-]+\.supabase\.co/storage/v1/object/public/alimentos-fotos/'
    AND foto_url !~* '(\.svg|\.html?|\.exe|\.js|\.php|javascript:|data:)($|\?)'
    AND foto_url !~ '[<>"'']'
  ),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, produto_chave)
);

CREATE INDEX IF NOT EXISTS idx_pref_fotos_user_id
  ON public.preferencias_fotos_produtos (user_id);

ALTER TABLE public.preferencias_fotos_produtos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.preferencias_fotos_produtos FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS pref_fotos_select_own ON public.preferencias_fotos_produtos;
CREATE POLICY pref_fotos_select_own ON public.preferencias_fotos_produtos
  FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) IS NOT NULL AND (SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS pref_fotos_insert_own ON public.preferencias_fotos_produtos;
CREATE POLICY pref_fotos_insert_own ON public.preferencias_fotos_produtos
  FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT auth.uid()) IS NOT NULL
    AND COALESCE(((SELECT auth.jwt()) ->> 'is_anonymous')::boolean, false) = false
    AND (SELECT auth.uid()) = user_id
  );

DROP POLICY IF EXISTS pref_fotos_update_own ON public.preferencias_fotos_produtos;
CREATE POLICY pref_fotos_update_own ON public.preferencias_fotos_produtos
  FOR UPDATE TO authenticated
  USING ((SELECT auth.uid()) = user_id)
  WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS pref_fotos_delete_own ON public.preferencias_fotos_produtos;
CREATE POLICY pref_fotos_delete_own ON public.preferencias_fotos_produtos
  FOR DELETE TO authenticated
  USING ((SELECT auth.uid()) = user_id);

REVOKE ALL ON public.preferencias_fotos_produtos FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.preferencias_fotos_produtos TO authenticated, service_role;

-- 3. Função Segura (SECURITY INVOKER) para mesclar itens idênticos já duplicados na despensa
CREATE OR REPLACE FUNCTION public.consolidar_estoque_duplicado()
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_grupo RECORD;
  v_removidos integer := 0;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Não autenticado.' USING ERRCODE = '42501';
  END IF;

  FOR v_grupo IN
    SELECT
      (array_agg(id ORDER BY data_validade ASC, created_at ASC))[1] AS id_manter,
      (array_agg(id ORDER BY data_validade ASC, created_at ASC))[2:] AS ids_apagar,
      SUM(quantidade) AS soma_qtd,
      MIN(data_validade) AS menor_validade,
      SUM(COALESCE(valor_estimado_brl, 0)) AS soma_valor_estimado,
      CASE
        WHEN COUNT(preco_pago) > 0 THEN SUM(COALESCE(preco_pago, 0))
        ELSE NULL
      END AS soma_preco_pago,
      MAX(foto_url) AS melhor_foto,
      MAX(codigo_ean) AS melhor_ean,
      MAX(codigo_loja) AS melhor_cod_loja
    FROM public.estoque_itens
    WHERE user_id = v_uid
      AND status = 'disponivel'
    GROUP BY
      lower(btrim(regexp_replace(nome_exibicao, '\s+', ' ', 'g'))),
      COALESCE(peso_volume_unitario, 0),
      lower(btrim(unidade_medida)),
      local_armazenamento
    HAVING COUNT(*) > 1
  LOOP
    UPDATE public.estoque_itens
    SET
      quantidade = LEAST(100000, v_grupo.soma_qtd),
      data_validade = v_grupo.menor_validade,
      valor_estimado_brl = LEAST(50000, v_grupo.soma_valor_estimado),
      preco_pago = CASE
        WHEN v_grupo.soma_preco_pago IS NOT NULL THEN LEAST(50000, v_grupo.soma_preco_pago)
        ELSE preco_pago
      END,
      foto_url = COALESCE(foto_url, v_grupo.melhor_foto),
      codigo_ean = COALESCE(codigo_ean, v_grupo.melhor_ean),
      codigo_loja = COALESCE(codigo_loja, v_grupo.melhor_cod_loja)
    WHERE id = v_grupo.id_manter
      AND user_id = v_uid;

    DELETE FROM public.estoque_itens
    WHERE id = ANY(v_grupo.ids_apagar)
      AND user_id = v_uid;

    v_removidos := v_removidos + COALESCE(array_length(v_grupo.ids_apagar, 1), 0);
  END LOOP;

  RETURN v_removidos;
END;
$$;

REVOKE ALL ON FUNCTION public.consolidar_estoque_duplicado() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.consolidar_estoque_duplicado() TO authenticated, service_role;

-- 4. Bucket Supabase Storage 'alimentos-fotos' (512 KB máx, WebP/JPEG/PNG) + Políticas RLS por {user_id}/*
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'alimentos-fotos',
  'alimentos-fotos',
  true,
  524288,
  ARRAY['image/webp', 'image/jpeg', 'image/png']
)
ON CONFLICT (id) DO UPDATE
SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS alimentos_fotos_public_read ON storage.objects;
CREATE POLICY alimentos_fotos_public_read ON storage.objects
  FOR SELECT TO anon, authenticated
  USING (bucket_id = 'alimentos-fotos');

DROP POLICY IF EXISTS alimentos_fotos_user_insert ON storage.objects;
CREATE POLICY alimentos_fotos_user_insert ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'alimentos-fotos'
    AND (SELECT auth.uid()) IS NOT NULL
    AND COALESCE(((SELECT auth.jwt()) ->> 'is_anonymous')::boolean, false) = false
    AND (storage.foldername(name))[1] = ((SELECT auth.uid()))::text
    AND lower(storage.extension(name)) = ANY(ARRAY['webp', 'jpg', 'jpeg', 'png'])
  );

DROP POLICY IF EXISTS alimentos_fotos_user_update ON storage.objects;
CREATE POLICY alimentos_fotos_user_update ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id = 'alimentos-fotos'
    AND (SELECT auth.uid()) IS NOT NULL
    AND (storage.foldername(name))[1] = ((SELECT auth.uid()))::text
  )
  WITH CHECK (
    bucket_id = 'alimentos-fotos'
    AND (SELECT auth.uid()) IS NOT NULL
    AND (storage.foldername(name))[1] = ((SELECT auth.uid()))::text
    AND lower(storage.extension(name)) = ANY(ARRAY['webp', 'jpg', 'jpeg', 'png'])
  );

DROP POLICY IF EXISTS alimentos_fotos_user_delete ON storage.objects;
CREATE POLICY alimentos_fotos_user_delete ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'alimentos-fotos'
    AND (SELECT auth.uid()) IS NOT NULL
    AND (storage.foldername(name))[1] = ((SELECT auth.uid()))::text
  );
