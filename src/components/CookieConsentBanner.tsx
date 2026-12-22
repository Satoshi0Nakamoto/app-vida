import React, { useEffect, useState } from 'react';
import { Cookie, ShieldCheck, SlidersHorizontal } from 'lucide-react';
import {
  lerPreferenciasCookies,
  salvarPreferenciasCookies,
} from '../lib/security';
import type { PaginaLegalTipo } from './PaginasLegaisModal';

interface CookieConsentBannerProps {
  onAbrirPaginaLegal: (aba: PaginaLegalTipo) => void;
}

export const CookieConsentBanner: React.FC<CookieConsentBannerProps> = ({
  onAbrirPaginaLegal,
}) => {
  const [visivel, setVisivel] = useState(false);

  useEffect(() => {
    const salvo = lerPreferenciasCookies();
    if (!salvo) {
      setVisivel(true);
    }
  }, []);

  if (!visivel) return null;

  const aceitarApenasEssenciais = () => {
    salvarPreferenciasCookies({ analiticos: false, funcionalidadesExtras: true });
    setVisivel(false);
  };

  const aceitarTodos = () => {
    salvarPreferenciasCookies({ analiticos: true, funcionalidadesExtras: true });
    setVisivel(false);
  };

  return (
    <div className="fixed bottom-20 sm:bottom-5 inset-x-0 z-50 px-3 sm:px-4 pointer-events-none">
      <div className="max-w-2xl mx-auto glass-card rounded-3xl p-4 sm:p-5 border border-emerald-200/90 shadow-xl pointer-events-auto space-y-3 animate-spring">
        <div className="flex items-start gap-3">
          <div className="p-2.5 rounded-2xl bg-emerald-100 text-emerald-800 shrink-0">
            <Cookie className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <div className="flex items-center gap-1.5">
              <h3 className="text-xs sm:text-sm font-bold text-slate-900">
                Transparência de Cookies e Armazenamento Local (LGPD / ANPD)
              </h3>
              <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
            </div>
            <p className="text-[11px] sm:text-xs text-slate-600 leading-relaxed">
              Usamos armazenamento local estritamente necessário para manter sua sessão segura
              (OAuth PKCE) e proteger sua conta contra fraudes. Cookies analíticos opcionais ficam{' '}
              <strong>desativados por padrão</strong> e só são ligados se você autorizar. Veja nossa{' '}
              <button
                type="button"
                onClick={() => onAbrirPaginaLegal('privacidade')}
                className="text-emerald-700 font-bold underline cursor-pointer"
              >
                Política de Privacidade
              </button>{' '}
              e{' '}
              <button
                type="button"
                onClick={() => onAbrirPaginaLegal('cookies')}
                className="text-emerald-700 font-bold underline cursor-pointer"
              >
                Política de Cookies
              </button>
              .
            </p>
          </div>
        </div>

        {/* Padrão ANPD: botões "Apenas Essenciais" e "Aceitar Todos" com mesmo peso visual e fácil acesso */}
        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={() => onAbrirPaginaLegal('cookies')}
            className="px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-emerald-600" />
            Configurar
          </button>
          <button
            type="button"
            onClick={aceitarApenasEssenciais}
            className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
          >
            Apenas Essenciais
          </button>
          <button
            type="button"
            onClick={aceitarTodos}
            className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
          >
            Aceitar Todos
          </button>
        </div>
      </div>
    </div>
  );
};
