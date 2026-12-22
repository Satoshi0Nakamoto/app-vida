import process from 'node:process';

const WEBHOOK_LOCAL = process.env.N8N_TELEGRAM_WEBHOOK_LOCAL || 'http://127.0.0.1:5678/webhook/telegram-vida-local';

// Lê o token exclusivamente de variável de ambiente do servidor (nunca grava token descriptografado em disco!)
function carregarTokenSeguro() {
  const token = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  if (!token) {
    throw new Error(
      'Defina a variável de ambiente TELEGRAM_BOT_TOKEN no servidor antes de iniciar o poller local.'
    );
  }
  return token;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function iniciarLongPolling() {
  const token = carregarTokenSeguro();
  const baseApi = `https://api.telegram.org/bot${token}`;

  await fetch(`${baseApi}/deleteWebhook?drop_pending_updates=false`).catch(() => {});
  console.log('[VIDA Telegram Bridge] Conectado em modo Long-Polling seguro via variável de ambiente!');

  let offset = 0;

  while (true) {
    try {
      const resp = await fetch(`${baseApi}/getUpdates`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          offset,
          timeout: 25,
          allowed_updates: ['message', 'callback_query'],
        }),
      });

      const data = await resp.json();
      if (data?.ok && Array.isArray(data.result)) {
        for (const update of data.result) {
          offset = update.update_id + 1;
          await fetch(WEBHOOK_LOCAL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(update),
          }).catch(() => {});
        }
      } else {
        await sleep(3000);
      }
    } catch {
      await sleep(3000);
    }
  }
}

iniciarLongPolling();
