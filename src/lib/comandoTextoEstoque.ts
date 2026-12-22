import type { EstoqueItem, LocalArmazenamento, ProdutoReferencia } from '../types/vida';
import { sugerirLocalArmazenamentoAutomatico } from './vidaUtils';

export type TipoAcaoEstoque = 'COMPRAR' | 'EM_USO' | 'PARCIAL' | 'ACABOU' | 'CONGELAR';

export interface AcaoEstoqueExtraida {
  tipo: TipoAcaoEstoque;
  produto_nome: string;
  quantidade_unidades: number;
  peso_volume_unitario: number | null;
  unidade_medida: string;
  gramas_consumidas_parcial: number | null;
  calorias_estimadas_kcal: number;
  proteinas_estimadas_g: number;
  zerar_tudo?: boolean;
  trecho_original: string;
}

export interface ResultadoParserComandoEstoque {
  acoes: AcaoEstoqueExtraida[];
  trechos_ambiguos: string[];
  eh_pedido_receita: boolean;
}

const NUMEROS_POR_EXTENSO: Record<string, number> = {
  um: 1,
  uma: 1,
  dois: 2,
  duas: 2,
  tres: 3,
  três: 3,
  quatro: 4,
  cinco: 5,
  seis: 6,
  sete: 7,
  oito: 8,
  nove: 9,
  dez: 10,
  doze: 12,
};

function normalizarSimples(s: string): string {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

function substituirNumerosExtenso(frase: string): string {
  let out = frase
    .replace(/\bmeia\s+d[uú]zia\b/gi, '6')
    .replace(/\buma\s+d[uú]zia\b/gi, '12');

  out = out.replace(
    /\b(um|uma|dois|duas|tr[eê]s|quatro|cinco|seis|sete|oito|nove|dez|doze)\b/gi,
    (m) => {
      const k = m.toLowerCase();
      return String(NUMEROS_POR_EXTENSO[k] ?? m);
    }
  );
  return out;
}

function estimarMacrosPorcao(
  nomeProduto: string,
  gramas: number
): { gramas: number; kcal: number; proteinas: number } {
  const n = normalizarSimples(nomeProduto);
  const g = Math.max(5, Math.round(gramas));
  const fator = g / 100;

  if (/(whey|proteina|albumina|suplemento)/.test(n)) {
    return { gramas: g, kcal: Math.round(390 * fator), proteinas: Number((78 * fator).toFixed(1)) };
  }
  if (/(biscoito|bolacha|cookie|wafer|oreo|bauducco|renata)/.test(n)) {
    return { gramas: g, kcal: Math.round(470 * fator), proteinas: Number((6.5 * fator).toFixed(1)) };
  }
  if (/(frango|peito|carne|patinho|atum|peixe)/.test(n)) {
    return { gramas: g, kcal: Math.round(165 * fator), proteinas: Number((31 * fator).toFixed(1)) };
  }
  if (/(ovo|ovos)/.test(n)) {
    return { gramas: g, kcal: Math.round(155 * fator), proteinas: Number((13 * fator).toFixed(1)) };
  }
  if (/(queijo|mussarela|requeijao|iogurte|leite)/.test(n)) {
    return { gramas: g, kcal: Math.round(260 * fator), proteinas: Number((16 * fator).toFixed(1)) };
  }
  if (/(arroz|feijao|macarrao|aveia|pao|flocao|cuscuz)/.test(n)) {
    return { gramas: g, kcal: Math.round(340 * fator), proteinas: Number((9 * fator).toFixed(1)) };
  }
  return { gramas: g, kcal: Math.round(210 * fator), proteinas: Number((5 * fator).toFixed(1)) };
}

function limparNomeProdutoExtraido(bruto: string): string {
  const limpo = bruto
    .replace(
      /\b(congelei|congelamos|congelar|congele|movi|mover|passei|passar|botei|botar|comprei|adquiri|trouxe|repus|repor|adicione|adicionar|guardei|coloquei|abri|abrimos|comecei|iniciei|em\s+uso|esta\s+em\s+uso|está\s+em\s+uso|usei|usamos|comi|comemos|tomei|bebi|consumi|acabou|terminou|zerou|finalizei|todo|toda|todos|todas)\b/gi,
      ' '
    )
    .replace(/\b(para\s+o|pro|no|ao)\s+(freezer|congelador)\b/gi, ' ')
    .replace(/\b(freezer|congelador)\b/gi, ' ')
    .replace(
      /\b\d+(?:[.,]\d+)?\s*(?:pacotes?|pcts?|sacos?|latas?|caixas?|caixinhas?|garrafas?|unidades?|un|potes?|scoops?|bolachas?|biscoitos?|fatias?|colheres?|xicaras?|xícaras?|copos?|kg|g|gramas?|ml|l|litros?)\b/gi,
      ' '
    )
    .replace(/(?:^|\s)\+?\d+(?:[.,]\d+)?(?=\s|$)/g, ' ')
    .replace(/^\s*(o|a|os|as|de|do|da|dos|das|um|uma|uns|umas|mais)\s+/gi, ' ')
    .replace(/\s+(mais|no|na|da|do)\s*$/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!limpo) return '';
  return limpo.charAt(0).toUpperCase() + limpo.slice(1);
}

/**
 * Parser Determinístico Zero-Tokens:
 * Quebra frases compostas (" e ", ",", ";") e classifica COMPRAR | EM_USO | PARCIAL | ACABOU.
 */
export function parseComandoTextoEstoqueDeterministico(
  textoBruto: string
): ResultadoParserComandoEstoque {
  const texto = String(textoBruto || '')
    .replace(/[<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!texto) {
    return { acoes: [], trechos_ambiguos: [], eh_pedido_receita: false };
  }

  if (/^(receita\s*:|criar\s+receita|crie\s+uma?\s+receita|anote\s+a\s+receita|modo\s+de\s+preparo)/i.test(texto)) {
    return { acoes: [], trechos_ambiguos: [], eh_pedido_receita: true };
  }

  // Separa cláusulas compostas preservando "mais N bolachas" na mesma ação parcial
  const clausulas = texto
    .split(/\s*[;\n]+\s*|\s*,\s*(?=[a-zA-ZÀ-ÿ])|\s+e\s+(?=(?:congelei|congelamos|congelar|movi|mover|comprei|repus|trouxe|adicione|abri|usei|comecei|comi|tomei|bebi|acabou|terminou|zerou|\+?\d)\b)/i)
    .map((c) => c.trim())
    .filter((c) => c.length >= 3);

  const acoes: AcaoEstoqueExtraida[] = [];
  const trechos_ambiguos: string[] = [];

  for (const trechoOrig of clausulas) {
    const trecho = substituirNumerosExtenso(trechoOrig);
    const norm = normalizarSimples(trecho);

    // 0. CONGELAR ("congelei o frango", "coloquei a carne no freezer", "mover pão para o freezer")
    if (
      /\b(congelei|congelamos|congelar|congele)\b/.test(norm) ||
      /\b(movi|mover|passei|passar|coloquei|colocar|botei|botar|guardei|guardar)\b.*\b(no|pro|para\s+o)\s+(freezer|congelador)\b/.test(
        norm
      )
    ) {
      const prod = limparNomeProdutoExtraido(trecho);
      if (prod.length >= 2) {
        acoes.push({
          tipo: 'CONGELAR',
          produto_nome: prod,
          quantidade_unidades: 1,
          peso_volume_unitario: null,
          unidade_medida: 'un',
          gramas_consumidas_parcial: null,
          calorias_estimadas_kcal: 0,
          proteinas_estimadas_g: 0,
          trecho_original: trechoOrig,
        });
        continue;
      }
    }

    // 1. ACABOU ("acabou o biscoito", "comi todo o feijão", "terminou a manteiga")
    if (
      /\b(acabou|acabaram|terminou|zerou|esgotou)\b/.test(norm) ||
      /\b(comi|usei|tomei|consumi)\s+(todo|toda|todos|todas|tudo)\b/.test(norm)
    ) {
      const zerarTudo = /\b(todo|toda|todos|todas|tudo)\b/.test(norm);
      const matchNum = trecho.match(/\b(\d+)\b/);
      const qtdAbater = matchNum ? Math.max(1, Number(matchNum[1])) : 1;
      const prod = limparNomeProdutoExtraido(trecho);
      if (prod.length >= 2) {
        acoes.push({
          tipo: 'ACABOU',
          produto_nome: prod,
          quantidade_unidades: qtdAbater,
          peso_volume_unitario: null,
          unidade_medida: 'un',
          gramas_consumidas_parcial: null,
          calorias_estimadas_kcal: 0,
          proteinas_estimadas_g: 0,
          zerar_tudo: zerarTudo,
          trecho_original: trechoOrig,
        });
        continue;
      }
    }

    // 2. PARCIAL ("comi o biscoito da Bauducco mais 6 bolachas", "tomei 1 scoop de whey", "usei 200g de frango")
    const matchPorcao = norm.match(
      /\b(\d+(?:[.,]\d+)?)\s*(bolachas?|biscoitos?|scoops?|fatias?|colheres?|copos?|g|gramas?|ml)\b/
    );
    const verboConsumoParcial = /\b(comi|comemos|tomei|bebi|belisquei|consumi)\b/.test(norm);
    const usoGramas = /\busei\s+\d+(?:[.,]\d+)?\s*(g|gramas?|ml|scoops?|colheres?)\b/.test(norm);

    if ((verboConsumoParcial && !/\b(todo|toda|tudo)\b/.test(norm)) || usoGramas) {
      let gramasParcial = 40;
      if (matchPorcao) {
        const val = Number(matchPorcao[1].replace(',', '.')) || 1;
        const unP = matchPorcao[2];
        if (unP.startsWith('bolacha') || unP.startsWith('biscoito')) gramasParcial = val * 8;
        else if (unP.startsWith('scoop')) gramasParcial = val * 30;
        else if (unP.startsWith('fatia')) gramasParcial = val * 30;
        else if (unP.startsWith('colher')) gramasParcial = val * 15;
        else if (unP.startsWith('copo')) gramasParcial = val * 200;
        else gramasParcial = val;
      }

      // Preserva o nome principal do alimento caso a frase diga "biscoito da Bauducco mais 6 bolachas"
      const trechoSemMais = trecho.replace(/\bmais\s+\d+\s*(?:bolachas?|biscoitos?|unidades?)\b/gi, ' ');
      let prod = limparNomeProdutoExtraido(trechoSemMais);
      if (!prod && matchPorcao) {
        if (matchPorcao[2].startsWith('bolacha') || matchPorcao[2].startsWith('biscoito')) {
          prod = 'Biscoito';
        } else if (matchPorcao[2].startsWith('scoop')) {
          prod = 'Whey Protein';
        }
      }

      if (prod.length >= 2) {
        const macros = estimarMacrosPorcao(prod, gramasParcial);
        acoes.push({
          tipo: 'PARCIAL',
          produto_nome: prod,
          quantidade_unidades: 0,
          peso_volume_unitario: null,
          unidade_medida: 'g',
          gramas_consumidas_parcial: macros.gramas,
          calorias_estimadas_kcal: macros.kcal,
          proteinas_estimadas_g: macros.proteinas,
          trecho_original: trechoOrig,
        });
        continue;
      }
    }

    // 3. EM USO / ABERTO ("abri o feijão", "usei um pacote de feijão", "feijão está em uso")
    if (
      /\b(abri|abrimos|comecei|iniciei)\b/.test(norm) ||
      /\bem\s+uso\b/.test(norm) ||
      /\busei\s+(?:\d+\s+)?(?:pacotes?|pcts?|sacos?|caixas?|caixinhas?|latas?|garrafas?|potes?)\b/.test(
        norm
      )
    ) {
      const matchQtd = trecho.match(/\b(\d+)\b/);
      const qtdAbrir = matchQtd ? Math.max(1, Number(matchQtd[1])) : 1;
      const prod = limparNomeProdutoExtraido(trecho);
      if (prod.length >= 2) {
        acoes.push({
          tipo: 'EM_USO',
          produto_nome: prod,
          quantidade_unidades: qtdAbrir,
          peso_volume_unitario: null,
          unidade_medida: 'un',
          gramas_consumidas_parcial: null,
          calorias_estimadas_kcal: 0,
          proteinas_estimadas_g: 0,
          trecho_original: trechoOrig,
        });
        continue;
      }
    }

    // 4. COMPRAR / REPOR ("comprei 2 pacotes de arroz", "repus 1 leite", "+2 café")
    if (
      /\b(comprei|compramos|trouxe|repus|repor|adicione|adicionar|guardei|chegou)\b/.test(norm) ||
      /^\s*\+\s*\d+/.test(norm)
    ) {
      const matchPeso = trecho.match(
        /\bde\s+(\d+(?:[.,]\d+)?)\s*(kg|g|ml|l|L)\b|\b(\d+(?:[.,]\d+)?)\s*(kg|g|ml|l|L)\b/i
      );
      const matchUnidades = trecho.match(
        /(?:comprei|trouxe|repus|adicione|\+)\s*(\d+(?:[.,]\d+)?)\b/i
      );

      let qtdUn = matchUnidades ? Number(matchUnidades[1].replace(',', '.')) : 1;
      let pesoUnit: number | null = null;
      let unMedida = 'un';

      if (matchPeso) {
        const valPeso = Number((matchPeso[1] || matchPeso[3] || '0').replace(',', '.'));
        const unPesoRaw = (matchPeso[2] || matchPeso[4] || 'un').toLowerCase();
        const unPeso = unPesoRaw === 'l' ? 'L' : unPesoRaw;

        // Se falou "comprei 500g de frango" (1 número só com peso), trata como 1 pacote de 500g
        if (!/\b(pacotes?|sacos?|latas?|caixas?|garrafas?|potes?|unidades?)\b/i.test(trecho) && qtdUn === valPeso) {
          qtdUn = 1;
        }
        pesoUnit = valPeso > 0 ? valPeso : null;
        unMedida = unPeso;
      }

      const prod = limparNomeProdutoExtraido(trecho);
      if (prod.length >= 2) {
        acoes.push({
          tipo: 'COMPRAR',
          produto_nome: prod,
          quantidade_unidades: Math.max(1, qtdUn || 1),
          peso_volume_unitario: pesoUnit,
          unidade_medida: unMedida,
          gramas_consumidas_parcial: null,
          calorias_estimadas_kcal: 0,
          proteinas_estimadas_g: 0,
          trecho_original: trechoOrig,
        });
        continue;
      }
    }

    trechos_ambiguos.push(trechoOrig);
  }

  return {
    acoes,
    trechos_ambiguos,
    eh_pedido_receita: false,
  };
}

export interface SnapshotItemReversao {
  era_novo: boolean;
  item_anterior: EstoqueItem;
}

/**
 * Encontra o melhor card correspondente no estoque atual (incluindo itens zerados com monitorar_falta = true!)
 */
export function encontrarItemEstoquePorNome(
  nomeBusca: string,
  estoque: EstoqueItem[],
  incluirConsumidosMonitorados = true
): EstoqueItem | null {
  const alvo = normalizarSimples(nomeBusca);
  if (!alvo) return null;

  const candidatos = estoque.filter(
    (item) =>
      item.status === 'disponivel' ||
      (incluirConsumidosMonitorados && item.monitorar_falta)
  );

  // Prioriza itens disponíveis primeiro, depois monitorados em falta
  candidatos.sort((a, b) => {
    if (a.status === 'disponivel' && b.status !== 'disponivel') return -1;
    if (a.status !== 'disponivel' && b.status === 'disponivel') return 1;
    return a.data_validade.localeCompare(b.data_validade);
  });

  for (const item of candidatos) {
    const n = normalizarSimples(item.nome_exibicao);
    if (n === alvo) return item;
  }

  for (const item of candidatos) {
    const n = normalizarSimples(item.nome_exibicao);
    if (n.includes(alvo) || alvo.includes(n)) return item;
    const palavrasAlvo = alvo.split(' ').filter((p) => p.length >= 3);
    if (palavrasAlvo.length > 0 && palavrasAlvo.every((p) => n.includes(p))) {
      return item;
    }
  }

  return null;
}

export function pesoPadraoPacoteGramas(
  item: Pick<EstoqueItem, 'peso_volume_unitario' | 'unidade_medida'>,
  ref: ProdutoReferencia | null
): number {
  const p = Number(item.peso_volume_unitario || 0);
  const un = String(item.unidade_medida || 'un').toLowerCase();
  if (p > 0) {
    if (un === 'kg' || un === 'l') return p * 1000;
    if (un === 'g' || un === 'ml') return p;
  }
  if (ref?.peso_medio_gramas && ref.peso_medio_gramas > 0) {
    return ref.peso_medio_gramas;
  }
  return 200;
}

export function inferirLocalPorNome(
  nome: string,
  ref: ProdutoReferencia | null
): LocalArmazenamento {
  return sugerirLocalArmazenamentoAutomatico({ nome, ref });
}
