-- ============================================================================
-- MIGRATION: Trial Único de 30 Dias (1 Mês) no VIDA Pro + Hard Paywall (Sem Plano Free)
-- 1. Controle único de trial vinculado ao e-mail normalizado (lower + btrim) em private.trials_por_email
-- 2. Imutabilidade de trial_started_at e trial_ends_at (impossível resetar/reiniciar trial)
-- 3. Função public.tem_acesso_pro_ativo() + bloqueio RLS em todas as tabelas internas após expirar
-- ============================================================================

-- 1. Registro permanente de trials concedidos por e-mail normalizado (hash SHA-256 sem PII exposta)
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
DROP POLICY IF EXISTS trials_por_email_service_only ON private.trials_por_email;
CREATE POLICY trials_por_email_service_only
  ON private.trials_por_email
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

-- 2. Colunas de controle do trial de 30 dias em public.perfis_usuarios
ALTER TABLE public.perfis_usuarios
  ADD COLUMN IF NOT EXISTS trial_started_at timestamptz,
  ADD COLUMN IF NOT EXISTS trial_ends_at timestamptz;

ALTER TABLE public.perfis_usuarios
  ALTER COLUMN plano SET DEFAULT 'pro',
  ALTER COLUMN assinatura_status SET DEFAULT 'trialing';

CREATE INDEX IF NOT EXISTS idx_perfis_usuarios_email_lower
  ON public.perfis_usuarios ((lower(btrim(email))));

CREATE INDEX IF NOT EXISTS idx_perfis_usuarios_trial_ends_at
  ON public.perfis_usuarios (trial_ends_at);

-- 3. Função interna para conceder 30 dias grátis apenas UMA ÚNICA VEZ por e-mail (lower + btrim)
CREATE OR REPLACE FUNCTION private.obter_ou_conceder_trial_30d(
  p_email text,
  OUT out_email_norm text,
  OUT out_trial_started_at timestamptz,
  OUT out_trial_ends_at timestamptz,
  OUT out_concedido_agora boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_jwt_email text;
  v_norm text;
  v_hash text;
BEGIN
  IF CURRENT_USER IN ('anon', 'authenticated') THEN
    v_jwt_email := lower(btrim(COALESCE((SELECT auth.jwt() ->> 'email'), '')));
    v_norm := COALESCE(NULLIF(v_jwt_email, ''), lower(btrim(COALESCE(p_email, ''))));
  ELSE
    v_norm := lower(btrim(COALESCE(p_email, '')));
  END IF;

  out_email_norm := NULLIF(v_norm, '');

  IF out_email_norm IS NULL OR position('@' IN out_email_norm) = 0 THEN
    out_trial_started_at := now();
    out_trial_ends_at := now();
    out_concedido_agora := false;
    RETURN;
  END IF;

  v_hash := encode(extensions.digest('vida-trial-30d-v1:' || out_email_norm, 'sha256'), 'hex');

  INSERT INTO private.trials_por_email (email_norm_hash, trial_started_at, trial_ends_at)
  VALUES (v_hash, now(), now() + interval '30 days')
  ON CONFLICT (email_norm_hash) DO NOTHING
  RETURNING trial_started_at, trial_ends_at INTO out_trial_started_at, out_trial_ends_at;

  IF FOUND THEN
    out_concedido_agora := true;
  ELSE
    SELECT t.trial_started_at, t.trial_ends_at
    INTO out_trial_started_at, out_trial_ends_at
    FROM private.trials_por_email t
    WHERE t.email_norm_hash = v_hash;
    out_concedido_agora := false;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION private.obter_ou_conceder_trial_30d(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.obter_ou_conceder_trial_30d(text) TO authenticated, service_role, postgres;

-- 4. Backfill seguro das contas já existentes antes de ativar a trava de imutabilidade
UPDATE public.perfis_usuarios
SET
  email = CASE WHEN email IS NOT NULL THEN lower(btrim(email)) ELSE NULL END,
  trial_started_at = COALESCE(trial_started_at, created_at, now()),
  trial_ends_at = COALESCE(trial_ends_at, COALESCE(created_at, now()) + interval '30 days');

INSERT INTO private.trials_por_email (email_norm_hash, trial_started_at, trial_ends_at, created_at)
SELECT DISTINCT ON (lower(btrim(email)))
  encode(extensions.digest('vida-trial-30d-v1:' || lower(btrim(email)), 'sha256'), 'hex'),
  trial_started_at,
  trial_ends_at,
  COALESCE(created_at, now())
FROM public.perfis_usuarios
WHERE email IS NOT NULL AND btrim(email) <> ''
ORDER BY lower(btrim(email)), created_at ASC
ON CONFLICT (email_norm_hash) DO NOTHING;

UPDATE public.perfis_usuarios
SET
  plano = CASE
    WHEN assinatura_status = 'ativo' THEN 'pro'
    WHEN trial_ends_at > now() AND assinatura_status NOT IN ('cancelado', 'inadimplente') THEN 'pro'
    ELSE 'free'
  END,
  assinatura_status = CASE
    WHEN assinatura_status = 'ativo' THEN 'ativo'
    WHEN trial_ends_at > now() AND assinatura_status NOT IN ('cancelado', 'inadimplente') THEN 'trialing'
    WHEN assinatura_status IN ('cancelado', 'inadimplente') THEN assinatura_status
    ELSE 'inativo'
  END;

-- 5. Função de verificação de acesso ativo (Assinatura Pro Paga Ativa OU Trial de 30 Dias Vigente)
CREATE OR REPLACE FUNCTION public.tem_acesso_pro_ativo()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.perfis_usuarios p
    WHERE p.id = (SELECT auth.uid())
      AND (
        (
          p.plano = 'pro'
          AND p.assinatura_status = 'ativo'
          AND (p.data_renovacao IS NULL OR p.data_renovacao > now())
        )
        OR
        (
          p.trial_ends_at IS NOT NULL
          AND p.trial_ends_at > now()
          AND p.assinatura_status NOT IN ('cancelado', 'inadimplente')
        )
      )
  ) OR (SELECT private.is_admin());
$$;

REVOKE ALL ON FUNCTION public.tem_acesso_pro_ativo() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.tem_acesso_pro_ativo() TO authenticated, service_role, postgres;

-- 6. Trigger blindado em public.perfis_usuarios (concede trial único de 30d e bloqueia reset/extensão)
CREATE OR REPLACE FUNCTION private.enforce_perfis_security()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_jwt_email text;
  v_email_alvo text;
  v_trial RECORD;
  v_tem_acesso_atual boolean := false;
BEGIN
  NEW.nome := btrim(regexp_replace(COALESCE(NEW.nome, 'Chef VIDA'), '[\x00-\x1F\x7F]', '', 'g'));
  IF NEW.nome = '' THEN
    NEW.nome := 'Chef VIDA';
  END IF;
  IF NEW.nome ~ '[<>]' OR NEW.nome ~* '(<script|javascript:|onerror\s*=|onload\s*=)' THEN
    RAISE EXCEPTION 'Conteúdo bloqueado por política anti-XSS.' USING ERRCODE = '22023';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF CURRENT_USER IN ('anon', 'authenticated') THEN
      NEW.id := (SELECT auth.uid());
      v_jwt_email := lower(btrim(COALESCE((SELECT auth.jwt() ->> 'email'), '')));
      v_email_alvo := COALESCE(NULLIF(v_jwt_email, ''), lower(btrim(COALESCE(NEW.email, ''))));
    ELSE
      v_email_alvo := lower(btrim(COALESCE(NEW.email, '')));
    END IF;

    SELECT * INTO v_trial FROM private.obter_ou_conceder_trial_30d(v_email_alvo);

    NEW.email := v_trial.out_email_norm;
    NEW.trial_started_at := v_trial.out_trial_started_at;
    NEW.trial_ends_at := v_trial.out_trial_ends_at;

    IF NEW.email IS NOT NULL THEN
      PERFORM private.registrar_identidade_e_checar_clone(NEW.id, NEW.email);
    END IF;

    IF CURRENT_USER IN ('anon', 'authenticated') THEN
      NEW.plano := CASE WHEN v_trial.out_trial_ends_at > now() THEN 'pro' ELSE 'free' END;
      NEW.assinatura_status := CASE WHEN v_trial.out_trial_ends_at > now() THEN 'trialing' ELSE 'inativo' END;
      NEW.ciclo_plano := 'anual';
      NEW.stripe_customer_id := NULL;
      NEW.stripe_subscription_id := NULL;
      NEW.data_renovacao := NULL;
      NEW.receitas_criadas_count := 0;
      NEW.notas_lidas_mes := 0;
      NEW.receitas_bonus_indique := 0;
      NEW.itens_salvos_count := 0;
      NEW.itens_descartados_count := 0;
      NEW.valor_economizado_brl := 0;
      NEW.telegram_link_token := encode(extensions.gen_random_bytes(18), 'hex');
    ELSE
      IF NEW.assinatura_status <> 'ativo' THEN
        NEW.plano := CASE WHEN v_trial.out_trial_ends_at > now() THEN 'pro' ELSE 'free' END;
        NEW.assinatura_status := CASE WHEN v_trial.out_trial_ends_at > now() THEN 'trialing' ELSE 'inativo' END;
      END IF;
    END IF;

  ELSIF TG_OP = 'UPDATE' THEN
    NEW.email := CASE WHEN NEW.email IS NOT NULL THEN lower(btrim(NEW.email)) ELSE NULL END;

    -- Impede reinício, reset ou prorrogação do trial único de 30 dias tanto via UI quanto via API
    IF OLD.trial_started_at IS NOT NULL AND NEW.trial_started_at IS DISTINCT FROM OLD.trial_started_at THEN
      RAISE EXCEPTION 'Operação bloqueada: o início do período gratuito único não pode ser alterado.' USING ERRCODE = '42501';
    END IF;

    IF OLD.trial_ends_at IS NOT NULL AND NEW.trial_ends_at IS DISTINCT FROM OLD.trial_ends_at THEN
      RAISE EXCEPTION 'Operação bloqueada: o período gratuito único de 30 dias não pode ser reiniciado ou prorrogado.' USING ERRCODE = '42501';
    END IF;

    IF CURRENT_USER IN ('anon', 'authenticated') THEN
      IF NEW.id IS DISTINCT FROM OLD.id THEN
        RAISE EXCEPTION 'Operação bloqueada: identificador do usuário é imutável.' USING ERRCODE = '42501';
      END IF;

      IF OLD.email IS NOT NULL AND NEW.email IS DISTINCT FROM lower(btrim(OLD.email)) THEN
        RAISE EXCEPTION 'Operação bloqueada: o e-mail vinculado à conta não pode ser adulterado diretamente.' USING ERRCODE = '42501';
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
        RAISE EXCEPTION 'Operação bloqueada: plano, período de teste e assinatura são controlados exclusivamente pelo servidor.' USING ERRCODE = '42501';
      END IF;

      v_tem_acesso_atual := (
        (OLD.plano = 'pro' AND OLD.assinatura_status = 'ativo' AND (OLD.data_renovacao IS NULL OR OLD.data_renovacao > now()))
        OR
        (OLD.trial_ends_at IS NOT NULL AND OLD.trial_ends_at > now() AND OLD.assinatura_status NOT IN ('cancelado', 'inadimplente'))
      );

      IF NOT v_tem_acesso_atual THEN
        RAISE EXCEPTION 'Seu período gratuito de 30 dias no VIDA Pro expirou. Assine para continuar usando o aplicativo.' USING ERRCODE = '42501';
      END IF;

      IF NEW.receitas_criadas_count < OLD.receitas_criadas_count THEN
        RAISE EXCEPTION 'Operação bloqueada: contador de receitas não pode ser reduzido.' USING ERRCODE = '42501';
      END IF;

      IF COALESCE(NEW.notas_lidas_mes, 0) < COALESCE(OLD.notas_lidas_mes, 0) THEN
        RAISE EXCEPTION 'Operação bloqueada: contador de notas fiscais não pode ser reduzido.' USING ERRCODE = '42501';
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

-- 7. Provisionamento imediato ao criar conta em auth.users (vinculando o trial único de 30 dias ao e-mail)
CREATE OR REPLACE FUNCTION private.handle_new_auth_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_email text := lower(btrim(COALESCE(NEW.email, '')));
  v_nome_raw text;
  v_nome text;
  v_avatar text;
BEGIN
  v_nome_raw := COALESCE(
    NEW.raw_user_meta_data ->> 'nome',
    NEW.raw_user_meta_data ->> 'full_name',
    NEW.raw_user_meta_data ->> 'name',
    NULLIF(split_part(v_email, '@', 1), ''),
    'Chef VIDA'
  );
  v_nome := left(btrim(regexp_replace(v_nome_raw, '[<>\x00-\x1F\x7F]', '', 'g')), 60);
  IF v_nome = '' OR v_nome ~* '(javascript:|vbscript:|data:text/html|onerror\s*=|onload\s*=)' THEN
    v_nome := 'Chef VIDA';
  END IF;

  v_avatar := COALESCE(
    NEW.raw_user_meta_data ->> 'avatar_url',
    NEW.raw_user_meta_data ->> 'picture'
  );
  IF v_avatar IS NOT NULL AND (
    char_length(v_avatar) > 500
    OR v_avatar !~ '^https://([a-z0-9-]+\.supabase\.co/storage/v1/object/public/avatars/|lh[0-9]*\.googleusercontent\.com/)'
    OR v_avatar ~ '[<>"'']'
  ) THEN
    v_avatar := NULL;
  END IF;

  INSERT INTO public.perfis_usuarios (
    id,
    email,
    nome,
    avatar_url,
    codigo_indicacao
  ) VALUES (
    NEW.id,
    NULLIF(v_email, ''),
    v_nome,
    v_avatar,
    upper(left(replace(NEW.id::text, '-', ''), 8))
  )
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.handle_new_auth_user() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS on_auth_user_created_vida ON auth.users;
CREATE TRIGGER on_auth_user_created_vida
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION private.handle_new_auth_user();

-- 8. Atualiza service_precheck_signup: sem bloqueio por IP/dispositivo em novos e-mails (mantém anti-bot honeypot e bloqueio de e-mail descartável)
CREATE OR REPLACE FUNCTION public.service_precheck_signup(
  p_ip_hash text,
  p_email text,
  p_modo text DEFAULT 'signup'::text,
  p_honeypot text DEFAULT ''::text,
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
  v_email_hash text;
  v_tentativas_1m integer := 0;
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

  v_email_hash := encode(extensions.digest('vida-trial-30d-v1:' || v_limpo, 'sha256'), 'hex');

  -- Proteção exclusiva contra flood automatizado extremo (> 40 req/minuto), sem bloquear cadastros legítimos no mesmo IP/dispositivo
  SELECT count(*) INTO v_tentativas_1m
  FROM private.signup_rate_limits
  WHERE ip_hash = p_ip_hash
    AND created_at >= (now() - interval '1 minute');

  IF v_tentativas_1m >= 40 THEN
    RETURN jsonb_build_object(
      'permitido', false,
      'status_http', 429,
      'erro', 'Muitas solicitações simultâneas. Aguarde alguns segundos e tente novamente.'
    );
  END IF;

  INSERT INTO private.signup_rate_limits (ip_hash, email_canonico_hash, acao, bloqueado)
  VALUES (COALESCE(NULLIF(p_ip_hash, ''), 'unknown'), v_email_hash, v_acao, false);

  RETURN jsonb_build_object('permitido', true, 'status_http', 200);
END;
$$;

REVOKE ALL ON FUNCTION public.service_precheck_signup(text, text, text, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.service_precheck_signup(text, text, text, text, integer) TO service_role, postgres;

-- 9. Hard Paywall nas funções auxiliares de Cozinha e RPCs de usuário
CREATE OR REPLACE FUNCTION public.eh_dono_cozinha(p_cozinha_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT (SELECT public.tem_acesso_pro_ativo()) AND (
    EXISTS (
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
    )
  );
$$;

CREATE OR REPLACE FUNCTION public.tem_acesso_edicao_cozinha(p_cozinha_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT (SELECT public.tem_acesso_pro_ativo()) AND (
    EXISTS (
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
    )
  );
$$;

CREATE OR REPLACE FUNCTION public.tem_acesso_leitura_cozinha(p_cozinha_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT (SELECT public.tem_acesso_pro_ativo()) AND (
    EXISTS (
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
    )
  );
$$;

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

  IF NOT (SELECT public.tem_acesso_pro_ativo()) THEN
    RAISE EXCEPTION 'Seu período gratuito de 30 dias no VIDA Pro expirou. Assine para acessar sua cozinha.' USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(NULLIF(btrim(nome), ''), 'Morador')
  INTO v_nome
  FROM public.perfis_usuarios
  WHERE id = v_uid;

  v_nome := COALESCE(v_nome, 'Morador');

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

  IF NOT (SELECT public.tem_acesso_pro_ativo()) THEN
    RAISE EXCEPTION 'Seu período gratuito de 30 dias no VIDA Pro expirou. Assine para acessar cozinhas compartilhadas.' USING ERRCODE = '42501';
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

CREATE OR REPLACE FUNCTION public.fn_duelo_mercados(
  p_user_id uuid DEFAULT NULL::uuid,
  p_cozinha_id uuid DEFAULT NULL::uuid
)
RETURNS TABLE(
  mercado_a_chave text,
  mercado_a_nome text,
  mercado_b_chave text,
  mercado_b_nome text,
  qtd_itens_comuns integer,
  total_mercado_a numeric,
  total_mercado_b numeric,
  mercado_vencedor_nome text,
  mercado_perdedor_nome text,
  economia_cesta_brl numeric,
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

  IF NOT (SELECT public.tem_acesso_pro_ativo()) THEN
    RAISE EXCEPTION 'Seu período gratuito de 30 dias no VIDA Pro expirou. Assine para continuar.' USING ERRCODE = '42501';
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

-- 10. Hard Paywall nas Políticas RLS de todas as tabelas internas (bloqueia leitura/escrita após os 30 dias sem assinatura Pro ativa)

-- perfis_usuarios: leitura do próprio perfil permanece liberada para exibir dados da conta no Paywall; UPDATE exige acesso ativo
DROP POLICY IF EXISTS perfis_usuarios_update_own ON public.perfis_usuarios;
CREATE POLICY perfis_usuarios_update_own
  ON public.perfis_usuarios
  FOR UPDATE
  TO authenticated
  USING (
    (SELECT auth.uid()) IS NOT NULL
    AND COALESCE(((SELECT auth.jwt()) ->> 'is_anonymous')::boolean, false) = false
    AND (SELECT auth.uid()) = id
    AND (SELECT public.tem_acesso_pro_ativo())
  )
  WITH CHECK (
    (SELECT auth.uid()) IS NOT NULL
    AND COALESCE(((SELECT auth.jwt()) ->> 'is_anonymous')::boolean, false) = false
    AND (SELECT auth.uid()) = id
    AND (SELECT public.tem_acesso_pro_ativo())
  );

-- estoque_itens
DROP POLICY IF EXISTS estoque_select_cozinha ON public.estoque_itens;
CREATE POLICY estoque_select_cozinha
  ON public.estoque_itens
  FOR SELECT
  TO authenticated
  USING (
    (SELECT public.tem_acesso_pro_ativo())
    AND (
      (cozinha_id IS NOT NULL AND public.tem_acesso_leitura_cozinha(cozinha_id))
      OR (cozinha_id IS NULL AND (SELECT auth.uid()) = user_id)
    )
  );

DROP POLICY IF EXISTS estoque_insert_editor ON public.estoque_itens;
CREATE POLICY estoque_insert_editor
  ON public.estoque_itens
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (SELECT auth.uid()) IS NOT NULL
    AND COALESCE(((SELECT auth.jwt()) ->> 'is_anonymous')::boolean, false) = false
    AND (SELECT public.tem_acesso_pro_ativo())
    AND (
      (cozinha_id IS NOT NULL AND public.tem_acesso_edicao_cozinha(cozinha_id))
      OR (cozinha_id IS NULL AND (SELECT auth.uid()) = user_id)
    )
  );

DROP POLICY IF EXISTS estoque_update_editor ON public.estoque_itens;
CREATE POLICY estoque_update_editor
  ON public.estoque_itens
  FOR UPDATE
  TO authenticated
  USING (
    (SELECT public.tem_acesso_pro_ativo())
    AND (
      (cozinha_id IS NOT NULL AND public.tem_acesso_edicao_cozinha(cozinha_id))
      OR (cozinha_id IS NULL AND (SELECT auth.uid()) = user_id)
    )
  )
  WITH CHECK (
    (SELECT public.tem_acesso_pro_ativo())
    AND (
      (cozinha_id IS NOT NULL AND public.tem_acesso_edicao_cozinha(cozinha_id))
      OR (cozinha_id IS NULL AND (SELECT auth.uid()) = user_id)
    )
  );

DROP POLICY IF EXISTS estoque_delete_editor ON public.estoque_itens;
CREATE POLICY estoque_delete_editor
  ON public.estoque_itens
  FOR DELETE
  TO authenticated
  USING (
    (SELECT public.tem_acesso_pro_ativo())
    AND (
      (cozinha_id IS NOT NULL AND public.tem_acesso_edicao_cozinha(cozinha_id))
      OR (cozinha_id IS NULL AND (SELECT auth.uid()) = user_id)
    )
  );

-- estoque_ciclos_consumo
DROP POLICY IF EXISTS ciclos_consumo_select_cozinha ON public.estoque_ciclos_consumo;
CREATE POLICY ciclos_consumo_select_cozinha
  ON public.estoque_ciclos_consumo
  FOR SELECT
  TO authenticated
  USING (
    (SELECT public.tem_acesso_pro_ativo())
    AND (
      (cozinha_id IS NOT NULL AND public.tem_acesso_leitura_cozinha(cozinha_id))
      OR (cozinha_id IS NULL AND (SELECT auth.uid()) = user_id)
    )
  );

DROP POLICY IF EXISTS ciclos_consumo_insert_editor ON public.estoque_ciclos_consumo;
CREATE POLICY ciclos_consumo_insert_editor
  ON public.estoque_ciclos_consumo
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (SELECT auth.uid()) IS NOT NULL
    AND COALESCE(((SELECT auth.jwt()) ->> 'is_anonymous')::boolean, false) = false
    AND (SELECT public.tem_acesso_pro_ativo())
    AND (
      (cozinha_id IS NOT NULL AND public.tem_acesso_edicao_cozinha(cozinha_id))
      OR (cozinha_id IS NULL AND (SELECT auth.uid()) = user_id)
    )
  );

DROP POLICY IF EXISTS ciclos_consumo_delete_editor ON public.estoque_ciclos_consumo;
CREATE POLICY ciclos_consumo_delete_editor
  ON public.estoque_ciclos_consumo
  FOR DELETE
  TO authenticated
  USING (
    (SELECT public.tem_acesso_pro_ativo())
    AND (
      (cozinha_id IS NOT NULL AND public.tem_acesso_edicao_cozinha(cozinha_id))
      OR (cozinha_id IS NULL AND (SELECT auth.uid()) = user_id)
    )
  );

-- lista_compras
DROP POLICY IF EXISTS lista_compras_select_cozinha ON public.lista_compras;
CREATE POLICY lista_compras_select_cozinha
  ON public.lista_compras
  FOR SELECT
  TO authenticated
  USING (
    (SELECT public.tem_acesso_pro_ativo())
    AND (
      (cozinha_id IS NOT NULL AND public.tem_acesso_leitura_cozinha(cozinha_id))
      OR (cozinha_id IS NULL AND (SELECT auth.uid()) = user_id)
    )
  );

DROP POLICY IF EXISTS lista_compras_insert_editor ON public.lista_compras;
CREATE POLICY lista_compras_insert_editor
  ON public.lista_compras
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (SELECT auth.uid()) IS NOT NULL
    AND COALESCE(((SELECT auth.jwt()) ->> 'is_anonymous')::boolean, false) = false
    AND (SELECT public.tem_acesso_pro_ativo())
    AND (
      (cozinha_id IS NOT NULL AND public.tem_acesso_edicao_cozinha(cozinha_id))
      OR (cozinha_id IS NULL AND (SELECT auth.uid()) = user_id)
    )
  );

DROP POLICY IF EXISTS lista_compras_update_editor ON public.lista_compras;
CREATE POLICY lista_compras_update_editor
  ON public.lista_compras
  FOR UPDATE
  TO authenticated
  USING (
    (SELECT public.tem_acesso_pro_ativo())
    AND (
      (cozinha_id IS NOT NULL AND public.tem_acesso_edicao_cozinha(cozinha_id))
      OR (cozinha_id IS NULL AND (SELECT auth.uid()) = user_id)
    )
  )
  WITH CHECK (
    (SELECT public.tem_acesso_pro_ativo())
    AND (
      (cozinha_id IS NOT NULL AND public.tem_acesso_edicao_cozinha(cozinha_id))
      OR (cozinha_id IS NULL AND (SELECT auth.uid()) = user_id)
    )
  );

DROP POLICY IF EXISTS lista_compras_delete_editor ON public.lista_compras;
CREATE POLICY lista_compras_delete_editor
  ON public.lista_compras
  FOR DELETE
  TO authenticated
  USING (
    (SELECT public.tem_acesso_pro_ativo())
    AND (
      (cozinha_id IS NOT NULL AND public.tem_acesso_edicao_cozinha(cozinha_id))
      OR (cozinha_id IS NULL AND (SELECT auth.uid()) = user_id)
    )
  );

-- notas_fiscais & nota_fiscal_itens
DROP POLICY IF EXISTS notas_fiscais_select_cozinha ON public.notas_fiscais;
CREATE POLICY notas_fiscais_select_cozinha
  ON public.notas_fiscais
  FOR SELECT
  TO authenticated
  USING (
    (SELECT public.tem_acesso_pro_ativo())
    AND (
      (cozinha_id IS NOT NULL AND public.tem_acesso_leitura_cozinha(cozinha_id))
      OR (cozinha_id IS NULL AND (SELECT auth.uid()) = user_id)
    )
  );

DROP POLICY IF EXISTS notas_fiscais_insert_editor ON public.notas_fiscais;
CREATE POLICY notas_fiscais_insert_editor
  ON public.notas_fiscais
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (SELECT auth.uid()) IS NOT NULL
    AND COALESCE(((SELECT auth.jwt()) ->> 'is_anonymous')::boolean, false) = false
    AND (SELECT public.tem_acesso_pro_ativo())
    AND (SELECT auth.uid()) = user_id
    AND (cozinha_id IS NULL OR public.tem_acesso_edicao_cozinha(cozinha_id))
  );

DROP POLICY IF EXISTS notas_fiscais_update_editor ON public.notas_fiscais;
CREATE POLICY notas_fiscais_update_editor
  ON public.notas_fiscais
  FOR UPDATE
  TO authenticated
  USING (
    (SELECT public.tem_acesso_pro_ativo())
    AND (
      (cozinha_id IS NOT NULL AND public.tem_acesso_edicao_cozinha(cozinha_id))
      OR (cozinha_id IS NULL AND (SELECT auth.uid()) = user_id)
    )
  )
  WITH CHECK (
    (SELECT public.tem_acesso_pro_ativo())
    AND (
      (cozinha_id IS NOT NULL AND public.tem_acesso_edicao_cozinha(cozinha_id))
      OR (cozinha_id IS NULL AND (SELECT auth.uid()) = user_id)
    )
  );

DROP POLICY IF EXISTS notas_fiscais_delete_editor ON public.notas_fiscais;
CREATE POLICY notas_fiscais_delete_editor
  ON public.notas_fiscais
  FOR DELETE
  TO authenticated
  USING (
    (SELECT public.tem_acesso_pro_ativo())
    AND (
      (cozinha_id IS NOT NULL AND public.tem_acesso_edicao_cozinha(cozinha_id))
      OR (cozinha_id IS NULL AND (SELECT auth.uid()) = user_id)
    )
  );

DROP POLICY IF EXISTS nota_fiscal_itens_select_cozinha ON public.nota_fiscal_itens;
CREATE POLICY nota_fiscal_itens_select_cozinha
  ON public.nota_fiscal_itens
  FOR SELECT
  TO authenticated
  USING (
    (SELECT public.tem_acesso_pro_ativo())
    AND (
      (cozinha_id IS NOT NULL AND public.tem_acesso_leitura_cozinha(cozinha_id))
      OR (cozinha_id IS NULL AND (SELECT auth.uid()) = user_id)
    )
  );

DROP POLICY IF EXISTS nota_fiscal_itens_insert_editor ON public.nota_fiscal_itens;
CREATE POLICY nota_fiscal_itens_insert_editor
  ON public.nota_fiscal_itens
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (SELECT auth.uid()) IS NOT NULL
    AND COALESCE(((SELECT auth.jwt()) ->> 'is_anonymous')::boolean, false) = false
    AND (SELECT public.tem_acesso_pro_ativo())
    AND (SELECT auth.uid()) = user_id
    AND (cozinha_id IS NULL OR public.tem_acesso_edicao_cozinha(cozinha_id))
  );

DROP POLICY IF EXISTS nota_fiscal_itens_update_editor ON public.nota_fiscal_itens;
CREATE POLICY nota_fiscal_itens_update_editor
  ON public.nota_fiscal_itens
  FOR UPDATE
  TO authenticated
  USING (
    (SELECT public.tem_acesso_pro_ativo())
    AND (
      (cozinha_id IS NOT NULL AND public.tem_acesso_edicao_cozinha(cozinha_id))
      OR (cozinha_id IS NULL AND (SELECT auth.uid()) = user_id)
    )
  )
  WITH CHECK (
    (SELECT public.tem_acesso_pro_ativo())
    AND (
      (cozinha_id IS NOT NULL AND public.tem_acesso_edicao_cozinha(cozinha_id))
      OR (cozinha_id IS NULL AND (SELECT auth.uid()) = user_id)
    )
  );

DROP POLICY IF EXISTS nota_fiscal_itens_delete_editor ON public.nota_fiscal_itens;
CREATE POLICY nota_fiscal_itens_delete_editor
  ON public.nota_fiscal_itens
  FOR DELETE
  TO authenticated
  USING (
    (SELECT public.tem_acesso_pro_ativo())
    AND (
      (cozinha_id IS NOT NULL AND public.tem_acesso_edicao_cozinha(cozinha_id))
      OR (cozinha_id IS NULL AND (SELECT auth.uid()) = user_id)
    )
  );

-- receitas & receita_ingredientes (sem acesso gratuito sem conta / trial expirado)
REVOKE SELECT ON public.receitas, public.receita_ingredientes FROM anon;

DROP POLICY IF EXISTS receitas_select_own_or_public ON public.receitas;
CREATE POLICY receitas_select_own_or_public
  ON public.receitas
  FOR SELECT
  TO authenticated
  USING (
    (SELECT public.tem_acesso_pro_ativo())
    AND (
      publica = true
      OR (origem = 'patrocinada' AND patrocinador_ativo = true)
      OR origem = 'comunidade'
      OR ((SELECT auth.uid()) IS NOT NULL AND (SELECT auth.uid()) = user_id)
    )
  );

DROP POLICY IF EXISTS receitas_insert_own ON public.receitas;
CREATE POLICY receitas_insert_own
  ON public.receitas
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (SELECT auth.uid()) IS NOT NULL
    AND COALESCE(((SELECT auth.jwt()) ->> 'is_anonymous')::boolean, false) = false
    AND (SELECT public.tem_acesso_pro_ativo())
    AND (SELECT auth.uid()) = user_id
  );

DROP POLICY IF EXISTS receitas_update_own ON public.receitas;
CREATE POLICY receitas_update_own
  ON public.receitas
  FOR UPDATE
  TO authenticated
  USING ((SELECT public.tem_acesso_pro_ativo()) AND (SELECT auth.uid()) = user_id)
  WITH CHECK ((SELECT public.tem_acesso_pro_ativo()) AND (SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS receitas_delete_own ON public.receitas;
CREATE POLICY receitas_delete_own
  ON public.receitas
  FOR DELETE
  TO authenticated
  USING ((SELECT public.tem_acesso_pro_ativo()) AND (SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS receita_ingredientes_select_visible ON public.receita_ingredientes;
CREATE POLICY receita_ingredientes_select_visible
  ON public.receita_ingredientes
  FOR SELECT
  TO authenticated
  USING (
    (SELECT public.tem_acesso_pro_ativo())
    AND EXISTS (
      SELECT 1
      FROM public.receitas r
      WHERE r.id = receita_ingredientes.receita_id
        AND (
          r.publica = true
          OR (r.origem = 'patrocinada' AND r.patrocinador_ativo = true)
          OR r.origem = 'comunidade'
          OR ((SELECT auth.uid()) IS NOT NULL AND r.user_id = (SELECT auth.uid()))
        )
    )
  );

DROP POLICY IF EXISTS receita_ingredientes_insert_own ON public.receita_ingredientes;
CREATE POLICY receita_ingredientes_insert_own
  ON public.receita_ingredientes
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (SELECT public.tem_acesso_pro_ativo())
    AND EXISTS (
      SELECT 1
      FROM public.receitas r
      WHERE r.id = receita_ingredientes.receita_id
        AND r.user_id = (SELECT auth.uid())
    )
  );

DROP POLICY IF EXISTS receita_ingredientes_update_own ON public.receita_ingredientes;
CREATE POLICY receita_ingredientes_update_own
  ON public.receita_ingredientes
  FOR UPDATE
  TO authenticated
  USING (
    (SELECT public.tem_acesso_pro_ativo())
    AND EXISTS (
      SELECT 1
      FROM public.receitas r
      WHERE r.id = receita_ingredientes.receita_id
        AND r.user_id = (SELECT auth.uid())
    )
  )
  WITH CHECK (
    (SELECT public.tem_acesso_pro_ativo())
    AND EXISTS (
      SELECT 1
      FROM public.receitas r
      WHERE r.id = receita_ingredientes.receita_id
        AND r.user_id = (SELECT auth.uid())
    )
  );

DROP POLICY IF EXISTS receita_ingredientes_delete_own ON public.receita_ingredientes;
CREATE POLICY receita_ingredientes_delete_own
  ON public.receita_ingredientes
  FOR DELETE
  TO authenticated
  USING (
    (SELECT public.tem_acesso_pro_ativo())
    AND EXISTS (
      SELECT 1
      FROM public.receitas r
      WHERE r.id = receita_ingredientes.receita_id
        AND r.user_id = (SELECT auth.uid())
    )
  );

-- cozinhas, comandos_estoque_historico, registros_consumo, preferencias_fotos_produtos, mapa_produtos_mercado, denuncias_conteudo
DROP POLICY IF EXISTS cozinhas_insert_owner ON public.cozinhas;
CREATE POLICY cozinhas_insert_owner
  ON public.cozinhas
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (SELECT auth.uid()) IS NOT NULL
    AND COALESCE(((SELECT auth.jwt()) ->> 'is_anonymous')::boolean, false) = false
    AND (SELECT public.tem_acesso_pro_ativo())
    AND owner_id = (SELECT auth.uid())
  );

DROP POLICY IF EXISTS cozinhas_update_owner ON public.cozinhas;
CREATE POLICY cozinhas_update_owner
  ON public.cozinhas
  FOR UPDATE
  TO authenticated
  USING ((SELECT public.tem_acesso_pro_ativo()) AND owner_id = (SELECT auth.uid()))
  WITH CHECK ((SELECT public.tem_acesso_pro_ativo()) AND owner_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS cozinhas_delete_owner ON public.cozinhas;
CREATE POLICY cozinhas_delete_owner
  ON public.cozinhas
  FOR DELETE
  TO authenticated
  USING ((SELECT public.tem_acesso_pro_ativo()) AND owner_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS cozinha_membros_select ON public.cozinha_membros;
CREATE POLICY cozinha_membros_select
  ON public.cozinha_membros
  FOR SELECT
  TO authenticated
  USING (
    (SELECT public.tem_acesso_pro_ativo())
    AND (
      public.tem_acesso_leitura_cozinha(cozinha_id)
      OR user_id = (SELECT auth.uid())
    )
  );

DROP POLICY IF EXISTS cozinha_membros_delete_owner_or_self ON public.cozinha_membros;
CREATE POLICY cozinha_membros_delete_owner_or_self
  ON public.cozinha_membros
  FOR DELETE
  TO authenticated
  USING (
    (SELECT public.tem_acesso_pro_ativo())
    AND (
      public.eh_dono_cozinha(cozinha_id)
      OR (user_id = (SELECT auth.uid()) AND papel <> 'dono')
    )
  );

DROP POLICY IF EXISTS comandos_hist_own ON public.comandos_estoque_historico;
CREATE POLICY comandos_hist_own
  ON public.comandos_estoque_historico
  FOR ALL
  TO authenticated
  USING ((SELECT public.tem_acesso_pro_ativo()) AND (SELECT auth.uid()) = user_id)
  WITH CHECK (
    COALESCE(((SELECT auth.jwt()) ->> 'is_anonymous')::boolean, false) = false
    AND (SELECT public.tem_acesso_pro_ativo())
    AND (SELECT auth.uid()) = user_id
  );

DROP POLICY IF EXISTS registros_consumo_own ON public.registros_consumo;
CREATE POLICY registros_consumo_own
  ON public.registros_consumo
  FOR ALL
  TO authenticated
  USING ((SELECT public.tem_acesso_pro_ativo()) AND (SELECT auth.uid()) = user_id)
  WITH CHECK (
    COALESCE(((SELECT auth.jwt()) ->> 'is_anonymous')::boolean, false) = false
    AND (SELECT public.tem_acesso_pro_ativo())
    AND (SELECT auth.uid()) = user_id
  );

DROP POLICY IF EXISTS pref_fotos_select_own ON public.preferencias_fotos_produtos;
CREATE POLICY pref_fotos_select_own
  ON public.preferencias_fotos_produtos
  FOR SELECT
  TO authenticated
  USING ((SELECT public.tem_acesso_pro_ativo()) AND (SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS pref_fotos_insert_own ON public.preferencias_fotos_produtos;
CREATE POLICY pref_fotos_insert_own
  ON public.preferencias_fotos_produtos
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (SELECT auth.uid()) IS NOT NULL
    AND COALESCE(((SELECT auth.jwt()) ->> 'is_anonymous')::boolean, false) = false
    AND (SELECT public.tem_acesso_pro_ativo())
    AND (SELECT auth.uid()) = user_id
  );

DROP POLICY IF EXISTS pref_fotos_update_own ON public.preferencias_fotos_produtos;
CREATE POLICY pref_fotos_update_own
  ON public.preferencias_fotos_produtos
  FOR UPDATE
  TO authenticated
  USING ((SELECT public.tem_acesso_pro_ativo()) AND (SELECT auth.uid()) = user_id)
  WITH CHECK ((SELECT public.tem_acesso_pro_ativo()) AND (SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS pref_fotos_delete_own ON public.preferencias_fotos_produtos;
CREATE POLICY pref_fotos_delete_own
  ON public.preferencias_fotos_produtos
  FOR DELETE
  TO authenticated
  USING ((SELECT public.tem_acesso_pro_ativo()) AND (SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS mapa_produtos_select_auth ON public.mapa_produtos_mercado;
CREATE POLICY mapa_produtos_select_auth
  ON public.mapa_produtos_mercado
  FOR SELECT
  TO authenticated
  USING ((SELECT auth.uid()) IS NOT NULL AND (SELECT public.tem_acesso_pro_ativo()));

DROP POLICY IF EXISTS mapa_produtos_insert_auth ON public.mapa_produtos_mercado;
CREATE POLICY mapa_produtos_insert_auth
  ON public.mapa_produtos_mercado
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (SELECT auth.uid()) IS NOT NULL
    AND COALESCE(((SELECT auth.jwt()) ->> 'is_anonymous')::boolean, false) = false
    AND (SELECT public.tem_acesso_pro_ativo())
  );

DROP POLICY IF EXISTS mapa_produtos_update_auth ON public.mapa_produtos_mercado;
CREATE POLICY mapa_produtos_update_auth
  ON public.mapa_produtos_mercado
  FOR UPDATE
  TO authenticated
  USING ((SELECT auth.uid()) IS NOT NULL AND (SELECT public.tem_acesso_pro_ativo()))
  WITH CHECK (
    (SELECT auth.uid()) IS NOT NULL
    AND COALESCE(((SELECT auth.jwt()) ->> 'is_anonymous')::boolean, false) = false
    AND (SELECT public.tem_acesso_pro_ativo())
  );

DROP POLICY IF EXISTS denuncias_insert_own ON public.denuncias_conteudo;
CREATE POLICY denuncias_insert_own
  ON public.denuncias_conteudo
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (SELECT auth.uid()) IS NOT NULL
    AND COALESCE(((SELECT auth.jwt()) ->> 'is_anonymous')::boolean, false) = false
    AND (SELECT public.tem_acesso_pro_ativo())
    AND (SELECT auth.uid()) = user_id
  );

DROP POLICY IF EXISTS denuncias_select_own ON public.denuncias_conteudo;
CREATE POLICY denuncias_select_own
  ON public.denuncias_conteudo
  FOR SELECT
  TO authenticated
  USING (
    ((SELECT public.tem_acesso_pro_ativo()) AND (SELECT auth.uid()) = user_id)
    OR (SELECT private.is_admin())
  );
