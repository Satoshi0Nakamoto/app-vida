import React, { useMemo, useState } from 'react';
import { Minus, Plus, Scale, CheckCircle2, X, PackageOpen } from 'lucide-react';
import type { AbatimentoReceitaConfirmado, EstoqueItem, Receita } from '../types/vida';
import { formatarPilulaEstoque, normalizarTexto } from '../lib/vidaUtils';

export interface ItemAbatimentoCalculado {
  selecionado: boolean;
  estoqueItem: EstoqueItem;
  ingredienteNome: string;
  modoBaixa: 'gramas_parcial' | 'unidades';
  gramasDescontar: number;
  unidadesDescontar: number;
  pesoPacoteGramas: number;
  potesUsados: number | null;
}

interface AbaterEstoqueModalProps {
  receita: Receita;
  estoqueDisponivel: EstoqueItem[];
  onFechar: () => void;
  onConfirmarAbatimento: (itens: AbatimentoReceitaConfirmado[]) => Promise<void>;
}

function obterPesoPacoteGramas(item: EstoqueItem): number | null {
  const un = String(item.unidade_medida || 'un').toLowerCase();
  const p = Number(item.peso_volume_unitario || 0);
  if (p > 0) {
    if (un === 'kg' || un === 'l') return Math.round(p * 1000);
    if (un === 'g' || un === 'ml') return Math.round(p);
  }
  if (!p && (un === 'g' || un === 'ml') && Number(item.quantidade || 0) > 25) {
    return Math.round(Number(item.quantidade));
  }
  if (!p && (un === 'kg' || un === 'l')) {
    return 1000;
  }
  return null;
}

function converterIngredienteParaGramas(
  qtd: number,
  unidadeReceita: string,
  pesoPacoteGramas: number | null
): number | null {
  const u = normalizarTexto(unidadeReceita);
  const val = Math.max(0.1, Number(qtd) || 1);
  if (u === 'kg' || u === 'l' || u === 'litro' || u === 'litros') return Math.round(val * 1000);
  if (u === 'g' || u === 'ml' || u === 'gramas') return Math.round(val);
  if (u.includes('xicara') || u.includes('copo')) return Math.round(val * 160);
  if (u.includes('colher')) return Math.round(val * 15);
  if (u.includes('scoop') || u.includes('fatia')) return Math.round(val * 30);
  if (pesoPacoteGramas && pesoPacoteGramas > 0) {
    return Math.round(val * pesoPacoteGramas);
  }
  return null;
}

export const AbaterEstoqueModal: React.FC<AbaterEstoqueModalProps> = ({
  receita,
  estoqueDisponivel,
  onFechar,
  onConfirmarAbatimento,
}) => {
  // Prioriza pacotes já Abertos • Em uso primeiro, depois FEFO (menor data_validade)
  const itensIniciais = useMemo<ItemAbatimentoCalculado[]>(() => {
    const ordenados = [...estoqueDisponivel].sort((a, b) => {
      const aAberto = Number(a.unidades_abertas || 0) > 0 || Boolean(a.aberto_em) ? 1 : 0;
      const bAberto = Number(b.unidades_abertas || 0) > 0 || Boolean(b.aberto_em) ? 1 : 0;
      if (bAberto !== aAberto) return bAberto - aAberto;
      return a.data_validade.localeCompare(b.data_validade);
    });

    const vistosIds = new Set<string>();
    const lista: ItemAbatimentoCalculado[] = [];

    for (const ing of receita.ingredientes || []) {
      const alvo = normalizarTexto(ing.nome_ingrediente);
      const match = ordenados.find((est) => {
        if (vistosIds.has(est.id) || est.quantidade <= 0) return false;
        const n = normalizarTexto(est.nome_exibicao);
        return n === alvo || n.includes(alvo) || alvo.includes(n);
      });

      if (!match) continue;
      vistosIds.add(match.id);

      const pesoPacote = obterPesoPacoteGramas(match);
      const medidorG =
        match.medidor_gramas && match.medidor_gramas > 0 ? Number(match.medidor_gramas) : null;
      const gramasReceita = converterIngredienteParaGramas(
        ing.quantidade,
        ing.unidade_medida,
        pesoPacote
      );

      if (medidorG) {
        const baseG = gramasReceita || medidorG;
        const potes = Math.max(1, Math.round(baseG / medidorG));
        lista.push({
          selecionado: true,
          estoqueItem: match,
          ingredienteNome: ing.nome_ingrediente,
          modoBaixa: 'gramas_parcial',
          gramasDescontar: potes * medidorG,
          unidadesDescontar: 0,
          pesoPacoteGramas: pesoPacote || 1000,
          potesUsados: potes,
        });
      } else if (pesoPacote || gramasReceita) {
        const pacoteRef = pesoPacote || 500;
        const gFinal = Math.max(10, gramasReceita || Math.min(200, pacoteRef));
        lista.push({
          selecionado: true,
          estoqueItem: match,
          ingredienteNome: ing.nome_ingrediente,
          modoBaixa: 'gramas_parcial',
          gramasDescontar: gFinal,
          unidadesDescontar: 0,
          pesoPacoteGramas: pacoteRef,
          potesUsados: null,
        });
      } else {
        lista.push({
          selecionado: true,
          estoqueItem: match,
          ingredienteNome: ing.nome_ingrediente,
          modoBaixa: 'unidades',
          gramasDescontar: 0,
          unidadesDescontar: Math.min(
            Number(match.quantidade || 1),
            Math.max(1, Number(ing.quantidade) || 1)
          ),
          pesoPacoteGramas: 0,
          potesUsados: null,
        });
      }
    }

    return lista;
  }, [receita, estoqueDisponivel]);

  const [linhas, setLinhas] = useState<ItemAbatimentoCalculado[]>(itensIniciais);
  const [salvando, setSalvando] = useState(false);

  const alternarSelecionado = (idx: number) => {
    setLinhas((prev) =>
      prev.map((l, i) => (i === idx ? { ...l, selecionado: !l.selecionado } : l))
    );
  };

  const alterarPotes = (idx: number, delta: number) => {
    setLinhas((prev) =>
      prev.map((linha, i) => {
        if (i !== idx || !linha.estoqueItem.medidor_gramas) return linha;
        const novosPotes = Math.max(0, (linha.potesUsados || 0) + delta);
        return {
          ...linha,
          selecionado: novosPotes > 0,
          potesUsados: novosPotes,
          gramasDescontar: Math.round(novosPotes * linha.estoqueItem.medidor_gramas),
        };
      })
    );
  };

  const alterarValorLinha = (idx: number, delta: number) => {
    setLinhas((prev) =>
      prev.map((linha, i) => {
        if (i !== idx) return linha;
        if (linha.modoBaixa === 'gramas_parcial') {
          const passo = 25;
          const maxG = Math.max(
            linha.pesoPacoteGramas * Math.max(1, Number(linha.estoqueItem.quantidade || 1)),
            5000
          );
          const novoG = Math.max(0, Math.min(maxG, linha.gramasDescontar + delta * passo));
          return {
            ...linha,
            selecionado: novoG > 0,
            gramasDescontar: novoG,
          };
        }
        const novaUn = Math.max(
          0,
          Math.min(Number(linha.estoqueItem.quantidade || 1), linha.unidadesDescontar + delta)
        );
        return {
          ...linha,
          selecionado: novaUn > 0,
          unidadesDescontar: Number(novaUn.toFixed(2)),
        };
      })
    );
  };

  const handleSalvar = async () => {
    setSalvando(true);
    try {
      const confirmados: AbatimentoReceitaConfirmado[] = linhas
        .filter(
          (l) =>
            l.selecionado &&
            (l.modoBaixa === 'gramas_parcial' ? l.gramasDescontar > 0 : l.unidadesDescontar > 0)
        )
        .map((l) => ({
          estoqueItem: l.estoqueItem,
          ingredienteNome: l.ingredienteNome,
          modoBaixa: l.modoBaixa,
          gramasDescontar: l.gramasDescontar,
          unidadesDescontar: l.unidadesDescontar,
        }));

      await onConfirmarAbatimento(confirmados);
      onFechar();
    } finally {
      setSalvando(false);
    }
  };

  return (
    <div
      onClick={onFechar}
      className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-md flex items-end sm:items-center justify-center p-2.5 sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="apple-glass rounded-3xl max-w-lg w-full p-5 sm:p-6 space-y-4 animate-spring"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-800">
              Baixa Inteligente FEFO • 1 Toque
            </span>
            <h3 className="text-lg font-bold text-slate-900 mt-0.5">
              ✅ Concluir: {receita.nome}
            </h3>
            <p className="text-xs text-slate-600">
              Abate gramas do pacote aberto (ou marca fechado como <strong>Aberto • Em uso</strong>) e registra no feed da cozinha.
            </p>
          </div>
          <button
            type="button"
            onClick={onFechar}
            className="p-2 rounded-full bg-white/75 hover:bg-white text-slate-600 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {linhas.length === 0 ? (
          <div className="p-4 rounded-2xl bg-amber-50/90 border border-amber-200 text-xs text-amber-900">
            Nenhum ingrediente desta receita foi encontrado disponível no estoque atual para abater.
          </div>
        ) : (
          <div className="space-y-2.5 max-h-80 overflow-y-auto pr-1">
            {linhas.map((linha, idx) => {
              const medidorG = linha.estoqueItem.medidor_gramas;
              const unLower = String(linha.estoqueItem.unidade_medida || 'un').toLowerCase();
              const sufixoG = unLower === 'l' || unLower === 'ml' ? 'ml' : 'g';
              const pesoAbertoAtual =
                linha.estoqueItem.peso_restante_aberto_g ?? linha.pesoPacoteGramas;
              const jaAberto =
                Number(linha.estoqueItem.unidades_abertas || 0) > 0 ||
                Boolean(linha.estoqueItem.aberto_em);

              return (
                <div
                  key={linha.estoqueItem.id}
                  className={`p-3.5 rounded-2xl border transition-all space-y-2 ${
                    linha.selecionado
                      ? 'bg-white/85 border-white/95 shadow-2xs'
                      : 'bg-white/45 border-white/60 opacity-60'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <label className="flex items-start gap-2.5 min-w-0 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={linha.selecionado}
                        onChange={() => alternarSelecionado(idx)}
                        className="mt-1 w-4 h-4 accent-[#34C759] rounded shrink-0"
                      />
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-slate-900 truncate">
                          {linha.estoqueItem.nome_exibicao}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          Estoque: {formatarPilulaEstoque(linha.estoqueItem).completo}
                          {jaAberto && linha.estoqueItem.peso_restante_aberto_g != null
                            ? ` • ~${Math.round(linha.estoqueItem.peso_restante_aberto_g)}${sufixoG} abertos`
                            : ''}
                        </p>
                        {linha.modoBaixa === 'gramas_parcial' && linha.selecionado && (
                          <p className="text-[11px] text-emerald-800 font-semibold flex items-center gap-1 mt-0.5">
                            <PackageOpen className="w-3 h-3 text-[#34C759] shrink-0" />
                            {pesoAbertoAtual - linha.gramasDescontar > 0
                              ? jaAberto
                                ? `Restarão ~${Math.round(pesoAbertoAtual - linha.gramasDescontar)}${sufixoG} no pacote em uso`
                                : `Abre 1 pacote (~${Math.round(pesoAbertoAtual - linha.gramasDescontar)}${sufixoG} restantes)`
                              : 'Conclui 1 pacote aberto (-1 un)'}
                          </p>
                        )}
                      </div>
                    </label>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => alterarValorLinha(idx, -1)}
                        className="w-8 h-8 rounded-full apple-glass-btn flex items-center justify-center text-slate-700 cursor-pointer"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <span className="min-w-20 text-center text-xs sm:text-sm font-extrabold text-emerald-800 tabular-nums">
                        {linha.modoBaixa === 'gramas_parcial'
                          ? `-${linha.gramasDescontar} ${sufixoG}`
                          : `-${linha.unidadesDescontar} ${linha.estoqueItem.unidade_medida}`}
                      </span>
                      <button
                        type="button"
                        onClick={() => alterarValorLinha(idx, 1)}
                        className="w-8 h-8 rounded-full apple-glass-btn flex items-center justify-center text-slate-700 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {medidorG && medidorG > 0 ? (
                    <div className="p-2.5 rounded-xl bg-[#34C759]/12 border border-[#34C759]/30 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-xs text-emerald-950">
                        <Scale className="w-3.5 h-3.5 text-[#34C759] shrink-0" />
                        <span>
                          <strong>{linha.estoqueItem.medidor_nome || 'Pote'}:</strong> {medidorG}g ×{' '}
                          <strong>{linha.potesUsados || 0}</strong> ={' '}
                          <strong>{(linha.potesUsados || 0) * medidorG}g</strong>
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => alterarPotes(idx, -1)}
                          className="px-2 py-1 rounded-lg bg-white border border-emerald-200 text-[11px] font-bold text-emerald-800 cursor-pointer"
                        >
                          -1 pote
                        </button>
                        <button
                          type="button"
                          onClick={() => alterarPotes(idx, 1)}
                          className="px-2 py-1 rounded-lg bg-[#34C759] text-[11px] font-bold text-white cursor-pointer"
                        >
                          +1 pote
                        </button>
                      </div>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}

        <div className="flex items-center gap-2.5 pt-1">
          <button
            type="button"
            onClick={onFechar}
            className="px-4 py-3 apple-glass-btn text-xs font-bold text-slate-700 cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={salvando}
            onClick={handleSalvar}
            className="flex-1 py-3 px-4 apple-glass-btn-primary text-xs font-bold flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer"
          >
            <CheckCircle2 className="w-4 h-4" />
            {salvando
              ? 'Atualizando Despensa...'
              : '✅ Concluir Receita e Atualizar Despensa'}
          </button>
        </div>
      </div>
    </div>
  );
};
