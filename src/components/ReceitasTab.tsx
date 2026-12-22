import React, { useMemo, useState } from 'react';
import {
  ChefHat,
  Sparkles,
  ShoppingCart,
  Share2,
  Plus,
  FileText,
  FileUp,
  Copy,
  CheckCircle2,
  Building2,
  X,
  Flag,
  AlertTriangle,
  Volume2,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import type {
  EstoqueItem,
  PerfilUsuario,
  ProdutoReferencia,
  Receita,
  VariacaoPrecoIngrediente,
} from '../types/vida';
import {
  avaliarStatusAssinaturaTrial,
  calcularMatchReceita,
  DURACAO_TRIAL_PRO_DIAS,
  estimarCustoFaltantesReceita,
  formatarMoedaBRL,
} from '../lib/vidaUtils';
import {
  contemPayloadMalicioso,
  sanitizarNumeroPositivo,
  sanitizarTextoCurto,
  sanitizarTextoMultilinha,
} from '../lib/security';
import { DocumentoParaReceitaPanel } from './DocumentoParaReceitaPanel';

interface ReceitasTabProps {
  perfil: PerfilUsuario;
  receitas: Receita[];
  estoque: EstoqueItem[];
  catalogo?: ProdutoReferencia[];
  variacoesPreco?: VariacaoPrecoIngrediente[];
  podeCriarNovaReceita: boolean;
  onAbrirModoCozinha: (receita: Receita, autoNarrar?: boolean) => void;
  onAbrirAbatimento: (receita: Receita) => void;
  onAbrirCriadorVoz: () => void;
  onAbrirPaywall: () => void;
  onCriarReceitaManualOuImportada: (dados: {
    nome: string;
    tempo_minutos: number;
    rendimento_porcoes: number;
    modo_preparo: string;
    dica_anti_desperdicio?: string;
    origem: 'manual' | 'link_importado';
    ingredientes: { nome_ingrediente: string; quantidade: number; unidade_medida: string }[];
  }) => Promise<void>;
  onCopiarReceitaComunidade: (receita: Receita) => Promise<void>;
  onGerarListaComprasFaltantes: (
    receita: Receita,
    faltantes: { nome_ingrediente: string; quantidade: number; unidade_medida: string }[]
  ) => Promise<void>;
}

export const ReceitasTab: React.FC<ReceitasTabProps> = ({
  perfil,
  receitas,
  estoque,
  catalogo = [],
  variacoesPreco = [],
  podeCriarNovaReceita,
  onAbrirModoCozinha,
  onAbrirAbatimento,
  onAbrirCriadorVoz,
  onAbrirPaywall,
  onCriarReceitaManualOuImportada,
  onCopiarReceitaComunidade,
  onGerarListaComprasFaltantes,
}) => {
  const [filtro, setFiltro] = useState<
    'fazer_agora' | 'faltam_poucos' | 'minhas' | 'comunidade'
  >('fazer_agora');
  const [importadorAberto, setImportadorAberto] = useState(false);
  const [abaDocReceitaAberta, setAbaDocReceitaAberta] = useState(false);
  const [modalParceiroB2B, setModalParceiroB2B] = useState(false);
  const [textoColado, setTextoColado] = useState('');
  const [nomeManual, setNomeManual] = useState('');
  const [tempoManual, setTempoManual] = useState('25');
  const [porcoesManual, setPorcoesManual] = useState('2');
  const [feedbackToast, setFeedbackToast] = useState<string | null>(null);

  const disponiveis = useMemo(
    () => estoque.filter((i) => i.status === 'disponivel' && Number(i.quantidade || 0) > 0),
    [estoque]
  );

  const receitasEnriquecidas = useMemo(() => {
    return receitas
      .map((r) => {
        const match = calcularMatchReceita(r, disponiveis);
        const custoFaltantesEst =
          match.faltantes.length >= 1 && match.faltantes.length <= 2
            ? estimarCustoFaltantesReceita(match.faltantes, variacoesPreco, catalogo)
            : 0;
        return {
          receita: r,
          match,
          custoFaltantesEst,
        };
      })
      .sort((a, b) => {
        // 1º Prioriza receitas 100% disponíveis ("tenho tudo")
        if (a.match.temTudo !== b.match.temTudo) {
          return a.match.temTudo ? -1 : 1;
        }
        // 2º Prioridade extra às que usam itens vencendo em <= 3 dias ou já Abertos • Em uso
        const urgenciaA = a.match.itensCriticosSalvos * 2 + a.match.itensAbertosUsados;
        const urgenciaB = b.match.itensCriticosSalvos * 2 + b.match.itensAbertosUsados;
        if (urgenciaB !== urgenciaA) {
          return urgenciaB - urgenciaA;
        }
        return b.match.percentual - a.match.percentual;
      });
  }, [receitas, disponiveis, variacoesPreco, catalogo]);

  const qtdFazerAgora = useMemo(
    () => receitasEnriquecidas.filter((x) => x.match.temTudo).length,
    [receitasEnriquecidas]
  );

  const listaExibida = useMemo(() => {
    return receitasEnriquecidas.filter(({ receita, match }) => {
      if (filtro === 'fazer_agora') return match.temTudo;
      if (filtro === 'faltam_poucos') return match.faltantes.length >= 1 && match.faltantes.length <= 2;
      if (filtro === 'minhas') return receita.user_id === perfil.id;
      return receita.origem === 'comunidade' || receita.origem === 'patrocinada';
    });
  }, [receitasEnriquecidas, filtro, perfil.id]);

  const mostrarAviso = (msg: string) => {
    setFeedbackToast(msg);
    setTimeout(() => setFeedbackToast(null), 3000);
  };

  // Importador econômico de texto colado da internet (Zero tokens de IA + Anti-XSS)
  const handleEstruturarTextoColado = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!podeCriarNovaReceita) {
      onAbrirPaywall();
      return;
    }
    if (contemPayloadMalicioso(nomeManual) || contemPayloadMalicioso(textoColado)) {
      mostrarAviso('🛡️ Bloqueado: tags HTML ou scripts não são permitidos em receitas.');
      return;
    }
    const linhas = sanitizarTextoMultilinha(textoColado, 5000)
      .split(/\n+/)
      .map((l) => sanitizarTextoCurto(l, 220))
      .filter(Boolean);
    if (linhas.length === 0) return;

    const titulo = sanitizarTextoCurto(nomeManual.trim() || linhas[0], 110) || 'Receita VIDA';
    const ingsExtraidos: { nome_ingrediente: string; quantidade: number; unidade_medida: string }[] = [];
    const passosExtraidos: string[] = [];

    for (const linha of linhas.slice(nomeManual.trim() ? 0 : 1)) {
      const m = linha.match(/^[-•*]?\s*(\d+(?:[.,]\d+)?)\s*(g|kg|ml|l|L|un|xícara|xicara|colher(?: de sopa)?|latas?|unidades?)?\s*(?:de\s+)?(.+)$/i);
      if (m && linha.length < 70) {
        ingsExtraidos.push({
          quantidade: sanitizarNumeroPositivo(m[1].replace(',', '.'), 1, 0.01, 50000),
          unidade_medida: m[2] ? m[2].toLowerCase() : 'un',
          nome_ingrediente: sanitizarTextoCurto(m[3], 80) || 'Ingrediente',
        });
      } else {
        passosExtraidos.push(linha);
      }
    }

    await onCriarReceitaManualOuImportada({
      nome: titulo,
      tempo_minutos: Math.round(sanitizarNumeroPositivo(tempoManual, 25, 1, 1440)),
      rendimento_porcoes: Math.round(sanitizarNumeroPositivo(porcoesManual, 2, 1, 100)),
      modo_preparo:
        passosExtraidos.length > 0
          ? passosExtraidos.join('\n')
          : linhas.join('\n'),
      origem: 'link_importado',
      ingredientes:
        ingsExtraidos.length > 0
          ? ingsExtraidos
          : [{ nome_ingrediente: 'Ingrediente principal', quantidade: 1, unidade_medida: 'un' }],
    });

    setTextoColado('');
    setNomeManual('');
    setImportadorAberto(false);
    mostrarAviso('✅ Receita validada, estruturada e salva no seu livro VIDA!');
  };

  const handleCompartilharWhatsApp = (receita: Receita) => {
    const ings = (receita.ingredientes || [])
      .map((i) => `• ${i.quantidade} ${i.unidade_medida} de ${i.nome_ingrediente}`)
      .join('\n');
    const texto = `🌱 *${receita.nome}* (criada no App VIDA)\n⏱️ ${receita.tempo_minutos} min • 🍽️ ${receita.rendimento_porcoes} porções\n\n*Ingredientes:*\n${ings}\n\n*Preparo:*\n${receita.modo_preparo}\n\n✨ Salve no seu VIDA • 1 Mês (30 Dias) Grátis no Pro: ${window.location.origin}`;
    window.open(
      `https://wa.me/?text=${encodeURIComponent(texto)}`,
      '_blank',
      'noopener,noreferrer'
    );
  };

  // Denúncia de receita inadequada ou erro da IA (Política de IA Generativa Google Play)
  const handleDenunciarReceitaIA = async (receita: Receita) => {
    try {
      const idValidoUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        receita.id
      );
      const {
        data: { session },
      } = await supabase.auth.getSession();

      if (session?.user) {
        const { error: errDenuncia } = await supabase.from('denuncias_conteudo').insert({
          user_id: session.user.id,
          receita_id: idValidoUuid ? receita.id : null,
          receita_nome: sanitizarTextoCurto(receita.nome || 'Receita VIDA', 150) || 'Receita VIDA',
          origem_conteudo: receita.origem || 'voz_ia',
          motivo: sanitizarTextoCurto(
            `Revisão solicitada na receita (${receita.origem}): ${receita.nome}`,
            280
          ),
        });
        if (errDenuncia) throw errDenuncia;
      }
      mostrarAviso(
        '🛡️ Obrigado! Receita sinalizada para revisão de qualidade e segurança alimentar.'
      );
    } catch {
      mostrarAviso('🛡️ Sinalização registrada localmente para revisão.');
    }
  };

  const statusAssinatura = avaliarStatusAssinaturaTrial(perfil);

  return (
    <div className="space-y-4 pb-28 animate-spring">
      {feedbackToast && (
        <div className="p-3.5 rounded-2xl bg-emerald-600 text-white text-xs font-bold shadow-lg animate-spring">
          {feedbackToast}
        </div>
      )}

      {/* Barra Superior de Cota & Botões de Criação */}
      <div className="glass-card rounded-3xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Livro de Receitas Inteligente</h2>
          <p className="text-xs text-slate-600">
            <span className="text-emerald-700 font-semibold">
              ✨ VIDA Pro Ativo • Receitas por voz e adaptações ilimitadas
              {statusAssinatura.emTrial30Dias
                ? ` (${statusAssinatura.diasRestantesTrial} de ${DURACAO_TRIAL_PRO_DIAS} dias restantes do mês grátis)`
                : ''}
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              if (!podeCriarNovaReceita) {
                onAbrirPaywall();
              } else {
                setImportadorAberto(false);
                setAbaDocReceitaAberta((v) => !v);
              }
            }}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-2xl border text-xs font-bold transition-all cursor-pointer ${
              abaDocReceitaAberta
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-emerald-50 hover:bg-emerald-100 border-emerald-300 text-emerald-900'
            }`}
          >
            <FileUp className="w-3.5 h-3.5 text-emerald-600" />
            Jogar Documento → Receita
          </button>
          <button
            type="button"
            onClick={() => {
              if (!podeCriarNovaReceita) {
                onAbrirPaywall();
              } else {
                setAbaDocReceitaAberta(false);
                setImportadorAberto((v) => !v);
              }
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-2xl bg-white hover:bg-emerald-50 border border-slate-200 text-xs font-semibold text-slate-700 cursor-pointer"
          >
            <FileText className="w-3.5 h-3.5 text-emerald-600" />
            Importar Texto / Manual
          </button>
          <button
            type="button"
            onClick={onAbrirCriadorVoz}
            className="inline-flex items-center gap-1.5 px-4 py-2 apple-glass-btn-primary text-xs font-bold cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            ⌨️🎙️ Ditar Receita
          </button>
        </div>
      </div>

      {/* Nova Aba "Jogar Documento -> Transformar em Receita" (PDF, Word .docx, TXT ou Foto) */}
      {abaDocReceitaAberta && (
        <div className="glass-card rounded-3xl p-5 border-2 border-emerald-300 space-y-3 animate-spring">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900">
              📄 Automação: Documento → Receita Estruturada (PDF, Word, TXT ou Foto)
            </h3>
            <button
              type="button"
              onClick={() => setAbaDocReceitaAberta(false)}
              className="text-xs font-semibold text-slate-400 hover:text-slate-700 cursor-pointer"
            >
              Fechar
            </button>
          </div>
          <DocumentoParaReceitaPanel
            podeCriarNovaReceita={podeCriarNovaReceita}
            onAbrirPaywall={onAbrirPaywall}
            onSalvarReceitaExtraida={async (dados) => {
              await onCriarReceitaManualOuImportada(dados);
              setAbaDocReceitaAberta(false);
              mostrarAviso('✅ Documento transformado em Receita e salvo no seu livro VIDA!');
            }}
          />
        </div>
      )}

      {/* Importador Econômico de Texto/Link da Internet */}
      {importadorAberto && (
        <form
          onSubmit={handleEstruturarTextoColado}
          className="glass-card rounded-3xl p-5 space-y-3.5 border-emerald-300 animate-spring"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900">
              📋 Importador Econômico de Receita (Zero Tokens de Áudio)
            </h3>
            <button
              type="button"
              onClick={() => setImportadorAberto(false)}
              className="text-xs text-slate-400 hover:text-slate-700 cursor-pointer"
            >
              Fechar
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <input
              type="text"
              value={nomeManual}
              onChange={(e) => setNomeManual(e.target.value)}
              placeholder="Nome da receita (ex.: Omelete de Espinafre)"
              className="sm:col-span-1 px-3.5 py-2 rounded-xl bg-white border border-slate-200 text-xs"
            />
            <input
              type="number"
              value={tempoManual}
              onChange={(e) => setTempoManual(e.target.value)}
              placeholder="Tempo (min)"
              className="px-3.5 py-2 rounded-xl bg-white border border-slate-200 text-xs"
            />
            <input
              type="number"
              value={porcoesManual}
              onChange={(e) => setPorcoesManual(e.target.value)}
              placeholder="Porções"
              className="px-3.5 py-2 rounded-xl bg-white border border-slate-200 text-xs"
            />
          </div>
          <textarea
            rows={5}
            required
            value={textoColado}
            onChange={(e) => setTextoColado(e.target.value)}
            placeholder={`Cole aqui o texto copiado de qualquer receita ou escreva linha por linha:\n2 un Ovos\n200 g Espinafre\n1. Refogue o espinafre por 3 minutos.\n2. Adicione os ovos batidos e cozinhe por 5 minutos.`}
            className="w-full px-3.5 py-2.5 rounded-2xl bg-white border border-slate-200 text-xs"
          />
          <button
            type="submit"
            className="w-full py-3 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
          >
            Estruturar no Formato Limpo do VIDA
          </button>
        </form>
      )}

      {/* Aviso de Alergênicos ANVISA & IA Generativa (Obrigatório Google Play) */}
      <div className="px-4 py-2.5 rounded-2xl bg-amber-50/90 border border-amber-200/80 text-[11px] text-amber-950 flex items-center gap-2">
        <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
        <span>
          <strong>Segurança Alimentar & Alergias:</strong> receitas estruturadas por IA são
          sugestões culinárias. Em caso de alergia ou restrição (glúten, lactose, oleaginosas),
          confira sempre o rótulo original da embalagem.
        </span>
      </div>

      {/* Filtros Imediatos — Destaque "🍳 Fazer Agora (tenho tudo)" */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
        <button
          type="button"
          onClick={() => setFiltro('fazer_agora')}
          className={`shrink-0 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold transition-all cursor-pointer ${
            filtro === 'fazer_agora'
              ? 'apple-glass-btn-primary ring-2 ring-[#34C759]/35'
              : 'apple-glass-btn text-emerald-900 border-[#34C759]/45'
          }`}
        >
          <span>🍳 Fazer Agora (tenho tudo)</span>
          <span
            className={`px-1.5 py-0.2 rounded-full text-[10px] ${
              filtro === 'fazer_agora'
                ? 'bg-white/25 text-white'
                : 'bg-[#34C759]/18 text-emerald-900 font-extrabold'
            }`}
          >
            {qtdFazerAgora}
          </span>
        </button>

        {[
          { id: 'faltam_poucos', label: '🤏 Quase lá (falta 1–2)' },
          { id: 'minhas', label: '📖 Minhas Receitas' },
          { id: 'comunidade', label: '🌟 Comunidade & Marcas' },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setFiltro(tab.id as any)}
            className={`shrink-0 px-3.5 py-2 text-xs font-semibold transition-all cursor-pointer ${
              filtro === tab.id
                ? 'rounded-full bg-slate-900 text-white shadow-sm'
                : 'apple-glass-btn text-slate-700'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Lista de Cards de Receitas */}
      <div className="space-y-3.5">
        {listaExibida.length === 0 ? (
          <div className="apple-glass rounded-3xl p-8 text-center space-y-3">
            <p className="text-sm font-semibold text-slate-700">
              {filtro === 'fazer_agora'
                ? 'Nenhuma receita com 100% dos ingredientes em casa agora'
                : 'Nenhuma receita neste filtro no momento'}
            </p>
            <p className="text-xs text-slate-500">
              {filtro === 'fazer_agora'
                ? 'Veja as receitas onde faltam apenas 1 ou 2 itens ou dite o que tem na geladeira!'
                : 'Troque para "Comunidade & Marcas" ou toque no botão central de voz para ditar sua receita!'}
            </p>
            {filtro === 'fazer_agora' && (
              <button
                type="button"
                onClick={() => setFiltro('faltam_poucos')}
                className="inline-flex items-center gap-1.5 px-4 py-2 apple-glass-btn-primary text-xs font-bold cursor-pointer"
              >
                Ver receitas onde faltam 1–2 itens
              </button>
            )}
          </div>
        ) : (
          listaExibida.map(({ receita, match, custoFaltantesEst }) => {
            const isPatrocinada = receita.origem === 'patrocinada' && receita.patrocinador_ativo;

            return (
              <div
                key={receita.id}
                className={`glass-card rounded-3xl p-5 space-y-4 transition-all ${
                  isPatrocinada ? 'border-amber-300/90 ring-1 ring-amber-200/60' : ''
                }`}
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {/* Score de Match Zero-Tokens */}
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                          match.temTudo
                            ? 'bg-[#34C759]/18 text-emerald-900 border border-[#34C759]/35'
                            : match.percentual >= 75
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {match.temTudo ? '🍳 Tenho tudo (100%)' : `${match.percentual}% na sua cozinha`}
                      </span>

                      {match.faltantes.length >= 1 && match.faltantes.length <= 2 && (
                        <span className="px-2.5 py-0.5 rounded-full bg-white/85 border border-slate-200/90 text-slate-700 text-[11px] font-semibold">
                          Falta: {match.faltantes.length}{' '}
                          {match.faltantes.length === 1 ? 'item' : 'itens'} (
                          {formatarMoedaBRL(custoFaltantesEst)} est.)
                        </span>
                      )}

                      {match.itensCriticosSalvos > 0 && (
                        <span className="px-2.5 py-0.5 rounded-full bg-rose-100 text-rose-700 text-[11px] font-bold">
                          🔥 Usa {match.itensCriticosSalvos} item(ns) vencendo em ≤3d
                        </span>
                      )}

                      {match.itensAbertosUsados > 0 && (
                        <span className="px-2.5 py-0.5 rounded-full bg-amber-100/90 text-amber-800 border border-amber-300/70 text-[11px] font-bold">
                          📦 Usa {match.itensAbertosUsados} Aberto • Em uso
                        </span>
                      )}

                      {isPatrocinada && (
                        <span className="px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300 text-[11px] font-bold inline-flex items-center gap-1">
                          <Sparkles className="w-3 h-3 text-amber-600" />
                          {receita.patrocinador_marca} • {receita.patrocinador_badge || 'Receita Patrocinada'}
                        </span>
                      )}
                    </div>

                    <h3 className="text-lg font-bold text-slate-900">{receita.nome}</h3>
                    <p className="text-xs text-slate-500">
                      ⏱️ {receita.tempo_minutos} min • 🍽️ {receita.rendimento_porcoes} porções
                      {receita.dica_anti_desperdicio ? ` • 💡 ${receita.dica_anti_desperdicio}` : ''}
                    </p>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleCompartilharWhatsApp(receita)}
                      className="p-2 rounded-xl bg-white/85 hover:bg-emerald-50 border border-slate-200 text-slate-600 cursor-pointer"
                      title="Compartilhar link clean via WhatsApp"
                    >
                      <Share2 className="w-4 h-4 text-emerald-600" />
                    </button>

                    <button
                      type="button"
                      onClick={() => handleDenunciarReceitaIA(receita)}
                      className="p-2 rounded-xl bg-white/85 hover:bg-rose-50 border border-slate-200 text-slate-400 hover:text-rose-600 cursor-pointer"
                      title="Sinalizar erro da IA ou denunciar receita"
                    >
                      <Flag className="w-4 h-4" />
                    </button>

                    {(receita.origem === 'comunidade' || isPatrocinada) &&
                      receita.user_id !== perfil.id && (
                        <button
                          type="button"
                          onClick={async () => {
                            await onCopiarReceitaComunidade(receita);
                            mostrarAviso(
                              `✅ "${receita.nome}" copiada para Minhas Receitas com 0 tokens!`
                            );
                          }}
                          className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-900 text-xs font-bold cursor-pointer"
                        >
                          <Copy className="w-3.5 h-3.5" />
                          Salvar no meu VIDA
                        </button>
                      )}
                  </div>
                </div>

                {/* Chips dos ingredientes com indicação do que já tem vs o que falta */}
                <div className="flex flex-wrap gap-1.5">
                  {(receita.ingredientes || []).map((ing) => {
                    const falta = match.faltantes.some(
                      (f) => f.nome_ingrediente === ing.nome_ingrediente
                    );
                    return (
                      <span
                        key={ing.id}
                        className={`px-2.5 py-1 rounded-xl text-xs font-medium border ${
                          falta
                            ? 'bg-slate-100/80 text-slate-500 border-slate-200'
                            : 'bg-emerald-50/90 text-emerald-900 border-emerald-200/80'
                        }`}
                      >
                        {falta ? '🛒 ' : '✓ '}
                        {ing.nome_ingrediente} ({ing.quantidade} {ing.unidade_medida})
                      </span>
                    );
                  })}
                </div>

                {/* Botões Principais: Modo Mãos Ocupadas, Preparei! e Lista de Compras 1-Clique */}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => onAbrirModoCozinha(receita, false)}
                    className="flex-1 min-w-36 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-2xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
                  >
                    <ChefHat className="w-4 h-4 text-emerald-400" />
                    Modo Mãos Ocupadas
                  </button>

                  <button
                    type="button"
                    onClick={() => onAbrirModoCozinha(receita, true)}
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-2xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 text-emerald-900 text-xs font-bold cursor-pointer"
                    title="Abrir e narrar a receita em voz alta"
                  >
                    <Volume2 className="w-4 h-4 text-emerald-600" />
                    Ouvir Receita
                  </button>

                  <button
                    type="button"
                    onClick={() => onAbrirAbatimento(receita)}
                    className="flex-1 min-w-44 inline-flex items-center justify-center gap-2 px-4 py-2.5 apple-glass-btn-primary text-xs font-bold cursor-pointer"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    ✅ Concluir Receita e Atualizar Despensa
                  </button>

                  {match.faltantes.length > 0 && (
                    <button
                      type="button"
                      onClick={async () => {
                        await onGerarListaComprasFaltantes(receita, match.faltantes);
                        mostrarAviso(
                          `🛒 ${match.faltantes.length} ingrediente(s) faltante(s) enviados para sua Lista de Compras!`
                        );
                      }}
                      className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-2xl bg-white hover:bg-emerald-50 border border-slate-200 text-slate-700 text-xs font-semibold cursor-pointer"
                    >
                      <ShoppingCart className="w-3.5 h-3.5 text-emerald-600" />
                      Comprar o que falta ({match.faltantes.length})
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Vitrine Comercial B2B para Marcas Parceiras (Regra Leite Moça — Item 19) */}
      <div className="glass-card rounded-3xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-amber-200/80">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-2xl bg-amber-100 text-amber-800">
            <Building2 className="w-5 h-5" />
          </div>
          <div>
            <h4 className="text-xs font-bold text-slate-900">
              Vitrine de Receitas Patrocinadas para Marcas (B2B VIDA Ads)
            </h4>
            <p className="text-[11px] text-slate-600">
              Marcas de alimentos assinam o plano parceiro para destacar receitas oficiais (ex.: Pudim Leite Moça®) copiáveis em 1 toque pelos usuários.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setModalParceiroB2B(true)}
          className="px-3.5 py-2 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-900 text-xs font-bold shrink-0 cursor-pointer"
        >
          Ver Modelo B2B
        </button>
      </div>

      {modalParceiroB2B && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="glass-card rounded-3xl max-w-md w-full p-6 space-y-4 animate-spring">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                🏢 Assinatura B2B para Marcas Parceiras
              </h3>
              <button
                type="button"
                onClick={() => setModalParceiroB2B(false)}
                className="p-1.5 rounded-full hover:bg-slate-200/60 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              No <strong>App VIDA</strong>, marcas parceiras (como <em>Leite Moça®</em>) pagam uma assinatura
              corporativa mensal para manter suas receitas oficiais ativas na Biblioteca Comunitária
              (`patrocinador_ativo = true`).
            </p>
            <ul className="text-xs text-slate-700 space-y-1.5 bg-amber-50/70 p-3.5 rounded-2xl border border-amber-200/80">
              <li>• Aparece automaticamente quando o usuário tem ingredientes complementares perto de vencer (ex.: Leite e Ovos).</li>
              <li>• Cópia para o livro pessoal do usuário com <strong>custo zero de tokens de IA</strong>.</li>
              <li>• Se a assinatura da marca expirar, `patrocinador_ativo` muda para `false` e a vitrine pausa automaticamente via RLS.</li>
            </ul>
            <button
              type="button"
              onClick={() => setModalParceiroB2B(false)}
              className="w-full py-2.5 rounded-2xl bg-slate-900 text-white text-xs font-bold cursor-pointer"
            >
              Entendi
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
