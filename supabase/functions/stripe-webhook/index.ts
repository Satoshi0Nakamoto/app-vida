// Edge Function Oficial 'stripe-webhook' v2 — Validação Criptográfica HMAC-SHA256 + Hard Paywall / Sem Reset de Trial
// Zero chaves hardcoded (segredo carregado de Deno.env ou private.app_config via service_role).
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.49.4";

const HEADERS_PADRAO: Record<string, string> = {
  "Content-Type": "application/json; charset=utf-8",
  "X-Content-Type-Options": "nosniff",
  "Cache-Control": "no-store",
};

function jsonResp(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), { status, headers: HEADERS_PADRAO });
}

function hexParaBytes(hex: string): Uint8Array | null {
  const limpo = hex.trim().toLowerCase();
  if (limpo.length === 0 || limpo.length % 2 !== 0 || !/^[0-9a-f]+$/.test(limpo)) {
    return null;
  }
  const bytes = new Uint8Array(limpo.length / 2);
  for (let i = 0; i < limpo.length; i += 2) {
    bytes[i / 2] = parseInt(limpo.slice(i, i + 2), 16);
  }
  return bytes;
}

function comparacaoTempoConstante(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function calcularHmacSha256Bytes(segredo: string, mensagem: string): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(segredo),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(mensagem));
  return new Uint8Array(sig);
}

const EVENTOS_ASSINATURA = new Set([
  "checkout.session.completed",
  "invoice.paid",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "invoice.payment_failed",
]);

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") {
    return jsonResp(405, { erro: "Método não permitido." });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
    if (!supabaseUrl || !serviceRoleKey) {
      return jsonResp(500, { erro: "Configuração interna indisponível." });
    }

    const adminClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const sigHeader =
      req.headers.get("stripe-signature") || req.headers.get("Stripe-Signature") || "";
    if (!sigHeader) {
      return jsonResp(401, { erro: "Cabeçalho Stripe-Signature ausente." });
    }

    const rawPayload = await req.text();

    let endpointSecret = (Deno.env.get("STRIPE_WEBHOOK_SECRET") || "").trim();
    if (!endpointSecret) {
      const { data: cfgSecret } = await adminClient.rpc("service_get_app_config", {
        p_chave: "stripe_webhook_secret",
      });
      endpointSecret = typeof cfgSecret === "string" ? cfgSecret.trim() : "";
    }

    if (!endpointSecret) {
      return jsonResp(503, { erro: "Segredo de webhook não configurado no servidor." });
    }

    let timestamp = 0;
    const assinaturasV1: string[] = [];
    for (const parte of sigHeader.split(",")) {
      const idx = parte.indexOf("=");
      if (idx <= 0) continue;
      const k = parte.slice(0, idx).trim();
      const v = parte.slice(idx + 1).trim();
      if (k === "t") timestamp = Number(v);
      else if (k === "v1" && v) assinaturasV1.push(v);
    }

    const agoraSegundos = Math.floor(Date.now() / 1000);
    if (!timestamp || assinaturasV1.length === 0 || Math.abs(agoraSegundos - timestamp) > 300) {
      return jsonResp(401, { erro: "Timestamp Stripe inválido ou expirado (anti-replay 300s)." });
    }

    const esperadoBytes = await calcularHmacSha256Bytes(
      endpointSecret,
      `${timestamp}.${rawPayload}`
    );

    const assinaturaValida = assinaturasV1.some((v1Hex) => {
      const recebidoBytes = hexParaBytes(v1Hex);
      return recebidoBytes ? comparacaoTempoConstante(recebidoBytes, esperadoBytes) : false;
    });

    if (!assinaturaValida) {
      return jsonResp(401, { erro: "Assinatura HMAC-SHA256 inválida." });
    }

    const evento = JSON.parse(rawPayload);
    const tipo = String(evento?.type || "");
    if (!EVENTOS_ASSINATURA.has(tipo)) {
      return jsonResp(200, { received: true, ignored: true, event: tipo });
    }

    const obj = evento?.data?.object || {};
    const rawUserId = String(
      obj.client_reference_id ||
        obj.metadata?.user_id ||
        obj.subscription_details?.metadata?.user_id ||
        ""
    ).trim();
    const userIdValido = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      rawUserId
    )
      ? rawUserId
      : "";

    const email = String(
      obj.customer_details?.email || obj.customer_email || obj.metadata?.email || ""
    )
      .trim()
      .toLowerCase();

    const stripeCustomerId =
      typeof obj.customer === "string" ? obj.customer : String(obj.customer?.id || "");
    const stripeSubscriptionId =
      typeof obj.subscription === "string"
        ? obj.subscription
        : obj.object === "subscription"
        ? String(obj.id || "")
        : "";

    const moeda = String(obj.currency || "brl").toLowerCase();
    const valorCentavos = Number(
      obj.amount_total ??
        obj.amount_paid ??
        obj.plan?.amount ??
        obj.items?.data?.[0]?.price?.unit_amount ??
        0
    );
    const intervalo = String(
      obj.plan?.interval ||
        obj.items?.data?.[0]?.price?.recurring?.interval ||
        obj.lines?.data?.[0]?.price?.recurring?.interval ||
        ""
    ).toLowerCase();

    const cicloPlano: "anual" | "mensal" =
      intervalo === "year" || valorCentavos >= 11990 ? "anual" : "mensal";

    // Localiza o perfil por user_id (client_reference_id), stripe_customer_id ou e-mail normalizado
    let perfilAlvo: {
      id: string;
      trial_ends_at: string | null;
      assinatura_status: string;
    } | null = null;

    if (userIdValido) {
      const { data: porId } = await adminClient
        .from("perfis_usuarios")
        .select("id, trial_ends_at, assinatura_status")
        .eq("id", userIdValido)
        .maybeSingle();
      if (porId?.id) perfilAlvo = porId;
    }

    if (!perfilAlvo && stripeCustomerId) {
      const { data: porCus } = await adminClient
        .from("perfis_usuarios")
        .select("id, trial_ends_at, assinatura_status")
        .eq("stripe_customer_id", stripeCustomerId)
        .maybeSingle();
      if (porCus?.id) perfilAlvo = porCus;
    }

    if (!perfilAlvo && email) {
      const { data: porEmail } = await adminClient
        .from("perfis_usuarios")
        .select("id, trial_ends_at, assinatura_status")
        .eq("email", email)
        .maybeSingle();
      if (porEmail?.id) perfilAlvo = porEmail;
    }

    if (!perfilAlvo) {
      return jsonResp(200, {
        received: true,
        matched: false,
        event: tipo,
      });
    }

    // Regra anti-fraude: o trial único de 30 dias já é concedido no cadastro vinculado ao e-mail.
    // Eventos sem pagamento efetivo (valor 0 / trialing) NUNCA reiniciam nem estendem o trial_ends_at!
    const eventoSemCobranca =
      obj.status === "trialing" ||
      (tipo === "checkout.session.completed" && valorCentavos === 0) ||
      (tipo === "invoice.paid" && valorCentavos === 0);

    const precoMinimo = cicloPlano === "anual" ? 11990 : 1490;
    const ehEventoCobranca = tipo === "checkout.session.completed" || tipo === "invoice.paid";

    if (ehEventoCobranca && !eventoSemCobranca && (moeda !== "brl" || valorCentavos < precoMinimo)) {
      return jsonResp(422, {
        erro: `Valor recebido (${valorCentavos} ${moeda}) abaixo da tabela oficial.`,
      });
    }

    const trialInternoAindaVigente =
      Boolean(perfilAlvo.trial_ends_at) &&
      new Date(perfilAlvo.trial_ends_at).getTime() > Date.now();

    let plano: "pro" | "free" = "pro";
    let assinaturaStatus: "ativo" | "inativo" | "trialing" | "cancelado" | "inadimplente" = "ativo";

    if (tipo === "customer.subscription.deleted") {
      plano = trialInternoAindaVigente ? "pro" : "free";
      assinaturaStatus = "cancelado";
    } else if (tipo === "invoice.payment_failed") {
      plano = "free";
      assinaturaStatus = "inadimplente";
    } else if (
      obj.status === "canceled" ||
      obj.status === "unpaid" ||
      obj.status === "incomplete_expired"
    ) {
      plano = "free";
      assinaturaStatus = "cancelado";
    } else if (eventoSemCobranca) {
      // Nunca ativa status 'ativo' nem renova prazo sem pagamento real
      plano = trialInternoAindaVigente ? "pro" : "free";
      assinaturaStatus = trialInternoAindaVigente ? "trialing" : "inativo";
    }

    const periodEndEpoch = obj.current_period_end || obj.lines?.data?.[0]?.period?.end || null;
    const dataRenovacao =
      assinaturaStatus === "ativo"
        ? periodEndEpoch
          ? new Date(Number(periodEndEpoch) * 1000).toISOString()
          : new Date(
              Date.now() + (cicloPlano === "anual" ? 365 : 30) * 86400000
            ).toISOString()
        : null;

    // Nunca altera trial_started_at nem trial_ends_at
    const payloadUpdate: Record<string, unknown> = {
      plano,
      assinatura_status: assinaturaStatus,
      ciclo_plano: cicloPlano,
      data_renovacao: dataRenovacao,
    };
    if (stripeCustomerId) payloadUpdate.stripe_customer_id = stripeCustomerId;
    if (stripeSubscriptionId) payloadUpdate.stripe_subscription_id = stripeSubscriptionId;

    const { error: upErr } = await adminClient
      .from("perfis_usuarios")
      .update(payloadUpdate)
      .eq("id", perfilAlvo.id);

    if (upErr) {
      return jsonResp(500, { erro: "Falha ao atualizar status da assinatura." });
    }

    await adminClient.from("security_audit_logs").insert({
      user_id: perfilAlvo.id,
      evento: "STRIPE_WEBHOOK_ASSINATURA",
      detalhe: `Evento ${tipo} -> plano=${plano}, status=${assinaturaStatus}, ciclo=${cicloPlano}`,
      rota: "/functions/v1/stripe-webhook",
    });

    return jsonResp(200, {
      received: true,
      updated: true,
      event: tipo,
      plano,
      assinatura_status: assinaturaStatus,
    });
  } catch {
    return jsonResp(500, { erro: "Erro interno ao processar webhook." });
  }
});
