import React, { useEffect, useRef, useState } from 'react';
import {
  QrCode,
  FileUp,
  Camera,
  Share2,
  Send,
  Sparkles,
  CheckCircle2,
  AlertTriangle,
  X,
  ExternalLink,
  Copy,
  FlaskConical,
  Flashlight,
  ChefHat,
  Receipt,
} from 'lucide-react';
import { supabase, TELEGRAM_BOT_USERNAME } from '../lib/supabase';
import {
  encontrarVariacaoPrecoParaAlvo,
  formatarMoedaBRL,
  gerarChaveNomeProduto,
  somarDiasISO,
  sugerirLocalArmazenamentoAutomatico,
} from '../lib/vidaUtils';
import {
  abrirStreamCameraTraseiraHD,
  alternarLanternaCamera,
  iniciarLoopDecodificacaoHD,
  lerQrOuCodigoDeArquivoImagem,
  type ControladorScannerAoVivo,
} from '../lib/qrScannerHD';
import type {
  CategoriaGastoNota,
  ItemNotaProcessado,
  NotaFiscalProcessada,
} from '../lib/notaFiscalParser';
import type {
  LocalArmazenamento,
  PerfilUsuario,
  VariacaoPrecoIngrediente,
} from '../types/vida';
import { DocumentoParaReceitaPanel } from './DocumentoParaReceitaPanel';

export interface ItemNotaConfirmado extends ItemNotaProcessado {
  enviarParaDespensa: boolean;
  incluirFinanceiro: boolean;
  local_armazenamento: LocalArmazenamento;
  data_validade: string;
  editadoManualmente: boolean;
}

interface ImportarNotaModalProps {
  perfil: PerfilUsuario;
  variacoesPreco?: VariacaoPrecoIngrediente[];
  mapaLocaisPreferidos?: Record<string, 'geladeira' | 'freezer' | 'armario'>;
  abaInicial?: 'nota' | 'documento-receita';
  autoIniciarQr?: boolean;
  podeCriarNovaReceita: boolean;
  arquivoCompartilhadoInicial?: File | null;
  textoCompartilhadoInicial?: string | null;
  onFechar: () => void;
  onAbrirPaywall: () => void;
  onConfirmarImportacaoNota: (
    nota: NotaFiscalProcessada,
    itensConfirmados: ItemNotaConfirmado[],
    origem: 'pdf_sefaz' | 'qrcode' | 'foto' | 'telegram'
  ) => Promise<{ duplicada?: boolean; mensagem?: string }>;
  onCriarReceitaDeDocumento: (dados: {
    nome: string;
    tempo_minutos: number;
    rendimento_porcoes: number;
    modo_preparo: string;
    dica_anti_desperdicio?: string;
    origem: 'link_importado';
    ingredientes: { nome_ingrediente: string; quantidade: number; unidade_medida: string }[];
  }) => Promise<void>;
}

const CATEGORIAS_NOTA: CategoriaGastoNota[] = [
  'Laticínios',
  'Carnes',
  'Grãos & Massas',
  'Doces & Cafés',
  'Hortifruti',
  'Mercearia & Molhos',
  'Suplementos',
  'Higiene & Limpeza',
  'Outros',
];

function sugerirLocalPorCategoria(cat: string): LocalArmazenamento {
  const c = cat.toLowerCase();
  if (c.includes('carne') || c.includes('hortifruti') || c.includes('latic')) {
    return 'geladeira';
  }
  return 'armario';
}

async function comprimirFotoAltaLargura1500(arquivo: File): Promise<{
  base64: string;
  kb: number;
}> {
  const url = URL.createObjectURL(arquivo);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Falha ao decodificar foto.'));
      el.src = url;
    });

    const maxDim = 1500;
    const maior = Math.max(img.naturalWidth || 1, img.naturalHeight || 1);
    const escala = maior > maxDim ? maxDim / maior : 1;
    const w = Math.max(1, Math.round(img.naturalWidth * escala));
    const h = Math.max(1, Math.round(img.naturalHeight * escala));

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas indisponível.');
    ctx.drawImage(img, 0, 0, w, h);

    const dataUrl = canvas.toDataURL('image/jpeg', 0.78);
    const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
    return {
      base64,
      kb: Math.max(1, Math.round((base64.length * 0.75) / 1024)),
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

function arquivoParaBase64(arquivo: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || '');
      resolve(res.includes(',') ? res.split(',')[1] : res);
    };
    reader.onerror = () => reject(new Error('Erro ao ler PDF.'));
    reader.readAsDataURL(arquivo);
  });
}

export const ImportarNotaModal: React.FC<ImportarNotaModalProps> = ({
  variacoesPreco = [],
  mapaLocaisPreferidos = {},
  abaInicial = 'nota',
  autoIniciarQr = false,
  podeCriarNovaReceita,
  arquivoCompartilhadoInicial,
  textoCompartilhadoInicial,
  onFechar,
  onAbrirPaywall,
  onConfirmarImportacaoNota,
  onCriarReceitaDeDocumento,
}) => {
  const [abaModal, setAbaModal] = useState<'nota' | 'documento-receita'>(abaInicial);
  const [cameraQrAtiva, setCameraQrAtiva] = useState(false);
  const [suportaLanterna, setSuportaLanterna] = useState(false);
  const [lanternaLigada, setLanternaLigada] = useState(false);
  const [processando, setProcessando] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [erroMsg, setErroMsg] = useState<string | null>(null);
  const [temTesteLocalDisponivel, setTemTesteLocalDisponivel] = useState(false);
  const [linkOuChaveManual, setLinkOuChaveManual] = useState('');

  const [bloqueioSefaz, setBloqueioSefaz] = useState<{
    chave_acesso: string | null;
    url_consulta: string;
    copiado?: boolean;
  } | null>(null);

  const [origemAtual, setOrigemAtual] = useState<'pdf_sefaz' | 'qrcode' | 'foto' | 'telegram'>(
    'pdf_sefaz'
  );
  const [notaRevisao, setNotaRevisao] = useState<NotaFiscalProcessada | null>(null);
  const [itensRevisao, setItensRevisao] = useState<ItemNotaConfirmado[]>([]);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const loopScannerRef = useRef<ControladorScannerAoVivo | null>(null);
  const inputPdfFotoRef = useRef<HTMLInputElement | null>(null);
  const inputFotoPapel1500Ref = useRef<HTMLInputElement | null>(null);
  const inputFotoQrNativoRef = useRef<HTMLInputElement | null>(null);

  const pararCamera = () => {
    if (loopScannerRef.current) {
      loopScannerRef.current.parar();
      loopScannerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setLanternaLigada(false);
    setCameraQrAtiva(false);
  };

  useEffect(() => {
    fetch('/api/notas/teste-local')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.disponivel) setTemTesteLocalDisponivel(true);
      })
      .catch(() => {});

    return () => pararCamera();
  }, []);

  const prepararRevisao = (
    nota: NotaFiscalProcessada,
    origem: 'pdf_sefaz' | 'qrcode' | 'foto' | 'telegram'
  ) => {
    setOrigemAtual(origem);
    setBloqueioSefaz(null);
    setNotaRevisao(nota);
    const dataBase = nota.data_compra_iso ? nota.data_compra_iso.slice(0, 10) : null;

    const preparados: ItemNotaConfirmado[] = nota.itens.map((it) => {
      let validadeISO = somarDiasISO(it.validade_estimada_dias || 30);
      if (dataBase) {
        const dt = new Date(`${dataBase}T12:00:00`);
        if (!Number.isNaN(dt.getTime())) {
          dt.setDate(dt.getDate() + (it.validade_estimada_dias || 30));
          validadeISO = dt.toISOString().slice(0, 10);
        }
      }
      const prefSalva =
        (it.codigo_ean && mapaLocaisPreferidos[`ean:${it.codigo_ean.trim()}`]) ||
        (it.codigo_loja && mapaLocaisPreferidos[`loja:${it.codigo_loja.trim()}`]) ||
        mapaLocaisPreferidos[gerarChaveNomeProduto(it.nome_limpo)] ||
        mapaLocaisPreferidos[gerarChaveNomeProduto(it.ingrediente_base)] ||
        null;

      return {
        ...it,
        incluirFinanceiro: true,
        enviarParaDespensa: Boolean(it.eh_alimento),
        local_armazenamento: sugerirLocalArmazenamentoAutomatico({
          nome: `${it.nome_limpo} ${it.ingrediente_base}`,
          categoria: it.categoria,
          preferenciaSalva: prefSalva,
        }),
        data_validade: validadeISO,
        editadoManualmente: false,
      };
    });
    setItensRevisao(preparados);
  };

  const obterHeadersAuth = async (): Promise<Record<string, string>> => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (session?.access_token) {
      headers['Authorization'] = `Bearer ${session.access_token}`;
    }
    return headers;
  };

  const consultarQrCodeSefaz = async (qrUrlOuChave: string) => {
    pararCamera();
    setErroMsg(null);
    setProcessando(true);
    setStatusMsg('✅ QR Code identificado! Consultando Nota Fiscal...');

    try {
      const headers = await obterHeadersAuth();
      const resp = await fetch('/api/notas/importar', {
        method: 'POST',
        headers,
        body: JSON.stringify({ origem: 'qrcode', qr_url: qrUrlOuChave }),
      });
      const json = await resp.json();

      if (json?.duplicada) {
        setErroMsg(json.mensagem || 'Esta nota fiscal já foi importada anteriormente!');
        return;
      }

      if (json?.nota && Array.isArray(json.nota.itens) && json.nota.itens.length > 0) {
        prepararRevisao(json.nota, 'qrcode');
        setStatusMsg(null);
        return;
      }

      if (json?.requer_acao_rapida) {
        setBloqueioSefaz({
          chave_acesso: json.chave_acesso || null,
          url_consulta: json.url_consulta || 'https://sat.sef.sc.gov.br/nfce/consulta',
        });
        setStatusMsg(null);
        return;
      }

      setErroMsg('QR Code lido, mas sem itens retornados. Use uma das opções rápidas abaixo.');
    } catch {
      setErroMsg('Falha ao consultar QR Code.');
    } finally {
      setStatusMsg(null);
      setProcessando(false);
    }
  };

  const processarArquivoRecebido = async (arquivo: File, modoFotoQrPuro = false) => {
    pararCamera();
    setErroMsg(null);
    setBloqueioSefaz(null);
    setProcessando(true);

    try {
      const headers = await obterHeadersAuth();
      const ehPdf =
        arquivo.type === 'application/pdf' || arquivo.name.toLowerCase().endsWith('.pdf');

      if (ehPdf) {
        setStatusMsg('Extraindo camada de texto do PDF SEFAZ (0 tokens de OCR)...');
        const pdf_base64 = await arquivoParaBase64(arquivo);
        const resp = await fetch('/api/notas/importar', {
          method: 'POST',
          headers,
          body: JSON.stringify({ origem: 'pdf_sefaz', pdf_base64 }),
        });
        const json = await resp.json();
        if (json?.duplicada) {
          setErroMsg(json.mensagem || 'Esta nota fiscal já foi importada anteriormente.');
          return;
        }
        if (!resp.ok || !json?.nota || !Array.isArray(json.nota.itens)) {
          throw new Error(json?.erro || 'Não foi possível ler os itens deste PDF.');
        }
        prepararRevisao(json.nota, 'pdf_sefaz');
        setStatusMsg(null);
        return;
      }

      // Primeiro tenta decodificar QR Code em alta resolução (1800px ZXing + jsQR) na foto!
      setStatusMsg('Verificando QR Code / produtos na foto em alta definição...');
      const qrDaFoto = await lerQrOuCodigoDeArquivoImagem(arquivo, false);
      if (qrDaFoto && (modoFotoQrPuro || /^https?:\/\/|\d{44}/i.test(qrDaFoto))) {
        await consultarQrCodeSefaz(qrDaFoto);
        return;
      }

      if (modoFotoQrPuro) {
        setErroMsg(
          'Não encontramos um QR Code nítido nesta foto. Aproxime mais do quadrado do QR ou toque em "Fotografar Papel (1500px)" para ler os nomes impressos!'
        );
        return;
      }

      setStatusMsg('Otimizando foto da lista de itens (1500px • JPEG 0.78)...');
      const { base64, kb } = await comprimirFotoAltaLargura1500(arquivo);
      setStatusMsg(`Foto otimizada (${kb} KB). Extraindo produtos e valores...`);

      const resp = await fetch('/api/notas/importar', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          origem: 'foto',
          imagem_base64: base64,
          mime_type: 'image/jpeg',
          qr_detectado: qrDaFoto,
        }),
      });
      const json = await resp.json();
      if (json?.duplicada) {
        setErroMsg(json.mensagem || 'Esta nota fiscal já foi importada.');
        return;
      }
      if (json?.nota && Array.isArray(json.nota.itens) && json.nota.itens.length > 0) {
        prepararRevisao(json.nota, 'foto');
        setStatusMsg(null);
      } else {
        setErroMsg(
          'Não conseguimos ler linhas nítidas na foto. Aproxime a câmera da coluna de produtos do papel ou envie o PDF da SEFAZ.'
        );
      }
    } catch (err: any) {
      setErroMsg(err?.message || 'Erro ao processar arquivo da nota fiscal.');
    } finally {
      setProcessando(false);
    }
  };

  const iniciarCameraTraseiraQr = async () => {
    setErroMsg(null);
    setBloqueioSefaz(null);
    pararCamera();
    try {
      const { stream, suportaLanterna: temTorch } = await abrirStreamCameraTraseiraHD();
      streamRef.current = stream;
      setSuportaLanterna(temTorch);
      setCameraQrAtiva(true);
    } catch (err: any) {
      setErroMsg(
        err?.message ||
          'Permissão de vídeo ao vivo bloqueada no navegador. Use o botão "Fotografar QR Code com Câmera Nativa" abaixo!'
      );
    }
  };

  // Assim que o elemento <video> monta no DOM com cameraQrAtiva=true, conecta o stream HD e inicia o loop ZXing + BarcodeDetector + jsQR 1:1
  useEffect(() => {
    if (!cameraQrAtiva || !videoRef.current || !streamRef.current) return;
    const videoEl = videoRef.current;
    videoEl.srcObject = streamRef.current;
    videoEl.setAttribute('playsinline', 'true');
    videoEl.play().catch(() => {});

    const ctrl = iniciarLoopDecodificacaoHD({
      videoEl,
      incluirEan: false,
      onDetectado: (codigoLido) => {
        consultarQrCodeSefaz(codigoLido);
      },
    });
    loopScannerRef.current = ctrl;

    return () => {
      ctrl.parar();
    };
  }, [cameraQrAtiva]);

  useEffect(() => {
    if (autoIniciarQr && abaInicial === 'nota') {
      iniciarCameraTraseiraQr();
    }
  }, [autoIniciarQr, abaInicial]);

  useEffect(() => {
    if (arquivoCompartilhadoInicial) {
      processarArquivoRecebido(arquivoCompartilhadoInicial);
    } else if (textoCompartilhadoInicial) {
      consultarQrCodeSefaz(textoCompartilhadoInicial);
    }
  }, [arquivoCompartilhadoInicial, textoCompartilhadoInicial]);

  const handleCarregarNotaTesteLocal = async () => {
    setErroMsg(null);
    setProcessando(true);
    try {
      const resp = await fetch('/api/notas/teste-local');
      const json = await resp.json();
      if (resp.ok && json?.nota) {
        prepararRevisao(json.nota, 'pdf_sefaz');
      } else {
        setErroMsg('Arquivo local de teste não encontrado.');
      }
    } catch {
      setErroMsg('Não foi possível carregar a nota local de teste.');
    } finally {
      setProcessando(false);
    }
  };

  const handleConfirmarTudo = async () => {
    if (!notaRevisao) return;
    const ativos = itensRevisao.filter((i) => i.incluirFinanceiro);
    if (ativos.length === 0) return;

    setSalvando(true);
    setErroMsg(null);
    try {
      const res = await onConfirmarImportacaoNota(notaRevisao, ativos, origemAtual);
      if (res?.duplicada) {
        setErroMsg(res.mensagem || 'Esta nota fiscal já consta no seu histórico mensal.');
        setSalvando(false);
        return;
      }
      onFechar();
    } catch (err: any) {
      setErroMsg(err?.message || 'Erro ao salvar nota fiscal.');
    } finally {
      setSalvando(false);
    }
  };

  const totalAlimentosRevisao = Number(
    itensRevisao
      .filter((i) => i.incluirFinanceiro && i.eh_alimento)
      .reduce((acc, i) => acc + i.valor_total, 0)
      .toFixed(2)
  );
  const totalHigieneRevisao = Number(
    itensRevisao
      .filter((i) => i.incluirFinanceiro && !i.eh_alimento)
      .reduce((acc, i) => acc + i.valor_total, 0)
      .toFixed(2)
  );
  const totalBrutoRevisao = Number((totalAlimentosRevisao + totalHigieneRevisao).toFixed(2));
  const descontosRevisao = notaRevisao?.valor_descontos || 0;
  const totalLiquidoRevisao = Number(
    Math.max(0, totalBrutoRevisao - descontosRevisao).toFixed(2)
  );

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-md flex items-end sm:items-center justify-center p-2.5 sm:p-4 overflow-y-auto">
      <div className="bg-[#F5F5F7]/95 backdrop-blur-2xl border border-white/80 shadow-2xl rounded-3xl max-w-2xl w-full max-h-[93vh] flex flex-col overflow-hidden animate-spring">
        {/* Header + Abas Segmentadas Apple: Nota Fiscal/QR vs Documento -> Receita */}
        <div className="px-5 pt-4 pb-3 bg-white/85 backdrop-blur-xl border-b border-slate-200/70 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-emerald-700 bg-emerald-100/90 px-2.5 py-0.5 rounded-full">
                <Sparkles className="w-3 h-3" />
                Central Inteligente de Documentos & QR HD
              </span>
              <h2 className="text-base sm:text-lg font-bold text-slate-900 mt-0.5">
                {abaModal === 'documento-receita'
                  ? 'Transformar Documento em Receita'
                  : notaRevisao
                  ? 'Revisão Inteligente da Nota Fiscal'
                  : 'Escanear QR Code ou Importar Nota'}
              </h2>
            </div>
            <button
              type="button"
              onClick={() => {
                pararCamera();
                onFechar();
              }}
              className="p-2 rounded-2xl hover:bg-slate-200/70 text-slate-600 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Barra de Abas "Lá Perto": Nota Fiscal / QR Code <-> Jogar Documento -> Virar Receita */}
          <div className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-slate-200/70 text-xs font-bold">
            <button
              type="button"
              onClick={() => setAbaModal('nota')}
              className={`py-2 px-3 rounded-xl inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                abaModal === 'nota'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Receipt className="w-3.5 h-3.5 text-emerald-600" />
              Nota Fiscal & QR Code
            </button>
            <button
              type="button"
              onClick={() => {
                pararCamera();
                setAbaModal('documento-receita');
              }}
              className={`py-2 px-3 rounded-xl inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                abaModal === 'documento-receita'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ChefHat className="w-3.5 h-3.5 text-emerald-600" />
              Documento → Receita
            </button>
          </div>
        </div>

        {/* Inputs Nativos Ocultos */}
        <input
          ref={inputPdfFotoRef}
          type="file"
          accept="application/pdf,.pdf,image/*"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) processarArquivoRecebido(f, false);
          }}
          className="hidden"
        />
        <input
          ref={inputFotoPapel1500Ref}
          type="file"
          accept="image/*"
          capture="environment"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) processarArquivoRecebido(f, false);
          }}
          className="hidden"
        />
        <input
          ref={inputFotoQrNativoRef}
          type="file"
          accept="image/*"
          capture="environment"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) processarArquivoRecebido(f, true);
          }}
          className="hidden"
        />

        {/* Corpo Rolável */}
        <div className="p-4 sm:p-5 overflow-y-auto space-y-4">
          {abaModal === 'documento-receita' ? (
            <DocumentoParaReceitaPanel
              podeCriarNovaReceita={podeCriarNovaReceita}
              onAbrirPaywall={onAbrirPaywall}
              onSalvarReceitaExtraida={async (dados) => {
                await onCriarReceitaDeDocumento(dados);
                onFechar();
              }}
            />
          ) : (
            <>
              {erroMsg && (
                <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-medium flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <span>{erroMsg}</span>
                </div>
              )}

              {statusMsg && (
                <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-semibold">
                  ⏳ {statusMsg}
                </div>
              )}

              {!notaRevisao ? (
                <>
                  {/* Visor de Câmera QR Code HD 1:1 com Mira Quadrada, Lanterna e Captura Instantânea */}
                  {cameraQrAtiva && (
                    <div className="relative rounded-3xl overflow-hidden bg-black aspect-[4/3] sm:aspect-video border-2 border-emerald-400 shadow-lg">
                      <video
                        ref={videoRef}
                        className="w-full h-full object-cover"
                        autoPlay
                        muted
                        playsInline
                      />
                      {/* Mira quadrada central 1:1 */}
                      <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                        <div className="w-52 h-52 sm:w-60 sm:h-60 rounded-3xl border-2 border-emerald-400 shadow-[0_0_0_9999px_rgba(0,0,0,0.38)]" />
                      </div>

                      <div className="absolute top-3 inset-x-3 flex items-center justify-between gap-2">
                        <span className="px-3 py-1 rounded-full bg-black/70 text-white text-[11px] font-semibold">
                          Centralize o QR Code da Nota no quadrado
                        </span>
                        {suportaLanterna && (
                          <button
                            type="button"
                            onClick={async () => {
                              const novo = await alternarLanternaCamera(
                                streamRef.current,
                                !lanternaLigada
                              );
                              setLanternaLigada(novo);
                            }}
                            className={`px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1 cursor-pointer ${
                              lanternaLigada
                                ? 'bg-amber-400 text-slate-900'
                                : 'bg-white/90 text-slate-800'
                            }`}
                          >
                            <Flashlight className="w-3.5 h-3.5" />
                            Luz
                          </button>
                        )}
                      </div>

                      <div className="absolute bottom-3 inset-x-3 flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => inputFotoQrNativoRef.current?.click()}
                          className="px-3 py-1.5 rounded-xl bg-emerald-500 text-white text-[11px] font-bold shadow-md cursor-pointer"
                        >
                          📸 Foco difícil? Bater Foto do QR
                        </button>
                        <button
                          type="button"
                          onClick={pararCamera}
                          className="px-3 py-1.5 rounded-xl bg-white/90 text-slate-900 text-[11px] font-bold cursor-pointer"
                        >
                          Fechar Câmera
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Card Translúcido Zero-Atrito quando SEFAZ exige CAPTCHA ou Nota em Contingência */}
                  {bloqueioSefaz && (
                    <div className="bg-white/85 backdrop-blur-xl rounded-3xl p-4 sm:p-5 border-2 border-emerald-300 shadow-lg space-y-3.5 animate-spring">
                      <div className="flex items-start gap-2.5">
                        <div className="p-2 rounded-2xl bg-amber-100 text-amber-800 shrink-0">
                          <AlertTriangle className="w-4 h-4" />
                        </div>
                        <div>
                          <h3 className="text-xs sm:text-sm font-bold text-slate-900">
                            QR Code Lido! Portal da SEFAZ pediu CAPTCHA ou Contingência
                          </h3>
                          <p className="text-[11px] text-slate-600 mt-0.5">
                            Escolha uma das opções de <strong>1 toque</strong> abaixo sem precisar
                            digitar itens nem procurar arquivos em pastas:
                          </p>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <button
                          type="button"
                          onClick={() => inputFotoPapel1500Ref.current?.click()}
                          className="p-3.5 rounded-2xl bg-gradient-to-br from-emerald-500 to-emerald-600 hover:from-emerald-600 hover:to-emerald-700 text-white text-left space-y-1 shadow-md cursor-pointer"
                        >
                          <span className="inline-flex items-center gap-1 text-[10px] font-extrabold uppercase bg-white/20 px-2 py-0.5 rounded-full">
                            Opção A • Mais Rápida
                          </span>
                          <p className="text-xs font-bold flex items-center gap-1.5 pt-0.5">
                            <Camera className="w-4 h-4 shrink-0" />
                            Fotografar lista do papel
                          </p>
                          <p className="text-[11px] text-emerald-50 leading-snug">
                            Lê direto do cupom impresso em alta nitidez (1500px), sem depender do
                            site da SEFAZ.
                          </p>
                        </button>

                        <button
                          type="button"
                          onClick={async () => {
                            if (bloqueioSefaz.chave_acesso) {
                              await navigator.clipboard
                                .writeText(bloqueioSefaz.chave_acesso)
                                .catch(() => {});
                              setBloqueioSefaz((b) => (b ? { ...b, copiado: true } : null));
                            }
                            window.open(bloqueioSefaz.url_consulta, '_blank', 'noopener,noreferrer');
                          }}
                          className="p-3.5 rounded-2xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-900 text-left space-y-1 shadow-xs cursor-pointer"
                        >
                          <span className="inline-flex items-center gap-1 text-[10px] font-extrabold uppercase bg-slate-100 text-slate-700 px-2 py-0.5 rounded-full">
                            Opção B • PDF Oficial SEFAZ
                          </span>
                          <p className="text-xs font-bold flex items-center gap-1.5 pt-0.5">
                            <Share2 className="w-4 h-4 text-emerald-600 shrink-0" />
                            Abrir SEFAZ & Compartilhar → VIDA
                          </p>
                          <p className="text-[11px] text-slate-600 leading-snug">
                            {bloqueioSefaz.chave_acesso
                              ? bloqueioSefaz.copiado
                                ? '✅ Chave copiada! No PDF da SEFAZ, toque em Compartilhar → App VIDA.'
                                : 'Copia a chave de 44 dígitos, abre a consulta e você envia em Compartilhar → VIDA.'
                              : 'Na tela de impressão/PDF do celular, toque em Compartilhar → App VIDA.'}
                          </p>
                        </button>
                      </div>

                      {bloqueioSefaz.chave_acesso && (
                        <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-100 text-[11px] font-mono text-slate-700">
                          <span className="truncate">Chave: {bloqueioSefaz.chave_acesso}</span>
                          <button
                            type="button"
                            onClick={async () => {
                              await navigator.clipboard.writeText(bloqueioSefaz.chave_acesso || '');
                              setBloqueioSefaz((b) => (b ? { ...b, copiado: true } : null));
                            }}
                            className="inline-flex items-center gap-1 text-emerald-700 font-sans font-bold shrink-0 cursor-pointer"
                          >
                            <Copy className="w-3.5 h-3.5" />
                            {bloqueioSefaz.copiado ? 'Copiada!' : 'Copiar'}
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {/* 4 Portas de Entrada Unificadas */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <button
                      type="button"
                      disabled={processando}
                      onClick={cameraQrAtiva ? pararCamera : iniciarCameraTraseiraQr}
                      className="p-4 rounded-3xl bg-white/85 backdrop-blur-xl hover:bg-white border-2 border-emerald-300/90 text-left space-y-1.5 shadow-xs transition-all cursor-pointer"
                    >
                      <div className="w-9 h-9 rounded-2xl bg-emerald-600 text-white flex items-center justify-center">
                        <QrCode className="w-5 h-5" />
                      </div>
                      <h3 className="text-xs sm:text-sm font-bold text-slate-900">
                        {cameraQrAtiva ? 'Parar Leitor QR Code' : '1. Ler QR Code no App (HD 1:1)'}
                      </h3>
                      <p className="text-[11px] text-slate-500 leading-snug">
                        Lê o QR Code da NFC-e direto dentro do site com autofoco HD, sem sair do
                        app!
                      </p>
                    </button>

                    <button
                      type="button"
                      disabled={processando}
                      onClick={() => inputPdfFotoRef.current?.click()}
                      className="p-4 rounded-3xl bg-white/85 backdrop-blur-xl hover:bg-white border border-slate-200/80 text-left space-y-1.5 shadow-xs transition-all cursor-pointer"
                    >
                      <div className="w-9 h-9 rounded-2xl bg-emerald-100 text-emerald-700 flex items-center justify-center">
                        <FileUp className="w-5 h-5" />
                      </div>
                      <h3 className="text-xs sm:text-sm font-bold text-slate-900">
                        2. Enviar PDF SEFAZ ou Foto
                      </h3>
                      <p className="text-[11px] text-slate-500 leading-snug">
                        Extração pura de texto do PDF (0 tokens, soma ao centavo e consolida
                        repetidos).
                      </p>
                    </button>

                    <button
                      type="button"
                      disabled={processando}
                      onClick={() => inputFotoPapel1500Ref.current?.click()}
                      className="p-4 rounded-3xl bg-white/85 backdrop-blur-xl hover:bg-white border border-slate-200/80 text-left space-y-1.5 shadow-xs transition-all cursor-pointer"
                    >
                      <div className="w-9 h-9 rounded-2xl bg-sky-100 text-sky-700 flex items-center justify-center">
                        <Camera className="w-5 h-5" />
                      </div>
                      <h3 className="text-xs sm:text-sm font-bold text-slate-900">
                        3. Fotografar Papel (1500px)
                      </h3>
                      <p className="text-[11px] text-slate-500 leading-snug">
                        Fotografa os itens impressos do cupom sem depender do site da SEFAZ.
                      </p>
                    </button>

                    <a
                      href={`https://t.me/${TELEGRAM_BOT_USERNAME}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="p-4 rounded-3xl bg-white/85 backdrop-blur-xl hover:bg-white border border-slate-200/80 text-left space-y-1.5 shadow-xs transition-all block"
                    >
                      <div className="w-9 h-9 rounded-2xl bg-indigo-100 text-indigo-700 flex items-center justify-center">
                        <Send className="w-5 h-5" />
                      </div>
                      <h3 className="text-xs sm:text-sm font-bold text-slate-900 flex items-center gap-1">
                        4. Enviar pelo Telegram
                        <ExternalLink className="w-3 h-3 text-slate-400" />
                      </h3>
                      <p className="text-[11px] text-slate-500 leading-snug">
                        Encaminhe PDF/foto para @{TELEGRAM_BOT_USERNAME} ou use{' '}
                        <strong>Compartilhar → VIDA</strong>.
                      </p>
                    </a>
                  </div>

                  {/* Entrada opcional de Chave 44 dígitos ou Link do QR Code */}
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (linkOuChaveManual.trim()) {
                        consultarQrCodeSefaz(linkOuChaveManual.trim());
                      }
                    }}
                    className="flex items-center gap-2"
                  >
                    <input
                      type="text"
                      value={linkOuChaveManual}
                      onChange={(e) => setLinkOuChaveManual(e.target.value)}
                      placeholder="Ou cole o link / chave de 44 dígitos da NFC-e..."
                      className="flex-1 px-3.5 py-2.5 rounded-2xl bg-white border border-slate-200 text-xs"
                    />
                    <button
                      type="submit"
                      disabled={processando || !linkOuChaveManual.trim()}
                      className="px-4 py-2.5 rounded-2xl bg-slate-900 text-white text-xs font-bold disabled:opacity-50 cursor-pointer"
                    >
                      Consultar
                    </button>
                  </form>

                  {temTesteLocalDisponivel && (
                    <button
                      type="button"
                      disabled={processando}
                      onClick={handleCarregarNotaTesteLocal}
                      className="w-full py-3 px-4 rounded-2xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold flex items-center justify-center gap-2 shadow-md cursor-pointer"
                    >
                      <FlaskConical className="w-4 h-4 text-emerald-400" />
                      Testar Nota Real Local Agora (R$ 747,21 • 38 itens → 35 consolidados)
                    </button>
                  )}
                </>
              ) : (
                /* ==================== APPLE SHEET DE REVISÃO DA NOTA ==================== */
                <div className="space-y-4">
                  <div className="bg-white/85 backdrop-blur-xl rounded-3xl p-4 border border-slate-200/80 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-xs font-bold text-slate-900">
                          {notaRevisao.estabelecimento_nome}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {notaRevisao.qtd_linhas_originais} linhas lidas →{' '}
                          <strong>{notaRevisao.qtd_itens_consolidados} produtos únicos</strong>
                          {notaRevisao.emitida_contingencia ? ' • Emitida em Contingência' : ''}
                        </p>
                      </div>
                      <div className="text-right">
                        <span className="text-[10px] font-bold uppercase text-slate-400 block">
                          Valor Líquido Pago
                        </span>
                        <span className="text-xl font-extrabold text-emerald-700">
                          {formatarMoedaBRL(totalLiquidoRevisao)}
                        </span>
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-100 text-center">
                      <div className="p-2 rounded-2xl bg-emerald-50/80">
                        <span className="text-[10px] font-semibold text-emerald-800 block">
                          🥗 Alimentos ({itensRevisao.filter((i) => i.eh_alimento).length})
                        </span>
                        <span className="text-xs sm:text-sm font-bold text-emerald-900">
                          {formatarMoedaBRL(totalAlimentosRevisao)}
                        </span>
                      </div>
                      <div className="p-2 rounded-2xl bg-slate-100">
                        <span className="text-[10px] font-semibold text-slate-600 block">
                          🧼 Casa & Higiene ({itensRevisao.filter((i) => !i.eh_alimento).length})
                        </span>
                        <span className="text-xs sm:text-sm font-bold text-slate-800">
                          {formatarMoedaBRL(totalHigieneRevisao)}
                        </span>
                      </div>
                      <div className="p-2 rounded-2xl bg-amber-50/80">
                        <span className="text-[10px] font-semibold text-amber-800 block">
                          🏷️ Descontos Nota
                        </span>
                        <span className="text-xs sm:text-sm font-bold text-amber-900">
                          - {formatarMoedaBRL(descontosRevisao)}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="space-y-2 max-h-[42vh] overflow-y-auto pr-1">
                    {itensRevisao.map((item, idx) => (
                      <div
                        key={`${item.codigo_loja || idx}-${idx}`}
                        className={`p-3 rounded-2xl border transition-all space-y-2 ${
                          item.eh_alimento
                            ? 'bg-white/90 border-slate-200/80'
                            : 'bg-slate-100/90 border-slate-300/80'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {item.ocorrencias_consolidadas > 1 && (
                                <span className="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800 text-[10px] font-bold">
                                  Consolidado {item.ocorrencias_consolidadas}x
                                </span>
                              )}
                              {!item.eh_alimento && (
                                <span className="px-2 py-0.5 rounded-full bg-slate-200 text-slate-700 text-[10px] font-bold">
                                  🧼 Só Financeiro
                                </span>
                              )}
                            </div>

                            <input
                              type="text"
                              value={item.nome_limpo}
                              onChange={(e) =>
                                setItensRevisao((prev) =>
                                  prev.map((p, i) =>
                                    i === idx
                                      ? { ...p, nome_limpo: e.target.value, editadoManualmente: true }
                                      : p
                                  )
                                )
                              }
                              className="mt-1 w-full px-2.5 py-1 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-900"
                            />
                            <p className="text-[10px] text-slate-400 truncate mt-0.5">
                              Nota: {item.descricao_original}{' '}
                              {item.codigo_loja ? `(Cód. ${item.codigo_loja})` : ''}
                            </p>
                          </div>

                          <div className="text-right shrink-0 space-y-1">
                            <p className="text-xs sm:text-sm font-extrabold text-slate-900">
                              {formatarMoedaBRL(item.valor_total)}
                            </p>
                            <p className="text-[10px] text-slate-500">
                              {item.quantidade}x {formatarMoedaBRL(item.valor_unitario)}
                            </p>
                            {(() => {
                              const hist = encontrarVariacaoPrecoParaAlvo(
                                {
                                  ingrediente_base: item.ingrediente_base,
                                  nome: item.nome_limpo,
                                  codigo_ean: item.codigo_ean,
                                },
                                variacoesPreco
                              );
                              if (!hist || !(hist.ultimo_preco_unitario > 0)) return null;
                              const diff = Number(
                                (item.valor_unitario - hist.ultimo_preco_unitario).toFixed(2)
                              );
                              if (diff > 0.009) {
                                return (
                                  <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-amber-50/95 text-rose-700 border border-rose-200/80 text-[10px] font-bold">
                                    🔺 +{formatarMoedaBRL(diff)}
                                  </span>
                                );
                              }
                              if (diff < -0.009) {
                                return (
                                  <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-[#34C759]/14 text-emerald-800 border border-[#34C759]/35 text-[10px] font-bold">
                                    🟢 -{formatarMoedaBRL(Math.abs(diff))}
                                  </span>
                                );
                              }
                              return (
                                <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200/80 text-[10px] font-semibold">
                                  = Mesmo preço
                                </span>
                              );
                            })()}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100 text-[11px]">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <input
                              type="text"
                              value={item.ingrediente_base}
                              onChange={(e) =>
                                setItensRevisao((prev) =>
                                  prev.map((p, i) =>
                                    i === idx
                                      ? {
                                          ...p,
                                          ingrediente_base: e.target.value,
                                          editadoManualmente: true,
                                        }
                                      : p
                                  )
                                )
                              }
                              className="w-28 sm:w-32 px-2 py-1 rounded-lg bg-slate-50 border border-slate-200 text-[11px] font-medium"
                            />

                            <select
                              value={item.categoria}
                              onChange={(e) => {
                                const novaCat = e.target.value as CategoriaGastoNota;
                                const novoEhAlimento = novaCat !== 'Higiene & Limpeza';
                                setItensRevisao((prev) =>
                                  prev.map((p, i) =>
                                    i === idx
                                      ? {
                                          ...p,
                                          categoria: novaCat,
                                          eh_alimento: novoEhAlimento,
                                          enviarParaDespensa: novoEhAlimento,
                                          local_armazenamento: sugerirLocalArmazenamentoAutomatico({
                                            nome: `${p.nome_limpo} ${p.ingrediente_base}`,
                                            categoria: novaCat,
                                          }),
                                          editadoManualmente: true,
                                        }
                                      : p
                                  )
                                );
                              }}
                              className="px-2 py-1 rounded-lg bg-slate-50 border border-slate-200 text-[11px]"
                            >
                              {CATEGORIAS_NOTA.map((c) => (
                                <option key={c} value={c}>
                                  {c}
                                </option>
                              ))}
                            </select>

                            {item.eh_alimento && item.enviarParaDespensa && (
                              <select
                                value={item.local_armazenamento}
                                onChange={(e) => {
                                  const novoLoc = e.target.value as LocalArmazenamento;
                                  setItensRevisao((prev) =>
                                    prev.map((p, i) =>
                                      i === idx
                                        ? {
                                            ...p,
                                            local_armazenamento: novoLoc,
                                            editadoManualmente: true,
                                          }
                                        : p
                                    )
                                  );
                                }}
                                className="px-2 py-1 rounded-lg bg-white border border-emerald-200/90 text-[11px] font-semibold text-slate-800"
                                title="Local físico sugerido (salva preferência no catálogo)"
                              >
                                <option value="geladeira">🧊 Geladeira</option>
                                <option value="freezer">❄️ Freezer</option>
                                <option value="armario">🗄️ Armário</option>
                              </select>
                            )}
                          </div>

                          <label className="inline-flex items-center gap-1.5 font-semibold text-slate-700 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={item.enviarParaDespensa}
                              onChange={(e) =>
                                setItensRevisao((prev) =>
                                  prev.map((p, i) =>
                                    i === idx ? { ...p, enviarParaDespensa: e.target.checked } : p
                                  )
                                )
                              }
                              className="w-3.5 h-3.5 accent-emerald-600 rounded"
                            />
                            <span>Enviar p/ Despensa</span>
                          </label>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Rodapé de Confirmação da Nota */}
        {abaModal === 'nota' && notaRevisao && (
          <div className="px-5 py-3.5 bg-white/90 backdrop-blur-xl border-t border-slate-200/80 flex items-center justify-between gap-2.5">
            <button
              type="button"
              onClick={() => setNotaRevisao(null)}
              className="px-4 py-2.5 rounded-2xl bg-slate-200/80 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
            >
              Voltar
            </button>
            <button
              type="button"
              disabled={salvando}
              onClick={handleConfirmarTudo}
              className="flex-1 py-3 px-4 rounded-2xl bg-gradient-to-r from-emerald-500 to-emerald-600 hover:from-emerald-600 hover:to-emerald-700 text-white text-xs font-bold shadow-md shadow-emerald-500/20 flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" />
              {salvando
                ? 'Salvando Estoque, Gastos e Memória...'
                : `Confirmar Nota (${formatarMoedaBRL(totalLiquidoRevisao)} • +${
                    itensRevisao.filter((i) => i.enviarParaDespensa).length
                  } na Despensa)`}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
