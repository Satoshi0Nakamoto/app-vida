import React, { useRef, useState } from 'react';
import {
  FileUp,
  FileText,
  Image as ImageIcon,
  Camera,
  Sparkles,
  CheckCircle2,
  Plus,
  Trash2,
  AlertTriangle,
  ChefHat,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import {
  contemPayloadMalicioso,
  sanitizarNumeroPositivo,
  sanitizarTextoCurto,
  sanitizarTextoMultilinha,
} from '../lib/security';
import type { ReceitaExtraidaDeDocumento } from '../lib/documentoReceitaParser';

interface DocumentoParaReceitaPanelProps {
  podeCriarNovaReceita: boolean;
  onAbrirPaywall: () => void;
  onSalvarReceitaExtraida: (dados: {
    nome: string;
    tempo_minutos: number;
    rendimento_porcoes: number;
    modo_preparo: string;
    dica_anti_desperdicio?: string;
    origem: 'link_importado';
    ingredientes: { nome_ingrediente: string; quantidade: number; unidade_medida: string }[];
  }) => Promise<void>;
}

async function comprimirImagemReceita(arquivo: File): Promise<string> {
  const url = URL.createObjectURL(arquivo);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Falha ao ler imagem da receita.'));
      el.src = url;
    });
    const maxDim = 1500;
    const maior = Math.max(img.naturalWidth || 1, img.naturalHeight || 1);
    const esc = maior > maxDim ? maxDim / maior : 1;
    const w = Math.max(1, Math.round(img.naturalWidth * esc));
    const h = Math.max(1, Math.round(img.naturalHeight * esc));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas indisponível.');
    ctx.drawImage(img, 0, 0, w, h);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.8);
    return dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function lerArquivoBase64(arquivo: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || '');
      resolve(res.includes(',') ? res.split(',')[1] : res);
    };
    reader.onerror = () => reject(new Error('Falha ao ler documento.'));
    reader.readAsDataURL(arquivo);
  });
}

export const DocumentoParaReceitaPanel: React.FC<DocumentoParaReceitaPanelProps> = ({
  podeCriarNovaReceita,
  onAbrirPaywall,
  onSalvarReceitaExtraida,
}) => {
  const [arrastandoSobre, setArrastandoSobre] = useState(false);
  const [processandoDoc, setProcessandoDoc] = useState(false);
  const [statusTexto, setStatusTexto] = useState<string | null>(null);
  const [erroTexto, setErroTexto] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  const [receitaRevisao, setReceitaRevisao] = useState<ReceitaExtraidaDeDocumento | null>(null);
  const [nomeArquivoOrigem, setNomeArquivoOrigem] = useState<string>('');

  const inputPdfDocRef = useRef<HTMLInputElement | null>(null);
  const inputImagemRef = useRef<HTMLInputElement | null>(null);
  const inputCameraLivroRef = useRef<HTMLInputElement | null>(null);

  const processarDocumento = async (arquivo: File) => {
    if (!podeCriarNovaReceita) {
      onAbrirPaywall();
      return;
    }

    if (arquivo.size > 10 * 1024 * 1024) {
      setErroTexto('O documento deve ter no máximo 10 MB.');
      return;
    }

    setErroTexto(null);
    setProcessandoDoc(true);
    setNomeArquivoOrigem(arquivo.name);

    try {
      const nomeLower = arquivo.name.toLowerCase();
      const tipo = (arquivo.type || '').toLowerCase();

      // Inspeção Magic Bytes (%PDF e PK.. para .docx) — funciona mesmo quando o Android omite extensão no nome!
      const cabecalhoBytes = new Uint8Array(await arquivo.slice(0, 5).arrayBuffer());
      const assinaturaAscii = String.fromCharCode(...cabecalhoBytes);
      const ehMagicPdf = assinaturaAscii.startsWith('%PDF');
      const ehMagicZipDocx =
        cabecalhoBytes[0] === 0x50 &&
        cabecalhoBytes[1] === 0x4b &&
        !tipo.startsWith('image/');

      const ehPdf =
        ehMagicPdf || tipo === 'application/pdf' || nomeLower.endsWith('.pdf');
      const ehDocx =
        !ehPdf &&
        (tipo.includes('wordprocessingml') ||
          nomeLower.endsWith('.docx') ||
          ehMagicZipDocx);
      const ehImagem =
        !ehPdf &&
        !ehDocx &&
        (tipo.startsWith('image/') || /\.(jpg|jpeg|png|webp)$/i.test(nomeLower));
      const ehTexto =
        !ehPdf &&
        !ehDocx &&
        !ehImagem &&
        (tipo.startsWith('text/') || /\.(txt|md|rtf|csv|html?)$/i.test(nomeLower));

      if (!ehPdf && !ehDocx && !ehImagem && !ehTexto) {
        throw new Error(
          'Formato não suportado. Envie um PDF, Word (.docx), arquivo de texto (.txt/.md) ou foto da receita.'
        );
      }

      const payload: Record<string, any> = {
        nome_arquivo: sanitizarTextoCurto(arquivo.name, 120),
      };

      if (ehPdf) {
        setStatusTexto('Lendo documento PDF e extraindo ingredientes + preparo...');
        payload.formato = 'pdf';
        payload.arquivo_base64 = await lerArquivoBase64(arquivo);
      } else if (ehDocx) {
        setStatusTexto('Lendo documento Word (.docx) e estruturando receita...');
        payload.formato = 'docx';
        payload.arquivo_base64 = await lerArquivoBase64(arquivo);
      } else if (ehTexto) {
        setStatusTexto('Interpretando texto culinário do documento...');
        payload.formato = 'texto';
        payload.texto_puro = (await arquivo.text()).slice(0, 30000);
      } else {
        setStatusTexto('Lendo foto da página/caderno de receita (1500px)...');
        payload.formato = 'imagem';
        payload.arquivo_base64 = await comprimirImagemReceita(arquivo);
        payload.mime_type = 'image/jpeg';
      }

      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (session?.access_token) {
        headers['Authorization'] = `Bearer ${session.access_token}`;
      }

      const resp = await fetch('/api/receitas/importar-documento', {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      });
      const json = await resp.json();

      if (!resp.ok || !json?.receita) {
        throw new Error(json?.erro || 'Não foi possível transformar este documento em receita.');
      }

      setReceitaRevisao(json.receita as ReceitaExtraidaDeDocumento);
      setStatusTexto(null);
    } catch (err: any) {
      setErroTexto(err?.message || 'Erro ao processar documento.');
    } finally {
      setProcessandoDoc(false);
    }
  };

  const handleConfirmarSalvarReceita = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!receitaRevisao) return;
    if (!podeCriarNovaReceita) {
      onAbrirPaywall();
      return;
    }

    if (
      contemPayloadMalicioso(receitaRevisao.nome) ||
      contemPayloadMalicioso(receitaRevisao.modo_preparo)
    ) {
      setErroTexto('Bloqueado por segurança: tags HTML ou scripts não são permitidos.');
      return;
    }

    setSalvando(true);
    setErroTexto(null);
    try {
      await onSalvarReceitaExtraida({
        nome: sanitizarTextoCurto(receitaRevisao.nome, 120) || 'Receita do Documento',
        tempo_minutos: Math.round(
          sanitizarNumeroPositivo(receitaRevisao.tempo_minutos, 25, 1, 1440)
        ),
        rendimento_porcoes: Math.round(
          sanitizarNumeroPositivo(receitaRevisao.rendimento_porcoes, 4, 1, 100)
        ),
        modo_preparo:
          sanitizarTextoMultilinha(receitaRevisao.modo_preparo, 6500) ||
          '1. Prepare os ingredientes.',
        dica_anti_desperdicio: receitaRevisao.dica_anti_desperdicio
          ? sanitizarTextoCurto(receitaRevisao.dica_anti_desperdicio, 450)
          : undefined,
        origem: 'link_importado',
        ingredientes: receitaRevisao.ingredientes
          .filter((i) => i.nome_ingrediente.trim().length > 0)
          .map((i) => ({
            nome_ingrediente: sanitizarTextoCurto(i.nome_ingrediente, 90) || 'Ingrediente',
            quantidade: sanitizarNumeroPositivo(i.quantidade, 1, 0.01, 50000),
            unidade_medida: sanitizarTextoCurto(i.unidade_medida || 'un', 24) || 'un',
          })),
      });
      setReceitaRevisao(null);
    } catch (err: any) {
      setErroTexto(err?.message || 'Erro ao salvar receita.');
    } finally {
      setSalvando(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Seletor 1 EXCLUSIVO para Documentos (PDF / Word / TXT) — sem image/* para abrir o Gerenciador de Arquivos e não só a Galeria! */}
      <input
        ref={inputPdfDocRef}
        type="file"
        accept="application/pdf,.pdf,.docx,.txt,.md,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) processarDocumento(f);
        }}
        className="hidden"
      />
      {/* Seletor 2 EXCLUSIVO para Imagens / Prints da Galeria */}
      <input
        ref={inputImagemRef}
        type="file"
        accept="image/*"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) processarDocumento(f);
        }}
        className="hidden"
      />
      {/* Seletor 3 Câmera Traseira Direta */}
      <input
        ref={inputCameraLivroRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) processarDocumento(f);
        }}
        className="hidden"
      />

      {erroTexto && (
        <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-medium flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <span>{erroTexto}</span>
        </div>
      )}

      {statusTexto && (
        <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-semibold">
          ⏳ {statusTexto}
        </div>
      )}

      {!receitaRevisao ? (
        <div className="space-y-3">
          {/* Dropzone Estilo Apple: Pegar um Documento e Jogar */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setArrastandoSobre(true);
            }}
            onDragLeave={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setArrastandoSobre(false);
            }}
            onDrop={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setArrastandoSobre(false);
              const f = e.dataTransfer.files?.[0];
              if (f) processarDocumento(f);
            }}
            onClick={() => !processandoDoc && inputPdfDocRef.current?.click()}
            className={`rounded-3xl p-6 sm:p-8 border-2 border-dashed transition-all text-center cursor-pointer space-y-3 ${
              arrastandoSobre
                ? 'border-emerald-500 bg-emerald-50/90 scale-[1.01] shadow-lg'
                : 'border-emerald-300/90 bg-white/85 hover:bg-emerald-50/50 hover:border-emerald-400'
            }`}
          >
            <div className="w-14 h-14 mx-auto rounded-2xl bg-gradient-to-br from-emerald-400 to-emerald-600 text-white flex items-center justify-center shadow-md shadow-emerald-500/25">
              <FileUp className="w-7 h-7" />
            </div>

            <div className="space-y-1">
              <h3 className="text-sm sm:text-base font-bold text-slate-900">
                {arrastandoSobre
                  ? '✨ Solte o PDF, Word ou Foto aqui para virar Receita!'
                  : 'Arraste seu PDF/Documento aqui ou escolha abaixo'}
              </h3>
              <p className="text-xs text-slate-600 max-w-md mx-auto leading-relaxed">
                Botões separados para <strong>PDF / Word (.docx) / TXT</strong> e para{' '}
                <strong>Imagem / Foto</strong> — o VIDA extrai ingredientes, medidas, tempo e passos
                automaticamente!
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  inputPdfDocRef.current?.click();
                }}
                className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-xs cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5" />
                Enviar PDF / Word / TXT
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  inputImagemRef.current?.click();
                }}
                className="px-3.5 py-2 rounded-xl bg-white hover:bg-emerald-50 border border-slate-200 text-slate-800 text-xs font-bold inline-flex items-center gap-1.5 shadow-2xs cursor-pointer"
              >
                <ImageIcon className="w-3.5 h-3.5 text-emerald-600" />
                Enviar Imagem / Print
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  inputCameraLivroRef.current?.click();
                }}
                className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Camera className="w-3.5 h-3.5 text-emerald-400" />
                Fotografar Livro
              </button>
            </div>
          </div>
        </div>
      ) : (
        /* Revisão da Receita Extraída do Documento */
        <form
          onSubmit={handleConfirmarSalvarReceita}
          className="bg-white/90 backdrop-blur-xl rounded-3xl p-4 sm:p-5 border border-emerald-200 space-y-3.5 animate-spring"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">
              <Sparkles className="w-3 h-3" />
              Extraída de: {nomeArquivoOrigem || 'Documento'}
            </span>
            <button
              type="button"
              onClick={() => setReceitaRevisao(null)}
              className="text-xs font-semibold text-slate-500 hover:text-slate-800 cursor-pointer"
            >
              Trocar documento
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                Nome da Receita
              </label>
              <input
                type="text"
                required
                value={receitaRevisao.nome}
                onChange={(e) =>
                  setReceitaRevisao((r) => (r ? { ...r, nome: e.target.value } : null))
                }
                className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-900"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                Tempo (min)
              </label>
              <input
                type="number"
                min={1}
                value={receitaRevisao.tempo_minutos}
                onChange={(e) =>
                  setReceitaRevisao((r) =>
                    r ? { ...r, tempo_minutos: Number(e.target.value) || 20 } : null
                  )
                }
                className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-semibold"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                Porções
              </label>
              <input
                type="number"
                min={1}
                value={receitaRevisao.rendimento_porcoes}
                onChange={(e) =>
                  setReceitaRevisao((r) =>
                    r ? { ...r, rendimento_porcoes: Number(e.target.value) || 2 } : null
                  )
                }
                className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-semibold"
              />
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-[11px] font-bold text-slate-700">
                Ingredientes Detectados ({receitaRevisao.ingredientes.length})
              </label>
              <button
                type="button"
                onClick={() =>
                  setReceitaRevisao((r) =>
                    r
                      ? {
                          ...r,
                          ingredientes: [
                            ...r.ingredientes,
                            { nome_ingrediente: '', quantidade: 1, unidade_medida: 'un' },
                          ],
                        }
                      : null
                  )
                }
                className="text-[11px] font-bold text-emerald-700 inline-flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3 h-3" /> Adicionar
              </button>
            </div>

            <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
              {receitaRevisao.ingredientes.map((ing, idx) => (
                <div key={idx} className="flex items-center gap-1.5">
                  <input
                    type="number"
                    step="any"
                    value={ing.quantidade}
                    onChange={(e) =>
                      setReceitaRevisao((r) =>
                        r
                          ? {
                              ...r,
                              ingredientes: r.ingredientes.map((it, i) =>
                                i === idx
                                  ? { ...it, quantidade: Number(e.target.value) || 1 }
                                  : it
                              ),
                            }
                          : null
                      )
                    }
                    className="w-16 px-2 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs"
                  />
                  <input
                    type="text"
                    value={ing.unidade_medida}
                    onChange={(e) =>
                      setReceitaRevisao((r) =>
                        r
                          ? {
                              ...r,
                              ingredientes: r.ingredientes.map((it, i) =>
                                i === idx ? { ...it, unidade_medida: e.target.value } : it
                              ),
                            }
                          : null
                      )
                    }
                    className="w-24 px-2 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs"
                  />
                  <input
                    type="text"
                    value={ing.nome_ingrediente}
                    placeholder="Nome do ingrediente"
                    onChange={(e) =>
                      setReceitaRevisao((r) =>
                        r
                          ? {
                              ...r,
                              ingredientes: r.ingredientes.map((it, i) =>
                                i === idx ? { ...it, nome_ingrediente: e.target.value } : it
                              ),
                            }
                          : null
                      )
                    }
                    className="flex-1 px-2.5 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setReceitaRevisao((r) =>
                        r
                          ? {
                              ...r,
                              ingredientes: r.ingredientes.filter((_, i) => i !== idx),
                            }
                          : null
                      )
                    }
                    className="p-1.5 text-slate-400 hover:text-rose-600 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-700 mb-1">
              Modo de Preparo (pronto para Timers e Modo Mãos Ocupadas)
            </label>
            <textarea
              rows={4}
              required
              value={receitaRevisao.modo_preparo}
              onChange={(e) =>
                setReceitaRevisao((r) => (r ? { ...r, modo_preparo: e.target.value } : null))
              }
              className="w-full px-3 py-2 rounded-2xl bg-slate-50 border border-slate-200 text-xs leading-relaxed"
            />
          </div>

          <button
            type="submit"
            disabled={salvando}
            className="w-full py-3 rounded-2xl bg-gradient-to-r from-emerald-500 to-emerald-600 hover:from-emerald-600 hover:to-emerald-700 text-white text-xs font-bold shadow-md flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer"
          >
            <ChefHat className="w-4 h-4" />
            {salvando ? 'Salvando no Livro VIDA...' : 'Transformar e Salvar Receita no VIDA'}
            <CheckCircle2 className="w-4 h-4" />
          </button>
        </form>
      )}
    </div>
  );
};
