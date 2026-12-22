import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, loadEnv, type Plugin, type ViteDevServer, type PreviewServer } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import {
  classificarDescricaoProduto,
  parseTextoNotaFiscalSefaz,
  type ItemNotaProcessado,
} from './src/lib/notaFiscalParser';
import { parseTextoDocumentoParaReceita } from './src/lib/documentoReceitaParser';
import { parseComandoTextoEstoqueDeterministico } from './src/lib/comandoTextoEstoque';

/**
 * Escudo de Build: impede que qualquer chave secreta (service_role, sb_secret,
 * Stripe secret/webhook, Gemini API Key) seja empacotada no navegador via VITE_*.
 */
function vidaSecretLeakGuard(): Plugin {
  const PADROES_NOME_PROIBIDO = /(SERVICE_ROLE|SECRET|PRIVATE_KEY|GEMINI_API|OPENAI_API|STRIPE_WEBHOOK|DB_PASSWORD)/i;
  const PADROES_VALOR_SECRETO = /^(sb_secret_|sk_live_|sk_test_|rk_live_|rk_test_|whsec_|AIzaSy)/;

  return {
    name: 'vida-secret-leak-guard',
    config(_, { mode }) {
      const env = loadEnv(mode, process.cwd(), 'VITE_');
      for (const [chave, valor] of Object.entries(env)) {
        if (PADROES_NOME_PROIBIDO.test(chave) || PADROES_VALOR_SECRETO.test(valor.trim())) {
          throw new Error(
            `[SEGURANÇA APP VIDA] BLOQUEADO: A variável "${chave}" contém segredo de servidor e NUNCA pode ser exposta no front-end com prefixo VITE_!`
          );
        }
      }
    },
    transformIndexHtml(html, ctx) {
      if (!ctx.server) {
        const cspMeta = `<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self' https://accounts.google.com https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data: https://*.supabase.co https://*.googleusercontent.com; media-src 'self' blob: data:; connect-src 'self' https://*.supabase.co https://accounts.google.com https://challenges.cloudflare.com; frame-src https://accounts.google.com https://challenges.cloudflare.com; object-src 'none'; base-uri 'self'; form-action 'self';" />`;
        return html.replace('<head>', `<head>\n    ${cspMeta}`);
      }
      return html;
    },
  };
}

function extrairLinhasAlimentosOcr(textoOcr: string): ItemNotaProcessado[] {
  const IGNORAR =
    /(cnpj|cpf|consumidor|cupom|fiscal|documento|auxiliar|danfe|nfce|nfc-e|chave|acesso|consulta|sefaz|protocolo|autorizacao|tributo|imposto|ibpt|subtotal|total\s+r|troco|cartao|credito|debito|pix|dinheiro|endereco|logradouro|telefone|caixa|operador|serie|extrato|sat|qrcode|obrigado|volte\s+sempre|valor\s+aprox)/i;

  const linhas = String(textoOcr || '')
    .split(/\r?\n/)
    .map((l) => l.replace(/[^\p{L}\p{N}\s.,/-]/gu, ' ').replace(/\s+/g, ' ').trim())
    .filter((l) => l.length >= 3);

  const itens: ItemNotaProcessado[] = [];
  const vistos = new Map<string, ItemNotaProcessado>();

  for (const linha of linhas) {
    if (IGNORAR.test(linha)) continue;
    const letras = (linha.match(/\p{L}/gu) || []).length;
    if (letras < 3) continue;

    let qtd = 1;
    const matchQtd = linha.match(/Qtde\.?\s*:?\s*(\d+(?:[.,]\d+)?)/i);
    if (matchQtd) {
      const q = Number(matchQtd[1].replace(',', '.'));
      if (Number.isFinite(q) && q > 0 && q <= 500) qtd = q;
    }

    const precos = (linha.match(/\b\d{1,4},\d{2}\b/g) || []).map((v) =>
      Number(v.replace(',', '.'))
    );
    const valorTotal = precos.length > 0 ? precos[precos.length - 1] : 8.5;
    const valorUnit =
      precos.length > 1 ? precos[0] : Number((valorTotal / Math.max(1, qtd)).toFixed(2));

    const nomeBruto = linha
      .replace(/^\d{1,4}\s+/, '')
      .replace(/\b\d{8,14}\b/g, ' ')
      .replace(/\(?\s*C[óo]digo\s*:?\s*\d+\s*\)?/gi, ' ')
      .replace(/\b\d+[.,]\d{2}\b/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 90);

    if (nomeBruto.length >= 3 && (nomeBruto.match(/\p{L}/gu) || []).length >= 3) {
      const chave = nomeBruto.toUpperCase();
      const classif = classificarDescricaoProduto(nomeBruto);
      const existente = vistos.get(chave);
      if (existente) {
        existente.quantidade = Number((existente.quantidade + qtd).toFixed(3));
        existente.valor_total = Number((existente.valor_total + valorTotal).toFixed(2));
        existente.ocorrencias_consolidadas += 1;
      } else {
        const novo: ItemNotaProcessado = {
          codigo_loja: null,
          codigo_ean: null,
          descricao_original: nomeBruto,
          nome_limpo: classif.nome_limpo,
          ingrediente_base: classif.ingrediente_base,
          marca: classif.marca,
          categoria: classif.categoria,
          eh_alimento: classif.eh_alimento,
          quantidade: qtd,
          peso_volume_unitario: classif.peso_volume_unitario,
          unidade_medida: classif.unidade_medida,
          valor_unitario: valorUnit,
          valor_total: valorTotal,
          validade_estimada_dias: classif.validade_estimada_dias,
          ocorrencias_consolidadas: 1,
        };
        vistos.set(chave, novo);
        itens.push(novo);
      }
    }
    if (itens.length >= 45) break;
  }

  return itens;
}

/**
 * Normaliza qualquer MIME de áudio vindo de Android, iOS Safari, Chrome, Opera ou Firefox
 * (ex: "audio/mp4;codecs=mp4a.40.2", "audio/webm; codecs=opus") para o MIME base aceito pelo Gemini e Gateway.
 */
function normalizarMimeAudioServidor(mimeRaw: unknown): string {
  const base = String(mimeRaw || 'audio/wav')
    .split(';')[0]
    .trim()
    .toLowerCase();
  if (base === 'audio/wave' || base === 'audio/x-wav' || base === 'audio/wav') return 'audio/wav';
  if (base === 'audio/mp3' || base === 'audio/x-mpeg' || base === 'audio/mpeg') return 'audio/mpeg';
  if (base === 'audio/m4a' || base === 'audio/x-m4a' || base === 'audio/aac' || base === 'audio/mp4') {
    return 'audio/mp4';
  }
  if (base === 'audio/opus' || base === 'audio/ogg') return 'audio/ogg';
  if (base === 'audio/webm') return 'audio/webm';
  return 'audio/wav';
}

/**
 * Divide texto longo em frases curtas (<= 175 caracteres) e sintetiza áudio MP3 pt-BR real
 * no servidor com zero tokens de IA (funciona mesmo em PCs/celulares sem vozes SAPI instaladas).
 */
async function sintetizarTtsMp3PtBrZeroTokens(texto: string): Promise<string | null> {
  const limpo = texto.replace(/\s+/g, ' ').trim();
  if (!limpo) return null;

  const partesBrutas = limpo.match(/[^.!?;:\n]+[.!?;:\n]?/g) || [limpo];
  const fatias: string[] = [];

  for (const parte of partesBrutas) {
    const p = parte.trim();
    if (!p) continue;
    if (p.length <= 175) {
      if (fatias.length > 0 && (fatias[fatias.length - 1] + ' ' + p).length <= 175) {
        fatias[fatias.length - 1] = `${fatias[fatias.length - 1]} ${p}`;
      } else {
        fatias.push(p);
      }
    } else {
      const palavras = p.split(' ');
      let atual = '';
      for (const pal of palavras) {
        if ((atual + ' ' + pal).trim().length <= 175) {
          atual = (atual + ' ' + pal).trim();
        } else {
          if (atual) fatias.push(atual);
          atual = pal.slice(0, 175);
        }
      }
      if (atual) fatias.push(atual);
    }
  }

  const buffersMp3: Buffer[] = [];
  for (const fatia of fatias.slice(0, 18)) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 4500);
    try {
      const ttsUrl = `https://translate.google.com/translate_tts?ie=UTF-8&tl=pt-BR&client=tw-ob&q=${encodeURIComponent(
        fatia
      )}`;
      const resp = await fetch(ttsUrl, {
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      if (!resp.ok) return null;
      const arr = await resp.arrayBuffer();
      if (arr.byteLength < 100) return null;
      buffersMp3.push(Buffer.from(arr));
    } catch {
      clearTimeout(timer);
      return null;
    }
  }

  if (buffersMp3.length === 0) return null;
  return Buffer.concat(buffersMp3).toString('base64');
}

/**
 * Rotas Internas do Servidor (/api/n8n/voz, /api/n8n/transcrever, /api/n8n/tts, /api/n8n/nota-fiscal, /api/notas/importar):
 * Elimina erro de localhost:5678, CORS e Mixed Content (HTTPS -> HTTP) no celular!
 */
function vidaInternalN8nRoutes(mode: string): Plugin {
  const registrarRotas = (server: ViteDevServer | PreviewServer) => {
    const allEnv = loadEnv(mode, process.cwd(), '');
    const n8nVozTarget =
      allEnv.N8N_INTERNAL_VOZ_URL || 'http://127.0.0.1:5678/webhook/vida-voz';
    const n8nComandoTextoTarget =
      allEnv.N8N_INTERNAL_COMANDO_TEXTO_URL ||
      'http://127.0.0.1:5678/webhook/comando-texto-estoque';
    const n8nImportarNotaTarget =
      allEnv.N8N_INTERNAL_IMPORTAR_NOTA_URL ||
      allEnv.N8N_INTERNAL_NOTA_URL ||
      'http://127.0.0.1:5678/webhook/importar-nota';
    const n8nDocReceitaTarget =
      allEnv.N8N_INTERNAL_DOC_RECEITA_URL ||
      'http://127.0.0.1:5678/webhook/documento-receita';
    const n8nTtsTarget =
      allEnv.N8N_INTERNAL_TTS_URL || 'http://127.0.0.1:5678/webhook/vida-tts';
    const geminiApiKey = (allEnv.GEMINI_API_KEY || '').trim();
    const supabaseUrlAuth = (allEnv.SUPABASE_URL || allEnv.VITE_SUPABASE_URL || '').trim();
    const supabasePubKeyAuth = (
      allEnv.SUPABASE_ANON_KEY ||
      allEnv.VITE_SUPABASE_PUBLISHABLE_KEY ||
      ''
    ).trim();

    const validarAssinaturaOuTrial30Dias = async (
      authHeaderRaw: string | undefined
    ): Promise<{ ok: boolean; status: number; payload?: Record<string, unknown> }> => {
      if (!authHeaderRaw || !authHeaderRaw.startsWith('Bearer ')) {
        return {
          ok: false,
          status: 401,
          payload: {
            sucesso: false,
            codigo: 'NAO_AUTENTICADO',
            erro: 'Faça login na sua conta para usar os recursos do App VIDA.',
          },
        };
      }
      if (!supabaseUrlAuth || !supabasePubKeyAuth) {
        return { ok: true, status: 200 };
      }
      try {
        const r = await fetch(
          `${supabaseUrlAuth.replace(/\/+$/, '')}/rest/v1/perfis_usuarios?select=id,plano,assinatura_status,data_renovacao,trial_ends_at&limit=1`,
          {
            headers: {
              apikey: supabasePubKeyAuth,
              Authorization: authHeaderRaw,
            },
          }
        );
        if (!r.ok) {
          return {
            ok: false,
            status: 401,
            payload: {
              sucesso: false,
              codigo: 'SESSAO_INVALIDA',
              erro: 'Sessão expirada. Entre novamente na sua conta.',
            },
          };
        }
        const rows: any[] = await r.json().catch(() => []);
        const p = rows?.[0];
        if (!p) {
          return {
            ok: false,
            status: 402,
            payload: {
              sucesso: false,
              codigo: 'ASSINATURA_OBRIGATORIA',
              erro: 'Seu período gratuito de 1 mês (30 dias) no VIDA Pro expirou. Assine para continuar.',
            },
          };
        }
        const agoraMs = Date.now();
        const pagoAtivo =
          p.plano === 'pro' &&
          p.assinatura_status === 'ativo' &&
          (!p.data_renovacao || new Date(p.data_renovacao).getTime() > agoraMs);
        const trial30Ativo =
          Boolean(p.trial_ends_at) &&
          new Date(String(p.trial_ends_at)).getTime() > agoraMs &&
          p.assinatura_status !== 'cancelado' &&
          p.assinatura_status !== 'inadimplente';

        if (!pagoAtivo && !trial30Ativo) {
          return {
            ok: false,
            status: 402,
            payload: {
              sucesso: false,
              codigo: 'ASSINATURA_OBRIGATORIA',
              erro: 'Seu período gratuito de 1 mês (30 dias) no VIDA Pro expirou. Assine para continuar usando o aplicativo.',
            },
          };
        }
        return { ok: true, status: 200 };
      } catch {
        return { ok: true, status: 200 };
      }
    };

    server.middlewares.use(async (req, res, next) => {
      const url = req.url?.split('?')[0] || '';

      // Rota local de teste (lê apenas local-test-data/nota-teste.local.json bloqueado no .gitignore!)
      if (url === '/api/notas/teste-local' && req.method === 'GET') {
        const localFixturePath = path.join(
          process.cwd(),
          'local-test-data',
          'nota-teste.local.json'
        );
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        if (!fs.existsSync(localFixturePath)) {
          res.statusCode = 404;
          res.end(
            JSON.stringify({
              sucesso: false,
              disponivel: false,
              erro: 'Arquivo local de teste não presente neste ambiente.',
            })
          );
          return;
        }
        const rawJson = JSON.parse(fs.readFileSync(localFixturePath, 'utf8'));
        const nota = parseTextoNotaFiscalSefaz(String(rawJson.texto_pdf_anonimizado || ''));
        res.statusCode = 200;
        res.end(
          JSON.stringify({
            sucesso: true,
            disponivel: true,
            origem_extracao: 'fixture_local_gitignored',
            nota,
          })
        );
        return;
      }

      if (
        url !== '/api/n8n/voz' &&
        url !== '/api/estoque/comando-texto' &&
        url !== '/api/n8n/tts' &&
        url !== '/api/n8n/nota-fiscal' &&
        url !== '/api/notas/importar' &&
        url !== '/api/receitas/importar-documento'
      ) {
        return next();
      }

      if (req.method === 'OPTIONS') {
        res.statusCode = 204;
        res.end();
        return;
      }

      if (req.method !== 'POST') {
        res.statusCode = 405;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ sucesso: false, erro: 'Método não permitido.' }));
        return;
      }

      const chunks: Buffer[] = [];
      let totalBytes = 0;
      for await (const chunk of req) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        totalBytes += buf.length;
        if (totalBytes > 10 * 1024 * 1024) {
          res.statusCode = 413;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(JSON.stringify({ sucesso: false, erro: 'Arquivo acima de 10 MB.' }));
          return;
        }
        chunks.push(buf);
      }

      const rawBody = Buffer.concat(chunks).toString('utf8');
      let parsed: Record<string, any> = {};
      try {
        parsed = JSON.parse(rawBody || '{}');
      } catch {
        res.statusCode = 400;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ sucesso: false, erro: 'JSON inválido.' }));
        return;
      }

      const forwardHeaders: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (typeof req.headers.authorization === 'string') {
        forwardHeaders['Authorization'] = req.headers.authorization;
      }

      const validacaoAcesso = await validarAssinaturaOuTrial30Dias(req.headers.authorization);
      if (!validacaoAcesso.ok) {
        res.statusCode = validacaoAcesso.status;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify(validacaoAcesso.payload));
        return;
      }

      // ==================== ROTA 1: /api/n8n/voz (45s timeout + MIME limpo) ====================
      if (url === '/api/n8n/voz') {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        const payloadVoz = {
          ...parsed,
          mime_type: normalizarMimeAudioServidor(parsed.mime_type),
        };

        try {
          const ctrl = new AbortController();
          const t = setTimeout(() => ctrl.abort(), 45000);
          const upstream = await fetch(n8nVozTarget, {
            method: 'POST',
            headers: forwardHeaders,
            body: JSON.stringify(payloadVoz),
            signal: ctrl.signal,
          });
          clearTimeout(t);
          const text = await upstream.text();

          if (upstream.ok && !text.trim()) {
            res.statusCode = 200;
            res.end(
              JSON.stringify({
                sucesso: false,
                audio_inaudivel: true,
                mensagem:
                  'Não ouvimos ingredientes ou instruções audíveis na gravação. Verifique se o microfone não está mutado e fale mais perto.',
              })
            );
            return;
          }

          res.statusCode = upstream.status;
          res.end(
            text.trim() ||
              JSON.stringify({
                sucesso: false,
                mensagem: 'Não foi possível processar o áudio no servidor de voz.',
              })
          );
          return;
        } catch {
          res.statusCode = 503;
          res.end(
            JSON.stringify({
              sucesso: false,
              n8n_offline: true,
              mensagem: 'Servidor n8n local offline ou tempo limite excedido; ativando modo híbrido.',
            })
          );
          return;
        }
      }

      // ==================== ROTA: /api/estoque/comando-texto (Zero Áudio • Parser JS -> Fallback Gemini Texto Curto) ====================
      if (url === '/api/estoque/comando-texto') {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        const texto = String(parsed.texto || '')
          .replace(/[<>]/g, ' ')
          .trim()
          .slice(0, 600);
        if (!texto) {
          res.statusCode = 400;
          res.end(JSON.stringify({ sucesso: false, erro: 'Texto vazio.' }));
          return;
        }

        const det = parseComandoTextoEstoqueDeterministico(texto);
        if (det.trechos_ambiguos.length === 0 && det.acoes.length > 0) {
          res.statusCode = 200;
          res.end(
            JSON.stringify({
              sucesso: true,
              origem: 'parser_js_zero_tokens',
              acoes: det.acoes,
            })
          );
          return;
        }

        // Tenta n8n workflow-comando-texto-estoque se ativo
        try {
          const ctrl = new AbortController();
          const t = setTimeout(() => ctrl.abort(), 6000);
          const up = await fetch(n8nComandoTextoTarget, {
            method: 'POST',
            headers: forwardHeaders,
            body: JSON.stringify({
              user_id: parsed.user_id,
              texto: det.trechos_ambiguos.join(' e ') || texto,
              nomes_estoque_atual: Array.isArray(parsed.nomes_estoque_atual)
                ? parsed.nomes_estoque_atual.slice(0, 40)
                : [],
            }),
            signal: ctrl.signal,
          });
          clearTimeout(t);
          if (up.ok) {
            const dj: any = await up.json().catch(() => null);
            if (Array.isArray(dj?.acoes)) {
              res.statusCode = 200;
              res.end(
                JSON.stringify({
                  sucesso: true,
                  origem: 'n8n_comando_texto_estoque',
                  acoes: [...det.acoes, ...dj.acoes],
                })
              );
              return;
            }
          }
        } catch {}

        // Fallback Gemini Flash (somente texto curto + JSON estrito) se GEMINI_API_KEY estiver configurada
        if (geminiApiKey) {
          try {
            const nomesAtuais = Array.isArray(parsed.nomes_estoque_atual)
              ? parsed.nomes_estoque_atual.slice(0, 40).join(', ')
              : '';
            const gResp = await fetch(
              `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(
                geminiApiKey
              )}`,
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  contents: [
                    {
                      parts: [
                        {
                          text: `Converta este comando de despensa em JSON estrito {"acoes":[{"tipo":"COMPRAR|EM_USO|PARCIAL|ACABOU","produto_nome":"string","quantidade_unidades":1,"peso_volume_unitario":null,"unidade_medida":"un","gramas_consumidas_parcial":null,"calorias_estimadas_kcal":0,"proteinas_estimadas_g":0,"trecho_original":"string"}]}. Estoque atual: [${nomesAtuais}]. Comando: "${
                            det.trechos_ambiguos.join(' e ') || texto
                          }"`,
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
                res.statusCode = 200;
                res.end(
                  JSON.stringify({
                    sucesso: true,
                    origem: 'gemini_flash_texto_curto',
                    acoes: [...det.acoes, ...ext.acoes],
                  })
                );
                return;
              }
            }
          } catch {}
        }

        res.statusCode = 200;
        res.end(
          JSON.stringify({
            sucesso: det.acoes.length > 0,
            origem: 'parser_js_zero_tokens',
            acoes: det.acoes,
          })
        );
        return;
      }

      // ==================== ROTA TTS ZERO-TOKENS: /api/n8n/tts ====================
      if (url === '/api/n8n/tts') {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        const textoLimpo = String(parsed.texto || '')
          .replace(/[<>]/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 2500);

        if (!textoLimpo) {
          res.statusCode = 400;
          res.end(JSON.stringify({ sucesso: false, erro: 'Texto vazio para narração.' }));
          return;
        }

        const velocidade = Math.min(1.5, Math.max(0.7, Number(parsed.velocidade || 1)));

        // 1. Tenta container Piper/n8n local se o usuário tiver ativado o workflow 07
        try {
          const ctrl = new AbortController();
          const t = setTimeout(() => ctrl.abort(), 1200);
          const upstream = await fetch(n8nTtsTarget, {
            method: 'POST',
            headers: forwardHeaders,
            body: JSON.stringify({
              texto: textoLimpo,
              velocidade,
              idioma: 'pt-BR',
            }),
            signal: ctrl.signal,
          });
          clearTimeout(t);

          if (upstream.ok) {
            const ct = (upstream.headers.get('content-type') || '').toLowerCase();
            if (ct.startsWith('audio/')) {
              const arr = await upstream.arrayBuffer();
              if (arr.byteLength > 100) {
                res.statusCode = 200;
                res.end(
                  JSON.stringify({
                    sucesso: true,
                    origem: 'n8n_tts_open_source',
                    mime_type: ct.split(';')[0],
                    audio_base64: Buffer.from(arr).toString('base64'),
                  })
                );
                return;
              }
            } else {
              const jsonTts: any = await upstream.json().catch(() => null);
              if (jsonTts?.audio_base64 && String(jsonTts.audio_base64).length > 80) {
                res.statusCode = 200;
                res.end(
                  JSON.stringify({
                    sucesso: true,
                    origem: 'n8n_tts_open_source',
                    mime_type: jsonTts.mime_type || 'audio/mpeg',
                    audio_base64: jsonTts.audio_base64,
                  })
                );
                return;
              }
            }
          }
        } catch {}

        // 2. Síntese MP3 pt-BR real no servidor (Zero Tokens, funciona mesmo sem vozes SAPI no Windows/celular!)
        const mp3Base64 = await sintetizarTtsMp3PtBrZeroTokens(textoLimpo);
        if (mp3Base64) {
          res.statusCode = 200;
          res.end(
            JSON.stringify({
              sucesso: true,
              origem: 'servidor_tts_pt_br_zero_tokens',
              mime_type: 'audio/mpeg',
              audio_base64: mp3Base64,
            })
          );
          return;
        }

        // 3. Último fallback offline: Web Speech API do navegador
        res.statusCode = 200;
        res.end(
          JSON.stringify({
            sucesso: false,
            usar_fallback_nativo: true,
            origem: 'web_speech_pt_br_zero_tokens',
          })
        );
        return;
      }

      // ==================== ROTA: /api/receitas/importar-documento ====================
      if (url === '/api/receitas/importar-documento') {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        const formato = String(parsed.formato || 'texto');
        const nomeArq = String(parsed.nome_arquivo || 'Receita');
        const arqB64 = typeof parsed.arquivo_base64 === 'string' ? parsed.arquivo_base64 : '';
        let textoExtraido = typeof parsed.texto_puro === 'string' ? parsed.texto_puro : '';

        try {
          if (formato === 'pdf' && arqB64) {
            const { extractText, getDocumentProxy } = await import('unpdf');
            const bytes = new Uint8Array(Buffer.from(arqB64, 'base64'));
            const pdfDoc = await getDocumentProxy(bytes);
            const { text } = await extractText(pdfDoc, { mergePages: false });
            textoExtraido = Array.isArray(text) ? text.join('\n') : String(text || '');
          } else if (formato === 'docx' && arqB64) {
            const mammothMod: any = await import('mammoth');
            const extractRawText =
              mammothMod.extractRawText || mammothMod.default?.extractRawText;
            const buf = Buffer.from(arqB64, 'base64');
            const out = await extractRawText({ buffer: buf });
            textoExtraido = String(out?.value || '');
          } else if (formato === 'texto' && textoExtraido) {
            // Remove tags HTML se o usuário enviou .html
            textoExtraido = textoExtraido
              .replace(/<script[\s\S]*?<\/script>/gi, ' ')
              .replace(/<style[\s\S]*?<\/style>/gi, ' ')
              .replace(/<\/(p|div|li|h[1-6]|tr|br)>/gi, '\n')
              .replace(/<[^>]+>/g, ' ');
          } else if (formato === 'imagem' && arqB64 && !geminiApiKey) {
            const tesseractMod: any = await import('tesseract.js');
            const createWorker =
              tesseractMod.createWorker || tesseractMod.default?.createWorker;
            if (createWorker) {
              const worker = await createWorker('por');
              const {
                data: { text },
              } = await worker.recognize(Buffer.from(arqB64, 'base64'));
              await worker.terminate();
              textoExtraido = String(text || '');
            }
          }
        } catch (err: any) {
          res.statusCode = 422;
          res.end(
            JSON.stringify({
              sucesso: false,
              erro: 'Não foi possível ler o conteúdo deste documento.',
              detalhe: String(err?.message || ''),
            })
          );
          return;
        }

        // 1. Tenta enviar ao workflow n8n POST /webhook/documento-receita se ativo
        try {
          const ctrl = new AbortController();
          const t = setTimeout(() => ctrl.abort(), 6000);
          const up = await fetch(n8nDocReceitaTarget, {
            method: 'POST',
            headers: forwardHeaders,
            body: JSON.stringify({ ...parsed, texto_extraido: textoExtraido }),
            signal: ctrl.signal,
          });
          clearTimeout(t);
          if (up.ok) {
            const d = await up.json().catch(() => null);
            if (d?.sucesso && d?.receita?.nome) {
              res.statusCode = 200;
              res.end(JSON.stringify(d));
              return;
            }
          }
        } catch {}

        // 2. Se GEMINI_API_KEY estiver configurada localmente no servidor, estrutura via Gemini Flash
        if (geminiApiKey && (textoExtraido.trim().length > 10 || (formato === 'imagem' && arqB64))) {
          try {
            const parts: any[] = [
              {
                text: 'Transforme este documento em uma receita culinária em português (JSON estrito): {"nome":"string","tempo_minutos":25,"rendimento_porcoes":4,"ingredientes":[{"nome_ingrediente":"string","quantidade":1,"unidade_medida":"g|kg|ml|L|un|xícara|colher (sopa)|pitada"}],"modo_preparo":"1. ...\\n2. ...","dica_anti_desperdicio":"string"}',
              },
            ];
            if (textoExtraido.trim()) parts.push({ text: textoExtraido.slice(0, 20000) });
            if (formato === 'imagem' && arqB64) {
              parts.push({
                inlineData: { mimeType: parsed.mime_type || 'image/jpeg', data: arqB64 },
              });
            }
            const gResp = await fetch(
              `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(
                geminiApiKey
              )}`,
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  contents: [{ parts }],
                  generationConfig: { temperature: 0.15, responseMimeType: 'application/json' },
                }),
              }
            );
            if (gResp.ok) {
              const gj: any = await gResp.json();
              const rec = JSON.parse(gj?.candidates?.[0]?.content?.parts?.[0]?.text || '{}');
              if (rec?.nome && Array.isArray(rec?.ingredientes)) {
                res.statusCode = 200;
                res.end(
                  JSON.stringify({
                    sucesso: true,
                    origem: 'gemini_flash_server',
                    receita: rec,
                  })
                );
                return;
              }
            }
          } catch {}
        }

        // 3. Parser Culinário Determinístico Zero-Tokens (instantâneo!)
        const receita = parseTextoDocumentoParaReceita(textoExtraido, nomeArq);
        res.statusCode = 200;
        res.end(
          JSON.stringify({
            sucesso: true,
            origem: 'parser_culinario_zero_tokens',
            receita,
          })
        );
        return;
      }

      // ==================== ROTA UNIFICADA: /api/notas/importar ====================
      res.setHeader('Content-Type', 'application/json; charset=utf-8');

      // 1. Tenta enviar primeiro ao webhook n8n POST /webhook/importar-nota se estiver ativo
      try {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 5000);
        const upstream = await fetch(n8nImportarNotaTarget, {
          method: 'POST',
          headers: forwardHeaders,
          body: rawBody,
          signal: ctrl.signal,
        });
        clearTimeout(t);
        if (upstream.ok) {
          const data = await upstream.json().catch(() => null);
          if (data && (data.nota || Array.isArray(data.itens) || data.duplicada)) {
            res.statusCode = 200;
            res.end(JSON.stringify({ ...data, origem_extracao: 'n8n_importar_nota' }));
            return;
          }
        }
      } catch {
        // n8n local não iniciado -> processa com parser determinístico / unpdf / OCR local
      }

      // 2A. Entrada: PDF da Consulta Pública da SEFAZ (Extração de Texto Puro -> Zero OCR / Zero IA!)
      if (typeof parsed.pdf_base64 === 'string' && parsed.pdf_base64.length > 20) {
        try {
          const { extractText, getDocumentProxy } = await import('unpdf');
          const bytes = new Uint8Array(Buffer.from(parsed.pdf_base64, 'base64'));
          const pdfDoc = await getDocumentProxy(bytes);
          const { text } = await extractText(pdfDoc, { mergePages: false });
          const textoCompleto = Array.isArray(text) ? text.join('\n') : String(text || '');
          const nota = parseTextoNotaFiscalSefaz(textoCompleto);
          res.statusCode = 200;
          res.end(
            JSON.stringify({
              sucesso: true,
              origem_extracao: 'pdf_texto_puro_zero_tokens',
              nota,
            })
          );
          return;
        } catch (err: any) {
          res.statusCode = 422;
          res.end(
            JSON.stringify({
              sucesso: false,
              erro: 'Não foi possível extrair a camada de texto deste PDF.',
              detalhe: String(err?.message || ''),
            })
          );
          return;
        }
      }

      // 2B. Entrada: Texto colado da DANFE NFC-e
      if (typeof parsed.texto_nota === 'string' && parsed.texto_nota.trim().length > 20) {
        const nota = parseTextoNotaFiscalSefaz(parsed.texto_nota);
        res.statusCode = 200;
        res.end(
          JSON.stringify({
            sucesso: true,
            origem_extracao: 'texto_sefaz_zero_tokens',
            nota,
          })
        );
        return;
      }

      // 2C. Entrada: URL de QR Code ou Chave de 44 dígitos
      // Regra ética e técnica: NUNCA tenta burlar CAPTCHA da SEFAZ! Se o portal exigir CAPTCHA ou
      // estiver em contingência, retorna imediatamente status 'captcha_ou_contingencia' para o Card Apple 1-Toque.
      const qrInput = String(parsed.qr_url || parsed.qr_detectado || '').trim();
      if (qrInput && !parsed.imagem_base64) {
        const match44 = qrInput.replace(/\s+/g, '').match(/\d{44}/);
        const chave44 = match44 ? match44[0] : null;
        const urlConsulta = /^https?:\/\//i.test(qrInput)
          ? qrInput
          : chave44 && chave44.startsWith('42')
          ? `https://sat.sef.sc.gov.br/nfce/consulta`
          : `https://www.nfce.fazenda.sp.gov.br/NFCeConsultaPublica`;

        if (/^https?:\/\//i.test(qrInput)) {
          try {
            const ctrl = new AbortController();
            const t = setTimeout(() => ctrl.abort(), 4500);
            const respQr = await fetch(qrInput, {
              method: 'GET',
              headers: { Accept: 'text/html' },
              signal: ctrl.signal,
            });
            clearTimeout(t);
            if (respQr.ok) {
              const html = await respQr.text();
              const exigeCaptcha =
                /(g-recaptcha|h-captcha|cf-turnstile|captcha|desafio|nao\s+sou\s+um\s+robo)/i.test(
                  html
                );
              if (!exigeCaptcha) {
                const textoHtml = html
                  .replace(/<script[\s\S]*?<\/script>/gi, ' ')
                  .replace(/<style[\s\S]*?<\/style>/gi, ' ')
                  .replace(/<br\s*\/?>/gi, '\n')
                  .replace(/<\/(tr|div|p|li|td)>/gi, '\n')
                  .replace(/<[^>]+>/g, ' ');
                const notaHtml = parseTextoNotaFiscalSefaz(textoHtml);
                if (notaHtml.itens.length > 0) {
                  res.statusCode = 200;
                  res.end(
                    JSON.stringify({
                      sucesso: true,
                      origem_extracao: 'sefaz_direto_sem_captcha',
                      nota: notaHtml,
                    })
                  );
                  return;
                }
              }
            }
          } catch {
            // portal estadual bloqueou ou offline -> aciona card Apple Zero-Atrito
          }
        }

        res.statusCode = 200;
        res.end(
          JSON.stringify({
            sucesso: true,
            requer_acao_rapida: true,
            motivo: 'captcha_ou_contingencia',
            chave_acesso: chave44,
            url_consulta: urlConsulta,
          })
        );
        return;
      }

      // 2D. Entrada: Foto do Papel em Alta Largura (1500px JPEG 0.78)
      const imgB64 = typeof parsed.imagem_base64 === 'string' ? parsed.imagem_base64 : '';
      const mimeType =
        typeof parsed.mime_type === 'string' ? parsed.mime_type : 'image/jpeg';

      if (imgB64 && geminiApiKey) {
        try {
          const gemResp = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(
              geminiApiKey
            )}`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                contents: [
                  {
                    parts: [
                      {
                        text: 'Extraia os itens deste cupom fiscal brasileiro (IGNORANDO CPF, nome e endereço do consumidor) em JSON estrito: {"estabelecimento_nome":"string","valor_descontos":0,"itens":[{"codigo_loja":"string|null","descricao_original":"string","quantidade":1,"valor_unitario":0,"valor_total":0}]}',
                      },
                      { inlineData: { mimeType, data: imgB64 } },
                    ],
                  },
                ],
                generationConfig: {
                  temperature: 0.1,
                  responseMimeType: 'application/json',
                },
              }),
            }
          );
          if (gemResp.ok) {
            const gemJson: any = await gemResp.json();
            const txt = gemJson?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
            const ext = JSON.parse(txt);
            if (Array.isArray(ext?.itens) && ext.itens.length > 0) {
              const itensProc: ItemNotaProcessado[] = ext.itens.map((it: any) => {
                const desc = String(it.descricao_original || it.nome || 'Produto');
                const cl = classificarDescricaoProduto(desc);
                const q = Number(it.quantidade || 1);
                const vt = Number(it.valor_total || Number(it.valor_unitario || 0) * q || 0);
                const vu = Number(it.valor_unitario || (q > 0 ? vt / q : vt));
                return {
                  codigo_loja: it.codigo_loja ? String(it.codigo_loja) : null,
                  codigo_ean: null,
                  descricao_original: desc,
                  nome_limpo: cl.nome_limpo,
                  ingrediente_base: cl.ingrediente_base,
                  marca: cl.marca,
                  categoria: cl.categoria,
                  eh_alimento: cl.eh_alimento,
                  quantidade: q,
                  peso_volume_unitario: cl.peso_volume_unitario,
                  unidade_medida: cl.unidade_medida,
                  valor_unitario: Number(vu.toFixed(2)),
                  valor_total: Number(vt.toFixed(2)),
                  validade_estimada_dias: cl.validade_estimada_dias,
                  ocorrencias_consolidadas: 1,
                };
              });
              const bruto = Number(
                itensProc.reduce((acc, i) => acc + i.valor_total, 0).toFixed(2)
              );
              const descVal = Number(ext.valor_descontos || 0);
              const alim = Number(
                itensProc
                  .filter((i) => i.eh_alimento)
                  .reduce((acc, i) => acc + i.valor_total, 0)
                  .toFixed(2)
              );
              res.statusCode = 200;
              res.end(
                JSON.stringify({
                  sucesso: true,
                  origem_extracao: 'gemini_vision_server',
                  nota: {
                    chave_acesso: null,
                    estabelecimento_nome: String(ext.estabelecimento_nome || 'Supermercado'),
                    estabelecimento_cnpj: null,
                    data_compra_iso: new Date().toISOString(),
                    emitida_contingencia: false,
                    qtd_linhas_originais: itensProc.length,
                    qtd_itens_consolidados: itensProc.length,
                    valor_bruto: bruto,
                    valor_descontos: descVal,
                    valor_pago: Number(Math.max(0, bruto - descVal).toFixed(2)),
                    valor_alimentos: alim,
                    valor_nao_alimentos: Number((bruto - alim).toFixed(2)),
                    dados_consumidor_descartados_lgpd: true,
                    itens: itensProc,
                  },
                })
              );
              return;
            }
          }
        } catch {}
      }

      if (imgB64) {
        try {
          const tesseractMod: any = await import('tesseract.js');
          const createWorker =
            tesseractMod.createWorker || tesseractMod.default?.createWorker;
          if (createWorker) {
            const worker = await createWorker('por');
            const imgBuffer = Buffer.from(imgB64, 'base64');
            const {
              data: { text },
            } = await worker.recognize(imgBuffer);
            await worker.terminate();

            const notaPadrao = parseTextoNotaFiscalSefaz(text || '');
            if (notaPadrao.itens.length > 0) {
              res.statusCode = 200;
              res.end(
                JSON.stringify({
                  sucesso: true,
                  origem_extracao: 'ocr_sefaz_estruturado',
                  nota: notaPadrao,
                })
              );
              return;
            }

            const itensOcr = extrairLinhasAlimentosOcr(text || '');
            const bruto = Number(
              itensOcr.reduce((acc, i) => acc + i.valor_total, 0).toFixed(2)
            );
            const alim = Number(
              itensOcr
                .filter((i) => i.eh_alimento)
                .reduce((acc, i) => acc + i.valor_total, 0)
                .toFixed(2)
            );
            res.statusCode = 200;
            res.end(
              JSON.stringify({
                sucesso: true,
                origem_extracao: 'ocr_local_zero_tokens',
                nota: {
                  chave_acesso: notaPadrao.chave_acesso,
                  estabelecimento_nome: notaPadrao.estabelecimento_nome,
                  estabelecimento_cnpj: notaPadrao.estabelecimento_cnpj,
                  data_compra_iso: notaPadrao.data_compra_iso,
                  emitida_contingencia: notaPadrao.emitida_contingencia,
                  qtd_linhas_originais: itensOcr.length,
                  qtd_itens_consolidados: itensOcr.length,
                  valor_bruto: bruto,
                  valor_descontos: 0,
                  valor_pago: bruto,
                  valor_alimentos: alim,
                  valor_nao_alimentos: Number((bruto - alim).toFixed(2)),
                  dados_consumidor_descartados_lgpd: true,
                  itens: itensOcr,
                },
              })
            );
            return;
          }
        } catch {}
      }

      res.statusCode = 200;
      res.end(
        JSON.stringify({
          sucesso: true,
          origem_extracao: 'revisao_assistida',
          itens: [],
        })
      );
    });
  };

  return {
    name: 'vida-internal-n8n-routes',
    configureServer(server) {
      registrarRotas(server);
    },
    configurePreviewServer(server) {
      registrarRotas(server);
    },
  };
}

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy':
    'camera=(self), microphone=(self), geolocation=(), payment=(), usb=(), accelerometer=()',
};

export default defineConfig(({ mode }) => ({
  plugins: [vidaSecretLeakGuard(), vidaInternalN8nRoutes(mode), react(), tailwindcss()],
  build: {
    sourcemap: false,
  },
  server: {
    port: 3000,
    host: true,
    allowedHosts: ['.trycloudflare.com', 'localhost', '127.0.0.1'],
    headers: SECURITY_HEADERS,
  },
  preview: {
    port: 3000,
    host: true,
    allowedHosts: ['.trycloudflare.com', 'localhost', '127.0.0.1'],
    headers: SECURITY_HEADERS,
  },
}));
