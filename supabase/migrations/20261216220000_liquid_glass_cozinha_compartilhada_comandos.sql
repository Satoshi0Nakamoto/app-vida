-- ============================================================================
-- MIGRATION UNIFICADA:
-- 1. Estados de Estoque (unidades_abertas, peso_restante_aberto_g, monitorar_falta)
-- 2. Macros Diários (registros_consumo) & Desfazer Comandos (comandos_estoque_historico)
-- 3. Cozinha Compartilhada Estilo Google Drive (cozinhas, cozinha_membros, cozinha_convites, cozinha_atividades)
-- 4. RLS Real (Visualizador = somente SELECT; Editor/Dono = INSERT/UPDATE/DELETE) + Supabase Realtime
-- ============================================================================

-- 1. Tabelas Principais de Cozinha Compartilhada
CREATE TABLE IF NOT EXISTS public.cozinhas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nome text NOT NULL DEFAULT 'Casa da Família'
    CHECK (char_length(btrim(nome)) BETWEEN 1 AND 80 AND nome !~ '[<>]'),
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_cozinhas_owner_id ON public.cozinhas (owner_id);

CREATE TABLE IF NOT EXISTS public.cozinha_membros (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cozinha_id uuid NOT NULL REFERENCES public.cozinhas(id) ON DELETE CASCADE,
  user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  email_convidado text
    CHECK (email_convidado IS NULL OR (char_length(btrim(email_convidado)) BETWEEN 3 AND 254 AND email_convidado !~ '[<>]')),
  nome_membro text
    CHECK (nome_membro IS NULL OR (char_length(btrim(nome_membro)) <= 80 AND nome_membro !~ '[<>]')),
  papel text NOT NULL DEFAULT 'visualizador'
    CHECK (papel IN ('dono', 'editor', 'visualizador')),
  status text NOT NULL DEFAULT 'ativo'
    CHECK (status IN ('ativo', 'pendente')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_cozinha_membros_user
  ON public.cozinha_membros (cozinha_id, user_id)
  WHERE user_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_cozinha_membros_email
  ON public.cozinha_membros (cozinha_id, lower(btrim(email_convidado)))
  WHERE email_convidado IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_cozinha_membros_user_status
  ON public.cozinha_membros (user_id, status);

CREATE TABLE IF NOT EXISTS public.cozinha_convites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token text NOT NULL UNIQUE DEFAULT encode(extensions.gen_random_bytes(18), 'hex')
    CHECK (char_length(token) BETWEEN 16 AND 128 AND token !~ '[^a-zA-Z0-9_-]'),
  cozinha_id uuid NOT NULL REFERENCES public.cozinhas(id) ON DELETE CASCADE,
  papel text NOT NULL DEFAULT 'visualizador'
    CHECK (papel IN ('editor', 'visualizador')),
  ativo boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (cozinha_id)
);

CREATE TABLE IF NOT EXISTS public.cozinha_atividades (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cozinha_id uuid NOT NULL REFERENCES public.cozinhas(id) ON DELETE CASCADE,
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  autor_nome text NOT NULL DEFAULT 'Morador'
    CHECK (char_length(btrim(autor_nome)) BETWEEN 1 AND 80 AND autor_nome !~ '[<>]'),
  resumo text NOT NULL
    CHECK (char_length(btrim(resumo)) BETWEEN 1 AND 300 AND resumo !~ '[<>]'),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_cozinha_atividades_cozinha_created
  ON public.cozinha_atividades (cozinha_id, created_at DESC);

-- 2. Extensão de public.estoque_itens (Estados: Em Uso, Parcial, Em Falta + cozinha_id)
ALTER TABLE public.estoque_itens
  ADD COLUMN IF NOT EXISTS unidades_abertas integer NOT NULL DEFAULT 0
    CHECK (unidades_abertas >= 0 AND unidades_abertas <= 100000),
  ADD COLUMN IF NOT EXISTS peso_restante_aberto_g numeric(10,2)
    CHECK (peso_restante_aberto_g IS NULL OR (peso_restante_aberto_g >= 0 AND peso_restante_aberto_g <= 100000)),
  ADD COLUMN IF NOT EXISTS monitorar_falta boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS cozinha_id uuid REFERENCES public.cozinhas(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_estoque_itens_cozinha_id
  ON public.estoque_itens (cozinha_id, status);

CREATE INDEX IF NOT EXISTS idx_estoque_itens_em_falta
  ON public.estoque_itens (cozinha_id, monitorar_falta)
  WHERE monitorar_falta = true;

-- Vincula cozinha_id também em notas_fiscais, nota_fiscal_itens e lista_compras
ALTER TABLE public.notas_fiscais
  ADD COLUMN IF NOT EXISTS cozinha_id uuid REFERENCES public.cozinhas(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_notas_fiscais_cozinha_id
  ON public.notas_fiscais (cozinha_id, data_compra DESC);

ALTER TABLE public.nota_fiscal_itens
  ADD COLUMN IF NOT EXISTS cozinha_id uuid REFERENCES public.cozinhas(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_nota_fiscal_itens_cozinha_id
  ON public.nota_fiscal_itens (cozinha_id, data_compra DESC);

ALTER TABLE public.lista_compras
  ADD COLUMN IF NOT EXISTS cozinha_id uuid REFERENCES public.cozinhas(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_lista_compras_cozinha_id
  ON public.lista_compras (cozinha_id);

-- 3. Tabelas de Macros Diários (registros_consumo) & Histórico para Desfazer (comandos_estoque_historico)
CREATE TABLE IF NOT EXISTS public.registros_consumo (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  cozinha_id uuid REFERENCES public.cozinhas(id) ON DELETE SET NULL,
  estoque_item_id uuid REFERENCES public.estoque_itens(id) ON DELETE SET NULL,
  alimento_nome text NOT NULL
    CHECK (char_length(btrim(alimento_nome)) BETWEEN 1 AND 120 AND alimento_nome !~ '[<>]'),
  quantidade_gramas numeric(10,2) NOT NULL DEFAULT 0
    CHECK (quantidade_gramas >= 0 AND quantidade_gramas <= 50000),
  calorias_kcal numeric(10,2) NOT NULL DEFAULT 0
    CHECK (calorias_kcal >= 0 AND calorias_kcal <= 50000),
  proteinas_g numeric(10,2) NOT NULL DEFAULT 0
    CHECK (proteinas_g >= 0 AND proteinas_g <= 5000),
  origem text NOT NULL DEFAULT 'texto'
    CHECK (origem IN ('texto', 'telegram', 'manual')),
  data_consumo date NOT NULL DEFAULT CURRENT_DATE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_registros_consumo_user_data
  ON public.registros_consumo (user_id, data_consumo DESC);

CREATE TABLE IF NOT EXISTS public.comandos_estoque_historico (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  cozinha_id uuid REFERENCES public.cozinhas(id) ON DELETE CASCADE,
  texto_comando text NOT NULL
    CHECK (char_length(texto_comando) <= 600 AND texto_comando !~ '[<>]'),
  resumo text NOT NULL
    CHECK (char_length(resumo) <= 400 AND resumo !~ '[<>]'),
  snapshot_reversao jsonb NOT NULL DEFAULT '[]'::jsonb,
  desfeito boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_comandos_hist_user_created
  ON public.comandos_estoque_historico (user_id, created_at DESC);

-- 4. Backfill Automático e Idempotente de Cozinha Pessoal para Usuários Existentes
DO $$
DECLARE
  r RECORD;
  v_cozinha_id uuid;
BEGIN
  FOR r IN SELECT id, email, nome FROM public.perfis_usuarios LOOP
    SELECT id INTO v_cozinha_id
    FROM public.cozinhas
    WHERE owner_id = r.id
    ORDER BY created_at ASC
    LIMIT 1;

    IF v_cozinha_id IS NULL THEN
      INSERT INTO public.cozinhas (nome, owner_id)
      VALUES (
        'Cozinha de ' || left(COALESCE(NULLIF(btrim(r.nome), ''), 'Casa'), 40),
        r.id
      )
      RETURNING id INTO v_cozinha_id;
    END IF;

    INSERT INTO public.cozinha_membros (cozinha_id, user_id, email_convidado, nome_membro, papel, status)
    VALUES (v_cozinha_id, r.id, r.email, COALESCE(r.nome, 'Dono'), 'dono', 'ativo')
    ON CONFLICT DO NOTHING;

    INSERT INTO public.cozinha_convites (cozinha_id, papel, ativo)
    VALUES (v_cozinha_id, 'visualizador', true)
    ON CONFLICT (cozinha_id) DO NOTHING;

    UPDATE public.estoque_itens SET cozinha_id = v_cozinha_id WHERE user_id = r.id AND cozinha_id IS NULL;
    UPDATE public.notas_fiscais SET cozinha_id = v_cozinha_id WHERE user_id = r.id AND cozinha_id IS NULL;
    UPDATE public.nota_fiscal_itens SET cozinha_id = v_cozinha_id WHERE user_id = r.id AND cozinha_id IS NULL;
    UPDATE public.lista_compras SET cozinha_id = v_cozinha_id WHERE user_id = r.id AND cozinha_id IS NULL;
  END LOOP;
END;
$$;

-- 5. Funções Auxiliares de Permissão (SECURITY DEFINER sem recursão de RLS)
CREATE OR REPLACE FUNCTION public.eh_dono_cozinha(p_cozinha_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.cozinhas c
    WHERE c.id = p_cozinha_id
      AND c.owner_id = (SELECT auth.uid())
  ) OR EXISTS (
    SELECT 1
    FROM public.cozinha_membros m
    WHERE m.cozinha_id = p_cozinha_id
      AND m.user_id = (SELECT auth.uid())
      AND m.status = 'ativo'
      AND m.papel = 'dono'
  );
$$;

CREATE OR REPLACE FUNCTION public.tem_acesso_leitura_cozinha(p_cozinha_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.cozinhas c
    WHERE c.id = p_cozinha_id
      AND c.owner_id = (SELECT auth.uid())
  ) OR EXISTS (
    SELECT 1
    FROM public.cozinha_membros m
    WHERE m.cozinha_id = p_cozinha_id
      AND m.user_id = (SELECT auth.uid())
      AND m.status = 'ativo'
      AND m.papel IN ('dono', 'editor', 'visualizador')
  );
$$;

CREATE OR REPLACE FUNCTION public.tem_acesso_edicao_cozinha(p_cozinha_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.cozinhas c
    WHERE c.id = p_cozinha_id
      AND c.owner_id = (SELECT auth.uid())
  ) OR EXISTS (
    SELECT 1
    FROM public.cozinha_membros m
    WHERE m.cozinha_id = p_cozinha_id
      AND m.user_id = (SELECT auth.uid())
      AND m.status = 'ativo'
      AND m.papel IN ('dono', 'editor')
  );
$$;

REVOKE ALL ON FUNCTION public.eh_dono_cozinha(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.tem_acesso_leitura_cozinha(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.tem_acesso_edicao_cozinha(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.eh_dono_cozinha(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.tem_acesso_leitura_cozinha(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.tem_acesso_edicao_cozinha(uuid) TO authenticated, service_role;

-- Trigger para autopreencher cozinha_id padrão quando fluxos legados/n8n inserirem apenas user_id
CREATE OR REPLACE FUNCTION public.autopreencher_cozinha_padrao()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_cozinha uuid;
BEGIN
  IF NEW.cozinha_id IS NULL AND NEW.user_id IS NOT NULL THEN
    SELECT c.id INTO v_cozinha
    FROM public.cozinhas c
    WHERE c.owner_id = NEW.user_id
    ORDER BY c.created_at ASC
    LIMIT 1;

    IF v_cozinha IS NULL THEN
      INSERT INTO public.cozinhas (nome, owner_id)
      VALUES ('Casa da Família', NEW.user_id)
      RETURNING id INTO v_cozinha;

      INSERT INTO public.cozinha_membros (cozinha_id, user_id, papel, status)
      VALUES (v_cozinha, NEW.user_id, 'dono', 'ativo')
      ON CONFLICT DO NOTHING;

      INSERT INTO public.cozinha_convites (cozinha_id, papel, ativo)
      VALUES (v_cozinha, 'visualizador', true)
      ON CONFLICT (cozinha_id) DO NOTHING;
    END IF;

    NEW.cozinha_id := v_cozinha;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_autopreencher_cozinha_estoque ON public.estoque_itens;
CREATE TRIGGER trg_autopreencher_cozinha_estoque
  BEFORE INSERT ON public.estoque_itens
  FOR EACH ROW EXECUTE FUNCTION public.autopreencher_cozinha_padrao();

DROP TRIGGER IF EXISTS trg_autopreencher_cozinha_notas ON public.notas_fiscais;
CREATE TRIGGER trg_autopreencher_cozinha_notas
  BEFORE INSERT ON public.notas_fiscais
  FOR EACH ROW EXECUTE FUNCTION public.autopreencher_cozinha_padrao();

DROP TRIGGER IF EXISTS trg_autopreencher_cozinha_nota_itens ON public.nota_fiscal_itens;
CREATE TRIGGER trg_autopreencher_cozinha_nota_itens
  BEFORE INSERT ON public.nota_fiscal_itens
  FOR EACH ROW EXECUTE FUNCTION public.autopreencher_cozinha_padrao();

DROP TRIGGER IF EXISTS trg_autopreencher_cozinha_compras ON public.lista_compras;
CREATE TRIGGER trg_autopreencher_cozinha_compras
  BEFORE INSERT ON public.lista_compras
  FOR EACH ROW EXECUTE FUNCTION public.autopreencher_cozinha_padrao();

-- 6. RPCs Seguras para Inicializar Cozinha Pessoal + Aceitar Convites por E-mail ou Link
CREATE OR REPLACE FUNCTION public.inicializar_minhas_cozinhas()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_email text := lower(btrim(COALESCE((SELECT auth.jwt() ->> 'email'), '')));
  v_nome text;
  v_minha_cozinha uuid;
  v_resultado jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Não autenticado.' USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(NULLIF(btrim(nome), ''), 'Morador')
  INTO v_nome
  FROM public.perfis_usuarios
  WHERE id = v_uid;

  v_nome := COALESCE(v_nome, 'Morador');

  -- Ativa convites pendentes enviados para o e-mail autenticado deste usuário
  IF v_email <> '' THEN
    UPDATE public.cozinha_membros
    SET
      user_id = v_uid,
      nome_membro = COALESCE(nome_membro, v_nome),
      status = 'ativo'
    WHERE user_id IS NULL
      AND status = 'pendente'
      AND lower(btrim(email_convidado)) = v_email;
  END IF;

  -- Garante que o usuário possua sua própria cozinha pessoal
  SELECT id INTO v_minha_cozinha
  FROM public.cozinhas
  WHERE owner_id = v_uid
  ORDER BY created_at ASC
  LIMIT 1;

  IF v_minha_cozinha IS NULL THEN
    INSERT INTO public.cozinhas (nome, owner_id)
    VALUES ('Cozinha de ' || left(v_nome, 40), v_uid)
    RETURNING id INTO v_minha_cozinha;
  END IF;

  INSERT INTO public.cozinha_membros (cozinha_id, user_id, email_convidado, nome_membro, papel, status)
  VALUES (v_minha_cozinha, v_uid, NULLIF(v_email, ''), v_nome, 'dono', 'ativo')
  ON CONFLICT (cozinha_id, user_id) WHERE user_id IS NOT NULL
  DO UPDATE SET status = 'ativo', nome_membro = EXCLUDED.nome_membro;

  INSERT INTO public.cozinha_convites (cozinha_id, papel, ativo)
  VALUES (v_minha_cozinha, 'visualizador', true)
  ON CONFLICT (cozinha_id) DO NOTHING;

  UPDATE public.estoque_itens SET cozinha_id = v_minha_cozinha WHERE user_id = v_uid AND cozinha_id IS NULL;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', c.id,
        'nome', c.nome,
        'owner_id', c.owner_id,
        'papel', m.papel
      )
      ORDER BY (m.papel = 'dono') DESC, c.created_at ASC
    ),
    '[]'::jsonb
  )
  INTO v_resultado
  FROM public.cozinha_membros m
  JOIN public.cozinhas c ON c.id = m.cozinha_id
  WHERE m.user_id = v_uid
    AND m.status = 'ativo';

  RETURN v_resultado;
END;
$$;

CREATE OR REPLACE FUNCTION public.aceitar_convite_cozinha(p_token text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_email text := lower(btrim(COALESCE((SELECT auth.jwt() ->> 'email'), '')));
  v_nome text;
  v_convite RECORD;
  v_cozinha RECORD;
  v_papel_atual text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Faça login para aceitar o convite da cozinha.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_convite
  FROM public.cozinha_convites
  WHERE token = btrim(COALESCE(p_token, ''))
    AND ativo = true
  LIMIT 1;

  IF v_convite IS NULL THEN
    RAISE EXCEPTION 'Este link de convite foi desativado ou não existe.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_cozinha
  FROM public.cozinhas
  WHERE id = v_convite.cozinha_id;

  IF v_cozinha IS NULL THEN
    RAISE EXCEPTION 'Cozinha não encontrada.' USING ERRCODE = '22023';
  END IF;

  IF v_cozinha.owner_id = v_uid THEN
    RETURN jsonb_build_object(
      'cozinha_id', v_cozinha.id,
      'nome', v_cozinha.nome,
      'papel', 'dono'
    );
  END IF;

  SELECT COALESCE(NULLIF(btrim(nome), ''), 'Morador')
  INTO v_nome
  FROM public.perfis_usuarios
  WHERE id = v_uid;
  v_nome := COALESCE(v_nome, 'Morador');

  SELECT papel INTO v_papel_atual
  FROM public.cozinha_membros
  WHERE cozinha_id = v_cozinha.id
    AND user_id = v_uid;

  -- Nunca rebaixa um editor já existente caso ele abra um link de visualizador
  IF v_papel_atual = 'dono' OR (v_papel_atual = 'editor' AND v_convite.papel = 'visualizador') THEN
    RETURN jsonb_build_object(
      'cozinha_id', v_cozinha.id,
      'nome', v_cozinha.nome,
      'papel', v_papel_atual
    );
  END IF;

  INSERT INTO public.cozinha_membros (cozinha_id, user_id, email_convidado, nome_membro, papel, status)
  VALUES (v_cozinha.id, v_uid, NULLIF(v_email, ''), v_nome, v_convite.papel, 'ativo')
  ON CONFLICT (cozinha_id, user_id) WHERE user_id IS NOT NULL
  DO UPDATE SET
    papel = EXCLUDED.papel,
    status = 'ativo',
    nome_membro = EXCLUDED.nome_membro;

  INSERT INTO public.cozinha_atividades (cozinha_id, user_id, autor_nome, resumo)
  VALUES (
    v_cozinha.id,
    v_uid,
    v_nome,
    v_nome || ' entrou na cozinha (' || CASE WHEN v_convite.papel = 'editor' THEN 'Pode editar' ELSE 'Pode ver' END || ')'
  );

  RETURN jsonb_build_object(
    'cozinha_id', v_cozinha.id,
    'nome', v_cozinha.nome,
    'papel', v_convite.papel
  );
END;
$$;

REVOKE ALL ON FUNCTION public.inicializar_minhas_cozinhas() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.aceitar_convite_cozinha(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inicializar_minhas_cozinhas() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.aceitar_convite_cozinha(text) TO authenticated, service_role;

-- 7. RLS Obrigatório + Forçado nas Novas Tabelas (Zero Acesso para Anon!)
ALTER TABLE public.cozinhas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cozinhas FORCE ROW LEVEL SECURITY;

ALTER TABLE public.cozinha_membros ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cozinha_membros FORCE ROW LEVEL SECURITY;

ALTER TABLE public.cozinha_convites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cozinha_convites FORCE ROW LEVEL SECURITY;

ALTER TABLE public.cozinha_atividades ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cozinha_atividades FORCE ROW LEVEL SECURITY;

ALTER TABLE public.registros_consumo ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.registros_consumo FORCE ROW LEVEL SECURITY;

ALTER TABLE public.comandos_estoque_historico ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.comandos_estoque_historico FORCE ROW LEVEL SECURITY;

REVOKE ALL ON public.cozinhas FROM PUBLIC, anon;
REVOKE ALL ON public.cozinha_membros FROM PUBLIC, anon;
REVOKE ALL ON public.cozinha_convites FROM PUBLIC, anon;
REVOKE ALL ON public.cozinha_atividades FROM PUBLIC, anon;
REVOKE ALL ON public.registros_consumo FROM PUBLIC, anon;
REVOKE ALL ON public.comandos_estoque_historico FROM PUBLIC, anon;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.cozinhas TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.cozinha_membros TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.cozinha_convites TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.cozinha_atividades TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.registros_consumo TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.comandos_estoque_historico TO authenticated, service_role;

-- Políticas RLS: cozinhas
DROP POLICY IF EXISTS cozinhas_select_member ON public.cozinhas;
CREATE POLICY cozinhas_select_member ON public.cozinhas
  FOR SELECT TO authenticated
  USING (public.tem_acesso_leitura_cozinha(id));

DROP POLICY IF EXISTS cozinhas_insert_owner ON public.cozinhas;
CREATE POLICY cozinhas_insert_owner ON public.cozinhas
  FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT auth.uid()) IS NOT NULL
    AND COALESCE(((SELECT auth.jwt()) ->> 'is_anonymous')::boolean, false) = false
    AND owner_id = (SELECT auth.uid())
  );

DROP POLICY IF EXISTS cozinhas_update_owner ON public.cozinhas;
CREATE POLICY cozinhas_update_owner ON public.cozinhas
  FOR UPDATE TO authenticated
  USING (owner_id = (SELECT auth.uid()))
  WITH CHECK (owner_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS cozinhas_delete_owner ON public.cozinhas;
CREATE POLICY cozinhas_delete_owner ON public.cozinhas
  FOR DELETE TO authenticated
  USING (owner_id = (SELECT auth.uid()));

-- Políticas RLS: cozinha_membros (qualquer membro lê a lista; dono gerencia; convidado pode sair)
DROP POLICY IF EXISTS cozinha_membros_select ON public.cozinha_membros;
CREATE POLICY cozinha_membros_select ON public.cozinha_membros
  FOR SELECT TO authenticated
  USING (
    public.tem_acesso_leitura_cozinha(cozinha_id)
    OR user_id = (SELECT auth.uid())
  );

DROP POLICY IF EXISTS cozinha_membros_insert_owner ON public.cozinha_membros;
CREATE POLICY cozinha_membros_insert_owner ON public.cozinha_membros
  FOR INSERT TO authenticated
  WITH CHECK (
    COALESCE(((SELECT auth.jwt()) ->> 'is_anonymous')::boolean, false) = false
    AND public.eh_dono_cozinha(cozinha_id)
  );

DROP POLICY IF EXISTS cozinha_membros_update_owner ON public.cozinha_membros;
CREATE POLICY cozinha_membros_update_owner ON public.cozinha_membros
  FOR UPDATE TO authenticated
  USING (public.eh_dono_cozinha(cozinha_id))
  WITH CHECK (public.eh_dono_cozinha(cozinha_id));

DROP POLICY IF EXISTS cozinha_membros_delete_owner_or_self ON public.cozinha_membros;
CREATE POLICY cozinha_membros_delete_owner_or_self ON public.cozinha_membros
  FOR DELETE TO authenticated
  USING (
    public.eh_dono_cozinha(cozinha_id)
    OR (user_id = (SELECT auth.uid()) AND papel <> 'dono')
  );

-- Políticas RLS: cozinha_convites (dono/editor vê link, apenas dono altera configuração do link)
DROP POLICY IF EXISTS cozinha_convites_select ON public.cozinha_convites;
CREATE POLICY cozinha_convites_select ON public.cozinha_convites
  FOR SELECT TO authenticated
  USING (public.tem_acesso_leitura_cozinha(cozinha_id));

DROP POLICY IF EXISTS cozinha_convites_manage_owner ON public.cozinha_convites;
CREATE POLICY cozinha_convites_manage_owner ON public.cozinha_convites
  FOR ALL TO authenticated
  USING (public.eh_dono_cozinha(cozinha_id))
  WITH CHECK (public.eh_dono_cozinha(cozinha_id));

-- Políticas RLS: cozinha_atividades (todos membros veem; apenas dono/editor publicam atividade)
DROP POLICY IF EXISTS cozinha_atividades_select ON public.cozinha_atividades;
CREATE POLICY cozinha_atividades_select ON public.cozinha_atividades
  FOR SELECT TO authenticated
  USING (public.tem_acesso_leitura_cozinha(cozinha_id));

DROP POLICY IF EXISTS cozinha_atividades_insert_editor ON public.cozinha_atividades;
CREATE POLICY cozinha_atividades_insert_editor ON public.cozinha_atividades
  FOR INSERT TO authenticated
  WITH CHECK (
    COALESCE(((SELECT auth.jwt()) ->> 'is_anonymous')::boolean, false) = false
    AND public.tem_acesso_edicao_cozinha(cozinha_id)
  );

-- Políticas RLS: registros_consumo & comandos_estoque_historico
DROP POLICY IF EXISTS registros_consumo_own ON public.registros_consumo;
CREATE POLICY registros_consumo_own ON public.registros_consumo
  FOR ALL TO authenticated
  USING ((SELECT auth.uid()) = user_id)
  WITH CHECK (
    COALESCE(((SELECT auth.jwt()) ->> 'is_anonymous')::boolean, false) = false
    AND (SELECT auth.uid()) = user_id
  );

DROP POLICY IF EXISTS comandos_hist_own ON public.comandos_estoque_historico;
CREATE POLICY comandos_hist_own ON public.comandos_estoque_historico
  FOR ALL TO authenticated
  USING ((SELECT auth.uid()) = user_id)
  WITH CHECK (
    COALESCE(((SELECT auth.jwt()) ->> 'is_anonymous')::boolean, false) = false
    AND (SELECT auth.uid()) = user_id
  );

-- 8. Atualização das Políticas RLS de estoque_itens, notas_fiscais, nota_fiscal_itens e lista_compras
-- Regra estilo Google Drive:
--   SELECT -> permitido para dono, editor e visualizador ativos na cozinha_id
--   INSERT / UPDATE / DELETE -> permitido ESTRITAMENTE para dono e editor (visualizador é bloqueado no banco!)
DO $$
DECLARE
  pol RECORD;
BEGIN
  FOR pol IN
    SELECT policyname
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'estoque_itens'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.estoque_itens', pol.policyname);
  END LOOP;
END;
$$;

CREATE POLICY estoque_select_cozinha ON public.estoque_itens
  FOR SELECT TO authenticated
  USING (
    (cozinha_id IS NOT NULL AND public.tem_acesso_leitura_cozinha(cozinha_id))
    OR (cozinha_id IS NULL AND (SELECT auth.uid()) = user_id)
  );

CREATE POLICY estoque_insert_editor ON public.estoque_itens
  FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT auth.uid()) IS NOT NULL
    AND COALESCE(((SELECT auth.jwt()) ->> 'is_anonymous')::boolean, false) = false
    AND (
      (cozinha_id IS NOT NULL AND public.tem_acesso_edicao_cozinha(cozinha_id))
      OR (cozinha_id IS NULL AND (SELECT auth.uid()) = user_id)
    )
  );

CREATE POLICY estoque_update_editor ON public.estoque_itens
  FOR UPDATE TO authenticated
  USING (
    (cozinha_id IS NOT NULL AND public.tem_acesso_edicao_cozinha(cozinha_id))
    OR (cozinha_id IS NULL AND (SELECT auth.uid()) = user_id)
  )
  WITH CHECK (
    (cozinha_id IS NOT NULL AND public.tem_acesso_edicao_cozinha(cozinha_id))
    OR (cozinha_id IS NULL AND (SELECT auth.uid()) = user_id)
  );

CREATE POLICY estoque_delete_editor ON public.estoque_itens
  FOR DELETE TO authenticated
  USING (
    (cozinha_id IS NOT NULL AND public.tem_acesso_edicao_cozinha(cozinha_id))
    OR (cozinha_id IS NULL AND (SELECT auth.uid()) = user_id)
  );

-- Notas fiscais & itens da nota fiscal compartilhados na cozinha
DROP POLICY IF EXISTS notas_fiscais_select_own ON public.notas_fiscais;
DROP POLICY IF EXISTS notas_fiscais_insert_own ON public.notas_fiscais;
DROP POLICY IF EXISTS notas_fiscais_update_own ON public.notas_fiscais;
DROP POLICY IF EXISTS notas_fiscais_delete_own ON public.notas_fiscais;

CREATE POLICY notas_fiscais_select_cozinha ON public.notas_fiscais
  FOR SELECT TO authenticated
  USING (
    (cozinha_id IS NOT NULL AND public.tem_acesso_leitura_cozinha(cozinha_id))
    OR (cozinha_id IS NULL AND (SELECT auth.uid()) = user_id)
  );

CREATE POLICY notas_fiscais_insert_editor ON public.notas_fiscais
  FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT auth.uid()) IS NOT NULL
    AND COALESCE(((SELECT auth.jwt()) ->> 'is_anonymous')::boolean, false) = false
    AND (SELECT auth.uid()) = user_id
    AND (cozinha_id IS NULL OR public.tem_acesso_edicao_cozinha(cozinha_id))
  );

CREATE POLICY notas_fiscais_update_editor ON public.notas_fiscais
  FOR UPDATE TO authenticated
  USING (
    (cozinha_id IS NOT NULL AND public.tem_acesso_edicao_cozinha(cozinha_id))
    OR (cozinha_id IS NULL AND (SELECT auth.uid()) = user_id)
  )
  WITH CHECK (
    (cozinha_id IS NOT NULL AND public.tem_acesso_edicao_cozinha(cozinha_id))
    OR (cozinha_id IS NULL AND (SELECT auth.uid()) = user_id)
  );

CREATE POLICY notas_fiscais_delete_editor ON public.notas_fiscais
  FOR DELETE TO authenticated
  USING (
    (cozinha_id IS NOT NULL AND public.tem_acesso_edicao_cozinha(cozinha_id))
    OR (cozinha_id IS NULL AND (SELECT auth.uid()) = user_id)
  );

DROP POLICY IF EXISTS nota_fiscal_itens_select_own ON public.nota_fiscal_itens;
DROP POLICY IF EXISTS nota_fiscal_itens_insert_own ON public.nota_fiscal_itens;
DROP POLICY IF EXISTS nota_fiscal_itens_update_own ON public.nota_fiscal_itens;
DROP POLICY IF EXISTS nota_fiscal_itens_delete_own ON public.nota_fiscal_itens;

CREATE POLICY nota_fiscal_itens_select_cozinha ON public.nota_fiscal_itens
  FOR SELECT TO authenticated
  USING (
    (cozinha_id IS NOT NULL AND public.tem_acesso_leitura_cozinha(cozinha_id))
    OR (cozinha_id IS NULL AND (SELECT auth.uid()) = user_id)
  );

CREATE POLICY nota_fiscal_itens_insert_editor ON public.nota_fiscal_itens
  FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT auth.uid()) IS NOT NULL
    AND COALESCE(((SELECT auth.jwt()) ->> 'is_anonymous')::boolean, false) = false
    AND (SELECT auth.uid()) = user_id
    AND (cozinha_id IS NULL OR public.tem_acesso_edicao_cozinha(cozinha_id))
  );

CREATE POLICY nota_fiscal_itens_update_editor ON public.nota_fiscal_itens
  FOR UPDATE TO authenticated
  USING (
    (cozinha_id IS NOT NULL AND public.tem_acesso_edicao_cozinha(cozinha_id))
    OR (cozinha_id IS NULL AND (SELECT auth.uid()) = user_id)
  )
  WITH CHECK (
    (cozinha_id IS NOT NULL AND public.tem_acesso_edicao_cozinha(cozinha_id))
    OR (cozinha_id IS NULL AND (SELECT auth.uid()) = user_id)
  );

CREATE POLICY nota_fiscal_itens_delete_editor ON public.nota_fiscal_itens
  FOR DELETE TO authenticated
  USING (
    (cozinha_id IS NOT NULL AND public.tem_acesso_edicao_cozinha(cozinha_id))
    OR (cozinha_id IS NULL AND (SELECT auth.uid()) = user_id)
  );

-- Lista de compras compartilhada na cozinha
DO $$
DECLARE
  pol RECORD;
BEGIN
  FOR pol IN
    SELECT policyname
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'lista_compras'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.lista_compras', pol.policyname);
  END LOOP;
END;
$$;

CREATE POLICY lista_compras_select_cozinha ON public.lista_compras
  FOR SELECT TO authenticated
  USING (
    (cozinha_id IS NOT NULL AND public.tem_acesso_leitura_cozinha(cozinha_id))
    OR (cozinha_id IS NULL AND (SELECT auth.uid()) = user_id)
  );

CREATE POLICY lista_compras_insert_editor ON public.lista_compras
  FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT auth.uid()) IS NOT NULL
    AND COALESCE(((SELECT auth.jwt()) ->> 'is_anonymous')::boolean, false) = false
    AND (
      (cozinha_id IS NOT NULL AND public.tem_acesso_edicao_cozinha(cozinha_id))
      OR (cozinha_id IS NULL AND (SELECT auth.uid()) = user_id)
    )
  );

CREATE POLICY lista_compras_update_editor ON public.lista_compras
  FOR UPDATE TO authenticated
  USING (
    (cozinha_id IS NOT NULL AND public.tem_acesso_edicao_cozinha(cozinha_id))
    OR (cozinha_id IS NULL AND (SELECT auth.uid()) = user_id)
  )
  WITH CHECK (
    (cozinha_id IS NOT NULL AND public.tem_acesso_edicao_cozinha(cozinha_id))
    OR (cozinha_id IS NULL AND (SELECT auth.uid()) = user_id)
  );

CREATE POLICY lista_compras_delete_editor ON public.lista_compras
  FOR DELETE TO authenticated
  USING (
    (cozinha_id IS NOT NULL AND public.tem_acesso_edicao_cozinha(cozinha_id))
    OR (cozinha_id IS NULL AND (SELECT auth.uid()) = user_id)
  );

-- 9. Habilitar Supabase Realtime para sincronização instantânea entre moradores
ALTER TABLE public.estoque_itens REPLICA IDENTITY FULL;
ALTER TABLE public.cozinha_atividades REPLICA IDENTITY FULL;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.estoque_itens;
EXCEPTION WHEN duplicate_object THEN NULL;
END;
$$;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.cozinha_atividades;
EXCEPTION WHEN duplicate_object THEN NULL;
END;
$$;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.cozinha_membros;
EXCEPTION WHEN duplicate_object THEN NULL;
END;
$$;
