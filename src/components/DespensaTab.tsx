import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Plus,
  Minus,
  Search,
  Snowflake,
  PackageOpen,
  Info,
  QrCode,
  Barcode,
  ShoppingCart,
  Check,
  Trash2,
  Scale,
  Camera,
  ImageUp,
  FileUp,
  Sparkles,
  Users,
  Eye,
  Pin,
  Share2,
  Send,
  X,
} from 'lucide-react';
import jsQR from 'jsqr';
import {
  abrirStreamCameraTraseiraHD,
  iniciarLoopDecodificacaoHD,
  type ControladorScannerAoVivo,
} from '../lib/qrScannerHD';
import { N8N_NOTA_WEBHOOK_URL, supabase } from '../lib/supabase';
import type {
  CozinhaAtividade,
  CozinhaResumo,
  EstoqueItem,
  ItemListaCompras,
  LocalArmazenamento,
  PerfilUsuario,
  PrevisaoDuracaoEssencial,
  ProdutoReferencia,
  RespostaModoPrateleira,
  VariacaoPrecoIngrediente,
} from '../types/vida';
import {
  avaliarStatusAssinaturaTrial,
  diasSugeridosPorLocal,
  encontrarProdutoReferencia,
  encontrarVariacaoPrecoParaAlvo,
  formatarLegendaPrevisaoDuracao,
  formatarMoedaBRL,
  formatarNumeroEstoque,
  formatarPilulaEstoque,
  gerarChaveNomeProduto,
  normalizarLocalFisico,
  normalizarTexto,
  obterSemaforoValidade,
  somarDiasISO,
  sugerirLocalArmazenamentoAutomatico,
} from '../lib/vidaUtils';
import { PerfilAlimentoModal } from './PerfilAlimentoModal';
import {
  contemPayloadMalicioso,
  removerDadosPessoaisNotaFiscal,
  sanitizarNumeroPositivo,
  sanitizarTextoCurto,
} from '../lib/security';
import type { PaginaLegalTipo } from './PaginasLegaisModal';
import { BarraComandoTexto } from './BarraComandoTexto';

interface DespensaTabProps {
  perfil: PerfilUsuario;
  estoque: EstoqueItem[];
  catalogo: ProdutoReferencia[];
  listaCompras: ItemListaCompras[];
  variacoesPreco?: VariacaoPrecoIngrediente[];
  previsoesDuracao?: PrevisaoDuracaoEssencial[];
  respostaModoPrateleira?: RespostaModoPrateleira | null;
  onFecharModoPrateleira?: () => void;
  mapaLocaisPreferidos?: Record<string, 'geladeira' | 'freezer' | 'armario'>;
  cozinhas?: CozinhaResumo[];
  cozinhaAtiva?: CozinhaResumo | null;
  somenteLeitura?: boolean;
  atividadesCozinha?: CozinhaAtividade[];
  onTrocarCozinha?: (cozinhaId: string) => void;
  onAbrirCompartilharCozinha?: () => void;
  onExecutarComandoTexto?: (texto: string) => Promise<void>;
  onAlternarMonitorarFalta?: (item: EstoqueItem) => Promise<void>;
  onReporItemEmFalta?: (item: EstoqueItem) => Promise<void>;
  abrirNotaFiscalAoEntrar?: boolean;
  onConsumiuAberturaNotaFiscal?: () => void;
  onAdicionarItem: (novo: Omit<EstoqueItem, 'id' | 'user_id' | 'status'>) => Promise<void>;
  onAjustarUnidadeItem: (item: EstoqueItem, delta: -1 | 1) => Promise<void>;
  onAtualizarDetalhesItem: (
    item: EstoqueItem,
    dados: {
      quantidade: number;
      peso_volume_unitario: number | null;
      unidade_medida: string;
      local_armazenamento: LocalArmazenamento;
      data_validade: string;
    }
  ) => Promise<void>;
  onSalvarFotoItem: (
    item: EstoqueItem,
    opcoes: { blobWebp: Blob | null; dataUrlLocal?: string | null }
  ) => Promise<string | null>;
  onCongelarItem: (item: EstoqueItem) => Promise<void>;
  onMarcarAbertoHoje: (item: EstoqueItem, ref: ProdutoReferencia | null) => Promise<void>;
  onConsumirItem: (item: EstoqueItem) => Promise<void>;
  onDescartarItem: (item: EstoqueItem) => Promise<void>;
  onConfigurarMedidor: (item: EstoqueItem, nomeMedidor: string, gramas: number) => Promise<void>;
  onAdicionarListaCompras: (nome: string, qtd: number, un: string) => Promise<void>;
  onMarcarCompradoLista: (item: ItemListaCompras) => Promise<void>;
  onRemoverListaCompras: (id: string) => Promise<void>;
  onAbrirPaginaLegal?: (aba: PaginaLegalTipo) => void;
  onAbrirPaywall?: () => void;
  onIncrementarNotasLidas?: () => Promise<void>;
  onAbrirImportadorUnificado?: (
    aba?: 'nota' | 'documento-receita',
    autoIniciarQr?: boolean
  ) => void;
}

interface ItemRevisaoNota {
  idTemp: string;
  selecionado: boolean;
  nome_exibicao: string;
  categoria: string;
  quantidade: number;
  unidade_medida: string;
  local_armazenamento: LocalArmazenamento;
  data_validade: string;
  produto_referencia_id: string | null;
  valor_estimado_brl: number;
}

function diasDeterministicosPorCategoria(categoria: string, loc: LocalArmazenamento): number {
  if (loc === 'freezer') return 60;
  const cat = categoria.toLowerCase();
  if (cat.includes('carne') || cat.includes('ave') || cat.includes('peixe')) return 3;
  if (cat.includes('hortifruti') || cat.includes('fruta') || cat.includes('verdura')) {
    return loc === 'geladeira' ? 6 : 4;
  }
  if (cat.includes('latic') || cat.includes('ovo')) return 8;
  if (cat.includes('padaria')) return 5;
  return loc === 'armario' ? 90 : 7;
}

function extrairItensCupomFiscalBrasil(textoOcr: string): {
  nome: string;
  quantidade: number;
  unidade: string;
}[] {
  const IGNORAR =
    /(cnpj|cpf|consumidor|cupom|fiscal|documento|auxiliar|danfe|nfce|nfc-e|chave|acesso|consulta|sefaz|protocolo|autorizacao|tributo|imposto|ibpt|subtotal|total\s+r|valor\s+total|troco|cartao|credito|debito|pix|dinheiro|endereco|telefone|caixa|operador|serie|extrato|sat|qrcode|obrigado|volte\s+sempre|valor\s+aprox|supermercado|hipermercado|atacadista|comercio|ltda|eireli|item\s+cod|qtd\s+un|vl\s+unit|forma\s+pagamento|acrescimo|desconto)/i;

  const linhas = String(textoOcr || '')
    .split(/\r?\n/)
    .map((l) => l.replace(/[^\p{L}\p{N}\s.,/-]/gu, ' ').replace(/\s+/g, ' ').trim())
    .filter((l) => l.length >= 3);

  const itens: { nome: string; quantidade: number; unidade: string }[] = [];
  const vistos = new Set<string>();

  for (const linha of linhas) {
    if (IGNORAR.test(linha)) continue;
    const letras = (linha.match(/\p{L}/gu) || []).length;
    if (letras < 3) continue;

    let qtd = 1;
    let un = 'un';
    const matchQtdUn = linha.match(/\b(\d+(?:[.,]\d+)?)\s*(kg|g|ml|l|un|und|pct|cx|dz|bdj)\b/i);
    if (matchQtdUn) {
      const q = Number(matchQtdUn[1].replace(',', '.'));
      if (Number.isFinite(q) && q > 0 && q <= 5000) qtd = q;
      const uRaw = matchQtdUn[2].toLowerCase();
      if (uRaw === 'kg') un = 'kg';
      else if (uRaw === 'g') un = 'g';
      else if (uRaw === 'ml') un = 'ml';
      else if (uRaw === 'l') un = 'L';
      else un = 'un';
    }

    const nomeLimpo = linha
      .replace(/^\d{1,4}\s+/, '')
      .replace(/\b\d{7,14}\b/g, ' ')
      .replace(/\b\d+(?:[.,]\d+)?\s*(?:kg|g|ml|l|un|und|pct|cx|dz|bdj)?\s*(?:x|\*)\s*\d+[.,]\d{2}.*$/i, ' ')
      .replace(/\b\d+(?:[.,]\d+)?\s*(?:kg|g|ml|l|un|und|pct|cx|dz|bdj)\s+\d+[.,]\d{2}.*$/i, ' ')
      .replace(/\b\d+[.,]\d{2,3}\b/g, ' ')
      .replace(/\b(?:un|und|pct|cx|bdj)\b$/i, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 70);

    if (nomeLimpo.length >= 3 && (nomeLimpo.match(/\p{L}/gu) || []).length >= 3) {
      const chave = nomeLimpo.toLowerCase();
      if (!vistos.has(chave)) {
        vistos.add(chave);
        itens.push({ nome: nomeLimpo, quantidade: qtd, unidade: un });
      }
    }
    if (itens.length >= 35) break;
  }

  return itens;
}

async function comprimirFotoNotaCanvas(arquivo: File): Promise<{
  base64: string;
  dataUrl: string;
  kbFinal: number;
  qrDetectado: string | null;
}> {
  const objectUrl = URL.createObjectURL(arquivo);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Falha ao ler imagem da câmera.'));
      el.src = objectUrl;
    });

    const maxDim = 1600;
    const maiorLado = Math.max(img.naturalWidth || 1, img.naturalHeight || 1);
    const escala = maiorLado > maxDim ? maxDim / maiorLado : 1;
    const largura = Math.max(1, Math.round(img.naturalWidth * escala));
    const altura = Math.max(1, Math.round(img.naturalHeight * escala));

    const canvas = document.createElement('canvas');
    canvas.width = largura;
    canvas.height = altura;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Canvas indisponível no navegador.');
    ctx.drawImage(img, 0, 0, largura, altura);

    // Tenta detectar QR Code da NFC-e direto nos pixels comprimidos (funciona no iOS Safari e Android!)
    let qrDetectado: string | null = null;
    try {
      const imgData = ctx.getImageData(0, 0, largura, altura);
      const qr = jsQR(imgData.data, largura, altura);
      if (qr?.data) qrDetectado = qr.data.trim();
    } catch {}

    if (!qrDetectado && typeof (window as any).BarcodeDetector === 'function') {
      try {
        const det = new (window as any).BarcodeDetector({ formats: ['qr_code', 'ean_13'] });
        const codes = await det.detect(canvas);
        if (codes?.[0]?.rawValue) qrDetectado = String(codes[0].rawValue).trim();
      } catch {}
    }

    const dataUrl = canvas.toDataURL('image/jpeg', 0.84);
    const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
    const kbFinal = Math.max(1, Math.round((base64.length * 0.75) / 1024));
    return { base64, dataUrl, kbFinal, qrDetectado };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

type FiltroDespensaId = 'todos' | 'geladeira' | 'freezer' | 'armario' | 'em_falta' | 'compras';

const SEGMENTOS_FISICOS: {
  id: 'todos' | 'geladeira' | 'freezer' | 'armario';
  label: string;
  emoji: string;
}[] = [
  { id: 'todos', label: 'Todos', emoji: '' },
  { id: 'geladeira', label: 'Geladeira', emoji: '🧊' },
  { id: 'freezer', label: 'Freezer', emoji: '❄️' },
  { id: 'armario', label: 'Armário', emoji: '🗄️' },
];

const ROTULO_LOCAL_FISICO: Record<'geladeira' | 'freezer' | 'armario', string> = {
  geladeira: '🧊 Geladeira',
  freezer: '❄️ Freezer',
  armario: '🗄️ Armário',
};

export const DespensaTab: React.FC<DespensaTabProps> = ({
  perfil,
  estoque,
  catalogo,
  listaCompras,
  variacoesPreco = [],
  previsoesDuracao = [],
  respostaModoPrateleira = null,
  onFecharModoPrateleira,
  mapaLocaisPreferidos = {},
  cozinhas = [],
  cozinhaAtiva = null,
  somenteLeitura = false,
  atividadesCozinha = [],
  onTrocarCozinha,
  onAbrirCompartilharCozinha,
  onExecutarComandoTexto,
  onAlternarMonitorarFalta,
  onReporItemEmFalta,
  abrirNotaFiscalAoEntrar,
  onConsumiuAberturaNotaFiscal,
  onAdicionarItem,
  onAjustarUnidadeItem,
  onAtualizarDetalhesItem,
  onSalvarFotoItem,
  onCongelarItem,
  onMarcarAbertoHoje,
  onConsumirItem,
  onDescartarItem,
  onConfigurarMedidor,
  onAdicionarListaCompras,
  onMarcarCompradoLista,
  onRemoverListaCompras,
  onAbrirPaginaLegal,
  onAbrirPaywall,
  onIncrementarNotasLidas,
  onAbrirImportadorUnificado,
}) => {
  const [filtroLocal, setFiltroLocal] = useState<FiltroDespensaId>('todos');
  const [processandoCmdBarra, setProcessandoCmdBarra] = useState(false);
  const [busca, setBusca] = useState('');
  const [formAberto, setFormAberto] = useState(false);

  // Campos de novo alimento com autocomplete e peso unitário para agrupamento
  const [nomeInput, setNomeInput] = useState('');
  const [quantidade, setQuantidade] = useState('1');
  const [pesoUnitInput, setPesoUnitInput] = useState('');
  const [unidade, setUnidade] = useState('un');
  const [local, setLocal] = useState<LocalArmazenamento>('armario');
  const [localAlteradoManual, setLocalAlteradoManual] = useState(false);
  const [validade, setValidade] = useState(somarDiasISO(30));
  const [medidorNome, setMedidorNome] = useState('');
  const [medidorGramas, setMedidorGramas] = useState('');
  const [refSelecionada, setRefSelecionada] = useState<ProdutoReferencia | null>(null);
  const [itemPerfilAbertoId, setItemPerfilAbertoId] = useState<string | null>(null);

  // Dica de conservação expandida + editor de pote medidor por item
  const [dicaAbertaId, setDicaAbertaId] = useState<string | null>(null);
  const [medidorEditId, setMedidorEditId] = useState<string | null>(null);
  const [medidorEditNome, setMedidorEditNome] = useState('Pote medidor');
  const [medidorEditGramas, setMedidorEditGramas] = useState('40');

  // Scanner QR NFC-e, Foto Comprimida & Revisão Apple Clean
  const [scannerModal, setScannerModal] = useState<'ean' | 'nfce' | null>(null);
  const [codigoInput, setCodigoInput] = useState('');
  const [cameraAtiva, setCameraAtiva] = useState(false);
  const [processandoFotoNota, setProcessandoFotoNota] = useState(false);
  const [feedbackScanner, setFeedbackScanner] = useState<string | null>(null);
  const [itensRevisaoNota, setItensRevisaoNota] = useState<ItemRevisaoNota[]>([]);
  const [previewFotoNota, setPreviewFotoNota] = useState<string | null>(null);
  const [salvandoRevisaoNota, setSalvandoRevisaoNota] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerScanRef = useRef<number | null>(null);
  const fotoNotaInputRef = useRef<HTMLInputElement | null>(null);
  const fotoGaleriaNotaInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (abrirNotaFiscalAoEntrar) {
      setFeedbackScanner(null);
      setScannerModal('nfce');
      onConsumiuAberturaNotaFiscal?.();
    }
  }, [abrirNotaFiscalAoEntrar, onConsumiuAberturaNotaFiscal]);

  // Novo item na lista de compras
  const [novoCompraNome, setNovoCompraNome] = useState('');
  const [novoCompraQtd, setNovoCompraQtd] = useState('1');
  const [novoCompraUn, setNovoCompraUn] = useState('un');

  const sugestoesAutocomplete = useMemo(() => {
    const t = normalizarTexto(nomeInput);
    if (!t || (refSelecionada && normalizarTexto(refSelecionada.nome_padrao) === t)) return [];
    return catalogo
      .filter((p) => {
        const padrao = normalizarTexto(p.nome_padrao);
        const sins = (p.sinonimos || []).map(normalizarTexto);
        return padrao.includes(t) || sins.some((s) => s.includes(t));
      })
      .slice(0, 5);
  }, [nomeInput, catalogo, refSelecionada]);

  const selecionarSugestao = (prod: ProdutoReferencia) => {
    setRefSelecionada(prod);
    setNomeInput(prod.nome_padrao);
    const prefSalva =
      (prod.codigo_ean && mapaLocaisPreferidos[`ean:${prod.codigo_ean}`]) ||
      mapaLocaisPreferidos[gerarChaveNomeProduto(prod.nome_padrao)] ||
      null;
    const locSugerido = sugerirLocalArmazenamentoAutomatico({
      nome: prod.nome_padrao,
      categoria: prod.categoria,
      preferenciaSalva: prefSalva,
      ref: prod,
    });
    setLocal(locSugerido);
    setLocalAlteradoManual(false);
    setQuantidade('1');
    if (prod.unidade_padrao === 'g' || prod.unidade_padrao === 'ml') {
      const pesoPadrao = Number(prod.peso_medio_gramas || 500);
      if (pesoPadrao === 1000) {
        setPesoUnitInput('1');
        setUnidade(prod.unidade_padrao === 'g' ? 'kg' : 'L');
      } else {
        setPesoUnitInput(String(pesoPadrao));
        setUnidade(prod.unidade_padrao);
      }
    } else {
      setPesoUnitInput('');
      setUnidade(prod.unidade_padrao);
    }
    const dias = diasSugeridosPorLocal(prod, locSugerido);
    setValidade(somarDiasISO(dias));
    if (normalizarTexto(prod.nome_padrao).includes('arroz')) {
      setMedidorNome('Pote medidor');
      setMedidorGramas('40');
    }
  };

  const handleChipRapido = async (prod: ProdutoReferencia) => {
    const prefSalva =
      (prod.codigo_ean && mapaLocaisPreferidos[`ean:${prod.codigo_ean}`]) ||
      mapaLocaisPreferidos[gerarChaveNomeProduto(prod.nome_padrao)] ||
      null;
    const locSugerido = sugerirLocalArmazenamentoAutomatico({
      nome: prod.nome_padrao,
      categoria: prod.categoria,
      preferenciaSalva: prefSalva,
      ref: prod,
    });
    const dias = diasSugeridosPorLocal(prod, locSugerido);
    const isArroz = normalizarTexto(prod.nome_padrao).includes('arroz');
    const temEmbalagemPeso = prod.unidade_padrao === 'g' || prod.unidade_padrao === 'ml';
    const pesoGramas = Number(prod.peso_medio_gramas || 500);
    const converterParaKgOuL = temEmbalagemPeso && pesoGramas === 1000;

    await onAdicionarItem({
      produto_referencia_id: prod.id.startsWith('ref-') ? null : prod.id,
      nome_exibicao: prod.nome_padrao,
      categoria: prod.categoria,
      quantidade: 1,
      peso_volume_unitario: temEmbalagemPeso ? (converterParaKgOuL ? 1 : pesoGramas) : null,
      unidade_medida: converterParaKgOuL
        ? prod.unidade_padrao === 'g'
          ? 'kg'
          : 'L'
        : prod.unidade_padrao,
      local_armazenamento: locSugerido,
      data_validade: somarDiasISO(dias),
      aberto_em: null,
      medidor_nome: isArroz ? 'Pote medidor' : null,
      medidor_gramas: isArroz ? 40 : null,
      valor_estimado_brl: prod.preco_medio_brl || 8.5,
      codigo_ean: prod.codigo_ean || null,
    });
  };

  const handleSalvarForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nomeInput.trim() || contemPayloadMalicioso(nomeInput) || contemPayloadMalicioso(medidorNome)) {
      return;
    }
    const nomeSeguro = sanitizarTextoCurto(nomeInput, 90);
    if (!nomeSeguro) return;
    const ref = refSelecionada || encontrarProdutoReferencia(nomeSeguro, catalogo);
    const qtdUnidades = sanitizarNumeroPositivo(quantidade, 1, 0.1, 100000);
    const pesoInformado = pesoUnitInput.trim()
      ? sanitizarNumeroPositivo(pesoUnitInput, 1, 0.001, 100000)
      : null;

    await onAdicionarItem({
      produto_referencia_id: ref && !ref.id.startsWith('ref-') ? ref.id : null,
      nome_exibicao: ref?.nome_padrao || nomeSeguro,
      categoria: ref?.categoria || 'Mercearia',
      quantidade: qtdUnidades,
      peso_volume_unitario: pesoInformado,
      unidade_medida: unidade,
      local_armazenamento: local,
      data_validade: validade,
      aberto_em: null,
      medidor_nome: medidorGramas
        ? sanitizarTextoCurto(medidorNome || 'Pote medidor', 50)
        : null,
      medidor_gramas: medidorGramas
        ? sanitizarNumeroPositivo(medidorGramas, 40, 1, 50000)
        : null,
      valor_estimado_brl: sanitizarNumeroPositivo(
        (ref?.preco_medio_brl || 8.5) * (pesoInformado || unidade === 'un' ? qtdUnidades : 1),
        8.5,
        0,
        50000
      ),
      codigo_ean: ref?.codigo_ean || null,
    });
    setNomeInput('');
    setQuantidade('1');
    setPesoUnitInput('');
    setLocalAlteradoManual(false);
    setLocal('armario');
    setMedidorNome('');
    setMedidorGramas('');
    setRefSelecionada(null);
    setFormAberto(false);
  };

  const pararCamera = () => {
    if (timerScanRef.current) {
      window.clearInterval(timerScanRef.current);
      timerScanRef.current = null;
    }
    if ((streamRef as any).loopCtrl) {
      (streamRef as any).loopCtrl.parar();
      (streamRef as any).loopCtrl = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraAtiva(false);
  };

  const montarItemRevisaoZeroTokens = (
    nomeBruto: string,
    qtdInput = 1,
    unInput?: string
  ): ItemRevisaoNota => {
    const nomeLimpo = sanitizarTextoCurto(nomeBruto, 80) || 'Alimento';
    const ref = encontrarProdutoReferencia(nomeLimpo, catalogo);
    const localSug: LocalArmazenamento = ref?.local_padrao || 'geladeira';
    const categoriaSug = ref?.categoria || 'Mercearia';
    const dias = ref
      ? diasSugeridosPorLocal(ref, localSug)
      : diasDeterministicosPorCategoria(categoriaSug, localSug);
    const unFinal =
      unInput ||
      ref?.unidade_padrao ||
      'un';
    const qtdFinal =
      qtdInput > 0
        ? qtdInput
        : unFinal === 'g' || unFinal === 'ml'
        ? Number(ref?.peso_medio_gramas || 500)
        : 1;

    return {
      idTemp: `rev-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      selecionado: true,
      nome_exibicao: ref?.nome_padrao || nomeLimpo,
      categoria: categoriaSug,
      quantidade: sanitizarNumeroPositivo(qtdFinal, 1, 0.05, 50000),
      unidade_medida: unFinal,
      local_armazenamento: localSug,
      data_validade: somarDiasISO(dias),
      produto_referencia_id: ref && !ref.id.startsWith('ref-') ? ref.id : null,
      valor_estimado_brl: sanitizarNumeroPositivo(ref?.preco_medio_brl, 8.5, 0, 50000),
    };
  };

  const checarCotaNotaFiscal = (): boolean => {
    const statusAssinatura = avaliarStatusAssinaturaTrial(perfil);
    if (!statusAssinatura.temAcessoAtivo) {
      pararCamera();
      setScannerModal(null);
      onAbrirPaywall?.();
      return false;
    }
    return true;
  };

  const iniciarCameraScanner = async () => {
    if (scannerModal === 'nfce' && !checarCotaNotaFiscal()) return;
    setFeedbackScanner(null);
    pararCamera();
    try {
      const { stream } = await abrirStreamCameraTraseiraHD();
      streamRef.current = stream;
      setCameraAtiva(true);
      setTimeout(() => {
        const videoEl = videoRef.current;
        if (!videoEl || !streamRef.current) return;
        videoEl.srcObject = streamRef.current;
        videoEl.setAttribute('playsinline', 'true');
        videoEl.play().catch(() => {});

        const ctrl: ControladorScannerAoVivo = iniciarLoopDecodificacaoHD({
          videoEl,
          incluirEan: scannerModal === 'ean',
          onDetectado: async (valorLido) => {
            setCodigoInput(valorLido);
            pararCamera();
            if (scannerModal === 'ean') {
              const prod =
                catalogo.find((p) => p.codigo_ean === valorLido) ||
                encontrarProdutoReferencia(valorLido, catalogo);
              if (prod) {
                await handleChipRapido(prod);
                setFeedbackScanner(
                  `✅ Código ${valorLido} lido! ${prod.nome_padrao} adicionado automaticamente.`
                );
                setCodigoInput('');
              } else {
                setFeedbackScanner(`Código ${valorLido} lido! Confirme abaixo.`);
              }
            } else {
              setFeedbackScanner('✅ QR Code lido! Toque em Revisar Itens abaixo.');
            }
          },
        });
        (streamRef as any).loopCtrl = ctrl;
      }, 120);
    } catch (err: any) {
      setFeedbackScanner(
        err?.message ||
          'Stream ao vivo indisponível. Toque em "Tirar Foto da Nota (Câmera Nativa)" abaixo!'
      );
    }
  };

  const handleCapturarFotoNotaNativa = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const arquivo = e.target.files?.[0];
    e.target.value = '';
    if (!arquivo) return;
    if (!checarCotaNotaFiscal()) return;

    pararCamera();
    setScannerModal('nfce');
    setItensRevisaoNota([]);
    setProcessandoFotoNota(true);
    setFeedbackScanner('Comprimindo foto da nota fiscal no navegador...');

    try {
      const { base64, dataUrl, kbFinal, qrDetectado } = await comprimirFotoNotaCanvas(arquivo);
      setPreviewFotoNota(dataUrl);
      setFeedbackScanner(
        `Foto preparada (${kbFinal} KB). Extraindo ingredientes da nota fiscal...`
      );

      const {
        data: { session },
      } = await supabase.auth.getSession();
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (session?.access_token) {
        headers['Authorization'] = `Bearer ${session.access_token}`;
      }

      let itensBrutos: { nome: string; quantidade?: number; unidade?: string }[] = [];
      try {
        const resp = await fetch(N8N_NOTA_WEBHOOK_URL, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            imagem_base64: base64,
            mime_type: 'image/jpeg',
            qr_detectado: qrDetectado
              ? removerDadosPessoaisNotaFiscal(qrDetectado).textoLimpo
              : null,
          }),
        });

        const json = resp.ok ? await resp.json().catch(() => ({})) : {};
        if (Array.isArray(json?.itens)) {
          itensBrutos = json.itens.map((it: any) => ({
            nome: String(it.nome || it.nome_exibicao || ''),
            quantidade: Number(it.quantidade || 1),
            unidade: it.unidade || it.unidade_medida,
          }));
        }
      } catch {
        // segue para OCR local no navegador se o servidor não estiver acessível
      }

      // Fallback OCR local no próprio navegador caso o servidor/proxy não tenha retornado itens
      if (itensBrutos.length === 0) {
        try {
          setFeedbackScanner(
            'Lendo ingredientes impressos na nota fiscal com OCR local em português...'
          );
          const tesseractMod: any = await import('tesseract.js');
          const createWorker =
            tesseractMod.createWorker || tesseractMod.default?.createWorker;
          if (createWorker) {
            const worker = await createWorker('por');
            const {
              data: { text },
            } = await worker.recognize(dataUrl);
            await worker.terminate();
            itensBrutos = extrairItensCupomFiscalBrasil(text || '');
          }
        } catch {
          // prossegue para revisão assistida caso OCR offline falhe
        }
      }

      const montados = itensBrutos
        .filter((it) => it.nome && !contemPayloadMalicioso(it.nome))
        .map((it) =>
          montarItemRevisaoZeroTokens(
            removerDadosPessoaisNotaFiscal(it.nome).textoLimpo,
            Number(it.quantidade || 1),
            it.unidade
          )
        );

      if (montados.length > 0) {
        setItensRevisaoNota(montados);
        setFeedbackScanner(
          `✅ ${montados.length} ingrediente(s) identificados na nota fiscal (${kbFinal} KB • CPF/dados pessoais descartados). Revise e confirme abaixo:`
        );
      } else if (qrDetectado) {
        const padroesQr = catalogo
          .filter((c) => c.frequente)
          .slice(0, 4)
          .map((p) => montarItemRevisaoZeroTokens(p.nome_padrao));
        setItensRevisaoNota(padroesQr);
        setFeedbackScanner(
          `✅ QR Code NFC-e detectado na foto (${kbFinal} KB)! Confirme ou ajuste os itens abaixo:`
        );
      } else {
        setItensRevisaoNota([montarItemRevisaoZeroTokens('Novo Alimento da Nota', 1, 'un')]);
        setFeedbackScanner(
          `Foto recebida (${kbFinal} KB), mas as letras da nota estavam desfocadas ou escuras. Aproxime mais a câmera dos produtos ou edite os itens abaixo:`
        );
      }
    } catch {
      setFeedbackScanner(
        'Não foi possível ler a foto. Tente aproximar mais do cupom ou digite os itens abaixo.'
      );
    } finally {
      setProcessandoFotoNota(false);
    }
  };

  const processarScannerSemIA = async () => {
    const valor = codigoInput.trim();
    if (!valor) return;

    if (scannerModal === 'ean') {
      const prod =
        catalogo.find((p) => p.codigo_ean === valor) ||
        encontrarProdutoReferencia(valor, catalogo);
      if (prod) {
        await handleChipRapido(prod);
        setFeedbackScanner(
          `✅ ${prod.nome_padrao} adicionado automaticamente com validade sugerida!`
        );
        setCodigoInput('');
      } else {
        setFeedbackScanner(
          'EAN não encontrado no catálogo. Dica: teste 7891000053508 (Leite Moça) ou 7896006711115 (Arroz).'
        );
      }
      return;
    }

    if (!checarCotaNotaFiscal()) return;

    const { textoLimpo, dadosSensiveisDescartados } = removerDadosPessoaisNotaFiscal(valor);
    const avisoLgpd = dadosSensiveisDescartados
      ? ' (CPF/dados fiscais descartados pela proteção LGPD)'
      : '';

    if (/^https?:\/\//i.test(valor)) {
      const itensQr = catalogo
        .filter((c) => c.frequente)
        .slice(0, 4)
        .map((p) => montarItemRevisaoZeroTokens(p.nome_padrao));
      setItensRevisaoNota(itensQr);
      setFeedbackScanner(
        `✅ QR Code NFC-e lido${avisoLgpd}! Revise e confirme os alimentos abaixo:`
      );
      setCodigoInput('');
      return;
    }

    const linhas = textoLimpo
      .split(/[\n,;]+/)
      .map((l) => l.trim())
      .filter((l) => l.length >= 2 && !l.startsWith('['));

    if (linhas.length > 0) {
      setItensRevisaoNota(linhas.map((linha) => montarItemRevisaoZeroTokens(linha)));
      setFeedbackScanner(
        `✅ ${linhas.length} item(ns) preparados com validade automática${avisoLgpd}. Confirme abaixo:`
      );
      setCodigoInput('');
    } else {
      setFeedbackScanner(
        'Tire uma foto da nota no botão acima, aponte para o QR Code ou digite os itens.'
      );
    }
  };

  const handleConfirmarRevisaoNota = async () => {
    const escolhidos = itensRevisaoNota.filter(
      (i) => i.selecionado && i.nome_exibicao.trim().length > 0
    );
    if (escolhidos.length === 0) return;
    if (!checarCotaNotaFiscal()) return;

    setSalvandoRevisaoNota(true);
    try {
      for (const item of escolhidos) {
        const isArroz = normalizarTexto(item.nome_exibicao).includes('arroz');
        await onAdicionarItem({
          produto_referencia_id: item.produto_referencia_id,
          nome_exibicao: sanitizarTextoCurto(item.nome_exibicao, 90) || 'Alimento',
          categoria: item.categoria,
          quantidade: sanitizarNumeroPositivo(item.quantidade, 1, 0.05, 50000),
          unidade_medida: item.unidade_medida,
          local_armazenamento: item.local_armazenamento,
          data_validade: item.data_validade,
          aberto_em: null,
          medidor_nome: isArroz ? 'Pote medidor' : null,
          medidor_gramas: isArroz ? 40 : null,
          valor_estimado_brl: item.valor_estimado_brl,
        });
      }
      await onIncrementarNotasLidas?.();
      setItensRevisaoNota([]);
      setFeedbackScanner(
        `🎉 ${escolhidos.length} alimento(s) abastecidos em estoque_itens e +1 nota contabilizada no mês!`
      );
    } finally {
      setSalvandoRevisaoNota(false);
    }
  };

  const itensFrequentes = useMemo(
    () => catalogo.filter((c) => c.frequente).slice(0, 8),
    [catalogo]
  );

  const mapaPrevisaoPorId = useMemo(() => {
    const m = new Map<string, PrevisaoDuracaoEssencial>();
    for (const p of previsoesDuracao) {
      m.set(p.estoque_item_id, p);
    }
    return m;
  }, [previsoesDuracao]);

  const itensEmFalta = useMemo(() => {
    return estoque.filter(
      (i) => Boolean(i.monitorar_falta) && (i.quantidade <= 0 || i.status !== 'disponivel')
    );
  }, [estoque]);

  const orcamentoEmFalta = useMemo(() => {
    let totalCents = 0;
    let comHistoricoCount = 0;
    const precosPorItemId = new Map<
      string,
      { precoUnitario: number; mercadoNome: string | null }
    >();

    for (const item of itensEmFalta) {
      const varHist = encontrarVariacaoPrecoParaAlvo(
        {
          nome: item.nome_exibicao,
          codigo_ean: item.codigo_ean,
        },
        variacoesPreco
      );

      const precoUnit =
        varHist && varHist.ultimo_preco_unitario > 0
          ? varHist.ultimo_preco_unitario
          : item.preco_pago && item.preco_pago > 0
          ? Number(item.preco_pago)
          : null;

      if (precoUnit != null && precoUnit > 0) {
        totalCents += Math.round(precoUnit * 100);
        comHistoricoCount += 1;
        precosPorItemId.set(item.id, {
          precoUnitario: Number(precoUnit.toFixed(2)),
          mercadoNome: varHist?.ultimo_mercado_nome || null,
        });
      }
    }

    return {
      totalEstimadoBrl: Number((totalCents / 100).toFixed(2)),
      comHistoricoCount,
      totalItensEmFalta: itensEmFalta.length,
      precosPorItemId,
    };
  }, [itensEmFalta, variacoesPreco]);

  const itensFiltrados = useMemo(() => {
    return estoque
      .filter((i) => i.status === 'disponivel' && i.quantidade > 0)
      .filter((i) =>
        filtroLocal === 'todos' || filtroLocal === 'compras' || filtroLocal === 'em_falta'
          ? true
          : normalizarLocalFisico(i.local_armazenamento) === filtroLocal
      )
      .filter((i) => (busca ? normalizarTexto(i.nome_exibicao).includes(normalizarTexto(busca)) : true))
      .sort((a, b) => a.data_validade.localeCompare(b.data_validade));
  }, [estoque, filtroLocal, busca]);

  const compartilharEmFalta = (canal: 'whatsapp' | 'telegram') => {
    if (itensEmFalta.length === 0) return;
    const linhas = itensEmFalta.map((i) => `• ${i.nome_exibicao}`).join('\n');
    const msg = `📌 *Itens Essenciais Em Falta (${cozinhaAtiva?.nome || 'Casa'})*:\n${linhas}`;
    if (canal === 'whatsapp') {
      window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, '_blank', 'noopener,noreferrer');
    } else {
      window.open(
        `https://t.me/share/url?url=${encodeURIComponent(window.location.origin)}&text=${encodeURIComponent(msg)}`,
        '_blank',
        'noopener,noreferrer'
      );
    }
  };

  return (
    <div className="space-y-4 pb-28 animate-spring">
      {/* Topo da Cozinha Compartilhada (Seletor de Casa + Botão 👥 Compartilhar + Pílula Somente Leitura) */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {cozinhas.length > 1 && onTrocarCozinha ? (
            <select
              value={cozinhaAtiva?.id || ''}
              onChange={(e) => onTrocarCozinha(e.target.value)}
              className="px-3.5 py-1.5 apple-glass-btn text-xs font-bold text-slate-800 cursor-pointer"
            >
              {cozinhas.map((c) => (
                <option key={c.id} value={c.id}>
                  🏠 {c.nome} ({c.papel === 'dono' ? 'Dono' : c.papel === 'editor' ? 'Editor' : 'Só ver'})
                </option>
              ))}
            </select>
          ) : (
            <span className="px-3 py-1.5 rounded-full apple-glass text-xs font-bold text-slate-800">
              🏠 {cozinhaAtiva?.nome || 'Minha Cozinha'}
            </span>
          )}

          {somenteLeitura && (
            <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-slate-200/80 text-slate-700 text-[11px] font-bold">
              <Eye className="w-3.5 h-3.5" />
              Somente leitura
            </span>
          )}

          {atividadesCozinha[0] && (
            <span className="hidden sm:inline-flex items-center gap-1 px-3 py-1 rounded-full bg-white/60 border border-white/80 text-[11px] text-slate-600 max-w-xs truncate">
              ⚡ {atividadesCozinha[0].resumo}
            </span>
          )}
        </div>

        {onAbrirCompartilharCozinha && (
          <button
            type="button"
            onClick={onAbrirCompartilharCozinha}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 apple-glass-btn text-xs font-bold text-slate-800 cursor-pointer"
          >
            <Users className="w-3.5 h-3.5 text-[#34C759]" />
            <span>👥 Compartilhar</span>
          </button>
        )}
      </div>

      {/* Barra de Digitação por Voz do Teclado & Modo Prateleira (Apple Liquid Glass) */}
      {onExecutarComandoTexto && (
        <div className="apple-glass rounded-3xl p-3.5 sm:p-4">
          <BarraComandoTexto
            processando={processandoCmdBarra}
            respostaModoPrateleira={respostaModoPrateleira}
            onFecharModoPrateleira={onFecharModoPrateleira}
            placeholder={
              somenteLeitura
                ? 'Modo Prateleira: pergunte "Quanto paguei no leite?" ou "Tenho arroz em casa?"'
                : undefined
            }
            exemplos={
              somenteLeitura
                ? ['Quanto paguei no leite?', 'Tenho arroz em casa?', 'Preço do café']
                : undefined
            }
            onEnviar={async (txt) => {
              setProcessandoCmdBarra(true);
              try {
                await onExecutarComandoTexto(txt);
              } finally {
                setProcessandoCmdBarra(false);
              }
            }}
          />
        </div>
      )}

      {/* Segmented Control Estilo iOS (Todos | 🧊 Geladeira | ❄️ Freezer | 🗄️ Armário) + Atalhos Em Falta & Compras */}
      <div className="space-y-2">
        <div className="apple-glass rounded-2xl p-1 flex items-center gap-1 overflow-x-auto no-scrollbar">
          {SEGMENTOS_FISICOS.map((seg) => {
            const ativo = filtroLocal === seg.id;
            const badgeCount =
              seg.id === 'todos'
                ? estoque.filter((e) => e.status === 'disponivel' && e.quantidade > 0).length
                : estoque.filter(
                    (e) =>
                      e.status === 'disponivel' &&
                      e.quantidade > 0 &&
                      normalizarLocalFisico(e.local_armazenamento) === seg.id
                  ).length;

            return (
              <button
                key={seg.id}
                type="button"
                onClick={() => setFiltroLocal(seg.id)}
                className={`flex-1 min-w-fit shrink-0 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                  ativo
                    ? 'bg-white text-slate-900 shadow-sm ring-1 ring-black/5'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-white/45'
                }`}
              >
                {seg.emoji && <span>{seg.emoji}</span>}
                <span>{seg.label}</span>
                <span
                  className={`px-1.5 py-0.2 rounded-full text-[10px] tabular-nums ${
                    ativo
                      ? 'bg-[#34C759]/18 text-emerald-800 font-extrabold'
                      : 'bg-slate-200/70 text-slate-600'
                  }`}
                >
                  {badgeCount}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          <button
            type="button"
            onClick={() => setFiltroLocal('em_falta')}
            className={`shrink-0 inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold cursor-pointer ${
              filtroLocal === 'em_falta' ? 'apple-glass-btn-primary' : 'apple-glass-btn text-slate-700'
            }`}
          >
            <span>📌</span>
            <span>Em Falta</span>
            <span
              className={`px-1.5 py-0.2 rounded-full text-[10px] ${
                filtroLocal === 'em_falta'
                  ? 'bg-white/25 text-white'
                  : itensEmFalta.length > 0
                  ? 'bg-rose-100 text-rose-700 font-bold'
                  : 'bg-slate-200/70 text-slate-600'
              }`}
            >
              {itensEmFalta.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setFiltroLocal('compras')}
            className={`shrink-0 inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold cursor-pointer ${
              filtroLocal === 'compras' ? 'apple-glass-btn-primary' : 'apple-glass-btn text-slate-700'
            }`}
          >
            <span>🛒</span>
            <span>Lista de Compras</span>
            <span
              className={`px-1.5 py-0.2 rounded-full text-[10px] ${
                filtroLocal === 'compras'
                  ? 'bg-white/25 text-white'
                  : 'bg-slate-200/70 text-slate-600'
              }`}
            >
              {listaCompras.filter((c) => !c.comprado).length}
            </span>
          </button>
        </div>
      </div>

      {/* Sub-aba: EM FALTA (Somente Essenciais Marcados com monitorar_falta = true e quantidade <= 0) */}
      {filtroLocal === 'em_falta' ? (
        <div className="apple-glass rounded-3xl p-5 space-y-4">
          {/* Card Apple Glass: Orçamento Estimado da Reposição (SQL vw_ultimo_preco_e_variacao) */}
          <div className="apple-glass rounded-2xl p-4 border border-[#34C759]/30 bg-gradient-to-r from-[#34C759]/12 via-white/65 to-white/55 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="space-y-0.5">
              <p className="text-sm sm:text-base font-extrabold text-slate-900">
                🛒 Custo estimado da reposição: ~{formatarMoedaBRL(orcamentoEmFalta.totalEstimadoBrl)}
              </p>
              <p className="text-xs text-slate-600">
                {orcamentoEmFalta.totalItensEmFalta === 0
                  ? 'Nenhum item essencial zerado no momento.'
                  : `${orcamentoEmFalta.comHistoricoCount} de ${orcamentoEmFalta.totalItensEmFalta} ${
                      orcamentoEmFalta.totalItensEmFalta === 1 ? 'item já tem' : 'itens já têm'
                    } histórico de preço nas suas notas fiscais.`}
              </p>
            </div>
            {orcamentoEmFalta.comHistoricoCount > 0 && (
              <span className="self-start sm:self-center px-3 py-1 rounded-full bg-[#34C759]/18 text-emerald-900 text-[11px] font-bold shrink-0">
                Baseado no seu último cupom
              </span>
            )}
          </div>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                <Pin className="w-5 h-5 text-[#34C759]" />
                Essenciais Em Falta
              </h2>
              <p className="text-xs text-slate-600">
                Apenas alimentos marcados por você com <strong>📌 Essencial</strong> aparecem aqui
                quando zeram.
              </p>
            </div>

            {itensEmFalta.length > 0 && (
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => compartilharEmFalta('whatsapp')}
                  className="inline-flex items-center gap-1.5 px-3 py-2 apple-glass-btn-primary text-xs font-bold cursor-pointer"
                >
                  <Share2 className="w-3.5 h-3.5" />
                  WhatsApp
                </button>
                <button
                  type="button"
                  onClick={() => compartilharEmFalta('telegram')}
                  className="inline-flex items-center gap-1.5 px-3 py-2 apple-glass-btn text-xs font-bold text-sky-700 cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  Telegram
                </button>
              </div>
            )}
          </div>

          {itensEmFalta.length === 0 ? (
            <div className="p-6 rounded-2xl bg-white/55 border border-white/80 text-center space-y-1.5">
              <p className="text-sm font-bold text-slate-800">
                Nenhum item essencial em falta agora!
              </p>
              <p className="text-xs text-slate-500">
                Marque itens básicos (Arroz, Feijão, Café, Leite, Manteiga) com o botão{' '}
                <strong>📌 Essencial</strong> no card para ser avisado quando acabarem.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {itensEmFalta.map((item) => {
                const ref = encontrarProdutoReferencia(item.nome_exibicao, catalogo);
                return (
                  <div
                    key={item.id}
                    className="p-3.5 rounded-2xl bg-white/75 border border-white/85 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-2xl bg-white border border-slate-200/80 flex items-center justify-center text-lg shrink-0 overflow-hidden">
                        {item.foto_url ? (
                          <img
                            src={item.foto_url}
                            alt={item.nome_exibicao}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <span>{ref?.icone || '📌'}</span>
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-slate-900 truncate">
                          {item.nome_exibicao}
                        </p>
                        <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                          <span className="text-[11px] text-rose-600 font-semibold">
                            Zerado •{' '}
                            {item.peso_volume_unitario
                              ? `${item.peso_volume_unitario} ${item.unidade_medida}`
                              : item.categoria}
                          </span>
                          {(() => {
                            const histItem = orcamentoEmFalta.precosPorItemId.get(item.id);
                            if (!histItem) return null;
                            return (
                              <span className="px-2 py-0.5 rounded-full bg-[#34C759]/14 text-emerald-900 text-[10px] font-bold">
                                ~{formatarMoedaBRL(histItem.precoUnitario)}
                                {histItem.mercadoNome ? ` • ${histItem.mercadoNome}` : ''}
                              </span>
                            );
                          })()}
                        </div>
                      </div>
                    </div>

                    {!somenteLeitura && (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => onReporItemEmFalta?.(item)}
                          className="inline-flex items-center gap-1 px-3.5 py-2 apple-glass-btn-primary text-xs font-bold cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Comprei
                        </button>
                        {onAlternarMonitorarFalta && (
                          <button
                            type="button"
                            onClick={() => onAlternarMonitorarFalta(item)}
                            className="p-2 rounded-full text-slate-400 hover:text-rose-600 cursor-pointer"
                            title="Parar de monitorar falta deste item"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : filtroLocal === 'compras' ? (
        <div className="glass-card rounded-3xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                <ShoppingCart className="w-5 h-5 text-emerald-600" />
                Lista de Compras Inteligente
              </h2>
              <p className="text-xs text-slate-500">
                Ao tocar em <strong>Comprei!</strong>, o item migra direto para sua geladeira/despensa com validade sugerida.
              </p>
            </div>
          </div>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!novoCompraNome.trim() || contemPayloadMalicioso(novoCompraNome)) return;
              const itemSeguro = sanitizarTextoCurto(novoCompraNome, 90);
              if (!itemSeguro) return;
              await onAdicionarListaCompras(
                itemSeguro,
                sanitizarNumeroPositivo(novoCompraQtd, 1, 0.1, 100000),
                novoCompraUn
              );
              setNovoCompraNome('');
            }}
            className="flex flex-wrap sm:flex-nowrap gap-2"
          >
            <input
              type="text"
              value={novoCompraNome}
              onChange={(e) => setNovoCompraNome(e.target.value)}
              placeholder="Adicionar item que falta (ex.: Leite Integral)..."
              className="flex-1 px-4 py-2.5 rounded-2xl bg-white/85 border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-400"
            />
            <input
              type="number"
              step="any"
              value={novoCompraQtd}
              onChange={(e) => setNovoCompraQtd(e.target.value)}
              className="w-20 px-3 py-2.5 rounded-2xl bg-white/85 border border-slate-200 text-sm"
            />
            <select
              value={novoCompraUn}
              onChange={(e) => setNovoCompraUn(e.target.value)}
              className="px-3 py-2.5 rounded-2xl bg-white/85 border border-slate-200 text-sm"
            >
              <option value="un">un</option>
              <option value="g">g</option>
              <option value="kg">kg</option>
              <option value="ml">ml</option>
              <option value="L">L</option>
            </select>
            <button
              type="submit"
              className="px-4 py-2.5 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
            >
              + Adicionar
            </button>
          </form>

          {listaCompras.length === 0 ? (
            <div className="p-5 rounded-2xl bg-white/60 text-center text-xs text-slate-500">
              Sua lista de compras está vazia. Você também pode gerar em 1 clique a partir de qualquer receita!
            </div>
          ) : (
            <div className="space-y-2">
              {listaCompras.map((item) => (
                <div
                  key={item.id}
                  className="p-3.5 rounded-2xl bg-white/85 border border-slate-200/75 flex items-center justify-between gap-3"
                >
                  <div>
                    <p className="text-sm font-semibold text-slate-900">
                      {item.nome_item}{' '}
                      <span className="text-xs font-normal text-slate-500">
                        ({item.quantidade} {item.unidade_medida})
                      </span>
                    </p>
                    {item.origem_receita_nome && (
                      <span className="text-[11px] text-emerald-700">
                        Para: {item.origem_receita_nome}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onMarcarCompradoLista(item)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-bold shadow-xs cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" />
                      Comprei!
                    </button>
                    <button
                      type="button"
                      onClick={() => onRemoverListaCompras(item.id)}
                      className="p-1.5 text-slate-400 hover:text-rose-600 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <>
          {/* Card Principal Visível: Fotografar Nota Fiscal do Mercado para Abastecer Estoque */}
          {!somenteLeitura && (
          <div className="apple-glass rounded-3xl p-4 sm:p-5 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] font-bold uppercase">
                    <Camera className="w-3 h-3" />
                    Foto da Nota do Mercado
                  </span>
                  <span className="text-[11px] font-semibold text-emerald-800">
                    {perfil.notas_lidas_mes || 0} notas no mês (Ilimitado VIDA Pro)
                  </span>
                </div>
                <h3 className="text-sm font-bold text-slate-900">
                  Fotografar Ingredientes da Nota Fiscal para o Estoque
                </h3>
                <p className="text-xs text-slate-600">
                  Tire uma foto da nota fiscal comprada no mercado ou escolha da galeria para
                  identificar os produtos e cadastrar automaticamente com validade.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={processandoFotoNota}
                  onClick={() => {
                    if (!checarCotaNotaFiscal()) return;
                    fotoNotaInputRef.current?.click();
                  }}
                  className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-2xl bg-gradient-to-r from-emerald-500 to-emerald-600 hover:from-emerald-600 hover:to-emerald-700 text-white text-xs font-bold shadow-md shadow-emerald-500/20 active:scale-95 transition-all cursor-pointer"
                >
                  <Camera className="w-4 h-4" />
                  Tirar Foto da Nota
                </button>
                <button
                  type="button"
                  disabled={processandoFotoNota}
                  onClick={() => {
                    if (!checarCotaNotaFiscal()) return;
                    fotoGaleriaNotaInputRef.current?.click();
                  }}
                  className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-2xl bg-white hover:bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-bold shadow-2xs active:scale-95 transition-all cursor-pointer"
                >
                  <ImageUp className="w-4 h-4 text-emerald-600" />
                  Galeria / Arquivo
                </button>
                {onAbrirImportadorUnificado && (
                  <>
                    <button
                      type="button"
                      onClick={() => onAbrirImportadorUnificado('nota', true)}
                      className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-2xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold shadow-2xs active:scale-95 transition-all cursor-pointer"
                    >
                      <QrCode className="w-4 h-4 text-emerald-400" />
                      Ler QR Code / PDF
                    </button>
                    <button
                      type="button"
                      onClick={() => onAbrirImportadorUnificado('documento-receita', false)}
                      className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-2xl bg-emerald-100 hover:bg-emerald-200/80 border border-emerald-300 text-emerald-950 text-xs font-bold shadow-2xs active:scale-95 transition-all cursor-pointer"
                    >
                      <FileUp className="w-4 h-4 text-emerald-700" />
                      Documento → Receita
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
          )}

          {/* Chips Rápidos: Itens Frequentes da Casa (1 Toque, Zero IA) */}
          {!somenteLeitura && (
          <div className="apple-glass rounded-3xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-700">
                ⚡ Adição Rápida em 1 Toque
              </span>
              <div className="flex flex-wrap items-center gap-1.5 w-full sm:w-auto">
                <button
                  type="button"
                  onClick={() => {
                    if (onAbrirImportadorUnificado) {
                      onAbrirImportadorUnificado('nota', true);
                      return;
                    }
                    setFeedbackScanner(null);
                    setItensRevisaoNota([]);
                    setScannerModal('nfce');
                  }}
                  className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-white hover:bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold shadow-2xs cursor-pointer"
                >
                  <QrCode className="w-3.5 h-3.5 text-emerald-600" />
                  Ler QR Code no Site
                </button>
                {onAbrirImportadorUnificado && (
                  <button
                    type="button"
                    onClick={() => onAbrirImportadorUnificado('documento-receita', false)}
                    className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-900 text-xs font-bold shadow-2xs cursor-pointer"
                  >
                    <FileUp className="w-3.5 h-3.5 text-emerald-700" />
                    Doc → Receita
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setFeedbackScanner(null);
                    setItensRevisaoNota([]);
                    setScannerModal('ean');
                  }}
                  className="inline-flex items-center justify-center gap-1 px-2.5 py-2 rounded-xl bg-white hover:bg-emerald-50 border border-slate-200 text-xs font-semibold text-slate-700 cursor-pointer"
                >
                  <Barcode className="w-3.5 h-3.5 text-emerald-600" />
                  Código EAN
                </button>
              </div>
            </div>

            <div className="flex items-center gap-2 overflow-x-auto pb-1">
              {itensFrequentes.map((prod) => (
                <button
                  key={prod.id}
                  type="button"
                  onClick={() => handleChipRapido(prod)}
                  className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-2xl bg-white/90 hover:bg-emerald-50 border border-slate-200/80 text-xs font-semibold text-slate-800 shadow-2xs active:scale-95 transition-all cursor-pointer"
                >
                  <span>{prod.icone}</span>
                  <span>+ {prod.nome_padrao}</span>
                </button>
              ))}
            </div>
          </div>
          )}

          {/* Busca + Botão Novo Alimento com Medidor */}
          <div className="flex items-center gap-2.5">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
              <input
                type="text"
                value={busca}
                onChange={(e) => setBusca(e.target.value)}
                placeholder="Buscar alimento na despensa ou geladeira..."
                className="w-full pl-10 pr-4 py-2.5 rounded-2xl apple-glass text-sm focus:outline-none focus:ring-2 focus:ring-[#34C759]/50"
              />
            </div>
            {!somenteLeitura && (
              <button
                type="button"
                onClick={() => setFormAberto((v) => !v)}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 apple-glass-btn-primary text-xs font-bold shrink-0 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Cadastrar Item
              </button>
            )}
          </div>

          {/* Formulário Translúcido com Autocomplete & Pote Medidor */}
          {formAberto && (
            <form
              onSubmit={handleSalvarForm}
              className="glass-card rounded-3xl p-5 space-y-4 border-emerald-300/80 animate-spring"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900">
                  Novo Alimento (Autocomplete Inteligente Zero-Tokens)
                </h3>
                <button
                  type="button"
                  onClick={() => setFormAberto(false)}
                  className="text-xs text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  Cancelar
                </button>
              </div>

              <div className="relative">
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Produto (aceita sinônimos: mandioca / aipim / macaxeira)
                </label>
                <input
                  type="text"
                  required
                  value={nomeInput}
                  onChange={(e) => {
                    const digitado = e.target.value;
                    setNomeInput(digitado);
                    setRefSelecionada(null);
                    if (!localAlteradoManual && digitado.trim().length >= 2) {
                      const refAuto = encontrarProdutoReferencia(digitado, catalogo);
                      const prefMem =
                        mapaLocaisPreferidos[gerarChaveNomeProduto(digitado)] || null;
                      const locAuto = sugerirLocalArmazenamentoAutomatico({
                        nome: digitado,
                        categoria: refAuto?.categoria,
                        preferenciaSalva: prefMem,
                        ref: refAuto,
                      });
                      setLocal(locAuto);
                      setValidade(somarDiasISO(diasSugeridosPorLocal(refAuto, locAuto)));
                    }
                  }}
                  placeholder="Digite ex.: Arroz, Leite Aberto, Alface, Mandioca..."
                  className="w-full px-4 py-2.5 rounded-2xl bg-white border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-400"
                />
                {sugestoesAutocomplete.length > 0 && (
                  <div className="mt-1 rounded-2xl bg-white border border-slate-200 shadow-lg overflow-hidden z-20">
                    {sugestoesAutocomplete.map((sug) => (
                      <button
                        key={sug.id}
                        type="button"
                        onClick={() => selecionarSugestao(sug)}
                        className="w-full px-4 py-2.5 text-left hover:bg-emerald-50 flex items-center justify-between text-xs border-b last:border-b-0 border-slate-100 cursor-pointer"
                      >
                        <span className="font-semibold text-slate-800">
                          {sug.icone} {sug.nome_padrao}{' '}
                          <span className="text-slate-400 font-normal">({sug.categoria})</span>
                        </span>
                        <span className="text-emerald-700 font-medium">
                          +{diasSugeridosPorLocal(sug, sug.local_padrao)} dias ({sug.unidade_padrao})
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Unidades (Qtd.)
                  </label>
                  <input
                    type="number"
                    step="any"
                    required
                    value={quantidade}
                    onChange={(e) => setQuantidade(e.target.value)}
                    placeholder="Ex.: 10"
                    className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Peso/Vol. por un.
                  </label>
                  <input
                    type="number"
                    step="any"
                    value={pesoUnitInput}
                    onChange={(e) => setPesoUnitInput(e.target.value)}
                    placeholder="Ex.: 1 ou 500"
                    className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Medida</label>
                  <select
                    value={unidade}
                    onChange={(e) => setUnidade(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-sm"
                  >
                    <option value="un">un</option>
                    <option value="kg">kg</option>
                    <option value="g">g</option>
                    <option value="L">L</option>
                    <option value="ml">ml</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Local</label>
                  <select
                    value={local}
                    onChange={(e) => {
                      const novoLocal = e.target.value as LocalArmazenamento;
                      setLocal(novoLocal);
                      setLocalAlteradoManual(true);
                      setValidade(somarDiasISO(diasSugeridosPorLocal(refSelecionada, novoLocal)));
                    }}
                    className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-sm"
                  >
                    <option value="geladeira">🧊 Geladeira</option>
                    <option value="freezer">❄️ Freezer</option>
                    <option value="armario">🗄️ Armário</option>
                  </select>
                </div>
                <div className="col-span-2 sm:col-span-1">
                  <label className="block text-xs font-medium text-slate-600 mb-1">Validade</label>
                  <input
                    type="date"
                    required
                    value={validade}
                    onChange={(e) => setValidade(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-sm"
                  />
                </div>
              </div>

              {/* Regra Específica Item 5: Medidor Personalizado da Casa (ex.: Pote de Arroz = 40g) */}
              <div className="p-3.5 rounded-2xl bg-emerald-50/75 border border-emerald-200/70 space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-900">
                  <Scale className="w-4 h-4 text-emerald-600" />
                  Pote / Medidor Padrão da Casa (Opcional — ex.: pote de arroz de 40g por porção)
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <input
                    type="text"
                    value={medidorNome}
                    onChange={(e) => setMedidorNome(e.target.value)}
                    placeholder="Nome do medidor (ex.: Pote medidor)"
                    className="px-3 py-2 rounded-xl bg-white border border-emerald-200 text-xs"
                  />
                  <input
                    type="number"
                    step="any"
                    value={medidorGramas}
                    onChange={(e) => setMedidorGramas(e.target.value)}
                    placeholder={`Medida por pote em ${unidade} (ex.: 40)`}
                    className="px-3 py-2 rounded-xl bg-white border border-emerald-200 text-xs"
                  />
                </div>
              </div>

              <button
                type="submit"
                className="w-full py-3 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-md cursor-pointer"
              >
                Salvar na Despensa VIDA
              </button>
            </form>
          )}

          {/* Lista de Itens do Estoque com Semáforo iOS */}
          <div className="space-y-2.5">
            {itensFiltrados.length === 0 ? (
              <div className="glass-card rounded-3xl p-8 text-center space-y-2">
                <p className="text-sm font-semibold text-slate-700">
                  Nenhum alimento neste filtro ainda
                </p>
                <p className="text-xs text-slate-500">
                  Toque em um dos chips rápidos acima (Leite, Ovos, Arroz, Tomate) ou dite suas compras pelo microfone central!
                </p>
              </div>
            ) : (
              itensFiltrados.map((item) => {
                const sem = obterSemaforoValidade(item.data_validade);
                const ref = encontrarProdutoReferencia(item.nome_exibicao, catalogo);
                const pilula = formatarPilulaEstoque(item);
                const mostrarDica = dicaAbertaId === item.id;
                const mostrarMedidorEdit = medidorEditId === item.id;

                return (
                  <div
                    key={item.id}
                    onClick={() => setItemPerfilAbertoId(item.id)}
                    className="glass-card rounded-2xl p-4 space-y-3 transition-all hover:shadow-md hover:border-emerald-300/80 cursor-pointer"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex items-start gap-3">
                        {/* Miniatura Foto Real 512x512 WebP ou Ícone Clean + Badge Câmera */}
                        <div
                          title="Tocar para abrir o Perfil do Alimento e trocar foto"
                          className="relative w-12 h-12 rounded-2xl bg-white/95 border border-slate-200/90 shadow-2xs flex items-center justify-center text-xl shrink-0 overflow-hidden"
                        >
                          {item.foto_url ? (
                            <img
                              src={item.foto_url}
                              alt={item.nome_exibicao}
                              loading="lazy"
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <span>{ref?.icone || '🥗'}</span>
                          )}
                          <span className="absolute bottom-0.5 right-0.5 w-4 h-4 rounded-full bg-slate-900/85 text-white ring-1 ring-white flex items-center justify-center">
                            <Camera className="w-2.5 h-2.5" />
                          </span>
                        </div>

                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <h4 className="text-sm font-bold text-slate-900">
                              {item.nome_exibicao}
                            </h4>
                            <span
                              className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${sem.badgeClass}`}
                            >
                              {sem.rotulo}
                            </span>
                            {((item.unidades_abertas || 0) > 0 || item.aberto_em) && (
                              <span className="px-2.5 py-0.5 rounded-full bg-amber-100/90 text-amber-800 border border-amber-300/80 text-[10px] font-bold">
                                📦 Aberto • Em uso
                                {(item.unidades_abertas || 0) > 1
                                  ? ` (${item.unidades_abertas} abertos)`
                                  : ''}
                                {item.peso_restante_aberto_g != null
                                  ? ` • ~${Math.round(item.peso_restante_aberto_g)}g`
                                  : ''}
                              </span>
                            )}
                            {item.monitorar_falta && (
                              <span className="px-2 py-0.5 rounded-full bg-[#34C759]/15 text-emerald-900 text-[10px] font-bold">
                                📌 Essencial
                              </span>
                            )}
                          </div>

                          {/* Pílula Translúcida Apple Clean (ex: 10 un • 1 kg | total 10 kg) */}
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white/80 backdrop-blur-md border border-emerald-200/90 text-xs font-bold text-slate-800 shadow-2xs">
                              <span>{pilula.principal}</span>
                              {pilula.total && (
                                <>
                                  <span className="text-slate-300 font-normal">|</span>
                                  <span className="text-emerald-700 font-semibold">
                                    {pilula.total}
                                  </span>
                                </>
                              )}
                            </span>

                            <span className="text-xs text-slate-500">
                              • {ROTULO_LOCAL_FISICO[normalizarLocalFisico(item.local_armazenamento)]}
                            </span>

                            {item.medidor_gramas ? (
                              <span className="text-xs text-emerald-700 font-semibold">
                                • 🥄 {item.medidor_nome || 'Pote'}: {item.medidor_gramas}g/porção
                              </span>
                            ) : null}
                          </div>

                          {/* Previsão Inteligente de Duração Média (Essenciais com >= 2 ciclos) */}
                          {(() => {
                            if (!item.monitorar_falta) return null;
                            const prev = mapaPrevisaoPorId.get(item.id);
                            if (!prev) return null;
                            const pertoAcabar = prev.dias_restantes_estimados <= 2;
                            return (
                              <p
                                className={`text-[11px] font-medium pt-0.5 ${
                                  pertoAcabar ? 'text-amber-800 font-semibold' : 'text-slate-500'
                                }`}
                              >
                                {formatarLegendaPrevisaoDuracao(prev)}
                              </p>
                            );
                          })()}
                        </div>
                      </div>

                      {/* Controles Discretos - / + Unidade e Ações Zero-Tokens */}
                      {!somenteLeitura && (
                      <div
                        onClick={(e) => e.stopPropagation()}
                        className="flex flex-wrap items-center gap-1.5"
                      >
                        {onAlternarMonitorarFalta && (
                          <button
                            type="button"
                            onClick={() => onAlternarMonitorarFalta(item)}
                            className={`p-2 rounded-full border text-xs transition-all cursor-pointer ${
                              item.monitorar_falta
                                ? 'bg-[#34C759]/15 border-[#34C759]/45 text-[#34C759]'
                                : 'bg-white/75 hover:bg-white border-white/85 text-slate-400 hover:text-slate-700'
                            }`}
                            title="📌 Essencial: avisar na aba Em Falta quando acabar"
                          >
                            <Pin className="w-3.5 h-3.5" />
                          </button>
                        )}

                        {/* Stepper Discreto - / + (baixa de 1 unidade por vez) */}
                        <div className="inline-flex items-center gap-1 px-1 py-0.5 rounded-full bg-white/85 backdrop-blur-md border border-white/90 shadow-2xs">
                          <button
                            type="button"
                            onClick={() => onAjustarUnidadeItem(item, -1)}
                            className="w-7 h-7 rounded-lg hover:bg-rose-50 text-slate-700 hover:text-rose-700 flex items-center justify-center active:scale-95 transition-all cursor-pointer"
                            title="Dar baixa de 1 unidade (só conclui quando chegar a 0)"
                          >
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                          <span className="min-w-6 text-center text-xs font-bold tabular-nums text-slate-900">
                            {formatarNumeroEstoque(item.quantidade)}
                          </span>
                          <button
                            type="button"
                            onClick={() => onAjustarUnidadeItem(item, 1)}
                            className="w-7 h-7 rounded-lg hover:bg-emerald-50 text-emerald-700 flex items-center justify-center active:scale-95 transition-all cursor-pointer"
                            title="Somar +1 unidade neste card"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        {ref?.dica_conservacao && (
                          <button
                            type="button"
                            onClick={() => setDicaAbertaId(mostrarDica ? null : item.id)}
                            className="p-2 rounded-xl bg-white/80 hover:bg-emerald-50 text-emerald-700 border border-slate-200/80 text-xs cursor-pointer"
                            title="Guia rápido de conservação"
                          >
                            <Info className="w-3.5 h-3.5" />
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => {
                            setMedidorEditId(mostrarMedidorEdit ? null : item.id);
                            setMedidorEditNome(item.medidor_nome || 'Pote medidor');
                            setMedidorEditGramas(String(item.medidor_gramas || 40));
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white/80 hover:bg-emerald-50 text-slate-700 border border-slate-200/80 text-[11px] font-semibold cursor-pointer"
                          title="Definir pote/medidor padrão"
                        >
                          <Scale className="w-3.5 h-3.5 text-emerald-600" />
                          Medidor
                        </button>

                        {!item.aberto_em && item.local_armazenamento !== 'freezer' && (
                          <button
                            type="button"
                            onClick={() => onMarcarAbertoHoje(item, ref)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-amber-50/90 hover:bg-amber-100 text-amber-800 border border-amber-200/80 text-[11px] font-semibold cursor-pointer"
                          >
                            <PackageOpen className="w-3.5 h-3.5" />
                            Abri hoje
                          </button>
                        )}

                        {normalizarLocalFisico(item.local_armazenamento) !== 'freezer' && (
                          <button
                            type="button"
                            onClick={() => onCongelarItem(item)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-sky-50 hover:bg-sky-100 text-sky-700 border border-sky-200/80 text-[11px] font-semibold cursor-pointer"
                            title="Mover para o Freezer e somar +30 dias na validade"
                          >
                            <Snowflake className="w-3.5 h-3.5" />
                            ❄️ Congelar (+30 dias)
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => onConsumirItem(item)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200/80 text-[11px] font-semibold cursor-pointer"
                          title="Marcar todas as unidades como consumidas"
                        >
                          <Check className="w-3.5 h-3.5" />
                          Consumi
                        </button>

                        <button
                          type="button"
                          onClick={() => onDescartarItem(item)}
                          className="p-1.5 rounded-full text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                          title="Descartar"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      )}
                    </div>

                    {mostrarDica && ref?.dica_conservacao && (
                      <div
                        onClick={(e) => e.stopPropagation()}
                        className="p-3 rounded-xl bg-emerald-50/85 border border-emerald-200/70 text-xs text-emerald-900"
                      >
                        💡 <strong>Dica VIDA:</strong> {ref.dica_conservacao}
                      </div>
                    )}

                    {mostrarMedidorEdit && (
                      <div
                        onClick={(e) => e.stopPropagation()}
                        className="p-3 rounded-xl bg-slate-50/90 border border-slate-200 flex flex-wrap items-center gap-2"
                      >
                        <input
                          type="text"
                          value={medidorEditNome}
                          onChange={(e) => setMedidorEditNome(e.target.value)}
                          className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-xs"
                          placeholder="Ex.: Pote medidor"
                        />
                        <input
                          type="number"
                          step="any"
                          value={medidorEditGramas}
                          onChange={(e) => setMedidorEditGramas(e.target.value)}
                          className="w-24 px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-xs"
                          placeholder="40"
                        />
                        <span className="text-xs text-slate-500">g/ml por pote</span>
                        <button
                          type="button"
                          onClick={async () => {
                            await onConfigurarMedidor(
                              item,
                              medidorEditNome || 'Pote medidor',
                              Number(medidorEditGramas) || 40
                            );
                            setMedidorEditId(null);
                          }}
                          className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold cursor-pointer"
                        >
                          Salvar Medidor
                        </button>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </>
      )}

      {/* Inputs globais sempre montados: Câmera Traseira Direta + Galeria/Arquivo */}
      <input
        ref={fotoNotaInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handleCapturarFotoNotaNativa}
        className="hidden"
      />
      <input
        ref={fotoGaleriaNotaInputRef}
        type="file"
        accept="image/*"
        onChange={handleCapturarFotoNotaNativa}
        className="hidden"
      />

      {/* Modal Scanner QR NFC-e / Foto Nativa Comprimida / Revisão Apple Clean */}
      {scannerModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-md flex items-end sm:items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="glass-card rounded-3xl max-w-lg w-full max-h-[92vh] overflow-y-auto p-5 sm:p-6 space-y-4 animate-spring">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  {scannerModal === 'ean'
                    ? '📷 Leitor de Código de Barras (EAN)'
                    : '🧾 Escanear ou Fotografar Nota Fiscal (NFC-e)'}
                </h3>
                {scannerModal === 'nfce' && (
                  <span className="inline-flex items-center gap-1 mt-1 px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                    <Sparkles className="w-3 h-3" />
                    Notas lidas no mês: {perfil.notas_lidas_mes || 0} (Ilimitado VIDA Pro)
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  pararCamera();
                  setItensRevisaoNota([]);
                  setScannerModal(null);
                }}
                className="p-1.5 rounded-full hover:bg-slate-200/60 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {scannerModal === 'nfce' && (
              <div className="p-3 rounded-2xl bg-sky-50 border border-sky-200 text-[11px] text-sky-950 leading-relaxed">
                🛡️ <strong>Proteção LGPD & Economia:</strong> foto otimizada no navegador (
                <strong>1600px • JPEG 0.84</strong>) antes do envio HTTPS.{' '}
                <strong>CPF, CNPJ e cartão são descartados</strong> e a validade é calculada com zero
                tokens extras.{' '}
                {onAbrirPaginaLegal && (
                  <button
                    type="button"
                    onClick={() => {
                      pararCamera();
                      setScannerModal(null);
                      onAbrirPaginaLegal('privacidade');
                    }}
                    className="font-bold underline cursor-pointer"
                  >
                    Cláusula LGPD
                  </button>
                )}
              </div>
            )}

            {previewFotoNota && scannerModal === 'nfce' && (
              <div className="flex items-center gap-3 p-2.5 rounded-2xl bg-white/80 border border-slate-200/80">
                <img
                  src={previewFotoNota}
                  alt="Prévia da nota fiscal"
                  className="w-14 h-14 object-cover rounded-xl border border-slate-200 shrink-0"
                />
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-bold text-slate-800">Foto da Nota Carregada</p>
                  <p className="text-[11px] text-slate-500 truncate">
                    Confira abaixo os ingredientes extraídos ou envie outra foto.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={processandoFotoNota}
                  onClick={() => fotoNotaInputRef.current?.click()}
                  className="px-2.5 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-[11px] font-bold shrink-0 cursor-pointer"
                >
                  Nova Foto
                </button>
              </div>
            )}

            {itensRevisaoNota.length > 0 ? (
              <div className="space-y-3 bg-white/85 rounded-2xl p-3.5 border border-emerald-200">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-900">
                    ✨ Revisar Alimentos e Validades Sugeridas
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setItensRevisaoNota((prev) => [
                        ...prev,
                        montarItemRevisaoZeroTokens('Novo Item', 1, 'un'),
                      ])
                    }
                    className="text-[11px] font-bold text-emerald-700 hover:underline cursor-pointer"
                  >
                    + Adicionar linha
                  </button>
                </div>

                <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                  {itensRevisaoNota.map((it, idx) => (
                    <div
                      key={it.idTemp}
                      className="p-2.5 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-2"
                    >
                      <div className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={it.selecionado}
                          onChange={(e) =>
                            setItensRevisaoNota((prev) =>
                              prev.map((p, i) =>
                                i === idx ? { ...p, selecionado: e.target.checked } : p
                              )
                            )
                          }
                          className="w-4 h-4 accent-emerald-600 rounded"
                        />
                        <input
                          type="text"
                          value={it.nome_exibicao}
                          onChange={(e) => {
                            const novoNome = e.target.value;
                            const ref = encontrarProdutoReferencia(novoNome, catalogo);
                            setItensRevisaoNota((prev) =>
                              prev.map((p, i) => {
                                if (i !== idx) return p;
                                const loc = ref?.local_padrao || p.local_armazenamento;
                                const dias = ref
                                  ? diasSugeridosPorLocal(ref, loc)
                                  : diasDeterministicosPorCategoria(p.categoria, loc);
                                return {
                                  ...p,
                                  nome_exibicao: novoNome,
                                  categoria: ref?.categoria || p.categoria,
                                  local_armazenamento: loc,
                                  data_validade: somarDiasISO(dias),
                                  produto_referencia_id:
                                    ref && !ref.id.startsWith('ref-') ? ref.id : null,
                                };
                              })
                            );
                          }}
                          className="flex-1 px-2.5 py-1.5 rounded-xl bg-white border border-slate-200 text-xs font-semibold"
                        />
                      </div>

                      <div className="grid grid-cols-3 gap-1.5 pl-6">
                        <div className="flex items-center gap-1">
                          <input
                            type="number"
                            step="any"
                            value={it.quantidade}
                            onChange={(e) =>
                              setItensRevisaoNota((prev) =>
                                prev.map((p, i) =>
                                  i === idx ? { ...p, quantidade: Number(e.target.value) || 1 } : p
                                )
                              )
                            }
                            className="w-14 px-2 py-1 rounded-lg bg-white border border-slate-200 text-[11px]"
                          />
                          <select
                            value={it.unidade_medida}
                            onChange={(e) =>
                              setItensRevisaoNota((prev) =>
                                prev.map((p, i) =>
                                  i === idx ? { ...p, unidade_medida: e.target.value } : p
                                )
                              )
                            }
                            className="px-1.5 py-1 rounded-lg bg-white border border-slate-200 text-[11px]"
                          >
                            <option value="un">un</option>
                            <option value="g">g</option>
                            <option value="kg">kg</option>
                            <option value="ml">ml</option>
                            <option value="L">L</option>
                          </select>
                        </div>

                        <select
                          value={it.local_armazenamento}
                          onChange={(e) => {
                            const novoLoc = e.target.value as LocalArmazenamento;
                            const ref = encontrarProdutoReferencia(it.nome_exibicao, catalogo);
                            const dias = ref
                              ? diasSugeridosPorLocal(ref, novoLoc)
                              : diasDeterministicosPorCategoria(it.categoria, novoLoc);
                            setItensRevisaoNota((prev) =>
                              prev.map((p, i) =>
                                i === idx
                                  ? {
                                      ...p,
                                      local_armazenamento: novoLoc,
                                      data_validade: somarDiasISO(dias),
                                    }
                                  : p
                              )
                            );
                          }}
                          className="px-2 py-1 rounded-lg bg-white border border-slate-200 text-[11px]"
                        >
                          <option value="geladeira">🧊 Geladeira</option>
                          <option value="freezer">❄️ Freezer</option>
                          <option value="armario">🗄️ Armário</option>
                        </select>

                        <input
                          type="date"
                          value={it.data_validade}
                          onChange={(e) =>
                            setItensRevisaoNota((prev) =>
                              prev.map((p, i) =>
                                i === idx ? { ...p, data_validade: e.target.value } : p
                              )
                            )
                          }
                          className="px-2 py-1 rounded-lg bg-white border border-slate-200 text-[11px]"
                        />
                      </div>
                    </div>
                  ))}
                </div>

                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setItensRevisaoNota([])}
                    className="px-3.5 py-2.5 rounded-2xl bg-slate-200/80 text-slate-700 text-xs font-semibold cursor-pointer"
                  >
                    Voltar
                  </button>
                  <button
                    type="button"
                    disabled={salvandoRevisaoNota}
                    onClick={handleConfirmarRevisaoNota}
                    className="flex-1 py-2.5 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-md disabled:opacity-60 cursor-pointer"
                  >
                    {salvandoRevisaoNota
                      ? 'Abastecendo Despensa...'
                      : `Confirmar e Abastecer (${itensRevisaoNota.filter((i) => i.selecionado).length})`}
                  </button>
                </div>
              </div>
            ) : (
              <>
                {scannerModal === 'nfce' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={processandoFotoNota}
                      onClick={() => fotoNotaInputRef.current?.click()}
                      className="w-full py-3.5 px-4 rounded-2xl bg-gradient-to-r from-emerald-500 to-emerald-600 hover:from-emerald-600 hover:to-emerald-700 text-white text-xs font-bold shadow-md shadow-emerald-500/20 flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer"
                    >
                      <Camera className="w-4 h-4" />
                      {processandoFotoNota
                        ? 'Lendo Nota Fiscal...'
                        : '📸 Tirar Foto da Nota (Câmera)'}
                    </button>
                    <button
                      type="button"
                      disabled={processandoFotoNota}
                      onClick={() => fotoGaleriaNotaInputRef.current?.click()}
                      className="w-full py-3.5 px-4 rounded-2xl bg-white hover:bg-emerald-50 border border-emerald-300 text-emerald-900 text-xs font-bold flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer"
                    >
                      <ImageUp className="w-4 h-4 text-emerald-600" />
                      🖼️ Escolher da Galeria
                    </button>
                  </div>
                )}

                {cameraAtiva ? (
                  <div className="relative rounded-2xl overflow-hidden bg-black aspect-video">
                    <video ref={videoRef} className="w-full h-full object-cover" muted playsInline />
                    <button
                      type="button"
                      onClick={pararCamera}
                      className="absolute bottom-2 right-2 px-3 py-1 rounded-xl bg-white/90 text-xs font-semibold"
                    >
                      Parar câmera
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={iniciarCameraScanner}
                    className="w-full py-2.5 rounded-2xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Camera className="w-4 h-4" />
                    {scannerModal === 'ean'
                      ? 'Abrir Câmera Traseira (Código de Barras)'
                      : 'Ler QR Code da NFC-e ao Vivo'}
                  </button>
                )}

                <textarea
                  rows={scannerModal === 'nfce' ? 2 : 2}
                  value={codigoInput}
                  onChange={(e) => setCodigoInput(e.target.value)}
                  placeholder={
                    scannerModal === 'ean'
                      ? 'Ex.: 7891000053508'
                      : 'Ou cole o link QR da NFC-e / itens separados por vírgula (ex.: Leite, Ovos, Tomate)'
                  }
                  className="w-full px-3.5 py-2.5 rounded-2xl bg-white border border-slate-200 text-xs"
                />

                <button
                  type="button"
                  onClick={processarScannerSemIA}
                  className="w-full py-3 rounded-2xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
                >
                  {scannerModal === 'ean' ? 'Buscar Produto pelo EAN' : 'Revisar Itens Digitados / QR'}
                </button>
              </>
            )}

            {feedbackScanner && (
              <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 font-medium">
                {feedbackScanner}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Apple Sheet: Perfil do Alimento + Captura de Foto Real 512x512 WebP */}
      {(() => {
        const itemPerfil = itemPerfilAbertoId
          ? estoque.find((e) => e.id === itemPerfilAbertoId) || null
          : null;
        if (!itemPerfil) return null;
        const refPerfil = encontrarProdutoReferencia(itemPerfil.nome_exibicao, catalogo);
        return (
          <PerfilAlimentoModal
            item={itemPerfil}
            referencia={refPerfil}
            somenteLeitura={somenteLeitura}
            onFechar={() => setItemPerfilAbertoId(null)}
            onAjustarUnidade={onAjustarUnidadeItem}
            onAlternarMonitorarFalta={onAlternarMonitorarFalta}
            onAtualizarDetalhes={onAtualizarDetalhesItem}
            onSalvarFoto={onSalvarFotoItem}
            onConfigurarMedidor={onConfigurarMedidor}
            onMarcarAbertoHoje={onMarcarAbertoHoje}
            onCongelarItem={onCongelarItem}
            onConsumirTudo={onConsumirItem}
            onDescartarItem={onDescartarItem}
          />
        );
      })()}
    </div>
  );
};
