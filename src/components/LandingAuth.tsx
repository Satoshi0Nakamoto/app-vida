import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Leaf,
  Mic,
  Sparkles,
  ShieldCheck,
  Send,
  Mail,
  Lock,
  ArrowRight,
  CheckCircle2,
  Smartphone,
  AlertTriangle,
  Eye,
  EyeOff,
  KeyRound,
  Copy,
  ExternalLink,
  RefreshCw,
} from 'lucide-react';
import {
  supabase,
  SUPABASE_PROJECT_URL,
  SUPABASE_PUBLISHABLE_KEY,
} from '../lib/supabase';
import {
  contemPayloadMalicioso,
  mensagemErroSegura,
  sanitizarTextoCurto,
  validarEmailRealAntiFake,
  validarSenhaForteAntiVazamento,
} from '../lib/security';
import type { PaginaLegalTipo } from './PaginasLegaisModal';

interface LandingAuthProps {
  onEntrarDemo?: () => void;
  erroCallbackInicial?: string | null;
  onAbrirPaginaLegal?: (aba: PaginaLegalTipo) => void;
  onRecuperacaoSenhaAtiva?: () => void;
}

type ModoAuthEmail = 'login' | 'magic' | 'cadastro' | 'recuperar';

const GOOGLE_CLIENT_ID = (import.meta.env.VITE_GOOGLE_CLIENT_ID || '').trim();
const TURNSTILE_SITE_KEY = (import.meta.env.VITE_TURNSTILE_SITE_KEY || '').trim();

/**
 * Preserva o code_verifier PKCE salvo no localStorage caso uma nova chamada
 * (ex.: signInWithOtp / resetPasswordForEmail / signUp) falhe com 429 rate-limit,
 * garantindo que o link já enviado ao Gmail do usuário continue funcionando!
 */
async function executarComProtecaoVerifierPkce<T extends { error: any }>(
  operacao: () => Promise<T>
): Promise<T> {
  const backupVerifiers: Array<[string, string]> = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.endsWith('-code-verifier')) {
        const v = localStorage.getItem(k);
        if (v) backupVerifiers.push([k, v]);
      }
    }
  } catch {
    // prossegue normalmente se localStorage estiver restrito
  }

  const resultado = await operacao();

  if (resultado?.error && backupVerifiers.length > 0) {
    try {
      for (const [k, v] of backupVerifiers) {
        localStorage.setItem(k, v);
      }
    } catch {
      // fallback silencioso
    }
  }

  return resultado;
}

const GoogleLogoSVG: React.FC<{ className?: string }> = ({ className = 'w-5 h-5' }) => (
  <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
    <path
      fill="#4285F4"
      d="M23.49 12.275c0-.85-.075-1.675-.215-2.475H12v4.69h6.45c-.28 1.49-1.125 2.755-2.395 3.6v2.99h3.875c2.265-2.085 3.56-5.155 3.56-8.805Z"
    />
    <path
      fill="#34A853"
      d="M12 24c3.24 0 5.955-1.075 7.94-2.92l-3.875-2.99c-1.075.72-2.45 1.15-4.065 1.15-3.125 0-5.77-2.11-6.715-4.945H1.28v3.09C3.255 21.305 7.31 24 12 24Z"
    />
    <path
      fill="#FBBC05"
      d="M5.285 14.295A7.21 7.21 0 0 1 4.91 12c0-.8.14-1.575.375-2.295v-3.09H1.28A11.99 11.99 0 0 0 0 12c0 1.935.465 3.765 1.28 5.385l4.005-3.09Z"
    />
    <path
      fill="#EA4335"
      d="M12 4.76c1.76 0 3.34.605 4.585 1.795l3.435-3.435C17.95 1.185 15.235 0 12 0 7.31 0 3.255 2.695 1.28 6.615l4.005 3.09C6.23 6.87 8.875 4.76 12 4.76Z"
    />
  </svg>
);

export const LandingAuth: React.FC<LandingAuthProps> = ({
  erroCallbackInicial,
  onAbrirPaginaLegal,
  onRecuperacaoSenhaAtiva,
}) => {
  const [modoAuth, setModoAuth] = useState<ModoAuthEmail>('login');
  const [nome, setNome] = useState('');
  const [email, setEmail] = useState('');
  const [senha, setSenha] = useState('');
  const [mostrarSenha, setMostrarSenha] = useState(false);
  const [honeypotBot, setHoneypotBot] = useState('');
  const [captchaToken, setCaptchaToken] = useState<string | undefined>(undefined);

  // Assistente interativo caso o provedor Google ainda não tenha Client ID/Secret no painel Supabase
  const [googleHabilitadoServidor, setGoogleHabilitadoServidor] = useState<boolean | null>(null);
  const [mostrarGuiaGoogle, setMostrarGuiaGoogle] = useState(false);
  const [motivoPendenciaGoogle, setMotivoPendenciaGoogle] = useState<
    'missing_secret' | 'provider_disabled' | null
  >(null);
  const [copiadoCampoGoogle, setCopiadoCampoGoogle] = useState<
    'callback' | 'origem' | 'redirect_supabase' | null
  >(null);

  // Atalho 1-clique para definir senha quando a conta já existe sem senha gravada
  const [sugerirDefinicaoSenhaRapida, setSugerirDefinicaoSenhaRapida] = useState(false);

  // Suporte adicional a código OTP de 6 dígitos enviado por e-mail
  const [aguardandoOtp, setAguardandoOtp] = useState<{
    email: string;
    tipo: 'email' | 'signup' | 'recovery';
  } | null>(null);
  const [codigoOtp, setCodigoOtp] = useState('');
  const [verificandoOtp, setVerificandoOtp] = useState(false);
  const [cooldownSegundos, setCooldownSegundos] = useState(0);

  const abriuTelaTsRef = useRef<number>(Date.now());
  const emailInputRef = useRef<HTMLInputElement | null>(null);
  const turnstileContainerRef = useRef<HTMLDivElement | null>(null);
  const turnstileWidgetIdRef = useRef<string | null>(null);
  const [carregandoGoogle, setCarregandoGoogle] = useState(false);
  const [carregandoEmail, setCarregandoEmail] = useState(false);
  const [ultimoEnvioTs, setUltimoEnvioTs] = useState(0);
  const [mensagem, setMensagem] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(
    erroCallbackInicial ? { tipo: 'erro', texto: erroCallbackInicial } : null
  );

  // Extrai dinamicamente a URL de Callback e o link do painel Supabase a partir de VITE_SUPABASE_URL (zero IDs hardcoded)
  const dadosConfigGoogle = useMemo(() => {
    const base = SUPABASE_PROJECT_URL.replace(/\/+$/, '');
    const callbackUrl = base ? `${base}/auth/v1/callback` : '';
    let dashboardProvidersUrl = 'https://supabase.com/dashboard';
    let dashboardUrlConfig = 'https://supabase.com/dashboard';
    try {
      if (base) {
        const host = new URL(base).hostname;
        const ref = host.split('.')[0];
        if (ref && ref !== 'placeholder-configure-env') {
          dashboardProvidersUrl = `https://supabase.com/dashboard/project/${ref}/auth/providers?provider=Google`;
          dashboardUrlConfig = `https://supabase.com/dashboard/project/${ref}/auth/url-configuration`;
        }
      }
    } catch {
      // mantém URL padrão do dashboard
    }
    const origemAtual = window.location.origin;
    const redirectWildcard = origemAtual.includes('.trycloudflare.com')
      ? 'https://*.trycloudflare.com/**'
      : `${origemAtual}/**`;
    return {
      callbackUrl,
      origemLocal: origemAtual,
      redirectWildcard,
      dashboardProvidersUrl,
      dashboardUrlConfig,
    };
  }, []);

  // Consulta silenciosamente se o provedor Google OAuth já está ativo no Supabase
  useEffect(() => {
    if (!SUPABASE_PROJECT_URL || !SUPABASE_PUBLISHABLE_KEY) return;
    let ativo = true;
    fetch(`${SUPABASE_PROJECT_URL}/auth/v1/settings`, {
      headers: { apikey: SUPABASE_PUBLISHABLE_KEY },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((settings) => {
        if (ativo && settings) {
          setGoogleHabilitadoServidor(Boolean(settings?.external?.google));
        }
      })
      .catch(() => {});
    return () => {
      ativo = false;
    };
  }, []);

  // Contagem regressiva de 60s após envio de e-mail para proteger o code_verifier PKCE ativo
  useEffect(() => {
    if (cooldownSegundos <= 0) return;
    const timer = window.setInterval(() => {
      setCooldownSegundos((s) => (s <= 1 ? 0 : s - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldownSegundos]);

  // Google Identity Services (One-Tap com Nonce Hex SHA-256 compatível com Supabase GoTrue)
  useEffect(() => {
    if (!GOOGLE_CLIENT_ID || googleHabilitadoServidor === false) return;
    let cancelado = false;

    const gerarNonceParHex = async (): Promise<[string, string]> => {
      const bytes = crypto.getRandomValues(new Uint8Array(32));
      const nonceHex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
      const encoded = new TextEncoder().encode(nonceHex);
      const hashBuffer = await crypto.subtle.digest('SHA-256', encoded);
      const hashedNonce = Array.from(new Uint8Array(hashBuffer), (b) =>
        b.toString(16).padStart(2, '0')
      ).join('');
      return [nonceHex, hashedNonce];
    };

    const inicializarGoogleOneTap = async () => {
      if (cancelado || !(window as any).google?.accounts?.id) return;
      const [nonce, hashedNonce] = await gerarNonceParHex();
      (window as any).google.accounts.id.initialize({
        client_id: GOOGLE_CLIENT_ID,
        nonce: hashedNonce,
        use_fedcm_for_prompt: true,
        callback: async (response: { credential: string }) => {
          setCarregandoGoogle(true);
          setMensagem(null);
          const { error } = await supabase.auth.signInWithIdToken({
            provider: 'google',
            token: response.credential,
            nonce,
          });
          if (error) {
            setMensagem({ tipo: 'erro', texto: mensagemErroSegura(error) });
          }
          setCarregandoGoogle(false);
        },
      });
      (window as any).google.accounts.id.prompt();
    };

    const existente = document.querySelector<HTMLScriptElement>(
      'script[src="https://accounts.google.com/gsi/client"]'
    );
    if (existente) {
      if ((window as any).google?.accounts?.id) {
        inicializarGoogleOneTap();
      } else {
        existente.addEventListener('load', inicializarGoogleOneTap, { once: true });
      }
      return () => {
        cancelado = true;
      };
    }

    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = inicializarGoogleOneTap;
    document.head.appendChild(script);

    return () => {
      cancelado = true;
    };
  }, [googleHabilitadoServidor]);

  const copiarTextoGuiaGoogle = async (
    texto: string,
    campo: 'callback' | 'origem' | 'redirect_supabase'
  ) => {
    try {
      await navigator.clipboard.writeText(texto);
      setCopiadoCampoGoogle(campo);
      setTimeout(() => setCopiadoCampoGoogle(null), 2200);
    } catch {
      // fallback silencioso
    }
  };

  const handleGoogleLogin = async () => {
    setCarregandoGoogle(true);
    setMensagem(null);

    try {
      const checkResp = await fetch(`${SUPABASE_PROJECT_URL}/auth/v1/settings`, {
        headers: { apikey: SUPABASE_PUBLISHABLE_KEY },
      });
      if (checkResp.ok) {
        const settings = await checkResp.json();
        const ativoAgora = Boolean(settings?.external?.google);
        setGoogleHabilitadoServidor(ativoAgora);
        if (!ativoAgora) {
          setMotivoPendenciaGoogle('provider_disabled');
          setCarregandoGoogle(false);
          setMostrarGuiaGoogle(true);
          return;
        }
      }

      // Gera a URL PKCE sem sair da página para validar antes se o Client Secret está preenchido no Supabase
      const { data, error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: `${window.location.origin}/auth/callback`,
          skipBrowserRedirect: true,
          queryParams: {
            prompt: 'select_account',
          },
        },
      });
      if (error || !data?.url) throw error || new Error('Falha ao preparar URL Google OAuth.');

      try {
        const probe = await fetch(data.url, { method: 'GET', redirect: 'manual' });
        if (probe.type !== 'opaqueredirect' && probe.status >= 400) {
          const errJson = await probe.json().catch(() => ({}));
          const rawErr = String(
            errJson?.msg || errJson?.error_description || errJson?.message || ''
          );
          setMotivoPendenciaGoogle(
            /missing\s+oauth\s+secret/i.test(rawErr) ? 'missing_secret' : 'provider_disabled'
          );
          setMostrarGuiaGoogle(true);
          setCarregandoGoogle(false);
          return;
        }
      } catch {
        // Caso o navegador bloqueie inspeção cross-origin do redirect 302 para accounts.google.com, prossegue normalmente
      }

      setMostrarGuiaGoogle(false);
      window.location.assign(data.url);
    } catch (err) {
      setMensagem({
        tipo: 'erro',
        texto: mensagemErroSegura(err, 'Não foi possível iniciar a conexão com o Google.'),
      });
      setCarregandoGoogle(false);
    }
  };

  // Suporte automático ao Cloudflare Turnstile Anti-Bot se VITE_TURNSTILE_SITE_KEY estiver configurada
  useEffect(() => {
    if (!TURNSTILE_SITE_KEY) return;

    const renderWidget = () => {
      const ts = (window as any).turnstile;
      if (!ts || !turnstileContainerRef.current || turnstileWidgetIdRef.current) return;
      turnstileWidgetIdRef.current = ts.render(turnstileContainerRef.current, {
        sitekey: TURNSTILE_SITE_KEY,
        callback: (token: string) => setCaptchaToken(token),
        'expired-callback': () => setCaptchaToken(undefined),
      });
    };

    if ((window as any).turnstile) {
      renderWidget();
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.async = true;
    script.defer = true;
    script.onload = renderWidget;
    document.head.appendChild(script);
  }, []);

  const trocarModoAuth = (novoModo: ModoAuthEmail) => {
    setModoAuth(novoModo);
    setMensagem(null);
    setSugerirDefinicaoSenhaRapida(false);
    setAguardandoOtp(null);
    setCodigoOtp('');
  };

  const dispararLinkDefinicaoSenha = async (emailAlvo: string) => {
    const emailLimpo = emailAlvo.trim().toLowerCase();
    const checagem = validarEmailRealAntiFake(emailLimpo, false);
    if (!checagem.valido) {
      setMensagem({ tipo: 'erro', texto: checagem.erro || 'Informe seu Gmail/e-mail acima.' });
      emailInputRef.current?.focus();
      return;
    }

    if (cooldownSegundos > 0) {
      setMensagem({
        tipo: 'ok',
        texto: `Link já enviado para ${emailLimpo}! Abra seu Gmail neste navegador e clique no link (reenvio em ${cooldownSegundos}s).`,
      });
      return;
    }

    setCarregandoEmail(true);
    setMensagem(null);
    setSugerirDefinicaoSenhaRapida(false);
    try {
      const { error } = await executarComProtecaoVerifierPkce(() =>
        supabase.auth.resetPasswordForEmail(emailLimpo, {
          redirectTo: `${window.location.origin}/auth/callback?fluxo=recuperar-senha`,
          captchaToken,
        })
      );
      if (error) throw error;
      setModoAuth('recuperar');
      setCooldownSegundos(60);
      setAguardandoOtp({ email: emailLimpo, tipo: 'recovery' });
      setMensagem({
        tipo: 'ok',
        texto: `Pronto! Enviamos o link para ${emailLimpo}. Abra seu Gmail neste mesmo navegador, clique no link e grave sua nova senha!`,
      });
    } catch (err) {
      setMensagem({
        tipo: 'erro',
        texto: mensagemErroSegura(err, 'Não foi possível enviar o link de definição de senha.'),
      });
    } finally {
      setCarregandoEmail(false);
    }
  };

  const handleVerificarCodigoOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!aguardandoOtp) return;

    const tokenLimpo = codigoOtp.replace(/\s+/g, '').trim();
    if (!/^\d{6,8}$/.test(tokenLimpo)) {
      setMensagem({
        tipo: 'erro',
        texto: 'Digite os 6 dígitos numéricos do código recebido no seu e-mail.',
      });
      return;
    }

    setVerificandoOtp(true);
    setMensagem(null);
    try {
      const { error } = await supabase.auth.verifyOtp({
        email: aguardandoOtp.email,
        token: tokenLimpo,
        type: aguardandoOtp.tipo,
      });
      if (error) throw error;

      if (aguardandoOtp.tipo === 'recovery' && onRecuperacaoSenhaAtiva) {
        onRecuperacaoSenhaAtiva();
      }
    } catch (err) {
      setMensagem({
        tipo: 'erro',
        texto: mensagemErroSegura(
          err,
          'Código inválido ou expirado. Verifique o último e-mail recebido.'
        ),
      });
    } finally {
      setVerificandoOtp(false);
    }
  };

  const handleSubmitEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    setMensagem(null);
    setSugerirDefinicaoSenhaRapida(false);

    // 1. Armadilha Honeypot invisível contra robôs
    if (honeypotBot.trim() !== '') {
      setMensagem({
        tipo: 'erro',
        texto: 'Atividade automatizada bloqueada pelo escudo anti-bot.',
      });
      return;
    }

    // 2. Proteção contra clique duplo durante envio de e-mail (preserva code_verifier PKCE)
    if (modoAuth !== 'login' && cooldownSegundos > 0) {
      setMensagem({
        tipo: 'ok',
        texto: `O link seguro já foi enviado ao seu Gmail! Abra o e-mail recebido neste navegador (novo envio liberado em ${cooldownSegundos}s).`,
      });
      return;
    }

    // 3. Rate-limit local anti-força-bruta
    const agora = Date.now();
    if (agora - ultimoEnvioTs < 2000) {
      setMensagem({
        tipo: 'erro',
        texto: 'Aguarde um instante antes de tentar novamente.',
      });
      return;
    }

    // 4. Bloqueio de e-mail descartável/temporário e aliases (+fake1@gmail.com no cadastro)
    const checagemEmail = validarEmailRealAntiFake(email, modoAuth === 'cadastro');
    if (!checagemEmail.valido) {
      setMensagem({
        tipo: 'erro',
        texto: checagemEmail.erro || 'Informe um e-mail pessoal válido.',
      });
      return;
    }

    if (TURNSTILE_SITE_KEY && !captchaToken) {
      setMensagem({
        tipo: 'erro',
        texto: 'Confirme a verificação anti-robô antes de continuar.',
      });
      return;
    }

    if (modoAuth === 'cadastro') {
      if (contemPayloadMalicioso(nome)) {
        setMensagem({
          tipo: 'erro',
          texto: 'Bloqueado por segurança: tags HTML ou scripts não são permitidos no nome.',
        });
        return;
      }
      const validacaoSenha = validarSenhaForteAntiVazamento(senha);
      if (!validacaoSenha.valida) {
        setMensagem({
          tipo: 'erro',
          texto: validacaoSenha.erro || 'Escolha uma senha forte com pelo menos 8 caracteres.',
        });
        return;
      }
    }

    setUltimoEnvioTs(agora);
    setCarregandoEmail(true);

    try {
      const emailLimpo = email.trim().toLowerCase();

      // 5. Validação no Servidor (Edge Function vida-gateway v5 via RPC blindada)
      if (modoAuth === 'cadastro' || modoAuth === 'magic' || modoAuth === 'recuperar') {
        const tempoPreenchimentoMs = Math.max(800, Date.now() - abriuTelaTsRef.current);
        const { data: precheck, error: preErr } = await supabase.functions.invoke(
          'vida-gateway',
          {
            body: {
              action: 'precheck-signup',
              modo: modoAuth,
              email: emailLimpo,
              honeypot: honeypotBot,
              tempo_preenchimento_ms: tempoPreenchimentoMs,
            },
          }
        );

        if (preErr || (precheck && precheck.permitido === false)) {
          setMensagem({
            tipo: 'erro',
            texto:
              precheck?.erro ||
              mensagemErroSegura(
                preErr,
                'Limite de segurança atingido temporariamente. Tente entrar com sua senha ou aguarde alguns instantes.'
              ),
          });
          return;
        }
      }

      if (modoAuth === 'login') {
        const { error } = await supabase.auth.signInWithPassword({
          email: emailLimpo,
          password: senha,
          options: { captchaToken },
        });
        if (error) {
          const msgLower = String(error.message || '').toLowerCase();
          if (msgLower.includes('invalid login credentials') || msgLower.includes('invalid_credentials')) {
            setSugerirDefinicaoSenhaRapida(true);
          }
          throw error;
        }
      } else if (modoAuth === 'magic') {
        const { error } = await executarComProtecaoVerifierPkce(() =>
          supabase.auth.signInWithOtp({
            email: emailLimpo,
            options: {
              emailRedirectTo: `${window.location.origin}/auth/callback`,
              captchaToken,
            },
          })
        );
        if (error) throw error;
        setCooldownSegundos(60);
        setAguardandoOtp({ email: emailLimpo, tipo: 'email' });
        setMensagem({
          tipo: 'ok',
          texto:
            'Enviamos o link de acesso para seu e-mail! Clique no link neste mesmo navegador (sem clicar duas vezes) para entrar direto.',
        });
      } else if (modoAuth === 'recuperar') {
        const { error } = await executarComProtecaoVerifierPkce(() =>
          supabase.auth.resetPasswordForEmail(emailLimpo, {
            redirectTo: `${window.location.origin}/auth/callback?fluxo=recuperar-senha`,
            captchaToken,
          })
        );
        if (error) throw error;
        setCooldownSegundos(60);
        setAguardandoOtp({ email: emailLimpo, tipo: 'recovery' });
        setMensagem({
          tipo: 'ok',
          texto:
            'Enviamos o link para definir/redefinir sua senha! Abra seu Gmail neste mesmo navegador e clique no link recebido.',
        });
      } else {
        const nomeSeguro = sanitizarTextoCurto(nome, 60) || 'Chef VIDA';
        const { data, error } = await executarComProtecaoVerifierPkce(() =>
          supabase.auth.signUp({
            email: emailLimpo,
            password: senha,
            options: {
              emailRedirectTo: `${window.location.origin}/auth/callback`,
              data: { nome: nomeSeguro },
              captchaToken,
            },
          })
        );
        if (error) throw error;

        if (
          data.user &&
          Array.isArray(data.user.identities) &&
          data.user.identities.length === 0
        ) {
          setModoAuth('recuperar');
          setSugerirDefinicaoSenhaRapida(true);
          setMensagem({
            tipo: 'erro',
            texto:
              'Este Gmail/e-mail já possui conta confirmada no App VIDA! Clique no botão abaixo para gravar sua nova senha.',
          });
          return;
        }

        if (data.user && !data.session) {
          setCooldownSegundos(60);
          setAguardandoOtp({ email: emailLimpo, tipo: 'signup' });
          setMensagem({
            tipo: 'ok',
            texto:
              'Conta criada com segurança! Clique no link enviado ao seu Gmail neste mesmo navegador para ativar e entrar.',
          });
        }
      }
    } catch (err) {
      setMensagem({
        tipo: 'erro',
        texto: mensagemErroSegura(err, 'Não foi possível autenticar. Verifique seus dados.'),
      });
    } finally {
      if (TURNSTILE_SITE_KEY && (window as any).turnstile && turnstileWidgetIdRef.current) {
        try {
          (window as any).turnstile.reset(turnstileWidgetIdRef.current);
          setCaptchaToken(undefined);
        } catch {
          // ignora erro de reset do widget
        }
      }
      setCarregandoEmail(false);
    }
  };

  return (
    <div className="min-h-screen px-4 py-8 md:py-14 flex flex-col items-center justify-center">
      <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
        {/* Coluna Hero Apple Clean */}
        <div className="lg:col-span-7 space-y-6 animate-spring">
          <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full glass-subtle text-emerald-800 text-xs font-semibold tracking-wide">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            ASSISTENTE INTELIGENTE DE COZINHA • DESPERDÍCIO ZERO
          </div>

          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-emerald-400 to-emerald-600 flex items-center justify-center text-white shadow-lg shadow-emerald-500/25">
              <Leaf className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-slate-900">
                App VIDA
              </h1>
              <p className="text-sm text-slate-500 font-medium">
                Sua bancada inteligente contra o desperdício de alimentos
              </p>
            </div>
          </div>

          <p className="text-lg sm:text-xl text-slate-700 leading-relaxed">
            Em média, uma casa joga fora mais de <strong className="text-slate-900">R$ 150/mês</strong>{' '}
            em alimentos esquecidos na geladeira. O <strong className="text-emerald-700">VIDA</strong>{' '}
            controla validades com semáforo visual, cria receitas por voz em até 45s e te avisa às{' '}
            <strong className="text-slate-900">09h00 no Telegram</strong> antes de qualquer comida
            estragar.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="glass-card rounded-2xl p-4 flex items-start gap-3">
              <div className="p-2.5 rounded-xl bg-emerald-100/80 text-emerald-700">
                <Mic className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-semibold text-slate-900 text-sm">Receitas & Compras por Voz</h3>
                <p className="text-xs text-slate-600 mt-0.5">
                  Modo híbrido econômico com Gemini + abatimento por potes medidores (ex.: pote de
                  arroz 40g).
                </p>
              </div>
            </div>

            <div className="glass-card rounded-2xl p-4 flex items-start gap-3">
              <div className="p-2.5 rounded-xl bg-emerald-100/80 text-emerald-700">
                <Smartphone className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-semibold text-slate-900 text-sm">Modo Mãos Ocupadas</h3>
                <p className="text-xs text-slate-600 mt-0.5">
                  Tela sempre acesa na bancada (Wake Lock), letras amplas e timers clicáveis nos
                  passos.
                </p>
              </div>
            </div>

            <div className="glass-card rounded-2xl p-4 flex items-start gap-3">
              <div className="p-2.5 rounded-xl bg-emerald-100/80 text-emerald-700">
                <Send className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-semibold text-slate-900 text-sm">Resumo às 09h00 no Telegram</h3>
                <p className="text-xs text-slate-600 mt-0.5">
                  Botões rápidos de 1 clique: Já consumi, Congelei (+30 dias) ou Ver Receita.
                </p>
              </div>
            </div>

            <div className="glass-card rounded-2xl p-4 flex items-start gap-3">
              <div className="p-2.5 rounded-xl bg-emerald-100/80 text-emerald-700">
                <Sparkles className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-semibold text-slate-900 text-sm">
                  1 Mês (30 Dias) Grátis no Pro
                </h3>
                <p className="text-xs text-slate-600 mt-0.5">
                  Crie sua conta e tenha o VIDA Pro completo por 30 dias. Após 1 mês, assine por R$
                  14,90/mês ou R$ 119,90/ano para continuar.
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Coluna Card de Acesso Protegido com PKCE */}
        <div className="lg:col-span-5">
          <div className="glass-card rounded-3xl p-6 sm:p-7 space-y-4 animate-spring">
            <div className="flex items-center justify-between">
              <div>
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold uppercase tracking-wider">
                  <Sparkles className="w-3 h-3" />
                  1 Mês (30 Dias) Grátis no VIDA Pro
                </span>
                <h2 className="text-2xl font-bold text-slate-900 mt-1">Entrar na sua Cozinha</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  30 dias de acesso Pro completo para novas contas • Após o prazo, assine para
                  continuar
                </p>
              </div>
              <ShieldCheck className="w-7 h-7 text-emerald-600 shrink-0" />
            </div>

            <button
              type="button"
              onClick={handleGoogleLogin}
              disabled={carregandoGoogle}
              className="w-full py-3.5 px-5 rounded-2xl bg-white hover:bg-slate-50/95 border-2 border-slate-200/90 hover:border-emerald-400 text-slate-900 font-bold text-sm shadow-md shadow-slate-900/5 flex items-center justify-center gap-3 transition-all active:scale-[0.98] disabled:opacity-60 cursor-pointer group"
            >
              <span className="w-8 h-8 rounded-xl bg-slate-50 group-hover:bg-white border border-slate-100 flex items-center justify-center shadow-2xs">
                <GoogleLogoSVG className="w-4 h-4" />
              </span>
              <span>
                {carregandoGoogle
                  ? 'Conectando ao Google...'
                  : googleHabilitadoServidor === false
                  ? 'Entrar com Google (ver ativação rápida)'
                  : 'Entrar com Google'}
              </span>
            </button>

            {/* Assistente Rápido de Ativação do Google OAuth com botões Copiar */}
            {mostrarGuiaGoogle && (
              <div className="p-3.5 rounded-2xl bg-amber-50/95 border border-amber-300 text-xs text-slate-800 space-y-2.5 animate-spring">
                <div className="flex items-start justify-between gap-2">
                  <p className="font-bold text-amber-950">
                    {motivoPendenciaGoogle === 'missing_secret'
                      ? 'Falta colar o Client Secret do Google no Supabase!'
                      : 'Ative o Google OAuth no painel do Supabase'}
                  </p>
                  <button
                    type="button"
                    onClick={() => setMostrarGuiaGoogle(false)}
                    className="text-amber-800 font-bold cursor-pointer"
                  >
                    ✕
                  </button>
                </div>
                <p className="text-[11px] text-amber-900 leading-relaxed">
                  {motivoPendenciaGoogle === 'missing_secret' ? (
                    <>
                      O botão Google já está <strong>ligado</strong> no seu Supabase, mas o campo{' '}
                      <strong>Client Secret (for OAuth)</strong> está vazio (erro{' '}
                      <code>missing OAuth secret</code>). Cole o <strong>Client ID</strong> e o{' '}
                      <strong>Client Secret</strong> gerados no Google Cloud e salve:
                    </>
                  ) : (
                    <>
                      O código do App VIDA já está 100% pronto para Google OAuth, mas falta colar
                      seu <strong>Client ID</strong> e <strong>Client Secret</strong> do Google
                      Cloud no painel do Supabase:
                    </>
                  )}
                </p>

                <div className="space-y-1.5 bg-white/90 p-2.5 rounded-xl border border-amber-200">
                  <p className="text-[11px] font-semibold text-slate-700">
                    1. No Google Cloud (Credenciais → ID do cliente OAuth → Aplicativo da Web), cole
                    este URI de redirecionamento autorizado:
                  </p>
                  <div className="flex items-center gap-1.5">
                    <code className="flex-1 px-2 py-1 rounded-lg bg-slate-100 text-[10px] font-mono text-slate-700 truncate">
                      {dadosConfigGoogle.callbackUrl}
                    </code>
                    <button
                      type="button"
                      onClick={() =>
                        copiarTextoGuiaGoogle(dadosConfigGoogle.callbackUrl, 'callback')
                      }
                      className="px-2.5 py-1 rounded-lg bg-slate-900 text-white text-[10px] font-bold flex items-center gap-1 cursor-pointer shrink-0"
                    >
                      <Copy className="w-3 h-3" />
                      {copiadoCampoGoogle === 'callback' ? 'Copiado!' : 'Copiar'}
                    </button>
                  </div>

                  <p className="text-[11px] font-semibold text-slate-700 pt-1">
                    2. Origem JavaScript autorizada (Google Cloud):
                  </p>
                  <div className="flex items-center gap-1.5">
                    <code className="flex-1 px-2 py-1 rounded-lg bg-slate-100 text-[10px] font-mono text-slate-700 truncate">
                      {dadosConfigGoogle.origemLocal}
                    </code>
                    <button
                      type="button"
                      onClick={() => copiarTextoGuiaGoogle(dadosConfigGoogle.origemLocal, 'origem')}
                      className="px-2.5 py-1 rounded-lg bg-slate-200 text-slate-800 text-[10px] font-bold flex items-center gap-1 cursor-pointer shrink-0"
                    >
                      <Copy className="w-3 h-3" />
                      {copiadoCampoGoogle === 'origem' ? 'Copiado!' : 'Copiar'}
                    </button>
                  </div>

                  <p className="text-[11px] font-semibold text-slate-700 pt-1">
                    3. Redirect URLs no Supabase (URL Configuration — para funcionar no celular!):
                  </p>
                  <div className="flex items-center gap-1.5">
                    <code className="flex-1 px-2 py-1 rounded-lg bg-slate-100 text-[10px] font-mono text-slate-700 truncate">
                      {dadosConfigGoogle.redirectWildcard}
                    </code>
                    <button
                      type="button"
                      onClick={() =>
                        copiarTextoGuiaGoogle(
                          dadosConfigGoogle.redirectWildcard,
                          'redirect_supabase'
                        )
                      }
                      className="px-2.5 py-1 rounded-lg bg-emerald-700 text-white text-[10px] font-bold flex items-center gap-1 cursor-pointer shrink-0"
                    >
                      <Copy className="w-3 h-3" />
                      {copiadoCampoGoogle === 'redirect_supabase' ? 'Copiado!' : 'Copiar'}
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-1.5">
                  <a
                    href="https://console.cloud.google.com/apis/credentials"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="py-2 px-2 rounded-xl bg-white hover:bg-amber-100/60 border border-amber-300 text-amber-950 font-bold text-[10px] flex items-center justify-center gap-1"
                  >
                    1. Google Cloud
                    <ExternalLink className="w-3 h-3" />
                  </a>
                  <a
                    href={dadosConfigGoogle.dashboardProvidersUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="py-2 px-2 rounded-xl bg-white hover:bg-amber-100/60 border border-amber-300 text-amber-950 font-bold text-[10px] flex items-center justify-center gap-1"
                  >
                    2. Secret Google
                    <ExternalLink className="w-3 h-3" />
                  </a>
                  <a
                    href={dadosConfigGoogle.dashboardUrlConfig}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="py-2 px-2 rounded-xl bg-white hover:bg-amber-100/60 border border-amber-300 text-amber-950 font-bold text-[10px] flex items-center justify-center gap-1"
                  >
                    3. Redirect URLs
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>

                <button
                  type="button"
                  onClick={handleGoogleLogin}
                  className="w-full py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Já salvei o Client Secret — Entrar com Google agora
                </button>
              </div>
            )}

            <div className="flex items-center gap-2.5 text-[11px] text-slate-400 font-semibold">
              <div className="h-px flex-1 bg-slate-200/80" />
              <span>OU ENTRE AGORA COM SEU GMAIL</span>
              <div className="h-px flex-1 bg-slate-200/80" />
            </div>

            {/* Abas Diretas de Acesso por E-mail e Senha */}
            <div className="space-y-3">
              <div className="grid grid-cols-3 gap-1 p-1 rounded-2xl bg-slate-200/65 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => trocarModoAuth('login')}
                  className={`py-2 rounded-xl transition-all cursor-pointer ${
                    modoAuth === 'login' || modoAuth === 'recuperar'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Com Senha
                </button>
                <button
                  type="button"
                  onClick={() => trocarModoAuth('magic')}
                  className={`py-2 rounded-xl transition-all cursor-pointer ${
                    modoAuth === 'magic'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Link s/ Senha
                </button>
                <button
                  type="button"
                  onClick={() => trocarModoAuth('cadastro')}
                  className={`py-2 rounded-xl transition-all cursor-pointer ${
                    modoAuth === 'cadastro'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Criar Conta
                </button>
              </div>

              {modoAuth === 'recuperar' && (
                <div className="px-3.5 py-2.5 rounded-2xl bg-emerald-50/90 border border-emerald-200 text-xs text-emerald-900 flex items-center justify-between gap-2">
                  <span className="font-semibold flex items-center gap-1.5">
                    <KeyRound className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                    Gravar ou recuperar sua senha por e-mail
                  </span>
                  <button
                    type="button"
                    onClick={() => trocarModoAuth('login')}
                    className="text-[11px] font-bold text-emerald-700 hover:underline cursor-pointer shrink-0"
                  >
                    Voltar
                  </button>
                </div>
              )}

              <form onSubmit={handleSubmitEmail} className="space-y-2.5 relative">
                {/* Campo Honeypot invisível para humanos */}
                <input
                  type="text"
                  name="organization_site"
                  value={honeypotBot}
                  onChange={(e) => setHoneypotBot(e.target.value)}
                  tabIndex={-1}
                  autoComplete="off"
                  aria-hidden="true"
                  className="opacity-0 absolute -z-10 h-0 w-0 pointer-events-none"
                />

                {modoAuth === 'cadastro' && (
                  <>
                    <div className="p-2.5 rounded-2xl bg-emerald-50/90 border border-emerald-200 text-[11px] text-emerald-950 leading-relaxed">
                      🎁 <strong>1 mês (30 dias) grátis no plano VIDA Pro</strong> liberado na hora
                      (concedido uma única vez por e-mail). Após os 30 dias, é necessário assinar
                      para continuar usando o aplicativo.
                    </div>
                    <input
                      type="text"
                      required
                      maxLength={60}
                      autoComplete="name"
                      value={nome}
                      onChange={(e) => setNome(e.target.value)}
                      placeholder="Seu nome"
                      className="w-full px-4 py-2.5 rounded-2xl bg-white/90 border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-400"
                    />
                  </>
                )}

                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
                  <input
                    ref={emailInputRef}
                    type="email"
                    required
                    maxLength={120}
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="seuemail@gmail.com"
                    className="w-full pl-10 pr-4 py-2.5 rounded-2xl bg-white/90 border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-400"
                  />
                </div>

                {(modoAuth === 'login' || modoAuth === 'cadastro') && (
                  <div className="space-y-1.5">
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
                      <input
                        type={mostrarSenha ? 'text' : 'password'}
                        required
                        minLength={modoAuth === 'cadastro' ? 8 : 6}
                        maxLength={128}
                        autoComplete={modoAuth === 'cadastro' ? 'new-password' : 'current-password'}
                        value={senha}
                        onChange={(e) => setSenha(e.target.value)}
                        placeholder={
                          modoAuth === 'cadastro'
                            ? 'Senha forte (mín. 8 caracteres, letra + número)'
                            : 'Sua senha'
                        }
                        className="w-full pl-10 pr-10 py-2.5 rounded-2xl bg-white/90 border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-400"
                      />
                      <button
                        type="button"
                        onClick={() => setMostrarSenha((v) => !v)}
                        aria-label={mostrarSenha ? 'Ocultar senha' : 'Mostrar senha'}
                        className="absolute right-3 top-2.5 p-0.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                      >
                        {mostrarSenha ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>

                    {modoAuth === 'login' && (
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={() => trocarModoAuth('recuperar')}
                          className="text-[11px] font-semibold text-emerald-700 hover:text-emerald-800 hover:underline cursor-pointer"
                        >
                          Definir ou esqueci minha senha
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {TURNSTILE_SITE_KEY && (
                  <div
                    ref={turnstileContainerRef}
                    className="flex justify-center overflow-hidden rounded-xl"
                  />
                )}

                <button
                  type="submit"
                  disabled={carregandoEmail || (modoAuth !== 'login' && cooldownSegundos > 0)}
                  className="w-full py-3 rounded-2xl bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white font-bold text-xs shadow-sm transition-all cursor-pointer"
                >
                  {carregandoEmail
                    ? 'Autenticando com segurança...'
                    : modoAuth !== 'login' && cooldownSegundos > 0
                    ? `E-mail enviado! Aguarde ${cooldownSegundos}s para reenviar`
                    : modoAuth === 'login'
                    ? 'Entrar com E-mail e Senha'
                    : modoAuth === 'magic'
                    ? 'Receber Link Seguro de Acesso no E-mail'
                    : modoAuth === 'recuperar'
                    ? 'Enviar Link para Definir Nova Senha'
                    : 'Criar Conta e Liberar 30 Dias Grátis no Pro'}
                </button>
              </form>

              {mensagem && (
                <div
                  className={`p-3.5 rounded-2xl text-xs font-medium space-y-2.5 ${
                    mensagem.tipo === 'ok'
                      ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                      : 'bg-rose-50 text-rose-700 border border-rose-200'
                  }`}
                >
                  <div className="flex items-start gap-2">
                    {mensagem.tipo === 'ok' ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    )}
                    <span>{mensagem.texto}</span>
                  </div>

                  {sugerirDefinicaoSenhaRapida && email.trim() && (
                    <button
                      type="button"
                      disabled={carregandoEmail}
                      onClick={() => dispararLinkDefinicaoSenha(email)}
                      className="w-full py-2.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer shadow-xs"
                    >
                      <KeyRound className="w-3.5 h-3.5" />
                      Enviar link agora para gravar minha senha em {email.trim()}
                    </button>
                  )}
                </div>
              )}

              {/* Opção extra caso o e-mail contenha código numérico OTP de 6 dígitos */}
              {aguardandoOtp && (
                <form
                  onSubmit={handleVerificarCodigoOtp}
                  className="p-3 rounded-2xl bg-white/80 border border-emerald-200/90 space-y-2"
                >
                  <label className="block text-[11px] font-semibold text-slate-700">
                    Recebeu um código numérico no e-mail? Digite abaixo (ou clique direto no link do
                    e-mail):
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={8}
                      value={codigoOtp}
                      onChange={(e) => setCodigoOtp(e.target.value.replace(/\D/g, ''))}
                      placeholder="Código de 6 dígitos"
                      className="flex-1 px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-mono tracking-widest text-center focus:outline-none focus:ring-2 focus:ring-emerald-400"
                    />
                    <button
                      type="submit"
                      disabled={verificandoOtp || codigoOtp.length < 6}
                      className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
                    >
                      {verificandoOtp ? 'Validando...' : 'Confirmar'}
                    </button>
                  </div>
                </form>
              )}
            </div>

            {modoAuth !== 'cadastro' && (
              <button
                type="button"
                onClick={() => {
                  trocarModoAuth('cadastro');
                  setTimeout(() => emailInputRef.current?.focus(), 60);
                }}
                className="w-full py-3 px-5 rounded-2xl bg-gradient-to-r from-emerald-500 to-emerald-600 hover:from-emerald-600 hover:to-emerald-700 text-white font-bold text-xs shadow-md shadow-emerald-500/20 flex items-center justify-center gap-2 transition-all active:scale-[0.99] cursor-pointer"
              >
                <Sparkles className="w-4 h-4" />
                Criar Conta • 1 Mês (30 Dias) Grátis no VIDA Pro
                <ArrowRight className="w-4 h-4" />
              </button>
            )}

            {onAbrirPaginaLegal && (
              <div className="pt-2.5 border-t border-slate-200/70 space-y-2 text-center">
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  Ao entrar ou criar conta, você concorda com nossos documentos legais conforme a{' '}
                  <strong>LGPD (Lei nº 13.709/2018)</strong> e o <strong>CDC</strong>.
                </p>
                <div className="flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 text-[11px] font-semibold text-emerald-700">
                  <button
                    type="button"
                    onClick={() => onAbrirPaginaLegal('privacidade')}
                    className="hover:underline cursor-pointer"
                  >
                    Política de Privacidade
                  </button>
                  <span className="text-slate-300">•</span>
                  <button
                    type="button"
                    onClick={() => onAbrirPaginaLegal('termos')}
                    className="hover:underline cursor-pointer"
                  >
                    Termos de Uso
                  </button>
                  <span className="text-slate-300">•</span>
                  <button
                    type="button"
                    onClick={() => onAbrirPaginaLegal('cookies')}
                    className="hover:underline cursor-pointer"
                  >
                    Cookies
                  </button>
                  <span className="text-slate-300">•</span>
                  <button
                    type="button"
                    onClick={() => onAbrirPaginaLegal('excluir-conta')}
                    className="text-rose-600 hover:underline cursor-pointer"
                  >
                    Excluir Conta
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
