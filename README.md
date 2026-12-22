# 🌱 App VIDA — Assistente Inteligente de Cozinha & Desperdício Zero

Aplicativo Web Mobile-First (PWA) com visual **Apple Clean & Glassmorphism** em verde claro, branco e cinza claro, conectado ao **Supabase**, **Edge Functions**, **n8n + Gemini 2.5 Flash**, **Telegram** e **Stripe**.

## 🚀 Como Rodar Localmente

1. Copie o modelo de variáveis e preencha suas chaves locais no `.env` (que já está protegido no `.gitignore` e nunca sobe para o GitHub):
   ```powershell
   Copy-Item .env.example .env
   npm run dev
   ```
2. Antes de qualquer commit/upload ao GitHub, rode o verificador automático de vazamento de chaves:
   ```powershell
   npm run security:scan
   ```

## 🔐 Como Guardar as Chaves no GitHub (GitHub Secrets)

Nenhuma chave ou ID de projeto fica escrita no código-fonte. No seu repositório do GitHub, cadastre suas variáveis na área criptografada (**Settings → Secrets and variables → Actions → New repository secret**):

- `VITE_SUPABASE_URL`: URL do seu projeto Supabase
- `VITE_SUPABASE_PUBLISHABLE_KEY`: Publishable Key do Supabase
- `VITE_TURNSTILE_SITE_KEY` *(opcional)*: Site Key pública do Cloudflare Turnstile Anti-Bot
- `VITE_GOOGLE_CLIENT_ID` *(opcional)*: Client ID público do Google OAuth

> Segredos exclusivos de backend (`STRIPE_WEBHOOK_SECRET`, `GEMINI_API_KEY`, `TELEGRAM_BOT_TOKEN`, `SUPABASE_SERVICE_ROLE_KEY`) ficam apenas no cofre do **Supabase Edge Functions Secrets** e nas credenciais criptografadas do servidor **n8n** — jamais no front-end.
