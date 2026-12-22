import React, { useEffect, useRef, useState } from 'react';
import { ArrowUp, Keyboard, Loader2, Mic, Sparkles, Tag, X } from 'lucide-react';
import type { RespostaModoPrateleira } from '../types/vida';
import { formatarMoedaBRL } from '../lib/vidaUtils';
import { GuiaDitadoTecladoModal } from './GuiaDitadoTecladoModal';

interface BarraComandoTextoProps {
  placeholder?: string;
  exemplos?: string[];
  processando?: boolean;
  desabilitado?: boolean;
  valorExterno?: string;
  onMudarValorExterno?: (novo: string) => void;
  onEnviar: (texto: string) => Promise<void> | void;
  chaveDicaInicial?: string;
  respostaModoPrateleira?: RespostaModoPrateleira | null;
  onFecharModoPrateleira?: () => void;
}

const CHAVE_DICA_DISPENSADA = 'vida_dica_ditado_teclado_v1';

const EXEMPLOS_PADRAO = [
  'Quanto paguei no leite?',
  'Tenho arroz em casa?',
  'Comprei 2 arroz e abri 1 feijão',
  'Congelei o frango',
  'Acabou o leite',
];

export const BarraComandoTexto: React.FC<BarraComandoTextoProps> = ({
  placeholder = 'Dite ou pergunte no mercado... Ex: "Quanto paguei no azeite?", "Tenho leite em casa?" ou "Comprei 2 arroz"',
  exemplos = EXEMPLOS_PADRAO,
  processando = false,
  desabilitado = false,
  valorExterno,
  onMudarValorExterno,
  onEnviar,
  chaveDicaInicial = CHAVE_DICA_DISPENSADA,
  respostaModoPrateleira = null,
  onFecharModoPrateleira,
}) => {
  const [textoInterno, setTextoInterno] = useState('');
  const [guiaAberto, setGuiaAberto] = useState(false);
  const [mostrarDicaPrimeiroAcesso, setMostrarDicaPrimeiroAcesso] = useState(() => {
    try {
      return localStorage.getItem(chaveDicaInicial) !== '1';
    } catch {
      return false;
    }
  });

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const texto = valorExterno !== undefined ? valorExterno : textoInterno;

  const atualizarTexto = (novo: string) => {
    if (onMudarValorExterno) {
      onMudarValorExterno(novo);
    } else {
      setTextoInterno(novo);
    }
  };

  // Auto-expansão suave de 1 até 4 linhas
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const novaAltura = Math.min(108, Math.max(40, el.scrollHeight));
    el.style.height = `${novaAltura}px`;
  }, [texto]);

  const dispensarDica = () => {
    setMostrarDicaPrimeiroAcesso(false);
    try {
      localStorage.setItem(chaveDicaInicial, '1');
    } catch {}
  };

  const dispararEnvio = async () => {
    const limpo = texto.trim();
    if (!limpo || processando || desabilitado) return;
    await onEnviar(limpo);
    if (valorExterno === undefined) {
      setTextoInterno('');
    }
  };

  return (
    <div className="space-y-2.5">
      {/* Card Educativo Dispensável no 1º Acesso */}
      {mostrarDicaPrimeiroAcesso && (
        <div className="apple-glass rounded-2xl px-3.5 py-2.5 flex items-center justify-between gap-2.5 text-xs text-slate-700 animate-spring">
          <button
            type="button"
            onClick={() => setGuiaAberto(true)}
            className="flex items-center gap-2 text-left cursor-pointer"
          >
            <span className="w-7 h-7 rounded-full bg-[#34C759]/15 text-[#34C759] flex items-center justify-center shrink-0">
              <Mic className="w-3.5 h-3.5" />
            </span>
            <span>
              <strong>Novo ditado sem gravar áudio:</strong> toque no campo abaixo e use o{' '}
              <span className="underline font-semibold text-emerald-800">
                microfone do teclado do celular
              </span>
              .
            </span>
          </button>
          <button
            type="button"
            onClick={dispensarDica}
            className="p-1 text-slate-400 hover:text-slate-700 shrink-0 cursor-pointer"
            title="Ocultar dica"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Chips Rápidos de Inspiração + Botão "Como falar pelo teclado" */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
          {exemplos.map((ex) => (
            <button
              key={ex}
              type="button"
              disabled={desabilitado || processando}
              onClick={() => {
                atualizarTexto(ex);
                textareaRef.current?.focus();
              }}
              className="shrink-0 px-3 py-1 apple-glass-btn text-[11px] font-semibold text-slate-700 cursor-pointer disabled:opacity-50"
            >
              <Sparkles className="w-2.5 h-2.5 inline mr-1 text-[#34C759]" />
              {ex}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => setGuiaAberto(true)}
          className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 apple-glass-btn text-[11px] font-bold text-slate-700 cursor-pointer"
          title="Aprenda onde fica o microfone no teclado Android e iPhone"
        >
          <Keyboard className="w-3 h-3 text-[#34C759]" />
          <span>🎙️ Como falar pelo teclado</span>
        </button>
      </div>

      {/* Barra de Vidro Fosco Estilo Apple / iMessage / WhatsApp */}
      <div className="bg-white/75 backdrop-blur-xl border border-white/80 rounded-2xl shadow-sm px-3 py-2 flex items-end gap-2 transition-all focus-within:ring-2 focus-within:ring-[#34C759]/50 focus-within:bg-white/88">
        <textarea
          ref={textareaRef}
          rows={1}
          value={texto}
          disabled={desabilitado || processando}
          inputMode="text"
          enterKeyHint="send"
          autoCapitalize="sentences"
          autoCorrect="on"
          maxLength={600}
          onChange={(e) => atualizarTexto(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              dispararEnvio();
            }
          }}
          placeholder={placeholder}
          className="flex-1 bg-transparent resize-none text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none py-1.5 leading-snug max-h-28"
        />

        <button
          type="button"
          disabled={!texto.trim() || processando || desabilitado}
          onClick={dispararEnvio}
          style={{ backgroundColor: texto.trim() && !desabilitado ? '#34C759' : undefined }}
          className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 transition-all ${
            texto.trim() && !desabilitado
              ? 'text-white shadow-md shadow-[#34C759]/30 active:scale-95 cursor-pointer'
              : 'bg-slate-200/80 text-slate-400 cursor-not-allowed'
          }`}
          title="Enviar comando"
        >
          {processando ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <ArrowUp className="w-4 h-4 stroke-[2.5]" />
          )}
        </button>
      </div>

      {respostaModoPrateleira && (
        <div className="apple-glass rounded-2xl p-3.5 border border-[#34C759]/35 bg-gradient-to-r from-[#34C759]/12 via-white/80 to-white/70 space-y-2 animate-spring">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-7 h-7 rounded-xl bg-[#34C759]/18 text-[#34C759] flex items-center justify-center shrink-0">
                <Tag className="w-3.5 h-3.5" />
              </span>
              <div className="min-w-0">
                <span className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-800 block">
                  🏷️ Modo Prateleira • Consulta Instantânea
                </span>
                <p className="text-sm font-bold text-slate-900 truncate">
                  {respostaModoPrateleira.nomeExibicao}
                </p>
              </div>
            </div>
            {onFecharModoPrateleira && (
              <button
                type="button"
                onClick={onFecharModoPrateleira}
                className="p-1 rounded-full text-slate-400 hover:text-slate-700 cursor-pointer"
                title="Fechar Modo Prateleira"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
            <div className="p-2.5 rounded-xl bg-white/80 border border-white/90 space-y-0.5">
              <span className="text-[10px] font-bold uppercase text-slate-400 block">
                Saldo Atual em Casa
              </span>
              <p
                className={`font-bold ${
                  respostaModoPrateleira.estaEmFalta
                    ? 'text-rose-700'
                    : respostaModoPrateleira.temEmCasa
                    ? 'text-emerald-900'
                    : 'text-slate-600'
                }`}
              >
                {respostaModoPrateleira.saldoResumoTexto}
              </p>
            </div>

            <div className="p-2.5 rounded-xl bg-white/80 border border-white/90 space-y-0.5">
              <span className="text-[10px] font-bold uppercase text-slate-400 block">
                Histórico nas Suas Notas
              </span>
              {respostaModoPrateleira.ultimoPrecoUnitario != null ? (
                <>
                  <p className="font-bold text-slate-900">
                    Último: {formatarMoedaBRL(respostaModoPrateleira.ultimoPrecoUnitario)}
                    {respostaModoPrateleira.ultimoMercadoNome
                      ? ` • ${respostaModoPrateleira.ultimoMercadoNome}`
                      : ''}
                    {respostaModoPrateleira.ultimaDataCompra
                      ? ` (${respostaModoPrateleira.ultimaDataCompra})`
                      : ''}
                  </p>
                  {respostaModoPrateleira.menorPrecoHistorico != null && (
                    <p className="text-[11px] font-semibold text-emerald-800">
                      🏆 Menor já pago:{' '}
                      {formatarMoedaBRL(respostaModoPrateleira.menorPrecoHistorico)}
                      {respostaModoPrateleira.menorMercadoNome
                        ? ` (${respostaModoPrateleira.menorMercadoNome}${
                            respostaModoPrateleira.menorDataCompra
                              ? ` • ${respostaModoPrateleira.menorDataCompra}`
                              : ''
                          })`
                        : ''}
                    </p>
                  )}
                </>
              ) : (
                <p className="text-slate-500 font-medium">
                  Sem histórico de nota fiscal para este item ainda
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {guiaAberto && <GuiaDitadoTecladoModal onFechar={() => setGuiaAberto(false)} />}
    </div>
  );
};
