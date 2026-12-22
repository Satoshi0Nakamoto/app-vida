import { parseComandoTextoEstoqueDeterministico } from '../../src/lib/comandoTextoEstoque';

async function verificarAcessoAtivoRequest(authHeader: string | undefined): Promise<{
  autorizado: boolean;
  statusHttp: number;
  codigo?: string;
  erro?: string;
}> {
  const supabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
  const supabasePubKey = (
    process.env.SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    ''
  ).trim();

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return {
      autorizado: false,
      statusHttp: 401,
      codigo: 'NAO_AUTENTICADO',
      erro: 'Autenticação obrigatória para usar o App VIDA.',
    };
  }

  if (!supabaseUrl || !supabasePubKey) {
    return {
      autorizado: false,
      statusHttp: 503,
      erro: 'Configuração de autenticação do servidor indisponível.',
    };
  }

  try {
    const resp = await fetch(
      `${supabaseUrl.replace(/\/+$/, '')}/rest/v1/perfis_usuarios?select=id,plano,assinatura_status,data_renovacao,trial_ends_at&limit=1`,
      {
        headers: {
          apikey: supabasePubKey,
          Authorization: authHeader,
        },
      }
    );

    if (!resp.ok) {
      return {
        autorizado: false,
        statusHttp: 401,
        codigo: 'SESSAO_INVALIDA',
        erro: 'Sessão inválida ou expirada. Faça login novamente.',
      };
    }

    const rows: any[] = await resp.json().catch(() => []);
    const perfil = rows?.[0];
    if (!perfil) {
      return {
        autorizado: false,
        statusHttp: 403,
        codigo: 'ASSINATURA_OBRIGATORIA',
        erro: 'Perfil não encontrado ou sem acesso ativo.',
      };
    }

    const agoraMs = Date.now();
    const assinaturaPagaAtiva =
      perfil.plano === 'pro' &&
      perfil.assinatura_status === 'ativo' &&
      (!perfil.data_renovacao || new Date(perfil.data_renovacao).getTime() > agoraMs);

    const trial30DiasVigente =
      Boolean(perfil.trial_ends_at) &&
      new Date(String(perfil.trial_ends_at)).getTime() > agoraMs &&
      perfil.assinatura_status !== 'cancelado' &&
      perfil.assinatura_status !== 'inadimplente';

    if (!assinaturaPagaAtiva && !trial30DiasVigente) {
      return {
        autorizado: false,
        statusHttp: 402,
        codigo: 'ASSINATURA_OBRIGATORIA',
        erro: 'Seu período gratuito de 1 mês (30 dias) no VIDA Pro expirou. Assine para continuar usando o aplicativo.',
      };
    }

    return { autorizado: true, statusHttp: 200 };
  } catch {
    return {
      autorizado: false,
      statusHttp: 503,
      erro: 'Falha temporária ao validar assinatura.',
    };
  }
}

export default async function handler(req: any, res: any) {
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  if (req.method !== 'POST') {
    res.status(405).json({ sucesso: false, erro: 'Método não permitido.' });
    return;
  }

  const authCheck = await verificarAcessoAtivoRequest(
    req.headers?.authorization || req.headers?.Authorization
  );
  if (!authCheck.autorizado) {
    res.status(authCheck.statusHttp).json({
      sucesso: false,
      codigo: authCheck.codigo,
      erro: authCheck.erro,
    });
    return;
  }

  const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
  const texto = String(body.texto || '')
    .replace(/[<>]/g, ' ')
    .trim()
    .slice(0, 600);

  if (!texto) {
    res.status(400).json({ sucesso: false, erro: 'Texto vazio.' });
    return;
  }

  // 1. Parser Determinístico Zero-Tokens (resolve frases claras e compostas sem gastar IA!)
  const det = parseComandoTextoEstoqueDeterministico(texto);
  if (det.trechos_ambiguos.length === 0 && det.acoes.length > 0) {
    res.status(200).json({
      sucesso: true,
      origem: 'parser_js_zero_tokens',
      acoes: det.acoes,
    });
    return;
  }

  // 2. Fallback Econômico Gemini Flash (somente texto curto + nomes do estoque atual em JSON estrito)
  const geminiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (geminiKey) {
    try {
      const nomesAtuais = Array.isArray(body.nomes_estoque_atual)
        ? body.nomes_estoque_atual.slice(0, 40).join(', ')
        : '';
      const trechoAlvo = det.trechos_ambiguos.join(' e ') || texto;

      const gResp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(
          geminiKey
        )}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [
              {
                parts: [
                  {
                    text: `Converta este comando de despensa em JSON estrito {"acoes":[{"tipo":"COMPRAR|EM_USO|PARCIAL|ACABOU|CONGELAR","produto_nome":"string","quantidade_unidades":1,"peso_volume_unitario":null,"unidade_medida":"un","gramas_consumidas_parcial":null,"calorias_estimadas_kcal":0,"proteinas_estimadas_g":0,"trecho_original":"string"}]}. Estoque atual: [${nomesAtuais}]. Comando: "${trechoAlvo}"`,
                  },
                ],
              },
            ],
            generationConfig: { temperature: 0.1, responseMimeType: 'application/json' },
          }),
        }
      );

      if (gResp.ok) {
        const gj: any = await gResp.json();
        const ext = JSON.parse(gj?.candidates?.[0]?.content?.parts?.[0]?.text || '{}');
        if (Array.isArray(ext?.acoes)) {
          res.status(200).json({
            sucesso: true,
            origem: 'gemini_flash_texto_curto',
            acoes: [...det.acoes, ...ext.acoes],
          });
          return;
        }
      }
    } catch {
      // retorna resultado determinístico abaixo
    }
  }

  res.status(200).json({
    sucesso: det.acoes.length > 0,
    origem: 'parser_js_zero_tokens',
    acoes: det.acoes,
  });
}
