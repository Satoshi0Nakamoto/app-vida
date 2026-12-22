import React, { useState } from 'react';
import { AlertCircle, CheckCircle2, Keyboard, Sparkles, X } from 'lucide-react';
import { N8N_VOZ_WEBHOOK_URL, supabase } from '../lib/supabase';
import {
  contemPayloadMalicioso,
  detectarAtaquePromptIA,
  mensagemErroSegura,
  sanitizarNumeroPositivo,
  sanitizarTextoCurto,
  sanitizarTextoMultilinha,
} from '../lib/security';
import { parseTextoDocumentoParaReceita } from '../lib/documentoReceitaParser';
import type { PerfilUsuario, ProdutoReferencia, Receita } from '../types/vida';
import { BarraComandoTexto } from './BarraComandoTexto';

interface CriadorVozModalProps {
  perfil: PerfilUsuario;
  modoDemo: boolean;
  receitasUsuario: Receita[];
  catalogo: ProdutoReferencia[];
  podeCriarNovaReceita: boolean;
  modoInicial?: 'estoque' | 'receita' | 'adaptar';
  onFechar: () => void;
  onAbrirPaywall: () => void;
  onExecutarComandoTextoEstoque?: (texto: string) => Promise<void>;
  onReceitaCriadaViaVoz: (dados: {
    nome: string;
    tempo_minutos: number;
    rendimento_porcoes: number;
    modo_preparo: string;
    dica_anti_desperdicio?: string;
    ingredientes: { nome_ingrediente: string; quantidade: number; unidade_medida: string }[];
    jaSalvaNoBancoPeloN8n?: boolean;
    receitaIdN8n?: string;
  }) => Promise<void>;
}

const EXEMPLOS_ESTOQUE = [
  'Comprei 2 pacotes de arroz e abri 1 feijão',
  'Comi 6 bolachas do biscoito Bauducco',
  'Acabou o leite',
];

const EXEMPLOS_RECEITA = [
  'Omelete cremosa: 3 ovos, 50g de queijo e orégano. Bata por 1 minuto e doure por 3 minutos.',
  'Shake proteico: 200ml de leite, 1 banana e 1 scoop de whey. Bata tudo gelado.',
];

export const CriadorVozModal: React.FC<CriadorVozModalProps> = ({
  perfil,
  modoDemo,
  receitasUsuario,
  podeCriarNovaReceita,
  modoInicial = 'estoque',
  onFechar,
  onAbrirPaywall,
  onExecutarComandoTextoEstoque,
  onReceitaCriadaViaVoz,
}) => {
  const [modo, setModo] = useState<'estoque' | 'receita' | 'adaptar'>(modoInicial);
  const [receitaAlvoId, setReceitaAlvoId] = useState<string>(receitasUsuario[0]?.id || '');
  const [textoComando, setTextoComando] = useState('');
  const [processando, setProcessando] = useState(false);
  const [erroMsg, setErroMsg] = useState<string | null>(null);
  const [perguntasPendentes, setPerguntasPendentes] = useState<string[]>([]);

  const handleEnviarDitadoTeclado = async (textoBruto: string) => {
    const texto = textoBruto.trim();
    if (!texto) return;

    const bloqueioIA = detectarAtaquePromptIA(texto);
    if (bloqueioIA || contemPayloadMalicioso(texto)) {
      setErroMsg(
        bloqueioIA || 'Comando bloqueado por segurança: scripts ou tags HTML não são permitidos.'
      );
      return;
    }

    // 1. Modo Estoque (Compra, Em Uso, Parcial, Acabou) — Parser JS Zero-Tokens!
    if (modo === 'estoque' && onExecutarComandoTextoEstoque) {
      setProcessando(true);
      setErroMsg(null);
      try {
        await onExecutarComandoTextoEstoque(texto);
        setTextoComando('');
        onFechar();
      } catch (err) {
        setErroMsg(mensagemErroSegura(err, 'Não foi possível aplicar o comando na despensa.'));
      } finally {
        setProcessando(false);
      }
      return;
    }

    // 2. Validação de acesso ativo (Trial único de 30 dias no VIDA Pro ou Assinatura Pro ativa)
    if (!podeCriarNovaReceita) {
      onFechar();
      onAbrirPaywall();
      return;
    }

    setProcessando(true);
    setErroMsg(null);
    let textoSanitizado = sanitizarTextoMultilinha(texto, 600);
    let accessTokenJwt: string | null = null;
    let userIdVerificado: string | undefined = !modoDemo ? perfil.id : undefined;

    if (!modoDemo) {
      try {
        const {
          data: { session },
        } = await supabase.auth.getSession();
        accessTokenJwt = session?.access_token || null;

        const { data: guardResp, error: guardErr } = await supabase.functions.invoke(
          'vida-gateway',
          {
            body: {
              action: 'voz-guard',
              modo,
              duracao_segundos: 5,
              transcricao_navegador: textoSanitizado,
            },
          }
        );

        if (guardErr || (guardResp && !guardResp.sucesso)) {
          if (
            guardResp?.codigo === 'ASSINATURA_OBRIGATORIA' ||
            guardResp?.codigo === 'LIMITE_RECEITAS_ATINGIDO'
          ) {
            setProcessando(false);
            onFechar();
            onAbrirPaywall();
            return;
          }
          setProcessando(false);
          setErroMsg(
            guardResp?.erro ||
              mensagemErroSegura(guardErr, 'Comando bloqueado pela validação de segurança.')
          );
          return;
        }

        if (guardResp?.user_id_verificado) {
          userIdVerificado = String(guardResp.user_id_verificado);
        }
        if (guardResp?.transcricao_sanitizada) {
          textoSanitizado = String(guardResp.transcricao_sanitizada);
        }
      } catch (err) {
        setProcessando(false);
        setErroMsg(mensagemErroSegura(err, 'Falha na validação da sessão.'));
        return;
      }
    }

    const receitaBaseObj =
      modo === 'adaptar' ? receitasUsuario.find((r) => r.id === receitaAlvoId) || null : null;

    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (accessTokenJwt) headers['Authorization'] = `Bearer ${accessTokenJwt}`;

      const resp = await fetch(N8N_VOZ_WEBHOOK_URL, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          user_id: userIdVerificado,
          modo,
          duracao_segundos: 5,
          transcricao_navegador: textoSanitizado,
          receita_base: receitaBaseObj
            ? {
                nome: sanitizarTextoCurto(receitaBaseObj.nome, 120),
                modo_preparo: sanitizarTextoMultilinha(receitaBaseObj.modo_preparo, 3000),
                ingredientes: receitaBaseObj.ingredientes,
              }
            : undefined,
        }),
      });

      if (resp.status === 402 || resp.status === 403) {
        setProcessando(false);
        onFechar();
        onAbrirPaywall();
        return;
      }

      if (resp.ok) {
        const json = await resp.json().catch(() => ({}));
        if (json?.sucesso && json?.nome) {
          await onReceitaCriadaViaVoz({
            nome: sanitizarTextoCurto(json.nome, 120) || 'Receita VIDA',
            tempo_minutos: Math.round(sanitizarNumeroPositivo(json.tempo_minutos, 20, 1, 1440)),
            rendimento_porcoes: Math.round(
              sanitizarNumeroPositivo(json.rendimento_porcoes, 2, 1, 100)
            ),
            modo_preparo: sanitizarTextoMultilinha(json.modo_preparo || '', 6000),
            dica_anti_desperdicio: sanitizarTextoCurto(json.dica_anti_desperdicio || '', 400),
            ingredientes: Array.isArray(json.ingredientes)
              ? json.ingredientes.map((ing: any) => ({
                  nome_ingrediente:
                    sanitizarTextoCurto(ing.nome_ingrediente, 90) || 'Ingrediente',
                  quantidade: sanitizarNumeroPositivo(ing.quantidade, 1, 0.01, 50000),
                  unidade_medida: sanitizarTextoCurto(ing.unidade_medida || 'un', 24),
                }))
              : [],
            jaSalvaNoBancoPeloN8n: Boolean(json.receita_id && accessTokenJwt),
            receitaIdN8n: json.receita_id,
          });

          if (Array.isArray(json.perguntas_pendentes) && json.perguntas_pendentes.length > 0) {
            setPerguntasPendentes(
              json.perguntas_pendentes
                .map((q: unknown) => sanitizarTextoCurto(String(q || ''), 180))
                .filter(Boolean)
            );
            setTextoComando('');
            setProcessando(false);
            return;
          }

          setTextoComando('');
          setProcessando(false);
          onFechar();
          return;
        }
      }

      throw new Error('Fallback parser culinário local');
    } catch {
      const recLocal = parseTextoDocumentoParaReceita(
        textoSanitizado,
        modo === 'adaptar' && receitaBaseObj ? `${receitaBaseObj.nome} (Adaptada)` : 'Receita VIDA'
      );

      await onReceitaCriadaViaVoz({
        nome: recLocal.nome,
        tempo_minutos: recLocal.tempo_minutos || 20,
        rendimento_porcoes: recLocal.rendimento_porcoes || perfil.pessoas_na_casa || 2,
        modo_preparo: recLocal.modo_preparo,
        dica_anti_desperdicio: recLocal.dica_anti_desperdicio,
        ingredientes: recLocal.ingredientes,
        jaSalvaNoBancoPeloN8n: false,
      });
      setTextoComando('');
      setProcessando(false);
      onFechar();
    }
  };

  return (
    <div
      onClick={onFechar}
      className="fixed inset-0 z-50 bg-slate-900/35 backdrop-blur-md flex items-end sm:items-center justify-center p-3 sm:p-4 overflow-y-auto"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg rounded-3xl apple-glass p-5 sm:p-6 space-y-4 animate-spring"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-emerald-800 bg-[#34C759]/15 px-2.5 py-0.5 rounded-full">
              <Keyboard className="w-3.5 h-3.5 text-[#34C759]" />
              DITADO POR VOZ DO TECLADO • ZERO ÁUDIO PESADO
            </span>
            <h3 className="text-lg font-bold text-slate-900 mt-1.5">
              Comando Rápido por Voz do Teclado
            </h3>
            <p className="text-xs text-slate-600 mt-0.5">
              Toque na barra abaixo e use o microfone nativo do seu teclado (Android ou iPhone).
            </p>
          </div>
          <button
            type="button"
            onClick={onFechar}
            className="p-2 rounded-full apple-glass-btn text-slate-600 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-3 gap-1.5 p-1 rounded-full bg-slate-200/60 text-xs font-bold">
          <button
            type="button"
            onClick={() => setModo('estoque')}
            className={`py-2 px-2 rounded-full transition-all cursor-pointer ${
              modo === 'estoque' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            📦 Despensa
          </button>
          <button
            type="button"
            onClick={() => setModo('receita')}
            className={`py-2 px-2 rounded-full transition-all cursor-pointer ${
              modo === 'receita' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            🍳 Nova Receita
          </button>
          <button
            type="button"
            onClick={() => setModo('adaptar')}
            className={`py-2 px-2 rounded-full transition-all cursor-pointer ${
              modo === 'adaptar' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            🔄 Adaptar
          </button>
        </div>

        {modo === 'adaptar' && (
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              Qual receita deseja adaptar?
            </label>
            <select
              value={receitaAlvoId}
              onChange={(e) => setReceitaAlvoId(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-2xl bg-white/80 border border-white/90 text-xs font-semibold"
            >
              {receitasUsuario.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.nome}
                </option>
              ))}
            </select>
          </div>
        )}

        <BarraComandoTexto
          valorExterno={textoComando}
          onMudarValorExterno={setTextoComando}
          processando={processando}
          exemplos={
            modo === 'estoque'
              ? EXEMPLOS_ESTOQUE
              : modo === 'adaptar'
              ? ['Adapte sem lactose', 'Troque o trigo por aveia']
              : EXEMPLOS_RECEITA
          }
          placeholder={
            modo === 'estoque'
              ? 'Toque aqui e use o microfone do seu teclado... Ex: Comprei 2 arroz e abri 1 feijão'
              : modo === 'adaptar'
              ? 'Dite pelo teclado como quer adaptar esta receita...'
              : 'Dite pelo teclado os ingredientes e o preparo da receita...'
          }
          onEnviar={handleEnviarDitadoTeclado}
        />

        <div className="text-[11px] text-emerald-700 font-medium flex items-center gap-1.5 px-1">
          <Sparkles className="w-3.5 h-3.5 text-[#34C759]" />
          <span>VIDA Pro ativo • Criação e adaptação ilimitadas por voz do teclado</span>
        </div>

        {perguntasPendentes.length > 0 && (
          <div className="p-3.5 rounded-2xl bg-amber-50/90 border border-amber-200 text-xs text-amber-900 space-y-1">
            <p className="font-bold flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 text-[#34C759]" />
              Receita salva! Sugestões para detalhar:
            </p>
            {perguntasPendentes.map((q, i) => (
              <p key={i}>• {q}</p>
            ))}
          </div>
        )}

        {erroMsg && (
          <div className="p-3 rounded-2xl bg-rose-50/90 border border-rose-200 text-xs text-rose-700 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{erroMsg}</span>
          </div>
        )}
      </div>
    </div>
  );
};
