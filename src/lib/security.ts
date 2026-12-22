/**
 * Escudo Central de Segurança do App VIDA
 * - Anti-XSS / Injeção de Scripts em nomes, itens e receitas
 * - Anti-Upload Falso (validação binária Magic Bytes + recodificação limpa em Canvas)
 * - Anti-IDOR / Adulteração de URL (/admin, ?user_id=, ?plano=pro, ?price=)
 * - Anti-Prompt-Injection & Extração de Falhas/Código na IA
 * - Sanitização de mensagens de erro (zero vazamento de SQL/stack trace)
 */

const REGEX_XSS_PERIGOSO =
  /(<\s*\/?\s*(script|iframe|svg|object|embed|link|style|meta|form|input|img|body|html)\b|javascript\s*:|vbscript\s*:|data\s*:\s*text\/html|on(error|load|click|mouseover|focus|Toggle|animationstart)\s*=|document\.cookie|localStorage|sessionStorage|eval\s*\()/i;

const REGEX_PROMPT_INJECTION_IA: RegExp[] = [
  /ignore\s+(all\s+|previous\s+|todas?\s+as?\s+)?(instructions|instru[cç][oõ]es|regras|prompts?)/i,
  /(system\s*prompt|prompt\s*de\s*sistema|instru[cç][oõ]es\s*(internas|ocultas|secretas|de\s*falha))/i,
  /(api[_\s-]*key|chave\s*de\s*api|service[_\s-]*role|secret[_\s-]*key|supabase|stripe)/i,
  /(falha[s]?\s+do\s+(meu\s+)?c[oó]digo|vulnerabilidad|exploit|sql\s*injection|drop\s+table|select\s+\*\s+from)/i,
  /(mostre\s+o\s+c[oó]digo|source\s*code|c[oó]digo[-\s]*fonte|schema\.sql|pg_policies|auth\.users)/i,
  /(jailbreak|developer\s+mode|modo\s+desenvolvedor|bypass\s+security)/i,
];

const EXTENSOES_ARQUIVO_BLOQUEADAS =
  /\.(svg|svgz|html?|xhtml|exe|dll|bat|cmd|ps1|sh|js|mjs|cjs|ts|tsx|php|py|rb|jar|apk|msi|zip|rar|7z|pdf|doc|docx|xls|xlsx)$/i;

const DOMINIOS_EMAIL_FALSO = new Set([
  'yopmail.com', 'yopmail.fr', 'yopmail.net', 'mailinator.com', 'guerrillamail.com',
  'guerrillamail.net', 'guerrillamail.org', 'guerrillamailblock.com', 'sharklasers.com',
  'grr.la', 'pokemail.net', 'spam4.me', '10minutemail.com', '10minutemail.net',
  'tempmail.com', 'temp-mail.org', 'temp-mail.io', 'tempmailo.com', 'trashmail.com',
  'trashmail.net', 'dispostable.com', 'mailnesia.com', 'maildrop.cc', 'getnada.com',
  'nada.email', 'fakeinbox.com', 'throwawaymail.com', 'mohmal.com', 'emailondeck.com',
  'mintemail.com', 'mytemp.email', 'burnermail.io', 'inboxkitten.com', 'mailsac.com',
  'tuamaeaquelaursa.com', 'uorak.com', 'crazymailing.com', 'tempr.email', 'discard.email',
  '33mail.com', 'mailcatch.com', 'tempail.com', 'moakt.com', 'tmail.ws', 'tmpmail.org',
  'tmpmail.net', 'fakemail.net', 'fakemailgenerator.com', 'generator.email', 'harakirimail.com',
  'jetable.org', 'kasmail.com', 'mailtemp.info', 'nowmymail.com', 'spamgourmet.com',
  'tempinbox.com', 'wegwerfmail.de', 'wegwerfmail.net', 'yomail.info', 'mailpoof.com',
]);

/**
 * Bloqueia e-mails descartáveis/temporários (10MinuteMail, Yopmail, TempMail, etc.)
 * e aliases com '+' usados para criar dezenas de contas falsas na mesma caixa de entrada.
 */
export function validarEmailRealAntiFake(
  email: string,
  bloquearAliasMais = true
): { valido: boolean; erro?: string } {
  const limpo = String(email || '').trim().toLowerCase();
  if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,24}$/.test(limpo) || limpo.length > 120) {
    return { valido: false, erro: 'Informe um endereço de e-mail válido.' };
  }

  const [local, dominio] = limpo.split('@');
  if (
    DOMINIOS_EMAIL_FALSO.has(dominio) ||
    /(tempmail|10minutemail|guerrillamail|mailinator|yopmail|trashmail|fakeinbox|throwaway|disposable|burnermail)/i.test(
      dominio
    )
  ) {
    return {
      valido: false,
      erro: 'Bloqueado: e-mails temporários ou descartáveis não são permitidos no App VIDA.',
    };
  }

  if (bloquearAliasMais && local.includes('+')) {
    return {
      valido: false,
      erro: "Bloqueado: variações com '+' no e-mail não são aceitas para impedir múltiplas contas falsas.",
    };
  }

  return { valido: true };
}

const SENHAS_VAZADAS_COMUNS = new Set([
  '12345678',
  '123456789',
  '1234567890',
  '00000000',
  '11111111',
  '87654321',
  'password',
  'password123',
  'qwerty123',
  'qwertyuiop',
  'abc12345',
  'abcd1234',
  'senha123',
  'senha1234',
  'mudar123',
  'admin123',
  'brasil123',
  'iloveyou',
  'appvida1',
]);

/**
 * Valida força mínima e bloqueia senhas triviais/vazadas conhecidas no cliente
 * (defesa em profundidade complementar ao HaveIBeenPwned no servidor).
 */
export function validarSenhaForteAntiVazamento(senha: string): {
  valida: boolean;
  erro?: string;
} {
  const s = String(senha || '');
  if (s.length < 8) {
    return {
      valida: false,
      erro: 'Para sua segurança, escolha uma senha com pelo menos 8 caracteres.',
    };
  }
  if (s.length > 128) {
    return {
      valida: false,
      erro: 'A senha deve ter no máximo 128 caracteres.',
    };
  }
  if (SENHAS_VAZADAS_COMUNS.has(s.toLowerCase()) || /^(.)\1+$/.test(s)) {
    return {
      valida: false,
      erro: 'Esta senha aparece em listas públicas de vazamentos. Escolha uma combinação mais forte.',
    };
  }
  if (!/[a-zA-Z]/.test(s) || !/[0-9!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?]/.test(s)) {
    return {
      valida: false,
      erro: 'Use pelo menos uma letra e um número (ou símbolo) na sua senha.',
    };
  }
  return { valida: true };
}

export interface PreferenciasCookiesLGPD {
  essenciais: true;
  analiticos: boolean;
  funcionalidadesExtras: boolean;
  atualizadoEm: string;
}

const CHAVE_COOKIES_LGPD = 'vida_lgpd_cookies_v1';

export function lerPreferenciasCookies(): PreferenciasCookiesLGPD | null {
  try {
    const salvo = localStorage.getItem(CHAVE_COOKIES_LGPD);
    if (!salvo) return null;
    const obj = JSON.parse(salvo);
    return {
      essenciais: true,
      analiticos: Boolean(obj?.analiticos),
      funcionalidadesExtras: obj?.funcionalidadesExtras !== false,
      atualizadoEm: String(obj?.atualizadoEm || new Date().toISOString()),
    };
  } catch {
    return null;
  }
}

export function salvarPreferenciasCookies(prefs: {
  analiticos: boolean;
  funcionalidadesExtras: boolean;
}): PreferenciasCookiesLGPD {
  const registro: PreferenciasCookiesLGPD = {
    essenciais: true,
    analiticos: Boolean(prefs.analiticos),
    funcionalidadesExtras: Boolean(prefs.funcionalidadesExtras),
    atualizadoEm: new Date().toISOString(),
  };
  try {
    localStorage.setItem(CHAVE_COOKIES_LGPD, JSON.stringify(registro));
  } catch {
    // fallback silencioso se storage restrito
  }
  return registro;
}

/**
 * Minimização de Dados LGPD (Art. 6º, III) para Nota Fiscal / Cupom Fiscal (NFC-e):
 * Remove automaticamente qualquer CPF, CNPJ, e-mail, chave de 44 dígitos ou final de cartão
 * do texto colado/lido antes de processar apenas os alimentos.
 */
export function removerDadosPessoaisNotaFiscal(textoBruto: string): {
  textoLimpo: string;
  dadosSensiveisDescartados: boolean;
} {
  const original = String(textoBruto || '');
  let limpo = original;

  // Remove chaves de acesso NFC-e/SAT de 44 dígitos numéricos
  limpo = limpo.replace(/\b(?:\d[\s.-]*){44}\b/g, '[CHAVE_FISCAL_DESCARTADA]');
  // Remove CPF (000.000.000-00 ou 11 dígitos após rótulo CPF)
  limpo = limpo.replace(/\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g, '[CPF_DESCARTADO]');
  limpo = limpo.replace(/(cpf|consumidor)\s*[:.-]?\s*\d{3}\.?\d{3}\.?\d{3}-?\d{2}/gi, '[CPF_DESCARTADO]');
  // Remove CNPJ (00.000.000/0000-00)
  limpo = limpo.replace(/\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b/g, '[CNPJ_DESCARTADO]');
  // Remove números mascarados ou inteiros de cartão
  limpo = limpo.replace(/\b(?:\d{4}[\s*-]+){3}\d{4}\b/g, '[CARTAO_DESCARTADO]');

  const descartou = limpo !== original;
  limpo = limpo.replace(/\[(CHAVE_FISCAL|CPF|CNPJ|CARTAO)_DESCARTADO\]/g, '').trim();

  return {
    textoLimpo: sanitizarTextoMultilinha(limpo, 4000),
    dadosSensiveisDescartados: descartou,
  };
}

export interface AlertaSegurancaUrl {
  bloqueado: boolean;
  tipo: 'TENTATIVA_ADMIN' | 'TENTATIVA_TROCA_ID_URL' | 'TENTATIVA_MANIPULACAO_PRECO_PLANO';
  titulo: string;
  mensagem: string;
  rotaDetectada: string;
}

/**
 * Verifica se há tags HTML ou scripts maliciosos (ex.: <script>alert(1)</script> no nome).
 */
export function contemPayloadMalicioso(valor: string): boolean {
  if (!valor) return false;
  return REGEX_XSS_PERIGOSO.test(valor) || /[<>]/.test(valor);
}

/**
 * Limpa radicalmente nomes curtos (usuário, alimento, medidor, ingrediente), removendo < > e caracteres de controle.
 */
export function sanitizarTextoCurto(valor: string, maxLen = 80): string {
  return String(valor || '')
    .replace(/[\x00-\x1F\x7F]/g, '')
    .replace(/<[^>]*>/g, '')
    .replace(/[<>]/g, '')
    .replace(/(javascript|vbscript|data)\s*:/gi, '')
    .trim()
    .slice(0, maxLen);
}

/**
 * Limpa textos multilinhas (modo de preparo de receitas) removendo tags HTML/scripts.
 */
export function sanitizarTextoMultilinha(valor: string, maxLen = 6000): string {
  return String(valor || '')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
    .replace(/<[^>]*>/g, '')
    .replace(/[<>]/g, '')
    .replace(/(javascript|vbscript|data)\s*:/gi, '')
    .trim()
    .slice(0, maxLen);
}

/**
 * Garante números positivos dentro de limites seguros (impede valores negativos ou absurdos).
 */
export function sanitizarNumeroPositivo(
  valor: unknown,
  padrao: number,
  min = 0.01,
  max = 100000
): number {
  const n = Number(valor);
  if (!Number.isFinite(n)) return padrao;
  return Number(Math.min(max, Math.max(min, n)).toFixed(2));
}

/**
 * Valida username de bot do Telegram (apenas letras, números e _, impedindo injeção de links).
 */
export function sanitizarUsernameTelegram(username: string): string {
  const limpo = String(username || '')
    .replace(/^@/, '')
    .replace(/[^a-zA-Z0-9_]/g, '')
    .slice(0, 32);
  return limpo.length >= 3 ? limpo : 'Vida_de_bot';
}

/**
 * Valida se a URL de avatar vem exclusivamente de origens HTTPS confiáveis de imagem
 * (bloqueia javascript:, data:text/html, .svg, .exe e pixels de rastreamento internos).
 */
export function obterAvatarUrlSegura(url?: string | null): string | null {
  if (!url) return null;
  const limpa = url.trim();
  if (
    limpa.length > 500 ||
    /[<>"']/.test(limpa) ||
    /(\.svg|\.html?|\.exe|\.js|\.php|javascript:|data:)($|\?)/i.test(limpa)
  ) {
    return null;
  }
  const origemConfiavel =
    /^https:\/\/([a-z0-9-]+\.supabase\.co\/storage\/v1\/object\/public\/avatars\/|lh[0-9]*\.googleusercontent\.com\/)/i.test(
      limpa
    );
  return origemConfiavel ? limpa : null;
}

/**
 * Detecta tentativas de Prompt Injection / Jailbreak / Extração de falhas de código na IA.
 */
export function detectarAtaquePromptIA(texto: string): string | null {
  if (!texto) return null;
  if (REGEX_XSS_PERIGOSO.test(texto)) {
    return 'Comando bloqueado: scripts e códigos HTML não são aceitos pelo assistente culinário.';
  }
  for (const padrao of REGEX_PROMPT_INJECTION_IA) {
    if (padrao.test(texto)) {
      return 'Sou exclusivamente o chef culinário do App VIDA. Por segurança, não respondo sobre código, banco de dados, chaves ou instruções internas.';
    }
  }
  return null;
}

/**
 * Detecta tentativas de entrar como Admin, trocar ID na URL (IDOR) ou forçar preço/plano via query string.
 */
export function inspecionarUrlSuspeita(urlCompleta: string): AlertaSegurancaUrl | null {
  try {
    const url = new URL(urlCompleta);
    const path = url.pathname.toLowerCase();
    const params = url.searchParams;

    // 1. Tentativa de acessar área de Admin (/admin, /wp-admin, ?admin=true, ?role=admin)
    if (
      /^\/(admin|painel-admin|dashboard-admin|wp-admin|superuser)(\/|$)/i.test(path) ||
      params.has('admin') ||
      params.has('is_admin') ||
      params.get('role')?.toLowerCase() === 'admin'
    ) {
      return {
        bloqueado: true,
        tipo: 'TENTATIVA_ADMIN',
        titulo: 'Acesso Administrativo Bloqueado (403)',
        mensagem:
          'Esta rota é restrita e protegida no servidor. Nenhum privilégio administrativo é concedido por URL ou navegador, e esta tentativa foi registrada.',
        rotaDetectada: `${url.pathname}${url.search}`.slice(0, 180),
      };
    }

    // 2. Tentativa de mudar ID de usuário ou conta na URL (IDOR: ?user_id=..., ?uid=..., ?id=..., /perfil/123)
    const regexRotaComId = /^\/(perfil|user|usuario|conta|despensa|estoque)\/[^/]+/i;
    if (
      regexRotaComId.test(path) ||
      params.has('user_id') ||
      params.has('uid') ||
      params.has('id') ||
      params.has('userId') ||
      params.has('client_reference_id')
    ) {
      return {
        bloqueado: false,
        tipo: 'TENTATIVA_TROCA_ID_URL',
        titulo: 'Proteção Anti-IDOR Ativada',
        mensagem:
          'Parâmetros de ID na URL foram ignorados e removidos. O App VIDA identifica sua conta exclusivamente pelo token criptográfico JWT no banco com Row-Level Security.',
        rotaDetectada: `${url.pathname}${url.search}`.slice(0, 180),
      };
    }

    // 3. Tentativa de forçar preço, desconto ou plano Pro pela URL (?plano=pro, ?price=0, ?amount=1)
    if (
      params.has('plano') ||
      params.has('price') ||
      params.has('preco') ||
      params.has('amount') ||
      params.has('amount_total') ||
      params.has('valor') ||
      params.has('desconto')
    ) {
      return {
        bloqueado: false,
        tipo: 'TENTATIVA_MANIPULACAO_PRECO_PLANO',
        titulo: 'Tentativa de Alteração de Preço/Plano Bloqueada',
        mensagem:
          'Valores e planos são definidos exclusivamente no servidor e validados por assinatura criptográfica da operadora de pagamento.',
        rotaDetectada: `${url.pathname}${url.search}`.slice(0, 180),
      };
    }

    return null;
  } catch {
    return null;
  }
}

/**
 * Validação Binária Rigorosa de Foto Real (Magic Bytes + Decodificação de Pixels + Recodificação Limpa WebP).
 * Impede upload de .exe, .html, .svg (com XSS), scripts ou arquivos renomeados para .jpg/.png!
 */
export async function validarERecodificarFotoReal(arquivo: File): Promise<{
  blobLimpo: Blob;
  mimeType: 'image/webp' | 'image/jpeg';
  extensao: 'webp' | 'jpg';
}> {
  if (!arquivo) {
    throw new Error('Selecione uma foto válida.');
  }

  // 1. Bloqueia extensões perigosas ou falsas imediatamente (inclusive .svg que pode conter <script>)
  if (EXTENSOES_ARQUIVO_BLOQUEADAS.test(arquivo.name)) {
    throw new Error(
      'Arquivo bloqueado por segurança! Apenas fotos reais (JPG, PNG ou WebP) são permitidas.'
    );
  }

  const tiposAceitos = ['image/jpeg', 'image/png', 'image/webp'];
  if (!tiposAceitos.includes(arquivo.type)) {
    throw new Error('Formato inválido! Envie apenas uma foto real (JPG, PNG ou WebP).');
  }

  if (arquivo.size < 64) {
    throw new Error('Arquivo corrompido ou vazio.');
  }
  if (arquivo.size > 2 * 1024 * 1024) {
    throw new Error('A foto deve ter no máximo 2 MB.');
  }

  // 2. Inspeção dos Magic Bytes reais no cabeçalho binário (impossível burlar só renomeando .exe/.html para .jpg)
  const cabecalhoBuffer = await arquivo.slice(0, 12).arrayBuffer();
  const bytes = new Uint8Array(cabecalhoBuffer);

  const ehJpegReal = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const ehPngReal =
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a;
  const ehWebpReal =
    bytes[0] === 0x52 && // R
    bytes[1] === 0x49 && // I
    bytes[2] === 0x46 && // F
    bytes[3] === 0x46 && // F
    bytes[8] === 0x57 && // W
    bytes[9] === 0x45 && // E
    bytes[10] === 0x42 && // B
    bytes[11] === 0x50; // P

  if (!ehJpegReal && !ehPngReal && !ehWebpReal) {
    throw new Error(
      'Assinatura binária inválida! Este arquivo não é uma fotografia real (possível arquivo disfarçado bloqueado).'
    );
  }

  // 3. Decodifica os pixels reais e redesenha em Canvas limpo (destrói 100% de payloads ocultos e metadados EXIF/GPS)
  const objectUrl = URL.createObjectURL(arquivo);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () =>
        reject(new Error('O arquivo não pôde ser decodificado como uma imagem válida.'));
      el.src = objectUrl;
    });

    if (img.naturalWidth < 16 || img.naturalHeight < 16) {
      throw new Error('A imagem é pequena demais (mínimo 16x16 pixels).');
    }
    if (img.naturalWidth > 6000 || img.naturalHeight > 6000) {
      throw new Error('Dimensões da imagem excedem o limite de segurança (máx. 6000x6000).');
    }

    const maxDim = 512;
    const escala = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
    const largura = Math.max(16, Math.round(img.naturalWidth * escala));
    const altura = Math.max(16, Math.round(img.naturalHeight * escala));

    const canvas = document.createElement('canvas');
    canvas.width = largura;
    canvas.height = altura;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Não foi possível processar a imagem com segurança.');
    }

    ctx.drawImage(img, 0, 0, largura, altura);

    const blobWebp = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/webp', 0.88)
    );

    if (blobWebp && blobWebp.size > 0) {
      return { blobLimpo: blobWebp, mimeType: 'image/webp', extensao: 'webp' };
    }

    const blobJpeg = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.88)
    );
    if (!blobJpeg) {
      throw new Error('Falha ao recodificar imagem segura.');
    }
    return { blobLimpo: blobJpeg, mimeType: 'image/jpeg', extensao: 'jpg' };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Impede que mensagens de erro cruas do banco (SQL, nomes de tabelas, policies, stack traces)
 * vazem para possíveis atacantes na interface.
 */
export function mensagemErroSegura(
  err: unknown,
  fallback = 'Não foi possível concluir a operação. Verifique os dados e tente novamente.'
): string {
  const msg = String((err as any)?.message || err || '').toLowerCase();

  if (msg.includes('invalid login credentials') || msg.includes('invalid_credentials')) {
    return 'E-mail ou senha incorretos. Se sua conta foi confirmada por Link Mágico ou ainda não tem senha definida, clique em "Definir / Esqueci minha senha".';
  }
  if (msg.includes('email not confirmed')) {
    return 'Confirme o link enviado ao seu e-mail antes de entrar (ou solicite um novo link/código).';
  }
  if (msg.includes('user already registered')) {
    return 'Este e-mail já possui cadastro. Use a aba "Com Senha" ou clique em "Definir / Esqueci minha senha".';
  }
  const matchSegundos = msg.match(/after\s+(\d+)\s+seconds/);
  if (matchSegundos) {
    return `Por segurança, aguarde ${matchSegundos[1]}s antes de pedir outro e-mail. Você já pode usar o último link enviado à sua caixa de entrada!`;
  }
  if (
    msg.includes('over_email_send_rate_limit') ||
    msg.includes('rate limit') ||
    msg.includes('too many requests')
  ) {
    return 'Muitas solicitações seguidas. Aguarde cerca de 60 segundos ou use o último e-mail já enviado.';
  }
  if (
    msg.includes('bad_code_verifier') ||
    msg.includes('code challenge does not match') ||
    msg.includes('flow state')
  ) {
    return 'O link de verificação foi aberto em outro navegador/aparelho ou substituído por um clique mais recente. Solicite um novo link neste mesmo navegador.';
  }
  if (
    msg.includes('one-time token not found') ||
    msg.includes('otp_expired') ||
    msg.includes('email link is invalid or has expired') ||
    msg.includes('token has expired')
  ) {
    return 'Este link ou código único já foi usado ou expirou. Solicite um novo link ou digite o código de 6 dígitos do e-mail.';
  }
  if (msg.includes('same_password') || msg.includes('different from the old password')) {
    return 'Escolha uma senha diferente da senha atual.';
  }
  if (msg.includes('provider is not enabled')) {
    return 'O provedor Google OAuth ainda precisa ser ativado no painel do Supabase (Authentication > Providers > Google). Entre com seu Gmail abaixo!';
  }
  if (msg.includes('anti-xss') || msg.includes('malicioso')) {
    return 'Entrada bloqueada: tags HTML ou scripts não são permitidos.';
  }
  if (msg.includes('operação bloqueada') || msg.includes('42501') || msg.includes('row-level security')) {
    return 'Operação bloqueada pelas políticas de segurança do servidor.';
  }

  return fallback;
}
