import React, { useState } from 'react';
import {
  ShieldCheck,
  FileText,
  Cookie,
  Trash2,
  X,
  Download,
  AlertTriangle,
  CheckCircle2,
  Receipt,
  Lock,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import {
  lerPreferenciasCookies,
  mensagemErroSegura,
  salvarPreferenciasCookies,
} from '../lib/security';

export type PaginaLegalTipo = 'privacidade' | 'termos' | 'cookies' | 'excluir-conta';

interface PaginasLegaisModalProps {
  abaInicial: PaginaLegalTipo;
  autenticado: boolean;
  modoDemo: boolean;
  emailUsuario?: string | null;
  onFechar: () => void;
  onContaExcluida: () => Promise<void>;
  onIrParaLogin?: () => void;
}

export const PaginasLegaisModal: React.FC<PaginasLegaisModalProps> = ({
  abaInicial,
  autenticado,
  modoDemo,
  emailUsuario,
  onFechar,
  onContaExcluida,
  onIrParaLogin,
}) => {
  const [aba, setAba] = useState<PaginaLegalTipo>(abaInicial);

  // Preferências interativas de Cookies (Guia ANPD)
  const prefsIniciais = lerPreferenciasCookies();
  const [cookieAnalitico, setCookieAnalitico] = useState<boolean>(
    Boolean(prefsIniciais?.analiticos)
  );
  const [cookieFuncional, setCookieFuncional] = useState<boolean>(
    prefsIniciais?.funcionalidadesExtras !== false
  );
  const [avisoCookies, setAvisoCookies] = useState<string | null>(null);

  // Estados de Portabilidade (JSON) e Exclusão Definitiva de Conta
  const [confirmacaoTexto, setConfirmacaoTexto] = useState('');
  const [excluindo, setExcluindo] = useState(false);
  const [exportando, setExportando] = useState(false);
  const [feedbackAcao, setFeedbackAcao] = useState<{
    tipo: 'ok' | 'erro';
    texto: string;
  } | null>(null);

  const trocarAba = (nova: PaginaLegalTipo) => {
    setAba(nova);
    setFeedbackAcao(null);
    const mapaRotas: Record<PaginaLegalTipo, string> = {
      privacidade: '/privacidade',
      termos: '/termos',
      cookies: '/cookies',
      'excluir-conta': '/excluir-conta',
    };
    window.history.replaceState({}, '', mapaRotas[nova]);
  };

  const handleSalvarCookies = () => {
    salvarPreferenciasCookies({
      analiticos: cookieAnalitico,
      funcionalidadesExtras: cookieFuncional,
    });
    setAvisoCookies('✅ Preferências de cookies salvas conforme a LGPD!');
    setTimeout(() => setAvisoCookies(null), 3000);
  };

  const handleExportarDadosLGPD = async () => {
    setFeedbackAcao(null);
    if (!autenticado || modoDemo) {
      setFeedbackAcao({
        tipo: 'erro',
        texto: 'Entre na sua conta real para baixar o pacote JSON com todos os seus dados.',
      });
      return;
    }

    setExportando(true);
    try {
      const { data, error } = await supabase.functions.invoke('vida-gateway', {
        body: { action: 'export-data' },
      });
      if (error || !data?.sucesso) {
        throw error || new Error('Não foi possível gerar o arquivo de portabilidade.');
      }

      const blob = new Blob([JSON.stringify(data, null, 2)], {
        type: 'application/json;charset=utf-8',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `dados-lgpd-app-vida-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);

      setFeedbackAcao({
        tipo: 'ok',
        texto: 'Arquivo JSON de portabilidade LGPD baixado com sucesso!',
      });
    } catch (err) {
      setFeedbackAcao({
        tipo: 'erro',
        texto: mensagemErroSegura(err, 'Falha ao exportar dados.'),
      });
    } finally {
      setExportando(false);
    }
  };

  const handleExcluirContaDefinitivamente = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedbackAcao(null);

    if (!autenticado || modoDemo) {
      setFeedbackAcao({
        tipo: 'erro',
        texto: 'Faça login na sua conta real para confirmar e executar a exclusão imediata.',
      });
      return;
    }

    if (confirmacaoTexto.trim().toUpperCase() !== 'EXCLUIR') {
      setFeedbackAcao({
        tipo: 'erro',
        texto: 'Digite a palavra EXCLUIR no campo abaixo para confirmar.',
      });
      return;
    }

    setExcluindo(true);
    try {
      const { data, error } = await supabase.functions.invoke('vida-gateway', {
        body: {
          action: 'delete-account',
          confirmacao: 'EXCLUIR',
        },
      });

      if (error || !data?.sucesso) {
        throw error || new Error(data?.erro || 'Erro ao excluir conta.');
      }

      setFeedbackAcao({
        tipo: 'ok',
        texto: 'Sua conta e todos os seus dados foram apagados permanentemente.',
      });
      setTimeout(async () => {
        await onContaExcluida();
      }, 1200);
    } catch (err) {
      setFeedbackAcao({
        tipo: 'erro',
        texto: mensagemErroSegura(
          err,
          'Não foi possível excluir a conta neste instante. Tente novamente.'
        ),
      });
    } finally {
      setExcluindo(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-md flex items-center justify-center p-3 sm:p-5 overflow-y-auto">
      <div className="glass-card rounded-3xl max-w-3xl w-full max-h-[92vh] flex flex-col overflow-hidden animate-spring">
        {/* Cabeçalho Fixo */}
        <div className="px-5 sm:px-7 py-4 border-b border-slate-200/80 flex items-center justify-between gap-3 bg-white/80">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-2xl bg-emerald-100 text-emerald-800 flex items-center justify-center">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-bold text-slate-900">
                Central Jurídica, Privacidade (LGPD) & Conta
              </h2>
              <p className="text-[11px] text-slate-500">
                Conformidade Brasil (Lei nº 13.709/2018 • Marco Civil • CDC) & Google Play Store
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              window.history.replaceState({}, '', '/');
              onFechar();
            }}
            className="p-2 rounded-2xl hover:bg-slate-200/70 text-slate-600 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Navegação das 4 Páginas Obrigatórias */}
        <div className="px-5 sm:px-7 py-2.5 bg-slate-100/80 border-b border-slate-200/70 flex items-center gap-1.5 overflow-x-auto">
          <button
            type="button"
            onClick={() => trocarAba('privacidade')}
            className={`shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
              aba === 'privacidade'
                ? 'bg-slate-900 text-white shadow-xs'
                : 'bg-white text-slate-700 hover:bg-emerald-50'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            Privacidade & Nota Fiscal
          </button>

          <button
            type="button"
            onClick={() => trocarAba('termos')}
            className={`shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
              aba === 'termos'
                ? 'bg-slate-900 text-white shadow-xs'
                : 'bg-white text-slate-700 hover:bg-emerald-50'
            }`}
          >
            <FileText className="w-3.5 h-3.5" />
            Termos de Uso & CDC
          </button>

          <button
            type="button"
            onClick={() => trocarAba('cookies')}
            className={`shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
              aba === 'cookies'
                ? 'bg-slate-900 text-white shadow-xs'
                : 'bg-white text-slate-700 hover:bg-emerald-50'
            }`}
          >
            <Cookie className="w-3.5 h-3.5" />
            Cookies (ANPD)
          </button>

          <button
            type="button"
            onClick={() => trocarAba('excluir-conta')}
            className={`shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
              aba === 'excluir-conta'
                ? 'bg-rose-600 text-white shadow-xs'
                : 'bg-white text-rose-700 border border-rose-200 hover:bg-rose-50'
            }`}
          >
            <Trash2 className="w-3.5 h-3.5" />
            Excluir Conta & Dados
          </button>
        </div>

        {/* Corpo Rolável */}
        <div className="p-5 sm:p-7 overflow-y-auto space-y-5 text-xs sm:text-sm text-slate-700 leading-relaxed">
          {aba === 'privacidade' && (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl bg-emerald-50/85 border border-emerald-200 text-xs text-emerald-950">
                <strong>Resumo Transparente (LGPD — Lei nº 13.709/2018):</strong> O App VIDA coleta
                apenas o mínimo indispensável para organizar sua geladeira/despensa e criar receitas
                contra o desperdício. <strong>Jamais vendemos seus dados pessoais ou hábitos de compra.</strong>
              </div>

              <section className="space-y-1.5">
                <h3 className="font-bold text-slate-900">1. Quais dados coletamos e para qual finalidade</h3>
                <ul className="list-disc pl-5 space-y-1 text-xs">
                  <li>
                    <strong>Dados de Conta (Execução de Contrato — Art. 7º, V da LGPD):</strong> Nome,
                    endereço de e-mail e foto de perfil opcional (verificada e limpa de metadados GPS/EXIF)
                    para autenticar e sincronizar sua despensa com isolamento Row-Level Security (RLS).
                  </li>
                  <li>
                    <strong>Despensa, Receitas e Restrições Alimentares:</strong> Alimentos cadastrados,
                    datas estimadas de validade e preferências culinárias informadas por você.
                  </li>
                  <li>
                    <strong>Comandos de Voz / Microfone (`RECORD_AUDIO` — Consentimento):</strong>{' '}
                    Capturados somente quando você toca no botão de gravação (máx. 45 segundos) para
                    transcrição local ou estruturação culinária via IA (Google Gemini). Não gravamos
                    áudio em segundo plano nem mantemos arquivo permanente da sua voz.
                  </li>
                  <li>
                    <strong>Alertas no Telegram (Opcional):</strong> Caso conecte o bot, armazenamos
                    apenas seu `chat_id` e um token criptográfico revogável para enviar o resumo
                    matinal às 09h00.
                  </li>
                </ul>
              </section>

              <section className="p-4 rounded-2xl bg-sky-50/90 border border-sky-200 space-y-1.5">
                <div className="flex items-center gap-2 font-bold text-sky-950">
                  <Receipt className="w-4 h-4 text-sky-700" />
                  <span>
                    2. Direito e Privacidade ao Fotografar / Escanear Nota Fiscal (NFC-e, Cupom e EAN)
                  </span>
                </div>
                <p className="text-xs text-sky-900">
                  A câmera (`CAMERA`) só é ativada mediante sua ação direta para ler códigos de
                  barras (EAN) ou QR Code / itens de cupons fiscais (NFC-e/SAT) de suas próprias
                  compras domésticas. Aplicamos o <strong>Princípio da Minimização (Art. 6º, III da LGPD)</strong>:
                </p>
                <ul className="list-disc pl-5 text-xs text-sky-900 space-y-1">
                  <li>
                    Extraímos <strong>exclusivamente o nome e a quantidade dos alimentos</strong> para
                    preencher sua despensa;
                  </li>
                  <li>
                    <strong>Descarte automático de dados sensíveis/fiscais:</strong> nosso filtro
                    remove automaticamente <strong>CPF na nota</strong>, CNPJ, chave fiscal de 44
                    dígitos e dados de cartão antes do cadastro — nenhuma imagem bruta da sua nota
                    fiscal fica salva em nossos servidores.
                  </li>
                </ul>
              </section>

              <section className="space-y-1.5">
                <h3 className="font-bold text-slate-900">3. Operadores, Segurança e Retenção Legal</h3>
                <p className="text-xs">
                  Utilizamos infraestrutura criptografada (HTTPS/TLS, OAuth PKCE e RLS no Supabase),
                  processamento de IA culinária via Google Gemini API e pagamentos via Stripe / Google
                  Play Billing (não armazenamos número completo de cartão de crédito). Conforme o{' '}
                  <strong>Art. 15 do Marco Civil da Internet (Lei nº 12.965/2014)</strong>, registros
                  técnicos de acesso são mantidos sob sigilo pelo prazo legal de 6 meses.
                </p>
              </section>

              <section className="space-y-1.5">
                <h3 className="font-bold text-slate-900">4. Seus Direitos como Titular (Art. 18 da LGPD)</h3>
                <p className="text-xs">
                  Você pode, a qualquer momento e sem qualquer custo, visualizar, corrigir, exportar todos
                  os seus dados em formato JSON (portabilidade) ou <strong>excluir permanentemente sua
                  conta e dados</strong> diretamente na aba{' '}
                  <button
                    type="button"
                    onClick={() => trocarAba('excluir-conta')}
                    className="text-rose-600 font-bold underline cursor-pointer"
                  >
                    Excluir Conta & Dados
                  </button>
                  . Canal de atendimento de privacidade (Encarregado/LGPD):{' '}
                  <strong>privacidade@appvida.com.br</strong>.
                </p>
              </section>
            </div>
          )}

          {aba === 'termos' && (
            <div className="space-y-4">
              <section className="space-y-1.5">
                <h3 className="font-bold text-slate-900">1. Objeto do Aplicativo VIDA</h3>
                <p className="text-xs">
                  O App VIDA é um assistente doméstico de organização de despensa, controle visual de
                  validades e sugestão de receitas culinárias para redução do desperdício de alimentos.
                </p>
              </section>

              <section className="p-4 rounded-2xl bg-amber-50 border border-amber-200 space-y-1.5">
                <h3 className="font-bold text-amber-950">
                  2. Aviso Importante de Segurança Alimentar, Alergênicos (ANVISA) e IA Generativa
                </h3>
                <p className="text-xs text-amber-900">
                  Os prazos de conservação sugeridos pelo catálogo e as receitas estruturadas por
                  Inteligência Artificial têm caráter <strong>estritamente informativo e culinário</strong>,
                  não substituindo orientação nutricional/médica nem a data oficial impressa pelo
                  fabricante:
                </p>
                <ul className="list-disc pl-5 text-xs text-amber-900 space-y-1">
                  <li>
                    Sempre verifique odor, textura, aparência e integridade da embalagem antes de
                    consumir qualquer alimento;
                  </li>
                  <li>
                    <strong>Pessoas alérgicas, celíacas, intolerantes à lactose ou diabéticas:</strong>{' '}
                    confiram sempre os rótulos originais das embalagens (RDC ANVISA sobre alergênicos),
                    pois a IA pode cometer imprecisões. Caso encontre qualquer erro em uma receita,
                    utilize o botão <strong>"Denunciar receita / IA"</strong> disponível em cada card.
                  </li>
                </ul>
              </section>

              <section className="space-y-1.5">
                <h3 className="font-bold text-slate-900">
                  3. Período de Teste Único (30 Dias), Assinatura VIDA Pro e Direito de Arrependimento (CDC)
                </h3>
                <ul className="list-disc pl-5 text-xs space-y-1">
                  <li>
                    <strong>Teste Único de 1 Mês (30 Dias) no VIDA Pro:</strong> cada nova conta
                    recebe 30 dias corridos de acesso integral aos recursos do VIDA Pro, vinculados
                    e concedidos uma única vez por endereço de e-mail cadastrado. Não há plano
                    permanente sem assinatura nem modo de acesso limitado: encerrados os 30 dias, é
                    necessário assinar o VIDA Pro para continuar utilizando o aplicativo.
                  </li>
                  <li>
                    <strong>Assinatura VIDA Pro:</strong> oferecida nos ciclos Mensal (R$ 14,90/mês)
                    ou Anual (R$ 119,90/ano), com renovação automática até o cancelamento pelo
                    assinante.
                  </li>
                  <li>
                    <strong>Direito Legal de Arrependimento (Art. 49 da Lei nº 8.078/1990 — CDC):</strong>{' '}
                    em contratações pagas realizadas online ou no aplicativo, fica assegurado ao
                    consumidor o direito legal de arrependimento com reembolso integral dentro do
                    prazo estabelecido pelo Art. 49 do Código de Defesa do Consumidor a contar da
                    contratação, além da possibilidade de cancelar renovações futuras a qualquer
                    momento sem multa.
                  </li>
                </ul>
              </section>

              <section className="space-y-1.5">
                <h3 className="font-bold text-slate-900">4. Uso Aceitável e Segurança</h3>
                <p className="text-xs">
                  É proibido criar contas automatizadas ou descartáveis para burlar cotas, enviar
                  arquivos maliciosos, tentar explorar APIs ou publicar conteúdo ofensivo. Foro eleito:
                  comarca do domicílio do consumidor no Brasil, conforme o art. 101, I do CDC.
                </p>
              </section>
            </div>
          )}

          {aba === 'cookies' && (
            <div className="space-y-4">
              <p className="text-xs">
                Seguindo o <strong>Guia Orientativo de Cookies e Proteção de Dados Pessoais da ANPD</strong>,
                detalhamos abaixo cada categoria de armazenamento usada no navegador/WebView e
                permitimos que você altere sua escolha a qualquer instante:
              </p>

              <div className="space-y-3">
                <div className="p-4 rounded-2xl bg-white border border-slate-200 flex items-start justify-between gap-4">
                  <div>
                    <p className="text-xs font-bold text-slate-900">
                      1. Estritamente Necessários (Sessão PKCE & Segurança)
                    </p>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Mantêm seu token de login criptografado (`sb-*-auth-token`), proteção contra
                      interceptação de código OAuth PKCE e registro da sua escolha neste painel. Não
                      podem ser desligados pois o login não funcionaria.
                    </p>
                  </div>
                  <span className="px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold shrink-0">
                    Sempre Ativo
                  </span>
                </div>

                <label className="p-4 rounded-2xl bg-white border border-slate-200 flex items-start justify-between gap-4 cursor-pointer">
                  <div>
                    <p className="text-xs font-bold text-slate-900">
                      2. Preferências de Interface e Bancada
                    </p>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Lembram filtros recentes de despensa e ajustes visuais locais no seu aparelho.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={cookieFuncional}
                    onChange={(e) => setCookieFuncional(e.target.checked)}
                    className="accent-emerald-600 w-4 h-4 mt-1 shrink-0"
                  />
                </label>

                <label className="p-4 rounded-2xl bg-white border border-slate-200 flex items-start justify-between gap-4 cursor-pointer">
                  <div>
                    <p className="text-xs font-bold text-slate-900">
                      3. Métricas Anônimas de Desempenho (Opt-in — Desligado por Padrão)
                    </p>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Ajudam a medir velocidade de carregamento das telas sem identificar alimentos
                      individuais nem exibir anúncios de terceiros.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={cookieAnalitico}
                    onChange={(e) => setCookieAnalitico(e.target.checked)}
                    className="accent-emerald-600 w-4 h-4 mt-1 shrink-0"
                  />
                </label>
              </div>

              {avisoCookies && (
                <div className="p-3 rounded-2xl bg-emerald-100 text-emerald-900 text-xs font-bold text-center">
                  {avisoCookies}
                </div>
              )}

              <button
                type="button"
                onClick={handleSalvarCookies}
                className="w-full py-3 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
              >
                Salvar Minhas Preferências de Cookies
              </button>
            </div>
          )}

          {aba === 'excluir-conta' && (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 space-y-1.5">
                <h3 className="font-bold text-rose-950 flex items-center gap-2">
                  <Trash2 className="w-4 h-4 text-rose-600" />
                  Portal Oficial de Exclusão de Conta e Dados — App VIDA
                </h3>
                <p className="text-xs text-rose-900">
                  Em cumprimento ao <strong>Art. 18, VI da LGPD</strong> e à{' '}
                  <strong>Política de Exclusão de Contas da Google Play Store</strong>, você pode
                  exportar seus dados ou apagar permanentemente sua conta abaixo.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="p-3.5 rounded-2xl bg-white border border-slate-200 space-y-1">
                  <p className="font-bold text-slate-900">🗑️ Dados apagados imediatamente:</p>
                  <ul className="list-disc pl-4 text-[11px] text-slate-600 space-y-0.5">
                    <li>Credenciais de login, nome, e-mail e token do Telegram;</li>
                    <li>Foto de perfil armazenada no bucket `avatars`;</li>
                    <li>Todos os itens da despensa, receitas criadas e lista de compras.</li>
                  </ul>
                </div>
                <div className="p-3.5 rounded-2xl bg-white border border-slate-200 space-y-1">
                  <p className="font-bold text-slate-900">⚖️ Retenção legal obrigatória:</p>
                  <ul className="list-disc pl-4 text-[11px] text-slate-600 space-y-0.5">
                    <li>Logs técnicos de segurança por 6 meses (Art. 15 do Marco Civil), sem perfil;</li>
                    <li>Registros fiscais/contábeis de pagamentos realizados (Art. 16, I da LGPD).</li>
                  </ul>
                </div>
              </div>

              {feedbackAcao && (
                <div
                  className={`p-3.5 rounded-2xl text-xs font-bold flex items-start gap-2 ${
                    feedbackAcao.tipo === 'ok'
                      ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                      : 'bg-rose-50 text-rose-800 border border-rose-200'
                  }`}
                >
                  {feedbackAcao.tipo === 'ok' ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  )}
                  <span>{feedbackAcao.texto}</span>
                </div>
              )}

              {autenticado && !modoDemo ? (
                <div className="space-y-4">
                  {/* Portabilidade antes de apagar */}
                  <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <p className="text-xs font-bold text-slate-900">
                        Deseja guardar uma cópia antes de excluir? (Portabilidade LGPD)
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Conta conectada: <strong>{emailUsuario || 'Autenticada'}</strong>
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={exportando}
                      onClick={handleExportarDadosLGPD}
                      className="px-4 py-2.5 rounded-xl bg-white hover:bg-emerald-50 border border-slate-300 text-slate-800 text-xs font-bold inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5 text-emerald-600" />
                      {exportando ? 'Gerando JSON...' : 'Baixar Meus Dados (JSON)'}
                    </button>
                  </div>

                  {/* Confirmação de Exclusão Irreversível */}
                  <form
                    onSubmit={handleExcluirContaDefinitivamente}
                    className="p-4 rounded-2xl bg-white border-2 border-rose-200 space-y-3"
                  >
                    <p className="text-xs font-bold text-slate-900">
                      Confirmação de Exclusão Irreversível
                    </p>
                    <p className="text-[11px] text-slate-600">
                      Nota: se você possuir uma assinatura VIDA Pro ativa na Stripe ou Google Play,
                      lembre-se também de cancelar a renovação na loja/operadora. Para apagar sua
                      conta agora, digite <strong>EXCLUIR</strong> abaixo:
                    </p>
                    <input
                      type="text"
                      required
                      value={confirmacaoTexto}
                      onChange={(e) => setConfirmacaoTexto(e.target.value)}
                      placeholder='Digite EXCLUIR para confirmar'
                      className="w-full px-3.5 py-2.5 rounded-xl bg-rose-50/40 border border-rose-300 text-xs font-bold focus:outline-none focus:ring-2 focus:ring-rose-500"
                    />
                    <button
                      type="submit"
                      disabled={excluindo}
                      className="w-full py-3 rounded-2xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                    >
                      <Trash2 className="w-4 h-4" />
                      {excluindo
                        ? 'Apagando conta e dados no servidor...'
                        : 'Excluir Minha Conta e Todos os Meus Dados Permanentemente'}
                    </button>
                  </form>
                </div>
              ) : (
                <div className="p-4 rounded-2xl bg-white border border-slate-200 space-y-3">
                  <div className="flex items-start gap-2.5">
                    <Lock className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      <p className="text-xs font-bold text-slate-900">
                        Como excluir sua conta (mesmo após desinstalar o aplicativo)
                      </p>
                      <p className="text-[11px] text-slate-600">
                        1. Entre com sua conta Google ou Link por E-mail clicando no botão abaixo e
                        confirme a exclusão instantânea em 1 clique nesta mesma tela; <strong>ou</strong>
                        <br />
                        2. Envie um e-mail do endereço cadastrado para{' '}
                        <strong>privacidade@appvida.com.br</strong> com o assunto{' '}
                        <em>"Exclusão de Conta LGPD"</em> (atendimento em até 48h úteis).
                      </p>
                    </div>
                  </div>
                  {onIrParaLogin && (
                    <button
                      type="button"
                      onClick={() => {
                        window.history.replaceState({}, '', '/');
                        onFechar();
                        onIrParaLogin();
                      }}
                      className="w-full py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
                    >
                      Fazer Login para Excluir Minha Conta Agora
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
