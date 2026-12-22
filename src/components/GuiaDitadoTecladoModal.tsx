import React, { useState } from 'react';
import { Keyboard, Mic, MessageCircle, Smartphone, Sparkles, X } from 'lucide-react';

interface GuiaDitadoTecladoModalProps {
  onFechar: () => void;
}

export const GuiaDitadoTecladoModal: React.FC<GuiaDitadoTecladoModalProps> = ({ onFechar }) => {
  const [sistema, setSistema] = useState<'android' | 'ios'>(() => {
    if (typeof navigator !== 'undefined' && /iPhone|iPad|iPod/i.test(navigator.userAgent)) {
      return 'ios';
    }
    return 'android';
  });

  return (
    <div
      onClick={onFechar}
      className="fixed inset-0 z-50 bg-slate-900/35 backdrop-blur-md flex items-end sm:items-center justify-center p-3 sm:p-4 overflow-y-auto"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-3xl apple-glass p-5 sm:p-6 space-y-4 animate-spring"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#34C759]/15 text-emerald-800 text-[11px] font-bold">
              <Keyboard className="w-3.5 h-3.5 text-[#34C759]" />
              DIGITAÇÃO POR VOZ NATIVA • ZERO ERROS
            </span>
            <h3 className="text-lg font-bold text-slate-900 mt-1.5">
              Como Falar pelo Teclado do Celular
            </h3>
          </div>
          <button
            type="button"
            onClick={onFechar}
            className="p-2 rounded-full apple-glass-btn text-slate-600 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Seletor Segmented Control: Android (Gboard) | iPhone (iOS) */}
        <div className="grid grid-cols-2 gap-1.5 p-1 rounded-full bg-slate-200/60 text-xs font-bold">
          <button
            type="button"
            onClick={() => setSistema('android')}
            className={`py-2 px-3 rounded-full transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
              sistema === 'android'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Smartphone className="w-3.5 h-3.5 text-[#34C759]" />
            Android (Gboard)
          </button>
          <button
            type="button"
            onClick={() => setSistema('ios')}
            className={`py-2 px-3 rounded-full transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
              sistema === 'ios'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Smartphone className="w-3.5 h-3.5 text-slate-800" />
            iPhone (iOS)
          </button>
        </div>

        {/* Ilustração Visual Limpa do Teclado */}
        <div className="p-4 rounded-2xl bg-white/75 border border-white/90 shadow-inner space-y-3">
          {sistema === 'android' ? (
            <>
              <div className="rounded-2xl bg-slate-100/95 border border-slate-200 p-3 space-y-2">
                <div className="flex items-center justify-between px-1 pb-1 border-b border-slate-200/80">
                  <span className="text-[10px] font-semibold text-slate-400">Sugestões Gboard</span>
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#34C759] text-white text-[10px] font-bold shadow-sm animate-pulse">
                    <Mic className="w-3 h-3" />
                    Toque aqui!
                  </span>
                </div>
                <div className="grid grid-cols-7 gap-1 text-[10px] font-semibold text-slate-500 text-center">
                  {['Q', 'W', 'E', 'R', 'T', 'Y', 'U'].map((k) => (
                    <span key={k} className="py-1.5 rounded-lg bg-white shadow-2xs">
                      {k}
                    </span>
                  ))}
                </div>
                <div className="h-6 rounded-lg bg-white shadow-2xs flex items-center justify-center text-[10px] text-slate-400">
                  Português (Brasil)
                </div>
              </div>

              <div className="space-y-1.5 text-xs text-slate-700 leading-relaxed">
                <p>
                  <strong>1. Onde fica:</strong> toque na barra de texto do VIDA para abrir o
                  teclado e toque no <strong>ícone de microfone no canto superior direito</strong> do
                  teclado.
                </p>
                <p>
                  <strong>2. Se não aparecer:</strong> abra{' '}
                  <span className="font-semibold text-slate-900">
                    Configurações &gt; Sistema &gt; Teclado &gt; Digitação por voz do Google
                  </span>{' '}
                  e ative.
                </p>
              </div>
            </>
          ) : (
            <>
              <div className="rounded-2xl bg-slate-100/95 border border-slate-200 p-3 space-y-2">
                <div className="grid grid-cols-7 gap-1 text-[10px] font-semibold text-slate-500 text-center">
                  {['Q', 'W', 'E', 'R', 'T', 'Y', 'U'].map((k) => (
                    <span key={k} className="py-1.5 rounded-lg bg-white shadow-2xs">
                      {k}
                    </span>
                  ))}
                </div>
                <div className="flex items-center justify-between gap-2 pt-1">
                  <span className="px-2.5 py-1 rounded-lg bg-white text-[10px] text-slate-400">
                    🌐
                  </span>
                  <div className="flex-1 h-6 rounded-lg bg-white shadow-2xs flex items-center justify-center text-[10px] text-slate-400">
                    espaço
                  </div>
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#34C759] text-white text-[10px] font-bold shadow-sm animate-pulse">
                    <Mic className="w-3 h-3" />
                    Ditado iOS
                  </span>
                </div>
              </div>

              <div className="space-y-1.5 text-xs text-slate-700 leading-relaxed">
                <p>
                  <strong>1. Onde fica:</strong> ao abrir o teclado do iPhone, toque no{' '}
                  <strong>microfone no canto inferior direito</strong> (abaixo ou ao lado da barra de
                  espaço).
                </p>
                <p>
                  <strong>2. Se não aparecer:</strong> abra{' '}
                  <span className="font-semibold text-slate-900">
                    Ajustes &gt; Geral &gt; Teclado &gt; Ativar Ditado
                  </span>
                  .
                </p>
              </div>
            </>
          )}
        </div>

        {/* Dica de Valor no Dia a Dia (WhatsApp e outros apps) */}
        <div className="p-3.5 rounded-2xl bg-[#34C759]/12 border border-[#34C759]/30 flex items-start gap-2.5 text-xs text-slate-800">
          <MessageCircle className="w-4 h-4 text-[#34C759] shrink-0 mt-0.5" />
          <p className="leading-relaxed">
            <strong>Dica para o dia a dia:</strong> esse mesmo microfone do teclado serve para enviar{' '}
            <strong>mensagens escritas falando no WhatsApp</strong>, Instagram e e-mails sem precisar
            gravar áudio!
          </p>
        </div>

        <button
          type="button"
          onClick={onFechar}
          className="w-full py-3 apple-glass-btn-primary text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
        >
          <Sparkles className="w-4 h-4" />
          Entendi, vou testar agora!
        </button>
      </div>
    </div>
  );
};
