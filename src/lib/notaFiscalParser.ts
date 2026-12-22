/**
 * Parser Determinístico Zero-Tokens para PDF / Texto de NFC-e (SEFAZ-SC e padrão nacional)
 * - Descarta 100% de CPF, Nome e Endereço residencial do consumidor (LGPD Art. 6º, III)
 * - Trata variações reais de camada de texto SEFAZ-SC ("Otde.:", "VI. Unit.:", quebras em "(Código: XXXXX)")
 * - Consolida obrigatoriamente itens repetidos na mesma nota somando em centavos inteiros
 * - Separa Alimentos (eh_alimento: true) de Higiene Pessoal & Casa (eh_alimento: false)
 */

export type CategoriaGastoNota =
  | 'Laticínios'
  | 'Carnes'
  | 'Grãos & Massas'
  | 'Doces & Cafés'
  | 'Hortifruti'
  | 'Mercearia & Molhos'
  | 'Suplementos'
  | 'Higiene & Limpeza'
  | 'Outros';

export interface ItemNotaProcessado {
  codigo_loja: string | null;
  codigo_ean: string | null;
  descricao_original: string;
  nome_limpo: string;
  ingrediente_base: string;
  marca: string | null;
  categoria: CategoriaGastoNota;
  eh_alimento: boolean;
  quantidade: number;
  peso_volume_unitario: number | null;
  unidade_medida: 'g' | 'kg' | 'ml' | 'l' | 'un';
  valor_unitario: number;
  valor_total: number;
  validade_estimada_dias: number;
  ocorrencias_consolidadas: number;
}

export interface NotaFiscalProcessada {
  chave_acesso: string | null;
  estabelecimento_nome: string;
  estabelecimento_cnpj: string | null;
  data_compra_iso: string;
  emitida_contingencia: boolean;
  qtd_linhas_originais: number;
  qtd_itens_consolidados: number;
  valor_bruto: number;
  valor_descontos: number;
  valor_pago: number;
  valor_alimentos: number;
  valor_nao_alimentos: number;
  dados_consumidor_descartados_lgpd: boolean;
  itens: ItemNotaProcessado[];
}

function parseMoedaBRCentavos(str: string): number {
  const limpo = String(str || '')
    .trim()
    .replace(/\.(?=\d{3}(?:\D|$))/g, '')
    .replace(',', '.');
  const num = Number(limpo);
  return Number.isFinite(num) ? Math.round(num * 100) : 0;
}

function centavosParaReais(cents: number): number {
  return Number((cents / 100).toFixed(2));
}

/**
 * Remove integralmente o bloco "Consumidor" (CPF, Nome, Logradouro residencial) antes de qualquer armazenamento.
 */
export function sanitizarTextoNotaLGPD(textoBruto: string): {
  textoSemConsumidor: string;
  descartouPII: boolean;
} {
  const original = String(textoBruto || '');
  let descartou = false;

  // Extrai chave de acesso de 44 dígitos do documento fiscal ANTES de cortar rodapé
  let limpo = original;

  if (/\b(CPF\s*:\s*\d{3}|Consumidor\s*\r?\n|Logradouro\s*:)/i.test(limpo)) {
    descartou = true;
  }

  // Corta seção Consumidor / CPF / Nome / Logradouro no rodapé da DANFE NFC-e
  limpo = limpo.replace(
    /\n\s*Consumidor\s*\r?\n[\s\S]*$/i,
    '\n[RODAPE_CONSUMIDOR_DESCARTADO_LGPD]'
  );
  limpo = limpo.replace(
    /\bCPF\s*:\s*\d{3}\.?\d{3}\.?\d{3}-?\d{2}[\s\S]*$/i,
    '[CPF_CONSUMIDOR_DESCARTADO_LGPD]'
  );
  limpo = limpo.replace(
    /\bLogradouro\s*:[^\n]+(\r?\n[^\n]+)?/gi,
    '[ENDERECO_CONSUMIDOR_DESCARTADO_LGPD]'
  );

  return { textoSemConsumidor: limpo, descartouPII: descartou };
}

interface RegraClassificacaoProduto {
  padrao: RegExp;
  nome_limpo: string;
  ingrediente_base: string;
  categoria: CategoriaGastoNota;
  eh_alimento: boolean;
  validade_dias: number;
}

const REGRAS_PRODUTOS_BR: RegraClassificacaoProduto[] = [
  // Higiene Pessoal & Limpeza / Casa (eh_alimento = false)
  { padrao: /\bPAPEL\s+HIG/i, nome_limpo: 'Papel Higiênico', ingrediente_base: 'Papel Higiênico', categoria: 'Higiene & Limpeza', eh_alimento: false, validade_dias: 365 },
  { padrao: /\b(SAB\s+NIVEA|SAB\s+HIDRAT|SABONETE|SAB\s+[A-Z]+\s+85G|SAB\s+[A-Z]+\s+90G)/i, nome_limpo: 'Sabonete Hidratante', ingrediente_base: 'Sabonete', categoria: 'Higiene & Limpeza', eh_alimento: false, validade_dias: 365 },
  { padrao: /\b(SHAMPOO|CONDICIONADOR|DESODORANTE|CREME\s+DENTAL|PASTA\s+DENT|ESCOVA\s+DENT|FIO\s+DENTAL|ABSORVENTE|FRALDA)/i, nome_limpo: 'Item de Higiene Pessoal', ingrediente_base: 'Higiene Pessoal', categoria: 'Higiene & Limpeza', eh_alimento: false, validade_dias: 365 },
  { padrao: /\b(DETERGENTE|AMACIANTE|AGUA\s+SANIT|DESINFETANTE|SABAO\s+PO|SABAO\s+LIQ|LIMPADOR|ALVEJANTE|ESPONJA|SACO\s+LIXO|PAPEL\s+TOALHA|GUARDANAPO)/i, nome_limpo: 'Material de Limpeza / Casa', ingrediente_base: 'Limpeza da Casa', categoria: 'Higiene & Limpeza', eh_alimento: false, validade_dias: 365 },

  // Doces & Cafés (antes de "LEITE" genérico para "BISC ... AO LEITE" ser Biscoito e não Leite!)
  { padrao: /\b(BISC\b|BISCOITO|BOLACHA|CHOCOBISCUIT)/i, nome_limpo: 'Biscoito', ingrediente_base: 'Biscoito', categoria: 'Doces & Cafés', eh_alimento: true, validade_dias: 120 },
  { padrao: /\bBOMBOM\b/i, nome_limpo: 'Caixa de Bombom', ingrediente_base: 'Chocolate / Bombom', categoria: 'Doces & Cafés', eh_alimento: true, validade_dias: 150 },
  { padrao: /\bCAPPUCCINO\b/i, nome_limpo: 'Cappuccino Solúvel', ingrediente_base: 'Cappuccino', categoria: 'Doces & Cafés', eh_alimento: true, validade_dias: 180 },
  { padrao: /\bCAFE\b/i, nome_limpo: 'Café', ingrediente_base: 'Café', categoria: 'Doces & Cafés', eh_alimento: true, validade_dias: 180 },
  { padrao: /\b(ACHOC\b|NESCAU|TODDY)/i, nome_limpo: 'Achocolatado em Pó', ingrediente_base: 'Achocolatado', categoria: 'Doces & Cafés', eh_alimento: true, validade_dias: 180 },
  { padrao: /\bCOCO\s+RAL/i, nome_limpo: 'Coco Ralado', ingrediente_base: 'Coco Ralado', categoria: 'Doces & Cafés', eh_alimento: true, validade_dias: 180 },
  { padrao: /\bACUCAR\b/i, nome_limpo: 'Açúcar Demerara / Cristal', ingrediente_base: 'Açúcar', categoria: 'Doces & Cafés', eh_alimento: true, validade_dias: 365 },

  // Laticínios
  { padrao: /\bCOMP\s*LAC\b/i, nome_limpo: 'Composto Lácteo', ingrediente_base: 'Composto Lácteo', categoria: 'Laticínios', eh_alimento: true, validade_dias: 180 },
  { padrao: /\bLEITE\s+PO\b/i, nome_limpo: 'Leite em Pó Instantâneo', ingrediente_base: 'Leite em Pó', categoria: 'Laticínios', eh_alimento: true, validade_dias: 180 },
  { padrao: /\bLEITE\s+COND/i, nome_limpo: 'Leite Condensado', ingrediente_base: 'Leite Condensado', categoria: 'Laticínios', eh_alimento: true, validade_dias: 180 },
  { padrao: /\bCREME\s+(?:DE\s+)?LEITE/i, nome_limpo: 'Creme de Leite', ingrediente_base: 'Creme de Leite', categoria: 'Laticínios', eh_alimento: true, validade_dias: 150 },
  { padrao: /\bDOCE\s+(?:DE\s+)?LEITE/i, nome_limpo: 'Doce de Leite', ingrediente_base: 'Doce de Leite', categoria: 'Laticínios', eh_alimento: true, validade_dias: 90 },
  { padrao: /\b(IOG\b|IOGURTE)/i, nome_limpo: 'Iogurte', ingrediente_base: 'Iogurte', categoria: 'Laticínios', eh_alimento: true, validade_dias: 18 },
  { padrao: /\bQUEIJO\s+PARM|\bPARMESAO|\bPARMISSIMO/i, nome_limpo: 'Queijo Parmesão Ralado', ingrediente_base: 'Queijo Ralado', categoria: 'Laticínios', eh_alimento: true, validade_dias: 90 },
  { padrao: /\bQUEIJO\b/i, nome_limpo: 'Queijo', ingrediente_base: 'Queijo', categoria: 'Laticínios', eh_alimento: true, validade_dias: 14 },
  { padrao: /\bLEITE\s+COCO/i, nome_limpo: 'Leite de Coco', ingrediente_base: 'Leite de Coco', categoria: 'Mercearia & Molhos', eh_alimento: true, validade_dias: 180 },
  { padrao: /\bLEITE\b/i, nome_limpo: 'Leite', ingrediente_base: 'Leite', categoria: 'Laticínios', eh_alimento: true, validade_dias: 90 },

  // Grãos & Massas
  { padrao: /\bGRANOLA\b/i, nome_limpo: 'Granola Mix', ingrediente_base: 'Granola', categoria: 'Grãos & Massas', eh_alimento: true, validade_dias: 150 },
  { padrao: /\bARROZ\b/i, nome_limpo: 'Arroz', ingrediente_base: 'Arroz', categoria: 'Grãos & Massas', eh_alimento: true, validade_dias: 180 },
  { padrao: /\bFEIJAO\b/i, nome_limpo: 'Feijão', ingrediente_base: 'Feijão', categoria: 'Grãos & Massas', eh_alimento: true, validade_dias: 180 },
  { padrao: /\bMASSA\s+TAPIOCA|\bTAPIOCA\b/i, nome_limpo: 'Massa para Tapioca', ingrediente_base: 'Tapioca', categoria: 'Grãos & Massas', eh_alimento: true, validade_dias: 60 },
  { padrao: /\bMASSA\b|\bMACARRAO|\bESPAGUETE/i, nome_limpo: 'Massa / Macarrão', ingrediente_base: 'Macarrão / Massa', categoria: 'Grãos & Massas', eh_alimento: true, validade_dias: 180 },
  { padrao: /\bSAGU\b/i, nome_limpo: 'Sagu de Mandioca', ingrediente_base: 'Sagu', categoria: 'Grãos & Massas', eh_alimento: true, validade_dias: 240 },
  { padrao: /\bFAR(?:INHA)?\s+(?:DE\s+)?MILHO|\bFLOCAO\b/i, nome_limpo: 'Farinha de Milho / Flocão', ingrediente_base: 'Farinha de Milho', categoria: 'Grãos & Massas', eh_alimento: true, validade_dias: 150 },
  { padrao: /\bFARINHA\s+DE\s+MANDIOCA|\bFAR\s+MANDIOCA/i, nome_limpo: 'Farinha de Mandioca', ingrediente_base: 'Farinha de Mandioca', categoria: 'Grãos & Massas', eh_alimento: true, validade_dias: 180 },
  { padrao: /\bFAR(?:INHA)?\s+(?:DE\s+)?TRIGO/i, nome_limpo: 'Farinha de Trigo', ingrediente_base: 'Farinha de Trigo', categoria: 'Grãos & Massas', eh_alimento: true, validade_dias: 150 },
  { padrao: /\bAMIDO\s+(?:DE\s+)?MILHO/i, nome_limpo: 'Amido de Milho', ingrediente_base: 'Amido de Milho', categoria: 'Grãos & Massas', eh_alimento: true, validade_dias: 240 },

  // Mercearia & Molhos
  { padrao: /\bMOLHO\s+TOM/i, nome_limpo: 'Molho de Tomate', ingrediente_base: 'Molho de Tomate', categoria: 'Mercearia & Molhos', eh_alimento: true, validade_dias: 180 },
  { padrao: /\bKETCHUP\b/i, nome_limpo: 'Ketchup', ingrediente_base: 'Ketchup', categoria: 'Mercearia & Molhos', eh_alimento: true, validade_dias: 180 },
  { padrao: /\bOLEO\s+SOJA|\bOLEO\b|\bAZEITE\b/i, nome_limpo: 'Óleo de Soja', ingrediente_base: 'Óleo / Azeite', categoria: 'Mercearia & Molhos', eh_alimento: true, validade_dias: 180 },
  { padrao: /\bMILHO\s+VERDE/i, nome_limpo: 'Milho Verde em Conserva', ingrediente_base: 'Milho Verde', categoria: 'Mercearia & Molhos', eh_alimento: true, validade_dias: 240 },

  // Carnes & Hortifruti
  { padrao: /\b(FRANGO|CARNE|PATINHO|ACEM|ALCATRA|BOVIN|SUIN|LINGUICA|PEIXE|TILAPIA)/i, nome_limpo: 'Carne / Proteína', ingrediente_base: 'Carnes & Aves', categoria: 'Carnes', eh_alimento: true, validade_dias: 4 },
  { padrao: /\b(TOMATE|ALFACE|CEBOLA|BATATA|BANANA|MACA|LARANJA|CENOURA|LIMAO)/i, nome_limpo: 'Hortifruti Fresco', ingrediente_base: 'Hortifruti', categoria: 'Hortifruti', eh_alimento: true, validade_dias: 6 },
];

const MARCAS_CONHECIDAS = [
  'GRANOMEL', '3CORACOES', 'GAROTO', 'BAUDUCCO', 'MOLICO', 'HOLANDES', 'ITALAC',
  'GALO', 'POMAROLA', 'NEVE', 'DALON', 'MAISCERTA', 'PIRACANJUBA', 'SOYA',
  'AURORA', 'SERIGY', 'DINDA', 'CALDAO', 'ORQUIDEA', 'FOFINHO', 'PARMISSIMO',
  'NIVEA', 'BONARE', 'HEMMER', 'NESCAU', 'SABOR NORDESTE', 'ROCHA', 'BIJU JARAGUA',
  'RENATA', 'D ITALIA', 'PE VERMELHO', 'CANA REAL', 'KIKA',
];

export function extrairPesoVolumeEmbalagem(descricao: string): {
  peso_volume_unitario: number | null;
  unidade_medida: 'g' | 'kg' | 'ml' | 'l' | 'un';
} {
  const m = descricao.match(/(?:^|[\sA-Za-z])(\d+(?:[.,]\d+)?)\s*(kg|g|ml|l)\b/i);
  if (!m) {
    return { peso_volume_unitario: null, unidade_medida: 'un' };
  }
  const val = Number(m[1].replace(',', '.'));
  const unRaw = m[2].toLowerCase();
  if (!Number.isFinite(val) || val <= 0) {
    return { peso_volume_unitario: null, unidade_medida: 'un' };
  }
  if (unRaw === 'kg') return { peso_volume_unitario: val, unidade_medida: 'kg' };
  if (unRaw === 'g') return { peso_volume_unitario: val, unidade_medida: 'g' };
  if (unRaw === 'l') return { peso_volume_unitario: val, unidade_medida: 'l' };
  return { peso_volume_unitario: val, unidade_medida: 'ml' };
}

export function classificarDescricaoProduto(descricaoOriginal: string): {
  nome_limpo: string;
  ingrediente_base: string;
  marca: string | null;
  categoria: CategoriaGastoNota;
  eh_alimento: boolean;
  peso_volume_unitario: number | null;
  unidade_medida: 'g' | 'kg' | 'ml' | 'l' | 'un';
  validade_estimada_dias: number;
} {
  const desc = descricaoOriginal.replace(/\s+/g, ' ').trim();
  const upper = desc.toUpperCase();

  let marcaDetectada: string | null = null;
  for (const m of MARCAS_CONHECIDAS) {
    if (upper.includes(m)) {
      marcaDetectada = m
        .toLowerCase()
        .replace(/\b\w/g, (c) => c.toUpperCase());
      break;
    }
  }

  const { peso_volume_unitario, unidade_medida } = extrairPesoVolumeEmbalagem(desc);

  for (const regra of REGRAS_PRODUTOS_BR) {
    if (regra.padrao.test(desc)) {
      const sufixoMarca = marcaDetectada ? ` ${marcaDetectada}` : '';
      return {
        nome_limpo: `${regra.nome_limpo}${sufixoMarca}`.trim(),
        ingrediente_base: regra.ingrediente_base,
        marca: marcaDetectada,
        categoria: regra.categoria,
        eh_alimento: regra.eh_alimento,
        peso_volume_unitario,
        unidade_medida,
        validade_estimada_dias: regra.validade_dias,
      };
    }
  }

  const palavras = desc
    .replace(/\b(PC|PT|LT|CX|TP|BD|GF|FR|FD|SC)\b/gi, '')
    .replace(/\b\d+(?:[.,]\d+)?\s*(kg|g|ml|l)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .slice(0, 3)
    .join(' ')
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());

  return {
    nome_limpo: palavras || 'Item de Mercado',
    ingrediente_base: palavras.split(' ').slice(0, 2).join(' ') || 'Outros',
    marca: marcaDetectada,
    categoria: 'Outros',
    eh_alimento: true,
    peso_volume_unitario,
    unidade_medida,
    validade_estimada_dias: 30,
  };
}

/**
 * Faz o parse completo do texto extraído de um PDF ou HTML da Consulta Pública NFC-e (SEFAZ-SC / Nacional).
 */
export function parseTextoNotaFiscalSefaz(textoBruto: string): NotaFiscalProcessada {
  // 1. Extrai chave de 44 dígitos (apenas identificador fiscal da nota, sem PII)
  const matchChave = String(textoBruto || '').match(
    /(?:\d{4}\s+){10}\d{4}|\b\d{44}\b/
  );
  const chave_acesso = matchChave ? matchChave[0].replace(/\D/g, '') : null;

  // 2. Descarta CPF, Nome e Endereço do Consumidor (LGPD!)
  const { textoSemConsumidor, descartouPII } = sanitizarTextoNotaLGPD(textoBruto);

  const emitida_contingencia = /EMITIDA\s+EM\s+CONTING[ÊE]NCIA/i.test(textoSemConsumidor);

  const matchCnpj = textoSemConsumidor.match(
    /CNPJ\s*:\s*(\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2})/i
  );
  const estabelecimento_cnpj = matchCnpj ? matchCnpj[1] : null;

  // Nome do estabelecimento: primeira linha significativa antes do CNPJ
  let estabelecimento_nome = 'Supermercado';
  const linhasCabecalho = textoSemConsumidor
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const idxCnpj = linhasCabecalho.findIndex((l) => /CNPJ\s*:/i.test(l));
  if (idxCnpj > 0) {
    for (let i = idxCnpj - 1; i >= 0; i--) {
      const cand = linhasCabecalho[i];
      if (cand.length >= 4 && !/^(NFC-?e|DANFE|DOCUMENTO)/i.test(cand)) {
        estabelecimento_nome = cand.slice(0, 120);
        break;
      }
    }
  }

  // Data de emissão (DD/MM/YYYY HH:MM:SS)
  let data_compra_iso = new Date().toISOString();
  const matchData = textoSemConsumidor.match(
    /Emiss[ãa]o\s*:\s*(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}:\d{2}:\d{2}))?/i
  );
  if (matchData) {
    const [, dd, mm, yyyy, hhmmss] = matchData;
    data_compra_iso = `${yyyy}-${mm}-${dd}T${hhmmss || '12:00:00'}-03:00`;
  }

  // 3. Normaliza quebras de linha peculiares do PDF SEFAZ-SC:
  // - "(Código:\n40938 )" ou "(Código: 75039\n)" -> "(Código: 40938)"
  // - "Otde.:" -> "Qtde.:" | "VI. Unit.:" -> "Vl. Unit.:" | "VI. Total" -> "Vl. Total"
  const normalizado = textoSemConsumidor
    .replace(/\(\s*C[óo]digo\s*:\s*(\d+)\s*\)/gi, '(Código: $1)')
    .replace(/\b[OQ]tde\.?\s*:/gi, 'Qtde.:')
    .replace(/\bV[lI1]\.?\s*Unit\.?\s*:/gi, 'Vl. Unit.:')
    .replace(/\bV[lI1]\.?\s*Total\b/gi, 'Vl. Total');

  // Regex global para capturar cada item da DANFE NFC-e mesmo quando há continuação de descrição após (Código: XXXXX)
  const regexItem =
    /([^\n]+?)\s*\(Código:\s*(\d+)\)\s*(?:([^\n]*?)\s*)?Qtde\.:\s*([\d.,]+)\s*UN:\s*([A-Za-z0-9]+)\s*Vl\.\s*Unit\.:\s*([\d.,]+)\s*Vl\.\s*Total\s*:?\s*([\d.,]+)/gi;

  interface LinhaBrutaExtraida {
    codigo_loja: string;
    descricao: string;
    quantidade: number;
    unitCents: number;
    totalCents: number;
  }

  const linhasExtraidas: LinhaBrutaExtraida[] = [];
  let m: RegExpExecArray | null;

  while ((m = regexItem.exec(normalizado)) !== null) {
    const descAntes = (m[1] || '').replace(/\s+/g, ' ').trim();
    const codigo = (m[2] || '').trim();
    const descDepois = (m[3] || '')
      .replace(/\bVl\.\s*Total\b/gi, '')
      .replace(/\s+/g, ' ')
      .trim();

    // Trata caso SEFAZ-SC onde parte do nome cai abaixo do (Código: XXXXX) (ex: "DALON PC 400G FLOCAO" + "FAR MILHO")
    const descricaoCompleta = descDepois
      ? `${descDepois} ${descAntes}`.replace(/\s+/g, ' ').trim()
      : descAntes;

    const qtd = Number(String(m[4] || '1').replace(',', '.'));
    const unitCents = parseMoedaBRCentavos(m[6]);
    const totalCents = parseMoedaBRCentavos(m[7]);

    if (descricaoCompleta && Number.isFinite(qtd) && qtd > 0 && totalCents > 0) {
      linhasExtraidas.push({
        codigo_loja: codigo,
        descricao: descricaoCompleta,
        quantidade: qtd,
        unitCents,
        totalCents,
      });
    }
  }

  // 4. Consolidação obrigatória de itens repetidos na mesma nota (mesmo codigo_loja) em centavos!
  const mapaConsolidado = new Map<
    string,
    {
      codigo_loja: string;
      descricao: string;
      quantidade: number;
      unitCents: number;
      totalCents: number;
      ocorrencias: number;
    }
  >();

  let somaBrutaCents = 0;
  for (const item of linhasExtraidas) {
    somaBrutaCents += item.totalCents;
    const chaveItem = item.codigo_loja || item.descricao.toUpperCase();
    const existente = mapaConsolidado.get(chaveItem);
    if (existente) {
      existente.quantidade = Number((existente.quantidade + item.quantidade).toFixed(3));
      existente.totalCents += item.totalCents;
      existente.ocorrencias += 1;
    } else {
      mapaConsolidado.set(chaveItem, {
        codigo_loja: item.codigo_loja,
        descricao: item.descricao,
        quantidade: item.quantidade,
        unitCents: item.unitCents,
        totalCents: item.totalCents,
        ocorrencias: 1,
      });
    }
  }

  // 5. Extração exata de Descontos e Valor Líquido Pago (suporta rótulo inline OU coluna numérica destacada do PDF SEFAZ-SC!)
  let descontosCents = 0;
  let pagoCents = somaBrutaCents;

  const matchDescInline = textoSemConsumidor.match(/Descontos\s*R\$\s*:\s*([\d.,]+)/i);
  const matchPagoInline = textoSemConsumidor.match(/Valor\s+a\s+pagar\s*R\$\s*:\s*([\d.,]+)/i);

  if (matchDescInline && matchPagoInline) {
    descontosCents = parseMoedaBRCentavos(matchDescInline[1]);
    pagoCents = parseMoedaBRCentavos(matchPagoInline[1]);
  } else if (somaBrutaCents > 0) {
    // No PDF SEFAZ-SC, os números da coluna direita aparecem em sequência:
    // [Qtd total itens] -> [Valor total R$ = somaBruta] -> [Descontos R$] -> [Valor a pagar R$]
    const tokensNumericos = (textoSemConsumidor.match(/\b\d{1,5},\d{2}\b/g) || []).map(
      parseMoedaBRCentavos
    );
    for (let i = 0; i < tokensNumericos.length - 2; i++) {
      const candBruto = tokensNumericos[i];
      const candDesc = tokensNumericos[i + 1];
      const candPago = tokensNumericos[i + 2];
      if (candBruto === somaBrutaCents && candBruto - candDesc === candPago) {
        descontosCents = candDesc;
        pagoCents = candPago;
        break;
      }
    }
  }

  // 6. Monta lista final classificada (Alimentos vs. Higiene/Casa)
  let alimentosCents = 0;
  let naoAlimentosCents = 0;
  const itensFinais: ItemNotaProcessado[] = [];

  for (const cons of mapaConsolidado.values()) {
    const classif = classificarDescricaoProduto(cons.descricao);
    if (classif.eh_alimento) {
      alimentosCents += cons.totalCents;
    } else {
      naoAlimentosCents += cons.totalCents;
    }

    itensFinais.push({
      codigo_loja: cons.codigo_loja || null,
      codigo_ean: null,
      descricao_original: cons.descricao,
      nome_limpo: classif.nome_limpo,
      ingrediente_base: classif.ingrediente_base,
      marca: classif.marca,
      categoria: classif.categoria,
      eh_alimento: classif.eh_alimento,
      quantidade: cons.quantidade,
      peso_volume_unitario: classif.peso_volume_unitario,
      unidade_medida: classif.unidade_medida,
      valor_unitario: centavosParaReais(cons.unitCents),
      valor_total: centavosParaReais(cons.totalCents),
      validade_estimada_dias: classif.validade_estimada_dias,
      ocorrencias_consolidadas: cons.ocorrencias,
    });
  }

  return {
    chave_acesso,
    estabelecimento_nome,
    estabelecimento_cnpj,
    data_compra_iso,
    emitida_contingencia,
    qtd_linhas_originais: linhasExtraidas.length,
    qtd_itens_consolidados: itensFinais.length,
    valor_bruto: centavosParaReais(somaBrutaCents),
    valor_descontos: centavosParaReais(descontosCents),
    valor_pago: centavosParaReais(pagoCents),
    valor_alimentos: centavosParaReais(alimentosCents),
    valor_nao_alimentos: centavosParaReais(naoAlimentosCents),
    dados_consumidor_descartados_lgpd: descartouPII,
    itens: itensFinais,
  };
}
