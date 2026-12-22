import type {
  DueloMercadoItem,
  DueloMercadosResumo,
  EstoqueItem,
  LocalArmazenamento,
  NotaFiscalItemRegistro,
  NotaFiscalRegistro,
  PerfilUsuario,
  PrevisaoDuracaoEssencial,
  ProdutoReferencia,
  Receita,
  RespostaModoPrateleira,
  VariacaoPrecoIngrediente,
} from '../types/vida';

export const DURACAO_TRIAL_PRO_DIAS = 30;

export interface StatusAcessoAssinatura {
  temAcessoAtivo: boolean;
  assinaturaPagaAtiva: boolean;
  emTrial30Dias: boolean;
  bloqueadoPorExpiracao: boolean;
  diasRestantesTrial: number;
  diasDecorridosTrial: number;
  percentualTrialConsumido: number;
  dataFimTrialFormatada: string | null;
  emailNormalizado: string | null;
}

export function normalizarEmailConta(email: string | null | undefined): string {
  return String(email || '').trim().toLowerCase();
}

export function avaliarStatusAssinaturaTrial(
  perfil: Pick<
    PerfilUsuario,
    | 'email'
    | 'plano'
    | 'assinatura_status'
    | 'data_renovacao'
    | 'trial_started_at'
    | 'trial_ends_at'
  >,
  agoraMs = Date.now()
): StatusAcessoAssinatura {
  const emailNorm = normalizarEmailConta(perfil.email) || null;

  const assinaturaPagaAtiva =
    perfil.plano === 'pro' &&
    perfil.assinatura_status === 'ativo' &&
    (!perfil.data_renovacao || new Date(perfil.data_renovacao).getTime() > agoraMs);

  const fimTrialMs = perfil.trial_ends_at ? new Date(perfil.trial_ends_at).getTime() : Number.NaN;
  const temFimValido = Number.isFinite(fimTrialMs);

  const emTrial30Dias =
    !assinaturaPagaAtiva &&
    temFimValido &&
    fimTrialMs > agoraMs &&
    perfil.assinatura_status !== 'cancelado' &&
    perfil.assinatura_status !== 'inadimplente';

  const diasRestantesTrial = emTrial30Dias
    ? Math.max(1, Math.min(DURACAO_TRIAL_PRO_DIAS, Math.ceil((fimTrialMs - agoraMs) / 86400000)))
    : 0;

  const diasDecorridosTrial = emTrial30Dias
    ? Math.max(0, DURACAO_TRIAL_PRO_DIAS - diasRestantesTrial)
    : DURACAO_TRIAL_PRO_DIAS;

  const percentualTrialConsumido = Math.min(
    100,
    Math.max(0, Math.round((diasDecorridosTrial / DURACAO_TRIAL_PRO_DIAS) * 100))
  );

  const dataFimTrialFormatada = temFimValido
    ? new Date(fimTrialMs).toLocaleDateString('pt-BR', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
      })
    : null;

  const temAcessoAtivo = assinaturaPagaAtiva || emTrial30Dias;

  return {
    temAcessoAtivo,
    assinaturaPagaAtiva,
    emTrial30Dias,
    bloqueadoPorExpiracao: !temAcessoAtivo,
    diasRestantesTrial,
    diasDecorridosTrial,
    percentualTrialConsumido,
    dataFimTrialFormatada,
    emailNormalizado: emailNorm,
  };
}

export function normalizarTexto(str: string): string {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

export function somarDiasISO(dias: number): string {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + Math.max(0, Math.round(dias)));
  return d.toISOString().slice(0, 10);
}

export function somarDiasNaValidadeISO(
  dataValidadeAtual: string | null | undefined,
  diasAdicionais: number
): string {
  const isoBase = String(dataValidadeAtual || '').slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(isoBase)) {
    const dt = new Date(`${isoBase}T12:00:00Z`);
    if (!Number.isNaN(dt.getTime())) {
      dt.setUTCDate(dt.getUTCDate() + Math.round(diasAdicionais));
      return dt.toISOString().slice(0, 10);
    }
  }
  return somarDiasISO(diasAdicionais);
}

export function normalizarLocalFisico(
  local: LocalArmazenamento | string | null | undefined
): 'geladeira' | 'freezer' | 'armario' {
  if (local === 'freezer') return 'freezer';
  if (local === 'geladeira' || local === 'fruteira') return 'geladeira';
  return 'armario';
}

export function sugerirLocalArmazenamentoAutomatico(opcoes: {
  nome?: string | null;
  categoria?: string | null;
  preferenciaSalva?: LocalArmazenamento | string | null;
  ref?: ProdutoReferencia | null;
}): 'geladeira' | 'freezer' | 'armario' {
  if (
    opcoes.preferenciaSalva === 'geladeira' ||
    opcoes.preferenciaSalva === 'freezer' ||
    opcoes.preferenciaSalva === 'armario'
  ) {
    return opcoes.preferenciaSalva;
  }

  const nomeNorm = normalizarTexto(opcoes.nome || '');
  const catNorm = normalizarTexto(opcoes.categoria || '');

  // 1. Congelados / Sorvete -> freezer
  if (
    /(congelad|sorvete|picole|polpa|acai|nugget|gelo|hamburguer\s+congel|lasanha\s+congel)/.test(
      `${nomeNorm} ${catNorm}`
    )
  ) {
    return 'freezer';
  }

  // 2. Exceções estáveis de armário mesmo com palavra "leite" (ex.: leite condensado, leite em pó)
  if (/(leite\s+condensado|leite\s+em\s+po|creme\s+de\s+leite\s+lata|achocolatado)/.test(nomeNorm)) {
    return 'armario';
  }

  // 3. Laticínios / Iogurte / Queijo / Carnes frescas / Hortifruti -> geladeira
  if (
    /(latic|carne|ave|peixe|frios|hortifruti)/.test(catNorm) ||
    /(iogurte|queijo|mussarela|requeijao|manteiga|margarina|presunto|mortadela|peito\s+de\s+peru|linguica|salsicha|frango|carne|patinho|acem|alcatra|bife|peixe|tilapia|salmao|leite|ovo|ovos|alface|rucula|couve|tomate|cenoura|brocolis|morango|uva|fruta|verdura|legume)/.test(
      nomeNorm
    )
  ) {
    return 'geladeira';
  }

  // 4. Referência do catálogo (normalizando 'fruteira' -> 'geladeira')
  if (opcoes.ref?.local_padrao) {
    return normalizarLocalFisico(opcoes.ref.local_padrao);
  }

  // 5. Grãos / Massas / Biscoitos / Enlatados / Padrão -> armario
  return 'armario';
}

export function calcularDiasRestantes(dataValidade: string): number {
  if (!dataValidade) return 7;
  const hoje = new Date();
  hoje.setHours(0, 0, 0, 0);
  const alvo = new Date(`${dataValidade.slice(0, 10)}T00:00:00`);
  return Math.round((alvo.getTime() - hoje.getTime()) / 86400000);
}

export interface SemaforoValidade {
  nivel: 'critico' | 'atencao' | 'fresco';
  rotulo: string;
  badgeClass: string;
  dotClass: string;
  dias: number;
}

export function obterSemaforoValidade(dataValidade: string): SemaforoValidade {
  const dias = calcularDiasRestantes(dataValidade);
  if (dias < 0) {
    return {
      nivel: 'critico',
      rotulo: `Venceu há ${Math.abs(dias)}d`,
      badgeClass: 'bg-rose-100/90 text-rose-700 border-rose-200/80',
      dotClass: 'bg-rose-500',
      dias,
    };
  }
  if (dias === 0) {
    return {
      nivel: 'critico',
      rotulo: 'Vence hoje',
      badgeClass: 'bg-rose-100/90 text-rose-700 border-rose-200/80',
      dotClass: 'bg-rose-500',
      dias,
    };
  }
  if (dias === 1) {
    return {
      nivel: 'critico',
      rotulo: 'Vence amanhã',
      badgeClass: 'bg-orange-100/90 text-orange-700 border-orange-200/80',
      dotClass: 'bg-orange-500',
      dias,
    };
  }
  if (dias <= 3) {
    return {
      nivel: 'atencao',
      rotulo: `Vence em ${dias} dias`,
      badgeClass: 'bg-amber-100/90 text-amber-800 border-amber-200/80',
      dotClass: 'bg-amber-500',
      dias,
    };
  }
  return {
    nivel: 'fresco',
    rotulo: `Fresco (${dias}d)`,
    badgeClass: 'bg-emerald-100/85 text-emerald-800 border-emerald-200/80',
    dotClass: 'bg-emerald-500',
    dias,
  };
}

export function encontrarProdutoReferencia(
  termo: string,
  catalogo: ProdutoReferencia[]
): ProdutoReferencia | null {
  const busca = normalizarTexto(termo);
  if (!busca) return null;
  for (const prod of catalogo) {
    const padrao = normalizarTexto(prod.nome_padrao);
    const sinonimos = (prod.sinonimos || []).map(normalizarTexto);
    if (
      padrao === busca ||
      sinonimos.includes(busca) ||
      busca.includes(padrao) ||
      padrao.includes(busca) ||
      sinonimos.some((s) => s && (busca.includes(s) || s.includes(busca)))
    ) {
      return prod;
    }
  }
  return null;
}

export function diasSugeridosPorLocal(
  ref: ProdutoReferencia | null,
  local: LocalArmazenamento
): number {
  if (!ref) {
    if (local === 'freezer') return 60;
    if (local === 'armario') return 30;
    return 6;
  }
  if (local === 'freezer') return ref.dias_freezer || 60;
  if (local === 'geladeira') return ref.dias_na_geladeira || 7;
  return ref.dias_fora_geladeira || 7;
}

export interface ScoreMatchReceita {
  percentual: number;
  disponiveisCount: number;
  totalIngredientes: number;
  faltantes: { nome_ingrediente: string; quantidade: number; unidade_medida: string }[];
  itensCriticosSalvos: number;
  itensAbertosUsados: number;
  temTudo: boolean;
}

export function calcularMatchReceita(
  receita: Receita,
  estoqueDisponivel: EstoqueItem[]
): ScoreMatchReceita {
  const ings = receita.ingredientes || [];
  if (ings.length === 0) {
    return {
      percentual: 100,
      disponiveisCount: 0,
      totalIngredientes: 0,
      faltantes: [],
      itensCriticosSalvos: 0,
      itensAbertosUsados: 0,
      temTudo: true,
    };
  }

  let disponiveisCount = 0;
  let itensCriticosSalvos = 0;
  let itensAbertosUsados = 0;
  const faltantes: { nome_ingrediente: string; quantidade: number; unidade_medida: string }[] = [];

  for (const ing of ings) {
    const alvo = normalizarTexto(ing.nome_ingrediente);
    const matches = estoqueDisponivel.filter((item) => {
      const nomeEst = normalizarTexto(item.nome_exibicao);
      return (
        item.quantidade > 0 &&
        (nomeEst === alvo || nomeEst.includes(alvo) || alvo.includes(nomeEst))
      );
    });

    if (matches.length > 0) {
      disponiveisCount += 1;
      const algumCritico = matches.some((m) => calcularDiasRestantes(m.data_validade) <= 3);
      if (algumCritico) itensCriticosSalvos += 1;
      const algumAberto = matches.some(
        (m) => Number(m.unidades_abertas || 0) > 0 || Boolean(m.aberto_em)
      );
      if (algumAberto) itensAbertosUsados += 1;
    } else {
      faltantes.push({
        nome_ingrediente: ing.nome_ingrediente,
        quantidade: ing.quantidade,
        unidade_medida: ing.unidade_medida,
      });
    }
  }

  const percentual = Math.round((disponiveisCount / ings.length) * 100);
  return {
    percentual,
    disponiveisCount,
    totalIngredientes: ings.length,
    faltantes,
    itensCriticosSalvos,
    itensAbertosUsados,
    temTudo: faltantes.length === 0,
  };
}

export function estimarCustoFaltantesReceita(
  faltantes: { nome_ingrediente: string; quantidade: number; unidade_medida: string }[],
  variacoesPreco: VariacaoPrecoIngrediente[] = [],
  catalogo: ProdutoReferencia[] = []
): number {
  let cents = 0;
  for (const f of faltantes) {
    const hist = encontrarVariacaoPrecoParaAlvo(
      { nome: f.nome_ingrediente, ingrediente_base: f.nome_ingrediente },
      variacoesPreco
    );
    if (hist && hist.ultimo_preco_unitario > 0) {
      cents += Math.round(hist.ultimo_preco_unitario * 100);
      continue;
    }
    const ref = encontrarProdutoReferencia(f.nome_ingrediente, catalogo);
    cents += Math.round((ref?.preco_medio_brl || 7.5) * 100);
  }
  return Number((cents / 100).toFixed(2));
}

export function extrairMinutosDoPasso(passo: string): number | null {
  const match = passo.match(/(\d+)\s*(?:minuto|minutos|min)\b/i);
  if (!match) return null;
  const min = Number(match[1]);
  return min > 0 && min <= 360 ? min : null;
}

export function formatarMoedaBRL(valor: number): string {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(Number(valor || 0));
}

export function formatarNumeroEstoque(valor: number): string {
  const n = Number(valor || 0);
  if (!Number.isFinite(n)) return '0';
  if (Number.isInteger(n)) return String(n);
  return new Intl.NumberFormat('pt-BR', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(n);
}

export function gerarChaveNomeProduto(nome: string): string {
  return normalizarTexto(nome)
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 110);
}

export function gerarChaveMemoriaFoto(item: {
  nome_exibicao: string;
  codigo_ean?: string | null;
}): string {
  const ean = String(item.codigo_ean || '').trim();
  if (ean && /^\d{8,14}$/.test(ean)) {
    return `ean:${ean}`;
  }
  return gerarChaveNomeProduto(item.nome_exibicao) || 'alimento';
}

export function saoMesmoAgrupamentoEstoque(
  a: Pick<
    EstoqueItem,
    | 'nome_exibicao'
    | 'codigo_ean'
    | 'codigo_loja'
    | 'peso_volume_unitario'
    | 'unidade_medida'
    | 'local_armazenamento'
    | 'status'
  >,
  b: Pick<
    EstoqueItem,
    | 'nome_exibicao'
    | 'codigo_ean'
    | 'codigo_loja'
    | 'peso_volume_unitario'
    | 'unidade_medida'
    | 'local_armazenamento'
    | 'status'
  >
): boolean {
  if (a.status !== 'disponivel' || b.status !== 'disponivel') return false;
  if (a.local_armazenamento !== b.local_armazenamento) return false;

  const pesoA = Number(a.peso_volume_unitario || 0);
  const pesoB = Number(b.peso_volume_unitario || 0);
  const unA = String(a.unidade_medida || 'un').trim().toLowerCase();
  const unB = String(b.unidade_medida || 'un').trim().toLowerCase();
  if (Math.abs(pesoA - pesoB) > 0.001 || unA !== unB) return false;

  const eanA = String(a.codigo_ean || '').trim();
  const eanB = String(b.codigo_ean || '').trim();
  if (eanA && eanB && eanA === eanB) return true;

  const nomeA = gerarChaveNomeProduto(a.nome_exibicao);
  const nomeB = gerarChaveNomeProduto(b.nome_exibicao);
  return Boolean(nomeA && nomeA === nomeB);
}

export function consolidarListaEstoqueLocal(itens: EstoqueItem[]): {
  lista: EstoqueItem[];
  mesclados: number;
} {
  const resultado: EstoqueItem[] = [];
  let mesclados = 0;

  for (const item of itens) {
    if (item.status !== 'disponivel') {
      resultado.push(item);
      continue;
    }

    const existente = resultado.find((r) => saoMesmoAgrupamentoEstoque(r, item));
    if (!existente) {
      resultado.push({ ...item });
      continue;
    }

    mesclados += 1;
    existente.quantidade = Number(
      Math.min(100000, Number(existente.quantidade || 0) + Number(item.quantidade || 0)).toFixed(3)
    );
    if (item.data_validade && (!existente.data_validade || item.data_validade < existente.data_validade)) {
      existente.data_validade = item.data_validade;
    }
    existente.valor_estimado_brl = Number(
      Math.min(
        50000,
        Number(existente.valor_estimado_brl || 0) + Number(item.valor_estimado_brl || 0)
      ).toFixed(2)
    );
    if (existente.preco_pago != null || item.preco_pago != null) {
      existente.preco_pago = Number(
        Math.min(50000, Number(existente.preco_pago || 0) + Number(item.preco_pago || 0)).toFixed(2)
      );
    }
    existente.foto_url = existente.foto_url || item.foto_url || null;
    existente.codigo_ean = existente.codigo_ean || item.codigo_ean || null;
    existente.codigo_loja = existente.codigo_loja || item.codigo_loja || null;
    existente.medidor_nome = existente.medidor_nome || item.medidor_nome || null;
    existente.medidor_gramas = existente.medidor_gramas || item.medidor_gramas || null;
  }

  return { lista: resultado, mesclados };
}

export interface PilulaQuantidadeFormatada {
  principal: string;
  total: string | null;
  completo: string;
  possuiPesoUnitario: boolean;
}

export function formatarPilulaEstoque(
  item: Pick<EstoqueItem, 'quantidade' | 'peso_volume_unitario' | 'unidade_medida'>
): PilulaQuantidadeFormatada {
  const qtd = Number(item.quantidade || 0);
  const pesoUnit = Number(item.peso_volume_unitario || 0);
  const unOriginal = String(item.unidade_medida || 'un').trim() || 'un';
  const unLower = unOriginal.toLowerCase();

  if (pesoUnit > 0) {
    const unExib = unLower === 'l' ? 'L' : unLower;
    const principal = `${formatarNumeroEstoque(qtd)} un • ${formatarNumeroEstoque(pesoUnit)} ${unExib}`;
    const brutoTotal = qtd * pesoUnit;

    let totalFmt: string;
    if (unLower === 'g' && brutoTotal >= 1000) {
      totalFmt = `${formatarNumeroEstoque(brutoTotal / 1000)} kg`;
    } else if (unLower === 'ml' && brutoTotal >= 1000) {
      totalFmt = `${formatarNumeroEstoque(brutoTotal / 1000)} L`;
    } else {
      totalFmt = `${formatarNumeroEstoque(brutoTotal)} ${unExib}`;
    }

    const mostrarTotal = qtd > 1;
    return {
      principal,
      total: mostrarTotal ? `total ${totalFmt}` : null,
      completo: mostrarTotal ? `${principal} | total ${totalFmt}` : principal,
      possuiPesoUnitario: true,
    };
  }

  const unSimples = unLower === 'l' ? 'L' : unOriginal;
  const principal = `${formatarNumeroEstoque(qtd)} ${unSimples}`;
  return {
    principal,
    total: null,
    completo: principal,
    possuiPesoUnitario: false,
  };
}

export const CATALOGO_FALLBACK: ProdutoReferencia[] = [
  {
    id: 'ref-arroz',
    nome_padrao: 'Arroz Branco',
    sinonimos: ['arroz', 'arroz agulhinha'],
    categoria: 'Mercearia',
    unidade_padrao: 'g',
    local_padrao: 'armario',
    dias_fora_geladeira: 180,
    dias_na_geladeira: 180,
    dias_freezer: 365,
    dias_apos_aberto: 90,
    peso_medio_gramas: 1000,
    preco_medio_brl: 7.5,
    codigo_ean: '7896006711115',
    dica_conservacao: 'Mantenha em pote seco com seu medidor padrão (ex.: pote de 40g por porção).',
    icone: '🍚',
    frequente: true,
  },
  {
    id: 'ref-leite',
    nome_padrao: 'Leite Integral',
    sinonimos: ['leite', 'leite aberto'],
    categoria: 'Laticínios',
    unidade_padrao: 'ml',
    local_padrao: 'geladeira',
    dias_fora_geladeira: 90,
    dias_na_geladeira: 5,
    dias_freezer: 30,
    dias_apos_aberto: 4,
    peso_medio_gramas: 1000,
    preco_medio_brl: 5.9,
    codigo_ean: '7891000100103',
    dica_conservacao: 'Após abrir, mantenha na prateleira interna da geladeira por até 4 dias.',
    icone: '🥛',
    frequente: true,
  },
  {
    id: 'ref-ovos',
    nome_padrao: 'Ovos',
    sinonimos: ['ovo', 'duzia de ovos'],
    categoria: 'Laticínios & Ovos',
    unidade_padrao: 'un',
    local_padrao: 'geladeira',
    dias_fora_geladeira: 7,
    dias_na_geladeira: 21,
    dias_freezer: 60,
    dias_apos_aberto: 21,
    peso_medio_gramas: 55,
    preco_medio_brl: 13.9,
    codigo_ean: '7898901234567',
    dica_conservacao: 'Guarde fora da porta da geladeira para evitar oscilação térmica.',
    icone: '🥚',
    frequente: true,
  },
  {
    id: 'ref-tomate',
    nome_padrao: 'Tomate',
    sinonimos: ['tomate italiano', 'tomate grape'],
    categoria: 'Hortifruti',
    unidade_padrao: 'un',
    local_padrao: 'geladeira',
    dias_fora_geladeira: 5,
    dias_na_geladeira: 10,
    dias_freezer: 60,
    dias_apos_aberto: 3,
    peso_medio_gramas: 120,
    preco_medio_brl: 8.9,
    codigo_ean: '7890000000011',
    dica_conservacao: 'Firme na fruteira; quando amadurecer, passe para a geladeira.',
    icone: '🍅',
    frequente: true,
  },
  {
    id: 'ref-frango',
    nome_padrao: 'Peito de Frango',
    sinonimos: ['frango', 'file de frango'],
    categoria: 'Carnes & Aves',
    unidade_padrao: 'g',
    local_padrao: 'geladeira',
    dias_fora_geladeira: 0,
    dias_na_geladeira: 3,
    dias_freezer: 90,
    dias_apos_aberto: 2,
    peso_medio_gramas: 500,
    preco_medio_brl: 18.5,
    codigo_ean: '7891515432109',
    dica_conservacao: 'Se não usar em 48h, toque em Congelar Agora (+90 dias).',
    icone: '🍗',
    frequente: true,
  },
  {
    id: 'ref-moca',
    nome_padrao: 'Leite Condensado Moça',
    sinonimos: ['leite condensado', 'leite moca'],
    categoria: 'Mercearia',
    unidade_padrao: 'g',
    local_padrao: 'armario',
    dias_fora_geladeira: 240,
    dias_na_geladeira: 7,
    dias_freezer: 60,
    dias_apos_aberto: 5,
    peso_medio_gramas: 395,
    preco_medio_brl: 8.9,
    codigo_ean: '7891000053508',
    dica_conservacao: 'Após abrir, transfira para pote fechado na geladeira (até 5 dias).',
    icone: '🍮',
    frequente: false,
  },
];

function normalizarChaveMercado(nota?: Pick<NotaFiscalRegistro, 'estabelecimento_cnpj' | 'estabelecimento_nome'> | null, nomeFallback?: string): {
  chave: string;
  nome: string;
} {
  const nomeBruto = String(nota?.estabelecimento_nome || nomeFallback || 'Supermercado').trim() || 'Supermercado';
  const cnpjDigitos = String(nota?.estabelecimento_cnpj || '').replace(/\D/g, '');
  if (cnpjDigitos.length >= 8) {
    return { chave: `cnpj:${cnpjDigitos}`, nome: nomeBruto };
  }
  return {
    chave: `nome:${normalizarTexto(nomeBruto).replace(/\s+/g, ' ')}`,
    nome: nomeBruto,
  };
}

/**
 * Espelho determinístico em JS da view SQL `public.vw_ultimo_preco_e_variacao`
 * (mantém precisão instantânea pós-importação e na Bancada Demo sem chamadas externas).
 */
export function calcularVariacoesPrecoLocal(
  itensNotas: NotaFiscalItemRegistro[],
  notasFiscais: NotaFiscalRegistro[]
): VariacaoPrecoIngrediente[] {
  const mapaNotas = new Map<string, NotaFiscalRegistro>();
  for (const nf of notasFiscais) {
    mapaNotas.set(nf.id, nf);
  }

  const ordenados = [...itensNotas]
    .filter((i) => Number(i.valor_unitario || 0) > 0 && String(i.ingrediente_base || '').trim().length > 0)
    .sort((a, b) => {
      const cmpData = String(b.data_compra || '').localeCompare(String(a.data_compra || ''));
      if (cmpData !== 0) return cmpData;
      return String(b.created_at || b.id).localeCompare(String(a.created_at || a.id));
    });

  const porIngrediente = new Map<string, NotaFiscalItemRegistro[]>();
  for (const it of ordenados) {
    const chave = normalizarTexto(it.ingrediente_base);
    if (!chave) continue;
    const arr = porIngrediente.get(chave) || [];
    if (arr.length < 2) {
      arr.push(it);
      porIngrediente.set(chave, arr);
    }
  }

  const resultado: VariacaoPrecoIngrediente[] = [];
  for (const [chave, arr] of porIngrediente.entries()) {
    const atual = arr[0];
    const anterior = arr[1] || null;
    const nfAtual = mapaNotas.get(atual.nota_id);
    const nfAnterior = anterior ? mapaNotas.get(anterior.nota_id) : undefined;

    const ultimo = Number(Number(atual.valor_unitario).toFixed(2));
    const penultimo = anterior ? Number(Number(anterior.valor_unitario).toFixed(2)) : null;
    const difReais = penultimo != null ? Number((ultimo - penultimo).toFixed(2)) : null;
    const difPct =
      penultimo != null && penultimo > 0
        ? Number((((ultimo - penultimo) / penultimo) * 100).toFixed(1))
        : null;

    resultado.push({
      ingrediente_chave: chave,
      ingrediente_base: atual.ingrediente_base.trim(),
      nome_limpo: atual.nome_limpo.trim(),
      codigo_ean: atual.codigo_ean || null,
      unidade_medida: atual.unidade_medida || 'un',
      peso_volume_unitario: atual.peso_volume_unitario ?? null,
      ultimo_preco_unitario: ultimo,
      penultimo_preco_unitario: penultimo,
      diferenca_reais: difReais,
      diferenca_percentual: difPct,
      ultimo_mercado_nome:
        nfAtual?.estabelecimento_nome || atual.estabelecimento_nome || 'Supermercado',
      penultimo_mercado_nome:
        nfAnterior?.estabelecimento_nome || anterior?.estabelecimento_nome || null,
      ultima_data_compra: atual.data_compra,
      penultima_data_compra: anterior?.data_compra || null,
      qtd_compras_comparadas: arr.length,
    });
  }

  return resultado;
}

export function encontrarVariacaoPrecoParaAlvo(
  alvo: {
    ingrediente_base?: string | null;
    nome?: string | null;
    codigo_ean?: string | null;
  },
  variacoes: VariacaoPrecoIngrediente[]
): VariacaoPrecoIngrediente | null {
  if (!variacoes || variacoes.length === 0) return null;

  const ean = String(alvo.codigo_ean || '').trim();
  if (ean) {
    const porEan = variacoes.find((v) => v.codigo_ean && v.codigo_ean.trim() === ean);
    if (porEan) return porEan;
  }

  const ingNorm = normalizarTexto(alvo.ingrediente_base || '');
  if (ingNorm) {
    const exatoIng = variacoes.find(
      (v) => normalizarTexto(v.ingrediente_chave || v.ingrediente_base) === ingNorm
    );
    if (exatoIng) return exatoIng;
  }

  const nomeNorm = normalizarTexto(alvo.nome || '');
  if (nomeNorm) {
    const exatoNome = variacoes.find(
      (v) =>
        normalizarTexto(v.nome_limpo) === nomeNorm ||
        normalizarTexto(v.ingrediente_base) === nomeNorm
    );
    if (exatoNome) return exatoNome;

    const parcial = variacoes.find((v) => {
      const baseV = normalizarTexto(v.ingrediente_base);
      const limpoV = normalizarTexto(v.nome_limpo);
      return (
        (baseV.length >= 3 && (nomeNorm.includes(baseV) || baseV.includes(nomeNorm))) ||
        (limpoV.length >= 3 && (nomeNorm.includes(limpoV) || limpoV.includes(nomeNorm)))
      );
    });
    if (parcial) return parcial;
  }

  return null;
}

export function contarMercadosDistintosNotas(
  notasFiscais: NotaFiscalRegistro[],
  itensNotas: NotaFiscalItemRegistro[] = []
): number {
  const chaves = new Set<string>();
  for (const nf of notasFiscais) {
    const { chave } = normalizarChaveMercado(nf);
    if (chave) chaves.add(chave);
  }
  if (chaves.size === 0) {
    for (const it of itensNotas) {
      if (it.estabelecimento_nome) {
        const { chave } = normalizarChaveMercado(null, it.estabelecimento_nome);
        if (chave) chaves.add(chave);
      }
    }
  }
  return chaves.size;
}

/**
 * Espelho determinístico em JS da RPC `public.fn_duelo_mercados(p_user_id, p_cozinha_id)`
 * Compara pares de supermercados com pelo menos 3 `ingrediente_base` em comum.
 */
export function calcularDueloMercadosLocal(
  itensNotas: NotaFiscalItemRegistro[],
  notasFiscais: NotaFiscalRegistro[]
): DueloMercadosResumo[] {
  const mapaNotas = new Map<string, NotaFiscalRegistro>();
  for (const nf of notasFiscais) {
    mapaNotas.set(nf.id, nf);
  }

  const ordenados = [...itensNotas]
    .filter((i) => Number(i.valor_unitario || 0) > 0 && String(i.ingrediente_base || '').trim().length > 0)
    .sort((a, b) => {
      const cmp = String(b.data_compra || '').localeCompare(String(a.data_compra || ''));
      if (cmp !== 0) return cmp;
      return String(b.created_at || b.id).localeCompare(String(a.created_at || a.id));
    });

  // mercado_chave -> { nome, itens: Map<ingrediente_chave, { ingrediente_base, valor_unitario, data_compra }> }
  const mercados = new Map<
    string,
    {
      nome: string;
      itens: Map<string, { ingrediente_base: string; valor_unitario: number; data_compra: string }>;
    }
  >();

  for (const it of ordenados) {
    const nf = mapaNotas.get(it.nota_id);
    if (!nf && !it.estabelecimento_nome) continue;
    const { chave: mercadoChave, nome: mercadoNome } = normalizarChaveMercado(
      nf,
      it.estabelecimento_nome
    );
    const ingChave = normalizarTexto(it.ingrediente_base);
    if (!ingChave) continue;

    let regMercado = mercados.get(mercadoChave);
    if (!regMercado) {
      regMercado = { nome: mercadoNome, itens: new Map() };
      mercados.set(mercadoChave, regMercado);
    }
    if (!regMercado.itens.has(ingChave)) {
      regMercado.itens.set(ingChave, {
        ingrediente_base: it.ingrediente_base.trim(),
        valor_unitario: Number(Number(it.valor_unitario).toFixed(2)),
        data_compra: it.data_compra,
      });
    }
  }

  const chavesMercados = Array.from(mercados.keys()).sort();
  const duelos: DueloMercadosResumo[] = [];

  for (let i = 0; i < chavesMercados.length; i += 1) {
    for (let j = i + 1; j < chavesMercados.length; j += 1) {
      const chaveA = chavesMercados[i];
      const chaveB = chavesMercados[j];
      const mA = mercados.get(chaveA)!;
      const mB = mercados.get(chaveB)!;

      const itensComparados: DueloMercadoItem[] = [];
      let somaACents = 0;
      let somaBCents = 0;
      let baratosA = 0;
      let baratosB = 0;

      for (const [ingChave, itemA] of mA.itens.entries()) {
        const itemB = mB.itens.get(ingChave);
        if (!itemB) continue;

        const centsA = Math.round(itemA.valor_unitario * 100);
        const centsB = Math.round(itemB.valor_unitario * 100);
        somaACents += centsA;
        somaBCents += centsB;

        let melhor: 'A' | 'B' | 'EMPATE' = 'EMPATE';
        if (centsA < centsB) {
          melhor = 'A';
          baratosA += 1;
        } else if (centsB < centsA) {
          melhor = 'B';
          baratosB += 1;
        }

        itensComparados.push({
          ingrediente_base: itemA.ingrediente_base,
          preco_a: Number((centsA / 100).toFixed(2)),
          preco_b: Number((centsB / 100).toFixed(2)),
          diferenca_brl: Number((Math.abs(centsA - centsB) / 100).toFixed(2)),
          melhor_mercado: melhor,
          data_a: itemA.data_compra,
          data_b: itemB.data_compra,
        });
      }

      if (itensComparados.length >= 3) {
        itensComparados.sort(
          (x, y) =>
            y.diferenca_brl - x.diferenca_brl ||
            x.ingrediente_base.localeCompare(y.ingrediente_base)
        );
        const totalA = Number((somaACents / 100).toFixed(2));
        const totalB = Number((somaBCents / 100).toFixed(2));
        const aVenceu = somaACents <= somaBCents;

        duelos.push({
          mercado_a_chave: chaveA,
          mercado_a_nome: mA.nome,
          mercado_b_chave: chaveB,
          mercado_b_nome: mB.nome,
          qtd_itens_comuns: itensComparados.length,
          total_mercado_a: totalA,
          total_mercado_b: totalB,
          mercado_vencedor_nome: aVenceu ? mA.nome : mB.nome,
          mercado_perdedor_nome: aVenceu ? mB.nome : mA.nome,
          economia_cesta_brl: Number((Math.abs(somaACents - somaBCents) / 100).toFixed(2)),
          itens_mais_baratos_a: baratosA,
          itens_mais_baratos_b: baratosB,
          itens_comparados: itensComparados,
        });
      }
    }
  }

  return duelos.sort(
    (a, b) =>
      b.qtd_itens_comuns - a.qtd_itens_comuns || b.economia_cesta_brl - a.economia_cesta_brl
  );
}

// ==================== ONDA 2: MODO PRATELEIRA (CONSULTA NO MERCADO — ZERO IA) ====================

function limparTermoModoPrateleira(bruto: string): string {
  const limpo = String(bruto || '')
    .replace(/[?!.,;]+/g, ' ')
    .replace(
      /\b(em\s+casa|na\s+despensa|na\s+geladeira|no\s+armario|no\s+armário|no\s+freezer|na\s+cozinha|aqui|agora|ainda|sera\s+que|será\s+que|ultima\s+vez|última\s+vez)\b/gi,
      ' '
    )
    .replace(/^\s*(no|na|nos|nas|do|da|dos|das|de|em|o|a|os|as|um|uma)\s+/i, ' ')
    .replace(/^\s*(pacote|pacotes|caixa|caixas|garrafa|garrafas|pote|potes|litro|litros|quilo|kg)\s+de\s+/i, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!limpo) return '';
  return limpo.charAt(0).toUpperCase() + limpo.slice(1);
}

/**
 * Detecta perguntas rápidas de Modo Prateleira sem gastar IA:
 * Ex.: "quanto paguei no azeite?", "preço do café", "tenho leite em casa?"
 */
export function detectarPerguntaModoPrateleira(textoBruto: string): {
  ehConsulta: boolean;
  termoProduto: string;
} {
  const texto = String(textoBruto || '').replace(/[<>]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!texto) return { ehConsulta: false, termoProduto: '' };
  const norm = normalizarTexto(texto);

  // Nunca intercepta comandos claros de mutação sem interrogação
  if (
    !/\?$/.test(texto) &&
    /\b(comprei|compramos|repus|abri|abrimos|comi|comemos|tomei|bebi|usei|congelei|congelar|adicione)\b/.test(
      norm
    )
  ) {
    return { ehConsulta: false, termoProduto: '' };
  }

  const padroes: RegExp[] = [
    /^(?:por\s+)?quanto\s+(?:eu\s+)?(?:paguei|custou|custa|foi|ta|esta)\s+(.+)$/i,
    /^(?:qual\s+(?:e\s+|foi\s+)?(?:o\s+)?)?(?:preco|preço|valor)\s+(?:do|da|dos|das|de)\s+(.+)$/i,
    /^(?:eu\s+|nos\s+|a\s+gente\s+)?(?:ainda\s+|ja\s+|já\s+)?(?:tenho|temos|tem)\s+(.+)$/i,
    /^(?:sera\s+que\s+|será\s+que\s+)?(?:falta|ta\s+faltando|está\s+faltando)\s+(.+)$/i,
    /^(?:acabou|terminou)\s+(.+)\?$/i,
  ];

  for (const rx of padroes) {
    const m = texto.match(rx) || norm.match(rx);
    if (m && m[1]) {
      const idxGrupo = texto.toLowerCase().indexOf(m[1].slice(0, 3).toLowerCase());
      const trechoOriginal = idxGrupo >= 0 ? texto.slice(idxGrupo) : m[1];
      const termo = limparTermoModoPrateleira(trechoOriginal);
      if (termo.length >= 2) {
        return { ehConsulta: true, termoProduto: termo };
      }
    }
  }

  return { ehConsulta: false, termoProduto: '' };
}

function formatarDataCurtaBR(iso?: string | null): string {
  const s = String(iso || '').slice(0, 10);
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return s || '';
  return `${m[3]}/${m[2]}/${m[1]}`;
}

export function montarRespostaModoPrateleira(opcoes: {
  termoProduto: string;
  estoque: EstoqueItem[];
  itensNotas: NotaFiscalItemRegistro[];
  notasFiscais: NotaFiscalRegistro[];
  variacoesPreco?: VariacaoPrecoIngrediente[];
}): RespostaModoPrateleira {
  const { termoProduto, estoque, itensNotas, notasFiscais, variacoesPreco = [] } = opcoes;
  const alvoNorm = normalizarTexto(termoProduto);

  const mapaNotas = new Map<string, NotaFiscalRegistro>();
  for (const nf of notasFiscais) {
    mapaNotas.set(nf.id, nf);
  }

  // 1. Saldo atual em casa (disponível ou monitorado em falta)
  const correspondentesEstoque = estoque.filter((it) => {
    const n = normalizarTexto(it.nome_exibicao);
    return n === alvoNorm || n.includes(alvoNorm) || alvoNorm.includes(n);
  });

  const disponiveis = correspondentesEstoque.filter(
    (it) => it.status === 'disponivel' && Number(it.quantidade || 0) > 0
  );
  const emFaltaMonitorado = correspondentesEstoque.find(
    (it) => Boolean(it.monitorar_falta) && (it.status !== 'disponivel' || Number(it.quantidade || 0) <= 0)
  );

  const rotuloLoc: Record<'geladeira' | 'freezer' | 'armario', string> = {
    geladeira: 'na 🧊 Geladeira',
    freezer: 'no ❄️ Freezer',
    armario: 'no 🗄️ Armário',
  };

  let saldoResumoTexto = 'Sem saldo cadastrado em casa no momento';
  let temEmCasa = false;
  let estaEmFalta = false;
  let nomeExibicao = termoProduto;

  if (disponiveis.length > 0) {
    temEmCasa = true;
    const principal = disponiveis[0];
    nomeExibicao = principal.nome_exibicao;
    const qtdTotal = disponiveis.reduce((acc, i) => acc + Number(i.quantidade || 0), 0);
    const abertasTotal = disponiveis.reduce((acc, i) => acc + Number(i.unidades_abertas || 0), 0);
    const fechadas = Math.max(0, Number((qtdTotal - abertasTotal).toFixed(2)));
    const onde = rotuloLoc[normalizarLocalFisico(principal.local_armazenamento)];
    const unTxt = principal.unidade_medida || 'un';

    if (abertasTotal > 0 && fechadas > 0) {
      const restoG =
        principal.peso_restante_aberto_g != null
          ? ` (~${Math.round(principal.peso_restante_aberto_g)}g)`
          : '';
      saldoResumoTexto = `Você ainda tem ${formatarNumeroEstoque(fechadas)} ${unTxt} fechada(s) + ${abertasTotal} em uso${restoG} ${onde}`;
    } else if (abertasTotal > 0) {
      const restoG =
        principal.peso_restante_aberto_g != null
          ? ` (~${Math.round(principal.peso_restante_aberto_g)}g restantes)`
          : '';
      saldoResumoTexto = `Você tem ${abertasTotal} ${unTxt} Aberta • Em uso${restoG} ${onde}`;
    } else {
      const sufixoFechada = unTxt.toLowerCase() === 'un' ? ' un fechada(s)' : ` ${unTxt}`;
      saldoResumoTexto = `Você ainda tem ${formatarNumeroEstoque(qtdTotal)}${sufixoFechada} ${onde}`;
    }
  } else if (emFaltaMonitorado) {
    estaEmFalta = true;
    nomeExibicao = emFaltaMonitorado.nome_exibicao;
    saldoResumoTexto = 'Zerado — está na lista 📌 Em Falta';
  }

  // 2. Histórico de preços (Último preço + Menor preço histórico)
  const comprasMatch = itensNotas
    .filter((it) => {
      if (!(Number(it.valor_unitario || 0) > 0)) return false;
      const ing = normalizarTexto(it.ingrediente_base);
      const limpo = normalizarTexto(it.nome_limpo);
      return (
        ing === alvoNorm ||
        limpo === alvoNorm ||
        (alvoNorm.length >= 3 && (ing.includes(alvoNorm) || limpo.includes(alvoNorm))) ||
        (ing.length >= 3 && alvoNorm.includes(ing))
      );
    })
    .sort((a, b) => {
      const cmp = String(b.data_compra || '').localeCompare(String(a.data_compra || ''));
      if (cmp !== 0) return cmp;
      return String(b.created_at || b.id).localeCompare(String(a.created_at || a.id));
    });

  let ultimoPrecoUnitario: number | null = null;
  let ultimoMercadoNome: string | null = null;
  let ultimaDataCompra: string | null = null;
  let menorPrecoHistorico: number | null = null;
  let menorMercadoNome: string | null = null;
  let menorDataCompra: string | null = null;

  if (comprasMatch.length > 0) {
    const maisRecente = comprasMatch[0];
    if (!temEmCasa && !estaEmFalta) {
      nomeExibicao = maisRecente.nome_limpo || maisRecente.ingrediente_base;
    }
    const nfRec = mapaNotas.get(maisRecente.nota_id);
    ultimoPrecoUnitario = Number(Number(maisRecente.valor_unitario).toFixed(2));
    ultimoMercadoNome =
      nfRec?.estabelecimento_nome || maisRecente.estabelecimento_nome || 'Supermercado';
    ultimaDataCompra = formatarDataCurtaBR(maisRecente.data_compra);

    let menorItem = maisRecente;
    for (const c of comprasMatch) {
      if (Number(c.valor_unitario) < Number(menorItem.valor_unitario)) {
        menorItem = c;
      }
    }
    const nfMenor = mapaNotas.get(menorItem.nota_id);
    menorPrecoHistorico = Number(Number(menorItem.valor_unitario).toFixed(2));
    menorMercadoNome =
      nfMenor?.estabelecimento_nome || menorItem.estabelecimento_nome || 'Supermercado';
    menorDataCompra = formatarDataCurtaBR(menorItem.data_compra);
  } else {
    const varFallback = encontrarVariacaoPrecoParaAlvo(
      { nome: termoProduto, ingrediente_base: termoProduto },
      variacoesPreco
    );
    if (varFallback && varFallback.ultimo_preco_unitario > 0) {
      if (!temEmCasa && !estaEmFalta) {
        nomeExibicao = varFallback.nome_limpo || varFallback.ingrediente_base;
      }
      ultimoPrecoUnitario = varFallback.ultimo_preco_unitario;
      ultimoMercadoNome = varFallback.ultimo_mercado_nome;
      ultimaDataCompra = formatarDataCurtaBR(varFallback.ultima_data_compra);
      const pen = varFallback.penultimo_preco_unitario;
      if (pen != null && pen > 0 && pen < varFallback.ultimo_preco_unitario) {
        menorPrecoHistorico = pen;
        menorMercadoNome = varFallback.penultimo_mercado_nome || varFallback.ultimo_mercado_nome;
        menorDataCompra = formatarDataCurtaBR(varFallback.penultima_data_compra);
      } else {
        menorPrecoHistorico = varFallback.ultimo_preco_unitario;
        menorMercadoNome = varFallback.ultimo_mercado_nome;
        menorDataCompra = formatarDataCurtaBR(varFallback.ultima_data_compra);
      }
    }
  }

  return {
    termoBuscado: termoProduto,
    nomeExibicao,
    saldoResumoTexto,
    temEmCasa,
    estaEmFalta,
    ultimoPrecoUnitario,
    ultimoMercadoNome,
    ultimaDataCompra,
    menorPrecoHistorico,
    menorMercadoNome,
    menorDataCompra,
  };
}

// ==================== ONDA 2: PREVISÃO INTELIGENTE DE DURAÇÃO MÉDIA (ESSENCIAIS) ====================

export interface CicloDuracaoLocal {
  produto_chave: string;
  dias_duracao: number;
  data_evento: string;
}

export function calcularPrevisoesDuracaoLocal(
  estoque: EstoqueItem[],
  itensNotas: NotaFiscalItemRegistro[],
  ciclosLocais: CicloDuracaoLocal[] = []
): PrevisaoDuracaoEssencial[] {
  const hoje = new Date();
  hoje.setHours(0, 0, 0, 0);

  const essenciais = estoque.filter(
    (e) => Boolean(e.monitorar_falta) && e.status === 'disponivel' && Number(e.quantidade || 0) > 0
  );

  const resultados: PrevisaoDuracaoEssencial[] = [];

  for (const item of essenciais) {
    const chaveItem = gerarChaveNomeProduto(item.nome_exibicao);
    const normItem = normalizarTexto(item.nome_exibicao);

    const ciclosItem = ciclosLocais.filter(
      (c) => c.produto_chave === chaveItem && c.dias_duracao > 0
    );

    const comprasItem = itensNotas
      .filter((n) => {
        if (!n.eh_alimento) return false;
        const ing = normalizarTexto(n.ingrediente_base);
        const limpo = normalizarTexto(n.nome_limpo);
        return (
          ing === normItem ||
          limpo === normItem ||
          (ing.length >= 3 && normItem.includes(ing)) ||
          (normItem.length >= 3 && limpo.includes(normItem))
        );
      })
      .sort((a, b) => String(a.data_compra || '').localeCompare(String(b.data_compra || '')));

    const datasDistintas = Array.from(new Set(comprasItem.map((c) => c.data_compra))).sort();
    const totalCiclos = ciclosItem.length + datasDistintas.length;

    if (totalCiclos < 2) continue;

    let mediaDias: number | null = null;
    if (ciclosItem.length >= 2) {
      const soma = ciclosItem.reduce((acc, c) => acc + c.dias_duracao, 0);
      mediaDias = Math.max(1, Math.min(180, Math.round(soma / ciclosItem.length)));
    } else if (datasDistintas.length >= 2) {
      const dtIni = new Date(`${datasDistintas[0]}T12:00:00Z`);
      const dtFim = new Date(`${datasDistintas[datasDistintas.length - 1]}T12:00:00Z`);
      const intervaloDias = Math.max(
        2,
        Math.round((dtFim.getTime() - dtIni.getTime()) / 86400000)
      );
      const somaUnidades = comprasItem.reduce((acc, c) => acc + Number(c.quantidade || 1), 0);
      const ultimaQtd = Number(comprasItem[comprasItem.length - 1]?.quantidade || 1);
      const unidadesConsumidas = Math.max(1, somaUnidades - ultimaQtd);
      mediaDias = Math.max(1, Math.min(180, Math.round(intervaloDias / unidadesConsumidas)));
    } else if (ciclosItem.length === 1 && datasDistintas.length === 1) {
      mediaDias = Math.max(1, Math.min(180, Math.round(ciclosItem[0].dias_duracao)));
    }

    if (!mediaDias) continue;

    const inicioIso = String(
      item.aberto_em || (item.created_at ? item.created_at.slice(0, 10) : '') || somarDiasISO(0)
    ).slice(0, 10);
    const diasTotaisEstoque = Math.max(1, Math.round(Math.max(Number(item.quantidade || 1), 1) * mediaDias));
    const dataPrevistaFim = somarDiasNaValidadeISO(inicioIso, diasTotaisEstoque);
    const diasRestantes = calcularDiasRestantes(dataPrevistaFim);

    resultados.push({
      estoque_item_id: item.id,
      nome_exibicao: item.nome_exibicao,
      total_ciclos: totalCiclos,
      media_dias_por_unidade: mediaDias,
      data_prevista_fim: dataPrevistaFim,
      dias_restantes_estimados: diasRestantes,
    });
  }

  return resultados;
}

const DIAS_SEMANA_PT = [
  'domingo',
  'segunda',
  'terça',
  'quarta',
  'quinta',
  'sexta',
  'sábado',
];

export function formatarLegendaPrevisaoDuracao(prev: PrevisaoDuracaoEssencial): string {
  const media = Math.max(1, Math.round(prev.media_dias_por_unidade));
  const diasRest = prev.dias_restantes_estimados;

  if (diasRest <= 0) {
    return `⏳ Costuma durar ~${media} dias • previsto acabar por volta de hoje`;
  }
  if (diasRest === 1) {
    return `⏳ Costuma durar ~${media} dias • previsto acabar por volta de amanhã`;
  }
  if (diasRest <= 6) {
    const dt = new Date(`${String(prev.data_prevista_fim).slice(0, 10)}T12:00:00`);
    const diaSemana = !Number.isNaN(dt.getTime())
      ? DIAS_SEMANA_PT[dt.getDay()]
      : `em ~${diasRest} dias`;
    return `⏳ Costuma durar ~${media} dias • previsto acabar por volta de ${diaSemana}`;
  }
  const dtCurta = formatarDataCurtaBR(prev.data_prevista_fim);
  return `⏳ Costuma durar ~${media} dias • previsto acabar por volta de ${dtCurta}`;
}
