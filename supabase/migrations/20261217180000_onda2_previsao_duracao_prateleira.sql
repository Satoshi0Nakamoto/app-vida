-- ============================================================================
-- MIGRATION ONDA 2 (100% SQL Puro / Zero IA / RLS security_invoker = true):
-- 1. Histórico automático de ciclos de compra/baixa (public.estoque_ciclos_consumo)
-- 2. View public.vw_previsao_duracao_essenciais (Duração média >= 2 ciclos + data prevista)
-- 3. View public.vw_consulta_modo_prateleira (Último preço + Menor preço histórico)
-- ============================================================================

-- 1. Tabela de Ciclos Reais de Compra e Baixa de Unidades (alimentada automaticamente por Trigger)
CREATE TABLE IF NOT EXISTS public.estoque_ciclos_consumo (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  cozinha_id uuid REFERENCES public.cozinhas(id) ON DELETE CASCADE,
  estoque_item_id uuid REFERENCES public.estoque_itens(id) ON DELETE SET NULL,
  produto_chave text NOT NULL
    CHECK (char_length(btrim(produto_chave)) BETWEEN 1 AND 120 AND produto_chave !~ '[<>]'),
  nome_exibicao text NOT NULL
    CHECK (char_length(btrim(nome_exibicao)) BETWEEN 1 AND 120 AND nome_exibicao !~ '[<>]'),
  tipo_ciclo text NOT NULL
    CHECK (tipo_ciclo IN ('compra', 'baixa_consumo')),
  unidades numeric(10,3) NOT NULL DEFAULT 1
    CHECK (unidades > 0 AND unidades <= 100000),
  dias_duracao_observados numeric(10,2)
    CHECK (dias_duracao_observados IS NULL OR (dias_duracao_observados >= 0.5 AND dias_duracao_observados <= 365)),
  data_evento date NOT NULL DEFAULT CURRENT_DATE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ciclos_consumo_cozinha_chave
  ON public.estoque_ciclos_consumo (cozinha_id, produto_chave, data_evento DESC);

CREATE INDEX IF NOT EXISTS idx_ciclos_consumo_user_chave
  ON public.estoque_ciclos_consumo (user_id, produto_chave, data_evento DESC);

ALTER TABLE public.estoque_ciclos_consumo ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.estoque_ciclos_consumo FORCE ROW LEVEL SECURITY;

REVOKE ALL ON public.estoque_ciclos_consumo FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.estoque_ciclos_consumo TO authenticated, service_role;

DROP POLICY IF EXISTS ciclos_consumo_select_cozinha ON public.estoque_ciclos_consumo;
CREATE POLICY ciclos_consumo_select_cozinha ON public.estoque_ciclos_consumo
  FOR SELECT TO authenticated
  USING (
    (cozinha_id IS NOT NULL AND public.tem_acesso_leitura_cozinha(cozinha_id))
    OR (cozinha_id IS NULL AND (SELECT auth.uid()) = user_id)
  );

DROP POLICY IF EXISTS ciclos_consumo_insert_editor ON public.estoque_ciclos_consumo;
CREATE POLICY ciclos_consumo_insert_editor ON public.estoque_ciclos_consumo
  FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT auth.uid()) IS NOT NULL
    AND COALESCE(((SELECT auth.jwt()) ->> 'is_anonymous')::boolean, false) = false
    AND (
      (cozinha_id IS NOT NULL AND public.tem_acesso_edicao_cozinha(cozinha_id))
      OR (cozinha_id IS NULL AND (SELECT auth.uid()) = user_id)
    )
  );

DROP POLICY IF EXISTS ciclos_consumo_delete_editor ON public.estoque_ciclos_consumo;
CREATE POLICY ciclos_consumo_delete_editor ON public.estoque_ciclos_consumo
  FOR DELETE TO authenticated
  USING (
    (cozinha_id IS NOT NULL AND public.tem_acesso_edicao_cozinha(cozinha_id))
    OR (cozinha_id IS NULL AND (SELECT auth.uid()) = user_id)
  );

-- Trigger SECURITY INVOKER para gravar automaticamente ciclos de baixa ('consumido' ou redução de unidades) e reposição
CREATE OR REPLACE FUNCTION public.registrar_ciclo_consumo_automatico()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_chave text;
  v_delta numeric(10,3);
  v_inicio date;
  v_dias numeric(10,2);
BEGIN
  v_chave := lower(btrim(regexp_replace(NEW.nome_exibicao, '\s+', ' ', 'g')));
  IF v_chave = '' THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    -- Ciclo de Baixa / Consumo (ex.: pacote acabou ou status virou 'consumido' sem ser descarte)
    IF NEW.status <> 'descartado' AND (
      NEW.quantidade < OLD.quantidade
      OR (OLD.status = 'disponivel' AND NEW.status = 'consumido')
    ) THEN
      v_delta := GREATEST(
        CASE WHEN OLD.status = 'disponivel' AND NEW.status = 'consumido' AND OLD.quantidade <= NEW.quantidade THEN 1 ELSE OLD.quantidade - NEW.quantidade END,
        0.25
      );
      v_inicio := COALESCE(OLD.aberto_em, OLD.created_at::date, CURRENT_DATE - 7);
      v_dias := GREATEST(1.0, LEAST(180.0, ((CURRENT_DATE - v_inicio)::numeric) / GREATEST(v_delta, 0.5)));

      INSERT INTO public.estoque_ciclos_consumo (
        user_id,
        cozinha_id,
        estoque_item_id,
        produto_chave,
        nome_exibicao,
        tipo_ciclo,
        unidades,
        dias_duracao_observados,
        data_evento
      ) VALUES (
        NEW.user_id,
        NEW.cozinha_id,
        NEW.id,
        left(v_chave, 115),
        left(btrim(NEW.nome_exibicao), 115),
        'baixa_consumo',
        v_delta,
        ROUND(v_dias, 2),
        CURRENT_DATE
      );
    ELSIF NEW.quantidade > OLD.quantidade AND NEW.status = 'disponivel' THEN
      -- Ciclo de Compra / Reposição
      INSERT INTO public.estoque_ciclos_consumo (
        user_id,
        cozinha_id,
        estoque_item_id,
        produto_chave,
        nome_exibicao,
        tipo_ciclo,
        unidades,
        dias_duracao_observados,
        data_evento
      ) VALUES (
        NEW.user_id,
        NEW.cozinha_id,
        NEW.id,
        left(v_chave, 115),
        left(btrim(NEW.nome_exibicao), 115),
        'compra',
        GREATEST(NEW.quantidade - GREATEST(OLD.quantidade, 0), 1),
        NULL,
        CURRENT_DATE
      );
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_registrar_ciclo_consumo_estoque ON public.estoque_itens;
CREATE TRIGGER trg_registrar_ciclo_consumo_estoque
  AFTER UPDATE ON public.estoque_itens
  FOR EACH ROW
  EXECUTE FUNCTION public.registrar_ciclo_consumo_automatico();

-- 2. View SQL: Previsão Inteligente de Duração Média para Itens Essenciais (monitorar_falta = true e >= 2 ciclos)
CREATE OR REPLACE VIEW public.vw_previsao_duracao_essenciais
WITH (security_invoker = true)
AS
WITH notas_por_ingrediente AS (
  SELECT
    COALESCE(i.cozinha_id::text, 'u:' || i.user_id::text) AS escopo_chave,
    lower(btrim(i.ingrediente_base)) AS ing_chave,
    COUNT(DISTINCT i.data_compra)::integer AS compras_distintas,
    (MAX(i.data_compra) - MIN(i.data_compra))::numeric AS intervalo_total_dias,
    SUM(i.quantidade)::numeric AS soma_unidades_compradas,
    (ARRAY_AGG(i.quantidade ORDER BY i.data_compra DESC, i.created_at DESC))[1]::numeric AS ultima_qtd_comprada
  FROM public.nota_fiscal_itens i
  WHERE i.eh_alimento = true
  GROUP BY
    COALESCE(i.cozinha_id::text, 'u:' || i.user_id::text),
    lower(btrim(i.ingrediente_base))
),
estatistica_notas AS (
  SELECT
    escopo_chave,
    ing_chave,
    compras_distintas,
    CASE
      WHEN compras_distintas >= 2 AND intervalo_total_dias >= 2 THEN
        GREATEST(
          1.0,
          LEAST(
            180.0,
            intervalo_total_dias / GREATEST(soma_unidades_compradas - COALESCE(ultima_qtd_comprada, 0), 1.0)
          )
        )
      ELSE NULL
    END AS media_dias_notas
  FROM notas_por_ingrediente
),
estatistica_baixas AS (
  SELECT
    COALESCE(c.cozinha_id::text, 'u:' || c.user_id::text) AS escopo_chave,
    c.produto_chave,
    COUNT(*)::integer AS total_eventos,
    (COUNT(*) FILTER (WHERE c.tipo_ciclo = 'baixa_consumo'))::integer AS qtd_baixas,
    AVG(c.dias_duracao_observados) FILTER (WHERE c.dias_duracao_observados IS NOT NULL) AS media_dias_baixas,
    CASE
      WHEN COUNT(DISTINCT c.data_evento) FILTER (WHERE c.tipo_ciclo = 'compra') >= 2 THEN
        GREATEST(
          1.0,
          LEAST(
            180.0,
            ((MAX(c.data_evento) FILTER (WHERE c.tipo_ciclo = 'compra')
              - MIN(c.data_evento) FILTER (WHERE c.tipo_ciclo = 'compra'))::numeric)
            / GREATEST((COUNT(*) FILTER (WHERE c.tipo_ciclo = 'compra')) - 1, 1)
          )
        )
      ELSE NULL
    END AS media_dias_reposicao
  FROM public.estoque_ciclos_consumo c
  GROUP BY
    COALESCE(c.cozinha_id::text, 'u:' || c.user_id::text),
    c.produto_chave
),
calculo_itens AS (
  SELECT
    e.id AS estoque_item_id,
    e.user_id,
    e.cozinha_id,
    e.nome_exibicao,
    e.quantidade,
    e.unidade_medida,
    e.unidades_abertas,
    e.aberto_em,
    e.status,
    COALESCE(eb.total_eventos, 0) + COALESCE(en.compras_distintas, 0) AS total_ciclos,
    COALESCE(
      eb.media_dias_baixas,
      en.media_dias_notas,
      eb.media_dias_reposicao
    ) AS media_dias_por_unidade,
    COALESCE(e.aberto_em, e.created_at::date, CURRENT_DATE) AS inicio_ciclo_atual
  FROM public.estoque_itens e
  LEFT JOIN estatistica_baixas eb
    ON eb.escopo_chave = COALESCE(e.cozinha_id::text, 'u:' || e.user_id::text)
   AND eb.produto_chave = lower(btrim(regexp_replace(e.nome_exibicao, '\s+', ' ', 'g')))
  LEFT JOIN LATERAL (
    SELECT n.compras_distintas, n.media_dias_notas
    FROM estatistica_notas n
    WHERE n.escopo_chave = COALESCE(e.cozinha_id::text, 'u:' || e.user_id::text)
      AND (
        lower(btrim(e.nome_exibicao)) = n.ing_chave
        OR lower(btrim(e.nome_exibicao)) LIKE '%' || n.ing_chave || '%'
        OR n.ing_chave LIKE '%' || lower(btrim(e.nome_exibicao)) || '%'
      )
    ORDER BY length(n.ing_chave) DESC
    LIMIT 1
  ) en ON true
  WHERE e.monitorar_falta = true
)
SELECT
  estoque_item_id,
  user_id,
  cozinha_id,
  nome_exibicao,
  quantidade,
  unidade_medida,
  unidades_abertas,
  status,
  total_ciclos,
  ROUND(media_dias_por_unidade, 0)::integer AS media_dias_por_unidade,
  (
    inicio_ciclo_atual
    + GREATEST(1, ROUND(GREATEST(quantidade, 1) * media_dias_por_unidade)::integer)
  )::date AS data_prevista_fim,
  (
    (
      inicio_ciclo_atual
      + GREATEST(1, ROUND(GREATEST(quantidade, 1) * media_dias_por_unidade)::integer)
    )::date - CURRENT_DATE
  )::integer AS dias_restantes_estimados
FROM calculo_itens
WHERE total_ciclos >= 2
  AND media_dias_por_unidade IS NOT NULL;

REVOKE ALL ON public.vw_previsao_duracao_essenciais FROM PUBLIC, anon;
GRANT SELECT ON public.vw_previsao_duracao_essenciais TO authenticated, service_role;

-- 3. View SQL: Modo Prateleira (Último Preço Pago + Menor Preço Histórico por Ingrediente)
CREATE OR REPLACE VIEW public.vw_consulta_modo_prateleira
WITH (security_invoker = true)
AS
WITH base AS (
  SELECT
    i.user_id,
    i.cozinha_id,
    COALESCE(i.cozinha_id::text, 'u:' || i.user_id::text) AS escopo_chave,
    lower(btrim(i.ingrediente_base)) AS ingrediente_chave,
    btrim(i.ingrediente_base) AS ingrediente_base,
    btrim(i.nome_limpo) AS nome_limpo,
    NULLIF(btrim(COALESCE(i.codigo_ean, '')), '') AS codigo_ean,
    i.valor_unitario,
    i.data_compra,
    i.created_at,
    i.id,
    COALESCE(NULLIF(btrim(nf.estabelecimento_nome), ''), 'Supermercado') AS mercado_nome
  FROM public.nota_fiscal_itens i
  LEFT JOIN public.notas_fiscais nf ON nf.id = i.nota_id
  WHERE i.valor_unitario > 0
),
mais_recente AS (
  SELECT DISTINCT ON (escopo_chave, ingrediente_chave)
    escopo_chave,
    user_id,
    cozinha_id,
    ingrediente_chave,
    ingrediente_base,
    nome_limpo,
    codigo_ean,
    ROUND(valor_unitario, 2) AS ultimo_preco_unitario,
    mercado_nome AS ultimo_mercado_nome,
    data_compra AS ultima_data_compra
  FROM base
  ORDER BY escopo_chave, ingrediente_chave, data_compra DESC, created_at DESC, id DESC
),
menor_historico AS (
  SELECT DISTINCT ON (escopo_chave, ingrediente_chave)
    escopo_chave,
    ingrediente_chave,
    ROUND(valor_unitario, 2) AS menor_preco_unitario,
    mercado_nome AS menor_mercado_nome,
    data_compra AS menor_data_compra
  FROM base
  ORDER BY escopo_chave, ingrediente_chave, valor_unitario ASC, data_compra DESC
)
SELECT
  r.user_id,
  r.cozinha_id,
  r.ingrediente_chave,
  r.ingrediente_base,
  r.nome_limpo,
  r.codigo_ean,
  r.ultimo_preco_unitario,
  r.ultimo_mercado_nome,
  r.ultima_data_compra,
  m.menor_preco_unitario,
  m.menor_mercado_nome,
  m.menor_data_compra
FROM mais_recente r
JOIN menor_historico m
  ON m.escopo_chave = r.escopo_chave
 AND m.ingrediente_chave = r.ingrediente_chave;

REVOKE ALL ON public.vw_consulta_modo_prateleira FROM PUBLIC, anon;
GRANT SELECT ON public.vw_consulta_modo_prateleira TO authenticated, service_role;
