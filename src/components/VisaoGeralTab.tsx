import React, { useState } from 'react';
import {
  Snowflake,
  ChefHat,
  Sparkles,
  Share2,
  Award,
  Check,
  X,
  ArrowRight,
  TrendingUp,
  AlertTriangle,
  Camera,
  Mic,
} from 'lucide-react';
import type { AbaAtiva, EstoqueItem, PerfilUsuario, Receita } from '../types/vida';
import {
  calcularDiasRestantes,
  calcularMatchReceita,
  formatarMoedaBRL,
  obterSemaforoValidade,
} from '../lib/vidaUtils';

interface VisaoGeralTabProps {
  perfil: PerfilUsuario;
  estoque: EstoqueItem[];
  receitas: Receita[];
  onCongelarItem: (item: EstoqueItem) => void;
  onConsumirItem: (item: EstoqueItem) => void;
  onDescartarItem: (item: EstoqueItem) => void;
  onAbrirReceita: (receita: Receita) => void;
  onMudarAba: (aba: AbaAtiva) => void;
  onAbrirFotoNotaFiscal?: () => void;
  onAbrirCriadorVoz?: () => void;
}

export const VisaoGeralTab: React.FC<VisaoGeralTabProps> = ({
  perfil,
  estoque,
  receitas,
  onCongelarItem,
  onConsumirItem,
  onDescartarItem,
  onAbrirReceita,
  onMudarAba,
  onAbrirFotoNotaFiscal,
  onAbrirCriadorVoz,
}) => {
  const [checkinAberto, setCheckinAberto] = useState(false);
  const [indiceCheckin, setIndiceCheckin] = useState(0);
  const [copiadoStory, setCopiadoStory] = useState(false);

  const disponiveis = estoque.filter((i) => i.status === 'disponivel');
  const criticos = [...disponiveis]
    .filter((i) => calcularDiasRestantes(i.data_validade) <= 3)
    .sort((a, b) => calcularDiasRestantes(a.data_validade) - calcularDiasRestantes(b.data_validade));

  const totalHistorico = perfil.itens_salvos_count + perfil.itens_descartados_count;
  const taxaAproveitamento =
    totalHistorico > 0
      ? Math.min(100, Math.round((perfil.itens_salvos_count / totalHistorico) * 100))
      : disponiveis.length > 0
      ? 94
      : 100;

  // Melhor sugestão rápida do que cozinhar hoje (Zero tokens — cruzamento local)
  const receitasComMatch = receitas
    .map((r) => ({ receita: r, match: calcularMatchReceita(r, disponiveis) }))
    .sort((a, b) => {
      if (b.match.itensCriticosSalvos !== a.match.itensCriticosSalvos) {
        return b.match.itensCriticosSalvos - a.match.itensCriticosSalvos;
      }
      return b.match.percentual - a.match.percentual;
    });

  const melhorSugestao = receitasComMatch[0] || null;

  // Anéis estilo Apple Watch
  const raioExterno = 42;
  const circExterno = 2 * Math.PI * raioExterno;
  const offsetExterno = circExterno - (taxaAproveitamento / 100) * circExterno;

  const metaEconomiaMensal = 200;
  const pctEconomia = Math.min(100, Math.round((perfil.valor_economizado_brl / metaEconomiaMensal) * 100));
  const raioInterno = 31;
  const circInterno = 2 * Math.PI * raioInterno;
  const offsetInterno = circInterno - (pctEconomia / 100) * circInterno;

  const handleCompartilharStory = async () => {
    const texto = `🌱 Minha cozinha teve ${taxaAproveitamento}% de aproveitamento este mês e já economizei ${formatarMoedaBRL(
      perfil.valor_economizado_brl
    )} evitando desperdício com o App VIDA!`;
    if (navigator.share) {
      try {
        await navigator.share({ title: 'Meu Impacto no App VIDA', text: texto });
        return;
      } catch {
        // fallback clipboard
      }
    }
    await navigator.clipboard.writeText(texto);
    setCopiadoStory(true);
    setTimeout(() => setCopiadoStory(false), 2500);
  };

  const itemAtualCheckin = disponiveis[indiceCheckin] || null;

  return (
    <div className="space-y-5 pb-28 animate-spring">
      {/* Cabeçalho + Anéis de Saúde da Cozinha & Termômetro R$ */}
      <div className="glass-card rounded-3xl p-5 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-5">
          <div className="flex items-center gap-4">
            {/* Anéis estilo Apple Watch em tons de verde claro */}
            <div className="relative w-24 h-24 shrink-0 flex items-center justify-center">
              <svg className="w-24 h-24 -rotate-90" viewBox="0 0 100 100">
                <circle
                  cx="50"
                  cy="50"
                  r={raioExterno}
                  stroke="#dcfce7"
                  strokeWidth="8"
                  fill="none"
                />
                <circle
                  cx="50"
                  cy="50"
                  r={raioExterno}
                  stroke="#10b981"
                  strokeWidth="8"
                  strokeLinecap="round"
                  strokeDasharray={circExterno}
                  strokeDashoffset={offsetExterno}
                  fill="none"
                />
                <circle
                  cx="50"
                  cy="50"
                  r={raioInterno}
                  stroke="#e2e8f0"
                  strokeWidth="7"
                  fill="none"
                />
                <circle
                  cx="50"
                  cy="50"
                  r={raioInterno}
                  stroke="#34d399"
                  strokeWidth="7"
                  strokeLinecap="round"
                  strokeDasharray={circInterno}
                  strokeDashoffset={offsetInterno}
                  fill="none"
                />
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-lg font-bold text-slate-900">{taxaAproveitamento}%</span>
                <span className="text-[10px] font-medium text-emerald-700">Saúde</span>
              </div>
            </div>

            <div>
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 bg-emerald-100/80 px-2.5 py-0.5 rounded-full">
                <TrendingUp className="w-3.5 h-3.5" />
                Anéis da Cozinha
              </span>
              <h2 className="text-xl font-bold text-slate-900 mt-1">
                Olá, {perfil.nome.split(' ')[0]}!
              </h2>
              <p className="text-xs text-slate-600 mt-0.5">
                Você já economizou{' '}
                <strong className="text-emerald-700">
                  {formatarMoedaBRL(perfil.valor_economizado_brl)}
                </strong>{' '}
                salvando <strong>{perfil.itens_salvos_count}</strong> alimentos antes do vencimento.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap sm:flex-col gap-2">
            <button
              type="button"
              onClick={handleCompartilharStory}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-2xl bg-white/85 hover:bg-white border border-slate-200/80 text-xs font-semibold text-slate-700 shadow-xs transition-all cursor-pointer"
            >
              <Share2 className="w-3.5 h-3.5 text-emerald-600" />
              {copiadoStory ? 'Card copiado!' : 'Compartilhar Impacto'}
            </button>
            <button
              type="button"
              onClick={() => {
                setIndiceCheckin(0);
                setCheckinAberto((v) => !v);
              }}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-2xl bg-emerald-50 hover:bg-emerald-100/80 border border-emerald-200/80 text-xs font-semibold text-emerald-800 transition-all cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              Check-in Rápido (2 min)
            </button>
          </div>
        </div>

        {/* Barra Termômetro de Economia em R$ */}
        <div className="mt-5 pt-4 border-t border-slate-200/60">
          <div className="flex items-center justify-between text-xs mb-1.5">
            <span className="font-medium text-slate-600">
              Termômetro de Economia Mensal (o VIDA Pro custa R$ 14,90 e se paga sozinho)
            </span>
            <span className="font-bold text-emerald-700">
              {formatarMoedaBRL(perfil.valor_economizado_brl)} / R$ {metaEconomiaMensal},00
            </span>
          </div>
          <div className="h-2.5 w-full rounded-full bg-slate-200/70 overflow-hidden">
            <div
              className="h-full rounded-full bg-gradient-to-r from-emerald-400 to-emerald-600 transition-all duration-500"
              style={{ width: `${Math.max(6, pctEconomia)}%` }}
            />
          </div>
        </div>
      </div>

      {/* Atalhos Rápidos de Abastecimento: Foto da Nota Fiscal do Mercado & Ditado por Voz */}
      <div className="glass-card rounded-3xl p-4 sm:p-5 border border-emerald-200/90 bg-gradient-to-r from-emerald-50/90 via-white/95 to-emerald-50/75">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3.5">
          <div className="space-y-1">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] font-bold uppercase tracking-wide">
              <Camera className="w-3 h-3" />
              NOVO • ABASTECER ESTOQUE PELA NOTA DO MERCADO
            </span>
            <h3 className="text-sm sm:text-base font-bold text-slate-900">
              Comprou no mercado? Tire uma foto da nota fiscal!
            </h3>
            <p className="text-xs text-slate-600">
              Fotografe os ingredientes na nota fiscal (ou envie da galeria) para adicionar tudo na
              despensa com validade automática.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                if (onAbrirFotoNotaFiscal) {
                  onAbrirFotoNotaFiscal();
                } else {
                  onMudarAba('despensa');
                }
              }}
              className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 px-4 py-3 rounded-2xl bg-gradient-to-r from-emerald-500 to-emerald-600 hover:from-emerald-600 hover:to-emerald-700 text-white text-xs font-bold shadow-md shadow-emerald-500/25 active:scale-95 transition-all cursor-pointer"
            >
              <Camera className="w-4 h-4" />
              Fotografar Nota Fiscal
            </button>
            {onAbrirCriadorVoz && (
              <button
                type="button"
                onClick={onAbrirCriadorVoz}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-3 apple-glass-btn text-emerald-900 text-xs font-bold cursor-pointer"
              >
                <Mic className="w-4 h-4 text-[#34C759]" />
                ⌨️ Ditar pelo Teclado
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Check-in Rápido de Domingo estilo Tinder/Cards */}
      {checkinAberto && (
        <div className="glass-card rounded-3xl p-5 border-emerald-300/80 animate-spring">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                ⚡ Check-in Rápido da Geladeira (Estilo Cards)
              </h3>
              <p className="text-xs text-slate-500">
                Confirme em segundos se o alimento ainda está na despensa ou já acabou.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setCheckinAberto(false)}
              className="text-xs text-slate-500 hover:text-slate-800 font-medium cursor-pointer"
            >
              Fechar
            </button>
          </div>

          {itemAtualCheckin ? (
            <div className="p-4 rounded-2xl bg-white/85 border border-slate-200/80 flex flex-col sm:flex-row items-center justify-between gap-4">
              <div>
                <span className="text-xs font-semibold uppercase text-slate-400">
                  Item {indiceCheckin + 1} de {disponiveis.length} • {itemAtualCheckin.local_armazenamento}
                </span>
                <p className="text-lg font-bold text-slate-900 mt-0.5">
                  {itemAtualCheckin.nome_exibicao} ({itemAtualCheckin.quantidade}{' '}
                  {itemAtualCheckin.unidade_medida})
                </p>
                <p className="text-xs text-slate-500">
                  Validade: {itemAtualCheckin.data_validade}
                </p>
              </div>
              <div className="flex items-center gap-2.5 w-full sm:w-auto">
                <button
                  type="button"
                  onClick={() => {
                    onConsumirItem(itemAtualCheckin);
                  }}
                  className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-2xl bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold border border-rose-200 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                  Já acabou
                </button>
                <button
                  type="button"
                  onClick={() => setIndiceCheckin((i) => i + 1)}
                  className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-2xl bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-semibold shadow-sm cursor-pointer"
                >
                  <Check className="w-4 h-4" />
                  Ainda tenho
                </button>
              </div>
            </div>
          ) : (
            <div className="p-4 rounded-2xl bg-emerald-50/80 text-emerald-800 text-xs font-semibold text-center">
              🎉 Check-in concluído! Seu estoque está 100% sincronizado para a semana.
            </div>
          )}
        </div>
      )}

      {/* Alerta de Itens Próximos do Vencimento */}
      <div className="glass-card rounded-3xl p-5 space-y-3.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-5 h-5 text-amber-500" />
            <h3 className="text-base font-bold text-slate-900">
              Atenção Hoje na Cozinha ({criticos.length})
            </h3>
          </div>
          <button
            type="button"
            onClick={() => onMudarAba('despensa')}
            className="text-xs font-semibold text-emerald-700 hover:underline cursor-pointer"
          >
            Ver despensa completa
          </button>
        </div>

        {criticos.length === 0 ? (
          <div className="p-4 rounded-2xl bg-emerald-50/70 border border-emerald-100 text-xs text-emerald-800 font-medium">
            🌿 Nenhum alimento crítico nos próximos 3 dias! Sua geladeira está em dia.
          </div>
        ) : (
          <div className="space-y-2.5">
            {criticos.slice(0, 5).map((item) => {
              const sem = obterSemaforoValidade(item.data_validade);
              return (
                <div
                  key={item.id}
                  className="p-3.5 rounded-2xl bg-white/80 border border-slate-200/75 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3">
                    <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${sem.dotClass}`} />
                    <div>
                      <p className="text-sm font-semibold text-slate-900">
                        {item.nome_exibicao}{' '}
                        <span className="text-xs font-normal text-slate-500">
                          • {item.quantidade} {item.unidade_medida} ({item.local_armazenamento})
                        </span>
                      </p>
                      <span
                        className={`inline-block mt-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${sem.badgeClass}`}
                      >
                        {sem.rotulo}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    {item.local_armazenamento !== 'freezer' && (
                      <button
                        type="button"
                        onClick={() => onCongelarItem(item)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-sky-50 hover:bg-sky-100 text-sky-700 border border-sky-200/80 text-xs font-semibold transition-all cursor-pointer"
                      >
                        <Snowflake className="w-3.5 h-3.5" />
                        Congelar Agora
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onConsumirItem(item)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200/80 text-xs font-semibold transition-all cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" />
                      Já consumi
                    </button>
                    <button
                      type="button"
                      onClick={() => onDescartarItem(item)}
                      className="px-2.5 py-1.5 rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50 text-xs transition-all cursor-pointer"
                      title="Descartei"
                    >
                      🗑️
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Sugestão Rápida do que Cozinhar Hoje */}
      {melhorSugestao && (
        <div className="glass-card rounded-3xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-100/90 text-emerald-800 text-[11px] font-bold">
              <ChefHat className="w-3.5 h-3.5" />
              SUGESTÃO DO DIA • {melhorSugestao.match.percentual}% NA SUA COZINHA
            </div>
            <h3 className="text-lg font-bold text-slate-900">{melhorSugestao.receita.nome}</h3>
            <p className="text-xs text-slate-600">
              ⏱️ {melhorSugestao.receita.tempo_minutos} min •{' '}
              {melhorSugestao.match.itensCriticosSalvos > 0
                ? `Salva ${melhorSugestao.match.itensCriticosSalvos} item(ns) perto de vencer!`
                : melhorSugestao.receita.dica_anti_desperdicio || 'Receita prática anti-desperdício'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onAbrirReceita(melhorSugestao.receita)}
            className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-2xl bg-gradient-to-r from-emerald-500 to-emerald-600 hover:from-emerald-600 hover:to-emerald-700 text-white text-xs font-bold shadow-md shadow-emerald-500/20 shrink-0 cursor-pointer"
          >
            Cozinhar Agora
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Conquistas Minimalistas */}
      <div className="glass-card rounded-3xl p-5">
        <div className="flex items-center gap-2 mb-3">
          <Award className="w-4 h-4 text-emerald-600" />
          <h3 className="text-sm font-bold text-slate-900">Conquistas Anti-Desperdício</h3>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <div className="p-3 rounded-2xl bg-white/75 border border-slate-200/70 flex items-center gap-2.5">
            <span className="text-xl">🌱</span>
            <div>
              <p className="text-xs font-bold text-slate-900">Semana Desperdício Zero</p>
              <p className="text-[11px] text-slate-500">Saúde da cozinha acima de 90%</p>
            </div>
          </div>
          <div className="p-3 rounded-2xl bg-white/75 border border-slate-200/70 flex items-center gap-2.5">
            <span className="text-xl">🥣</span>
            <div>
              <p className="text-xs font-bold text-slate-900">Mestre do Reaproveitamento</p>
              <p className="text-[11px] text-slate-500">
                {perfil.itens_salvos_count} alimentos resgatados a tempo
              </p>
            </div>
          </div>
          <div className="p-3 rounded-2xl bg-white/75 border border-slate-200/70 flex items-center gap-2.5">
            <span className="text-xl">💰</span>
            <div>
              <p className="text-xs font-bold text-slate-900">Guardião do Bolso</p>
              <p className="text-[11px] text-slate-500">
                {formatarMoedaBRL(perfil.valor_economizado_brl)} economizados
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
