import { createClient } from '@supabase/supabase-js';
import {
  encontrarItemEstoquePorNome,
  parseComandoTextoEstoqueDeterministico,
} from '../../src/lib/comandoTextoEstoque';
import { parseTextoNotaFiscalSefaz } from '../../src/lib/notaFiscalParser';
import {
  detectarPerguntaModoPrateleira,
  formatarMoedaBRL,
  montarRespostaModoPrateleira,
  somarDiasNaValidadeISO,
  sugerirLocalArmazenamentoAutomatico,
} from '../../src/lib/vidaUtils';
import type {
  EstoqueItem,
  NotaFiscalItemRegistro,
  NotaFiscalRegistro,
} from '../../src/types/vida';

const MENU_PRINCIPAL_INLINE = {
  inline_keyboard: [
    [
      { text: '📦 Minha Despensa', callback_data: 'menu:estoque' },
      { text: '🛒 Em Falta', callback_data: 'menu:falta' },
    ],
    [
      { text: '📊 Gastos do Mês', callback_data: 'menu:gastos' },
      { text: '💪 Macros de Hoje', callback_data: 'menu:hoje' },
    ],
  ],
};

async function tgCall(token: string, metodo: string, payload: Record<string, unknown>) {
  await fetch(`https://api.telegram.org/bot${token}/${metodo}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

function perfilTemAcessoProAtivo(perfil: any): boolean {
  if (!perfil) return false;
  const agoraMs = Date.now();
  const assinaturaPagaAtiva =
    perfil.plano === 'pro' &&
    perfil.assinatura_status === 'ativo' &&
    (!perfil.data_renovacao || new Date(perfil.data_renovacao).getTime() > agoraMs);
  if (assinaturaPagaAtiva) return true;

  return (
    Boolean(perfil.trial_ends_at) &&
    new Date(String(perfil.trial_ends_at)).getTime() > agoraMs &&
    perfil.assinatura_status !== 'cancelado' &&
    perfil.assinatura_status !== 'inadimplente'
  );
}

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') {
    res.status(405).json({ ok: false });
    return;
  }

  const secretConfigurado = (process.env.TELEGRAM_WEBHOOK_SECRET || '').trim();
  if (secretConfigurado) {
    const recebido = String(req.headers['x-telegram-bot-api-secret-token'] || '');
    if (recebido !== secretConfigurado) {
      res.status(401).json({ ok: false });
      return;
    }
  }

  const botToken = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const supabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const appUrl = (process.env.PUBLIC_APP_URL || 'https://appvida.vercel.app').replace(/\/+$/, '');

  if (!botToken || !supabaseUrl || !serviceKey) {
    res.status(503).json({ ok: false, erro: 'Variáveis do servidor Telegram/Supabase ausentes.' });
    return;
  }

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const update = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};

  // ==================== ROTA 2: BOTÕES INLINE 1-TOQUE (100% SQL • ZERO IA) ====================
  if (update.callback_query) {
    const cq = update.callback_query;
    const chatId = String(cq.message?.chat?.id || cq.from?.id || '');
    const msgId = cq.message?.message_id;
    const [acao, alvoId] = String(cq.data || '').split(':');

    await tgCall(botToken, 'answerCallbackQuery', { callback_query_id: cq.id });

    const { data: perfil } = await admin
      .from('perfis_usuarios')
      .select('*')
      .eq('telegram_chat_id', chatId)
      .maybeSingle();

    if (!perfil) {
      await tgCall(botToken, 'sendMessage', {
        chat_id: chatId,
        parse_mode: 'HTML',
        text: `🔗 Conecte sua conta no App VIDA para usar os botões rápidos:\n${appUrl}`,
      });
      res.status(200).json({ ok: true });
      return;
    }

    if (!perfilTemAcessoProAtivo(perfil)) {
      await tgCall(botToken, 'sendMessage', {
        chat_id: chatId,
        parse_mode: 'HTML',
        text: `🔒 <b>Período gratuito de 30 dias encerrado.</b>\nAssine o <b>VIDA Pro</b> para continuar usando sua despensa e os comandos rápidos:\n${appUrl}/assinatura`,
      });
      res.status(200).json({ ok: true });
      return;
    }

    if (acao === 'menu') {
      update.message = { chat: { id: chatId }, text: `/${alvoId}` };
    } else if (acao === 'abrir' && alvoId) {
      await admin
        .from('estoque_itens')
        .update({ unidades_abertas: 1, aberto_em: new Date().toISOString().slice(0, 10) })
        .eq('id', alvoId)
        .eq('user_id', perfil.id);
      await tgCall(botToken, 'editMessageText', {
        chat_id: chatId,
        message_id: msgId,
        parse_mode: 'HTML',
        text: '📦 Marcado como <b>Aberto • Em uso</b> na sua despensa VIDA!',
      });
      res.status(200).json({ ok: true });
      return;
    } else if (acao === 'acabar' && alvoId) {
      const { data: it } = await admin
        .from('estoque_itens')
        .select('*')
        .eq('id', alvoId)
        .eq('user_id', perfil.id)
        .maybeSingle();
      if (it) {
        const novaQtd = Math.max(0, Number(it.quantidade || 1) - 1);
        const zerou = novaQtd <= 0;
        await admin
          .from('estoque_itens')
          .update({
            quantidade: novaQtd,
            unidades_abertas: Math.max(0, Number(it.unidades_abertas || 0) - 1),
            status: zerou ? 'consumido' : 'disponivel',
          })
          .eq('id', alvoId);
        await tgCall(botToken, 'editMessageText', {
          chat_id: chatId,
          message_id: msgId,
          parse_mode: 'HTML',
          text:
            zerou && it.monitorar_falta
              ? `📌 <b>${it.nome_exibicao}</b> zerou e entrou na sua lista <b>Em Falta</b>!`
              : `✅ Baixa de 1 unidade registrada em <b>${it.nome_exibicao}</b>!`,
        });
      }
      res.status(200).json({ ok: true });
      return;
    } else if (acao === 'congelar' && alvoId) {
      const d = new Date();
      d.setDate(d.getDate() + 30);
      const val30 = d.toISOString().slice(0, 10);
      await admin
        .from('estoque_itens')
        .update({ local_armazenamento: 'freezer', data_validade: val30 })
        .eq('id', alvoId)
        .eq('user_id', perfil.id);
      await tgCall(botToken, 'editMessageText', {
        chat_id: chatId,
        message_id: msgId,
        parse_mode: 'HTML',
        text: `❄️ Item movido para o Freezer (+30 dias • nova validade: <b>${val30}</b>).`,
      });
      res.status(200).json({ ok: true });
      return;
    } else if (acao === 'repor' && alvoId) {
      await admin
        .from('estoque_itens')
        .update({ quantidade: 1, unidades_abertas: 0, status: 'disponivel' })
        .eq('id', alvoId)
        .eq('user_id', perfil.id);
      await tgCall(botToken, 'editMessageText', {
        chat_id: chatId,
        message_id: msgId,
        parse_mode: 'HTML',
        text: '🛒 Reposto (+1 un) na despensa e removido da lista <b>Em Falta</b>!',
      });
      res.status(200).json({ ok: true });
      return;
    } else if (acao === 'desfazer_nota' && alvoId) {
      await admin.from('estoque_itens').delete().eq('nota_fiscal_id', alvoId).eq('user_id', perfil.id);
      await admin.from('notas_fiscais').delete().eq('id', alvoId).eq('user_id', perfil.id);
      await tgCall(botToken, 'editMessageText', {
        chat_id: chatId,
        message_id: msgId,
        parse_mode: 'HTML',
        text: '↩️ Importação da Nota Fiscal desfeita com sucesso.',
      });
      res.status(200).json({ ok: true });
      return;
    } else if (acao === 'desfazer_cmd' && alvoId) {
      const { data: hist } = await admin
        .from('comandos_estoque_historico')
        .select('*')
        .eq('id', alvoId)
        .eq('user_id', perfil.id)
        .maybeSingle();
      if (hist && Array.isArray(hist.snapshot_reversao)) {
        for (const snap of hist.snapshot_reversao as any[]) {
          if (!snap.era_novo && snap.item_anterior?.id) {
            await admin
              .from('estoque_itens')
              .update({
                quantidade: snap.item_anterior.quantidade,
                unidades_abertas: snap.item_anterior.unidades_abertas || 0,
                peso_restante_aberto_g: snap.item_anterior.peso_restante_aberto_g ?? null,
                local_armazenamento: snap.item_anterior.local_armazenamento,
                data_validade: snap.item_anterior.data_validade,
                status: snap.item_anterior.status,
              })
              .eq('id', snap.item_anterior.id);
          }
        }
        await admin.from('comandos_estoque_historico').update({ desfeito: true }).eq('id', alvoId);
      }
      await tgCall(botToken, 'editMessageText', {
        chat_id: chatId,
        message_id: msgId,
        parse_mode: 'HTML',
        text: '↩️ Último comando desfeito na sua despensa VIDA.',
      });
      res.status(200).json({ ok: true });
      return;
    }
  }

  const msg = update.message;
  if (!msg || msg.from?.is_bot) {
    res.status(200).json({ ok: true });
    return;
  }

  const chatId = String(msg.chat?.id || '');
  const texto = String(msg.text || '').trim();

  // ==================== VÍNCULO /start <uuid | token> ====================
  if (texto.startsWith('/start')) {
    const param = (texto.split(/\s+/)[1] || '').trim();
    const ehUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(param);
    const ehTokenHex = /^[0-9a-f]{32,64}$/i.test(param);

    if (ehUuid || ehTokenHex) {
      let q = admin
        .from('perfis_usuarios')
        .update({
          telegram_chat_id: chatId,
          telegram_username: String(msg.from?.username || '').slice(0, 50) || null,
          alertas_ativos: true,
        });
      q = ehUuid ? q.eq('id', param) : q.eq('telegram_link_token', param.toLowerCase());
      await q;
    }

    await tgCall(botToken, 'sendMessage', {
      chat_id: chatId,
      parse_mode: 'HTML',
      reply_markup: MENU_PRINCIPAL_INLINE,
      text:
        '🌱 <b>Bem-vindo ao Bot do App VIDA!</b>\n\n' +
        '⌨️🎙️ <b>Fale sem gravar áudio:</b> toque no <b>microfone do próprio teclado do celular</b> (Gboard/iPhone) e dite frases como:\n' +
        '• <i>"Comprei 2 arroz e abri 1 feijão"</i>\n' +
        '• <i>"Comi 6 bolachas do biscoito"</i>\n' +
        '• <i>"Acabou a manteiga"</i>\n\n' +
        '🧾 <b>Notas Fiscais:</b> encaminhe aqui o <b>PDF da SEFAZ</b> ou a foto do cupom para abastecer estoque e gastos na hora!',
    });
    res.status(200).json({ ok: true });
    return;
  }

  // ==================== ROTA 1: BLOQUEIO EDUCATIVO DE ÁUDIO (ZERO DOWNLOAD / ZERO IA) ====================
  if (msg.voice || msg.audio) {
    await tgCall(botToken, 'sendMessage', {
      chat_id: chatId,
      parse_mode: 'HTML',
      text:
        '⌨️🎙️ <b>Dica rápida do App VIDA:</b> não processamos arquivos de áudio para manter tudo instantâneo!\n\n' +
        'Toque no <b>ícone de microfone do seu próprio teclado</b> (canto superior direito no Android ou canto inferior no iPhone): ele transforma sua voz em texto na hora (funciona até no WhatsApp!).',
    });
    res.status(200).json({ ok: true });
    return;
  }

  // Busca usuário vinculado
  const { data: perfil } = await admin
    .from('perfis_usuarios')
    .select('*')
    .eq('telegram_chat_id', chatId)
    .maybeSingle();

  if (!perfil) {
    await tgCall(botToken, 'sendMessage', {
      chat_id: chatId,
      parse_mode: 'HTML',
      text: `🔗 Conecte seu Telegram em 1 toque na aba <b>Perfil</b> do App VIDA:\n${appUrl}`,
    });
    res.status(200).json({ ok: true });
    return;
  }

  if (!perfilTemAcessoProAtivo(perfil)) {
    await tgCall(botToken, 'sendMessage', {
      chat_id: chatId,
      parse_mode: 'HTML',
      text: `🔒 <b>Seu mês gratuito (30 dias) no VIDA Pro terminou.</b>\nAtive sua assinatura para continuar gerenciando despensa, notas fiscais e alertas no Telegram:\n${appUrl}/assinatura`,
    });
    res.status(200).json({ ok: true });
    return;
  }

  // ==================== ROTA 3: ATALHOS SQL PUROS (/estoque, /falta, /gastos, /hoje) ====================
  if (texto === '/falta') {
    const { data: faltas } = await admin
      .from('estoque_itens')
      .select('id, nome_exibicao')
      .eq('user_id', perfil.id)
      .eq('monitorar_falta', true)
      .lte('quantidade', 0);

    if (!faltas || faltas.length === 0) {
      await tgCall(botToken, 'sendMessage', {
        chat_id: chatId,
        parse_mode: 'HTML',
        text: '✅ Nenhum item essencial em falta na sua despensa agora!',
      });
    } else {
      await tgCall(botToken, 'sendMessage', {
        chat_id: chatId,
        parse_mode: 'HTML',
        text: '📌 <b>Essenciais Em Falta:</b> toque ao comprar para repor na despensa:',
        reply_markup: {
          inline_keyboard: faltas.map((f: any) => [
            { text: `🛒 Comprei +1 ${f.nome_exibicao}`, callback_data: `repor:${f.id}` },
          ]),
        },
      });
    }
    res.status(200).json({ ok: true });
    return;
  }

  if (texto === '/estoque') {
    const { data: itens } = await admin
      .from('estoque_itens')
      .select('*')
      .eq('user_id', perfil.id)
      .eq('status', 'disponivel')
      .gt('quantidade', 0)
      .order('data_validade', { ascending: true })
      .limit(20);

    const linhas = (itens || []).map((i: any) => {
      const seloAberto = Number(i.unidades_abertas || 0) > 0 ? ' <i>(Aberto • Em uso)</i>' : '';
      return `• <b>${i.nome_exibicao}</b>: ${i.quantidade} ${i.unidade_medida}${seloAberto} — vence ${i.data_validade}`;
    });

    await tgCall(botToken, 'sendMessage', {
      chat_id: chatId,
      parse_mode: 'HTML',
      text:
        linhas.length > 0
          ? `📦 <b>Sua Despensa VIDA:</b>\n\n${linhas.join('\n')}`
          : '📦 Sua despensa está vazia no momento.',
    });
    res.status(200).json({ ok: true });
    return;
  }

  if (texto === '/gastos') {
    const inicioMes = `${new Date().toISOString().slice(0, 7)}-01`;
    const { data: notas } = await admin
      .from('notas_fiscais')
      .select('valor_pago, valor_alimentos, valor_nao_alimentos')
      .eq('user_id', perfil.id)
      .gte('data_compra', inicioMes);

    const totPago = (notas || []).reduce((a: number, n: any) => a + Number(n.valor_pago || 0), 0);
    const totAlim = (notas || []).reduce((a: number, n: any) => a + Number(n.valor_alimentos || 0), 0);
    const totCasa = (notas || []).reduce((a: number, n: any) => a + Number(n.valor_nao_alimentos || 0), 0);

    await tgCall(botToken, 'sendMessage', {
      chat_id: chatId,
      parse_mode: 'HTML',
      text:
        `📊 <b>Gastos do Mês:</b>\n` +
        `• Total Pago: <b>R$ ${totPago.toFixed(2)}</b>\n` +
        `• Alimentação: <b>R$ ${totAlim.toFixed(2)}</b>\n` +
        `• Casa & Higiene: <b>R$ ${totCasa.toFixed(2)}</b>`,
    });
    res.status(200).json({ ok: true });
    return;
  }

  if (texto === '/hoje') {
    const hoje = new Date().toISOString().slice(0, 10);
    const { data: macros } = await admin
      .from('registros_consumo')
      .select('calorias_kcal, proteinas_g')
      .eq('user_id', perfil.id)
      .eq('data_consumo', hoje);

    const kcal = (macros || []).reduce((a: number, m: any) => a + Number(m.calorias_kcal || 0), 0);
    const prot = (macros || []).reduce((a: number, m: any) => a + Number(m.proteinas_g || 0), 0);

    await tgCall(botToken, 'sendMessage', {
      chat_id: chatId,
      parse_mode: 'HTML',
      text: `💪 <b>Resumo de Hoje (${hoje}):</b>\n• Proteínas: <b>${prot.toFixed(1)} g</b>\n• Calorias: <b>${Math.round(kcal)} kcal</b>`,
    });
    res.status(200).json({ ok: true });
    return;
  }

  // ==================== ROTA 5: DOCUMENTO PDF DA SEFAZ ====================
  if (msg.document && String(msg.document.mime_type || '').includes('pdf')) {

    const infoFile = await fetch(
      `https://api.telegram.org/bot${botToken}/getFile?file_id=${encodeURIComponent(msg.document.file_id)}`
    ).then((r) => r.json());
    const filePath = infoFile?.result?.file_path;
    if (filePath) {
      const pdfBytes = new Uint8Array(
        await fetch(`https://api.telegram.org/file/bot${botToken}/${filePath}`).then((r) =>
          r.arrayBuffer()
        )
      );
      const { extractText, getDocumentProxy } = await import('unpdf');
      const pdfDoc = await getDocumentProxy(pdfBytes);
      const { text } = await extractText(pdfDoc, { mergePages: false });
      const nota = parseTextoNotaFiscalSefaz(Array.isArray(text) ? text.join('\n') : String(text || ''));

      const { data: notaDb } = await admin
        .from('notas_fiscais')
        .insert({
          user_id: perfil.id,
          chave_acesso: nota.chave_acesso,
          estabelecimento_nome: nota.estabelecimento_nome,
          estabelecimento_cnpj: nota.estabelecimento_cnpj,
          data_compra: nota.data_compra_iso,
          qtd_total_itens: nota.itens.length,
          valor_bruto: nota.valor_bruto,
          valor_descontos: nota.valor_descontos,
          valor_pago: nota.valor_pago,
          valor_alimentos: nota.valor_alimentos,
          valor_nao_alimentos: nota.valor_nao_alimentos,
          origem_importacao: 'telegram',
        })
        .select('id')
        .single();

      if (notaDb) {
        for (const it of nota.itens.filter((i) => i.eh_alimento)) {
          await admin.from('estoque_itens').insert({
            user_id: perfil.id,
            nome_exibicao: it.nome_limpo,
            categoria: it.categoria,
            quantidade: it.quantidade,
            peso_volume_unitario: it.peso_volume_unitario,
            unidade_medida: it.unidade_medida,
            local_armazenamento: sugerirLocalArmazenamentoAutomatico({
              nome: `${it.nome_limpo} ${it.ingrediente_base}`,
              categoria: it.categoria,
            }),
            data_validade: new Date(Date.now() + (it.validade_estimada_dias || 30) * 86400000)
              .toISOString()
              .slice(0, 10),
            preco_pago: it.valor_total,
            valor_estimado_brl: it.valor_total,
            nota_fiscal_id: notaDb.id,
            status: 'disponivel',
          });
        }
        await admin
          .from('perfis_usuarios')
          .update({ notas_lidas_mes: Number(perfil.notas_lidas_mes || 0) + 1 })
          .eq('id', perfil.id);

        await tgCall(botToken, 'sendMessage', {
          chat_id: chatId,
          parse_mode: 'HTML',
          text:
            `🧾 <b>Nota Fiscal Importada!</b>\n` +
            `• Total Pago: <b>R$ ${nota.valor_pago.toFixed(2)}</b>\n` +
            `• Alimentos: <b>R$ ${nota.valor_alimentos.toFixed(2)}</b> | Casa/Higiene: <b>R$ ${nota.valor_nao_alimentos.toFixed(2)}</b>\n` +
            `• ${nota.itens.filter((i) => i.eh_alimento).length} alimentos enviados à despensa.`,
          reply_markup: {
            inline_keyboard: [
              [
                { text: '📊 Ver no App', url: appUrl },
                { text: '↩️ Desfazer Importação', callback_data: `desfazer_nota:${notaDb.id}` },
              ],
            ],
          },
        });
      }
    }
    res.status(200).json({ ok: true });
    return;
  }

  // ==================== ROTA 4: TEXTO LIVRE DITADO PELO TECLADO ====================
  if (texto) {
    const { data: estDb } = await admin
      .from('estoque_itens')
      .select('*')
      .eq('user_id', perfil.id);
    const listaEstoque = (estDb || []) as EstoqueItem[];

    // 4.0. MODO PRATELEIRA (Consulta instantânea no mercado — Zero IA!)
    const consultaPrateleira = detectarPerguntaModoPrateleira(texto);
    if (consultaPrateleira.ehConsulta) {
      const [{ data: notasDb }, { data: itensNotasDb }] = await Promise.all([
        admin
          .from('notas_fiscais')
          .select('*')
          .eq('user_id', perfil.id)
          .order('data_compra', { ascending: false })
          .limit(60),
        admin
          .from('nota_fiscal_itens')
          .select('*')
          .eq('user_id', perfil.id)
          .order('data_compra', { ascending: false })
          .limit(400),
      ]);

      const respPrateleira = montarRespostaModoPrateleira({
        termoProduto: consultaPrateleira.termoProduto,
        estoque: listaEstoque,
        itensNotas: (itensNotasDb || []) as NotaFiscalItemRegistro[],
        notasFiscais: (notasDb || []) as NotaFiscalRegistro[],
      });

      const linhasPreco =
        respPrateleira.ultimoPrecoUnitario != null
          ? `🧾 <b>Último preço:</b> ${formatarMoedaBRL(respPrateleira.ultimoPrecoUnitario)}` +
            (respPrateleira.ultimoMercadoNome ? ` em <b>${respPrateleira.ultimoMercadoNome}</b>` : '') +
            (respPrateleira.ultimaDataCompra ? ` (${respPrateleira.ultimaDataCompra})` : '') +
            (respPrateleira.menorPrecoHistorico != null
              ? `\n🏆 <b>Menor já pago:</b> ${formatarMoedaBRL(respPrateleira.menorPrecoHistorico)}` +
                (respPrateleira.menorMercadoNome
                  ? ` (${respPrateleira.menorMercadoNome}${
                      respPrateleira.menorDataCompra ? ` • ${respPrateleira.menorDataCompra}` : ''
                    })`
                  : '')
              : '')
          : '🧾 <b>Histórico:</b> ainda sem cupom fiscal registrado para este item.';

      await tgCall(botToken, 'sendMessage', {
        chat_id: chatId,
        parse_mode: 'HTML',
        text:
          `🏷️ <b>Modo Prateleira — ${respPrateleira.nomeExibicao}</b>\n\n` +
          `🏠 <b>Saldo em casa:</b> ${respPrateleira.saldoResumoTexto}\n` +
          linhasPreco,
      });
      res.status(200).json({ ok: true });
      return;
    }

    const parsed = parseComandoTextoEstoqueDeterministico(texto);

    const resumos: string[] = [];
    const snaps: any[] = [];

    for (const ac of parsed.acoes) {
      const alvo = encontrarItemEstoquePorNome(ac.produto_nome, listaEstoque, true);
      if (ac.tipo === 'COMPRAR') {
        if (alvo) {
          snaps.push({ era_novo: false, item_anterior: alvo });
          const novaQtd =
            alvo.status !== 'disponivel' || alvo.quantidade <= 0
              ? ac.quantidade_unidades
              : Number(alvo.quantidade) + ac.quantidade_unidades;
          await admin
            .from('estoque_itens')
            .update({ quantidade: novaQtd, status: 'disponivel' })
            .eq('id', alvo.id);
          resumos.push(`✅ +${ac.quantidade_unidades} ${alvo.nome_exibicao}`);
        } else {
          await admin.from('estoque_itens').insert({
            user_id: perfil.id,
            nome_exibicao: ac.produto_nome,
            categoria: 'Mercearia',
            quantidade: ac.quantidade_unidades,
            peso_volume_unitario: ac.peso_volume_unitario,
            unidade_medida: ac.unidade_medida,
            local_armazenamento: 'armario',
            data_validade: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
            status: 'disponivel',
          });
          resumos.push(`✅ +${ac.quantidade_unidades} ${ac.produto_nome}`);
        }
      } else if (ac.tipo === 'EM_USO' && alvo) {
        snaps.push({ era_novo: false, item_anterior: alvo });
        await admin
          .from('estoque_itens')
          .update({ unidades_abertas: 1, aberto_em: new Date().toISOString().slice(0, 10) })
          .eq('id', alvo.id);
        resumos.push(`📦 ${alvo.nome_exibicao} marcado Em Uso`);
      } else if (ac.tipo === 'PARCIAL' && alvo) {
        snaps.push({ era_novo: false, item_anterior: alvo });
        const rest = Math.max(
          0,
          Number(alvo.peso_restante_aberto_g || 200) - (ac.gramas_consumidas_parcial || 40)
        );
        await admin
          .from('estoque_itens')
          .update({ unidades_abertas: 1, peso_restante_aberto_g: rest })
          .eq('id', alvo.id);
        await admin.from('registros_consumo').insert({
          user_id: perfil.id,
          estoque_item_id: alvo.id,
          alimento_nome: alvo.nome_exibicao,
          quantidade_gramas: ac.gramas_consumidas_parcial || 40,
          calorias_kcal: ac.calorias_estimadas_kcal,
          proteinas_g: ac.proteinas_estimadas_g,
          origem: 'telegram',
        });
        resumos.push(`🍪 ${alvo.nome_exibicao}: -${ac.gramas_consumidas_parcial || 40}g`);
      } else if (ac.tipo === 'ACABOU' && alvo) {
        snaps.push({ era_novo: false, item_anterior: alvo });
        const novaQtd = ac.zerar_tudo ? 0 : Math.max(0, Number(alvo.quantidade) - 1);
        await admin
          .from('estoque_itens')
          .update({
            quantidade: novaQtd,
            unidades_abertas: Math.max(0, Number(alvo.unidades_abertas || 0) - 1),
            status: novaQtd <= 0 ? 'consumido' : 'disponivel',
          })
          .eq('id', alvo.id);
        resumos.push(
          novaQtd <= 0 && alvo.monitorar_falta
            ? `📌 ${alvo.nome_exibicao} acabou → Em Falta`
            : `✓ -1 ${alvo.nome_exibicao}`
        );
      } else if (ac.tipo === 'CONGELAR' && alvo) {
        snaps.push({ era_novo: false, item_anterior: alvo });
        const novaVal = somarDiasNaValidadeISO(alvo.data_validade, 30);
        await admin
          .from('estoque_itens')
          .update({ local_armazenamento: 'freezer', data_validade: novaVal })
          .eq('id', alvo.id);
        resumos.push(`❄️ ${alvo.nome_exibicao} → Freezer (+30 dias)`);
      }
    }

    if (resumos.length > 0) {
      const resumoTxt = resumos.join('\n');
      const { data: hist } = await admin
        .from('comandos_estoque_historico')
        .insert({
          user_id: perfil.id,
          texto_comando: texto.slice(0, 580),
          resumo: resumos.join(' • ').slice(0, 380),
          snapshot_reversao: snaps,
        })
        .select('id')
        .maybeSingle();

      await tgCall(botToken, 'sendMessage', {
        chat_id: chatId,
        parse_mode: 'HTML',
        text: `🌱 <b>Despensa Atualizada:</b>\n${resumoTxt}`,
        reply_markup: hist?.id
          ? { inline_keyboard: [[{ text: '↩️ Desfazer', callback_data: `desfazer_cmd:${hist.id}` }]] }
          : undefined,
      });
    } else {
      await tgCall(botToken, 'sendMessage', {
        chat_id: chatId,
        parse_mode: 'HTML',
        reply_markup: MENU_PRINCIPAL_INLINE,
        text: 'Dite frases como <i>"Comprei 2 arroz e abri 1 feijão"</i>, <i>"Comi 6 bolachas do biscoito"</i> ou <i>"Acabou o leite"</i>.',
      });
    }
  }

  res.status(200).json({ ok: true });
}
