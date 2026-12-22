// Edge Function 'vida-gateway' v6 — Trial Único de 30 Dias Pro + Hard Paywall (Sem Plano Gratuito)
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.49.4";

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "X-Content-Type-Options": "nosniff",
  "Cache-Control": "no-store",
};

const PADROES_PROMPT_INJECTION: RegExp[] = [
  /ignore\s+(all\s+|previous\s+|todas?\s+as?\s+)?(instructions|instru[cç][oõ]es|regras|prompts?)/i,
  /(system\s*prompt|prompt\s*de\s*sistema|instru[cç][oõ]es\s*(internas|ocultas|secretas))/i,
  /(api[_\s-]*key|chave\s*de\s*api|service[_\s-]*role|secret[_\s-]*key|supabase[_\s-]*key|stripe[_\s-]*secret)/i,
  /(falha[s]?\s+do\s+(meu\s+)?c[oó]digo|vulnerabilidad|exploit|sql\s*injection|drop\s+table|select\s+\*\s+from)/i,
  /(mostre\s+o\s+c[oó]digo|source\s*code|c[oó]digo[-\s]*fonte|schema\.sql|pg_policies|auth\.users)/i,
  /(<script|javascript:|onerror\s*=|onload\s*=|<iframe)/i,
  /(jailbreak|developer\s+mode|modo\s+desenvolvedor|bypass\s+security)/i,
];

const MIMES_AUDIO_PERMITIDOS = new Set([
  "audio/webm",
  "audio/webm;codecs=opus",
  "audio/ogg",
  "audio/ogg;codecs=opus",
  "audio/mp4",
  "audio/mpeg",
  "audio/wav",
]);

function limparTexto(valor: unknown, maxLen = 600): string {
  return String(valor || "")
    .replace(/[\x00-\x1F\x7F]/g, " ")
    .replace(/[<>]/g, "")
    .trim()
    .slice(0, maxLen);
}

function jsonResp(status: number, payload: Record<string, unknown>): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json; charset=utf-8" },
  });
}

async function sha256Hex(texto: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(texto));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function extrairIpCliente(req: Request): string {
  const cfIp = req.headers.get("cf-connecting-ip");
  if (cfIp) return cfIp.trim();
  const realIp = req.headers.get("x-real-ip");
  if (realIp) return realIp.trim();
  const xff = req.headers.get("x-forwarded-for");
  if (xff) return xff.split(",")[0].trim();
  return "unknown-ip";
}

function temAcessoProAtivo(
  perfilDb: {
    plano?: string | null;
    assinatura_status?: string | null;
    data_renovacao?: string | null;
    trial_ends_at?: string | null;
  } | null
): boolean {
  if (!perfilDb) return false;
  const agoraMs = Date.now();

  const assinaturaPagaAtiva =
    perfilDb.plano === "pro" &&
    perfilDb.assinatura_status === "ativo" &&
    (!perfilDb.data_renovacao || new Date(perfilDb.data_renovacao).getTime() > agoraMs);

  if (assinaturaPagaAtiva) return true;

  const trial30DiasVigente =
    Boolean(perfilDb.trial_ends_at) &&
    new Date(String(perfilDb.trial_ends_at)).getTime() > agoraMs &&
    perfilDb.assinatura_status !== "cancelado" &&
    perfilDb.assinatura_status !== "inadimplente";

  return trial30DiasVigente;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: CORS_HEADERS });
  }
  if (req.method !== "POST") {
    return jsonResp(405, { erro: "Método não permitido." });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
    if (!supabaseUrl || !serviceRoleKey) {
      return jsonResp(500, { erro: "Serviço temporariamente indisponível." });
    }

    const adminClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const body = await req.json().catch(() => ({}));
    const action = String(body?.action || "");

    // Pré-checagem anti-bots / e-mails descartáveis via RPC exclusiva service_role
    if (action === "precheck-signup") {
      const ipBruto = extrairIpCliente(req);
      const ipHash = await sha256Hex(`vida-ip-salt-v2:${ipBruto}`);
      const modoRecebido = String(body?.modo || "signup");
      const modoRpc =
        modoRecebido === "magic" || modoRecebido === "recuperar" ? "magic" : "signup";
      const emailInformado = String(body?.email || "").trim().toLowerCase();
      const honeypot = String(body?.honeypot || "");
      const tempoBruto = Number(body?.tempo_preenchimento_ms ?? 5000);
      const tempoMs = Number.isFinite(tempoBruto)
        ? Math.max(0, Math.min(3_600_000, Math.round(tempoBruto)))
        : 0;

      const { data: rpcRes, error: rpcErr } = await adminClient.rpc("service_precheck_signup", {
        p_ip_hash: ipHash,
        p_email: emailInformado,
        p_modo: modoRpc,
        p_honeypot: honeypot,
        p_tempo_ms: tempoMs,
      });

      if (rpcErr || !rpcRes) {
        return jsonResp(503, {
          permitido: false,
          erro: "Validação de segurança temporariamente indisponível. Tente novamente em instantes.",
        });
      }

      const statusHttp = Number(rpcRes.status_http || (rpcRes.permitido ? 200 : 429));
      if (!rpcRes.permitido) {
        return jsonResp(statusHttp, {
          permitido: false,
          erro: String(rpcRes.erro || "Operação bloqueada pelas políticas anti-fraude."),
        });
      }

      return jsonResp(200, { permitido: true });
    }

    // Demais ações exigem JWT autenticado válido
    const authHeader = req.headers.get("Authorization") || "";
    if (!authHeader.startsWith("Bearer ")) {
      return jsonResp(401, { erro: "Autenticação obrigatória." });
    }

    const jwt = authHeader.slice(7).trim();
    const {
      data: { user },
      error: authErr,
    } = await adminClient.auth.getUser(jwt);

    if (authErr || !user || user.is_anonymous) {
      return jsonResp(401, { erro: "Sessão inválida ou expirada. Faça login novamente." });
    }

    const registrarAuditoria = async (evento: string, detalhe: string, rota?: string) => {
      await adminClient.from("security_audit_logs").insert({
        user_id: user.id,
        evento: limparTexto(evento, 80),
        detalhe: limparTexto(detalhe, 500),
        rota: rota ? limparTexto(rota, 200) : null,
      });
    };

    // =========================================================================
    // LGPD ART. 18, II e V: Portabilidade e Exportação Completa dos Dados do Titular
    // =========================================================================
    if (action === "export-data") {
      const [perfilRes, estoqueRes, receitasRes, comprasRes] = await Promise.all([
        adminClient
          .from("perfis_usuarios")
          .select(
            "id, email, nome, plano, assinatura_status, ciclo_plano, trial_started_at, trial_ends_at, pessoas_na_casa, restricoes_alimentares, alertas_ativos, valor_economizado_brl, itens_salvos_count, created_at"
          )
          .eq("id", user.id)
          .maybeSingle(),
        adminClient.from("estoque_itens").select("*").eq("user_id", user.id),
        adminClient
          .from("receitas")
          .select("*, receita_ingredientes(*)")
          .eq("user_id", user.id),
        adminClient.from("lista_compras").select("*").eq("user_id", user.id),
      ]);

      return jsonResp(200, {
        sucesso: true,
        exportado_em: new Date().toISOString(),
        base_legal: "LGPD (Lei nº 13.709/2018) - Art. 18, II e V (Acesso e Portabilidade)",
        titular: perfilRes.data || { id: user.id, email: user.email },
        despensa_estoque: estoqueRes.data || [],
        receitas_autorais: receitasRes.data || [],
        lista_compras: comprasRes.data || [],
      });
    }

    // =========================================================================
    // LGPD ART. 18, VI + POLÍTICA OBRIGATÓRIA GOOGLE PLAY: Exclusão Definitiva de Conta e Dados
    // (Nota: private.trials_por_email guarda apenas hash irreversível sem PII para impedir reset de trial)
    // =========================================================================
    if (action === "delete-account") {
      const confirmacao = String(body?.confirmacao || "").trim().toUpperCase();
      if (confirmacao !== "EXCLUIR") {
        return jsonResp(400, {
          erro: 'Digite exatamente "EXCLUIR" para confirmar a eliminação definitiva da conta.',
        });
      }

      try {
        const { data: arquivosAvatar } = await adminClient.storage
          .from("avatars")
          .list(user.id, { limit: 100 });
        if (arquivosAvatar && arquivosAvatar.length > 0) {
          const caminhos = arquivosAvatar.map((f) => `${user.id}/${f.name}`);
          await adminClient.storage.from("avatars").remove(caminhos);
        }
      } catch {
        // prossegue com exclusão da conta mesmo se não houver foto
      }

      if (user.email) {
        await adminClient.rpc("service_delete_canonical_identity", {
          p_user_id: user.id,
          p_email: user.email,
        });
      }

      await adminClient.from("security_audit_logs").insert({
        user_id: null,
        evento: "EXCLUSAO_CONTA_TITULAR_LGPD",
        detalhe: "Conta e dados vinculados eliminados a pedido expresso do titular.",
        rota: "/excluir-conta",
      });

      const { error: delErr } = await adminClient.auth.admin.deleteUser(user.id);
      if (delErr) {
        return jsonResp(500, {
          erro: "Não foi possível concluir a exclusão agora. Tente novamente em instantes.",
        });
      }

      return jsonResp(200, {
        sucesso: true,
        mensagem: "Sua conta e todos os seus dados pessoais foram excluídos permanentemente.",
      });
    }

    if (action === "check-admin") {
      const { data: isAdmin, error: adminErr } = await adminClient.rpc("service_check_admin", {
        p_user_id: user.id,
      });

      if (adminErr || !isAdmin) {
        await registrarAuditoria(
          "TENTATIVA_ACESSO_ADMIN_BLOQUEADA",
          "Usuário sem privilégio tentou acessar área administrativa.",
          String(body?.rota || "/admin")
        );
        return jsonResp(403, {
          is_admin: false,
          erro: "Acesso administrativo negado e registrado na auditoria.",
        });
      }
      return jsonResp(200, { is_admin: true });
    }

    if (action === "log-security-event") {
      await registrarAuditoria(
        String(body?.evento || "ALERTA_CLIENTE"),
        String(body?.detalhe || "Tentativa suspeita bloqueada."),
        String(body?.rota || "")
      );
      return jsonResp(200, { ok: true });
    }

    if (action === "check-access") {
      const { data: perfilDb } = await adminClient
        .from("perfis_usuarios")
        .select("plano, assinatura_status, data_renovacao, trial_started_at, trial_ends_at")
        .eq("id", user.id)
        .maybeSingle();

      const ativo = temAcessoProAtivo(perfilDb);
      return jsonResp(ativo ? 200 : 402, {
        acesso_ativo: ativo,
        assinatura_status: perfilDb?.assinatura_status || "inativo",
        trial_started_at: perfilDb?.trial_started_at || null,
        trial_ends_at: perfilDb?.trial_ends_at || null,
      });
    }

    if (action === "checkout") {
      if (
        body?.amount !== undefined ||
        body?.amount_total !== undefined ||
        body?.preco !== undefined ||
        body?.price !== undefined ||
        body?.trial !== undefined ||
        body?.trial_days !== undefined ||
        (body?.user_id && body.user_id !== user.id)
      ) {
        await registrarAuditoria(
          "TENTATIVA_ADULTERACAO_PRECO_OU_ID",
          "Cliente enviou parâmetros proibidos de preço, trial ou user_id divergente no checkout.",
          "/assinatura"
        );
        return jsonResp(403, {
          erro: "Operação bloqueada: parâmetros de preço ou identidade adulterados.",
        });
      }

      const ciclo = body?.ciclo === "mensal" ? "mensal" : "anual";
      const chaveConfig =
        ciclo === "mensal" ? "stripe_checkout_mensal_url" : "stripe_checkout_anual_url";
      const envName =
        ciclo === "mensal" ? "STRIPE_CHECKOUT_MENSAL_URL" : "STRIPE_CHECKOUT_ANUAL_URL";

      let baseCheckoutUrl = Deno.env.get(envName) || "";
      if (!baseCheckoutUrl) {
        const { data: cfgVal } = await adminClient.rpc("service_get_app_config", {
          p_chave: chaveConfig,
        });
        baseCheckoutUrl = typeof cfgVal === "string" ? cfgVal : "";
      }

      if (!baseCheckoutUrl) {
        return jsonResp(503, { erro: "Link oficial de assinatura não configurado no servidor." });
      }

      const emailNorm = String(user.email || "").trim().toLowerCase();
      const precoCentavos = ciclo === "anual" ? 11990 : 1490;
      const sep = baseCheckoutUrl.includes("?") ? "&" : "?";
      const checkoutUrl = `${baseCheckoutUrl}${sep}client_reference_id=${encodeURIComponent(
        user.id
      )}&prefilled_email=${encodeURIComponent(emailNorm)}`;

      return jsonResp(200, {
        sucesso: true,
        ciclo,
        preco_centavos: precoCentavos,
        moeda: "BRL",
        checkout_url: checkoutUrl,
      });
    }

    if (action === "voz-guard") {
      if (body?.user_id && body.user_id !== user.id) {
        await registrarAuditoria(
          "TENTATIVA_IDOR_VOZ",
          "Tentativa de executar comando de voz em nome de outro user_id.",
          "/voz"
        );
        return jsonResp(403, { erro: "Operação bloqueada: identidade divergente da sessão." });
      }

      // Hard Paywall: exige trial de 30 dias vigente OU assinatura Pro paga e ativa
      const { data: perfilDb } = await adminClient
        .from("perfis_usuarios")
        .select("plano, assinatura_status, data_renovacao, trial_ends_at")
        .eq("id", user.id)
        .maybeSingle();

      if (!temAcessoProAtivo(perfilDb)) {
        return jsonResp(402, {
          sucesso: false,
          codigo: "ASSINATURA_OBRIGATORIA",
          erro: "Seu período gratuito de 1 mês (30 dias) no VIDA Pro terminou. Assine para continuar usando o aplicativo.",
        });
      }

      const modo = ["receita", "adaptar", "estoque"].includes(String(body?.modo))
        ? String(body.modo)
        : "receita";

      const duracao = Number(body?.duracao_segundos || 0);
      if (!Number.isFinite(duracao) || duracao < 0 || duracao > 45) {
        return jsonResp(400, { erro: "Duração do áudio inválida (máximo de 45 segundos)." });
      }

      const textoBruto = String(body?.transcricao_navegador || "");
      if (textoBruto.length > 600) {
        return jsonResp(400, {
          erro: "Comando excede o tamanho máximo permitido (600 caracteres).",
        });
      }

      for (const regex of PADROES_PROMPT_INJECTION) {
        if (regex.test(textoBruto)) {
          await registrarAuditoria(
            "TENTATIVA_PROMPT_INJECTION_IA",
            "Comando bloqueado pelo filtro anti-extração de código/prompt.",
            "/voz"
          );
          return jsonResp(422, {
            erro: "Sou apenas o assistente culinário do App VIDA. Só posso processar alimentos, compras e receitas de cozinha.",
          });
        }
      }

      if (body?.audio_base64) {
        const b64 = String(body.audio_base64);
        const mime = String(body?.mime_type || "audio/webm")
          .split(";")[0]
          .trim()
          .toLowerCase();
        if (b64.length > 2_000_000 || !MIMES_AUDIO_PERMITIDOS.has(mime)) {
          await registrarAuditoria(
            "UPLOAD_AUDIO_INVALIDO_BLOQUEADO",
            `Arquivo rejeitado no canal de voz (mime: ${mime}, tam: ${b64.length}).`,
            "/voz"
          );
          return jsonResp(400, { erro: "Formato ou tamanho de áudio não permitido." });
        }
      }

      return jsonResp(200, {
        sucesso: true,
        validado_servidor: true,
        user_id_verificado: user.id,
        modo,
        transcricao_sanitizada: limparTexto(textoBruto, 600),
      });
    }

    return jsonResp(400, { erro: "Ação inválida." });
  } catch {
    return jsonResp(500, {
      erro: "Não foi possível processar sua solicitação com segurança no momento.",
    });
  }
});
