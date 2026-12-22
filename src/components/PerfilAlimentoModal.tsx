import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  Eye,
  ImageUp,
  Minus,
  PackageOpen,
  Pin,
  Plus,
  RotateCcw,
  Scale,
  Snowflake,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { EstoqueItem, LocalArmazenamento, ProdutoReferencia } from '../types/vida';
import {
  formatarPilulaEstoque,
  normalizarLocalFisico,
  obterSemaforoValidade,
} from '../lib/vidaUtils';

interface PerfilAlimentoModalProps {
  item: EstoqueItem;
  referencia: ProdutoReferencia | null;
  somenteLeitura?: boolean;
  onFechar: () => void;
  onAjustarUnidade: (item: EstoqueItem, delta: -1 | 1) => Promise<void>;
  onAlternarMonitorarFalta?: (item: EstoqueItem) => Promise<void>;
  onAtualizarDetalhes: (
    item: EstoqueItem,
    dados: {
      quantidade: number;
      peso_volume_unitario: number | null;
      unidade_medida: string;
      local_armazenamento: LocalArmazenamento;
      data_validade: string;
    }
  ) => Promise<void>;
  onSalvarFoto: (
    item: EstoqueItem,
    opcoes: { blobWebp: Blob | null; dataUrlLocal?: string | null }
  ) => Promise<string | null>;
  onConfigurarMedidor: (item: EstoqueItem, nomeMedidor: string, gramas: number) => Promise<void>;
  onMarcarAbertoHoje: (item: EstoqueItem, ref: ProdutoReferencia | null) => Promise<void>;
  onCongelarItem: (item: EstoqueItem) => Promise<void>;
  onConsumirTudo: (item: EstoqueItem) => Promise<void>;
  onDescartarItem: (item: EstoqueItem) => Promise<void>;
}

/**
 * Compressão Extrema no Navegador (Zero IA e Economia de Storage):
 * Recorte centralizado quadrado (center-crop) -> 512x512px -> image/webp qualidade 0.80 (~20-35 KB).
 */
async function recortarEComprimirFoto512Webp(arquivo: File): Promise<{
  blob: Blob;
  dataUrl: string;
  kbFinal: number;
}> {
  const objectUrl = URL.createObjectURL(arquivo);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Não foi possível abrir a imagem selecionada.'));
      el.src = objectUrl;
    });

    const larguraOrig = img.naturalWidth || 512;
    const alturaOrig = img.naturalHeight || 512;
    const ladoQuadrado = Math.max(1, Math.min(larguraOrig, alturaOrig));
    const sx = Math.floor((larguraOrig - ladoQuadrado) / 2);
    const sy = Math.floor((alturaOrig - ladoQuadrado) / 2);

    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D indisponível neste navegador.');

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, sx, sy, ladoQuadrado, ladoQuadrado, 0, 0, 512, 512);

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => {
          if (b) resolve(b);
          else reject(new Error('Falha ao codificar imagem WebP 512x512.'));
        },
        'image/webp',
        0.8
      );
    });

    const dataUrl = canvas.toDataURL('image/webp', 0.8);
    const kbFinal = Math.max(1, Math.round(blob.size / 1024));
    return { blob, dataUrl, kbFinal };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export const PerfilAlimentoModal: React.FC<PerfilAlimentoModalProps> = ({
  item,
  referencia,
  somenteLeitura = false,
  onFechar,
  onAjustarUnidade,
  onAlternarMonitorarFalta,
  onAtualizarDetalhes,
  onSalvarFoto,
  onConfigurarMedidor,
  onMarcarAbertoHoje,
  onCongelarItem,
  onConsumirTudo,
  onDescartarItem,
}) => {
  const [qtdEdit, setQtdEdit] = useState(String(item.quantidade));
  const [pesoUnitEdit, setPesoUnitEdit] = useState(
    item.peso_volume_unitario ? String(item.peso_volume_unitario) : ''
  );
  const [unidadeEdit, setUnidadeEdit] = useState(item.unidade_medida || 'un');
  const [localEdit, setLocalEdit] = useState<LocalArmazenamento>(
    normalizarLocalFisico(item.local_armazenamento)
  );
  const [validadeEdit, setValidadeEdit] = useState(item.data_validade);
  const [medidorNomeEdit, setMedidorNomeEdit] = useState(item.medidor_nome || 'Pote medidor');
  const [medidorGramasEdit, setMedidorGramasEdit] = useState(
    item.medidor_gramas ? String(item.medidor_gramas) : ''
  );

  const [enviandoFoto, setEnviandoFoto] = useState(false);
  const [salvandoDados, setSalvandoDados] = useState(false);
  const [previewTemp, setPreviewTemp] = useState<string | null>(null);
  const [feedbackFoto, setFeedbackFoto] = useState<string | null>(null);
  const [erroFoto, setErroFoto] = useState<string | null>(null);

  const inputCameraTraseiraRef = useRef<HTMLInputElement | null>(null);
  const inputGaleriaFotoRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setQtdEdit(String(item.quantidade));
    setPesoUnitEdit(item.peso_volume_unitario ? String(item.peso_volume_unitario) : '');
    setUnidadeEdit(item.unidade_medida || 'un');
    setLocalEdit(normalizarLocalFisico(item.local_armazenamento));
    setValidadeEdit(item.data_validade);
  }, [
    item.id,
    item.quantidade,
    item.peso_volume_unitario,
    item.unidade_medida,
    item.local_armazenamento,
    item.data_validade,
  ]);

  const sem = obterSemaforoValidade(item.data_validade);
  const pilula = formatarPilulaEstoque(item);
  const fotoExibida = previewTemp || item.foto_url || null;

  const handleSelecionarImagem = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const arquivo = e.target.files?.[0];
    e.target.value = '';
    if (!arquivo) return;

    setErroFoto(null);
    setFeedbackFoto(null);
    setEnviandoFoto(true);

    try {
      const { blob, dataUrl, kbFinal } = await recortarEComprimirFoto512Webp(arquivo);
      setPreviewTemp(dataUrl);
      await onSalvarFoto(item, { blobWebp: blob, dataUrlLocal: dataUrl });
      setPreviewTemp(null);
      setFeedbackFoto(
        `Foto real salva (${kbFinal} KB • 512×512 WebP). Nas próximas compras deste item ela aparecerá automaticamente!`
      );
    } catch (err: any) {
      setPreviewTemp(null);
      setErroFoto(err?.message || 'Não foi possível salvar a foto do alimento.');
    } finally {
      setEnviandoFoto(false);
    }
  };

  const handleRemoverFoto = async () => {
    setErroFoto(null);
    setFeedbackFoto(null);
    setEnviandoFoto(true);
    try {
      await onSalvarFoto(item, { blobWebp: null, dataUrlLocal: null });
      setPreviewTemp(null);
      setFeedbackFoto('Foto removida. Ícone padrão clean restaurado.');
    } catch {
      setErroFoto('Não foi possível remover a foto personalizada.');
    } finally {
      setEnviandoFoto(false);
    }
  };

  const handleSalvarAlteracoes = async (e: React.FormEvent) => {
    e.preventDefault();
    setSalvandoDados(true);
    try {
      const novaQtd = Number(qtdEdit.replace(',', '.'));
      const novoPeso = pesoUnitEdit.trim() ? Number(pesoUnitEdit.replace(',', '.')) : null;
      await onAtualizarDetalhes(item, {
        quantidade: Number.isFinite(novaQtd) && novaQtd >= 0 ? novaQtd : item.quantidade,
        peso_volume_unitario: novoPeso && Number.isFinite(novoPeso) && novoPeso > 0 ? novoPeso : null,
        unidade_medida: unidadeEdit,
        local_armazenamento: localEdit,
        data_validade: validadeEdit,
      });

      if (medidorGramasEdit.trim()) {
        const g = Number(medidorGramasEdit.replace(',', '.'));
        if (Number.isFinite(g) && g > 0) {
          await onConfigurarMedidor(item, medidorNomeEdit || 'Pote medidor', g);
        }
      }
      onFechar();
    } finally {
      setSalvandoDados(false);
    }
  };

  return (
    <div
      onClick={onFechar}
      className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-md flex items-end sm:items-center justify-center p-2.5 sm:p-4 overflow-y-auto"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg max-h-[92vh] overflow-y-auto rounded-3xl apple-glass p-5 sm:p-6 space-y-5 animate-spring"
      >
        {/* Barra Superior Estilo Apple Liquid Glass Sheet */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-4">
            {/* Foto Real 512x512 WebP ou Ícone Clean com Badge de Câmera */}
            <button
              type="button"
              disabled={enviandoFoto || somenteLeitura}
              onClick={() => !somenteLeitura && inputCameraTraseiraRef.current?.click()}
              title={
                somenteLeitura
                  ? 'Modo somente leitura'
                  : 'Tocar para fotografar o produto com a câmera traseira'
              }
              className="relative w-20 h-20 sm:w-24 sm:h-24 rounded-3xl bg-white/75 border border-white/90 shadow-sm flex items-center justify-center overflow-hidden group shrink-0 cursor-pointer disabled:cursor-default"
            >
              {fotoExibida ? (
                <img
                  src={fotoExibida}
                  alt={item.nome_exibicao}
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                />
              ) : (
                <span className="text-4xl select-none">{referencia?.icone || '🥗'}</span>
              )}
              <span className="absolute bottom-1.5 right-1.5 w-7 h-7 rounded-full bg-slate-900/90 text-white ring-2 ring-white flex items-center justify-center shadow-md">
                <Camera className="w-3.5 h-3.5" />
              </span>
            </button>

            <div className="space-y-1.5 min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[10px] font-bold uppercase tracking-wide">
                  {item.categoria}
                </span>
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${sem.badgeClass}`}
                >
                  {sem.rotulo}
                </span>
              </div>
              <h3 className="text-lg sm:text-xl font-bold text-slate-900 leading-tight break-words">
                {item.nome_exibicao}
              </h3>

              {/* Botões rápidos de Foto Real (Câmera Traseira / Galeria / Remover) */}
              {somenteLeitura ? (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-slate-200/75 text-slate-700 text-[11px] font-bold">
                  <Eye className="w-3 h-3" />
                  Somente leitura
                </span>
              ) : (
                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  <button
                    type="button"
                    disabled={enviandoFoto}
                    onClick={() => inputCameraTraseiraRef.current?.click()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 apple-glass-btn-primary text-[11px] font-bold disabled:opacity-60 cursor-pointer"
                  >
                    <Camera className="w-3 h-3" />
                    {enviandoFoto ? 'Otimizando...' : 'Câmera'}
                  </button>
                  <button
                    type="button"
                    disabled={enviandoFoto}
                    onClick={() => inputGaleriaFotoRef.current?.click()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 apple-glass-btn text-slate-700 text-[11px] font-semibold disabled:opacity-60 cursor-pointer"
                  >
                    <ImageUp className="w-3 h-3 text-[#34C759]" />
                    Galeria
                  </button>
                  {item.foto_url && (
                    <button
                      type="button"
                      disabled={enviandoFoto}
                      onClick={handleRemoverFoto}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-slate-500 hover:text-rose-600 text-[11px] font-medium cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Ícone padrão
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onFechar}
            className="p-2 rounded-full bg-slate-100 hover:bg-slate-200/80 text-slate-600 shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Inputs Ocultos Separados: Câmera Traseira vs. Galeria */}
        <input
          ref={inputCameraTraseiraRef}
          type="file"
          accept="image/*"
          capture="environment"
          onChange={handleSelecionarImagem}
          className="hidden"
        />
        <input
          ref={inputGaleriaFotoRef}
          type="file"
          accept="image/*"
          onChange={handleSelecionarImagem}
          className="hidden"
        />

        {feedbackFoto && (
          <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-medium flex items-start gap-2">
            <Sparkles className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            <span>{feedbackFoto}</span>
          </div>
        )}

        {erroFoto && (
          <div className="p-3 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-medium">
            {erroFoto}
          </div>
        )}

        {/* Toggle Seletivo: Essencial (Avisar na aba Em Falta quando acabar) */}
        {onAlternarMonitorarFalta && (
          <button
            type="button"
            disabled={somenteLeitura}
            onClick={() => onAlternarMonitorarFalta(item)}
            className={`w-full p-3.5 rounded-2xl border flex items-center justify-between gap-3 text-left transition-all ${
              item.monitorar_falta
                ? 'bg-[#34C759]/14 border-[#34C759]/45 text-emerald-950'
                : 'bg-white/65 border-white/85 text-slate-700'
            } ${somenteLeitura ? 'opacity-70 cursor-default' : 'cursor-pointer'}`}
          >
            <div className="flex items-center gap-2.5">
              <Pin
                className={`w-4 h-4 shrink-0 ${
                  item.monitorar_falta ? 'text-[#34C759] fill-current' : 'text-slate-400'
                }`}
              />
              <div>
                <p className="text-xs font-bold">
                  📌 Essencial da Casa (avisar quando acabar)
                </p>
                <p className="text-[11px] text-slate-500">
                  {item.monitorar_falta
                    ? 'Ativo: quando zerar, vai automaticamente para a aba Em Falta.'
                    : 'Desativado: toque para monitorar falta deste alimento básico.'}
                </p>
              </div>
            </div>
            <span
              className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                item.monitorar_falta
                  ? 'bg-[#34C759] text-white'
                  : 'bg-slate-200/80 text-slate-600'
              }`}
            >
              {item.monitorar_falta ? 'ATIVO' : 'ATIVAR'}
            </span>
          </button>
        )}

        {/* Controle Rápido -1 / +1 Unidade Estilo Apple */}
        <div className="p-4 rounded-2xl bg-white/70 border border-white/85 flex items-center justify-between gap-3">
          <div>
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Estoque Consolidado
            </span>
            <p className="text-base font-bold text-slate-900 mt-0.5">{pilula.completo}</p>
            {(item.unidades_abertas || 0) > 0 && (
              <p className="text-xs font-semibold text-amber-700 mt-0.5">
                📦 {item.unidades_abertas} aberto(s) • Em uso
                {item.peso_restante_aberto_g != null
                  ? ` (~${Math.round(item.peso_restante_aberto_g)}g restantes)`
                  : ''}
              </p>
            )}
            <p className="text-[11px] text-slate-500">
              Toque em <strong>−</strong> quando 1 pacote acabar (só sai da despensa ao zerar).
            </p>
          </div>

          {!somenteLeitura && (
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={async () => {
                  const vaiZerar = Number(item.quantidade || 0) <= 1;
                  await onAjustarUnidade(item, -1);
                  if (vaiZerar) onFechar();
                }}
                className="w-10 h-10 rounded-full apple-glass-btn text-slate-800 hover:text-rose-700 flex items-center justify-center cursor-pointer"
                title="Dar baixa de 1 unidade"
              >
                <Minus className="w-4 h-4" />
              </button>
              <span className="min-w-9 text-center text-base font-bold tabular-nums text-slate-900">
                {item.quantidade}
              </span>
              <button
                type="button"
                onClick={() => onAjustarUnidade(item, 1)}
                className="w-10 h-10 rounded-full apple-glass-btn-primary flex items-center justify-center cursor-pointer"
                title="Somar +1 unidade"
              >
                <Plus className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>

        {/* Edição Detalhada (Unidades, Peso Unitário, Local, Validade e Pote Medidor) */}
        <form onSubmit={handleSalvarAlteracoes} className="space-y-3.5">
          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Unidades (Qtd.)
              </label>
              <input
                type="number"
                step="any"
                min="0"
                value={qtdEdit}
                onChange={(e) => setQtdEdit(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-sm font-semibold"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Peso/Vol. Unitário
              </label>
              <input
                type="number"
                step="any"
                min="0"
                placeholder="Ex.: 1 ou 500"
                value={pesoUnitEdit}
                onChange={(e) => setPesoUnitEdit(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-sm"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Medida
              </label>
              <select
                value={unidadeEdit}
                onChange={(e) => setUnidadeEdit(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-sm"
              >
                <option value="un">un</option>
                <option value="kg">kg</option>
                <option value="g">g</option>
                <option value="L">L</option>
                <option value="ml">ml</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Local de Armazenamento
              </label>
              <select
                value={localEdit}
                onChange={(e) => setLocalEdit(e.target.value as LocalArmazenamento)}
                className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-sm"
              >
                <option value="geladeira">🧊 Geladeira</option>
                <option value="freezer">❄️ Freezer</option>
                <option value="armario">🗄️ Armário</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Validade mais próxima
              </label>
              <input
                type="date"
                value={validadeEdit}
                onChange={(e) => setValidadeEdit(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-sm"
              />
            </div>
          </div>

          <div className="p-3 rounded-2xl bg-emerald-50/70 border border-emerald-200/70 space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-900">
              <Scale className="w-3.5 h-3.5 text-emerald-600" />
              Pote / Medidor da Casa (opcional)
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={medidorNomeEdit}
                onChange={(e) => setMedidorNomeEdit(e.target.value)}
                placeholder="Ex.: Pote medidor"
                className="px-3 py-1.5 rounded-xl bg-white border border-emerald-200 text-xs"
              />
              <input
                type="number"
                step="any"
                value={medidorGramasEdit}
                onChange={(e) => setMedidorGramasEdit(e.target.value)}
                placeholder="Gramas/ml por porção (ex.: 40)"
                className="px-3 py-1.5 rounded-xl bg-white border border-emerald-200 text-xs"
              />
            </div>
          </div>

          {referencia?.dica_conservacao && (
            <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200/80 text-xs text-slate-700">
              💡 <strong>Conservação:</strong> {referencia.dica_conservacao}
            </div>
          )}

          {/* Ações Rápidas do Item */}
          {!somenteLeitura && (
            <>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                {!item.aberto_em && item.local_armazenamento !== 'freezer' && (
                  <button
                    type="button"
                    onClick={() => onMarcarAbertoHoje(item, referencia)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-full bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-900 text-xs font-semibold cursor-pointer"
                  >
                    <PackageOpen className="w-3.5 h-3.5" />
                    Abri hoje
                  </button>
                )}
                {normalizarLocalFisico(item.local_armazenamento) !== 'freezer' && (
                  <button
                    type="button"
                    onClick={async () => {
                      await onCongelarItem(item);
                      onFechar();
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-full bg-sky-50 hover:bg-sky-100 border border-sky-200 text-sky-800 text-xs font-semibold cursor-pointer"
                  >
                    <Snowflake className="w-3.5 h-3.5" />
                    ❄️ Congelar (+30 dias)
                  </button>
                )}
                <button
                  type="button"
                  onClick={async () => {
                    await onConsumirTudo(item);
                    onFechar();
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-full bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 text-xs font-semibold cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" />
                  Consumi tudo
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await onDescartarItem(item);
                    onFechar();
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-full bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-xs font-semibold ml-auto cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Descartar
                </button>
              </div>

              <button
                type="submit"
                disabled={salvandoDados}
                className="w-full py-3 apple-glass-btn-primary text-xs font-bold disabled:opacity-60 cursor-pointer"
              >
                {salvandoDados ? 'Salvando...' : 'Salvar Perfil do Alimento'}
              </button>
            </>
          )}
        </form>
      </div>
    </div>
  );
};
