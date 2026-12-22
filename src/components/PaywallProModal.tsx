import React, { useState } from 'react';
import {
  Sparkles,
  Check,
  ShieldCheck,
  X,
  CreditCard,
  Lock,
  AlertTriangle,
  LogOut,
  User,
  Mail,
  CalendarClock,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { mensagemErroSegura, obterAvatarUrlSegura } from '../lib/security';
import { avaliarStatusAssinaturaTrial, DURACAO_TRIAL_PRO_DIAS } from '../lib/vidaUtils';
import type { PerfilUsuario } from '../types/vida';
import type { PaginaLegalTipo } from './PaginasLegaisModal';

interface PaywallProModalProps {
  perfil: PerfilUsuario;
  modoDemo?: boolean;
  obrigatorio?: boolean;
  avisoServidor?: string | null;
  onFechar?: () => void;
  onSair?: () => Promise<void>;
  onExigirLoginReal?: () => void;
  onAbrirPaginaLegal?: (aba: PaginaLegalTipo) => void;
}

export const PaywallProModal: React.FC<PaywallProModalProps> = ({
  perfil,
  modoDemo = false,
  obrigatorio = false,
  avisoServidor,
  onFechar,
  onSair,
  onExigirLoginReal,
  onAbrirPaginaLegal,
}) => {
  const [ciclo, setCiclo] = useState<'anual' | 'mensal'>('anual');
  const [processando, setProcessando] = useState(false);
  const [saindo, setSaindo] = useState(false);
  const [erroSeguranca, setErroSeguranca] = useState<string | null>(null);

  const statusAssinatura = avaliarStatusAssinaturaTrial(perfil);
  const avatarSeguro = obterAvatarUrlSegura(perfil.avatar_url);

  /**
   * Checkout 100% protegido no servidor via Edge Function 'vida-gateway':
   * - Não envia preço, valor ou dias de trial pelo navegador.
   * - Vincula a sessão ao user.id e ao e-mail normalizado do JWT autenticado no servidor.
   */
  const handleIniciarCheckoutSeguro = async () => {
    setErroSeguranca(null);

    if (modoDemo) {
      setErroSeguranca(
        'Para assinar com segurança, entre primeiro com sua conta real (Google ou E-mail).'
      );
      return;
    }

    setProcessando(true);
    try {
      const { data, error } = await supabase.functions.invoke('vida-gateway', {
        body: {
          action: 'checkout',
          ciclo,
        },
      });

      if (error || !data?.checkout_url) {
        throw error || new Error('Não foi possível gerar a sessão segura de pagamento.');
      }

      const checkoutUrl = String(data.checkout_url);
      if (!checkoutUrl.startsWith('https://buy.stripe.com/')) {
        throw new Error('URL de pagamento não reconhecida pelo verificador de segurança.');
      }

      window.open(checkoutUrl, '_blank', 'noopener,noreferrer');
    } catch (err) {
      setErroSeguranca(
        mensagemErroSegura(
          err,
          'Não foi possível iniciar o checkout seguro no servidor. Faça login novamente.'
        )
      );
    } finally {
      setProcessando(false);
    }
  };

  const handleLogoutPaywall = async () => {
    if (!onSair) return;
    setSaindo(true);
    try {
      await onSair();
    } finally {
      setSaindo(false);
    }
  };

  const containerClass = obrigatorio
    ? 'min-h-screen w-full px-4 py-8 flex items-center justify-center'
    : 'fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-md flex items-center justify-center p-4 overflow-y-auto';

  return (
    <div className={containerClass}>
      <div className="glass-card rounded-3xl max-w-lg w-full p-6 sm:p-7 space-y-5 animate-spring border border-white/80">
        {avisoServidor && (
          <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-950 text-xs font-semibold">
            {avisoServidor}
          </div>
        )}

        <div className="flex items-start justify-between gap-3">
          <div
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold ${
              obrigatorio
                ? 'bg-amber-100 text-amber-900 border border-amber-300/80'
                : 'bg-emerald-100 text-emerald-800'
            }`}
          >
            {obrigatorio ? (
              <>
                <Lock className="w-3.5 h-3.5" />
                ASSINATURA OBRIGATÓRIA • PERÍODO DE 30 DIAS ENCERRADO
              </>
            ) : statusAssinatura.emTrial30Dias ? (
              <>
                <Sparkles className="w-3.5 h-3.5" />
                MÊS GRÁTIS VIDA PRO • {statusAssinatura.diasRestantesTrial} DE{' '}
                {DURACAO_TRIAL_PRO_DIAS} DIAS RESTANTES
              </>
            ) : (
              <>
                <Sparkles className="w-3.5 h-3.5" />
                ASSINATURA VIDA PRO • CANCELE QUANDO QUISER
              </>
            )}
          </div>

          {!obrigatorio && onFechar && (
            <button
              type="button"
              onClick={onFechar}
              className="p-1.5 rounded-full hover:bg-slate-200/70 cursor-pointer"
              aria-label="Fechar"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <div>
          <h2 className="text-2xl font-bold text-slate-900">
            {obrigatorio
              ? 'Seu 1 mês grátis no VIDA Pro terminou 🌱'
              : 'Assine o VIDA Pro para continuar sem limites 🌱'}
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 mt-1 leading-relaxed">
            {obrigatorio ? (
              <>
                O período único de <strong>1 mês (30 dias) grátis</strong> vinculado à sua conta foi
                concluído
                {statusAssinatura.dataFimTrialFormatada
                  ? ` em ${statusAssinatura.dataFimTrialFormatada}`
                  : ''}
                . Para desbloquear novamente sua despensa, notas fiscais, gastos e receitas, escolha
                seu ciclo do <strong>VIDA Pro</strong> abaixo.
              </>
            ) : (
              <>
                Uma família economiza mais de <strong>R$ 150/mês</strong> evitando alimentos
                vencidos e comparando supermercados. Após os seus{' '}
                <strong>{DURACAO_TRIAL_PRO_DIAS} dias grátis</strong>, mantenha sua cozinha ativa no
                VIDA Pro.
              </>
            )}
          </p>
        </div>

        {/* Dados Básicos da Conta Autenticada (Visível no Hard Paywall para transparência e logout) */}
        <div className="p-3.5 rounded-2xl bg-white/80 border border-slate-200/85 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            {avatarSeguro ? (
              <img
                src={avatarSeguro}
                alt={perfil.nome}
                referrerPolicy="no-referrer"
                className="w-10 h-10 rounded-2xl object-cover border border-white shadow-2xs shrink-0"
              />
            ) : (
              <div className="w-10 h-10 rounded-2xl bg-slate-900 text-white flex items-center justify-center shrink-0">
                <User className="w-4 h-4" />
              </div>
            )}
            <div className="min-w-0">
              <p className="text-xs font-bold text-slate-900 truncate">{perfil.nome}</p>
              <p className="text-[11px] text-slate-500 truncate flex items-center gap-1">
                <Mail className="w-3 h-3 shrink-0" />
                <span>{statusAssinatura.emailNormalizado || 'Conta autenticada'}</span>
              </p>
              {statusAssinatura.dataFimTrialFormatada && (
                <p className="text-[10px] text-slate-500 flex items-center gap-1 mt-0.5">
                  <CalendarClock className="w-3 h-3 shrink-0 text-emerald-600" />
                  <span>
                    {obrigatorio
                      ? `Teste de 30 dias encerrado em ${statusAssinatura.dataFimTrialFormatada}`
                      : `Teste de 30 dias válido até ${statusAssinatura.dataFimTrialFormatada}`}
                  </span>
                </p>
              )}
            </div>
          </div>

          {onSair && (
            <button
              type="button"
              disabled={saindo}
              onClick={handleLogoutPaywall}
              className="shrink-0 inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white hover:bg-rose-50 border border-slate-200 text-rose-600 text-xs font-bold cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              {saindo ? 'Saindo...' : 'Sair'}
            </button>
          )}
        </div>

        {/* Seletor de Ciclo (Preços aplicados exclusivamente no servidor) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => setCiclo('anual')}
            className={`p-4 rounded-2xl border-2 text-left transition-all relative cursor-pointer ${
              ciclo === 'anual'
                ? 'border-emerald-500 bg-emerald-50/75 shadow-md'
                : 'border-slate-200 bg-white/80'
            }`}
          >
            <span className="absolute -top-2.5 right-3 px-2 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] font-bold">
              MAIS ECONÔMICO • -33%
            </span>
            <p className="text-xs font-bold text-slate-500 uppercase">Plano Anual</p>
            <p className="text-xl font-extrabold text-slate-900 mt-1">
              R$ 119,90<span className="text-xs font-normal text-slate-500">/ano</span>
            </p>
            <p className="text-[11px] text-emerald-700 font-semibold mt-0.5">
              Equivale a R$ 9,99/mês • Acesso completo o ano todo
            </p>
          </button>

          <button
            type="button"
            onClick={() => setCiclo('mensal')}
            className={`p-4 rounded-2xl border-2 text-left transition-all cursor-pointer ${
              ciclo === 'mensal'
                ? 'border-emerald-500 bg-emerald-50/75 shadow-md'
                : 'border-slate-200 bg-white/80'
            }`}
          >
            <p className="text-xs font-bold text-slate-500 uppercase">Plano Mensal</p>
            <p className="text-xl font-extrabold text-slate-900 mt-1">
              R$ 14,90<span className="text-xs font-normal text-slate-500">/mês</span>
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Flexibilidade total mês a mês • Cancele quando quiser
            </p>
          </button>
        </div>

        {/* Recursos Completos do VIDA Pro */}
        <ul className="space-y-2 text-xs text-slate-700 bg-white/75 p-4 rounded-2xl border border-slate-200/80">
          {[
            'Despensa inteligente (Geladeira, Freezer e Armário) + previsão de quando vai acabar',
            'Leitura ilimitada de Notas Fiscais, Inflação Pessoal e Duelo de Mercados',
            'Receitas ilimitadas por voz (Gemini), Modo Prateleira e Modo Mãos Ocupadas',
            'Alertas interativos às 09h00 no Telegram com ações de 1 toque',
            'Casa Compartilhada / Modo Família sincronizado em tempo real',
          ].map((beneficio, i) => (
            <li key={i} className="flex items-start gap-2">
              <Check className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <span>{beneficio}</span>
            </li>
          ))}
        </ul>

        {erroSeguranca && (
          <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-medium flex flex-col gap-2">
            <div className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>{erroSeguranca}</span>
            </div>
            {modoDemo && onExigirLoginReal && (
              <button
                type="button"
                onClick={() => {
                  onFechar?.();
                  onExigirLoginReal();
                }}
                className="self-start px-3 py-1.5 rounded-xl bg-slate-900 text-white text-xs font-bold cursor-pointer"
              >
                Ir para Tela de Login Seguro
              </button>
            )}
          </div>
        )}

        <button
          type="button"
          disabled={processando}
          onClick={handleIniciarCheckoutSeguro}
          className="w-full py-3.5 rounded-2xl bg-gradient-to-r from-emerald-500 to-emerald-600 hover:from-emerald-600 hover:to-emerald-700 text-white font-bold text-sm shadow-lg shadow-emerald-500/25 flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer"
        >
          <CreditCard className="w-4 h-4" />
          {processando
            ? 'Validando sessão criptográfica no servidor...'
            : ciclo === 'anual'
            ? 'Assinar VIDA Pro Anual (R$ 119,90/ano)'
            : 'Assinar VIDA Pro Mensal (R$ 14,90/mês)'}
        </button>

        <div className="flex items-center justify-center gap-1.5 text-[11px] text-slate-500 text-center">
          <Lock className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
          <span>
            Preço validado no servidor • Liberação automática após confirmação criptográfica da
            Stripe
          </span>
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
        </div>

        {onAbrirPaginaLegal && (
          <div className="pt-2.5 border-t border-slate-200/70 text-[11px] text-slate-500 text-center space-y-1">
            <p>
              Direito legal de arrependimento com reembolso integral assegurado nos termos do{' '}
              <strong>Art. 49 do CDC (Lei nº 8.078/1990)</strong>.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3 font-semibold text-emerald-700">
              <button
                type="button"
                onClick={() => {
                  if (!obrigatorio) onFechar?.();
                  onAbrirPaginaLegal('termos');
                }}
                className="hover:underline cursor-pointer"
              >
                Termos de Assinatura & CDC
              </button>
              <span className="text-slate-300">•</span>
              <button
                type="button"
                onClick={() => {
                  if (!obrigatorio) onFechar?.();
                  onAbrirPaginaLegal('privacidade');
                }}
                className="hover:underline cursor-pointer"
              >
                Privacidade (LGPD)
              </button>
              <span className="text-slate-300">•</span>
              <button
                type="button"
                onClick={() => {
                  if (!obrigatorio) onFechar?.();
                  onAbrirPaginaLegal('excluir-conta');
                }}
                className="text-rose-600 hover:underline cursor-pointer"
              >
                Dados & Conta
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
