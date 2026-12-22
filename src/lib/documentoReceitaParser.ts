/**
 * Transformador Inteligente de Documento (PDF, Word .docx, TXT, Markdown ou OCR de Foto) -> Receita Estruturada VIDA
 * Funciona 100% determinístico em zero-tokens quando offline e enriquece via n8n/Gemini quando ativo.
 */

export interface ReceitaExtraidaDeDocumento {
  nome: string;
  tempo_minutos: number;
  rendimento_porcoes: number;
  ingredientes: {
    nome_ingrediente: string;
    quantidade: number;
    unidade_medida: string;
  }[];
  modo_preparo: string;
  dica_anti_desperdicio: string;
}

const MAPA_FRACOES: Record<string, number> = {
  '1/2': 0.5,
  '½': 0.5,
  '1/3': 0.33,
  '⅓': 0.33,
  '2/3': 0.67,
  '⅔': 0.67,
  '1/4': 0.25,
  '¼': 0.25,
  '3/4': 0.75,
  '¾': 0.75,
};

function normalizarUnidadeCulinaria(unBruta: string): string {
  const u = (unBruta || '').toLowerCase().trim();
  if (!u) return 'un';
  if (/^(kg|quilos?|quilogramas?)$/.test(u)) return 'kg';
  if (/^(g|gr|gramas?)$/.test(u)) return 'g';
  if (/^(ml|mililitros?)$/.test(u)) return 'ml';
  if (/^(l|litros?)$/.test(u)) return 'L';
  if (/x[íi]c/.test(u)) return 'xícara';
  if (/colher.*sopa|cs\b/.test(u)) return 'colher (sopa)';
  if (/colher.*ch[áa]|cc\b/.test(u)) return 'colher (chá)';
  if (/colher/.test(u)) return 'colher';
  if (/lata/.test(u)) return 'lata';
  if (/caixa|cx/.test(u)) return 'caixa';
  if (/pacote|pct/.test(u)) return 'pacote';
  if (/dente/.test(u)) return 'dente';
  if (/fatia/.test(u)) return 'fatia';
  if (/pitada/.test(u)) return 'pitada';
  return 'un';
}

function interpretarQuantidadeInicial(str: string): number | null {
  const s = str.trim();
  if (MAPA_FRACOES[s] !== undefined) return MAPA_FRACOES[s];
  // Ex: "1 e 1/2" ou "1 1/2"
  const mMisto = s.match(/^(\d+)\s*(?:e\s*)?(1\/2|½|1\/4|¼|3\/4|¾|1\/3|⅓)$/);
  if (mMisto) {
    return Number(mMisto[1]) + (MAPA_FRACOES[mMisto[2]] || 0.5);
  }
  const num = Number(s.replace(',', '.'));
  return Number.isFinite(num) && num > 0 ? num : null;
}

export function parseTextoDocumentoParaReceita(
  textoBruto: string,
  nomeArquivo?: string
): ReceitaExtraidaDeDocumento {
  const limpo = String(textoBruto || '')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, ' ')
    .replace(/[<>]/g, '')
    .replace(/\r\n/g, '\n');

  const linhas = limpo
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter((l) => l.length >= 2);

  // 1. Detecta Título da Receita
  const CABECALHOS_GENERICOS =
    /^(receita|ingredientes?|modo\s+de\s+preparo|preparo|instru[cç][oõ]es|passo\s+a\s+passo|p[áa]gina\s*\d+|sum[áa]rio|ebook|apostila)$/i;

  let nome = '';
  for (const l of linhas.slice(0, 8)) {
    const semHash = l.replace(/^[#*\-•\d.)\s]+/, '').trim();
    if (
      semHash.length >= 4 &&
      semHash.length <= 90 &&
      !CABECALHOS_GENERICOS.test(semHash) &&
      !/^\d+\s*(g|kg|ml|l|x[íi]cara|colher)/i.test(semHash)
    ) {
      nome = semHash;
      break;
    }
  }

  if (!nome && nomeArquivo) {
    nome = nomeArquivo
      .replace(/\.[^.]+$/, '')
      .replace(/[_-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/\b\w/g, (c) => c.toUpperCase());
  }
  if (!nome) nome = 'Receita Importada de Documento';

  // 2. Detecta Tempo Total e Rendimento/Porções no texto
  let tempo_minutos = 25;
  const matchHoraMin = limpo.match(/(\d{1,2})\s*h(?:oras?)?\s*(?:e\s*)?(\d{1,2})?\s*(?:min)?/i);
  const matchMin = limpo.match(/(?:tempo|preparo|forno|cozimento)[^.\n]{0,25}?(\d{1,3})\s*min/i) ||
    limpo.match(/\b(\d{1,3})\s*minutos?\b/i);
  if (matchHoraMin && Number(matchHoraMin[1]) <= 12) {
    tempo_minutos = Number(matchHoraMin[1]) * 60 + Number(matchHoraMin[2] || 0);
  } else if (matchMin) {
    tempo_minutos = Math.min(600, Math.max(5, Number(matchMin[1])));
  }

  let rendimento_porcoes = 4;
  const matchPorcoes = limpo.match(
    /(?:rendimento|rende|por[cç][oõ]es|serve)\s*:?\s*(?:at[ée]\s*)?(\d{1,2})\b/i
  ) || limpo.match(/\b(\d{1,2})\s*(?:por[cç][oõ]es|pessoas)\b/i);
  if (matchPorcoes) {
    rendimento_porcoes = Math.min(50, Math.max(1, Number(matchPorcoes[1])));
  }

  // 3. Separa seções de Ingredientes e Modo de Preparo
  let secaoAtual: 'cabecalho' | 'ingredientes' | 'preparo' = 'cabecalho';
  const ingredientes: {
    nome_ingrediente: string;
    quantidade: number;
    unidade_medida: string;
  }[] = [];
  const passosBrutos: string[] = [];

  const REGEX_LINHA_INGREDIENTE =
    /^[-•*▪]?\s*((?:\d+\s*(?:e\s*)?)?(?:1\/2|1\/3|2\/3|1\/4|3\/4|½|⅓|⅔|¼|¾|\d+(?:[.,]\d+)?))\s*(kg|quilos?|g|gr|gramas?|ml|l|litros?|x[íi]caras?(?:\s+de\s+ch[áa])?|colher(?:es)?(?:\s*\(?de?\s*(?:sopa|ch[áa]|sobremesa)\)?)?|latas?|caixas?|caixinhas?|pacotes?|dentes?|fatias?|unidades?|un|pitadas?)?\s*(?:de\s+)?(.+)$/i;

  for (const linha of linhas) {
    if (linha === nome) continue;

    if (/^[-#*]*\s*ingredientes?\s*:?\s*$/i.test(linha)) {
      secaoAtual = 'ingredientes';
      continue;
    }
    if (
      /^[-#*]*\s*(modo\s+de\s+preparo|preparo|como\s+fazer|instru[cç][oõ]es|passo\s+a\s+passo)\s*:?\s*$/i.test(
        linha
      )
    ) {
      secaoAtual = 'preparo';
      continue;
    }

    // "sal / pimenta a gosto"
    if (
      secaoAtual !== 'preparo' &&
      linha.length <= 65 &&
      /\ba\s+gosto\b/i.test(linha)
    ) {
      const ingNome = linha
        .replace(/^[-•*▪]\s*/, '')
        .replace(/\ba\s+gosto\b/i, '')
        .trim();
      if (ingNome.length >= 2) {
        ingredientes.push({
          nome_ingrediente: ingNome.slice(0, 80),
          quantidade: 1,
          unidade_medida: 'pitada',
        });
        continue;
      }
    }

    const mIng = secaoAtual !== 'preparo' ? linha.match(REGEX_LINHA_INGREDIENTE) : null;
    // Evita confundir passo numerado longo ("1. Em uma panela grande aqueça o azeite...") com ingrediente
    const parecePassoNumerado =
      /^\d+[.)]\s+/.test(linha) &&
      (linha.length > 75 ||
        /\b(misture|adicione|coloque|leve|asse|cozinhe|bata|refogue|aque[cç]a|mexa|sirva|deixe|corte|tempere)\b/i.test(
          linha
        ));

    if (mIng && !parecePassoNumerado && linha.length <= 95) {
      const qtd = interpretarQuantidadeInicial(mIng[1]) || 1;
      const un = normalizarUnidadeCulinaria(mIng[2] || 'un');
      const nomeIng = mIng[3]
        .replace(/\s*\([^)]*\)\s*$/, '')
        .trim()
        .slice(0, 85);
      if (nomeIng.length >= 2) {
        ingredientes.push({
          nome_ingrediente: nomeIng,
          quantidade: Number(qtd.toFixed(2)),
          unidade_medida: un,
        });
        continue;
      }
    }

    if (
      secaoAtual === 'preparo' ||
      parecePassoNumerado ||
      (linha.length >= 18 && !/^(tempo|rendimento|por[cç][oõ]es|autor)\s*:/i.test(linha))
    ) {
      if (secaoAtual === 'ingredientes' && linha.length <= 50 && /^[-•*▪]/.test(linha)) {
        ingredientes.push({
          nome_ingrediente: linha.replace(/^[-•*▪]\s*/, '').trim(),
          quantidade: 1,
          unidade_medida: 'un',
        });
      } else {
        passosBrutos.push(linha.replace(/^\d+[.)-]\s*/, '').trim());
      }
    }
  }

  // Numera passos limpos para o Modo Cozinha Mãos Ocupadas
  const passosFinais =
    passosBrutos.length > 0
      ? passosBrutos.map((p, idx) => `${idx + 1}. ${p}`).join('\n')
      : '1. Separe e meça todos os ingredientes listados.\n2. Misture e prepare em fogo médio por 15 minutos até atingir o ponto ideal.';

  const ingsFinais =
    ingredientes.length > 0
      ? ingredientes.slice(0, 30)
      : [
          {
            nome_ingrediente: 'Ingrediente principal do documento',
            quantidade: 1,
            unidade_medida: 'un',
          },
        ];

  const primeiroIng = ingsFinais[0]?.nome_ingrediente || 'os ingredientes frescos';
  const dica_anti_desperdicio = `Priorize usar ${primeiroIng} que já esteja aberto na despensa ou próximo do vencimento antes de abrir uma nova embalagem.`;

  return {
    nome: nome.slice(0, 115),
    tempo_minutos,
    rendimento_porcoes,
    ingredientes: ingsFinais,
    modo_preparo: passosFinais.slice(0, 6500),
    dica_anti_desperdicio,
  };
}
