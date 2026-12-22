import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const RAIZ = path.resolve(path.dirname(__filename), '..');

const PASTAS_IGNORADAS = new Set([
  'node_modules',
  'dist',
  'dist-ssr',
  '.git',
  '.supabase',
  '.vercel',
  '.netlify',
  'local-test-data',
]);

// Arquivos locais que NUNCA sobem para o GitHub porque estão no .gitignore
const ARQUIVOS_LOCAIS_IGNORADOS = new Set([
  '.env',
  '.env.local',
  '.env.production',
  '.env.development',
  'bun.lock',
  'package-lock.json',
  'tsconfig.tsbuildinfo',
]);

// Padrões reais de chaves de API, tokens, URLs de projeto e chaves privadas
const REGRAS_DETECCAO = [
  { nome: 'Supabase Publishable Key Real', regex: /sb_publishable_[A-Za-z0-9_-]{15,}/ },
  { nome: 'Supabase Secret Key Real', regex: /sb_secret_[A-Za-z0-9_-]{15,}/ },
  { nome: 'Supabase Access Token (PAT)', regex: /\bsbp_[A-Za-z0-9]{20,}\b/ },
  { nome: 'Token JWT Hardcoded (anon/service_role)', regex: /eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9\.[A-Za-z0-9_-]{20,}/ },
  { nome: 'URL Real de Projeto Supabase Hardcoded', regex: /https:\/\/(?!placeholder)[a-z0-9]{18,22}\.supabase\.co/i },
  { nome: 'Google / Gemini API Key (AIza...)', regex: /AIzaSy[A-Za-z0-9_-]{30,}/ },
  { nome: 'Stripe Secret / Restricted Key', regex: /\b(sk|rk)_(live|test)_[A-Za-z0-9]{16,}\b/ },
  { nome: 'Stripe Webhook Signing Secret', regex: /\bwhsec_[A-Za-z0-9]{16,}\b/ },
  { nome: 'Link Direto Checkout Teste Stripe Hardcoded', regex: /https:\/\/buy\.stripe\.com\/(test_|[A-Za-z0-9]{10,})/ },
  { nome: 'Telegram Bot Token Real', regex: /\b\d{8,11}:[A-Za-z0-9_-]{35}\b/ },
  { nome: 'Chave Privada PEM / RSA / SSH', regex: /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
  { nome: 'CPF Pessoal Real Hardcoded (Violação LGPD)', regex: /\b(?!000\.000\.000-00|111\.111\.111-11|123\.456\.789-00)\d{3}\.\d{3}\.\d{3}-\d{2}\b/ },
];

function verificarGitignore() {
  const gitignorePath = path.join(RAIZ, '.gitignore');
  if (!fs.existsSync(gitignorePath)) {
    console.error('❌ ERRO CRÍTICO: Arquivo .gitignore não existe! O arquivo .env correria risco de vazar!');
    process.exit(1);
  }
  const conteudo = fs.readFileSync(gitignorePath, 'utf8');
  if (!/^\.env$/m.test(conteudo)) {
    console.error('❌ ERRO CRÍTICO: ".env" não está listado no .gitignore!');
    process.exit(1);
  }
}

function listarArquivosParaGitHub(diretorio, acumulador = []) {
  const entradas = fs.readdirSync(diretorio, { withFileTypes: true });
  for (const entrada of entradas) {
    if (PASTAS_IGNORADAS.has(entrada.name)) continue;
    const caminhoCompleto = path.join(diretorio, entrada.name);
    const relativo = path.relative(RAIZ, caminhoCompleto).replace(/\\/g, '/');

    if (entrada.isDirectory()) {
      listarArquivosParaGitHub(caminhoCompleto, acumulador);
    } else {
      if (ARQUIVOS_LOCAIS_IGNORADOS.has(entrada.name)) continue;
      if (entrada.name.startsWith('.env.') && entrada.name !== '.env.example') continue;
      if (relativo === 'scripts/verificar-segredos.mjs') continue;
      acumulador.push({ caminhoCompleto, relativo });
    }
  }
  return acumulador;
}

verificarGitignore();
const arquivos = listarArquivosParaGitHub(RAIZ);
const vazamentos = [];

for (const arq of arquivos) {
  let texto = '';
  try {
    texto = fs.readFileSync(arq.caminhoCompleto, 'utf8');
  } catch {
    continue;
  }

  const linhas = texto.split(/\r?\n/);
  linhas.forEach((linha, idx) => {
    for (const regra of REGRAS_DETECCAO) {
      if (regra.regex.test(linha)) {
        vazamentos.push({
          arquivo: arq.relativo,
          linha: idx + 1,
          regra: regra.nome,
        });
      }
    }
  });
}

if (vazamentos.length > 0) {
  console.error('\n🚨 BLOQUEIO DE SEGURANÇA — CHAVES DETECTADAS NO CÓDIGO:');
  for (const v of vazamentos) {
    console.error(`   • [${v.regra}] em ${v.arquivo} (linha ${v.linha})`);
  }
  console.error('\nRemova os valores acima e guarde-os apenas no .env local e nos GitHub Secrets!\n');
  process.exit(1);
}

console.log(
  `✅ AUDITORIA GITHUB APROVADA: ${arquivos.length} arquivos verificados — 0 chaves de API vazadas e .env protegido pelo .gitignore!`
);
