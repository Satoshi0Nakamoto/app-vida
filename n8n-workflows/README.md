# ⚙️ Automações n8n Blindadas — App VIDA

Esta pasta contém os **4 workflows oficiais** do **App VIDA** para importação no servidor **n8n** (fuso horário `America/Sao_Paulo`).

## 📋 Resumo dos Workflows

| Arquivo | Nome | Segurança Aplicada |
| :--- | :--- | :--- |
| `01-vida-voz-gemini.json` | **VIDA 1 - Receitas e Despensa por Voz (Gemini)** | Exige cabeçalho `Authorization: Bearer <JWT>`, valida assinatura Pro ativa ou trial único de 30 dias vigente, filtro Anti-Prompt-Injection e `systemInstruction` isolada em culinária. |
| `02-vida-alerta-matinal-09h.json` | **VIDA 2 - Alerta Matinal 09h00 (Telegram)** | Escape completo contra injeção HTML (`& < > "`) em nomes de usuários e alimentos antes do envio. |
| `03-vida-bot-telegram-interativo.json` | **VIDA 3 - Bot Telegram Interativo** | Valida `X-Telegram-Bot-Api-Secret-Token`, vincula contas apenas via `telegram_link_token` criptográfico (sem expor UUID `user_id`) e escapa HTML. |
| `04-vida-webhook-stripe.json` | **VIDA 4 - Webhook Stripe (Plano Pro)** | Verifica assinatura criptográfica HMAC-SHA256 (`Stripe-Signature`) com janela anti-replay de 300s e valida moeda `BRL` + valor mínimo oficial em centavos. |

## 🔐 Credenciais Necessárias no Servidor n8n (Nunca no Código!)

Configure diretamente no cofre criptografado do painel do n8n (e variáveis de ambiente do servidor):
1. **Credencial Supabase API** (URL + Secret Key do servidor)
2. **Credencial Google Gemini API** (`Query Auth` no servidor)
3. **Credencial Telegram Bot API** + `TELEGRAM_WEBHOOK_SECRET`
4. **Variável `STRIPE_WEBHOOK_SECRET`** (`whsec_...` da Stripe para validação HMAC-SHA256)
