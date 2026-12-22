import { createClient } from '@supabase/supabase-js';

// ZERO chaves ou IDs reais ficam escritos no código-fonte que vai para o GitHub!
// Localmente, os valores vêm do arquivo .env (bloqueado no .gitignore).
// No GitHub, eles ficam guardados criptografados em: Settings > Secrets and variables > Actions.
export const SUPABASE_PROJECT_URL = (import.meta.env.VITE_SUPABASE_URL || '').trim();
export const SUPABASE_PUBLISHABLE_KEY = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || '').trim();

export const SUPABASE_CONFIGURADO = Boolean(SUPABASE_PROJECT_URL && SUPABASE_PUBLISHABLE_KEY);

export const supabase = createClient(
  SUPABASE_PROJECT_URL || 'https://placeholder-configure-env.supabase.co',
  SUPABASE_PUBLISHABLE_KEY || 'public-placeholder-configure-github-secrets',
  {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      // Desativado no auto-init para evitar corrida tripla com React.StrictMode que consumia o code_verifier PKCE antes do callback único
      detectSessionInUrl: false,
      flowType: 'pkce',
    },
  }
);

/**
 * Resolve e blinda rotas de webhook do n8n para uso seguro no PC e no celular:
 * - Usa por padrão as rotas internas do proxy (/api/n8n/voz e /api/n8n/nota-fiscal);
 * - Bloqueia qualquer endereço local/loopback ou porta 5678 no navegador (evita falha de localhost no celular);
 * - Bloqueia URLs HTTP inseguras quando o app roda em HTTPS (evita bloqueio de Mixed Content no celular).
 */
function resolverRotaProxyN8n(
  urlConfigurada: string | undefined,
  rotaInternaPadrao: '/api/n8n/voz' | '/api/n8n/nota-fiscal' | '/api/n8n/tts'
): string {
  const candidata = (urlConfigurada || '').trim();
  if (!candidata) return rotaInternaPadrao;
  if (candidata.startsWith('/')) return candidata;

  try {
    const parsed = new URL(candidata);
    const host = parsed.hostname.toLowerCase();

    const ehHostLocalOuPortaN8n =
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host === '[::1]' ||
      parsed.port === '5678';

    if (ehHostLocalOuPortaN8n) {
      return rotaInternaPadrao;
    }

    if (
      typeof window !== 'undefined' &&
      window.location.protocol === 'https:' &&
      parsed.protocol === 'http:'
    ) {
      return rotaInternaPadrao;
    }

    return candidata;
  } catch {
    return rotaInternaPadrao;
  }
}

export const N8N_VOZ_WEBHOOK_URL = resolverRotaProxyN8n(
  import.meta.env.VITE_N8N_VOZ_WEBHOOK_URL,
  '/api/n8n/voz'
);

export const N8N_NOTA_WEBHOOK_URL = resolverRotaProxyN8n(
  import.meta.env.VITE_N8N_NOTA_WEBHOOK_URL,
  '/api/n8n/nota-fiscal'
);

export const N8N_TTS_WEBHOOK_URL = resolverRotaProxyN8n(
  import.meta.env.VITE_N8N_TTS_WEBHOOK_URL,
  '/api/n8n/tts'
);

export const TELEGRAM_BOT_USERNAME =
  import.meta.env.VITE_TELEGRAM_BOT_USERNAME || 'Vida_de_bot';

/**
 * Anexa automaticamente o JWT da sessão ativa para validação de assinatura/trial de 30 dias nas rotas /api/*
 */
export async function obterHeadersJsonAutenticados(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  try {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (session?.access_token) {
      headers['Authorization'] = `Bearer ${session.access_token}`;
    }
  } catch {
    // mantém cabeçalho JSON padrão
  }
  return headers;
}
