-- ============================================================================
-- MIGRATION: Automação de Notas Fiscais (NFC-e / SEFAZ) + Gastos por Ingrediente
-- Conformidade LGPD: ZERO colunas para CPF, nome ou endereço residencial do consumidor.
-- ============================================================================

-- 1. Estende public.estoque_itens com preço real pago na nota e vínculo opcional
ALTER TABLE public.estoque_itens
  ADD COLUMN IF NOT EXISTS preco_pago numeric(10,2)
    CHECK (preco_pago IS NULL OR (preco_pago >= 0 AND preco_pago <= 50000)),
  ADD COLUMN IF NOT EXISTS nota_fiscal_id uuid;

-- 2. Cabeçalho de Notas Fiscais (sem CPF/endereço do consumidor - Minimização LGPD)
CREATE TABLE IF NOT EXISTS public.notas_fiscais (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  chave_acesso text CHECK (chave_acesso IS NULL OR chave_acesso ~ '^[0-9]{44}$'),
  estabelecimento_nome text NOT NULL DEFAULT 'Supermercado'
    CHECK (char_length(btrim(estabelecimento_nome)) BETWEEN 1 AND 160 AND estabelecimento_nome !~ '[<>]'),
  estabelecimento_cnpj text
    CHECK (estabelecimento_cnpj IS NULL OR (char_length(estabelecimento_cnpj) <= 24 AND estabelecimento_cnpj !~ '[<>]')),
  data_compra timestamptz NOT NULL DEFAULT now(),
  qtd_total_itens integer NOT NULL DEFAULT 0 CHECK (qtd_total_itens >= 0),
  valor_bruto numeric(10,2) NOT NULL DEFAULT 0 CHECK (valor_bruto >= 0),
  valor_descontos numeric(10,2) NOT NULL DEFAULT 0 CHECK (valor_descontos >= 0),
  valor_pago numeric(10,2) NOT NULL DEFAULT 0 CHECK (valor_pago >= 0),
  valor_alimentos numeric(10,2) NOT NULL DEFAULT 0 CHECK (valor_alimentos >= 0),
  valor_nao_alimentos numeric(10,2) NOT NULL DEFAULT 0 CHECK (valor_nao_alimentos >= 0),
  emitida_contingencia boolean NOT NULL DEFAULT false,
  origem_importacao text NOT NULL DEFAULT 'pdf_sefaz'
    CHECK (origem_importacao IN ('pdf_sefaz', 'qrcode', 'foto', 'telegram')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_notas_fiscais_user_chave
  ON public.notas_fiscais (user_id, chave_acesso)
  WHERE chave_acesso IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_notas_fiscais_user_data
  ON public.notas_fiscais (user_id, data_compra DESC);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'fk_estoque_itens_nota_fiscal'
  ) THEN
    ALTER TABLE public.estoque_itens
      ADD CONSTRAINT fk_estoque_itens_nota_fiscal
      FOREIGN KEY (nota_fiscal_id) REFERENCES public.notas_fiscais(id) ON DELETE SET NULL;
  END IF;
END $$;

-- 3. Itens Consolidados da Nota Fiscal
CREATE TABLE IF NOT EXISTS public.nota_fiscal_itens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nota_id uuid NOT NULL REFERENCES public.notas_fiscais(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  codigo_ean text CHECK (codigo_ean IS NULL OR (char_length(codigo_ean) <= 24 AND codigo_ean !~ '[<>]')),
  codigo_loja text CHECK (codigo_loja IS NULL OR (char_length(codigo_loja) <= 32 AND codigo_loja !~ '[<>]')),
  descricao_original text NOT NULL CHECK (char_length(btrim(descricao_original)) BETWEEN 1 AND 200 AND descricao_original !~ '[<>]'),
  nome_limpo text NOT NULL CHECK (char_length(btrim(nome_limpo)) BETWEEN 1 AND 120 AND nome_limpo !~ '[<>]'),
  ingrediente_base text NOT NULL CHECK (char_length(btrim(ingrediente_base)) BETWEEN 1 AND 100 AND ingrediente_base !~ '[<>]'),
  marca text CHECK (marca IS NULL OR (char_length(marca) <= 80 AND marca !~ '[<>]')),
  categoria text NOT NULL DEFAULT 'Outros' CHECK (char_length(categoria) <= 60 AND categoria !~ '[<>]'),
  eh_alimento boolean NOT NULL DEFAULT true,
  quantidade numeric(10,3) NOT NULL DEFAULT 1 CHECK (quantidade > 0 AND quantidade <= 100000),
  peso_volume_unitario numeric(10,3) CHECK (peso_volume_unitario IS NULL OR (peso_volume_unitario > 0 AND peso_volume_unitario <= 100000)),
  unidade_medida text NOT NULL DEFAULT 'un' CHECK (char_length(unidade_medida) <= 16 AND unidade_medida !~ '[<>]'),
  valor_unitario numeric(10,2) NOT NULL DEFAULT 0 CHECK (valor_unitario >= 0),
  valor_total numeric(10,2) NOT NULL DEFAULT 0 CHECK (valor_total >= 0),
  data_compra date NOT NULL DEFAULT CURRENT_DATE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_nota_fiscal_itens_user_data
  ON public.nota_fiscal_itens (user_id, data_compra DESC);

CREATE INDEX IF NOT EXISTS idx_nota_fiscal_itens_nota_id
  ON public.nota_fiscal_itens (nota_id);

-- 4. Memória de Aprendizado Contínuo de Produtos de Supermercado (Zero PII)
CREATE TABLE IF NOT EXISTS public.mapa_produtos_mercado (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  estabelecimento_cnpj text CHECK (estabelecimento_cnpj IS NULL OR (char_length(estabelecimento_cnpj) <= 24 AND estabelecimento_cnpj !~ '[<>]')),
  codigo_loja text CHECK (codigo_loja IS NULL OR (char_length(codigo_loja) <= 32 AND codigo_loja !~ '[<>]')),
  codigo_ean text CHECK (codigo_ean IS NULL OR (char_length(codigo_ean) <= 24 AND codigo_ean !~ '[<>]')),
  descricao_amostra text CHECK (descricao_amostra IS NULL OR (char_length(descricao_amostra) <= 200 AND descricao_amostra !~ '[<>]')),
  nome_limpo text NOT NULL CHECK (char_length(btrim(nome_limpo)) BETWEEN 1 AND 120 AND nome_limpo !~ '[<>]'),
  ingrediente_base text NOT NULL CHECK (char_length(btrim(ingrediente_base)) BETWEEN 1 AND 100 AND ingrediente_base !~ '[<>]'),
  marca text CHECK (marca IS NULL OR (char_length(marca) <= 80 AND marca !~ '[<>]')),
  categoria text NOT NULL DEFAULT 'Outros' CHECK (char_length(categoria) <= 60 AND categoria !~ '[<>]'),
  peso_volume_unitario numeric(10,3) CHECK (peso_volume_unitario IS NULL OR (peso_volume_unitario > 0 AND peso_volume_unitario <= 100000)),
  unidade_medida text NOT NULL DEFAULT 'un' CHECK (char_length(unidade_medida) <= 16 AND unidade_medida !~ '[<>]'),
  eh_alimento boolean NOT NULL DEFAULT true,
  validade_media_dias integer NOT NULL DEFAULT 30 CHECK (validade_media_dias BETWEEN 1 AND 1825),
  calorias_por_100g numeric(8,2),
  proteinas_por_100g numeric(8,2),
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_mapa_produtos_cnpj_codigo
  ON public.mapa_produtos_mercado (estabelecimento_cnpj, codigo_loja)
  WHERE estabelecimento_cnpj IS NOT NULL AND codigo_loja IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_mapa_produtos_ean
  ON public.mapa_produtos_mercado (codigo_ean)
  WHERE codigo_ean IS NOT NULL;

-- 5. RLS Obrigatório e Forçado
ALTER TABLE public.notas_fiscais ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notas_fiscais FORCE ROW LEVEL SECURITY;

ALTER TABLE public.nota_fiscal_itens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.nota_fiscal_itens FORCE ROW LEVEL SECURITY;

ALTER TABLE public.mapa_produtos_mercado ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mapa_produtos_mercado FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS notas_fiscais_select_own ON public.notas_fiscais;
CREATE POLICY notas_fiscais_select_own ON public.notas_fiscais
  FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) IS NOT NULL AND (SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS notas_fiscais_insert_own ON public.notas_fiscais;
CREATE POLICY notas_fiscais_insert_own ON public.notas_fiscais
  FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT auth.uid()) IS NOT NULL
    AND COALESCE(((SELECT auth.jwt()) ->> 'is_anonymous')::boolean, false) = false
    AND (SELECT auth.uid()) = user_id
  );

DROP POLICY IF EXISTS notas_fiscais_update_own ON public.notas_fiscais;
CREATE POLICY notas_fiscais_update_own ON public.notas_fiscais
  FOR UPDATE TO authenticated
  USING ((SELECT auth.uid()) = user_id)
  WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS notas_fiscais_delete_own ON public.notas_fiscais;
CREATE POLICY notas_fiscais_delete_own ON public.notas_fiscais
  FOR DELETE TO authenticated
  USING ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS nota_fiscal_itens_select_own ON public.nota_fiscal_itens;
CREATE POLICY nota_fiscal_itens_select_own ON public.nota_fiscal_itens
  FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) IS NOT NULL AND (SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS nota_fiscal_itens_insert_own ON public.nota_fiscal_itens;
CREATE POLICY nota_fiscal_itens_insert_own ON public.nota_fiscal_itens
  FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT auth.uid()) IS NOT NULL
    AND COALESCE(((SELECT auth.jwt()) ->> 'is_anonymous')::boolean, false) = false
    AND (SELECT auth.uid()) = user_id
  );

DROP POLICY IF EXISTS nota_fiscal_itens_update_own ON public.nota_fiscal_itens;
CREATE POLICY nota_fiscal_itens_update_own ON public.nota_fiscal_itens
  FOR UPDATE TO authenticated
  USING ((SELECT auth.uid()) = user_id)
  WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS nota_fiscal_itens_delete_own ON public.nota_fiscal_itens;
CREATE POLICY nota_fiscal_itens_delete_own ON public.nota_fiscal_itens
  FOR DELETE TO authenticated
  USING ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS mapa_produtos_select_auth ON public.mapa_produtos_mercado;
CREATE POLICY mapa_produtos_select_auth ON public.mapa_produtos_mercado
  FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) IS NOT NULL);

DROP POLICY IF EXISTS mapa_produtos_insert_auth ON public.mapa_produtos_mercado;
CREATE POLICY mapa_produtos_insert_auth ON public.mapa_produtos_mercado
  FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT auth.uid()) IS NOT NULL
    AND COALESCE(((SELECT auth.jwt()) ->> 'is_anonymous')::boolean, false) = false
  );

DROP POLICY IF EXISTS mapa_produtos_update_auth ON public.mapa_produtos_mercado;
CREATE POLICY mapa_produtos_update_auth ON public.mapa_produtos_mercado
  FOR UPDATE TO authenticated
  USING ((SELECT auth.uid()) IS NOT NULL)
  WITH CHECK (
    (SELECT auth.uid()) IS NOT NULL
    AND COALESCE(((SELECT auth.jwt()) ->> 'is_anonymous')::boolean, false) = false
  );

-- 6. View SQL de Inteligência Financeira (100% SQL, Zero Tokens, security_invoker = true)
CREATE OR REPLACE VIEW public.vw_gastos_mensais_por_ingrediente
WITH (security_invoker = true)
AS
SELECT
  i.user_id,
  date_trunc('month', i.data_compra)::date AS mes_referencia,
  i.ingrediente_base,
  i.categoria,
  i.eh_alimento,
  COUNT(*)::integer AS compras_no_mes,
  ROUND(SUM(i.quantidade), 3) AS quantidade_embalagens,
  ROUND(
    SUM(
      CASE
        WHEN lower(i.unidade_medida) = 'kg' THEN i.quantidade * COALESCE(i.peso_volume_unitario, 1) * 1000
        WHEN lower(i.unidade_medida) = 'g' THEN i.quantidade * COALESCE(i.peso_volume_unitario, 1)
        WHEN lower(i.unidade_medida) = 'l' THEN i.quantidade * COALESCE(i.peso_volume_unitario, 1) * 1000
        WHEN lower(i.unidade_medida) = 'ml' THEN i.quantidade * COALESCE(i.peso_volume_unitario, 1)
        ELSE i.quantidade * COALESCE(i.peso_volume_unitario, 1)
      END
    ),
    2
  ) AS peso_volume_total_base,
  CASE
    WHEN lower(MAX(i.unidade_medida)) IN ('kg', 'g') THEN 'g'
    WHEN lower(MAX(i.unidade_medida)) IN ('l', 'ml') THEN 'ml'
    ELSE 'un'
  END AS unidade_base,
  ROUND(SUM(i.valor_total), 2) AS total_gasto_brl,
  ROUND(SUM(i.valor_total) / NULLIF(SUM(i.quantidade), 0), 2) AS preco_medio_embalagem_brl,
  ROUND(
    100.0 * SUM(i.valor_total)
    / NULLIF(SUM(SUM(i.valor_total)) OVER (PARTITION BY i.user_id, date_trunc('month', i.data_compra)::date), 0),
    1
  ) AS percentual_orcamento_mes
FROM public.nota_fiscal_itens i
GROUP BY
  i.user_id,
  date_trunc('month', i.data_compra)::date,
  i.ingrediente_base,
  i.categoria,
  i.eh_alimento;

-- 7. Grants Least Privilege
REVOKE ALL ON public.notas_fiscais, public.nota_fiscal_itens, public.mapa_produtos_mercado FROM PUBLIC, anon;
REVOKE ALL ON public.vw_gastos_mensais_por_ingrediente FROM PUBLIC, anon;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.notas_fiscais, public.nota_fiscal_itens TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON public.mapa_produtos_mercado TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.mapa_produtos_mercado TO service_role;
GRANT SELECT ON public.vw_gastos_mensais_por_ingrediente TO authenticated, service_role;
