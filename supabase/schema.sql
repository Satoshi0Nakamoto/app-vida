-- ============================================================================
-- APP VIDA — Schema Oficial Blindado v2.1 (Supabase Postgres 17 + Hardening)
-- Configure as chaves apenas em Variáveis de Ambiente / GitHub Secrets.
-- ============================================================================

CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC;
GRANT USAGE ON SCHEMA private TO anon, authenticated, service_role, postgres;

CREATE TABLE IF NOT EXISTS private.user_roles (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('admin')),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE private.user_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.user_roles FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.user_roles FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE private.user_roles TO service_role, postgres;

CREATE TABLE IF NOT EXISTS private.app_config (
  chave text PRIMARY KEY,
  valor text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE private.app_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.app_config FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.app_config FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE private.app_config TO service_role, postgres;

CREATE TABLE IF NOT EXISTS private.signup_rate_limits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ip_hash text NOT NULL,
  email_canonico_hash text NOT NULL,
  acao text NOT NULL CHECK (acao IN ('signup', 'magic_link')),
  bloqueado boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE private.signup_rate_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.signup_rate_limits FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.signup_rate_limits FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE private.signup_rate_limits TO service_role, postgres;
CREATE INDEX IF NOT EXISTS idx_signup_rate_limits_ip_created
  ON private.signup_rate_limits (ip_hash, created_at DESC);

CREATE TABLE IF NOT EXISTS private.identidades_canonicas (
  email_canonico_hash text PRIMARY KEY,
  first_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  contas_criadas_count integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE private.identidades_canonicas ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.identidades_canonicas FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.identidades_canonicas FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE private.identidades_canonicas TO service_role, postgres;
CREATE INDEX IF NOT EXISTS idx_identidades_canonicas_first_user_id
  ON private.identidades_canonicas (first_user_id);

CREATE TABLE IF NOT EXISTS private.trials_por_email (
  email_norm_hash text PRIMARY KEY,
  trial_started_at timestamptz NOT NULL DEFAULT now(),
  trial_ends_at timestamptz NOT NULL DEFAULT (now() + interval '30 days'),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE private.trials_por_email ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.trials_por_email FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.trials_por_email FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE private.trials_por_email TO service_role, postgres;

CREATE OR REPLACE FUNCTION private.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM private.user_roles ur
    WHERE ur.user_id = (SELECT auth.uid())
      AND ur.role = 'admin'
  );
$$;
REVOKE ALL ON FUNCTION private.is_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.is_admin() TO authenticated, service_role, postgres;

CREATE TABLE IF NOT EXISTS public.produtos_referencia (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nome_padrao text NOT NULL UNIQUE,
  sinonimos text[] NOT NULL DEFAULT '{}',
  categoria text NOT NULL DEFAULT 'Mercearia',
  unidade_padrao text NOT NULL DEFAULT 'un',
  local_padrao text NOT NULL DEFAULT 'geladeira' CHECK (local_padrao IN ('geladeira', 'freezer', 'armario', 'fruteira')),
  dias_fora_geladeira integer NOT NULL DEFAULT 7,
  dias_na_geladeira integer NOT NULL DEFAULT 7,
  dias_freezer integer NOT NULL DEFAULT 60,
  dias_apos_aberto integer NOT NULL DEFAULT 4,
  peso_medio_gramas numeric(10,2),
  preco_medio_brl numeric(10,2) NOT NULL DEFAULT 8.50 CHECK (preco_medio_brl >= 0),
  codigo_ean text,
  dica_conservacao text,
  icone text NOT NULL DEFAULT '🥗',
  frequente boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.perfis_usuarios (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email text,
  nome text NOT NULL DEFAULT 'Chef',
  avatar_url text,
  plano text NOT NULL DEFAULT 'pro' CHECK (plano IN ('free', 'pro')),
  assinatura_status text NOT NULL DEFAULT 'trialing' CHECK (assinatura_status IN ('ativo', 'inativo', 'trialing', 'cancelado', 'inadimplente')),
  ciclo_plano text DEFAULT 'anual' CHECK (ciclo_plano IN ('mensal', 'anual')),
  stripe_customer_id text,
  stripe_subscription_id text,
  data_renovacao timestamptz,
  trial_started_at timestamptz,
  trial_ends_at timestamptz,
  receitas_criadas_count integer NOT NULL DEFAULT 0,
  notas_lidas_mes integer NOT NULL DEFAULT 0 CHECK (notas_lidas_mes >= 0),
  receitas_bonus_indique integer NOT NULL DEFAULT 0,
  itens_salvos_count integer NOT NULL DEFAULT 0,
  itens_descartados_count integer NOT NULL DEFAULT 0,
  valor_economizado_brl numeric(10,2) NOT NULL DEFAULT 0,
  pessoas_na_casa integer NOT NULL DEFAULT 2,
  restricoes_alimentares text[] NOT NULL DEFAULT '{}',
  telegram_chat_id text,
  telegram_username text,
  telegram_link_token text NOT NULL UNIQUE DEFAULT encode(extensions.gen_random_bytes(18), 'hex'),
  alertas_ativos boolean NOT NULL DEFAULT true,
  codigo_indicacao text,
  casa_compartilhada_codigo text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_perfis_nome_seguro CHECK (
    char_length(btrim(nome)) BETWEEN 1 AND 80
    AND nome !~ '[<>]'
    AND nome !~* '(javascript:|vbscript:|data:text/html|onerror\s*=|onload\s*=)'
  ),
  CONSTRAINT chk_perfis_avatar_url_segura CHECK (
    avatar_url IS NULL
    OR (
      char_length(avatar_url) <= 500
      AND avatar_url ~ '^https://([a-z0-9-]+\.supabase\.co/storage/v1/object/public/avatars/|lh[0-9]*\.googleusercontent\.com/)'
      AND avatar_url !~* '(\.svg|\.html?|\.exe|\.js|\.php|\.bat|\.cmd|javascript:|data:)($|\?)'
      AND avatar_url !~ '[<>"'']'
    )
  ),
  CONSTRAINT chk_perfis_limites_numericos CHECK (
    receitas_criadas_count >= 0
    AND receitas_bonus_indique >= 0
    AND itens_salvos_count >= 0
    AND itens_descartados_count >= 0
    AND valor_economizado_brl >= 0 AND valor_economizado_brl <= 1000000
    AND pessoas_na_casa BETWEEN 1 AND 20
  )
);

CREATE TABLE IF NOT EXISTS public.estoque_itens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  produto_referencia_id uuid REFERENCES public.produtos_referencia(id) ON DELETE SET NULL,
  nome_exibicao text NOT NULL,
  categoria text NOT NULL DEFAULT 'Outros',
  quantidade numeric(10,2) NOT NULL DEFAULT 1,
  unidade_medida text NOT NULL DEFAULT 'un',
  local_armazenamento text NOT NULL DEFAULT 'geladeira' CHECK (local_armazenamento IN ('geladeira', 'freezer', 'armario', 'fruteira')),
  data_validade date NOT NULL,
  aberto_em date,
  medidor_nome text,
  medidor_gramas numeric(10,2),
  valor_estimado_brl numeric(10,2) NOT NULL DEFAULT 8.00,
  status text NOT NULL DEFAULT 'disponivel' CHECK (status IN ('disponivel', 'consumido', 'descartado')),
  ultimo_checkin_em timestamptz DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_estoque_texto_e_valores CHECK (
    char_length(btrim(nome_exibicao)) BETWEEN 1 AND 100
    AND nome_exibicao !~ '[<>]'
    AND (medidor_nome IS NULL OR (char_length(medidor_nome) <= 60 AND medidor_nome !~ '[<>]'))
    AND quantidade >= 0 AND quantidade <= 100000
    AND (medidor_gramas IS NULL OR (medidor_gramas > 0 AND medidor_gramas <= 50000))
    AND valor_estimado_brl >= 0 AND valor_estimado_brl <= 50000
  )
);

CREATE TABLE IF NOT EXISTS public.receitas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  nome text NOT NULL,
  modo_preparo text NOT NULL,
  tempo_minutos integer NOT NULL DEFAULT 20,
  rendimento_porcoes integer NOT NULL DEFAULT 2,
  dica_anti_desperdicio text,
  origem text NOT NULL DEFAULT 'manual' CHECK (origem IN ('manual', 'voz_ia', 'link_importado', 'comunidade', 'patrocinada')),
  publica boolean NOT NULL DEFAULT false,
  patrocinador_marca text,
  patrocinador_badge text,
  patrocinador_ativo boolean NOT NULL DEFAULT false,
  hash_cache text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_receitas_texto_e_valores CHECK (
    char_length(btrim(nome)) BETWEEN 1 AND 140
    AND nome !~ '[<>]'
    AND char_length(btrim(modo_preparo)) BETWEEN 1 AND 8000
    AND modo_preparo !~* '(<script|</script|javascript:|onerror\s*=|onload\s*=|<iframe|<svg|<object)'
    AND (dica_anti_desperdicio IS NULL OR (char_length(dica_anti_desperdicio) <= 600 AND dica_anti_desperdicio !~ '[<>]'))
    AND tempo_minutos BETWEEN 1 AND 1440
    AND rendimento_porcoes BETWEEN 1 AND 100
  )
);

CREATE TABLE IF NOT EXISTS public.receita_ingredientes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  receita_id uuid NOT NULL REFERENCES public.receitas(id) ON DELETE CASCADE,
  produto_referencia_id uuid REFERENCES public.produtos_referencia(id) ON DELETE SET NULL,
  nome_ingrediente text NOT NULL,
  quantidade numeric(10,2) NOT NULL DEFAULT 1,
  unidade_medida text NOT NULL DEFAULT 'un',
  CONSTRAINT chk_receita_ing_seguro CHECK (
    char_length(btrim(nome_ingrediente)) BETWEEN 1 AND 100
    AND nome_ingrediente !~ '[<>]'
    AND quantidade > 0 AND quantidade <= 100000
  )
);

CREATE TABLE IF NOT EXISTS public.lista_compras (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  produto_referencia_id uuid REFERENCES public.produtos_referencia(id) ON DELETE SET NULL,
  nome_item text NOT NULL,
  quantidade numeric(10,2) NOT NULL DEFAULT 1,
  unidade_medida text NOT NULL DEFAULT 'un',
  comprado boolean NOT NULL DEFAULT false,
  origem_receita_nome text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_lista_compras_segura CHECK (
    char_length(btrim(nome_item)) BETWEEN 1 AND 100
    AND nome_item !~ '[<>]'
    AND (origem_receita_nome IS NULL OR (char_length(origem_receita_nome) <= 140 AND origem_receita_nome !~ '[<>]'))
    AND quantidade > 0 AND quantidade <= 100000
  )
);

CREATE TABLE IF NOT EXISTS public.security_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  evento text NOT NULL CHECK (char_length(evento) BETWEEN 2 AND 80 AND evento !~ '[<>]'),
  detalhe text CHECK (detalhe IS NULL OR (char_length(detalhe) <= 500 AND detalhe !~ '[<>]')),
  rota text CHECK (rota IS NULL OR (char_length(rota) <= 200 AND rota !~ '[<>]')),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Tabela de Denúncias de Conteúdo / IA (Política Google Play Generative AI & UGC)
CREATE TABLE IF NOT EXISTS public.denuncias_conteudo (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  receita_id uuid REFERENCES public.receitas(id) ON DELETE SET NULL,
  receita_nome text NOT NULL CHECK (char_length(btrim(receita_nome)) BETWEEN 1 AND 160 AND receita_nome !~ '[<>]'),
  motivo text NOT NULL CHECK (char_length(btrim(motivo)) BETWEEN 3 AND 400 AND motivo !~ '[<>]'),
  origem_conteudo text NOT NULL DEFAULT 'voz_ia' CHECK (origem_conteudo IN ('manual', 'voz_ia', 'link_importado', 'comunidade', 'patrocinada')),
  status text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'analisado', 'removido')),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- RLS Obrigatório e Forçado em todas as tabelas
ALTER TABLE public.produtos_referencia ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.produtos_referencia FORCE ROW LEVEL SECURITY;
ALTER TABLE public.perfis_usuarios ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.perfis_usuarios FORCE ROW LEVEL SECURITY;
ALTER TABLE public.estoque_itens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.estoque_itens FORCE ROW LEVEL SECURITY;
ALTER TABLE public.receitas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.receitas FORCE ROW LEVEL SECURITY;
ALTER TABLE public.receita_ingredientes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.receita_ingredientes FORCE ROW LEVEL SECURITY;
ALTER TABLE public.lista_compras ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lista_compras FORCE ROW LEVEL SECURITY;
ALTER TABLE public.security_audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.security_audit_logs FORCE ROW LEVEL SECURITY;
ALTER TABLE public.denuncias_conteudo ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.denuncias_conteudo FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS denuncias_insert_own ON public.denuncias_conteudo;
CREATE POLICY denuncias_insert_own
  ON public.denuncias_conteudo
  FOR INSERT
  TO authenticated
  WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS denuncias_select_own ON public.denuncias_conteudo;
CREATE POLICY denuncias_select_own
  ON public.denuncias_conteudo
  FOR SELECT
  TO authenticated
  USING ((SELECT auth.uid()) = user_id);

-- Triggers Anti-Escalonamento, Anti-Fraude de Pagamento e Anti-XSS
CREATE OR REPLACE FUNCTION private.enforce_perfis_security()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  NEW.nome := btrim(regexp_replace(COALESCE(NEW.nome, 'Chef'), '[\x00-\x1F\x7F]', '', 'g'));
  IF NEW.nome ~ '[<>]' OR NEW.nome ~* '(<script|javascript:|onerror\s*=|onload\s*=)' THEN
    RAISE EXCEPTION 'Conteúdo bloqueado por política anti-XSS.' USING ERRCODE = '22023';
  END IF;

  IF CURRENT_USER IN ('anon', 'authenticated') THEN
    IF TG_OP = 'INSERT' THEN
      NEW.id := (SELECT auth.uid());
      NEW.email := lower(btrim(COALESCE(NULLIF(btrim(COALESCE((SELECT auth.jwt() ->> 'email'), '')), ''), COALESCE(NEW.email, ''))));
      NEW.plano := 'pro';
      NEW.assinatura_status := 'trialing';
      NEW.ciclo_plano := 'anual';
      NEW.stripe_customer_id := NULL;
      NEW.stripe_subscription_id := NULL;
      NEW.data_renovacao := NULL;
      NEW.trial_started_at := COALESCE(NEW.trial_started_at, now());
      NEW.trial_ends_at := COALESCE(NEW.trial_ends_at, now() + interval '30 days');
      NEW.receitas_criadas_count := 0;
      NEW.notas_lidas_mes := 0;
      NEW.receitas_bonus_indique := 0;
      NEW.itens_salvos_count := 0;
      NEW.itens_descartados_count := 0;
      NEW.valor_economizado_brl := 0;
      NEW.telegram_link_token := encode(extensions.gen_random_bytes(18), 'hex');
    ELSIF TG_OP = 'UPDATE' THEN
      IF NEW.id IS DISTINCT FROM OLD.id THEN
        RAISE EXCEPTION 'Operação bloqueada: identificador do usuário é imutável.' USING ERRCODE = '42501';
      END IF;

      IF OLD.email IS NOT NULL AND NEW.email IS DISTINCT FROM OLD.email THEN
        RAISE EXCEPTION 'Operação bloqueada: o e-mail vinculado à identidade autenticada não pode ser adulterado diretamente.' USING ERRCODE = '42501';
      END IF;

      IF NEW.plano IS DISTINCT FROM OLD.plano
         OR NEW.assinatura_status IS DISTINCT FROM OLD.assinatura_status
         OR NEW.ciclo_plano IS DISTINCT FROM OLD.ciclo_plano
         OR NEW.stripe_customer_id IS DISTINCT FROM OLD.stripe_customer_id
         OR NEW.stripe_subscription_id IS DISTINCT FROM OLD.stripe_subscription_id
         OR NEW.data_renovacao IS DISTINCT FROM OLD.data_renovacao
         OR NEW.trial_started_at IS DISTINCT FROM OLD.trial_started_at
         OR NEW.trial_ends_at IS DISTINCT FROM OLD.trial_ends_at
         OR NEW.receitas_bonus_indique IS DISTINCT FROM OLD.receitas_bonus_indique THEN
        RAISE EXCEPTION 'Operação bloqueada: plano, período de teste e assinatura só podem ser alterados pelo servidor.' USING ERRCODE = '42501';
      END IF;

      IF NEW.receitas_criadas_count < OLD.receitas_criadas_count THEN
        RAISE EXCEPTION 'Operação bloqueada: cota vitalícia de receitas não pode ser resetada.' USING ERRCODE = '42501';
      END IF;

      IF COALESCE(NEW.notas_lidas_mes, 0) < COALESCE(OLD.notas_lidas_mes, 0) THEN
        RAISE EXCEPTION 'Operação bloqueada: contador de notas fiscais do mês não pode ser reduzido pelo cliente.' USING ERRCODE = '42501';
      END IF;

      IF (NEW.valor_economizado_brl - OLD.valor_economizado_brl) > 500 THEN
        RAISE EXCEPTION 'Operação bloqueada: variação financeira inválida.' USING ERRCODE = '22023';
      END IF;
    END IF;
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_perfis_security ON public.perfis_usuarios;
CREATE TRIGGER trg_enforce_perfis_security
  BEFORE INSERT OR UPDATE ON public.perfis_usuarios
  FOR EACH ROW
  EXECUTE FUNCTION private.enforce_perfis_security();

CREATE OR REPLACE FUNCTION private.enforce_receitas_security()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF CURRENT_USER IN ('anon', 'authenticated') AND NOT (SELECT private.is_admin()) THEN
    NEW.user_id := (SELECT auth.uid());
    NEW.publica := false;
    NEW.patrocinador_ativo := false;
    NEW.patrocinador_marca := NULL;
    NEW.patrocinador_badge := NULL;
    IF NEW.origem IN ('patrocinada', 'comunidade') THEN
      RAISE EXCEPTION 'Operação bloqueada: apenas administradores podem publicar receitas oficiais ou patrocinadas.' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_receitas_security ON public.receitas;
CREATE TRIGGER trg_enforce_receitas_security
  BEFORE INSERT OR UPDATE ON public.receitas
  FOR EACH ROW
  EXECUTE FUNCTION private.enforce_receitas_security();

CREATE OR REPLACE FUNCTION public.regenerar_token_seguranca(desvincular_telegram boolean DEFAULT false)
RETURNS text
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  novo_token text;
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN
    RAISE EXCEPTION 'Não autenticado.' USING ERRCODE = '42501';
  END IF;

  novo_token := encode(extensions.gen_random_bytes(18), 'hex');

  UPDATE public.perfis_usuarios
  SET
    telegram_link_token = novo_token,
    telegram_chat_id = CASE WHEN desvincular_telegram THEN NULL ELSE telegram_chat_id END,
    telegram_username = CASE WHEN desvincular_telegram THEN NULL ELSE telegram_username END
  WHERE id = (SELECT auth.uid());

  RETURN novo_token;
END;
$$;

-- Índices para RLS de alta performance
CREATE INDEX IF NOT EXISTS idx_estoque_itens_user_id ON public.estoque_itens (user_id);
CREATE INDEX IF NOT EXISTS idx_receitas_user_id ON public.receitas (user_id);
CREATE INDEX IF NOT EXISTS idx_receita_ingredientes_receita_id ON public.receita_ingredientes (receita_id);
CREATE INDEX IF NOT EXISTS idx_lista_compras_user_id ON public.lista_compras (user_id);
CREATE INDEX IF NOT EXISTS idx_perfis_telegram_token ON public.perfis_usuarios (telegram_link_token);
CREATE INDEX IF NOT EXISTS idx_security_audit_logs_user_id ON public.security_audit_logs (user_id);
CREATE INDEX IF NOT EXISTS idx_denuncias_conteudo_user_id ON public.denuncias_conteudo (user_id);
CREATE INDEX IF NOT EXISTS idx_denuncias_conteudo_receita_id ON public.denuncias_conteudo (receita_id);

-- Funções RPC exclusivas para service_role (acesso seguro ao schema private sem expô-lo no PostgREST)
CREATE OR REPLACE FUNCTION public.service_precheck_signup(
  p_ip_hash text,
  p_email text,
  p_modo text DEFAULT 'signup',
  p_honeypot text DEFAULT '',
  p_tempo_ms integer DEFAULT 5000
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_acao text := CASE WHEN p_modo = 'magic' THEN 'magic_link' ELSE 'signup' END;
  v_limpo text := lower(btrim(COALESCE(p_email, '')));
  v_local text;
  v_canonico text;
  v_email_hash text;
  v_tentativas_15m integer := 0;
  v_cadastros_24h integer := 0;
  v_clone_existe boolean := false;
BEGIN
  IF CURRENT_USER NOT IN ('service_role', 'postgres', 'supabase_admin')
     AND COALESCE(current_setting('request.jwt.claim.role', true), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Acesso restrito ao servidor.' USING ERRCODE = '42501';
  END IF;

  IF btrim(COALESCE(p_honeypot, '')) <> '' OR COALESCE(p_tempo_ms, 0) < 600 THEN
    INSERT INTO private.signup_rate_limits (ip_hash, email_canonico_hash, acao, bloqueado)
    VALUES (COALESCE(NULLIF(p_ip_hash, ''), 'unknown'), 'bot-trap', v_acao, true);

    INSERT INTO public.security_audit_logs (evento, detalhe, rota)
    VALUES (
      'BLOQUEIO_BOT_CADASTRO_AUTOMATIZADO',
      CASE
        WHEN btrim(COALESCE(p_honeypot, '')) <> '' THEN 'Robo preencheu campo oculto honeypot.'
        ELSE 'Submissao automatizada rapida demais (' || COALESCE(p_tempo_ms, 0)::text || 'ms).'
      END,
      '/auth'
    );

    RETURN jsonb_build_object(
      'permitido', false,
      'status_http', 429,
      'erro', 'Atividade automatizada detectada e bloqueada pelo escudo anti-bot.'
    );
  END IF;

  IF char_length(v_limpo) > 120 OR v_limpo !~ '^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,24}$' THEN
    RETURN jsonb_build_object(
      'permitido', false,
      'status_http', 422,
      'erro', 'Informe um endereço de e-mail válido.'
    );
  END IF;

  IF private.eh_email_descartavel_ou_falso(v_limpo) THEN
    RETURN jsonb_build_object(
      'permitido', false,
      'status_http', 422,
      'erro', 'E-mails temporários ou descartáveis são bloqueados por segurança. Use seu e-mail pessoal real.'
    );
  END IF;

  v_local := split_part(v_limpo, '@', 1);
  IF position('+' IN v_local) > 0 THEN
    RETURN jsonb_build_object(
      'permitido', false,
      'status_http', 422,
      'erro', 'Aliases com sinal + não são permitidos para evitar criação de contas múltiplas.'
    );
  END IF;

  v_canonico := private.normalizar_email_canonico(v_limpo);
  v_email_hash := encode(extensions.digest(v_canonico, 'sha256'), 'hex');

  SELECT count(*) INTO v_tentativas_15m
  FROM private.signup_rate_limits
  WHERE ip_hash = p_ip_hash
    AND created_at >= (now() - interval '15 minutes');

  SELECT count(*) INTO v_cadastros_24h
  FROM private.signup_rate_limits
  WHERE ip_hash = p_ip_hash
    AND acao = 'signup'
    AND created_at >= (now() - interval '24 hours');

  IF v_tentativas_15m >= 8 OR (v_acao = 'signup' AND v_cadastros_24h >= 6) THEN
    INSERT INTO public.security_audit_logs (evento, detalhe, rota)
    VALUES (
      'BLOQUEIO_CRIACAO_MASSA_CONTAS_FALSAS',
      'Limite de tentativas por IP atingido (15m: ' || v_tentativas_15m || ', 24h: ' || v_cadastros_24h || ').',
      '/auth'
    );

    RETURN jsonb_build_object(
      'permitido', false,
      'status_http', 429,
      'erro', 'Limite de segurança atingido nesta rede. Aguarde alguns minutos ou entre com sua senha.'
    );
  END IF;

  IF v_acao = 'signup' THEN
    SELECT EXISTS (
      SELECT 1
      FROM private.identidades_canonicas ic
      WHERE ic.email_canonico_hash = v_email_hash
    ) INTO v_clone_existe;

    IF v_clone_existe THEN
      INSERT INTO public.security_audit_logs (evento, detalhe, rota)
      VALUES (
        'BLOQUEIO_CONTA_CLONE_EMAIL_CANONICO',
        'Tentativa de novo cadastro com caixa de e-mail canonica ja existente.',
        '/cadastro'
      );

      RETURN jsonb_build_object(
        'permitido', false,
        'status_http', 409,
        'erro', 'Já existe uma conta vinculada a este Gmail/e-mail. Use a aba "Com Senha" ou "Esqueci / Definir Senha" para entrar!'
      );
    END IF;
  END IF;

  INSERT INTO private.signup_rate_limits (ip_hash, email_canonico_hash, acao, bloqueado)
  VALUES (COALESCE(NULLIF(p_ip_hash, ''), 'unknown'), v_email_hash, v_acao, false);

  RETURN jsonb_build_object('permitido', true, 'status_http', 200);
END;
$$;

CREATE OR REPLACE FUNCTION public.service_check_admin(p_user_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF CURRENT_USER NOT IN ('service_role', 'postgres', 'supabase_admin')
     AND COALESCE(current_setting('request.jwt.claim.role', true), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Acesso restrito ao servidor.' USING ERRCODE = '42501';
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM private.user_roles ur
    WHERE ur.user_id = p_user_id
      AND ur.role = 'admin'
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.service_get_app_config(p_chave text)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_valor text;
BEGIN
  IF CURRENT_USER NOT IN ('service_role', 'postgres', 'supabase_admin')
     AND COALESCE(current_setting('request.jwt.claim.role', true), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Acesso restrito ao servidor.' USING ERRCODE = '42501';
  END IF;

  SELECT ac.valor INTO v_valor
  FROM private.app_config ac
  WHERE ac.chave = p_chave;

  RETURN v_valor;
END;
$$;

CREATE OR REPLACE FUNCTION public.service_delete_canonical_identity(p_user_id uuid, p_email text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_canonico text;
  v_hash text;
BEGIN
  IF CURRENT_USER NOT IN ('service_role', 'postgres', 'supabase_admin')
     AND COALESCE(current_setting('request.jwt.claim.role', true), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Acesso restrito ao servidor.' USING ERRCODE = '42501';
  END IF;

  IF p_email IS NOT NULL AND btrim(p_email) <> '' THEN
    v_canonico := private.normalizar_email_canonico(p_email);
    v_hash := encode(extensions.digest(v_canonico, 'sha256'), 'hex');
    DELETE FROM private.identidades_canonicas
    WHERE email_canonico_hash = v_hash
      AND first_user_id = p_user_id;
  END IF;
END;
$$;

-- Permissões Least Privilege Data API
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT SELECT ON public.produtos_referencia TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.perfis_usuarios TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.estoque_itens, public.receitas, public.receita_ingredientes, public.lista_compras TO authenticated;
GRANT SELECT, INSERT ON public.security_audit_logs, public.denuncias_conteudo TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO service_role;
REVOKE ALL ON FUNCTION public.regenerar_token_seguranca(boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.regenerar_token_seguranca(boolean) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.service_precheck_signup(text, text, text, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.service_precheck_signup(text, text, text, text, integer) TO service_role, postgres;
REVOKE ALL ON FUNCTION public.service_check_admin(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.service_check_admin(uuid) TO service_role, postgres;
REVOKE ALL ON FUNCTION public.service_get_app_config(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.service_get_app_config(text) TO service_role, postgres;
REVOKE ALL ON FUNCTION public.service_delete_canonical_identity(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.service_delete_canonical_identity(uuid, text) TO service_role, postgres;
