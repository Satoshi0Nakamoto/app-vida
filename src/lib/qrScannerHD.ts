import jsQR from 'jsqr';
import {
  BarcodeFormat,
  BinaryBitmap,
  DecodeHintType,
  HybridBinarizer,
  MultiFormatReader,
  RGBLuminanceSource,
} from '@zxing/library';

/**
 * Motor Triplo de Leitura de QR Code & EAN em Alta Definição (Android + iPhone Safari):
 * 1. BarcodeDetector nativo (C++ ML Kit quando disponível no Chrome Android)
 * 2. ZXing MultiFormatReader com TRY_HARDER + HybridBinarizer (lê QR denso de NFC-e em papel térmico e códigos EAN no iPhone!)
 * 3. jsQR com tentativa dupla (normal + invertido)
 *
 * Correção crítica: NUNCA achata a proporção do vídeo (mantém 1:1 real) e escaneia primeiro
 * o recorte quadrado central em pixels nativos HD (onde o usuário mira o QR Code) e depois o quadro proporcional.
 */

function criarLeitorZxing(incluirEan: boolean): MultiFormatReader {
  const hints = new Map();
  const formatos = incluirEan
    ? [
        BarcodeFormat.QR_CODE,
        BarcodeFormat.EAN_13,
        BarcodeFormat.EAN_8,
        BarcodeFormat.CODE_128,
      ]
    : [BarcodeFormat.QR_CODE];
  hints.set(DecodeHintType.POSSIBLE_FORMATS, formatos);
  hints.set(DecodeHintType.TRY_HARDER, true);
  const reader = new MultiFormatReader();
  reader.setHints(hints);
  return reader;
}

function decodificarImageDataComZxingOuJsQr(
  imgData: ImageData,
  leitorZxing: MultiFormatReader
): string | null {
  const { data, width, height } = imgData;

  // 1. ZXing HybridBinarizer (excelente para sombra desigual e QR versão 12-16 da SEFAZ)
  try {
    const len = width * height;
    const luminances = new Uint8ClampedArray(len);
    for (let i = 0, j = 0; i < len; i++, j += 4) {
      // Luminância rápida perceptual: (R + 2G + B) / 4
      luminances[i] = (data[j] + (data[j + 1] << 1) + data[j + 2]) >> 2;
    }
    const source = new RGBLuminanceSource(luminances, width, height);
    const bitmap = new BinaryBitmap(new HybridBinarizer(source));
    const res = leitorZxing.decodeWithState(bitmap);
    if (res?.getText()) {
      return res.getText().trim();
    }
  } catch {
    // segue para jsQR
  } finally {
    leitorZxing.reset();
  }

  // 2. jsQR (tentando preto-no-branco e invertido)
  try {
    const qr = jsQR(data, width, height, { inversionAttempts: 'attemptBoth' });
    if (qr?.data?.trim()) {
      return qr.data.trim();
    }
  } catch {}

  return null;
}

export async function abrirStreamCameraTraseiraHD(): Promise<{
  stream: MediaStream;
  suportaLanterna: boolean;
}> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error(
      'Câmera bloqueada porque o endereço não está em HTTPS. Abra pelo link https://...trycloudflare.com no celular.'
    );
  }

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: 1920, min: 640 },
        height: { ideal: 1080, min: 480 },
      },
      audio: false,
    });
  } catch {
    // Fallback sem min caso câmera antiga não suporte 720p+
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' } },
      audio: false,
    });
  }

  let suportaLanterna = false;
  const track = stream.getVideoTracks()[0];
  if (track) {
    try {
      const caps: any = typeof track.getCapabilities === 'function' ? track.getCapabilities() : {};
      suportaLanterna = Boolean(caps?.torch);
      const advanced: Record<string, any>[] = [];
      if (Array.isArray(caps?.focusMode) && caps.focusMode.includes('continuous')) {
        advanced.push({ focusMode: 'continuous' });
      }
      if (Array.isArray(caps?.exposureMode) && caps.exposureMode.includes('continuous')) {
        advanced.push({ exposureMode: 'continuous' });
      }
      if (advanced.length > 0) {
        await track.applyConstraints({ advanced } as any).catch(() => {});
      }
    } catch {}
  }

  return { stream, suportaLanterna };
}

export async function alternarLanternaCamera(
  stream: MediaStream | null,
  ligar: boolean
): Promise<boolean> {
  const track = stream?.getVideoTracks()?.[0];
  if (!track) return false;
  try {
    await track.applyConstraints({ advanced: [{ torch: ligar }] } as any);
    return ligar;
  } catch {
    return false;
  }
}

export interface ControladorScannerAoVivo {
  parar: () => void;
}

export function iniciarLoopDecodificacaoHD(opcoes: {
  videoEl: HTMLVideoElement;
  incluirEan?: boolean;
  onDetectado: (valor: string) => void;
}): ControladorScannerAoVivo {
  const { videoEl, incluirEan = false, onDetectado } = opcoes;
  const leitorZxing = criarLeitorZxing(incluirEan);
  const canvasCrop = document.createElement('canvas');
  const canvasFull = document.createElement('canvas');

  const BarcodeDetectorApi = (window as any).BarcodeDetector;
  let detectorNativo: any = null;
  if (typeof BarcodeDetectorApi === 'function') {
    try {
      detectorNativo = new BarcodeDetectorApi({
        formats: incluirEan ? ['qr_code', 'ean_13', 'ean_8', 'code_128'] : ['qr_code'],
      });
    } catch {}
  }

  let encerrado = false;
  let processandoFrame = false;

  const intervalo = window.setInterval(async () => {
    if (encerrado || processandoFrame) return;
    const vw = videoEl.videoWidth || 0;
    const vh = videoEl.videoHeight || 0;
    if (videoEl.readyState < 2 || vw < 64 || vh < 64) return;

    processandoFrame = true;
    try {
      // Passo 1: Detector nativo ML Kit (Android Chrome)
      if (detectorNativo) {
        try {
          const codes = await detectorNativo.detect(videoEl);
          if (!encerrado && codes?.[0]?.rawValue) {
            encerrado = true;
            window.clearInterval(intervalo);
            try {
              navigator.vibrate?.(80);
            } catch {}
            onDetectado(String(codes[0].rawValue).trim());
            return;
          }
        } catch {}
      }

      // Passo 2: Recorte quadrado central 1:1 em resolução nativa HD (zero achatamento e nitidez máxima para NFC-e!)
      const menorLado = Math.min(vw, vh);
      const ladoCrop = Math.min(900, Math.round(menorLado * 0.82));
      const sx = Math.max(0, Math.round((vw - ladoCrop) / 2));
      const sy = Math.max(0, Math.round((vh - ladoCrop) / 2));

      canvasCrop.width = ladoCrop;
      canvasCrop.height = ladoCrop;
      const ctxCrop = canvasCrop.getContext('2d', { willReadFrequently: true });
      if (ctxCrop) {
        ctxCrop.drawImage(videoEl, sx, sy, ladoCrop, ladoCrop, 0, 0, ladoCrop, ladoCrop);
        const imgCrop = ctxCrop.getImageData(0, 0, ladoCrop, ladoCrop);
        const achadoCrop = decodificarImageDataComZxingOuJsQr(imgCrop, leitorZxing);
        if (!encerrado && achadoCrop) {
          encerrado = true;
          window.clearInterval(intervalo);
          try {
            navigator.vibrate?.(80);
          } catch {}
          onDetectado(achadoCrop);
          return;
        }
      }

      // Passo 3: Quadro inteiro mantendo proporção exata (caso o QR esteja nas bordas)
      const escala = Math.min(1, 960 / Math.max(vw, vh));
      const fw = Math.max(1, Math.round(vw * escala));
      const fh = Math.max(1, Math.round(vh * escala));
      canvasFull.width = fw;
      canvasFull.height = fh;
      const ctxFull = canvasFull.getContext('2d', { willReadFrequently: true });
      if (ctxFull) {
        ctxFull.drawImage(videoEl, 0, 0, fw, fh);
        const imgFull = ctxFull.getImageData(0, 0, fw, fh);
        const achadoFull = decodificarImageDataComZxingOuJsQr(imgFull, leitorZxing);
        if (!encerrado && achadoFull) {
          encerrado = true;
          window.clearInterval(intervalo);
          try {
            navigator.vibrate?.(80);
          } catch {}
          onDetectado(achadoFull);
          return;
        }
      }
    } finally {
      processandoFrame = false;
    }
  }, 220);

  return {
    parar: () => {
      encerrado = true;
      window.clearInterval(intervalo);
    },
  };
}

/**
 * Decodifica QR Code ou EAN direto de um arquivo de foto em alta resolução (1800px mantendo proporção 1:1).
 */
export async function lerQrOuCodigoDeArquivoImagem(
  arquivo: File,
  incluirEan = true
): Promise<string | null> {
  const url = URL.createObjectURL(arquivo);
  const leitorZxing = criarLeitorZxing(incluirEan);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Falha ao abrir imagem.'));
      el.src = url;
    });

    const BarcodeDetectorApi = (window as any).BarcodeDetector;
    if (typeof BarcodeDetectorApi === 'function') {
      try {
        const det = new BarcodeDetectorApi({
          formats: incluirEan ? ['qr_code', 'ean_13', 'ean_8'] : ['qr_code'],
        });
        const codes = await det.detect(img);
        if (codes?.[0]?.rawValue) return String(codes[0].rawValue).trim();
      } catch {}
    }

    // Testa em duas escalas proporcionais (1800px para QR pequeno em folha inteira e 1000px para QR próximo)
    for (const maxDim of [1800, 1000]) {
      const maior = Math.max(img.naturalWidth || 1, img.naturalHeight || 1);
      const esc = maior > maxDim ? maxDim / maior : 1;
      const w = Math.max(1, Math.round(img.naturalWidth * esc));
      const h = Math.max(1, Math.round(img.naturalHeight * esc));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) continue;
      ctx.drawImage(img, 0, 0, w, h);
      const imgData = ctx.getImageData(0, 0, w, h);
      const res = decodificarImageDataComZxingOuJsQr(imgData, leitorZxing);
      if (res) return res;
    }
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}
