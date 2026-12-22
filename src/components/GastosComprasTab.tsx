import React, { useEffect, useMemo, useState } from 'react';
import {
  Receipt,
  Search,
  Sparkles,
  Plus,
  ChevronDown,
  ChevronUp,
  ShoppingBag,
  Home,
  Tag,
  FlaskConical,
  Calendar,
  Scale,
  Store,
} from 'lucide-react';
import type {
  DueloMercadosResumo,
  NotaFiscalItemRegistro,
  NotaFiscalRegistro,
  PerfilUsuario,
  VariacaoPrecoIngrediente,
} from '../types/vida';
import {
  contarMercadosDistintosNotas,
  encontrarVariacaoPrecoParaAlvo,
  formatarMoedaBRL,
} from '../lib/vidaUtils';

interface GastosComprasTabProps {
  perfil: PerfilUsuario;
  notasFiscais: NotaFiscalRegistro[];
  itensNotas: NotaFiscalItemRegistro[];
  variacoesPreco?: VariacaoPrecoIngrediente[];
  duelosMercados?: DueloMercadosResumo[];
  onAbrirImportarNota: () => void;
  onCarregarNotaTesteLocalRapido?: () => Promise<void>;
}

interface GrupoIngredienteMes {
  ingrediente_base: string;
  categoria: string;
  eh_alimento: boolean;
  total_gasto_brl: number;
  quantidade_embalagens: number;
  peso_total_gramas: number;
  volume_total_ml: number;
  preco_medio_embalagem: number;
  percentual_mes: number;
  historico: NotaFiscalItemRegistro[];
}

function formatarVolumeOuPesoTotal(g: number, ml: number, un: number): string {
  const unFmt = Number.isInteger(un) ? String(un) : un.toFixed(2).replace('.', ',');
  if (g > 0) {
    if (g >= 1000) {
      const kg = (g / 1000).toFixed(2).replace(/\.?0+$/, '').replace('.', ',');
      return `${unFmt} un (${kg} kg)`;
    }
    return `${unFmt} un (${Math.round(g)}g)`;
  }
  if (ml > 0) {
    if (ml >= 1000) {
      const l = (ml / 1000).toFixed(2).replace(/\.?0+$/, '').replace('.', ',');
      return `${unFmt} un (${l} L)`;
    }
    return `${unFmt} un (${Math.round(ml)}ml)`;
  }
  return `${unFmt} un`;
}

function renderizarPilulaInflacao(diferencaReais: number | null | undefined) {
  if (diferencaReais == null || !Number.isFinite(diferencaReais)) return null;
  if (diferencaReais > 0.009) {
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-amber-50/95 text-rose-700 border border-rose-200/80 text-[10px] font-bold">
        🔺 +{formatarMoedaBRL(diferencaReais)}
      </span>
    );
  }
  if (diferencaReais < -0.009) {
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-[#34C759]/14 text-emerald-800 border border-[#34C759]/35 text-[10px] font-bold">
        🟢 -{formatarMoedaBRL(Math.abs(diferencaReais))}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200/80 text-[10px] font-semibold">
      = Mesmo preço
    </span>
  );
}

export const GastosComprasTab: React.FC<GastosComprasTabProps> = ({
  perfil,
  notasFiscais,
  itensNotas,
  variacoesPreco = [],
  duelosMercados = [],
  onAbrirImportarNota,
  onCarregarNotaTesteLocalRapido,
}) => {
  const mesesDisponiveis = useMemo(() => {
    const setMeses = new Set<string>();
    for (const n of notasFiscais) {
      if (n.data_compra) setMeses.add(n.data_compra.slice(0, 7));
    }
    for (const it of itensNotas) {
      if (it.data_compra) setMeses.add(it.data_compra.slice(0, 7));
    }
    const lista = Array.from(setMeses).sort().reverse();
    if (lista.length === 0) {
      lista.push(new Date().toISOString().slice(0, 7));
    }
    return lista;
  }, [notasFiscais, itensNotas]);

  const [mesSelecionado, setMesSelecionado] = useState<string>(mesesDisponiveis[0]);
  const [filtroCategoria, setFiltroCategoria] = useState<string>('Todas');
  const [buscaIngrediente, setBuscaIngrediente] = useState<string>('');
  const [ingredienteExpandido, setIngredienteExpandido] = useState<string | null>(null);
  const [dueloParIdx, setDueloParIdx] = useState(0);
  const [sheetDueloAberto, setSheetDueloAberto] = useState(false);
  const [temTesteLocal, setTemTesteLocal] = useState(false);
  const [carregandoTeste, setCarregandoTeste] = useState(false);

  const qtdMercadosDistintos = useMemo(
    () => contarMercadosDistintosNotas(notasFiscais, itensNotas),
    [notasFiscais, itensNotas]
  );

  const dueloAtivo = duelosMercados[dueloParIdx] || duelosMercados[0] || null;

  const mapaMercadoPorNota = useMemo(() => {
    const m = new Map<string, string>();
    for (const nf of notasFiscais) {
      m.set(nf.id, nf.estabelecimento_nome || 'Supermercado');
    }
    return m;
  }, [notasFiscais]);

  useEffect(() => {
    if (!mesesDisponiveis.includes(mesSelecionado)) {
      setMesSelecionado(mesesDisponiveis[0]);
    }
  }, [mesesDisponiveis, mesSelecionado]);

  useEffect(() => {
    fetch('/api/notas/teste-local')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.disponivel) setTemTesteLocal(true);
      })
      .catch(() => {});
  }, []);

  const notasDoMes = useMemo(
    () => notasFiscais.filter((n) => (n.data_compra || '').startsWith(mesSelecionado)),
    [notasFiscais, mesSelecionado]
  );

  const itensDoMes = useMemo(
    () => itensNotas.filter((i) => (i.data_compra || '').startsWith(mesSelecionado)),
    [itensNotas, mesSelecionado]
  );

  // Cálculos exatos em centavos para bater 100% com a nota fiscal (ex: R$ 747,21)
  const resumoFinanceiro = useMemo(() => {
    const alimCents = itensDoMes
      .filter((i) => i.eh_alimento)
      .reduce((acc, i) => acc + Math.round(Number(i.valor_total || 0) * 100), 0);
    const casaCents = itensDoMes
      .filter((i) => !i.eh_alimento)
      .reduce((acc, i) => acc + Math.round(Number(i.valor_total || 0) * 100), 0);
    const brutoItensCents = alimCents + casaCents;

    const descontosNotasCents = notasDoMes.reduce(
      (acc, n) => acc + Math.round(Number(n.valor_descontos || 0) * 100),
      0
    );
    const pagoNotasCents = notasDoMes.reduce(
      (acc, n) => acc + Math.round(Number(n.valor_pago || 0) * 100),
      0
    );

    const totalPagoCents =
      pagoNotasCents > 0 ? pagoNotasCents : Math.max(0, brutoItensCents - descontosNotasCents);

    return {
      totalPago: totalPagoCents / 100,
      totalBruto: brutoItensCents / 100,
      totalAlimentos: alimCents / 100,
      totalCasaHigiene: casaCents / 100,
      descontosObtidos: descontosNotasCents / 100,
      economiaTotalMes:
        descontosNotasCents / 100 + Number(perfil.valor_economizado_brl || 0),
    };
  }, [itensDoMes, notasDoMes, perfil.valor_economizado_brl]);

  const categoriasPresentes = useMemo(() => {
    const cats = new Set<string>(['Todas']);
    for (const it of itensDoMes) {
      if (it.categoria) cats.add(it.categoria);
    }
    return Array.from(cats);
  }, [itensDoMes]);

  const rankingIngredientes = useMemo<GrupoIngredienteMes[]>(() => {
    const mapa = new Map<string, GrupoIngredienteMes>();
    const totalBrutoMes = resumoFinanceiro.totalBruto || 1;

    for (const it of itensDoMes) {
      const chave = `${it.ingrediente_base.toLowerCase()}::${it.eh_alimento ? '1' : '0'}`;
      let grupo = mapa.get(chave);
      if (!grupo) {
        grupo = {
          ingrediente_base: it.ingrediente_base,
          categoria: it.categoria || 'Outros',
          eh_alimento: it.eh_alimento,
          total_gasto_brl: 0,
          quantidade_embalagens: 0,
          peso_total_gramas: 0,
          volume_total_ml: 0,
          preco_medio_embalagem: 0,
          percentual_mes: 0,
          historico: [],
        };
        mapa.set(chave, grupo);
      }

      const qtd = Number(it.quantidade || 1);
      const pesoUnit = Number(it.peso_volume_unitario || 0);
      const un = (it.unidade_medida || 'un').toLowerCase();

      grupo.total_gasto_brl = Number(
        (grupo.total_gasto_brl + Number(it.valor_total || 0)).toFixed(2)
      );
      grupo.quantidade_embalagens = Number((grupo.quantidade_embalagens + qtd).toFixed(3));

      if (pesoUnit > 0) {
        if (un === 'kg') grupo.peso_total_gramas += qtd * pesoUnit * 1000;
        else if (un === 'g') grupo.peso_total_gramas += qtd * pesoUnit;
        else if (un === 'l') grupo.volume_total_ml += qtd * pesoUnit * 1000;
        else if (un === 'ml') grupo.volume_total_ml += qtd * pesoUnit;
      }

      grupo.historico.push(it);
    }

    return Array.from(mapa.values())
      .map((g) => ({
        ...g,
        preco_medio_embalagem:
          g.quantidade_embalagens > 0
            ? Number((g.total_gasto_brl / g.quantidade_embalagens).toFixed(2))
            : g.total_gasto_brl,
        percentual_mes: Number(((g.total_gasto_brl / totalBrutoMes) * 100).toFixed(1)),
      }))
      .filter((g) =>
        filtroCategoria === 'Todas' ? true : g.categoria === filtroCategoria
      )
      .filter((g) =>
        buscaIngrediente.trim()
          ? g.ingrediente_base.toLowerCase().includes(buscaIngrediente.trim().toLowerCase()) ||
            g.historico.some((h) =>
              h.nome_limpo.toLowerCase().includes(buscaIngrediente.trim().toLowerCase())
            )
          : true
      )
      .sort((a, b) => b.total_gasto_brl - a.total_gasto_brl);
  }, [itensDoMes, resumoFinanceiro.totalBruto, filtroCategoria, buscaIngrediente]);

  return (
    <div className="space-y-4 pb-28 animate-spring">
      {/* Cabeçalho + Ação Principal Importar Nota */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div>
          <h1 className="text-lg sm:text-xl font-bold text-slate-900 flex items-center gap-2">
            <Receipt className="w-5 h-5 text-emerald-600" />
            Gastos & Compras por Ingrediente
          </h1>
          <p className="text-xs text-slate-500">
            Inteligência financeira 100% SQL • Separação automática Alimentos vs. Casa/Higiene
          </p>
        </div>

        <button
          type="button"
          onClick={onAbrirImportarNota}
          className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-md shadow-emerald-600/20 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          Importar Nota (PDF / QR / Foto)
        </button>
      </div>

      {/* 1. Card Principal Translúcido Apple Clean: Resumo Financeiro do Mês */}
      <div className="bg-white/75 backdrop-blur-xl rounded-3xl p-5 border border-white/90 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Total Líquido Pago no Mês
            </span>
            <p className="text-3xl font-extrabold tracking-tight text-slate-900 mt-0.5">
              {formatarMoedaBRL(resumoFinanceiro.totalPago)}
            </p>
            {resumoFinanceiro.descontosObtidos > 0 && (
              <p className="text-[11px] text-emerald-700 font-semibold mt-0.5">
                Bruto {formatarMoedaBRL(resumoFinanceiro.totalBruto)} − Descontos{' '}
                {formatarMoedaBRL(resumoFinanceiro.descontosObtidos)} ={' '}
                {formatarMoedaBRL(resumoFinanceiro.totalPago)}
              </p>
            )}
          </div>

          <div className="flex items-center gap-1.5 bg-slate-100/90 px-3 py-1.5 rounded-2xl border border-slate-200/70">
            <Calendar className="w-3.5 h-3.5 text-emerald-600" />
            <select
              value={mesSelecionado}
              onChange={(e) => setMesSelecionado(e.target.value)}
              className="bg-transparent text-xs font-bold text-slate-800 focus:outline-none cursor-pointer"
            >
              {mesesDisponiveis.map((m) => (
                <option key={m} value={m}>
                  Mês {m}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Divisão Limpa: Alimentação vs Casa & Higiene vs Economia/Descontos */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="p-3.5 rounded-2xl bg-emerald-50/80 border border-emerald-200/70 space-y-1">
            <div className="flex items-center justify-between text-xs font-bold text-emerald-800">
              <span className="inline-flex items-center gap-1.5">
                <ShoppingBag className="w-3.5 h-3.5" />
                Alimentação
              </span>
              <span>
                {resumoFinanceiro.totalBruto > 0
                  ? `${Math.round(
                      (resumoFinanceiro.totalAlimentos / resumoFinanceiro.totalBruto) * 100
                    )}%`
                  : '0%'}
              </span>
            </div>
            <p className="text-lg font-extrabold text-emerald-950">
              {formatarMoedaBRL(resumoFinanceiro.totalAlimentos)}
            </p>
            <p className="text-[11px] text-emerald-700">
              Abastece despensa + cálculo de validade
            </p>
          </div>

          <div className="p-3.5 rounded-2xl bg-slate-100/90 border border-slate-200/80 space-y-1">
            <div className="flex items-center justify-between text-xs font-bold text-slate-700">
              <span className="inline-flex items-center gap-1.5">
                <Home className="w-3.5 h-3.5" />
                Casa & Higiene
              </span>
              <span>
                {resumoFinanceiro.totalBruto > 0
                  ? `${Math.round(
                      (resumoFinanceiro.totalCasaHigiene / resumoFinanceiro.totalBruto) * 100
                    )}%`
                  : '0%'}
              </span>
            </div>
            <p className="text-lg font-extrabold text-slate-900">
              {formatarMoedaBRL(resumoFinanceiro.totalCasaHigiene)}
            </p>
            <p className="text-[11px] text-slate-500">
              Separado da geladeira (ex.: papel, sabonete)
            </p>
          </div>

          <div className="p-3.5 rounded-2xl bg-amber-50/80 border border-amber-200/70 space-y-1">
            <div className="flex items-center justify-between text-xs font-bold text-amber-800">
              <span className="inline-flex items-center gap-1.5">
                <Tag className="w-3.5 h-3.5" />
                Descontos & Economia
              </span>
              <Sparkles className="w-3.5 h-3.5 text-amber-600" />
            </div>
            <p className="text-lg font-extrabold text-amber-950">
              {formatarMoedaBRL(resumoFinanceiro.descontosObtidos)}
            </p>
            <p className="text-[11px] text-amber-800">
              + {formatarMoedaBRL(perfil.valor_economizado_brl || 0)} salvos do vencimento
            </p>
          </div>
        </div>
      </div>

      {/* 1.5. Card Apple Liquid Glass: Duelo de Mercados Automático (Comparador do Seu Carrinho) */}
      <div className="apple-glass rounded-3xl p-4 sm:p-5 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="w-8 h-8 rounded-2xl bg-[#34C759]/16 text-[#34C759] flex items-center justify-center shrink-0">
              <Scale className="w-4 h-4" />
            </span>
            <div>
              <h2 className="text-xs sm:text-sm font-bold text-slate-900">
                🏆 Duelo de Mercados do Seu Carrinho
              </h2>
              <p className="text-[11px] text-slate-500">
                Comparação automática pelo último preço pago nos itens que sua casa realmente compra
              </p>
            </div>
          </div>

          {duelosMercados.length > 1 && (
            <select
              value={dueloParIdx}
              onChange={(e) => setDueloParIdx(Number(e.target.value))}
              className="px-3 py-1.5 rounded-xl bg-white/80 border border-white/90 text-xs font-bold text-slate-800 cursor-pointer"
            >
              {duelosMercados.map((d, idx) => (
                <option key={`${d.mercado_a_chave}-${d.mercado_b_chave}`} value={idx}>
                  {d.mercado_a_nome} vs. {d.mercado_b_nome} ({d.qtd_itens_comuns})
                </option>
              ))}
            </select>
          )}
        </div>

        {!dueloAtivo ? (
          <div className="p-4 rounded-2xl bg-white/65 border border-white/85 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <Store className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
              <div>
                <p className="text-xs sm:text-sm font-semibold text-slate-800">
                  Importe notas de um 2º supermercado para destravar o Duelo de Preços do seu carrinho
                </p>
                {qtdMercadosDistintos >= 2 && (
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Você já possui notas de {qtdMercadosDistintos} mercados — o comparativo é liberado automaticamente ao atingir 3 ingredientes em comum.
                  </p>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={onAbrirImportarNota}
              className="shrink-0 px-3.5 py-2 apple-glass-btn-primary text-xs font-bold cursor-pointer"
            >
              + Importar Nota
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="p-3.5 rounded-2xl bg-gradient-to-r from-[#34C759]/14 via-white/75 to-white/60 border border-[#34C759]/35 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <p className="text-xs sm:text-sm text-slate-800 leading-relaxed">
                {dueloAtivo.economia_cesta_brl > 0 ? (
                  <>
                    Na sua cesta em comum (<strong>{dueloAtivo.qtd_itens_comuns} itens</strong>), o{' '}
                    <strong className="text-emerald-900">{dueloAtivo.mercado_vencedor_nome}</strong>{' '}
                    saiu{' '}
                    <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-[#34C759]/20 text-emerald-900 font-extrabold">
                      {formatarMoedaBRL(dueloAtivo.economia_cesta_brl)} mais barato
                    </span>{' '}
                    que o <strong>{dueloAtivo.mercado_perdedor_nome}</strong>.
                  </>
                ) : (
                  <>
                    Na sua cesta em comum (<strong>{dueloAtivo.qtd_itens_comuns} itens</strong>),{' '}
                    <strong>{dueloAtivo.mercado_a_nome}</strong> e{' '}
                    <strong>{dueloAtivo.mercado_b_nome}</strong> empataram em{' '}
                    <strong>{formatarMoedaBRL(dueloAtivo.total_mercado_a)}</strong>.
                  </>
                )}
              </p>

              <button
                type="button"
                onClick={() => setSheetDueloAberto((v) => !v)}
                className="shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2 apple-glass-btn text-xs font-bold text-slate-800 cursor-pointer"
              >
                <span>{sheetDueloAberto ? 'Ocultar itens' : 'Ver item a item'}</span>
                {sheetDueloAberto ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {(() => {
                const aVenceu = dueloAtivo.total_mercado_a <= dueloAtivo.total_mercado_b;
                const bVenceu = dueloAtivo.total_mercado_b < dueloAtivo.total_mercado_a;
                return (
                  <>
                    <div
                      className={`p-3 rounded-2xl border flex items-center justify-between gap-2 ${
                        aVenceu
                          ? 'bg-[#34C759]/12 border-[#34C759]/40'
                          : 'bg-white/75 border-white/85'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-900 truncate">
                          {aVenceu ? '🟢 ' : ''}
                          {dueloAtivo.mercado_a_nome}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {dueloAtivo.itens_mais_baratos_a} itens mais baratos aqui
                        </p>
                      </div>
                      <span className="text-sm font-extrabold text-slate-900 shrink-0">
                        {formatarMoedaBRL(dueloAtivo.total_mercado_a)}
                      </span>
                    </div>

                    <div
                      className={`p-3 rounded-2xl border flex items-center justify-between gap-2 ${
                        bVenceu
                          ? 'bg-[#34C759]/12 border-[#34C759]/40'
                          : 'bg-white/75 border-white/85'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-900 truncate">
                          {bVenceu ? '🟢 ' : ''}
                          {dueloAtivo.mercado_b_nome}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {dueloAtivo.itens_mais_baratos_b} itens mais baratos aqui
                        </p>
                      </div>
                      <span className="text-sm font-extrabold text-slate-900 shrink-0">
                        {formatarMoedaBRL(dueloAtivo.total_mercado_b)}
                      </span>
                    </div>
                  </>
                );
              })()}
            </div>

            {sheetDueloAberto && (
              <div className="rounded-2xl bg-white/80 backdrop-blur-md border border-white/90 p-3.5 space-y-2 animate-spring">
                <div className="flex items-center justify-between text-[11px] font-bold text-slate-500 uppercase tracking-wider pb-1 border-b border-slate-200/70">
                  <span>Onde vale comprar cada produto</span>
                  <span>Economia por unidade</span>
                </div>
                <div className="space-y-1.5 max-h-72 overflow-y-auto pr-1">
                  {dueloAtivo.itens_comparados.map((item) => {
                    const lojaMelhor =
                      item.melhor_mercado === 'A'
                        ? dueloAtivo.mercado_a_nome
                        : item.melhor_mercado === 'B'
                        ? dueloAtivo.mercado_b_nome
                        : null;
                    return (
                      <div
                        key={item.ingrediente_base}
                        className="p-2.5 rounded-xl bg-white/90 border border-slate-200/70 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-bold text-slate-900 truncate">
                            {item.ingrediente_base}
                          </p>
                          <p className="text-[11px] text-slate-500">
                            {dueloAtivo.mercado_a_nome}:{' '}
                            <strong className="text-slate-700">
                              {formatarMoedaBRL(item.preco_a)}
                            </strong>{' '}
                            • {dueloAtivo.mercado_b_nome}:{' '}
                            <strong className="text-slate-700">
                              {formatarMoedaBRL(item.preco_b)}
                            </strong>
                          </p>
                        </div>

                        <div className="shrink-0">
                          {lojaMelhor ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#34C759]/15 text-emerald-900 border border-[#34C759]/35 text-[11px] font-bold">
                              🟢 {lojaMelhor} (-{formatarMoedaBRL(item.diferenca_brl)})
                            </span>
                          ) : (
                            <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-slate-100 text-slate-600 text-[11px] font-semibold">
                              = Mesmo preço
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Filtros Rápidos: Categoria + Busca por Ingrediente */}
      <div className="space-y-2.5">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
          {categoriasPresentes.map((cat) => {
            const ativo = filtroCategoria === cat;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setFiltroCategoria(cat)}
                className={`shrink-0 px-3.5 py-1.5 rounded-2xl text-xs font-semibold transition-all cursor-pointer ${
                  ativo
                    ? 'bg-slate-900 text-white shadow-xs'
                    : 'bg-white/75 backdrop-blur-md text-slate-700 border border-white/80 hover:bg-white'
                }`}
              >
                {cat}
              </button>
            );
          })}
        </div>

        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
          <input
            type="text"
            value={buscaIngrediente}
            onChange={(e) => setBuscaIngrediente(e.target.value)}
            placeholder="Buscar ingrediente ou marca para ver histórico de preço unitário..."
            className="w-full pl-10 pr-4 py-2.5 rounded-2xl bg-white/80 backdrop-blur-xl border border-white/90 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-emerald-400"
          />
        </div>
      </div>

      {/* 2. Ranking "Quanto Estou Gastando por Ingrediente" */}
      {rankingIngredientes.length === 0 ? (
        <div className="bg-white/75 backdrop-blur-xl rounded-3xl p-7 text-center space-y-3 border border-white/90">
          <p className="text-sm font-bold text-slate-800">
            Nenhuma nota fiscal registrada neste filtro ainda
          </p>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Importe o PDF da Consulta Pública da SEFAZ, leia o QR Code ou fotografe o cupom para
            descobrir exatamente quanto está gastando em cada ingrediente do mês.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={onAbrirImportarNota}
              className="px-4 py-2.5 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
            >
              Importar Nota Fiscal Agora
            </button>

            {temTesteLocal && onCarregarNotaTesteLocalRapido && (
              <button
                type="button"
                disabled={carregandoTeste}
                onClick={async () => {
                  setCarregandoTeste(true);
                  try {
                    await onCarregarNotaTesteLocalRapido();
                  } finally {
                    setCarregandoTeste(false);
                  }
                }}
                className="px-4 py-2.5 rounded-2xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <FlaskConical className="w-3.5 h-3.5 text-emerald-400" />
                {carregandoTeste
                  ? 'Carregando Nota R$ 747,21...'
                  : 'Carregar Nota Real de Teste (R$ 747,21)'}
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="bg-white/75 backdrop-blur-xl rounded-3xl p-4 sm:p-5 border border-white/90 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-xs sm:text-sm font-bold text-slate-900">
              📊 Ranking: Quanto Estou Gastando por Ingrediente ({rankingIngredientes.length})
            </h2>
            <span className="text-[11px] text-slate-500">
              Toque para ver preço unitário pago
            </span>
          </div>

          <div className="space-y-2">
            {rankingIngredientes.map((grupo, idx) => {
              const chaveExp = `${grupo.ingrediente_base}-${grupo.eh_alimento}`;
              const expandido = ingredienteExpandido === chaveExp;
              const barraLargura = Math.min(100, Math.max(4, grupo.percentual_mes * 2.5));

              return (
                <div
                  key={chaveExp}
                  className="rounded-2xl bg-white/90 border border-slate-200/75 overflow-hidden transition-all"
                >
                  <button
                    type="button"
                    onClick={() =>
                      setIngredienteExpandido(expandido ? null : chaveExp)
                    }
                    className="w-full p-3.5 text-left flex items-center justify-between gap-3 hover:bg-slate-50/80 cursor-pointer"
                  >
                    <div className="flex-1 min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="w-5 h-5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-extrabold inline-flex items-center justify-center">
                          {idx + 1}
                        </span>
                        <span className="text-xs sm:text-sm font-bold text-slate-900">
                          {grupo.ingrediente_base}
                        </span>
                        <span
                          className={`px-2 py-0.2 rounded-full text-[10px] font-semibold ${
                            grupo.eh_alimento
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/70'
                              : 'bg-slate-100 text-slate-600 border border-slate-200'
                          }`}
                        >
                          {grupo.categoria}
                        </span>
                        {(() => {
                          const varIng = encontrarVariacaoPrecoParaAlvo(
                            { ingrediente_base: grupo.ingrediente_base },
                            variacoesPreco
                          );
                          if (!varIng || varIng.penultimo_preco_unitario == null) return null;
                          return renderizarPilulaInflacao(varIng.diferenca_reais);
                        })()}
                      </div>

                      <p className="text-[11px] text-slate-500">
                        {formatarVolumeOuPesoTotal(
                          grupo.peso_total_gramas,
                          grupo.volume_total_ml,
                          grupo.quantidade_embalagens
                        )}{' '}
                        • Média {formatarMoedaBRL(grupo.preco_medio_embalagem)}/un •{' '}
                        {grupo.percentual_mes}% da compra
                      </p>

                      <div className="w-full h-1.5 rounded-full bg-slate-100 overflow-hidden">
                        <div
                          className={`h-full rounded-full ${
                            grupo.eh_alimento ? 'bg-emerald-500' : 'bg-slate-400'
                          }`}
                          style={{ width: `${barraLargura}%` }}
                        />
                      </div>
                    </div>

                    <div className="text-right shrink-0 flex items-center gap-2">
                      <div>
                        <p className="text-sm sm:text-base font-extrabold text-slate-900">
                          {formatarMoedaBRL(grupo.total_gasto_brl)}
                        </p>
                      </div>
                      {expandido ? (
                        <ChevronUp className="w-4 h-4 text-slate-400" />
                      ) : (
                        <ChevronDown className="w-4 h-4 text-slate-400" />
                      )}
                    </div>
                  </button>

                  {expandido && (
                    <div className="px-3.5 pb-3.5 pt-2 bg-slate-50/90 border-t border-slate-100 space-y-1.5">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        Histórico de Produtos e Preço Unitário Pago
                      </p>
                      {(() => {
                        const histOrdenado = [...grupo.historico].sort((a, b) =>
                          String(b.data_compra || '').localeCompare(String(a.data_compra || ''))
                        );
                        const varGlobal = encontrarVariacaoPrecoParaAlvo(
                          { ingrediente_base: grupo.ingrediente_base },
                          variacoesPreco
                        );

                        return histOrdenado.map((h, idxHist) => {
                          const compraAnteriorMes = histOrdenado[idxHist + 1] || null;
                          let diffItem: number | null = null;
                          if (compraAnteriorMes) {
                            diffItem = Number(
                              (Number(h.valor_unitario) - Number(compraAnteriorMes.valor_unitario)).toFixed(2)
                            );
                          } else if (
                            idxHist === 0 &&
                            varGlobal &&
                            varGlobal.penultimo_preco_unitario != null
                          ) {
                            diffItem = varGlobal.diferenca_reais;
                          }
                          const mercadoItem =
                            mapaMercadoPorNota.get(h.nota_id) || h.estabelecimento_nome || null;

                          return (
                            <div
                              key={h.id}
                              className="flex items-center justify-between text-xs py-1.5 border-b last:border-b-0 border-slate-200/60 gap-2"
                            >
                              <div className="min-w-0 pr-2">
                                <p className="font-semibold text-slate-800 truncate">
                                  {h.nome_limpo}
                                </p>
                                <p className="text-[10px] text-slate-500 truncate">
                                  {h.data_compra}
                                  {mercadoItem ? ` • ${mercadoItem}` : ''} • {h.descricao_original}
                                  {h.codigo_loja ? ` (Cód. ${h.codigo_loja})` : ''}
                                </p>
                              </div>
                              <div className="text-right shrink-0 space-y-0.5">
                                <p className="font-bold text-slate-900">
                                  {formatarMoedaBRL(h.valor_total)}
                                </p>
                                <div className="flex items-center justify-end gap-1.5">
                                  <span className="text-[10px] text-emerald-700 font-semibold">
                                    {h.quantidade}x {formatarMoedaBRL(h.valor_unitario)}
                                  </span>
                                  {renderizarPilulaInflacao(diffItem)}
                                </div>
                              </div>
                            </div>
                          );
                        });
                      })()}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
