# Como Importar o Bot do Telegram no n8n

1. No n8n, clique em **Workflows > Import from File** e selecione `n8n/workflow-telegram-vida.json` (e opcionalmente `n8n/workflow-comando-texto-estoque.json`).
2. **Credencial Telegram (`Telegram Bot VIDA`):** selecione nos nós:
   - `Telegram Trigger (Mensagens & Botoes)`
   - `Boas-Vindas + Teclado 1-Toque`
   - `Enviar Link PWA para Conectar`
   - `Rota 1 - Bloqueio Educativo de Audio (Zero IA)`
   - `Enviar Botao Upgrade Pro (Zero Tokens)`
3. **Credencial Supabase (`Supabase VIDA` — URL + Service Role Key):** selecione nos nós:
   - `Salvar telegram_chat_id no Supabase` e `Validar Usuario por telegram_chat_id (SQL)`
   - `Buscar Usuarios com Telegram Ativo` e `Buscar Validades & Em Falta (SQL Unico)`
4. **Credencial Gemini (`Google Gemini API - VIDA` — Query Auth `key`):** selecione no nó `Gemini Flash Texto Curto` do arquivo `workflow-comando-texto-estoque.json`.
5. Defina `PUBLIC_APP_URL` e `TELEGRAM_BOT_TOKEN` nas variáveis do n8n (ou aponte o Webhook do Bot direto para `https://SEU-DOMINIO.vercel.app/api/telegram/webhook` para rodar 24/7 na Vercel).
