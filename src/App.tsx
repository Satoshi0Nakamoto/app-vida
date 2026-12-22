import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Leaf,
  LayoutGrid,
  Refrigerator,
  BookOpen,
  User,
  Crown,
  ShieldAlert,
  Lock,
  KeyRound,
  CheckCircle2,
  AlertTriangle,
  Receipt,
  Keyboard,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import { obterHeadersJsonAutenticados, supabase } from './lib/supabase';
import {
  inspecionarUrlSuspeita,
  mensagemErroSegura,
  obterAvatarUrlSegura,
  sanitizarNumeroPositivo,
  sanitizarTextoCurto,
  sanitizarTextoMultilinha,
  validarSenhaForteAntiVazamento,
  type AlertaSegurancaUrl,
} from './lib/security';
import type {
  AbaAtiva,
  AbatimentoReceitaConfirmado,
  CozinhaAtividade,
  CozinhaResumo,
  DueloMercadosResumo,
  EstoqueItem,
  ItemListaCompras,
  LocalArmazenamento,
  NotaFiscalItemRegistro,
  NotaFiscalRegistro,
  PerfilUsuario,
  PrevisaoDuracaoEssencial,
  ProdutoReferencia,
  Receita,
  RespostaModoPrateleira,
  VariacaoPrecoIngrediente,
} from './types/vida';
import type { NotaFiscalProcessada } from './lib/notaFiscalParser';
import {
  CATALOGO_FALLBACK,
  DURACAO_TRIAL_PRO_DIAS,
  avaliarStatusAssinaturaTrial,
  calcularDueloMercadosLocal,
  calcularPrevisoesDuracaoLocal,
  calcularVariacoesPrecoLocal,
  consolidarListaEstoqueLocal,
  detectarPerguntaModoPrateleira,
  diasSugeridosPorLocal,
  encontrarProdutoReferencia,
  gerarChaveMemoriaFoto,
  gerarChaveNomeProduto,
  montarRespostaModoPrateleira,
  normalizarEmailConta,
  normalizarLocalFisico,
  normalizarTexto,
  saoMesmoAgrupamentoEstoque,
  somarDiasISO,
  somarDiasNaValidadeISO,
  sugerirLocalArmazenamentoAutomatico,
  type CicloDuracaoLocal,
} from './lib/vidaUtils';
import { LandingAuth } from './components/LandingAuth';
import { VisaoGeralTab } from './components/VisaoGeralTab';
import { DespensaTab } from './components/DespensaTab';
import { ReceitasTab } from './components/ReceitasTab';
import { PerfilAssinaturaTab } from './components/PerfilAssinaturaTab';
import { ModoCozinhaModal } from './components/ModoCozinhaModal';
import { AbaterEstoqueModal } from './components/AbaterEstoqueModal';
import { CriadorVozModal } from './components/CriadorVozModal';
import { PaywallProModal } from './components/PaywallProModal';
import { CookieConsentBanner } from './components/CookieConsentBanner';
import { PaginasLegaisModal, type PaginaLegalTipo } from './components/PaginasLegaisModal';
import { GastosComprasTab } from './components/GastosComprasTab';
import { ImportarNotaModal, type ItemNotaConfirmado } from './components/ImportarNotaModal';
import { CompartilharCozinhaModal } from './components/CompartilharCozinhaModal';
import {
  encontrarItemEstoquePorNome,
  parseComandoTextoEstoqueDeterministico,
  pesoPadraoPacoteGramas,
  type AcaoEstoqueExtraida,
  type SnapshotItemReversao,
} from './lib/comandoTextoEstoque';

function detectarRotaLegalUrl(url: URL): PaginaLegalTipo | null {
  const path = url.pathname.toLowerCase().replace(/\/+$/, '');
  const paramLegal = (
    url.searchParams.get('legal') ||
    url.searchParams.get('pagina') ||
    ''
  ).toLowerCase();

  if (
    path === '/privacidade' ||
    path === '/politica-de-privacidade' ||
    paramLegal === 'privacidade'
  ) {
    return 'privacidade';
  }
  if (path === '/termos' || path === '/termos-de-uso' || paramLegal === 'termos') {
    return 'termos';
  }
  if (path === '/cookies' || path === '/politica-de-cookies' || paramLegal === 'cookies') {
    return 'cookies';
  }
  if (
    path === '/excluir-conta' ||
    path === '/delete-account' ||
    paramLegal === 'excluir-conta'
  ) {
    return 'excluir-conta';
  }
  return null;
}

const PERFIL_DEMO_INICIAL: PerfilUsuario = {
  id: '00000000-0000-4000-8000-000000000001',
  email: 'kelvin@appvida.com',
  nome: 'Kelvin',
  plano: 'pro',
  assinatura_status: 'trialing',
  ciclo_plano: 'anual',
  receitas_criadas_count: 0,
  notas_lidas_mes: 0,
  receitas_bonus_indique: 0,
  itens_salvos_count: 11,
  itens_descartados_count: 1,
  valor_economizado_brl: 118.4,
  pessoas_na_casa: 2,
  restricoes_alimentares: [],
  telegram_chat_id: null,
  telegram_username: null,
  alertas_ativos: true,
  codigo_indicacao: 'VIDAKELV',
  casa_compartilhada_codigo: null,
};

const ESTOQUE_DEMO_INICIAL: EstoqueItem[] = [
  {
    id: 'demo-est-1',
    user_id: PERFIL_DEMO_INICIAL.id,
    produto_referencia_id: null,
    nome_exibicao: 'Arroz Branco',
    categoria: 'Mercearia',
    quantidade: 2,
    peso_volume_unitario: 1,
    unidade_medida: 'kg',
    local_armazenamento: 'armario',
    data_validade: somarDiasISO(120),
    aberto_em: null,
    medidor_nome: 'Pote medidor',
    medidor_gramas: 40,
    valor_estimado_brl: 15.0,
    monitorar_falta: true,
    unidades_abertas: 1,
    status: 'disponivel',
  },
  {
    id: 'demo-est-2',
    user_id: PERFIL_DEMO_INICIAL.id,
    produto_referencia_id: null,
    nome_exibicao: 'Peito de Frango',
    categoria: 'Carnes & Aves',
    quantidade: 1,
    peso_volume_unitario: 500,
    unidade_medida: 'g',
    local_armazenamento: 'geladeira',
    data_validade: somarDiasISO(1),
    aberto_em: null,
    medidor_nome: null,
    medidor_gramas: null,
    valor_estimado_brl: 18.5,
    status: 'disponivel',
  },
  {
    id: 'demo-est-3',
    user_id: PERFIL_DEMO_INICIAL.id,
    produto_referencia_id: null,
    nome_exibicao: 'Tomate',
    categoria: 'Hortifruti',
    quantidade: 4,
    peso_volume_unitario: null,
    unidade_medida: 'un',
    local_armazenamento: 'geladeira',
    data_validade: somarDiasISO(2),
    aberto_em: null,
    medidor_nome: null,
    medidor_gramas: null,
    valor_estimado_brl: 8.9,
    status: 'disponivel',
  },
  {
    id: 'demo-est-4',
    user_id: PERFIL_DEMO_INICIAL.id,
    produto_referencia_id: null,
    nome_exibicao: 'Leite Integral',
    categoria: 'Laticínios',
    quantidade: 2,
    peso_volume_unitario: 1,
    unidade_medida: 'L',
    local_armazenamento: 'geladeira',
    data_validade: somarDiasISO(2),
    aberto_em: somarDiasISO(0),
    medidor_nome: null,
    medidor_gramas: null,
    valor_estimado_brl: 11.8,
    monitorar_falta: true,
    unidades_abertas: 1,
    status: 'disponivel',
  },
  {
    id: 'demo-est-5',
    user_id: PERFIL_DEMO_INICIAL.id,
    produto_referencia_id: null,
    nome_exibicao: 'Ovos',
    categoria: 'Laticínios & Ovos',
    quantidade: 8,
    peso_volume_unitario: null,
    unidade_medida: 'un',
    local_armazenamento: 'geladeira',
    data_validade: somarDiasISO(9),
    aberto_em: null,
    medidor_nome: null,
    medidor_gramas: null,
    valor_estimado_brl: 13.9,
    status: 'disponivel',
  },
];

interface ResultadoCallbackUrl {
  erro: string | null;
  modoRecuperacao: boolean;
}

let promessaCallbackUnica: Promise<ResultadoCallbackUrl> | null = null;
let chaveUrlProcessada: string | null = null;

/**
 * Executa a troca do código PKCE / token_hash / hash implícito EXATAMENTE UMA VEZ por carregamento,
 * impedindo que o React.StrictMode dispare chamadas concorrentes que invalidavam o code_verifier.
 */
function executarTrocaCallbackUnica(hrefInicial: string): Promise<ResultadoCallbackUrl> {
  if (promessaCallbackUnica && chaveUrlProcessada === hrefInicial) {
    return promessaCallbackUnica;
  }

  const url = new URL(hrefInicial);
  const hashParams = new URLSearchParams(url.hash.replace(/^#/, ''));
  const code = url.searchParams.get('code');
  const tokenHash = url.searchParams.get('token_hash');
  const tipoOtp = (url.searchParams.get('type') || hashParams.get('type') || '').toLowerCase();
  const fluxo = (url.searchParams.get('fluxo') || '').toLowerCase();
  const modoRecuperacao = fluxo === 'recuperar-senha' || tipoOtp === 'recovery';

  const errorDesc =
    url.searchParams.get('error_description') ||
    hashParams.get('error_description') ||
    url.searchParams.get('error') ||
    hashParams.get('error');

  const accessTokenHash = hashParams.get('access_token');
  const refreshTokenHash = hashParams.get('refresh_token');

  const temCallback =
    Boolean(code) ||
    Boolean(tokenHash) ||
    Boolean(errorDesc) ||
    Boolean(accessTokenHash) ||
    url.pathname.startsWith('/auth/callback');

  if (!temCallback) {
    if (promessaCallbackUnica) {
      return promessaCallbackUnica;
    }
    return Promise.resolve({ erro: null, modoRecuperacao: false });
  }

  chaveUrlProcessada = hrefInicial;
  // Limpa imediatamente códigos sensíveis da URL antes de qualquer segunda montagem do React.StrictMode
  window.history.replaceState({}, '', '/');

  promessaCallbackUnica = (async (): Promise<ResultadoCallbackUrl> => {
    if (errorDesc) {
      return {
        erro: mensagemErroSegura(decodeURIComponent(errorDesc.replace(/\+/g, ' '))),
        modoRecuperacao: false,
      };
    }

    if (code) {
      const { error } = await supabase.auth.exchangeCodeForSession(code);
      if (error) {
        const { data: sessaoAtual } = await supabase.auth.getSession();
        if (!sessaoAtual.session) {
          return {
            erro: mensagemErroSegura(
              error,
              'O link de autenticação expirou ou foi aberto em outro navegador (proteção PKCE).'
            ),
            modoRecuperacao: false,
          };
        }
      }
      return { erro: null, modoRecuperacao };
    }

    if (tokenHash) {
      const tiposValidos = ['email', 'magiclink', 'signup', 'recovery', 'invite', 'email_change'];
      const otpType = (tiposValidos.includes(tipoOtp) ? tipoOtp : 'email') as
        | 'email'
        | 'magiclink'
        | 'signup'
        | 'recovery'
        | 'invite'
        | 'email_change';
      const { error } = await supabase.auth.verifyOtp({
        token_hash: tokenHash,
        type: otpType,
      });
      if (error) {
        return {
          erro: mensagemErroSegura(error, 'Link de verificação expirado ou já utilizado.'),
          modoRecuperacao: false,
        };
      }
      return { erro: null, modoRecuperacao };
    }

    if (accessTokenHash && refreshTokenHash) {
      const { error } = await supabase.auth.setSession({
        access_token: accessTokenHash,
        refresh_token: refreshTokenHash,
      });
      if (error) {
        return {
          erro: mensagemErroSegura(error, 'Não foi possível validar o token de acesso.'),
          modoRecuperacao: false,
        };
      }
      return { erro: null, modoRecuperacao };
    }

    return { erro: null, modoRecuperacao: false };
  })();

  return promessaCallbackUnica;
}

const CHAVE_DEMO_STORAGE = 'vida_demo_bancada_v1';
const CHAVE_FOTOS_DEMO_STORAGE = 'vida_fotos_produtos_v1';
const CHAVE_LOCAIS_STORAGE = 'vida_locais_produtos_v1';
const CHAVE_CICLOS_DURACAO_STORAGE = 'vida_ciclos_duracao_v1';

function lerCiclosDuracaoLocais(): CicloDuracaoLocal[] {
  try {
    const bruto = localStorage.getItem(CHAVE_CICLOS_DURACAO_STORAGE);
    if (!bruto) return [];
    const parsed = JSON.parse(bruto);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function gravarCiclosDuracaoLocais(lista: CicloDuracaoLocal[]) {
  try {
    localStorage.setItem(CHAVE_CICLOS_DURACAO_STORAGE, JSON.stringify(lista.slice(-200)));
  } catch {
    // fallback silencioso
  }
}

function lerMapaLocaisLocal(): Record<string, 'geladeira' | 'freezer' | 'armario'> {
  try {
    const bruto = localStorage.getItem(CHAVE_LOCAIS_STORAGE);
    if (!bruto) return {};
    const parsed = JSON.parse(bruto);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function gravarMapaLocaisLocal(mapa: Record<string, 'geladeira' | 'freezer' | 'armario'>) {
  try {
    localStorage.setItem(CHAVE_LOCAIS_STORAGE, JSON.stringify(mapa));
  } catch {
    // fallback silencioso
  }
}

function lerMapaFotosDemo(): Record<string, string> {
  try {
    const bruto = localStorage.getItem(CHAVE_FOTOS_DEMO_STORAGE);
    if (!bruto) return {};
    const parsed = JSON.parse(bruto);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function gravarMapaFotosDemo(mapa: Record<string, string>) {
  try {
    localStorage.setItem(CHAVE_FOTOS_DEMO_STORAGE, JSON.stringify(mapa));
  } catch {
    // fallback silencioso se quota excedida
  }
}

interface EstadoDemoSalvo {
  ativo: boolean;
  migradoParaUid?: string | null;
  perfil: PerfilUsuario;
  estoque: EstoqueItem[];
  receitasLocais: Receita[];
  listaCompras: ItemListaCompras[];
  notasFiscais?: NotaFiscalRegistro[];
  itensNotas?: NotaFiscalItemRegistro[];
}

function lerEstadoDemoSalvo(): EstadoDemoSalvo | null {
  try {
    const bruto = localStorage.getItem(CHAVE_DEMO_STORAGE);
    if (!bruto) return null;
    const obj = JSON.parse(bruto);
    if (!obj || typeof obj !== 'object') return null;
    return {
      ativo: Boolean(obj.ativo),
      migradoParaUid: obj.migradoParaUid || null,
      perfil: obj.perfil ? { ...PERFIL_DEMO_INICIAL, ...obj.perfil } : PERFIL_DEMO_INICIAL,
      estoque: Array.isArray(obj.estoque) ? obj.estoque : ESTOQUE_DEMO_INICIAL,
      receitasLocais: Array.isArray(obj.receitasLocais) ? obj.receitasLocais : [],
      listaCompras: Array.isArray(obj.listaCompras) ? obj.listaCompras : [],
      notasFiscais: Array.isArray(obj.notasFiscais) ? obj.notasFiscais : [],
      itensNotas: Array.isArray(obj.itensNotas) ? obj.itensNotas : [],
    };
  } catch {
    return null;
  }
}

function gravarEstadoDemoSalvo(parcial: Partial<EstadoDemoSalvo>) {
  try {
    const atual = lerEstadoDemoSalvo() || {
      ativo: false,
      migradoParaUid: null,
      perfil: PERFIL_DEMO_INICIAL,
      estoque: ESTOQUE_DEMO_INICIAL,
      receitasLocais: [],
      listaCompras: [],
    };
    localStorage.setItem(CHAVE_DEMO_STORAGE, JSON.stringify({ ...atual, ...parcial }));
  } catch {
    // fallback silencioso se storage restrito
  }
}

export const App: React.FC = () => {
  const [userIdAuth, setUserIdAuth] = useState<string | null>(null);
  const [modoDemo, setModoDemo] = useState(false);
  const [agoraTickMs, setAgoraTickMs] = useState<number>(() => Date.now());
  const [carregandoSessao, setCarregandoSessao] = useState(true);
  const [processandoCallbackGoogle, setProcessandoCallbackGoogle] = useState(false);
  const [erroCallbackAuth, setErroCallbackAuth] = useState<string | null>(null);
  const [statusSalvamento, setStatusSalvamento] = useState<
    'ocioso' | 'salvando' | 'salvo' | 'erro'
  >('ocioso');
  const [erroSalvamentoTexto, setErroSalvamentoTexto] = useState<string | null>(null);
  const [modalDefinirSenhaAberto, setModalDefinirSenhaAberto] = useState(false);
  const [novaSenhaModal, setNovaSenhaModal] = useState('');
  const [confirmarSenhaModal, setConfirmarSenhaModal] = useState('');
  const [salvandoSenhaModal, setSalvandoSenhaModal] = useState(false);
  const [feedbackSenhaModal, setFeedbackSenhaModal] = useState<{
    tipo: 'ok' | 'erro';
    texto: string;
  } | null>(null);

  const [abaAtiva, setAbaAtiva] = useState<AbaAtiva>('visao-geral');
  const [catalogo, setCatalogo] = useState<ProdutoReferencia[]>(CATALOGO_FALLBACK);
  const [perfil, setPerfil] = useState<PerfilUsuario>(PERFIL_DEMO_INICIAL);
  const [estoque, setEstoque] = useState<EstoqueItem[]>([]);
  const estoqueRef = useRef<EstoqueItem[]>([]);
  const [mapaFotosProdutos, setMapaFotosProdutos] = useState<Record<string, string>>(() =>
    lerMapaFotosDemo()
  );
  const mapaFotosRef = useRef<Record<string, string>>(mapaFotosProdutos);
  const [receitas, setReceitas] = useState<Receita[]>([]);
  const [listaCompras, setListaCompras] = useState<ItemListaCompras[]>([]);
  const [notasFiscais, setNotasFiscais] = useState<NotaFiscalRegistro[]>([]);
  const [itensNotasFiscais, setItensNotasFiscais] = useState<NotaFiscalItemRegistro[]>([]);
  const [variacoesPrecoSql, setVariacoesPrecoSql] = useState<VariacaoPrecoIngrediente[]>([]);
  const [duelosMercadosSql, setDuelosMercadosSql] = useState<DueloMercadosResumo[]>([]);
  const [previsoesDuracaoSql, setPrevisoesDuracaoSql] = useState<PrevisaoDuracaoEssencial[]>([]);
  const [ciclosDuracaoLocais, setCiclosDuracaoLocais] = useState<CicloDuracaoLocal[]>(() =>
    lerCiclosDuracaoLocais()
  );
  const [respostaModoPrateleira, setRespostaModoPrateleira] =
    useState<RespostaModoPrateleira | null>(null);
  const [mapaLocaisProdutos, setMapaLocaisProdutos] = useState<
    Record<string, 'geladeira' | 'freezer' | 'armario'>
  >(() => lerMapaLocaisLocal());

  // Cozinha Compartilhada Estilo Google Drive + Realtime + Toast Desfazer 8s
  const [cozinhas, setCozinhas] = useState<CozinhaResumo[]>([
    {
      id: 'demo-cozinha-1',
      nome: 'Casa da Família',
      owner_id: PERFIL_DEMO_INICIAL.id,
      papel: 'dono',
    },
  ]);
  const [cozinhaAtivaId, setCozinhaAtivaId] = useState<string>('demo-cozinha-1');
  const [atividadesCozinha, setAtividadesCozinha] = useState<CozinhaAtividade[]>([]);
  const [compartilharCozinhaAberto, setCompartilharCozinhaAberto] = useState(false);
  const [toastDesfazer, setToastDesfazer] = useState<{
    resumo: string;
    historicoId?: string | null;
    snapshot: SnapshotItemReversao[];
    idsCriados: string[];
  } | null>(null);
  const timerToastRef = useRef<number | null>(null);

  const cozinhaAtiva =
    cozinhas.find((c) => c.id === cozinhaAtivaId) || cozinhas[0] || null;
  const somenteLeituraCozinha = cozinhaAtiva?.papel === 'visualizador';

  useEffect(() => {
    const timer = window.setInterval(() => {
      setAgoraTickMs(Date.now());
    }, 30000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    estoqueRef.current = estoque;
  }, [estoque]);

  useEffect(() => {
    mapaFotosRef.current = mapaFotosProdutos;
  }, [mapaFotosProdutos]);

  const buscarFotoSalvaProduto = useCallback(
    (alvo: { nome_exibicao: string; codigo_ean?: string | null; foto_url?: string | null }) => {
      if (alvo.foto_url) return alvo.foto_url;
      const mapa = mapaFotosRef.current;
      const chavePrincipal = gerarChaveMemoriaFoto(alvo);
      const chaveNome = gerarChaveNomeProduto(alvo.nome_exibicao);
      return mapa[chavePrincipal] || mapa[chaveNome] || null;
    },
    []
  );

  const registrarPreferenciaLocalMemoria = useCallback(
    (
      alvo: {
        nome?: string | null;
        ingrediente_base?: string | null;
        codigo_ean?: string | null;
        codigo_loja?: string | null;
      },
      localEscolhido: LocalArmazenamento
    ) => {
      const locNorm = normalizarLocalFisico(localEscolhido);
      setMapaLocaisProdutos((prev) => {
        const next = { ...prev };
        const chNome = gerarChaveNomeProduto(alvo.nome || '');
        const chIng = gerarChaveNomeProduto(alvo.ingrediente_base || '');
        if (chNome) next[chNome] = locNorm;
        if (chIng) next[chIng] = locNorm;
        if (alvo.codigo_ean) next[`ean:${alvo.codigo_ean.trim()}`] = locNorm;
        if (alvo.codigo_loja) next[`loja:${alvo.codigo_loja.trim()}`] = locNorm;
        gravarMapaLocaisLocal(next);
        return next;
      });
    },
    []
  );

  const registrarCicloDuracaoLocal = useCallback((item: EstoqueItem, unidadesBaixadas = 1) => {
    const inicioStr = String(
      item.aberto_em || (item.created_at ? item.created_at.slice(0, 10) : '') || ''
    ).slice(0, 10);
    let diasObs = 7;
    if (/^\d{4}-\d{2}-\d{2}$/.test(inicioStr)) {
      const diff = Math.round(
        (Date.now() - new Date(`${inicioStr}T12:00:00`).getTime()) / 86400000
      );
      diasObs = Math.max(1, Math.min(180, Math.round(diff / Math.max(0.5, unidadesBaixadas)) || 7));
    }
    const chave = gerarChaveNomeProduto(item.nome_exibicao);
    if (!chave) return;
    setCiclosDuracaoLocais((prev) => {
      const next = [
        ...prev,
        {
          produto_chave: chave,
          dias_duracao: diasObs,
          data_evento: somarDiasISO(0),
        },
      ];
      gravarCiclosDuracaoLocais(next);
      return next;
    });
  }, []);

  const recarregarInteligenciaPrecosSupabase = useCallback(
    async (uid: string, cozId: string | null) => {
      try {
        let qVar = supabase.from('vw_ultimo_preco_e_variacao').select('*');
        qVar = cozId ? qVar.eq('cozinha_id', cozId) : qVar.eq('user_id', uid);

        let qPrev = supabase.from('vw_previsao_duracao_essenciais').select('*');
        qPrev = cozId ? qPrev.eq('cozinha_id', cozId) : qPrev.eq('user_id', uid);

        const [{ data: varDb }, { data: dueloDb }, { data: prevDb }] = await Promise.all([
          qVar,
          supabase.rpc('fn_duelo_mercados', {
            p_user_id: uid,
            p_cozinha_id: cozId,
          }),
          qPrev,
        ]);

        if (Array.isArray(varDb)) {
          setVariacoesPrecoSql(
            varDb.map((v: any) => ({
              ...v,
              ultimo_preco_unitario: Number(v.ultimo_preco_unitario || 0),
              penultimo_preco_unitario:
                v.penultimo_preco_unitario != null ? Number(v.penultimo_preco_unitario) : null,
              diferenca_reais: v.diferenca_reais != null ? Number(v.diferenca_reais) : null,
              diferenca_percentual:
                v.diferenca_percentual != null ? Number(v.diferenca_percentual) : null,
            }))
          );
        }
        if (Array.isArray(dueloDb)) {
          setDuelosMercadosSql(
            dueloDb.map((d: any) => ({
              ...d,
              qtd_itens_comuns: Number(d.qtd_itens_comuns || 0),
              total_mercado_a: Number(d.total_mercado_a || 0),
              total_mercado_b: Number(d.total_mercado_b || 0),
              economia_cesta_brl: Number(d.economia_cesta_brl || 0),
              itens_mais_baratos_a: Number(d.itens_mais_baratos_a || 0),
              itens_mais_baratos_b: Number(d.itens_mais_baratos_b || 0),
              itens_comparados: Array.isArray(d.itens_comparados) ? d.itens_comparados : [],
            }))
          );
        }
        if (Array.isArray(prevDb)) {
          setPrevisoesDuracaoSql(
            prevDb.map((p: any) => ({
              estoque_item_id: String(p.estoque_item_id),
              user_id: p.user_id,
              cozinha_id: p.cozinha_id,
              nome_exibicao: String(p.nome_exibicao || ''),
              total_ciclos: Number(p.total_ciclos || 2),
              media_dias_por_unidade: Number(p.media_dias_por_unidade || 7),
              data_prevista_fim: String(p.data_prevista_fim || ''),
              dias_restantes_estimados: Number(p.dias_restantes_estimados || 0),
            }))
          );
        }
      } catch {
        // fallback automático via espelho determinístico local caso migration ainda não rodada no banco remoto
      }
    },
    []
  );

  const variacoesPrecoAtivas = useMemo<VariacaoPrecoIngrediente[]>(() => {
    const localCalc = calcularVariacoesPrecoLocal(itensNotasFiscais, notasFiscais);
    if (!modoDemo && variacoesPrecoSql.length >= localCalc.length && variacoesPrecoSql.length > 0) {
      return variacoesPrecoSql;
    }
    return localCalc;
  }, [itensNotasFiscais, modoDemo, notasFiscais, variacoesPrecoSql]);

  const duelosMercadosAtivos = useMemo<DueloMercadosResumo[]>(() => {
    const localCalc = calcularDueloMercadosLocal(itensNotasFiscais, notasFiscais);
    if (!modoDemo && duelosMercadosSql.length >= localCalc.length && duelosMercadosSql.length > 0) {
      return duelosMercadosSql;
    }
    return localCalc;
  }, [duelosMercadosSql, itensNotasFiscais, modoDemo, notasFiscais]);

  const previsoesDuracaoAtivas = useMemo<PrevisaoDuracaoEssencial[]>(() => {
    const localCalc = calcularPrevisoesDuracaoLocal(
      estoque,
      itensNotasFiscais,
      ciclosDuracaoLocais
    );
    if (!modoDemo && previsoesDuracaoSql.length > 0) {
      const mapa = new Map<string, PrevisaoDuracaoEssencial>();
      for (const l of localCalc) mapa.set(l.estoque_item_id, l);
      for (const s of previsoesDuracaoSql) mapa.set(s.estoque_item_id, s);
      return Array.from(mapa.values());
    }
    return localCalc;
  }, [ciclosDuracaoLocais, estoque, itensNotasFiscais, modoDemo, previsoesDuracaoSql]);

  // Modais globais e alertas do escudo de segurança
  const [receitaModoCozinha, setReceitaModoCozinha] = useState<Receita | null>(null);
  const [autoNarrarModoCozinha, setAutoNarrarModoCozinha] = useState(false);
  const [receitaAbatimento, setReceitaAbatimento] = useState<Receita | null>(null);
  const [criadorVozAberto, setCriadorVozAberto] = useState(false);
  const [abrirFotoNotaDireto, setAbrirFotoNotaDireto] = useState(false);
  const [importarNotaAberto, setImportarNotaAberto] = useState(false);
  const [abaModalImportar, setAbaModalImportar] = useState<'nota' | 'documento-receita'>('nota');
  const [autoQrModalImportar, setAutoQrModalImportar] = useState(false);
  const [arquivoShareTarget, setArquivoShareTarget] = useState<File | null>(null);
  const [textoShareTarget, setTextoShareTarget] = useState<string | null>(null);
  const [paywallAberto, setPaywallAberto] = useState(false);
  const [paginaLegalAberta, setPaginaLegalAberta] = useState<PaginaLegalTipo | null>(() => {
    try {
      return detectarRotaLegalUrl(new URL(window.location.href));
    } catch {
      return null;
    }
  });
  const [alertaSegurancaUrl, setAlertaSegurancaUrl] = useState<AlertaSegurancaUrl | null>(null);
  const [avisoVerificacaoPagamento, setAvisoVerificacaoPagamento] = useState<string | null>(null);

  const abrirPaginaLegal = useCallback((aba: PaginaLegalTipo) => {
    setPaginaLegalAberta(aba);
    window.history.replaceState({}, '', `/${aba}`);
  }, []);

  const marcarInicioSalvamento = useCallback(() => {
    setStatusSalvamento('salvando');
    setErroSalvamentoTexto(null);
  }, []);

  const marcarSucessoSalvamento = useCallback(() => {
    setStatusSalvamento('salvo');
  }, []);

  const marcarErroSalvamento = useCallback((err: unknown, contexto: string) => {
    setStatusSalvamento('erro');
    setErroSalvamentoTexto(
      mensagemErroSegura(err, `Não foi possível salvar ${contexto}. Verifique sua conexão.`)
    );
  }, []);

  // Carrega catálogo produtos_referencia + receitas públicas/patrocinadas direto do Supabase
  const carregarCatalogoEPublicas = useCallback(async (preservarLocaisDemo = false) => {
    try {
      const { data: prods } = await supabase
        .from('produtos_referencia')
        .select('*')
        .order('nome_padrao');
      if (prods && prods.length > 0) {
        setCatalogo(prods as ProdutoReferencia[]);
      }

      const { data: recs } = await supabase
        .from('receitas')
        .select('*, receita_ingredientes(*)')
        .order('created_at', { ascending: false });

      if (recs) {
        const formatadas: Receita[] = recs.map((r: any) => ({
          ...r,
          ingredientes: r.receita_ingredientes || [],
        }));
        if (preservarLocaisDemo) {
          const demoSalvo = lerEstadoDemoSalvo();
          const locais = demoSalvo?.receitasLocais || [];
          const idsBanco = new Set(formatadas.map((r) => r.id));
          setReceitas([...locais.filter((r) => !idsBanco.has(r.id)), ...formatadas]);
        } else {
          setReceitas(formatadas);
        }
      }
    } catch {
      // mantém fallback local se offline
    }
  }, []);

  const carregarDadosUsuarioSupabase = useCallback(
    async (
      uid: string,
      email: string | null,
      metaGoogle?: { nome?: string; avatar_url?: string }
    ) => {
      const emailNormalizado = normalizarEmailConta(email) || null;

      const { data: perfilDb } = await supabase
        .from('perfis_usuarios')
        .select('*')
        .eq('id', uid)
        .maybeSingle();

      let perfilEfetivo: PerfilUsuario;

      if (perfilDb) {
        const avatarGoogleLimpo = obterAvatarUrlSegura(metaGoogle?.avatar_url);
        if (avatarGoogleLimpo && !perfilDb.avatar_url) {
          await supabase
            .from('perfis_usuarios')
            .update({ avatar_url: avatarGoogleLimpo })
            .eq('id', uid);
          perfilDb.avatar_url = avatarGoogleLimpo;
        }
        perfilEfetivo = perfilDb as PerfilUsuario;
        setPerfil(perfilEfetivo);
      } else {
        const nomeSeguro =
          sanitizarTextoCurto(
            metaGoogle?.nome || (emailNormalizado ? emailNormalizado.split('@')[0] : 'Chef VIDA'),
            60
          ) || 'Chef VIDA';
        const avatarSeguro = obterAvatarUrlSegura(metaGoogle?.avatar_url);
        const inicioIso = new Date().toISOString();
        const fimIso = new Date(Date.now() + DURACAO_TRIAL_PRO_DIAS * 86400000).toISOString();
        const novoPerfil: PerfilUsuario = {
          ...PERFIL_DEMO_INICIAL,
          id: uid,
          email: emailNormalizado,
          nome: nomeSeguro,
          avatar_url: avatarSeguro,
          plano: 'pro',
          assinatura_status: 'trialing',
          trial_started_at: inicioIso,
          trial_ends_at: fimIso,
          receitas_criadas_count: 0,
          itens_salvos_count: 0,
          itens_descartados_count: 0,
          valor_economizado_brl: 0,
          codigo_indicacao: uid.replace(/-/g, '').slice(0, 8).toUpperCase(),
        };
        const { data: criadoDb } = await supabase
          .from('perfis_usuarios')
          .insert({
            id: novoPerfil.id,
            email: novoPerfil.email,
            nome: novoPerfil.nome,
            avatar_url: novoPerfil.avatar_url,
            codigo_indicacao: novoPerfil.codigo_indicacao,
          })
          .select('*')
          .maybeSingle();
        perfilEfetivo = (criadoDb as PerfilUsuario) || novoPerfil;
        setPerfil(perfilEfetivo);
      }

      // Hard Paywall: se o período gratuito único de 30 dias expirou e não há assinatura Pro paga e ativa,
      // bloqueia imediatamente o carregamento das rotas e tabelas internas.
      const statusAcesso = avaliarStatusAssinaturaTrial(perfilEfetivo);
      if (statusAcesso.bloqueadoPorExpiracao) {
        estoqueRef.current = [];
        setEstoque([]);
        setReceitas([]);
        setListaCompras([]);
        setNotasFiscais([]);
        setItensNotasFiscais([]);
        return;
      }

      await carregarCatalogoEPublicas(false);

      // Migra automaticamente itens criados pelo usuário no Modo Demo para a conta real no 1º login
      const demoSalvo = lerEstadoDemoSalvo();
      if (demoSalvo && demoSalvo.migradoParaUid !== uid) {
        const itensNovosDemo = (demoSalvo.estoque || []).filter(
          (i) => !String(i.id).startsWith('demo-est-')
        );
        const comprasNovasDemo = demoSalvo.listaCompras || [];

        if (itensNovosDemo.length > 0) {
          const payloadEst = itensNovosDemo.map((i) => ({
            user_id: uid,
            produto_referencia_id:
              i.produto_referencia_id && !String(i.produto_referencia_id).startsWith('ref-')
                ? i.produto_referencia_id
                : null,
            nome_exibicao: sanitizarTextoCurto(i.nome_exibicao, 95) || 'Alimento',
            categoria: sanitizarTextoCurto(i.categoria || 'Mercearia', 40) || 'Mercearia',
            quantidade: sanitizarNumeroPositivo(i.quantidade, 1, 0, 100000),
            unidade_medida: sanitizarTextoCurto(i.unidade_medida || 'un', 20) || 'un',
            local_armazenamento: i.local_armazenamento || 'geladeira',
            data_validade: i.data_validade || somarDiasISO(7),
            aberto_em: i.aberto_em || null,
            medidor_nome: i.medidor_nome ? sanitizarTextoCurto(i.medidor_nome, 55) : null,
            medidor_gramas: i.medidor_gramas
              ? sanitizarNumeroPositivo(i.medidor_gramas, 40, 1, 50000)
              : null,
            valor_estimado_brl: sanitizarNumeroPositivo(i.valor_estimado_brl, 8.5, 0, 50000),
            status: i.status || 'disponivel',
          }));
          await supabase.from('estoque_itens').insert(payloadEst);
        }

        if (comprasNovasDemo.length > 0) {
          const payloadComp = comprasNovasDemo.map((c) => ({
            user_id: uid,
            nome_item: sanitizarTextoCurto(c.nome_item, 95) || 'Item',
            quantidade: sanitizarNumeroPositivo(c.quantidade, 1, 0.01, 100000),
            unidade_medida: sanitizarTextoCurto(c.unidade_medida || 'un', 20) || 'un',
            comprado: Boolean(c.comprado),
            origem_receita_nome: c.origem_receita_nome
              ? sanitizarTextoCurto(c.origem_receita_nome, 130)
              : null,
          }));
          await supabase.from('lista_compras').insert(payloadComp);
        }

        gravarEstadoDemoSalvo({ ativo: false, migradoParaUid: uid });
      } else if (demoSalvo?.ativo) {
        gravarEstadoDemoSalvo({ ativo: false });
      }

      // Inicializa Cozinhas Compartilhadas + aceita eventual link ?convite_cozinha=<token>
      let tokenConvitePendente: string | null = null;
      try {
        const uAtual = new URL(window.location.href);
        tokenConvitePendente =
          uAtual.searchParams.get('convite_cozinha') ||
          sessionStorage.getItem('vida_convite_cozinha_pendente');
        if (uAtual.searchParams.has('convite_cozinha')) {
          uAtual.searchParams.delete('convite_cozinha');
          window.history.replaceState({}, '', uAtual.pathname + uAtual.search);
        }
      } catch {}

      let cozinhaSelecionadaId: string | null = null;
      try {
        if (tokenConvitePendente) {
          sessionStorage.removeItem('vida_convite_cozinha_pendente');
          const { data: aceito } = await supabase.rpc('aceitar_convite_cozinha', {
            p_token: tokenConvitePendente,
          });
          if (aceito && (aceito as any).cozinha_id) {
            cozinhaSelecionadaId = String((aceito as any).cozinha_id);
          }
        }

        const { data: listaCoz } = await supabase.rpc('inicializar_minhas_cozinhas');
        if (Array.isArray(listaCoz) && listaCoz.length > 0) {
          const tipadas = listaCoz as CozinhaResumo[];
          setCozinhas(tipadas);
          const alvo =
            (cozinhaSelecionadaId && tipadas.find((c) => c.id === cozinhaSelecionadaId)?.id) ||
            tipadas[0].id;
          cozinhaSelecionadaId = alvo;
          setCozinhaAtivaId(alvo);
        }
      } catch {
        // fallback caso migration de cozinhas ainda não ativa
      }

      // Mescla automaticamente itens duplicados históricos na despensa antes de carregar
      try {
        await supabase.rpc('consolidar_estoque_duplicado');
      } catch {
        // segue normalmente caso RPC ainda não aplicável
      }

      const { data: prefsFotosDb } = await supabase
        .from('preferencias_fotos_produtos')
        .select('produto_chave, nome_exibicao, codigo_ean, foto_url')
        .eq('user_id', uid);

      const novoMapaFotos: Record<string, string> = {};
      if (prefsFotosDb) {
        for (const pf of prefsFotosDb as any[]) {
          if (pf.foto_url) {
            if (pf.produto_chave) novoMapaFotos[pf.produto_chave] = pf.produto_chave ? pf.foto_url : '';
            const chNome = gerarChaveNomeProduto(pf.nome_exibicao || '');
            if (chNome) novoMapaFotos[chNome] = pf.foto_url;
            if (pf.codigo_ean) novoMapaFotos[`ean:${pf.codigo_ean}`] = pf.foto_url;
          }
        }
      }
      mapaFotosRef.current = novoMapaFotos;
      setMapaFotosProdutos(novoMapaFotos);

      let queryEstoque = supabase
        .from('estoque_itens')
        .select('*')
        .order('data_validade', { ascending: true });
      queryEstoque = cozinhaSelecionadaId
        ? queryEstoque.eq('cozinha_id', cozinhaSelecionadaId)
        : queryEstoque.eq('user_id', uid);

      const { data: estDb } = await queryEstoque;
      if (estDb) {
        const comFotos = (estDb as EstoqueItem[]).map((item) => {
          if (item.foto_url) return item;
          const fotoMem =
            novoMapaFotos[gerarChaveMemoriaFoto(item)] ||
            novoMapaFotos[gerarChaveNomeProduto(item.nome_exibicao)] ||
            null;
          return fotoMem ? { ...item, foto_url: fotoMem } : item;
        });
        estoqueRef.current = comFotos;
        setEstoque(comFotos);
      }

      if (cozinhaSelecionadaId) {
        const { data: ativsDb } = await supabase
          .from('cozinha_atividades')
          .select('*')
          .eq('cozinha_id', cozinhaSelecionadaId)
          .order('created_at', { ascending: false })
          .limit(15);
        if (ativsDb) setAtividadesCozinha(ativsDb as CozinhaAtividade[]);
      }

      let queryCompras = supabase
        .from('lista_compras')
        .select('*')
        .order('created_at', { ascending: false });
      queryCompras = cozinhaSelecionadaId
        ? queryCompras.eq('cozinha_id', cozinhaSelecionadaId)
        : queryCompras.eq('user_id', uid);
      const { data: comprasDb } = await queryCompras;
      if (comprasDb) setListaCompras(comprasDb as ItemListaCompras[]);

      let queryNotas = supabase
        .from('notas_fiscais')
        .select('*')
        .order('data_compra', { ascending: false });
      queryNotas = cozinhaSelecionadaId
        ? queryNotas.eq('cozinha_id', cozinhaSelecionadaId)
        : queryNotas.eq('user_id', uid);
      const { data: notasDb } = await queryNotas;
      if (notasDb) setNotasFiscais(notasDb as NotaFiscalRegistro[]);

      let queryItensNotas = supabase
        .from('nota_fiscal_itens')
        .select('*')
        .order('data_compra', { ascending: false });
      queryItensNotas = cozinhaSelecionadaId
        ? queryItensNotas.eq('cozinha_id', cozinhaSelecionadaId)
        : queryItensNotas.eq('user_id', uid);
      const { data: itensNotasDb } = await queryItensNotas;
      if (itensNotasDb) setItensNotasFiscais(itensNotasDb as NotaFiscalItemRegistro[]);

      // Carrega memória de locais físicos em mapa_produtos_mercado + Views/RPCs de preços e duelo
      try {
        const { data: mapaLocaisDb } = await supabase
          .from('mapa_produtos_mercado')
          .select('codigo_ean, codigo_loja, nome_limpo, ingrediente_base, local_armazenamento')
          .limit(400);
        if (Array.isArray(mapaLocaisDb) && mapaLocaisDb.length > 0) {
          setMapaLocaisProdutos((prev) => {
            const next = { ...prev };
            for (const row of mapaLocaisDb as any[]) {
              const loc = normalizarLocalFisico(row.local_armazenamento);
              const chNome = gerarChaveNomeProduto(row.nome_limpo || '');
              const chIng = gerarChaveNomeProduto(row.ingrediente_base || '');
              if (chNome && !next[chNome]) next[chNome] = loc;
              if (chIng && !next[chIng]) next[chIng] = loc;
              if (row.codigo_ean && !next[`ean:${row.codigo_ean}`]) next[`ean:${row.codigo_ean}`] = loc;
              if (row.codigo_loja && !next[`loja:${row.codigo_loja}`]) next[`loja:${row.codigo_loja}`] = loc;
            }
            gravarMapaLocaisLocal(next);
            return next;
          });
        }
      } catch {}

      await recarregarInteligenciaPrecosSupabase(uid, cozinhaSelecionadaId);

      setStatusSalvamento('salvo');
    },
    [carregarCatalogoEPublicas, recarregarInteligenciaPrecosSupabase]
  );

  useEffect(() => {
    let ativo = true;

    const inicializarAutenticacao = async () => {
      const hrefInicial = window.location.href;
      const url = new URL(hrefInicial);
      const conviteQuery = url.searchParams.get('convite_cozinha');
      if (conviteQuery) {
        try {
          sessionStorage.setItem('vida_convite_cozinha_pendente', conviteQuery);
        } catch {}
      }
      const suspeitaDetectada = inspecionarUrlSuspeita(hrefInicial);
      if (suspeitaDetectada) {
        setAlertaSegurancaUrl(suspeitaDetectada);
        window.history.replaceState({}, '', '/');
      }

      const rotaLegalInicial = !suspeitaDetectada ? detectarRotaLegalUrl(url) : null;
      if (rotaLegalInicial && ativo) {
        setPaginaLegalAberta(rotaLegalInicial);
      }

      const isRotaAssinatura =
        !suspeitaDetectada &&
        !rotaLegalInicial &&
        (url.pathname === '/assinatura' ||
          url.searchParams.get('pagina') === 'assinatura' ||
          url.searchParams.get('aba') === 'assinatura');

      const isRotaCallback =
        url.pathname.startsWith('/auth/callback') ||
        url.searchParams.has('code') ||
        url.searchParams.has('token_hash') ||
        window.location.hash.includes('access_token=');

      if (isRotaCallback || promessaCallbackUnica) {
        setProcessandoCallbackGoogle(true);
      }

      const resultadoCallback = await executarTrocaCallbackUnica(hrefInicial);
      if (resultadoCallback.erro && ativo) {
        setErroCallbackAuth(resultadoCallback.erro);
      }
      if (resultadoCallback.modoRecuperacao && ativo) {
        setModalDefinirSenhaAberto(true);
      }

      const {
        data: { session },
      } = await supabase.auth.getSession();

      if (!ativo) return;

      if (session?.user) {
        const meta = session.user.user_metadata || {};
        setUserIdAuth(session.user.id);
        setModoDemo(false);
        await carregarDadosUsuarioSupabase(session.user.id, session.user.email ?? null, {
          nome: meta.full_name || meta.name || meta.nome,
          avatar_url: meta.avatar_url || meta.picture,
        });
        if (isRotaAssinatura && ativo) {
          setAbaAtiva('perfil');
          setPaywallAberto(true);
        }
      } else {
        // Sem plano gratuito anônimo: o trial de 1 mês (30 dias) é exclusivo para contas autenticadas vinculadas a um e-mail.
        gravarEstadoDemoSalvo({ ativo: false });
        setModoDemo(false);
      }

      if (ativo) {
        setProcessandoCallbackGoogle(false);
        setCarregandoSessao(false);
      }
    };

    inicializarAutenticacao();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') {
        setModalDefinirSenhaAberto(true);
      }
      if (session?.user) {
        const meta = session.user.user_metadata || {};
        setUserIdAuth(session.user.id);
        setModoDemo(false);
        setErroCallbackAuth(null);
        setProcessandoCallbackGoogle(false);
        carregarDadosUsuarioSupabase(session.user.id, session.user.email ?? null, {
          nome: meta.full_name || meta.name || meta.nome,
          avatar_url: meta.avatar_url || meta.picture,
        });
      } else {
        setUserIdAuth(null);
      }
    });

    return () => {
      ativo = false;
      subscription.unsubscribe();
    };
  }, [carregarCatalogoEPublicas, carregarDadosUsuarioSupabase]);

  const iniciarModoDemo = async () => {
    const demoSalvo = lerEstadoDemoSalvo();
    await carregarCatalogoEPublicas(true);
    const { lista: estDemoConsolidado } = consolidarListaEstoqueLocal(
      demoSalvo?.estoque || ESTOQUE_DEMO_INICIAL
    );
    setPerfil(demoSalvo?.perfil || PERFIL_DEMO_INICIAL);
    estoqueRef.current = estDemoConsolidado;
    setEstoque(estDemoConsolidado);
    setListaCompras(demoSalvo?.listaCompras || []);
    setNotasFiscais(demoSalvo?.notasFiscais || []);
    setItensNotasFiscais(demoSalvo?.itensNotas || []);
    setModoDemo(true);
    setStatusSalvamento('salvo');
    gravarEstadoDemoSalvo({
      ativo: true,
      perfil: demoSalvo?.perfil || PERFIL_DEMO_INICIAL,
      estoque: estDemoConsolidado,
      listaCompras: demoSalvo?.listaCompras || [],
      notasFiscais: demoSalvo?.notasFiscais || [],
      itensNotas: demoSalvo?.itensNotas || [],
    });
  };

  const sairModoDemoParaLogin = () => {
    gravarEstadoDemoSalvo({ ativo: false });
    setModoDemo(false);
  };

  // Persiste automaticamente toda alteração feita na Bancada Demo no navegador (não perde dados ao recarregar!)
  useEffect(() => {
    if (!modoDemo || userIdAuth) return;
    const receitasLocais = receitas.filter((r) => r.user_id === PERFIL_DEMO_INICIAL.id);
    gravarEstadoDemoSalvo({
      ativo: true,
      perfil,
      estoque,
      receitasLocais,
      listaCompras,
      notasFiscais,
      itensNotas: itensNotasFiscais,
    });
  }, [modoDemo, userIdAuth, perfil, estoque, receitas, listaCompras, notasFiscais, itensNotasFiscais]);

  // Recebe PDF/Foto/URL compartilhado via Web Share Target (manifest.webmanifest + sw.js) sem salvar em pastas!
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('nota_compartilhada') !== '1' || !('caches' in window)) return;
    window.history.replaceState({}, '', '/');

    (async () => {
      try {
        const cache = await caches.open('vida-share-target-v1');
        const respFile = await cache.match('/__vida_shared_file__');
        if (respFile) {
          const blob = await respFile.blob();
          const nome = decodeURIComponent(respFile.headers.get('X-File-Name') || 'nota.pdf');
          const file = new File([blob], nome, {
            type: respFile.headers.get('Content-Type') || 'application/pdf',
          });
          await cache.delete('/__vida_shared_file__');
          setArquivoShareTarget(file);
          setImportarNotaAberto(true);
          return;
        }
        const respTxt = await cache.match('/__vida_shared_text__');
        if (respTxt) {
          const d = await respTxt.json();
          await cache.delete('/__vida_shared_text__');
          const alvo = String(d?.link || d?.texto || '').trim();
          if (alvo) {
            setTextoShareTarget(alvo);
            setImportarNotaAberto(true);
          }
        }
      } catch {}
    })();
  }, []);

  const confirmarImportacaoNotaFiscal = async (
    nota: NotaFiscalProcessada,
    itensConfirmados: ItemNotaConfirmado[],
    origem: 'pdf_sefaz' | 'qrcode' | 'foto' | 'telegram'
  ): Promise<{ duplicada?: boolean; mensagem?: string }> => {
    // 1. Trava Anti-Duplicidade (Chave de 44 dígitos)
    if (nota.chave_acesso) {
      const jaTemLocal = notasFiscais.some((n) => n.chave_acesso === nota.chave_acesso);
      if (jaTemLocal) {
        return {
          duplicada: true,
          mensagem:
            'Esta Nota Fiscal já foi importada anteriormente! Bloqueamos a duplicação para proteger seu estoque e seus gastos do mês.',
        };
      }
    }

    const alimCents = itensConfirmados
      .filter((i) => i.eh_alimento)
      .reduce((acc, i) => acc + Math.round(i.valor_total * 100), 0);
    const naoAlimCents = itensConfirmados
      .filter((i) => !i.eh_alimento)
      .reduce((acc, i) => acc + Math.round(i.valor_total * 100), 0);
    const brutoCents = alimCents + naoAlimCents;
    const descCents = Math.round((nota.valor_descontos || 0) * 100);
    const pagoCents = Math.max(0, brutoCents - descCents);
    const dataCompraDia = (nota.data_compra_iso || new Date().toISOString()).slice(0, 10);

    if (userIdAuth && !modoDemo) {
      marcarInicioSalvamento();
      if (nota.chave_acesso) {
        const { data: dupDb } = await supabase
          .from('notas_fiscais')
          .select('id')
          .eq('user_id', userIdAuth)
          .eq('chave_acesso', nota.chave_acesso)
          .maybeSingle();
        if (dupDb) {
          marcarSucessoSalvamento();
          return {
            duplicada: true,
            mensagem:
              'Esta Nota Fiscal já consta na sua conta VIDA — evitamos duplicar seus gastos e despensa!',
          };
        }
      }

      const { data: notaDb, error: errNota } = await supabase
        .from('notas_fiscais')
        .insert({
          user_id: userIdAuth,
          chave_acesso: nota.chave_acesso,
          estabelecimento_nome:
            sanitizarTextoCurto(nota.estabelecimento_nome, 150) || 'Supermercado',
          estabelecimento_cnpj: nota.estabelecimento_cnpj
            ? sanitizarTextoCurto(nota.estabelecimento_cnpj, 22)
            : null,
          data_compra: nota.data_compra_iso || new Date().toISOString(),
          qtd_total_itens: itensConfirmados.length,
          valor_bruto: Number((brutoCents / 100).toFixed(2)),
          valor_descontos: Number((descCents / 100).toFixed(2)),
          valor_pago: Number((pagoCents / 100).toFixed(2)),
          valor_alimentos: Number((alimCents / 100).toFixed(2)),
          valor_nao_alimentos: Number((naoAlimCents / 100).toFixed(2)),
          emitida_contingencia: Boolean(nota.emitida_contingencia),
          origem_importacao: origem,
        })
        .select('*')
        .single();

      if (errNota || !notaDb) {
        marcarErroSalvamento(errNota, 'a nota fiscal');
        throw errNota || new Error('Erro ao gravar nota fiscal.');
      }

      const payloadItens = itensConfirmados.map((it) => ({
        nota_id: notaDb.id,
        user_id: userIdAuth,
        codigo_ean: it.codigo_ean,
        codigo_loja: it.codigo_loja,
        descricao_original: sanitizarTextoCurto(it.descricao_original, 190) || 'Produto',
        nome_limpo: sanitizarTextoCurto(it.nome_limpo, 115) || 'Produto',
        ingrediente_base: sanitizarTextoCurto(it.ingrediente_base, 95) || 'Outros',
        marca: it.marca ? sanitizarTextoCurto(it.marca, 75) : null,
        categoria: sanitizarTextoCurto(it.categoria, 55) || 'Outros',
        eh_alimento: Boolean(it.eh_alimento),
        quantidade: sanitizarNumeroPositivo(it.quantidade, 1, 0.001, 100000),
        peso_volume_unitario: it.peso_volume_unitario
          ? sanitizarNumeroPositivo(it.peso_volume_unitario, 1, 0.001, 100000)
          : null,
        unidade_medida: sanitizarTextoCurto(it.unidade_medida || 'un', 12) || 'un',
        valor_unitario: sanitizarNumeroPositivo(it.valor_unitario, 0, 0, 50000),
        valor_total: sanitizarNumeroPositivo(it.valor_total, 0, 0, 50000),
        data_compra: dataCompraDia,
      }));

      const { data: itensDb } = await supabase
        .from('nota_fiscal_itens')
        .insert(payloadItens)
        .select('*');

      // Salva preferência de local_armazenamento na memória local + catálogo mapa_produtos_mercado
      for (const it of itensConfirmados) {
        if (it.eh_alimento) {
          registrarPreferenciaLocalMemoria(
            {
              nome: it.nome_limpo,
              ingrediente_base: it.ingrediente_base,
              codigo_ean: it.codigo_ean,
              codigo_loja: it.codigo_loja,
            },
            it.local_armazenamento
          );
        }
      }

      // Atualiza memória contínua public.mapa_produtos_mercado para nunca gastar tokens com esses códigos
      if (nota.estabelecimento_cnpj) {
        const memorias = itensConfirmados
          .filter((it) => it.codigo_loja)
          .map((it) => ({
            estabelecimento_cnpj: nota.estabelecimento_cnpj,
            codigo_loja: it.codigo_loja,
            codigo_ean: it.codigo_ean || null,
            descricao_amostra: sanitizarTextoCurto(it.descricao_original, 190),
            nome_limpo: sanitizarTextoCurto(it.nome_limpo, 115) || 'Produto',
            ingrediente_base: sanitizarTextoCurto(it.ingrediente_base, 95) || 'Outros',
            marca: it.marca ? sanitizarTextoCurto(it.marca, 75) : null,
            categoria: sanitizarTextoCurto(it.categoria, 55) || 'Outros',
            peso_volume_unitario: it.peso_volume_unitario,
            unidade_medida: it.unidade_medida || 'un',
            eh_alimento: Boolean(it.eh_alimento),
            local_armazenamento: normalizarLocalFisico(it.local_armazenamento),
            validade_media_dias: Math.max(1, Math.round(it.validade_estimada_dias || 30)),
            updated_by: userIdAuth,
          }));
        if (memorias.length > 0) {
          const { error: errMem } = await supabase
            .from('mapa_produtos_mercado')
            .upsert(memorias, { onConflict: 'estabelecimento_cnpj,codigo_loja' });
          if (errMem) {
            // Fallback seguro caso a coluna local_armazenamento ainda não tenha sido aplicada no banco remoto
            const semLocal = memorias.map(({ local_armazenamento: _l, ...resto }) => resto);
            await supabase
              .from('mapa_produtos_mercado')
              .upsert(semLocal, { onConflict: 'estabelecimento_cnpj,codigo_loja' });
          }
        }
      }

      // Abastece automaticamente public.estoque_itens consolidando unidades repetidas sem duplicar cards
      const paraEstoque = itensConfirmados.filter((i) => i.enviarParaDespensa);
      for (const it of paraEstoque) {
        const ref = encontrarProdutoReferencia(it.nome_limpo, catalogo);
        const temPeso = Boolean(it.peso_volume_unitario && it.peso_volume_unitario > 0);
        const isArroz = it.ingrediente_base.toLowerCase().includes('arroz');
        await adicionarItemEstoque({
          produto_referencia_id: ref && !ref.id.startsWith('ref-') ? ref.id : null,
          nome_exibicao: sanitizarTextoCurto(it.nome_limpo, 95) || 'Alimento',
          categoria: sanitizarTextoCurto(it.categoria, 40) || 'Mercearia',
          quantidade: sanitizarNumeroPositivo(it.quantidade, 1, 0.01, 100000),
          peso_volume_unitario: temPeso
            ? sanitizarNumeroPositivo(it.peso_volume_unitario, 1, 0.001, 100000)
            : null,
          unidade_medida: temPeso ? it.unidade_medida || 'g' : it.unidade_medida || 'un',
          local_armazenamento: it.local_armazenamento,
          data_validade: it.data_validade,
          aberto_em: null,
          medidor_nome: isArroz ? 'Pote medidor' : null,
          medidor_gramas: isArroz ? 40 : null,
          valor_estimado_brl: sanitizarNumeroPositivo(it.valor_total, 8, 0, 50000),
          preco_pago: sanitizarNumeroPositivo(it.valor_total, 0, 0, 50000),
          nota_fiscal_id: notaDb.id,
          codigo_ean: it.codigo_ean || null,
          codigo_loja: it.codigo_loja || null,
        });
      }

      setNotasFiscais((prev) => [notaDb as NotaFiscalRegistro, ...prev]);
      if (itensDb) {
        setItensNotasFiscais((prev) => [
          ...(itensDb as NotaFiscalItemRegistro[]),
          ...prev,
        ]);
      }
      await recarregarInteligenciaPrecosSupabase(userIdAuth, cozinhaAtiva?.id || null);
      await atualizarPerfil({ notas_lidas_mes: (perfil.notas_lidas_mes || 0) + 1 });
      marcarSucessoSalvamento();
      setAbaAtiva('gastos');
      return {};
    }

    // Modo Bancada Demo Local
    const notaLocalId = `nota-demo-${Date.now()}`;
    const novaNotaLocal: NotaFiscalRegistro = {
      id: notaLocalId,
      user_id: perfil.id,
      chave_acesso: nota.chave_acesso,
      estabelecimento_nome: nota.estabelecimento_nome,
      estabelecimento_cnpj: nota.estabelecimento_cnpj,
      data_compra: nota.data_compra_iso || new Date().toISOString(),
      qtd_total_itens: itensConfirmados.length,
      valor_bruto: Number((brutoCents / 100).toFixed(2)),
      valor_descontos: Number((descCents / 100).toFixed(2)),
      valor_pago: Number((pagoCents / 100).toFixed(2)),
      valor_alimentos: Number((alimCents / 100).toFixed(2)),
      valor_nao_alimentos: Number((naoAlimCents / 100).toFixed(2)),
      emitida_contingencia: nota.emitida_contingencia,
      origem_importacao: origem,
    };

    const novosItensNota: NotaFiscalItemRegistro[] = itensConfirmados.map((it, idx) => ({
      id: `${notaLocalId}-it-${idx}`,
      nota_id: notaLocalId,
      user_id: perfil.id,
      codigo_ean: it.codigo_ean,
      codigo_loja: it.codigo_loja,
      descricao_original: it.descricao_original,
      nome_limpo: it.nome_limpo,
      ingrediente_base: it.ingrediente_base,
      marca: it.marca,
      categoria: it.categoria,
      eh_alimento: it.eh_alimento,
      quantidade: it.quantidade,
      peso_volume_unitario: it.peso_volume_unitario,
      unidade_medida: it.unidade_medida,
      valor_unitario: it.valor_unitario,
      valor_total: it.valor_total,
      data_compra: dataCompraDia,
    }));

    const paraEstoqueDemo = itensConfirmados.filter((i) => i.enviarParaDespensa);
    for (const it of paraEstoqueDemo) {
      const temPeso = Boolean(it.peso_volume_unitario && it.peso_volume_unitario > 0);
      const isArroz = it.ingrediente_base.toLowerCase().includes('arroz');
      await adicionarItemEstoque({
        produto_referencia_id: null,
        nome_exibicao: it.nome_limpo,
        categoria: it.categoria,
        quantidade: it.quantidade,
        peso_volume_unitario: temPeso ? it.peso_volume_unitario : null,
        unidade_medida: temPeso ? it.unidade_medida || 'g' : it.unidade_medida || 'un',
        local_armazenamento: it.local_armazenamento,
        data_validade: it.data_validade,
        aberto_em: null,
        medidor_nome: isArroz ? 'Pote medidor' : null,
        medidor_gramas: isArroz ? 40 : null,
        valor_estimado_brl: it.valor_total,
        preco_pago: it.valor_total,
        nota_fiscal_id: notaLocalId,
        codigo_ean: it.codigo_ean || null,
        codigo_loja: it.codigo_loja || null,
      });
    }

    setNotasFiscais((prev) => [novaNotaLocal, ...prev]);
    setItensNotasFiscais((prev) => [...novosItensNota, ...prev]);
    await atualizarPerfil({ notas_lidas_mes: (perfil.notas_lidas_mes || 0) + 1 });
    setAbaAtiva('gastos');
    return {};
  };

  const carregarNotaTesteLocalDireto = async () => {
    const resp = await fetch('/api/notas/teste-local');
    if (!resp.ok) return;
    const json = await resp.json();
    if (!json?.nota) return;
    const nota: NotaFiscalProcessada = json.nota;
    const itensPreparados: ItemNotaConfirmado[] = nota.itens.map((it) => ({
      ...it,
      incluirFinanceiro: true,
      enviarParaDespensa: Boolean(it.eh_alimento),
      local_armazenamento: it.categoria === 'Laticínios' ? 'geladeira' : 'armario',
      data_validade: somarDiasISO(it.validade_estimada_dias || 60),
      editadoManualmente: false,
    }));
    await confirmarImportacaoNotaFiscal(nota, itensPreparados, 'pdf_sefaz');
  };

  const handleConcluirDefinicaoSenhaModal = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedbackSenhaModal(null);

    if (novaSenhaModal !== confirmarSenhaModal) {
      setFeedbackSenhaModal({
        tipo: 'erro',
        texto: 'As duas senhas digitadas não conferem.',
      });
      return;
    }

    const validacao = validarSenhaForteAntiVazamento(novaSenhaModal);
    if (!validacao.valida) {
      setFeedbackSenhaModal({
        tipo: 'erro',
        texto: validacao.erro || 'Escolha uma senha forte com pelo menos 8 caracteres.',
      });
      return;
    }

    setSalvandoSenhaModal(true);
    try {
      const { error } = await supabase.auth.updateUser({ password: novaSenhaModal });
      if (error) throw error;
      setNovaSenhaModal('');
      setConfirmarSenhaModal('');
      setFeedbackSenhaModal({
        tipo: 'ok',
        texto: 'Senha salva com sucesso! Agora você já pode entrar sempre com seu Gmail e senha.',
      });
      setTimeout(() => {
        setModalDefinirSenhaAberto(false);
        setFeedbackSenhaModal(null);
      }, 1600);
    } catch (err) {
      setFeedbackSenhaModal({
        tipo: 'erro',
        texto: mensagemErroSegura(err, 'Não foi possível salvar a nova senha.'),
      });
    } finally {
      setSalvandoSenhaModal(false);
    }
  };

  // Registra auditoria no servidor se alguém autenticou e tentou burlar URL (/admin, ?user_id=, ?price=)
  useEffect(() => {
    if (!alertaSegurancaUrl || !userIdAuth || modoDemo) return;
    const action =
      alertaSegurancaUrl.tipo === 'TENTATIVA_ADMIN' ? 'check-admin' : 'log-security-event';
    supabase.functions
      .invoke('vida-gateway', {
        body: {
          action,
          evento: alertaSegurancaUrl.tipo,
          detalhe: alertaSegurancaUrl.mensagem,
          rota: alertaSegurancaUrl.rotaDetectada,
        },
      })
      .catch(() => {});
  }, [alertaSegurancaUrl, userIdAuth, modoDemo]);

  // Retorno do Stripe Checkout (?assinatura=sucesso) + Re-sync ao voltar da aba de pagamento:
  // NUNCA ativa Pro pelo navegador — apenas consulta o status real gravado pelo Webhook criptografado no banco.
  useEffect(() => {
    if (carregandoSessao) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('assinatura') !== 'sucesso') return;

    window.history.replaceState({}, '', window.location.pathname);

    if (!userIdAuth || modoDemo) {
      setAvisoVerificacaoPagamento(
        '🔒 Pagamento simulado por URL bloqueado! O plano VIDA Pro só é ativado por confirmação criptográfica real no servidor.'
      );
      return;
    }

    let cancelado = false;
    const checarStatusBanco = async (tentativaFinal: boolean) => {
      const { data } = await supabase
        .from('perfis_usuarios')
        .select('*')
        .eq('id', userIdAuth)
        .maybeSingle();
      if (cancelado || !data) return false;
      const perfilAtualizado = data as PerfilUsuario;
      const statusNovo = avaliarStatusAssinaturaTrial(perfilAtualizado);
      setPerfil(perfilAtualizado);
      if (statusNovo.assinaturaPagaAtiva) {
        setPaywallAberto(false);
        setAvisoVerificacaoPagamento(
          '✅ Assinatura VIDA Pro confirmada pelo servidor de pagamentos!'
        );
        await carregarDadosUsuarioSupabase(userIdAuth, perfilAtualizado.email ?? null);
        return true;
      }
      if (tentativaFinal) {
        setAvisoVerificacaoPagamento(
          '⏳ Recebemos seu retorno! Seu VIDA Pro será liberado automaticamente assim que o webhook da Stripe confirmar o pagamento.'
        );
      }
      return false;
    };

    (async () => {
      if (await checarStatusBanco(false)) return;
      await new Promise((r) => setTimeout(r, 2200));
      if (cancelado || (await checarStatusBanco(false))) return;
      await new Promise((r) => setTimeout(r, 3000));
      if (!cancelado) await checarStatusBanco(true);
    })();

    return () => {
      cancelado = true;
    };
  }, [carregandoSessao, userIdAuth, modoDemo]);

  // Atualiza automaticamente o perfil ao voltar da aba externa do Stripe Checkout (_blank)
  useEffect(() => {
    if (!userIdAuth || modoDemo) return;
    const sincronizarAoFocar = () => {
      if (document.visibilityState && document.visibilityState !== 'visible') return;
      supabase
        .from('perfis_usuarios')
        .select('*')
        .eq('id', userIdAuth)
        .maybeSingle()
        .then(({ data }) => {
          if (data) {
            const novo = data as PerfilUsuario;
            setPerfil((prev) => {
              const antes = avaliarStatusAssinaturaTrial(prev);
              const depois = avaliarStatusAssinaturaTrial(novo);
              if (!antes.assinaturaPagaAtiva && depois.assinaturaPagaAtiva) {
                setPaywallAberto(false);
                setAvisoVerificacaoPagamento(
                  '✅ Assinatura VIDA Pro ativada automaticamente!'
                );
                if (antes.bloqueadoPorExpiracao) {
                  carregarDadosUsuarioSupabase(userIdAuth, novo.email ?? null);
                }
              }
              return novo;
            });
          }
        });
    };
    window.addEventListener('focus', sincronizarAoFocar);
    document.addEventListener('visibilitychange', sincronizarAoFocar);
    return () => {
      window.removeEventListener('focus', sincronizarAoFocar);
      document.removeEventListener('visibilitychange', sincronizarAoFocar);
    };
  }, [carregarDadosUsuarioSupabase, userIdAuth, modoDemo]);

  const statusAssinatura = useMemo(
    () => avaliarStatusAssinaturaTrial(perfil, agoraTickMs),
    [perfil, agoraTickMs]
  );
  const podeCriarNovaReceita = statusAssinatura.temAcessoAtivo;

  // ==================== OPERAÇÕES DE PERFIL (BLINDADAS) ====================
  const atualizarPerfil = async (parcial: Partial<PerfilUsuario>) => {
    // Nunca permite enviar campos privilegiados pelo cliente (protegido também por trigger no Postgres)
    const payloadSeguro: Record<string, unknown> = {};
    if (parcial.nome !== undefined) {
      payloadSeguro.nome = sanitizarTextoCurto(parcial.nome, 60) || 'Chef VIDA';
    }
    if (parcial.avatar_url !== undefined) {
      payloadSeguro.avatar_url = obterAvatarUrlSegura(parcial.avatar_url);
    }
    if (parcial.pessoas_na_casa !== undefined) {
      payloadSeguro.pessoas_na_casa = Math.round(
        sanitizarNumeroPositivo(parcial.pessoas_na_casa, 2, 1, 20)
      );
    }
    if (parcial.restricoes_alimentares !== undefined) {
      payloadSeguro.restricoes_alimentares = parcial.restricoes_alimentares
        .map((r) => sanitizarTextoCurto(r, 30))
        .filter(Boolean)
        .slice(0, 10);
    }
    if (parcial.alertas_ativos !== undefined) {
      payloadSeguro.alertas_ativos = Boolean(parcial.alertas_ativos);
    }
    if (parcial.casa_compartilhada_codigo !== undefined) {
      payloadSeguro.casa_compartilhada_codigo = parcial.casa_compartilhada_codigo
        ? sanitizarTextoCurto(parcial.casa_compartilhada_codigo, 24)
        : null;
    }
    if (parcial.receitas_criadas_count !== undefined) {
      payloadSeguro.receitas_criadas_count = Math.max(
        perfil.receitas_criadas_count,
        Math.round(Number(parcial.receitas_criadas_count) || 0)
      );
    }
    if (parcial.notas_lidas_mes !== undefined) {
      payloadSeguro.notas_lidas_mes = Math.max(
        perfil.notas_lidas_mes || 0,
        Math.round(Number(parcial.notas_lidas_mes) || 0)
      );
    }
    if (parcial.itens_salvos_count !== undefined) {
      payloadSeguro.itens_salvos_count = Math.max(
        0,
        Math.round(Number(parcial.itens_salvos_count) || 0)
      );
    }
    if (parcial.itens_descartados_count !== undefined) {
      payloadSeguro.itens_descartados_count = Math.max(
        0,
        Math.round(Number(parcial.itens_descartados_count) || 0)
      );
    }
    if (parcial.valor_economizado_brl !== undefined) {
      payloadSeguro.valor_economizado_brl = sanitizarNumeroPositivo(
        parcial.valor_economizado_brl,
        perfil.valor_economizado_brl,
        0,
        1000000
      );
    }

    setPerfil((prev) => ({ ...prev, ...(payloadSeguro as Partial<PerfilUsuario>) }));
    if (userIdAuth && !modoDemo && Object.keys(payloadSeguro).length > 0) {
      marcarInicioSalvamento();
      const { error } = await supabase
        .from('perfis_usuarios')
        .update(payloadSeguro)
        .eq('id', userIdAuth);
      if (error) {
        marcarErroSalvamento(error, 'seu perfil');
        throw error;
      }
      marcarSucessoSalvamento();
    } else if (modoDemo) {
      marcarSucessoSalvamento();
    }
  };

  // ==================== OPERAÇÕES DE ESTOQUE (CONSOLIDAÇÃO AUTOMÁTICA + FOTOS) ====================
  const adicionarItemEstoque = async (
    novo: Omit<EstoqueItem, 'id' | 'user_id' | 'status'>
  ) => {
    const nomeSeguro = sanitizarTextoCurto(novo.nome_exibicao, 95) || 'Alimento';
    const eanSeguro = novo.codigo_ean ? sanitizarTextoCurto(novo.codigo_ean, 24) : null;
    const codLojaSeguro = novo.codigo_loja ? sanitizarTextoCurto(novo.codigo_loja, 32) : null;
    const pesoUnitSeguro =
      novo.peso_volume_unitario && Number(novo.peso_volume_unitario) > 0
        ? sanitizarNumeroPositivo(novo.peso_volume_unitario, 1, 0.001, 100000)
        : null;
    const fotoPreferida = buscarFotoSalvaProduto({
      nome_exibicao: nomeSeguro,
      codigo_ean: eanSeguro,
      foto_url: novo.foto_url || null,
    });
    const fotoValidaCloud =
      fotoPreferida && /^https:\/\/[a-z0-9-]+\.supabase\.co\/storage\/v1\/object\/public\/alimentos-fotos\//.test(fotoPreferida)
        ? fotoPreferida
        : null;

    const payloadLimpo = {
      produto_referencia_id:
        novo.produto_referencia_id && !String(novo.produto_referencia_id).startsWith('ref-')
          ? novo.produto_referencia_id
          : null,
      nome_exibicao: nomeSeguro,
      categoria: sanitizarTextoCurto(novo.categoria || 'Mercearia', 40) || 'Mercearia',
      quantidade: sanitizarNumeroPositivo(novo.quantidade, 1, 0.01, 100000),
      peso_volume_unitario: pesoUnitSeguro,
      unidade_medida: sanitizarTextoCurto(novo.unidade_medida || 'un', 20) || 'un',
      local_armazenamento: normalizarLocalFisico(novo.local_armazenamento || 'armario'),
      data_validade: novo.data_validade || somarDiasISO(7),
      aberto_em: novo.aberto_em || null,
      medidor_nome: novo.medidor_nome ? sanitizarTextoCurto(novo.medidor_nome, 55) : null,
      medidor_gramas: novo.medidor_gramas
        ? sanitizarNumeroPositivo(novo.medidor_gramas, 40, 1, 50000)
        : null,
      valor_estimado_brl: sanitizarNumeroPositivo(novo.valor_estimado_brl, 8.5, 0, 50000),
      preco_pago:
        novo.preco_pago != null
          ? sanitizarNumeroPositivo(novo.preco_pago, 0, 0, 50000)
          : null,
      nota_fiscal_id: novo.nota_fiscal_id || null,
      codigo_ean: eanSeguro,
      codigo_loja: codLojaSeguro,
      foto_url: userIdAuth && !modoDemo ? fotoValidaCloud : fotoPreferida,
    };

    // Verifica se já existe item 'disponivel' OU um item essencial monitorado em falta para reativar automaticamente
    const existente =
      estoqueRef.current.find((item) =>
        saoMesmoAgrupamentoEstoque(item, { ...payloadLimpo, status: 'disponivel' })
      ) ||
      estoqueRef.current.find(
        (item) =>
          Boolean(item.monitorar_falta) &&
          (item.status !== 'disponivel' || item.quantidade <= 0) &&
          gerarChaveNomeProduto(item.nome_exibicao) ===
            gerarChaveNomeProduto(payloadLimpo.nome_exibicao)
      );

    if (existente) {
      const estavaZerado = existente.status !== 'disponivel' || Number(existente.quantidade || 0) <= 0;
      const novaQuantidade = estavaZerado
        ? payloadLimpo.quantidade
        : Number(
            Math.min(100000, Number(existente.quantidade || 0) + payloadLimpo.quantidade).toFixed(3)
          );
      const menorValidade = estavaZerado
        ? payloadLimpo.data_validade
        : existente.data_validade && existente.data_validade <= payloadLimpo.data_validade
        ? existente.data_validade
        : payloadLimpo.data_validade;
      const novoValorEstimado = estavaZerado
        ? payloadLimpo.valor_estimado_brl
        : Number(
            Math.min(
              50000,
              Number(existente.valor_estimado_brl || 0) + payloadLimpo.valor_estimado_brl
            ).toFixed(2)
          );
      const novoPrecoPago =
        existente.preco_pago != null || payloadLimpo.preco_pago != null
          ? Number(
              Math.min(
                50000,
                Number(existente.preco_pago || 0) + Number(payloadLimpo.preco_pago || 0)
              ).toFixed(2)
            )
          : null;
      const fotoMesclada = existente.foto_url || payloadLimpo.foto_url || null;

      const atualizadoLocal: EstoqueItem = {
        ...existente,
        status: 'disponivel',
        quantidade: novaQuantidade,
        data_validade: menorValidade,
        valor_estimado_brl: novoValorEstimado,
        preco_pago: novoPrecoPago,
        foto_url: fotoMesclada,
        codigo_ean: existente.codigo_ean || payloadLimpo.codigo_ean,
        codigo_loja: existente.codigo_loja || payloadLimpo.codigo_loja,
        medidor_nome: existente.medidor_nome || payloadLimpo.medidor_nome,
        medidor_gramas: existente.medidor_gramas || payloadLimpo.medidor_gramas,
      };

      const novaLista = estoqueRef.current.map((e) =>
        e.id === existente.id ? atualizadoLocal : e
      );
      estoqueRef.current = novaLista;
      setEstoque(novaLista);

      if (userIdAuth && !modoDemo) {
        marcarInicioSalvamento();
        const { error } = await supabase
          .from('estoque_itens')
          .update({
            status: 'disponivel',
            quantidade: novaQuantidade,
            data_validade: menorValidade,
            valor_estimado_brl: novoValorEstimado,
            preco_pago: novoPrecoPago,
            foto_url: fotoValidaCloud || existente.foto_url || null,
            codigo_ean: atualizadoLocal.codigo_ean,
            codigo_loja: atualizadoLocal.codigo_loja,
          })
          .eq('id', existente.id);
        if (error) {
          marcarErroSalvamento(error, 'a soma de unidades na despensa');
          return;
        }
      }
      marcarSucessoSalvamento();
      return;
    }

    if (userIdAuth && !modoDemo) {
      marcarInicioSalvamento();
      const { data, error } = await supabase
        .from('estoque_itens')
        .insert({
          ...payloadLimpo,
          foto_url: fotoValidaCloud,
          user_id: userIdAuth,
          cozinha_id: cozinhaAtiva?.id || null,
          status: 'disponivel',
        })
        .select('*')
        .single();
      if (error) {
        marcarErroSalvamento(error, 'o item na despensa');
        return;
      }
      if (data) {
        const criado = data as EstoqueItem;
        const novaLista = [...estoqueRef.current, criado];
        estoqueRef.current = novaLista;
        setEstoque(novaLista);
      }
      marcarSucessoSalvamento();
    } else {
      const localItem: EstoqueItem = {
        ...payloadLimpo,
        id: `est-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        user_id: perfil.id,
        status: 'disponivel',
      };
      const novaLista = [...estoqueRef.current, localItem];
      estoqueRef.current = novaLista;
      setEstoque(novaLista);
      marcarSucessoSalvamento();
    }
  };

  const ajustarUnidadeEstoque = async (item: EstoqueItem, delta: -1 | 1) => {
    const unLower = String(item.unidade_medida || 'un').toLowerCase();
    const granelLegado =
      !item.peso_volume_unitario && (unLower === 'g' || unLower === 'ml') && item.quantidade > 25;

    let novaQuantidade: number;
    let novoPesoUnit = item.peso_volume_unitario ?? null;
    const qtdAtualUnidades = granelLegado ? 1 : Number(item.quantidade || 1);
    const valorPorUnidade =
      qtdAtualUnidades > 0
        ? Number((Number(item.valor_estimado_brl || 8) / qtdAtualUnidades).toFixed(2))
        : 8;

    if (granelLegado) {
      if (delta > 0) {
        novoPesoUnit = Number(item.quantidade);
        novaQuantidade = 2;
      } else {
        novaQuantidade = 0;
      }
    } else {
      novaQuantidade =
        delta > 0
          ? Number(Math.min(100000, Number(item.quantidade || 0) + 1).toFixed(3))
          : Number(Math.max(0, Number(item.quantidade || 0) - 1).toFixed(3));
    }

    const zerou = novaQuantidade <= 0;
    const novoStatus: EstoqueItem['status'] = zerou ? 'consumido' : 'disponivel';
    const novoValorEstimado = zerou
      ? Number(item.valor_estimado_brl || 0)
      : Number(
          Math.min(
            50000,
            Math.max(0, Number(item.valor_estimado_brl || 0) + delta * valorPorUnidade)
          ).toFixed(2)
        );

    const novaLista = estoqueRef.current.map((e) =>
      e.id === item.id
        ? {
            ...e,
            quantidade: novaQuantidade,
            peso_volume_unitario: novoPesoUnit,
            valor_estimado_brl: novoValorEstimado,
            status: novoStatus,
          }
        : e
    );
    estoqueRef.current = novaLista;
    setEstoque(novaLista);

    if (delta < 0) {
      registrarCicloDuracaoLocal(item, 1);
      const novaEconomia = Number(
        (Number(perfil.valor_economizado_brl || 0) + valorPorUnidade).toFixed(2)
      );
      await atualizarPerfil({
        valor_economizado_brl: novaEconomia,
        ...(zerou ? { itens_salvos_count: (perfil.itens_salvos_count || 0) + 1 } : {}),
      });
    }

    if (userIdAuth && !modoDemo) {
      marcarInicioSalvamento();
      const { error } = await supabase
        .from('estoque_itens')
        .update({
          quantidade: novaQuantidade,
          peso_volume_unitario: novoPesoUnit,
          valor_estimado_brl: novoValorEstimado,
          status: novoStatus,
        })
        .eq('id', item.id);
      if (error) {
        marcarErroSalvamento(error, 'o ajuste de unidades');
        return;
      }
    }
    marcarSucessoSalvamento();
  };

  const atualizarDetalhesItemEstoque = async (
    item: EstoqueItem,
    dados: {
      quantidade: number;
      peso_volume_unitario: number | null;
      unidade_medida: string;
      local_armazenamento: EstoqueItem['local_armazenamento'];
      data_validade: string;
    }
  ) => {
    const qtdLimpa = sanitizarNumeroPositivo(dados.quantidade, item.quantidade, 0, 100000);
    const pesoLimpo =
      dados.peso_volume_unitario && dados.peso_volume_unitario > 0
        ? sanitizarNumeroPositivo(dados.peso_volume_unitario, 1, 0.001, 100000)
        : null;
    const unLimpa = sanitizarTextoCurto(dados.unidade_medida || 'un', 20) || 'un';
    const novoStatus: EstoqueItem['status'] = qtdLimpa <= 0 ? 'consumido' : 'disponivel';

    const novaLista = estoqueRef.current.map((e) =>
      e.id === item.id
        ? {
            ...e,
            quantidade: qtdLimpa,
            peso_volume_unitario: pesoLimpo,
            unidade_medida: unLimpa,
            local_armazenamento: dados.local_armazenamento,
            data_validade: dados.data_validade,
            status: novoStatus,
          }
        : e
    );
    estoqueRef.current = novaLista;
    setEstoque(novaLista);

    const mudouLocal = dados.local_armazenamento !== item.local_armazenamento;
    if (mudouLocal) {
      registrarPreferenciaLocalMemoria(
        {
          nome: item.nome_exibicao,
          codigo_ean: item.codigo_ean,
          codigo_loja: item.codigo_loja,
        },
        dados.local_armazenamento
      );
    }

    if (userIdAuth && !modoDemo) {
      marcarInicioSalvamento();
      const { error } = await supabase
        .from('estoque_itens')
        .update({
          quantidade: qtdLimpa,
          peso_volume_unitario: pesoLimpo,
          unidade_medida: unLimpa,
          local_armazenamento: dados.local_armazenamento,
          data_validade: dados.data_validade,
          status: novoStatus,
        })
        .eq('id', item.id);
      if (error) {
        marcarErroSalvamento(error, 'os dados do alimento');
        return;
      }

      if (mudouLocal) {
        const locCat = normalizarLocalFisico(dados.local_armazenamento);
        if (item.codigo_ean) {
          await supabase
            .from('mapa_produtos_mercado')
            .update({ local_armazenamento: locCat, updated_by: userIdAuth })
            .eq('codigo_ean', item.codigo_ean);
        } else if (item.codigo_loja) {
          await supabase
            .from('mapa_produtos_mercado')
            .update({ local_armazenamento: locCat, updated_by: userIdAuth })
            .eq('codigo_loja', item.codigo_loja);
        } else {
          await supabase
            .from('mapa_produtos_mercado')
            .update({ local_armazenamento: locCat, updated_by: userIdAuth })
            .ilike('nome_limpo', item.nome_exibicao.trim());
        }
      }
    }
    marcarSucessoSalvamento();
  };

  const salvarFotoPersonalizadaAlimento = async (
    item: EstoqueItem,
    opcoes: { blobWebp: Blob | null; dataUrlLocal?: string | null }
  ): Promise<string | null> => {
    const chavePrincipal = gerarChaveMemoriaFoto(item);
    const chaveNome = gerarChaveNomeProduto(item.nome_exibicao);
    const idsMesmoProduto = estoqueRef.current
      .filter(
        (e) =>
          e.id === item.id ||
          gerarChaveNomeProduto(e.nome_exibicao) === chaveNome ||
          (item.codigo_ean && e.codigo_ean === item.codigo_ean)
      )
      .map((e) => e.id);

    // Remoção da foto personalizada (volta para ícone clean padrão)
    if (!opcoes.blobWebp) {
      const novoMapa = { ...mapaFotosRef.current };
      delete novoMapa[chavePrincipal];
      delete novoMapa[chaveNome];
      mapaFotosRef.current = novoMapa;
      setMapaFotosProdutos(novoMapa);

      const novaLista = estoqueRef.current.map((e) =>
        idsMesmoProduto.includes(e.id) ? { ...e, foto_url: null } : e
      );
      estoqueRef.current = novaLista;
      setEstoque(novaLista);

      if (userIdAuth && !modoDemo) {
        marcarInicioSalvamento();
        await supabase
          .from('estoque_itens')
          .update({ foto_url: null })
          .in('id', idsMesmoProduto)
          .eq('user_id', userIdAuth);
        await supabase
          .from('preferencias_fotos_produtos')
          .delete()
          .eq('user_id', userIdAuth)
          .in('produto_chave', Array.from(new Set([chavePrincipal, chaveNome])));
        marcarSucessoSalvamento();
      } else {
        gravarMapaFotosDemo(novoMapa);
        marcarSucessoSalvamento();
      }
      return null;
    }

    // Upload real no bucket Supabase Storage 'alimentos-fotos' ({user_id}/{slug}_{timestamp}.webp)
    if (userIdAuth && !modoDemo) {
      marcarInicioSalvamento();
      const slug =
        normalizarTexto(item.nome_exibicao)
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .slice(0, 48) || 'alimento';
      const storagePath = `${userIdAuth}/${slug}_${Date.now()}.webp`;

      const { error: errUp } = await supabase.storage
        .from('alimentos-fotos')
        .upload(storagePath, opcoes.blobWebp, {
          contentType: 'image/webp',
          cacheControl: '31536000',
          upsert: true,
        });

      if (errUp) {
        marcarErroSalvamento(errUp, 'a foto do alimento');
        throw errUp;
      }

      const { data: pub } = supabase.storage.from('alimentos-fotos').getPublicUrl(storagePath);
      const urlFinal = pub.publicUrl;

      const novoMapa = {
        ...mapaFotosRef.current,
        [chavePrincipal]: urlFinal,
        [chaveNome]: urlFinal,
      };
      mapaFotosRef.current = novoMapa;
      setMapaFotosProdutos(novoMapa);

      const novaLista = estoqueRef.current.map((e) =>
        idsMesmoProduto.includes(e.id) ? { ...e, foto_url: urlFinal } : e
      );
      estoqueRef.current = novaLista;
      setEstoque(novaLista);

      await supabase
        .from('estoque_itens')
        .update({ foto_url: urlFinal })
        .in('id', idsMesmoProduto)
        .eq('user_id', userIdAuth);

      const chavesSalvar = Array.from(new Set([chavePrincipal, chaveNome].filter(Boolean)));
      const rowsPref = chavesSalvar.map((ch) => ({
        user_id: userIdAuth,
        produto_chave: ch,
        nome_exibicao: sanitizarTextoCurto(item.nome_exibicao, 115) || 'Alimento',
        codigo_ean: item.codigo_ean || null,
        codigo_loja: item.codigo_loja || null,
        foto_url: urlFinal,
        updated_at: new Date().toISOString(),
      }));
      await supabase
        .from('preferencias_fotos_produtos')
        .upsert(rowsPref, { onConflict: 'user_id,produto_chave' });

      if (item.codigo_ean) {
        await supabase
          .from('mapa_produtos_mercado')
          .update({ foto_url: urlFinal, updated_by: userIdAuth })
          .eq('codigo_ean', item.codigo_ean);
      } else if (item.codigo_loja) {
        await supabase
          .from('mapa_produtos_mercado')
          .update({ foto_url: urlFinal, updated_by: userIdAuth })
          .eq('codigo_loja', item.codigo_loja);
      }

      marcarSucessoSalvamento();
      return urlFinal;
    }

    // Modo Demo Local (~25 KB WebP salva localmente na memória de fotos do navegador)
    const urlDemo = opcoes.dataUrlLocal || null;
    if (urlDemo) {
      const novoMapa = {
        ...mapaFotosRef.current,
        [chavePrincipal]: urlDemo,
        [chaveNome]: urlDemo,
      };
      mapaFotosRef.current = novoMapa;
      setMapaFotosProdutos(novoMapa);
      gravarMapaFotosDemo(novoMapa);

      const novaLista = estoqueRef.current.map((e) =>
        idsMesmoProduto.includes(e.id) ? { ...e, foto_url: urlDemo } : e
      );
      estoqueRef.current = novaLista;
      setEstoque(novaLista);
      marcarSucessoSalvamento();
    }
    return urlDemo;
  };

  const congelarItem = async (item: EstoqueItem) => {
    if (somenteLeituraCozinha) return;
    const snapshotAnterior: EstoqueItem = { ...item };
    const novaValidade = somarDiasNaValidadeISO(item.data_validade, 30);
    const novaLista = estoqueRef.current.map((e) =>
      e.id === item.id
        ? { ...e, local_armazenamento: 'freezer' as const, data_validade: novaValidade }
        : e
    );
    estoqueRef.current = novaLista;
    setEstoque(novaLista);

    if (userIdAuth && !modoDemo) {
      marcarInicioSalvamento();
      const { error } = await supabase
        .from('estoque_itens')
        .update({ local_armazenamento: 'freezer', data_validade: novaValidade })
        .eq('id', item.id);
      if (error) {
        marcarErroSalvamento(error, 'o congelamento do item');
        return;
      }
    }
    await registrarAtividadeCozinha(
      `${perfil.nome.split(' ')[0]} congelou ${item.nome_exibicao} (+30 dias)`
    );
    exibirToastDesfazer({
      resumo: `❄️ ${item.nome_exibicao} no Freezer (+30 dias)`,
      snapshot: [{ era_novo: false, item_anterior: snapshotAnterior }],
      idsCriados: [],
    });
    marcarSucessoSalvamento();
  };

  const marcarAbertoHoje = async (item: EstoqueItem, ref: ProdutoReferencia | null) => {
    const hoje = somarDiasISO(0);
    const novaValidade = somarDiasISO(ref?.dias_apos_aberto || 4);
    const novasAbertas = Math.max(1, Number(item.unidades_abertas || 0));
    const novaLista = estoqueRef.current.map((e) =>
      e.id === item.id
        ? { ...e, aberto_em: hoje, unidades_abertas: novasAbertas, data_validade: novaValidade }
        : e
    );
    estoqueRef.current = novaLista;
    setEstoque(novaLista);
    if (userIdAuth && !modoDemo) {
      marcarInicioSalvamento();
      const { error } = await supabase
        .from('estoque_itens')
        .update({ aberto_em: hoje, unidades_abertas: novasAbertas, data_validade: novaValidade })
        .eq('id', item.id);
      if (error) {
        marcarErroSalvamento(error, 'a atualização de validade');
        return;
      }
    }
    await registrarAtividadeCozinha(`${perfil.nome.split(' ')[0]} abriu ${item.nome_exibicao}`);
    marcarSucessoSalvamento();
  };

  const consumirItem = async (item: EstoqueItem) => {
    registrarCicloDuracaoLocal(item, Math.max(1, Number(item.quantidade || 1)));
    const novaLista = estoqueRef.current.map((e) =>
      e.id === item.id
        ? { ...e, quantidade: 0, unidades_abertas: 0, peso_restante_aberto_g: null, status: 'consumido' as const }
        : e
    );
    estoqueRef.current = novaLista;
    setEstoque(novaLista);
    const novaEconomia = Number(
      (Number(perfil.valor_economizado_brl || 0) + Number(item.valor_estimado_brl || 8)).toFixed(2)
    );
    const novosSalvos = (perfil.itens_salvos_count || 0) + 1;
    await atualizarPerfil({
      valor_economizado_brl: novaEconomia,
      itens_salvos_count: novosSalvos,
    });
    if (userIdAuth && !modoDemo) {
      marcarInicioSalvamento();
      const { error } = await supabase
        .from('estoque_itens')
        .update({ quantidade: 0, unidades_abertas: 0, peso_restante_aberto_g: null, status: 'consumido' })
        .eq('id', item.id);
      if (error) {
        marcarErroSalvamento(error, 'o consumo do item');
        return;
      }
    }
    await registrarAtividadeCozinha(`${perfil.nome.split(' ')[0]} consumiu ${item.nome_exibicao}`);
    marcarSucessoSalvamento();
  };

  // ==================== COZINHA COMPARTILHADA + REALTIME + COMANDO DE TEXTO ====================
  const registrarAtividadeCozinha = useCallback(
    async (resumoTexto: string) => {
      const limpo = sanitizarTextoCurto(resumoTexto, 240);
      if (!limpo || !cozinhaAtiva) return;
      const novaLocal: CozinhaAtividade = {
        id: `ativ-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        cozinha_id: cozinhaAtiva.id,
        user_id: userIdAuth,
        autor_nome: perfil.nome.split(' ')[0] || 'Morador',
        resumo: limpo,
        created_at: new Date().toISOString(),
      };
      setAtividadesCozinha((prev) => [novaLocal, ...prev.slice(0, 14)]);

      if (userIdAuth && !modoDemo && !somenteLeituraCozinha) {
        await supabase.from('cozinha_atividades').insert({
          cozinha_id: cozinhaAtiva.id,
          user_id: userIdAuth,
          autor_nome: sanitizarTextoCurto(perfil.nome.split(' ')[0], 60) || 'Morador',
          resumo: limpo,
        });
      }
    },
    [cozinhaAtiva, modoDemo, perfil.nome, somenteLeituraCozinha, userIdAuth]
  );

  const trocarCozinhaAtiva = async (novoCozinhaId: string) => {
    setCozinhaAtivaId(novoCozinhaId);
    if (!userIdAuth || modoDemo) return;
    const [{ data: estDb }, { data: compDb }, { data: notDb }, { data: itNotDb }, { data: ativDb }] =
      await Promise.all([
        supabase
          .from('estoque_itens')
          .select('*')
          .eq('cozinha_id', novoCozinhaId)
          .order('data_validade', { ascending: true }),
        supabase
          .from('lista_compras')
          .select('*')
          .eq('cozinha_id', novoCozinhaId)
          .order('created_at', { ascending: false }),
        supabase
          .from('notas_fiscais')
          .select('*')
          .eq('cozinha_id', novoCozinhaId)
          .order('data_compra', { ascending: false }),
        supabase
          .from('nota_fiscal_itens')
          .select('*')
          .eq('cozinha_id', novoCozinhaId)
          .order('data_compra', { ascending: false }),
        supabase
          .from('cozinha_atividades')
          .select('*')
          .eq('cozinha_id', novoCozinhaId)
          .order('created_at', { ascending: false })
          .limit(15),
      ]);
    if (estDb) {
      estoqueRef.current = estDb as EstoqueItem[];
      setEstoque(estDb as EstoqueItem[]);
    }
    if (compDb) setListaCompras(compDb as ItemListaCompras[]);
    if (notDb) setNotasFiscais(notDb as NotaFiscalRegistro[]);
    if (itNotDb) setItensNotasFiscais(itNotDb as NotaFiscalItemRegistro[]);
    if (ativDb) setAtividadesCozinha(ativDb as CozinhaAtividade[]);
    await recarregarInteligenciaPrecosSupabase(userIdAuth, novoCozinhaId);
  };

  const renomearCozinhaAtiva = async (novoNome: string) => {
    const nomeLimpo = sanitizarTextoCurto(novoNome, 70);
    if (!nomeLimpo || !cozinhaAtiva) return;
    setCozinhas((prev) =>
      prev.map((c) => (c.id === cozinhaAtiva.id ? { ...c, nome: nomeLimpo } : c))
    );
    if (userIdAuth && !modoDemo && cozinhaAtiva.papel === 'dono') {
      await supabase.from('cozinhas').update({ nome: nomeLimpo }).eq('id', cozinhaAtiva.id);
    }
  };

  // Supabase Realtime: sincroniza estoque_itens e cozinha_atividades instantaneamente entre moradores
  useEffect(() => {
    if (!userIdAuth || modoDemo || !cozinhaAtiva?.id || cozinhaAtiva.id.startsWith('demo-')) {
      return;
    }

    const canal = supabase
      .channel(`cozinha-live-${cozinhaAtiva.id}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'estoque_itens',
          filter: `cozinha_id=eq.${cozinhaAtiva.id}`,
        },
        (payload: any) => {
          if (payload.eventType === 'INSERT' && payload.new) {
            const novo = payload.new as EstoqueItem;
            setEstoque((prev) => {
              if (prev.some((e) => e.id === novo.id)) return prev;
              const next = [...prev, novo];
              estoqueRef.current = next;
              return next;
            });
          } else if (payload.eventType === 'UPDATE' && payload.new) {
            const at = payload.new as EstoqueItem;
            setEstoque((prev) => {
              const next = prev.map((e) =>
                e.id === at.id ? { ...at, foto_url: at.foto_url || e.foto_url } : e
              );
              estoqueRef.current = next;
              return next;
            });
          } else if (payload.eventType === 'DELETE' && payload.old?.id) {
            const idRem = String(payload.old.id);
            setEstoque((prev) => {
              const next = prev.filter((e) => e.id !== idRem);
              estoqueRef.current = next;
              return next;
            });
          }
        }
      )
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'cozinha_atividades',
          filter: `cozinha_id=eq.${cozinhaAtiva.id}`,
        },
        (payload: any) => {
          if (payload.new) {
            const novaAt = payload.new as CozinhaAtividade;
            setAtividadesCozinha((prev) => {
              if (prev.some((a) => a.id === novaAt.id)) return prev;
              return [novaAt, ...prev.slice(0, 14)];
            });
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(canal);
    };
  }, [cozinhaAtiva?.id, modoDemo, userIdAuth]);

  const alternarMonitorarFalta = async (item: EstoqueItem) => {
    if (somenteLeituraCozinha) return;
    const novoValor = !Boolean(item.monitorar_falta);
    const novaLista = estoqueRef.current.map((e) =>
      e.id === item.id ? { ...e, monitorar_falta: novoValor } : e
    );
    estoqueRef.current = novaLista;
    setEstoque(novaLista);

    if (userIdAuth && !modoDemo) {
      marcarInicioSalvamento();
      const { error } = await supabase
        .from('estoque_itens')
        .update({ monitorar_falta: novoValor })
        .eq('id', item.id);
      if (error) {
        marcarErroSalvamento(error, 'a marcação de item essencial');
        return;
      }
      marcarSucessoSalvamento();
    }
  };

  const reporItemEmFalta = async (item: EstoqueItem) => {
    if (somenteLeituraCozinha) return;
    const ref = encontrarProdutoReferencia(item.nome_exibicao, catalogo);
    const dias = diasSugeridosPorLocal(ref, item.local_armazenamento);
    const novaValidade = somarDiasISO(dias);
    const novaLista = estoqueRef.current.map((e) =>
      e.id === item.id
        ? {
            ...e,
            quantidade: 1,
            unidades_abertas: 0,
            peso_restante_aberto_g: null,
            data_validade: novaValidade,
            status: 'disponivel' as const,
          }
        : e
    );
    estoqueRef.current = novaLista;
    setEstoque(novaLista);

    if (userIdAuth && !modoDemo) {
      marcarInicioSalvamento();
      await supabase
        .from('estoque_itens')
        .update({
          quantidade: 1,
          unidades_abertas: 0,
          peso_restante_aberto_g: null,
          data_validade: novaValidade,
          status: 'disponivel',
        })
        .eq('id', item.id);
      marcarSucessoSalvamento();
    }
    await registrarAtividadeCozinha(`${perfil.nome.split(' ')[0]} repôs +1 ${item.nome_exibicao}`);
  };

  const exibirToastDesfazer = (dados: {
    resumo: string;
    historicoId?: string | null;
    snapshot: SnapshotItemReversao[];
    idsCriados: string[];
  }) => {
    if (timerToastRef.current) {
      window.clearTimeout(timerToastRef.current);
    }
    setToastDesfazer(dados);
    timerToastRef.current = window.setTimeout(() => {
      setToastDesfazer(null);
      timerToastRef.current = null;
    }, 8000);
  };

  const desfazerUltimoComando = async () => {
    if (!toastDesfazer) return;
    const { snapshot, idsCriados, historicoId } = toastDesfazer;
    if (timerToastRef.current) {
      window.clearTimeout(timerToastRef.current);
      timerToastRef.current = null;
    }
    setToastDesfazer(null);

    let listaRestaurada = estoqueRef.current.filter((e) => !idsCriados.includes(e.id));
    for (const snap of snapshot) {
      if (!snap.era_novo) {
        listaRestaurada = listaRestaurada.map((e) =>
          e.id === snap.item_anterior.id ? snap.item_anterior : e
        );
      }
    }
    estoqueRef.current = listaRestaurada;
    setEstoque(listaRestaurada);

    if (userIdAuth && !modoDemo) {
      marcarInicioSalvamento();
      if (idsCriados.length > 0) {
        await supabase.from('estoque_itens').delete().in('id', idsCriados);
      }
      for (const snap of snapshot) {
        if (!snap.era_novo) {
          const ant = snap.item_anterior;
          await supabase
            .from('estoque_itens')
            .update({
              quantidade: ant.quantidade,
              unidades_abertas: ant.unidades_abertas || 0,
              peso_restante_aberto_g: ant.peso_restante_aberto_g ?? null,
              aberto_em: ant.aberto_em,
              local_armazenamento: ant.local_armazenamento,
              data_validade: ant.data_validade,
              status: ant.status,
            })
            .eq('id', ant.id);
        }
      }
      if (historicoId) {
        await supabase
          .from('comandos_estoque_historico')
          .update({ desfeito: true })
          .eq('id', historicoId);
      }
      marcarSucessoSalvamento();
    }
  };

  const executarComandoTextoEstoque = async (textoBruto: string) => {
    // 0. Modo Prateleira (Consulta rápida no mercado — 0 tokens e funciona até para visualizador!)
    const consultaPrateleira = detectarPerguntaModoPrateleira(textoBruto);
    if (consultaPrateleira.ehConsulta) {
      const resposta = montarRespostaModoPrateleira({
        termoProduto: consultaPrateleira.termoProduto,
        estoque: estoqueRef.current,
        itensNotas: itensNotasFiscais,
        notasFiscais,
        variacoesPreco: variacoesPrecoAtivas,
      });
      setRespostaModoPrateleira(resposta);
      return;
    }

    if (somenteLeituraCozinha) return;
    setRespostaModoPrateleira(null);
    const parsedLocal = parseComandoTextoEstoqueDeterministico(textoBruto);
    let acoes: AcaoEstoqueExtraida[] = [...parsedLocal.acoes];

    // Se houver frase ambígua, consulta /api/estoque/comando-texto (texto curto + nomes do estoque atual)
    if (parsedLocal.trechos_ambiguos.length > 0) {
      try {
        const headersAuth = await obterHeadersJsonAutenticados();
        const resp = await fetch('/api/estoque/comando-texto', {
          method: 'POST',
          headers: headersAuth,
          body: JSON.stringify({
            user_id: userIdAuth || perfil.id,
            texto: parsedLocal.trechos_ambiguos.join(' e '),
            nomes_estoque_atual: estoqueRef.current
              .filter((e) => e.status === 'disponivel' || e.monitorar_falta)
              .map((e) => e.nome_exibicao)
              .slice(0, 40),
          }),
        });
        if (resp.ok) {
          const j = await resp.json().catch(() => null);
          if (Array.isArray(j?.acoes)) {
            acoes = [...acoes, ...j.acoes];
          }
        }
      } catch {}
    }

    if (acoes.length === 0) {
      throw new Error(
        'Não identificamos a ação. Exemplos: "Comprei 2 arroz", "Abri 1 feijão", "Comi 6 bolachas do biscoito" ou "Acabou o leite".'
      );
    }

    const snapshots: SnapshotItemReversao[] = [];
    const idsCriados: string[] = [];
    const resumosPartes: string[] = [];

    for (const acao of acoes) {
      const ref = encontrarProdutoReferencia(acao.produto_nome, catalogo);
      const itemAlvo = encontrarItemEstoquePorNome(acao.produto_nome, estoqueRef.current, true);

      if (acao.tipo === 'COMPRAR') {
        if (itemAlvo) {
          snapshots.push({ era_novo: false, item_anterior: { ...itemAlvo } });
          const estavaZerado = itemAlvo.status !== 'disponivel' || itemAlvo.quantidade <= 0;
          const novaQtd = estavaZerado
            ? acao.quantidade_unidades
            : Number((itemAlvo.quantidade + acao.quantidade_unidades).toFixed(3));
          const dias = diasSugeridosPorLocal(ref, itemAlvo.local_armazenamento);
          const novaVal = estavaZerado ? somarDiasISO(dias) : itemAlvo.data_validade;

          const atualizado: EstoqueItem = {
            ...itemAlvo,
            quantidade: novaQtd,
            status: 'disponivel',
            data_validade: novaVal,
          };
          const next = estoqueRef.current.map((e) => (e.id === itemAlvo.id ? atualizado : e));
          estoqueRef.current = next;
          setEstoque(next);

          if (userIdAuth && !modoDemo) {
            await supabase
              .from('estoque_itens')
              .update({ quantidade: novaQtd, status: 'disponivel', data_validade: novaVal })
              .eq('id', itemAlvo.id);
          }
          resumosPartes.push(`✅ +${acao.quantidade_unidades} ${itemAlvo.nome_exibicao}`);
        } else {
          const nomeExib = ref?.nome_padrao || acao.produto_nome;
          const prefMem = mapaLocaisProdutos[gerarChaveNomeProduto(nomeExib)] || null;
          const loc = sugerirLocalArmazenamentoAutomatico({
            nome: nomeExib,
            categoria: ref?.categoria,
            preferenciaSalva: prefMem,
            ref,
          });
          const dias = diasSugeridosPorLocal(ref, loc);
          const antesIds = new Set(estoqueRef.current.map((e) => e.id));
          await adicionarItemEstoque({
            produto_referencia_id: ref && !ref.id.startsWith('ref-') ? ref.id : null,
            nome_exibicao: nomeExib,
            categoria: ref?.categoria || 'Mercearia',
            quantidade: acao.quantidade_unidades,
            peso_volume_unitario: acao.peso_volume_unitario,
            unidade_medida: acao.unidade_medida || 'un',
            local_armazenamento: loc,
            data_validade: somarDiasISO(dias),
            aberto_em: null,
            medidor_nome: normalizarTexto(nomeExib).includes('arroz') ? 'Pote medidor' : null,
            medidor_gramas: normalizarTexto(nomeExib).includes('arroz') ? 40 : null,
            valor_estimado_brl: (ref?.preco_medio_brl || 8.5) * acao.quantidade_unidades,
          });
          for (const itNow of estoqueRef.current) {
            if (!antesIds.has(itNow.id)) idsCriados.push(itNow.id);
          }
          resumosPartes.push(`✅ +${acao.quantidade_unidades} ${nomeExib}`);
        }
      } else if (acao.tipo === 'EM_USO') {
        if (itemAlvo && itemAlvo.status === 'disponivel') {
          snapshots.push({ era_novo: false, item_anterior: { ...itemAlvo } });
          const hoje = somarDiasISO(0);
          const abertas = Math.min(
            Math.max(1, Math.round(itemAlvo.quantidade)),
            Math.max(1, (itemAlvo.unidades_abertas || 0) || acao.quantidade_unidades)
          );
          const pesoInicial =
            itemAlvo.peso_restante_aberto_g ?? pesoPadraoPacoteGramas(itemAlvo, ref);

          const atualizado: EstoqueItem = {
            ...itemAlvo,
            unidades_abertas: abertas,
            aberto_em: itemAlvo.aberto_em || hoje,
            peso_restante_aberto_g: pesoInicial,
          };
          const next = estoqueRef.current.map((e) => (e.id === itemAlvo.id ? atualizado : e));
          estoqueRef.current = next;
          setEstoque(next);

          if (userIdAuth && !modoDemo) {
            await supabase
              .from('estoque_itens')
              .update({
                unidades_abertas: abertas,
                aberto_em: atualizado.aberto_em,
                peso_restante_aberto_g: pesoInicial,
              })
              .eq('id', itemAlvo.id);
          }
          resumosPartes.push(`📦 ${itemAlvo.nome_exibicao} marcado Em Uso`);
        }
      } else if (acao.tipo === 'PARCIAL') {
        const gramasUsadas = acao.gramas_consumidas_parcial || 40;
        if (itemAlvo && itemAlvo.status === 'disponivel') {
          snapshots.push({ era_novo: false, item_anterior: { ...itemAlvo } });
          const hoje = somarDiasISO(0);
          const pesoPacote = pesoPadraoPacoteGramas(itemAlvo, ref);
          const pesoAtual = itemAlvo.peso_restante_aberto_g ?? pesoPacote;
          const novoPesoRestante = Number((pesoAtual - gramasUsadas).toFixed(1));

          let novaQtd = itemAlvo.quantidade;
          let novasAbertas = Math.max(1, itemAlvo.unidades_abertas || 1);
          let pesoGravar: number | null = Math.max(0, novoPesoRestante);
          let novoStatus: EstoqueItem['status'] = 'disponivel';

          // Só abate 1 pacote quando o peso restante aberto zerar!
          if (novoPesoRestante <= 0) {
            registrarCicloDuracaoLocal(itemAlvo, 1);
            novaQtd = Math.max(0, Number((itemAlvo.quantidade - 1).toFixed(3)));
            novasAbertas = Math.max(0, novasAbertas - 1);
            pesoGravar = null;
            if (novaQtd <= 0) novoStatus = 'consumido';
          }

          const atualizado: EstoqueItem = {
            ...itemAlvo,
            quantidade: novaQtd,
            unidades_abertas: novasAbertas,
            aberto_em: itemAlvo.aberto_em || hoje,
            peso_restante_aberto_g: pesoGravar,
            status: novoStatus,
          };
          const next = estoqueRef.current.map((e) => (e.id === itemAlvo.id ? atualizado : e));
          estoqueRef.current = next;
          setEstoque(next);

          if (userIdAuth && !modoDemo) {
            await supabase
              .from('estoque_itens')
              .update({
                quantidade: novaQtd,
                unidades_abertas: novasAbertas,
                aberto_em: atualizado.aberto_em,
                peso_restante_aberto_g: pesoGravar,
                status: novoStatus,
              })
              .eq('id', itemAlvo.id);

            await supabase.from('registros_consumo').insert({
              user_id: userIdAuth,
              cozinha_id: cozinhaAtiva?.id || null,
              estoque_item_id: itemAlvo.id,
              alimento_nome: itemAlvo.nome_exibicao,
              quantidade_gramas: gramasUsadas,
              calorias_kcal: acao.calorias_estimadas_kcal,
              proteinas_g: acao.proteinas_estimadas_g,
              origem: 'texto',
            });
          }
          resumosPartes.push(
            `🍪 ${itemAlvo.nome_exibicao}: -${Math.round(gramasUsadas)}g (${acao.calorias_estimadas_kcal} kcal)`
          );
        }
      } else if (acao.tipo === 'ACABOU') {
        if (itemAlvo && itemAlvo.status === 'disponivel') {
          registrarCicloDuracaoLocal(itemAlvo, acao.quantidade_unidades || 1);
          snapshots.push({ era_novo: false, item_anterior: { ...itemAlvo } });
          const novaQtd = acao.zerar_tudo
            ? 0
            : Math.max(0, Number((itemAlvo.quantidade - acao.quantidade_unidades).toFixed(3)));
          const novasAbertas = Math.max(0, (itemAlvo.unidades_abertas || 0) - 1);
          const novoStatus: EstoqueItem['status'] = novaQtd <= 0 ? 'consumido' : 'disponivel';

          const atualizado: EstoqueItem = {
            ...itemAlvo,
            quantidade: novaQtd,
            unidades_abertas: novaQtd <= 0 ? 0 : novasAbertas,
            peso_restante_aberto_g: null,
            status: novoStatus,
          };
          const next = estoqueRef.current.map((e) => (e.id === itemAlvo.id ? atualizado : e));
          estoqueRef.current = next;
          setEstoque(next);

          if (userIdAuth && !modoDemo) {
            await supabase
              .from('estoque_itens')
              .update({
                quantidade: novaQtd,
                unidades_abertas: atualizado.unidades_abertas,
                peso_restante_aberto_g: null,
                status: novoStatus,
              })
              .eq('id', itemAlvo.id);
          }
          resumosPartes.push(
            novaQtd <= 0 && itemAlvo.monitorar_falta
              ? `📌 ${itemAlvo.nome_exibicao} acabou → movido para Em Falta`
              : `✓ -1 ${itemAlvo.nome_exibicao}`
          );
        }
      } else if (acao.tipo === 'CONGELAR') {
        if (itemAlvo && itemAlvo.status === 'disponivel') {
          snapshots.push({ era_novo: false, item_anterior: { ...itemAlvo } });
          const novaVal = somarDiasNaValidadeISO(itemAlvo.data_validade, 30);
          const atualizado: EstoqueItem = {
            ...itemAlvo,
            local_armazenamento: 'freezer',
            data_validade: novaVal,
          };
          const next = estoqueRef.current.map((e) => (e.id === itemAlvo.id ? atualizado : e));
          estoqueRef.current = next;
          setEstoque(next);

          if (userIdAuth && !modoDemo) {
            await supabase
              .from('estoque_itens')
              .update({
                local_armazenamento: 'freezer',
                data_validade: novaVal,
              })
              .eq('id', itemAlvo.id);
          }
          resumosPartes.push(`❄️ ${itemAlvo.nome_exibicao} → Freezer (+30 dias)`);
        }
      }
    }

    if (resumosPartes.length === 0) {
      throw new Error(
        'Não encontramos esse item disponível na sua despensa para atualizar.'
      );
    }

    const resumoFinal = resumosPartes.join(' • ');
    let historicoId: string | null = null;

    if (userIdAuth && !modoDemo) {
      const { data: histDb } = await supabase
        .from('comandos_estoque_historico')
        .insert({
          user_id: userIdAuth,
          cozinha_id: cozinhaAtiva?.id || null,
          texto_comando: sanitizarTextoCurto(textoBruto, 580),
          resumo: sanitizarTextoCurto(resumoFinal, 380),
          snapshot_reversao: snapshots as any,
        })
        .select('id')
        .maybeSingle();
      historicoId = histDb?.id || null;
    }

    await registrarAtividadeCozinha(`${perfil.nome.split(' ')[0]}: ${resumoFinal}`);
    exibirToastDesfazer({
      resumo: resumoFinal,
      historicoId,
      snapshot: snapshots,
      idsCriados,
    });
  };

  const descartarItem = async (item: EstoqueItem) => {
    setEstoque((prev) =>
      prev.map((e) => (e.id === item.id ? { ...e, status: 'descartado' } : e))
    );
    await atualizarPerfil({
      itens_descartados_count: (perfil.itens_descartados_count || 0) + 1,
    });
    if (userIdAuth && !modoDemo) {
      marcarInicioSalvamento();
      const { error } = await supabase
        .from('estoque_itens')
        .update({ status: 'descartado' })
        .eq('id', item.id);
      if (error) {
        marcarErroSalvamento(error, 'o descarte do item');
        return;
      }
    }
    marcarSucessoSalvamento();
  };

  const configurarMedidor = async (item: EstoqueItem, nomeMedidor: string, gramas: number) => {
    const nomeLimpo = sanitizarTextoCurto(nomeMedidor, 55) || 'Pote medidor';
    const gramasLimpo = sanitizarNumeroPositivo(gramas, 40, 1, 50000);
    setEstoque((prev) =>
      prev.map((e) =>
        e.id === item.id ? { ...e, medidor_nome: nomeLimpo, medidor_gramas: gramasLimpo } : e
      )
    );
    if (userIdAuth && !modoDemo) {
      marcarInicioSalvamento();
      const { error } = await supabase
        .from('estoque_itens')
        .update({ medidor_nome: nomeLimpo, medidor_gramas: gramasLimpo })
        .eq('id', item.id);
      if (error) {
        marcarErroSalvamento(error, 'o pote medidor');
        return;
      }
    }
    marcarSucessoSalvamento();
  };

  const confirmarAbatimentoReceita = async (
    itensAbatidos: AbatimentoReceitaConfirmado[]
  ) => {
    if (somenteLeituraCozinha || itensAbatidos.length === 0) return;

    const nomeReceitaConcluida = receitaAbatimento?.nome || 'receita';
    const hoje = somarDiasISO(0);
    let economiaSomada = 0;
    let itensResgatados = 0;
    const snapshots: SnapshotItemReversao[] = [];

    for (const ab of itensAbatidos) {
      const atual = estoqueRef.current.find((e) => e.id === ab.estoqueItem.id);
      if (!atual || atual.status !== 'disponivel') continue;

      snapshots.push({ era_novo: false, item_anterior: { ...atual } });
      const ref = encontrarProdutoReferencia(atual.nome_exibicao, catalogo);

      let novaQtd = Number(atual.quantidade || 1);
      let novasAbertas = Number(atual.unidades_abertas || 0);
      let novoAbertoEm = atual.aberto_em || null;
      let novoPesoRestante: number | null = atual.peso_restante_aberto_g ?? null;
      let novoStatus: EstoqueItem['status'] = 'disponivel';
      let proporcaoConsumida = 0.25;

      if (ab.modoBaixa === 'gramas_parcial') {
        const pesoPacote = Math.max(50, pesoPadraoPacoteGramas(atual, ref));
        const pesoInicialAberto = atual.peso_restante_aberto_g ?? pesoPacote;
        novasAbertas = Math.max(1, novasAbertas);
        novoAbertoEm = novoAbertoEm || hoje;

        let saldoAberto = Number((pesoInicialAberto - ab.gramasDescontar).toFixed(1));
        proporcaoConsumida = Math.min(
          1,
          ab.gramasDescontar / Math.max(pesoPacote * Math.max(1, novaQtd), 1)
        );

        while (saldoAberto <= 0 && novaQtd > 0) {
          registrarCicloDuracaoLocal(atual, 1);
          novaQtd = Number(Math.max(0, novaQtd - 1).toFixed(3));
          if (saldoAberto < 0 && novaQtd > 0) {
            saldoAberto = Number((saldoAberto + pesoPacote).toFixed(1));
            novasAbertas = 1;
          } else {
            novasAbertas = Math.max(0, novasAbertas - 1);
            saldoAberto = 0;
            break;
          }
        }

        if (novaQtd <= 0) {
          novaQtd = 0;
          novasAbertas = 0;
          novoPesoRestante = null;
          novoStatus = 'consumido';
        } else {
          novoPesoRestante = saldoAberto > 0 ? saldoAberto : null;
        }
      } else {
        const descUn = Math.max(0.1, ab.unidadesDescontar);
        proporcaoConsumida = atual.quantidade > 0 ? Math.min(1, descUn / atual.quantidade) : 1;
        novaQtd = Number(Math.max(0, atual.quantidade - descUn).toFixed(3));
        if (novaQtd < Number(atual.quantidade || 0)) {
          registrarCicloDuracaoLocal(atual, descUn);
        }
        if (novaQtd <= 0) {
          novaQtd = 0;
          novasAbertas = 0;
          novoPesoRestante = null;
          novoStatus = 'consumido';
        }
      }

      economiaSomada += Number(atual.valor_estimado_brl || 8) * Math.min(1, proporcaoConsumida);
      itensResgatados += 1;

      const atualizadoLocal: EstoqueItem = {
        ...atual,
        quantidade: novaQtd,
        unidades_abertas: novasAbertas,
        aberto_em: novoAbertoEm,
        peso_restante_aberto_g: novoPesoRestante,
        status: novoStatus,
      };

      const novaLista = estoqueRef.current.map((e) =>
        e.id === atual.id ? atualizadoLocal : e
      );
      estoqueRef.current = novaLista;
      setEstoque(novaLista);

      if (userIdAuth && !modoDemo) {
        await supabase
          .from('estoque_itens')
          .update({
            quantidade: novaQtd,
            unidades_abertas: novasAbertas,
            aberto_em: novoAbertoEm,
            peso_restante_aberto_g: novoPesoRestante,
            status: novoStatus,
          })
          .eq('id', atual.id);
      }
    }

    if (itensResgatados > 0) {
      await atualizarPerfil({
        itens_salvos_count: (perfil.itens_salvos_count || 0) + itensResgatados,
        valor_economizado_brl: Number(
          (Number(perfil.valor_economizado_brl || 0) + economiaSomada).toFixed(2)
        ),
      });

      const resumoFeed = `${perfil.nome.split(' ')[0]} concluiu "${nomeReceitaConcluida}" e atualizou ${itensResgatados} ingrediente(s) na despensa`;
      await registrarAtividadeCozinha(resumoFeed);
      exibirToastDesfazer({
        resumo: `🍳 Receita concluída • ${itensResgatados} item(ns) abatidos`,
        snapshot: snapshots,
        idsCriados: [],
      });
    }
  };

  // ==================== OPERAÇÕES DE RECEITAS ====================
  const registrarNovaReceita = async (dados: {
    nome: string;
    tempo_minutos: number;
    rendimento_porcoes: number;
    modo_preparo: string;
    dica_anti_desperdicio?: string;
    origem: 'manual' | 'voz_ia' | 'link_importado';
    ingredientes: { nome_ingrediente: string; quantidade: number; unidade_medida: string }[];
    jaSalvaNoBancoPeloN8n?: boolean;
  }) => {
    if (dados.jaSalvaNoBancoPeloN8n && userIdAuth && !modoDemo) {
      await carregarDadosUsuarioSupabase(userIdAuth, perfil.email);
      setAbaAtiva('receitas');
      return;
    }

    if (userIdAuth && !modoDemo) {
      marcarInicioSalvamento();
      const { data: recCriada, error: errRec } = await supabase
        .from('receitas')
        .insert({
          user_id: userIdAuth,
          nome: sanitizarTextoCurto(dados.nome, 130) || 'Receita VIDA',
          modo_preparo: sanitizarTextoMultilinha(dados.modo_preparo, 7000) || 'Prepare com cuidado.',
          tempo_minutos: Math.round(sanitizarNumeroPositivo(dados.tempo_minutos, 20, 1, 1440)),
          rendimento_porcoes: Math.round(
            sanitizarNumeroPositivo(dados.rendimento_porcoes, 2, 1, 100)
          ),
          dica_anti_desperdicio: dados.dica_anti_desperdicio
            ? sanitizarTextoCurto(dados.dica_anti_desperdicio, 500)
            : null,
          origem: dados.origem,
          publica: false,
        })
        .select('*')
        .single();

      if (errRec) {
        marcarErroSalvamento(errRec, 'a receita');
        return;
      }

      if (recCriada) {
        const ingsPayload = dados.ingredientes.map((i) => ({
          receita_id: recCriada.id,
          nome_ingrediente: sanitizarTextoCurto(i.nome_ingrediente, 95) || 'Ingrediente',
          quantidade: sanitizarNumeroPositivo(i.quantidade, 1, 0.01, 100000),
          unidade_medida: sanitizarTextoCurto(i.unidade_medida || 'un', 20) || 'un',
        }));
        const { data: ingsDb, error: errIngs } = await supabase
          .from('receita_ingredientes')
          .insert(ingsPayload)
          .select('*');

        if (errIngs) {
          marcarErroSalvamento(errIngs, 'os ingredientes da receita');
        } else {
          marcarSucessoSalvamento();
        }

        setReceitas((prev) => [
          { ...(recCriada as Receita), ingredientes: (ingsDb as any) || [] },
          ...prev,
        ]);
      }
    } else {
      const novaId = `rec-${Date.now()}`;
      const novaRec: Receita = {
        id: novaId,
        user_id: perfil.id,
        nome: dados.nome,
        modo_preparo: dados.modo_preparo,
        tempo_minutos: dados.tempo_minutos,
        rendimento_porcoes: dados.rendimento_porcoes,
        dica_anti_desperdicio: dados.dica_anti_desperdicio || null,
        origem: dados.origem,
        publica: false,
        patrocinador_marca: null,
        patrocinador_badge: null,
        patrocinador_ativo: false,
        ingredientes: dados.ingredientes.map((i, idx) => ({
          id: `${novaId}-ing-${idx}`,
          receita_id: novaId,
          nome_ingrediente: i.nome_ingrediente,
          quantidade: i.quantidade,
          unidade_medida: i.unidade_medida,
        })),
      };
      setReceitas((prev) => [novaRec, ...prev]);
    }

    // Incrementa contador vitalício (Item 13: não reseta mesmo excluindo receita)
    await atualizarPerfil({
      receitas_criadas_count: (perfil.receitas_criadas_count || 0) + 1,
    });
    setAbaAtiva('receitas');
  };

  const copiarReceitaComunidadeSemTokens = async (receita: Receita) => {
    // Receitas patrocinadas/comunitárias podem ser copiadas com 0 gasto de tokens de IA!
    if (userIdAuth && !modoDemo) {
      const { data: copia } = await supabase
        .from('receitas')
        .insert({
          user_id: userIdAuth,
          nome: receita.nome,
          modo_preparo: receita.modo_preparo,
          tempo_minutos: receita.tempo_minutos,
          rendimento_porcoes: receita.rendimento_porcoes,
          dica_anti_desperdicio: receita.dica_anti_desperdicio,
          origem: 'manual',
          publica: false,
        })
        .select('*')
        .single();
      if (copia) {
        const { data: ings } = await supabase
          .from('receita_ingredientes')
          .insert(
            (receita.ingredientes || []).map((i) => ({
              receita_id: copia.id,
              nome_ingrediente: i.nome_ingrediente,
              quantidade: i.quantidade,
              unidade_medida: i.unidade_medida,
            }))
          )
          .select('*');
        setReceitas((prev) => [{ ...(copia as Receita), ingredientes: (ings as any) || [] }, ...prev]);
      }
    } else {
      const idCopia = `copia-${Date.now()}`;
      setReceitas((prev) => [
        {
          ...receita,
          id: idCopia,
          user_id: perfil.id,
          origem: 'manual',
        },
        ...prev,
      ]);
    }
  };

  // ==================== LISTA DE COMPRAS ====================
  const adicionarListaCompras = async (
    nomeItem: string,
    qtd: number,
    un: string,
    origemReceita?: string
  ) => {
    const nomeSeguro = sanitizarTextoCurto(nomeItem, 95) || 'Item';
    const qtdSegura = sanitizarNumeroPositivo(qtd, 1, 0.01, 100000);
    const unSegura = sanitizarTextoCurto(un || 'un', 20) || 'un';
    const origemSegura = origemReceita ? sanitizarTextoCurto(origemReceita, 130) : null;

    if (userIdAuth && !modoDemo) {
      marcarInicioSalvamento();
      const { data, error } = await supabase
        .from('lista_compras')
        .insert({
          user_id: userIdAuth,
          nome_item: nomeSeguro,
          quantidade: qtdSegura,
          unidade_medida: unSegura,
          comprado: false,
          origem_receita_nome: origemSegura,
        })
        .select('*')
        .single();
      if (error) {
        marcarErroSalvamento(error, 'o item na lista de compras');
        return;
      }
      if (data) setListaCompras((prev) => [data as ItemListaCompras, ...prev]);
      marcarSucessoSalvamento();
    } else {
      setListaCompras((prev) => [
        {
          id: `comp-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          user_id: perfil.id,
          produto_referencia_id: null,
          nome_item: nomeSeguro,
          quantidade: qtdSegura,
          unidade_medida: unSegura,
          comprado: false,
          origem_receita_nome: origemSegura,
        },
        ...prev,
      ]);
      marcarSucessoSalvamento();
    }
  };

  const marcarCompradoEMigrarParaEstoque = async (item: ItemListaCompras) => {
    const ref = encontrarProdutoReferencia(item.nome_item, catalogo);
    const prefMem = mapaLocaisProdutos[gerarChaveNomeProduto(item.nome_item)] || null;
    const localPadrao = sugerirLocalArmazenamentoAutomatico({
      nome: item.nome_item,
      categoria: ref?.categoria,
      preferenciaSalva: prefMem,
      ref,
    });
    const dias = diasSugeridosPorLocal(ref, localPadrao);

    await adicionarItemEstoque({
      produto_referencia_id: ref && !ref.id.startsWith('ref-') ? ref.id : null,
      nome_exibicao: ref?.nome_padrao || item.nome_item,
      categoria: ref?.categoria || 'Mercearia',
      quantidade: item.quantidade,
      unidade_medida: item.unidade_medida || ref?.unidade_padrao || 'un',
      local_armazenamento: localPadrao,
      data_validade: somarDiasISO(dias),
      aberto_em: null,
      medidor_nome: null,
      medidor_gramas: null,
      valor_estimado_brl: ref?.preco_medio_brl || 8.5,
    });

    setListaCompras((prev) => prev.filter((c) => c.id !== item.id));
    if (userIdAuth && !modoDemo) {
      await supabase.from('lista_compras').delete().eq('id', item.id);
    }
  };

  const removerListaCompras = async (id: string) => {
    setListaCompras((prev) => prev.filter((c) => c.id !== id));
    if (userIdAuth && !modoDemo) {
      await supabase.from('lista_compras').delete().eq('id', id);
    }
  };

  if (
    carregandoSessao ||
    processandoCallbackGoogle ||
    (Boolean(userIdAuth) && perfil.id !== userIdAuth)
  ) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4">
        <div className="glass-card rounded-3xl px-7 py-6 flex flex-col items-center gap-3 text-center max-w-sm animate-spring">
          <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-emerald-400 to-emerald-600 flex items-center justify-center text-white shadow-md">
            <Leaf className="w-6 h-6 animate-spin" />
          </div>
          <p className="text-base font-bold text-slate-900">
            {processandoCallbackGoogle
              ? 'Conectando sua conta Google...'
              : 'Preparando sua cozinha VIDA...'}
          </p>
          <p className="text-xs text-slate-500">
            Sincronizando despensa, receitas e preferências sem precisar de senha.
          </p>
        </div>
      </div>
    );
  }

  // Tela 403 de Bloqueio Ativo caso alguém tente entrar em /admin ou forçar papel admin
  if (alertaSegurancaUrl?.bloqueado) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4">
        <div className="glass-card rounded-3xl p-7 max-w-md w-full space-y-4 border-2 border-rose-300 animate-spring text-center">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-rose-100 text-rose-700 flex items-center justify-center">
            <Lock className="w-7 h-7" />
          </div>
          <span className="inline-block px-3 py-1 rounded-full bg-rose-100 text-rose-800 text-[11px] font-bold">
            ESCUDO DE SEGURANÇA VIDA • HTTP 403
          </span>
          <h1 className="text-xl font-bold text-slate-900">{alertaSegurancaUrl.titulo}</h1>
          <p className="text-xs text-slate-600 leading-relaxed">{alertaSegurancaUrl.mensagem}</p>
          <div className="p-2.5 rounded-xl bg-slate-100 text-[11px] font-mono text-slate-600 truncate">
            Rota interceptada: {alertaSegurancaUrl.rotaDetectada}
          </div>
          <button
            type="button"
            onClick={() => setAlertaSegurancaUrl(null)}
            className="w-full py-3 rounded-2xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
          >
            Voltar para Área Segura do Aplicativo
          </button>
        </div>
      </div>
    );
  }

  if (!userIdAuth) {
    return (
      <>
        {erroSalvamentoTexto && (
          <div className="mb-4 p-3.5 rounded-2xl bg-rose-50 border border-rose-300 text-rose-900 text-xs font-semibold flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-700 shrink-0" />
              <span>{erroSalvamentoTexto}</span>
            </div>
            <button
              type="button"
              onClick={() => setErroSalvamentoTexto(null)}
              className="text-rose-800 font-bold cursor-pointer"
            >
              ✕
            </button>
          </div>
        )}

        {alertaSegurancaUrl && (
          <div className="max-w-3xl mx-auto mt-4 px-4">
            <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-300 text-amber-900 text-xs font-semibold flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0" />
                <span>
                  <strong>{alertaSegurancaUrl.titulo}:</strong> {alertaSegurancaUrl.mensagem}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setAlertaSegurancaUrl(null)}
                className="text-amber-800 font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>
          </div>
        )}
        <LandingAuth
          erroCallbackInicial={erroCallbackAuth}
          onAbrirPaginaLegal={abrirPaginaLegal}
          onRecuperacaoSenhaAtiva={() => setModalDefinirSenhaAberto(true)}
        />
        {!paginaLegalAberta && <CookieConsentBanner onAbrirPaginaLegal={abrirPaginaLegal} />}
        {paginaLegalAberta && (
          <PaginasLegaisModal
            key={paginaLegalAberta}
            abaInicial={paginaLegalAberta}
            autenticado={false}
            modoDemo={false}
            emailUsuario={null}
            onFechar={() => setPaginaLegalAberta(null)}
            onContaExcluida={async () => {
              setPaginaLegalAberta(null);
            }}
          />
        )}
      </>
    );
  }

  // HARD PAYWALL ROUTE GUARD: após encerrar 1 mês (30 dias) grátis sem assinatura Pro paga e ativa,
  // bloqueia o acesso a todas as abas/rotas internas e exibe apenas Assinatura Obrigatória, dados básicos da conta e Logout.
  if (statusAssinatura.bloqueadoPorExpiracao) {
    return (
      <>
        <PaywallProModal
          perfil={perfil}
          modoDemo={false}
          obrigatorio={true}
          avisoServidor={avisoVerificacaoPagamento}
          onAbrirPaginaLegal={abrirPaginaLegal}
          onSair={async () => {
            await supabase.auth.signOut();
            setUserIdAuth(null);
          }}
        />
        {paginaLegalAberta && (
          <PaginasLegaisModal
            key={paginaLegalAberta}
            abaInicial={paginaLegalAberta}
            autenticado={true}
            modoDemo={false}
            emailUsuario={perfil.email}
            onFechar={() => setPaginaLegalAberta(null)}
            onContaExcluida={async () => {
              await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
              setPaginaLegalAberta(null);
              setUserIdAuth(null);
              setPerfil(PERFIL_DEMO_INICIAL);
              setEstoque([]);
              setReceitas([]);
              setListaCompras([]);
              window.history.replaceState({}, '', '/');
            }}
          />
        )}
      </>
    );
  }

  return (
    <div className="min-h-screen flex flex-col">
      {/* Top Bar Translúcida Apple Liquid Glass */}
      <header className="sticky top-0 z-30 apple-glass-bar border-b border-white/80 px-4 py-3">
        <div className="max-w-3xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-2xl bg-gradient-to-br from-emerald-400 to-emerald-600 flex items-center justify-center text-white shadow-sm">
              <Leaf className="w-5 h-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-bold text-base tracking-tight text-slate-900">VIDA</span>
                {modoDemo ? (
                  <button
                    type="button"
                    onClick={sairModoDemoParaLogin}
                    title="Seus dados da Demo ficam salvos neste navegador. Clique para entrar na sua conta real e sincronizar na nuvem."
                    className="px-2 py-0.5 rounded-full bg-amber-100 hover:bg-amber-200 text-amber-900 text-[10px] font-bold cursor-pointer transition-colors"
                  >
                    MODO DEMO (SALVO LOCAL) • ENTRAR NA CONTA →
                  </button>
                ) : (
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                      statusSalvamento === 'salvando'
                        ? 'bg-sky-100 text-sky-800'
                        : statusSalvamento === 'erro'
                        ? 'bg-rose-100 text-rose-800'
                        : 'bg-emerald-100 text-emerald-800'
                    }`}
                  >
                    {statusSalvamento === 'salvando'
                      ? '⏳ Salvando na nuvem...'
                      : statusSalvamento === 'erro'
                      ? '⚠️ Erro ao sincronizar'
                      : '☁️ Salvo no Supabase'}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-500 leading-none mt-0.5">
                {modoDemo
                  ? 'Dados preservados neste navegador (migram ao fazer login)'
                  : `Sincronizado em ${perfil.email || 'sua conta'}`}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() =>
              statusAssinatura.assinaturaPagaAtiva ? setAbaAtiva('perfil') : setPaywallAberto(true)
            }
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-2xl text-xs font-bold transition-all cursor-pointer ${
              statusAssinatura.assinaturaPagaAtiva
                ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                : 'bg-slate-900 text-white shadow-sm hover:bg-slate-800'
            }`}
          >
            <Crown className="w-3.5 h-3.5 text-emerald-400" />
            {statusAssinatura.assinaturaPagaAtiva
              ? 'VIDA Pro'
              : `Mês Grátis Pro • ${statusAssinatura.diasRestantesTrial}d`}
          </button>
        </div>
      </header>

      {/* Conteúdo Principal Mobile-First */}
      <main className="flex-1 w-full max-w-3xl mx-auto px-4 pt-5">
        {erroSalvamentoTexto && (
          <div className="mb-4 p-3.5 rounded-2xl bg-rose-50 border border-rose-300 text-rose-900 text-xs font-semibold flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-700 shrink-0" />
              <span>{erroSalvamentoTexto}</span>
            </div>
            <button
              type="button"
              onClick={() => setErroSalvamentoTexto(null)}
              className="text-rose-800 font-bold cursor-pointer"
            >
              ✕
            </button>
          </div>
        )}

        {alertaSegurancaUrl && (
          <div className="mb-4 p-3.5 rounded-2xl bg-amber-50 border border-amber-300 text-amber-900 text-xs font-semibold flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0" />
              <span>
                <strong>{alertaSegurancaUrl.titulo}:</strong> {alertaSegurancaUrl.mensagem}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setAlertaSegurancaUrl(null)}
              className="text-amber-800 font-bold cursor-pointer"
            >
              ✕
            </button>
          </div>
        )}

        {avisoVerificacaoPagamento && (
          <div className="mb-4 p-3.5 rounded-2xl bg-emerald-50 border border-emerald-300 text-emerald-950 text-xs font-semibold flex items-center justify-between gap-3">
            <span>{avisoVerificacaoPagamento}</span>
            <button
              type="button"
              onClick={() => setAvisoVerificacaoPagamento(null)}
              className="text-emerald-800 font-bold cursor-pointer"
            >
              ✕
            </button>
          </div>
        )}

        {statusAssinatura.emTrial30Dias && (
          <div className="mb-4 px-4 py-2.5 rounded-2xl apple-glass border border-emerald-200/80 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-slate-700 font-medium flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              <span>
                <strong>1 mês grátis no VIDA Pro:</strong> restam{' '}
                <strong className="text-emerald-800">
                  {statusAssinatura.diasRestantesTrial} de {DURACAO_TRIAL_PRO_DIAS} dias
                </strong>
                {statusAssinatura.dataFimTrialFormatada
                  ? ` (até ${statusAssinatura.dataFimTrialFormatada})`
                  : ''}
                . Após o prazo, assine para continuar usando o Vida.
              </span>
            </span>
            <button
              type="button"
              onClick={() => setPaywallAberto(true)}
              className="px-3 py-1 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer shrink-0"
            >
              Assinar VIDA Pro
            </button>
          </div>
        )}

        {abaAtiva === 'visao-geral' && (
          <VisaoGeralTab
            perfil={perfil}
            estoque={estoque}
            receitas={receitas}
            onCongelarItem={congelarItem}
            onConsumirItem={consumirItem}
            onDescartarItem={descartarItem}
            onAbrirReceita={(rec) => setReceitaModoCozinha(rec)}
            onMudarAba={setAbaAtiva}
            onAbrirFotoNotaFiscal={() => {
              setAbrirFotoNotaDireto(true);
              setAbaAtiva('despensa');
            }}
            onAbrirCriadorVoz={() => setCriadorVozAberto(true)}
          />
        )}

        {abaAtiva === 'despensa' && (
          <DespensaTab
            perfil={perfil}
            estoque={estoque}
            catalogo={catalogo}
            listaCompras={listaCompras}
            variacoesPreco={variacoesPrecoAtivas}
            previsoesDuracao={previsoesDuracaoAtivas}
            respostaModoPrateleira={respostaModoPrateleira}
            onFecharModoPrateleira={() => setRespostaModoPrateleira(null)}
            mapaLocaisPreferidos={mapaLocaisProdutos}
            cozinhas={cozinhas}
            cozinhaAtiva={cozinhaAtiva}
            somenteLeitura={somenteLeituraCozinha}
            atividadesCozinha={atividadesCozinha}
            onTrocarCozinha={trocarCozinhaAtiva}
            onAbrirCompartilharCozinha={() => setCompartilharCozinhaAberto(true)}
            onExecutarComandoTexto={executarComandoTextoEstoque}
            onAlternarMonitorarFalta={alternarMonitorarFalta}
            onReporItemEmFalta={reporItemEmFalta}
            abrirNotaFiscalAoEntrar={abrirFotoNotaDireto}
            onConsumiuAberturaNotaFiscal={() => setAbrirFotoNotaDireto(false)}
            onAdicionarItem={adicionarItemEstoque}
            onAjustarUnidadeItem={ajustarUnidadeEstoque}
            onAtualizarDetalhesItem={atualizarDetalhesItemEstoque}
            onSalvarFotoItem={salvarFotoPersonalizadaAlimento}
            onCongelarItem={congelarItem}
            onMarcarAbertoHoje={marcarAbertoHoje}
            onConsumirItem={consumirItem}
            onDescartarItem={descartarItem}
            onConfigurarMedidor={configurarMedidor}
            onAdicionarListaCompras={(n, q, u) => adicionarListaCompras(n, q, u)}
            onMarcarCompradoLista={marcarCompradoEMigrarParaEstoque}
            onRemoverListaCompras={removerListaCompras}
            onAbrirPaginaLegal={abrirPaginaLegal}
            onAbrirPaywall={() => setPaywallAberto(true)}
            onIncrementarNotasLidas={async () => {
              await atualizarPerfil({
                notas_lidas_mes: (perfil.notas_lidas_mes || 0) + 1,
              });
            }}
            onAbrirImportadorUnificado={(aba = 'nota', autoQr = false) => {
              setAbaModalImportar(aba);
              setAutoQrModalImportar(autoQr);
              setImportarNotaAberto(true);
            }}
          />
        )}

        {abaAtiva === 'gastos' && (
          <GastosComprasTab
            perfil={perfil}
            notasFiscais={notasFiscais}
            itensNotas={itensNotasFiscais}
            variacoesPreco={variacoesPrecoAtivas}
            duelosMercados={duelosMercadosAtivos}
            onAbrirImportarNota={() => {
              setAbaModalImportar('nota');
              setAutoQrModalImportar(false);
              setImportarNotaAberto(true);
            }}
            onCarregarNotaTesteLocalRapido={carregarNotaTesteLocalDireto}
          />
        )}

        {abaAtiva === 'receitas' && (
          <ReceitasTab
            perfil={perfil}
            receitas={receitas}
            estoque={estoque}
            catalogo={catalogo}
            variacoesPreco={variacoesPrecoAtivas}
            podeCriarNovaReceita={podeCriarNovaReceita}
            onAbrirModoCozinha={(rec, autoNarrar = false) => {
              setAutoNarrarModoCozinha(Boolean(autoNarrar));
              setReceitaModoCozinha(rec);
            }}
            onAbrirAbatimento={(rec) => setReceitaAbatimento(rec)}
            onAbrirCriadorVoz={() => setCriadorVozAberto(true)}
            onAbrirPaywall={() => setPaywallAberto(true)}
            onCriarReceitaManualOuImportada={(dados) => registrarNovaReceita(dados)}
            onCopiarReceitaComunidade={copiarReceitaComunidadeSemTokens}
            onGerarListaComprasFaltantes={async (rec, faltantes) => {
              for (const f of faltantes) {
                await adicionarListaCompras(
                  f.nome_ingrediente,
                  f.quantidade,
                  f.unidade_medida,
                  rec.nome
                );
              }
            }}
          />
        )}

        {abaAtiva === 'perfil' && (
          <PerfilAssinaturaTab
            perfil={perfil}
            modoDemo={modoDemo}
            onAtualizarPerfil={atualizarPerfil}
            onAbrirPaywall={() => setPaywallAberto(true)}
            onAbrirPaginaLegal={abrirPaginaLegal}
            onSair={async () => {
              if (modoDemo) {
                sairModoDemoParaLogin();
              } else {
                await supabase.auth.signOut();
              }
            }}
          />
        )}
      </main>

      {/* Toast Flutuante Liquid Glass com Botão Desfazer (8 segundos) */}
      {toastDesfazer && (
        <div className="fixed bottom-24 inset-x-0 z-50 px-4 pointer-events-none">
          <div className="max-w-md mx-auto apple-glass-bar rounded-full px-4 py-2.5 flex items-center justify-between gap-3 pointer-events-auto animate-spring">
            <span className="text-xs font-bold text-slate-900 truncate">
              {toastDesfazer.resumo}
            </span>
            <button
              type="button"
              onClick={desfazerUltimoComando}
              className="shrink-0 inline-flex items-center gap-1 px-3 py-1 rounded-full bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              Desfazer
            </button>
          </div>
        </div>
      )}

      {/* Barra Flutuante Inferior Apple Liquid Glass em Formato de Pílula (rounded-full mx-4 mb-4) */}
      <nav className="fixed bottom-0 inset-x-0 z-40 pointer-events-none">
        <div className="max-w-md sm:mx-auto mx-4 mb-4 apple-glass-bar rounded-full px-3.5 py-2 flex items-center justify-between pointer-events-auto">
          <button
            type="button"
            onClick={() => setAbaAtiva('visao-geral')}
            className={`flex flex-col items-center gap-0.5 px-3 py-1.5 rounded-full text-[11px] font-semibold transition-all cursor-pointer ${
              abaAtiva === 'visao-geral'
                ? 'text-emerald-800 bg-[#34C759]/18'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <LayoutGrid className="w-4.5 h-4.5" />
            <span>Início</span>
          </button>

          <button
            type="button"
            onClick={() => setAbaAtiva('despensa')}
            className={`flex flex-col items-center gap-0.5 px-2.5 py-1.5 rounded-full text-[10px] sm:text-[11px] font-semibold transition-all cursor-pointer ${
              abaAtiva === 'despensa'
                ? 'text-emerald-800 bg-[#34C759]/18'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Refrigerator className="w-4.5 h-4.5" />
            <span>Despensa</span>
          </button>

          <button
            type="button"
            onClick={() => setAbaAtiva('gastos')}
            className={`flex flex-col items-center gap-0.5 px-2.5 py-1.5 rounded-full text-[10px] sm:text-[11px] font-semibold transition-all cursor-pointer ${
              abaAtiva === 'gastos'
                ? 'text-emerald-800 bg-[#34C759]/18'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Receipt className="w-4.5 h-4.5" />
            <span>Gastos</span>
          </button>

          {/* Botão Central: Barra de Ditado por Voz do Teclado */}
          <button
            type="button"
            onClick={() => setCriadorVozAberto(true)}
            className="-mt-6 w-12 h-12 sm:w-13 sm:h-13 rounded-full apple-glass-btn-primary ring-4 ring-white/85 flex items-center justify-center shrink-0 cursor-pointer"
            title="Ditar comando ou receita pelo microfone do teclado"
          >
            <Keyboard className="w-5 h-5" />
          </button>

          <button
            type="button"
            onClick={() => setAbaAtiva('receitas')}
            className={`flex flex-col items-center gap-0.5 px-2.5 py-1.5 rounded-full text-[10px] sm:text-[11px] font-semibold transition-all cursor-pointer ${
              abaAtiva === 'receitas'
                ? 'text-emerald-800 bg-[#34C759]/18'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <BookOpen className="w-4.5 h-4.5" />
            <span>Receitas</span>
          </button>

          <button
            type="button"
            onClick={() => setAbaAtiva('perfil')}
            className={`flex flex-col items-center gap-0.5 px-3 py-1.5 rounded-full text-[11px] font-semibold transition-all cursor-pointer ${
              abaAtiva === 'perfil'
                ? 'text-emerald-800 bg-[#34C759]/18'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <User className="w-4.5 h-4.5" />
            <span>Perfil</span>
          </button>
        </div>
      </nav>

      {/* Modais Globais */}
      {receitaModoCozinha && (
        <ModoCozinhaModal
          receita={receitaModoCozinha}
          autoIniciarNarracao={autoNarrarModoCozinha}
          onFechar={() => {
            setAutoNarrarModoCozinha(false);
            setReceitaModoCozinha(null);
          }}
          onConcluirReceita={() => {
            const rec = receitaModoCozinha;
            setAutoNarrarModoCozinha(false);
            setReceitaModoCozinha(null);
            setReceitaAbatimento(rec);
          }}
        />
      )}

      {receitaAbatimento && (
        <AbaterEstoqueModal
          receita={receitaAbatimento}
          estoqueDisponivel={estoque.filter((e) => e.status === 'disponivel')}
          onFechar={() => setReceitaAbatimento(null)}
          onConfirmarAbatimento={confirmarAbatimentoReceita}
        />
      )}

      {criadorVozAberto && (
        <CriadorVozModal
          perfil={perfil}
          modoDemo={modoDemo}
          receitasUsuario={receitas}
          catalogo={catalogo}
          podeCriarNovaReceita={podeCriarNovaReceita}
          modoInicial={abaAtiva === 'receitas' ? 'receita' : 'estoque'}
          onFechar={() => setCriadorVozAberto(false)}
          onAbrirPaywall={() => setPaywallAberto(true)}
          onExecutarComandoTextoEstoque={async (txt) => {
            await executarComandoTextoEstoque(txt);
            setAbaAtiva('despensa');
          }}
          onReceitaCriadaViaVoz={(dados) =>
            registrarNovaReceita({ ...dados, origem: 'voz_ia' })
          }
        />
      )}

      {compartilharCozinhaAberto && cozinhaAtiva && (
        <CompartilharCozinhaModal
          cozinha={cozinhaAtiva}
          modoDemo={modoDemo}
          atividadesRecentes={atividadesCozinha}
          onFechar={() => setCompartilharCozinhaAberto(false)}
          onRenomearCozinha={renomearCozinhaAtiva}
        />
      )}

      {importarNotaAberto && (
        <ImportarNotaModal
          perfil={perfil}
          variacoesPreco={variacoesPrecoAtivas}
          mapaLocaisPreferidos={mapaLocaisProdutos}
          abaInicial={abaModalImportar}
          autoIniciarQr={autoQrModalImportar}
          podeCriarNovaReceita={podeCriarNovaReceita}
          arquivoCompartilhadoInicial={arquivoShareTarget}
          textoCompartilhadoInicial={textoShareTarget}
          onFechar={() => {
            setImportarNotaAberto(false);
            setAutoQrModalImportar(false);
            setArquivoShareTarget(null);
            setTextoShareTarget(null);
          }}
          onAbrirPaywall={() => setPaywallAberto(true)}
          onConfirmarImportacaoNota={confirmarImportacaoNotaFiscal}
          onCriarReceitaDeDocumento={(dados) => registrarNovaReceita(dados)}
        />
      )}

      {paywallAberto && (
        <PaywallProModal
          perfil={perfil}
          modoDemo={modoDemo}
          onFechar={() => setPaywallAberto(false)}
          onExigirLoginReal={() => setModoDemo(false)}
          onAbrirPaginaLegal={abrirPaginaLegal}
        />
      )}

      {!paginaLegalAberta && <CookieConsentBanner onAbrirPaginaLegal={abrirPaginaLegal} />}

      {modalDefinirSenhaAberto && userIdAuth && !modoDemo && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="glass-card rounded-3xl p-6 max-w-md w-full space-y-4 animate-spring border border-emerald-200">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-2xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                <KeyRound className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-lg font-bold text-slate-900">Definir Nova Senha</h3>
                <p className="text-xs text-slate-500">
                  Conta autenticada: <strong>{perfil.email}</strong>
                </p>
              </div>
            </div>

            <form onSubmit={handleConcluirDefinicaoSenhaModal} className="space-y-3">
              <input
                type="password"
                required
                minLength={8}
                maxLength={128}
                autoComplete="new-password"
                value={novaSenhaModal}
                onChange={(e) => setNovaSenhaModal(e.target.value)}
                placeholder="Nova senha forte (mín. 8 caracteres, letra + número)"
                className="w-full px-4 py-2.5 rounded-2xl bg-white border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-400"
              />
              <input
                type="password"
                required
                minLength={8}
                maxLength={128}
                autoComplete="new-password"
                value={confirmarSenhaModal}
                onChange={(e) => setConfirmarSenhaModal(e.target.value)}
                placeholder="Confirme a nova senha"
                className="w-full px-4 py-2.5 rounded-2xl bg-white border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-400"
              />

              {feedbackSenhaModal && (
                <div
                  className={`p-3 rounded-2xl text-xs font-semibold flex items-start gap-2 ${
                    feedbackSenhaModal.tipo === 'ok'
                      ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                      : 'bg-rose-50 text-rose-700 border border-rose-200'
                  }`}
                >
                  {feedbackSenhaModal.tipo === 'ok' ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  )}
                  <span>{feedbackSenhaModal.texto}</span>
                </div>
              )}

              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setModalDefinirSenhaAberto(false);
                    setFeedbackSenhaModal(null);
                  }}
                  className="flex-1 py-2.5 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
                >
                  Depois
                </button>
                <button
                  type="submit"
                  disabled={salvandoSenhaModal}
                  className="flex-1 py-2.5 rounded-2xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
                >
                  {salvandoSenhaModal ? 'Salvando...' : 'Salvar Nova Senha'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {paginaLegalAberta && (
        <PaginasLegaisModal
          key={paginaLegalAberta}
          abaInicial={paginaLegalAberta}
          autenticado={Boolean(userIdAuth) && !modoDemo}
          modoDemo={modoDemo}
          emailUsuario={perfil.email}
          onFechar={() => setPaginaLegalAberta(null)}
          onIrParaLogin={() => {
            setPaginaLegalAberta(null);
            setModoDemo(false);
            window.history.replaceState({}, '', '/');
          }}
          onContaExcluida={async () => {
            await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
            setPaginaLegalAberta(null);
            setModoDemo(false);
            setUserIdAuth(null);
            setPerfil(PERFIL_DEMO_INICIAL);
            setEstoque([]);
            setReceitas([]);
            setListaCompras([]);
            window.history.replaceState({}, '', '/');
          }}
        />
      )}
    </div>
  );
};
