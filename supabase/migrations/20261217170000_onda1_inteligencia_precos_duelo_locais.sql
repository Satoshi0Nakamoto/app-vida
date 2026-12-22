-- ============================================================================
-- MIGRATION ONDA 1 (100% SQL Puro / Zero IA / RLS security_invoker = true):
-- 1. Divisão física local_armazenamento ('geladeira' | 'freezer' | 'armario', default 'armario')
-- 2. View public.vw_ultimo_preco_e_variacao (Orçamento "Em Falta" + Inflação Pessoal)
-- 3. RPC public.fn_duelo_mercados(p_user_id, p_cozinha_id) (Comparador de Cesta >= 3 itens)
-- ============================================================================

-- 1. Ajustes de local_armazenamento em public.estoque_itens e public.mapa_produtos_mercado
ALTER TABLE public.estoque_itens
  ALTER COLUMN local_armazenamento SET DEFAULT 'armario';

-- Migra registros legados de 'fruteira' para os 3 locais físicos unificados
UPDATE public.estoque_itens
SET local_armazenamento = CASE
  WHEN lower(categoria) LIKE '%hortifruti%' OR lower(categoria) LIKE '%latic%' OR lower(categoria) LIKE '%carne%'
    THEN 'geladeira'
  ELSE 'armario'
END
WHERE local_armazenamento = 'fruteira';

UPDATE public.produtos_referencia
SET local_padrao = 'geladeira'
WHERE local_padrao = 'fruteira';

ALTER TABLE public.mapa_produtos_mercado
  ADD COLUMN IF NOT EXISTS local_armazenamento text NOT NULL DEFAULT 'armario'
    CHECK (local_armazenamento IN ('geladeira', 'freezer', 'armario'));

-- Índices para performance O(log N) nas janelas de preços e duelo de mercados
CREATE INDEX IF NOT EXISTS idx_nfi_cozinha_ingrediente_data
  ON public.nota_fiscal_itens (cozinha_id, lower(btrim(ingrediente_base)), data_compra DESC, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_nfi_user_ingrediente_data
  ON public.nota_fiscal_itens (user_id, lower(btrim(ingrediente_base)), data_compra DESC, created_at DESC);

-- 2. View SQL: Último Preço Unitário e Variação (Inflação Pessoal por Ingrediente)
CREATE OR REPLACE VIEW public.vw_ultimo_preco_e_variacao
WITH (security_invoker = true)
AS
WITH compras_ordenadas AS (
  SELECT
    i.user_id,
    i.cozinha_id,
    COALESCE(i.cozinha_id::text, 'u:' || i.user_id::text) AS escopo_chave,
    lower(btrim(i.ingrediente_base)) AS ingrediente_chave,
    btrim(i.ingrediente_base) AS ingrediente_base,
    btrim(i.nome_limpo) AS nome_limpo,
    NULLIF(btrim(COALESCE(i.codigo_ean, '')), '') AS codigo_ean,
    i.valor_unitario,
    i.unidade_medida,
    i.peso_volume_unitario,
    i.data_compra,
    i.created_at,
    COALESCE(NULLIF(btrim(nf.estabelecimento_nome), ''), 'Supermercado') AS mercado_nome,
    ROW_NUMBER() OVER (
      PARTITION BY
        COALESCE(i.cozinha_id::text, 'u:' || i.user_id::text),
        lower(btrim(i.ingrediente_base))
      ORDER BY i.data_compra DESC, i.created_at DESC, i.id DESC
    ) AS rn
  FROM public.nota_fiscal_itens i
  LEFT JOIN public.notas_fiscais nf ON nf.id = i.nota_id
  WHERE i.valor_unitario > 0
),
ultimas_duas AS (
  SELECT
    MAX(CASE WHEN rn = 1 THEN user_id::text END)::uuid AS user_id,
    MAX(CASE WHEN rn = 1 THEN cozinha_id::text END)::uuid AS cozinha_id,
    ingrediente_chave,
    MAX(CASE WHEN rn = 1 THEN ingrediente_base END) AS ingrediente_base,
    MAX(CASE WHEN rn = 1 THEN nome_limpo END) AS nome_limpo,
    MAX(CASE WHEN rn = 1 THEN codigo_ean END) AS codigo_ean,
    MAX(CASE WHEN rn = 1 THEN unidade_medida END) AS unidade_medida,
    MAX(CASE WHEN rn = 1 THEN peso_volume_unitario END) AS peso_volume_unitario,
    MAX(CASE WHEN rn = 1 THEN valor_unitario END) AS ultimo_preco_unitario,
    MAX(CASE WHEN rn = 2 THEN valor_unitario END) AS penultimo_preco_unitario,
    MAX(CASE WHEN rn = 1 THEN mercado_nome END) AS ultimo_mercado_nome,
    MAX(CASE WHEN rn = 2 THEN mercado_nome END) AS penultimo_mercado_nome,
    MAX(CASE WHEN rn = 1 THEN data_compra END) AS ultima_data_compra,
    MAX(CASE WHEN rn = 2 THEN data_compra END) AS penultima_data_compra,
    COUNT(*)::integer AS qtd_compras_comparadas
  FROM compras_ordenadas
  WHERE rn <= 2
  GROUP BY escopo_chave, ingrediente_chave
)
SELECT
  user_id,
  cozinha_id,
  ingrediente_chave,
  ingrediente_base,
  nome_limpo,
  codigo_ean,
  unidade_medida,
  peso_volume_unitario,
  ROUND(ultimo_preco_unitario, 2) AS ultimo_preco_unitario,
  ROUND(penultimo_preco_unitario, 2) AS penultimo_preco_unitario,
  CASE
    WHEN penultimo_preco_unitario IS NOT NULL
      THEN ROUND(ultimo_preco_unitario - penultimo_preco_unitario, 2)
    ELSE NULL
  END AS diferenca_reais,
  CASE
    WHEN penultimo_preco_unitario IS NOT NULL AND penultimo_preco_unitario > 0
      THEN ROUND(((ultimo_preco_unitario - penultimo_preco_unitario) / penultimo_preco_unitario) * 100.0, 1)
    ELSE NULL
  END AS diferenca_percentual,
  ultimo_mercado_nome,
  penultimo_mercado_nome,
  ultima_data_compra,
  penultima_data_compra,
  qtd_compras_comparadas
FROM ultimas_duas;

REVOKE ALL ON public.vw_ultimo_preco_e_variacao FROM PUBLIC, anon;
GRANT SELECT ON public.vw_ultimo_preco_e_variacao TO authenticated, service_role;

-- 3. Função SQL: Duelo de Mercados Automático (SECURITY INVOKER respeitando RLS de cozinha_id / user_id)
CREATE OR REPLACE FUNCTION public.fn_duelo_mercados(
  p_user_id uuid DEFAULT NULL,
  p_cozinha_id uuid DEFAULT NULL
)
RETURNS TABLE (
  mercado_a_chave text,
  mercado_a_nome text,
  mercado_b_chave text,
  mercado_b_nome text,
  qtd_itens_comuns integer,
  total_mercado_a numeric(10,2),
  total_mercado_b numeric(10,2),
  mercado_vencedor_nome text,
  mercado_perdedor_nome text,
  economia_cesta_brl numeric(10,2),
  itens_mais_baratos_a integer,
  itens_mais_baratos_b integer,
  itens_comparados jsonb
)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Não autenticado.' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  WITH base_filtrada AS (
    SELECT
      CASE
        WHEN length(regexp_replace(COALESCE(nf.estabelecimento_cnpj, ''), '[^0-9]', '', 'g')) >= 8
          THEN 'cnpj:' || regexp_replace(nf.estabelecimento_cnpj, '[^0-9]', '', 'g')
        ELSE 'nome:' || lower(btrim(regexp_replace(COALESCE(nf.estabelecimento_nome, 'Supermercado'), '\s+', ' ', 'g')))
      END AS mercado_chave,
      COALESCE(NULLIF(btrim(nf.estabelecimento_nome), ''), 'Supermercado') AS mercado_nome,
      lower(btrim(i.ingrediente_base)) AS ingrediente_chave,
      btrim(i.ingrediente_base) AS ingrediente_base,
      i.valor_unitario,
      i.data_compra,
      i.created_at,
      i.id
    FROM public.nota_fiscal_itens i
    JOIN public.notas_fiscais nf ON nf.id = i.nota_id
    WHERE i.valor_unitario > 0
      AND (
        (p_cozinha_id IS NOT NULL AND i.cozinha_id = p_cozinha_id)
        OR (p_cozinha_id IS NULL AND i.user_id = COALESCE(p_user_id, v_uid))
      )
  ),
  nomes_mercados AS (
    SELECT DISTINCT ON (bf.mercado_chave)
      bf.mercado_chave,
      bf.mercado_nome
    FROM base_filtrada bf
    ORDER BY bf.mercado_chave, bf.data_compra DESC, bf.created_at DESC
  ),
  ultimo_preco_por_mercado AS (
    SELECT DISTINCT ON (bf.mercado_chave, bf.ingrediente_chave)
      bf.mercado_chave,
      nm.mercado_nome,
      bf.ingrediente_chave,
      bf.ingrediente_base,
      bf.valor_unitario,
      bf.data_compra
    FROM base_filtrada bf
    JOIN nomes_mercados nm ON nm.mercado_chave = bf.mercado_chave
    ORDER BY bf.mercado_chave, bf.ingrediente_chave, bf.data_compra DESC, bf.created_at DESC, bf.id DESC
  )
  SELECT
    a.mercado_chave AS mercado_a_chave,
    MAX(a.mercado_nome) AS mercado_a_nome,
    b.mercado_chave AS mercado_b_chave,
    MAX(b.mercado_nome) AS mercado_b_nome,
    COUNT(*)::integer AS qtd_itens_comuns,
    ROUND(SUM(a.valor_unitario), 2) AS total_mercado_a,
    ROUND(SUM(b.valor_unitario), 2) AS total_mercado_b,
    CASE
      WHEN SUM(a.valor_unitario) <= SUM(b.valor_unitario) THEN MAX(a.mercado_nome)
      ELSE MAX(b.mercado_nome)
    END AS mercado_vencedor_nome,
    CASE
      WHEN SUM(a.valor_unitario) <= SUM(b.valor_unitario) THEN MAX(b.mercado_nome)
      ELSE MAX(a.mercado_nome)
    END AS mercado_perdedor_nome,
    ROUND(ABS(SUM(a.valor_unitario) - SUM(b.valor_unitario)), 2) AS economia_cesta_brl,
    (COUNT(*) FILTER (WHERE a.valor_unitario < b.valor_unitario))::integer AS itens_mais_baratos_a,
    (COUNT(*) FILTER (WHERE b.valor_unitario < a.valor_unitario))::integer AS itens_mais_baratos_b,
    jsonb_agg(
      jsonb_build_object(
        'ingrediente_base', a.ingrediente_base,
        'preco_a', ROUND(a.valor_unitario, 2),
        'preco_b', ROUND(b.valor_unitario, 2),
        'diferenca_brl', ROUND(ABS(a.valor_unitario - b.valor_unitario), 2),
        'melhor_mercado', CASE
          WHEN a.valor_unitario < b.valor_unitario THEN 'A'
          WHEN b.valor_unitario < a.valor_unitario THEN 'B'
          ELSE 'EMPATE'
        END,
        'data_a', a.data_compra,
        'data_b', b.data_compra
      )
      ORDER BY ABS(a.valor_unitario - b.valor_unitario) DESC, a.ingrediente_base ASC
    ) AS itens_comparados
  FROM ultimo_preco_por_mercado a
  JOIN ultimo_preco_por_mercado b
    ON a.ingrediente_chave = b.ingrediente_chave
   AND a.mercado_chave < b.mercado_chave
  GROUP BY a.mercado_chave, b.mercado_chave
  HAVING COUNT(*) >= 3
  ORDER BY COUNT(*) DESC, ABS(SUM(a.valor_unitario) - SUM(b.valor_unitario)) DESC;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_duelo_mercados(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_duelo_mercados(uuid, uuid) TO authenticated, service_role;
