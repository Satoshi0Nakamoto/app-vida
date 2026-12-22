import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Sun,
  Timer,
  CheckCircle2,
  X,
  Play,
  Pause,
  RotateCcw,
  Volume2,
  Square,
  ListChecks,
  Loader2,
} from 'lucide-react';
import type { Receita } from '../types/vida';
import { N8N_TTS_WEBHOOK_URL, supabase } from '../lib/supabase';
import { extrairMinutosDoPasso } from '../lib/vidaUtils';

interface ModoCozinhaModalProps {
  receita: Receita;
  autoIniciarNarracao?: boolean;
  onFechar: () => void;
  onConcluirReceita: () => void;
}

type AlvoNarracao = 'completa' | 'ingredientes' | `passo-${number}` | null;

// Mini WAV silencioso (44 bytes + 4 bytes) para desbloquear autoplay de áudio no toque em iOS Safari / Android Chrome
const WAV_DESBLOQUEIO_TOQUE =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

function base64ParaBlobUrl(b64: string, mime: string): string {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return URL.createObjectURL(new Blob([bytes], { type: mime }));
}

export const ModoCozinhaModal: React.FC<ModoCozinhaModalProps> = ({
  receita,
  autoIniciarNarracao = false,
  onFechar,
  onConcluirReceita,
}) => {
  const [passosConcluidos, setPassosConcluidos] = useState<Record<number, boolean>>({});
  const [wakeLockAtivo, setWakeLockAtivo] = useState(false);

  // Cronômetro flutuante clicável nos passos
  const [timerSegundosRestantes, setTimerSegundosRestantes] = useState<number | null>(null);
  const [timerRodando, setTimerRodando] = useState(false);
  const [timerRotulo, setTimerRotulo] = useState('');

  // Narração por Voz Real (MP3 pt-BR no servidor / n8n TTS + Fallback Web Speech)
  const [alvoNarrando, setAlvoNarrando] = useState<AlvoNarracao>(null);
  const [carregandoVoz, setCarregandoVoz] = useState(false);
  const [passoSendoLido, setPassoSendoLido] = useState<number | null>(null);
  const [velocidadeVoz, setVelocidadeVoz] = useState<0.9 | 1 | 1.15>(1);
  const [erroVoz, setErroVoz] = useState<string | null>(null);

  const sessaoNarracaoRef = useRef(0);
  const audioPlayerRef = useRef<HTMLAudioElement | null>(null);
  const blobUrlAtualRef = useRef<string | null>(null);

  const revogarBlobUrlAtual = () => {
    if (blobUrlAtualRef.current) {
      URL.revokeObjectURL(blobUrlAtualRef.current);
      blobUrlAtualRef.current = null;
    }
  };

  const obterPlayerPersistente = (): HTMLAudioElement => {
    if (!audioPlayerRef.current) {
      audioPlayerRef.current = new Audio();
      audioPlayerRef.current.preload = 'auto';
    }
    return audioPlayerRef.current;
  };

  // Desbloqueia permissão de áudio sincronamente dentro do evento de clique do usuário (iOS/Android)
  const desbloquearPlayerNoClique = () => {
    try {
      const player = obterPlayerPersistente();
      player.muted = true;
      player.src = WAV_DESBLOQUEIO_TOQUE;
      const p = player.play();
      if (p && typeof p.then === 'function') {
        p.then(() => {
          player.pause();
          player.muted = false;
        }).catch(() => {
          player.muted = false;
        });
      } else {
        player.muted = false;
      }
    } catch {}
  };

  const pararNarracao = useCallback(() => {
    sessaoNarracaoRef.current += 1;
    if (audioPlayerRef.current) {
      try {
        audioPlayerRef.current.onended = null;
        audioPlayerRef.current.onerror = null;
        audioPlayerRef.current.pause();
      } catch {}
    }
    revogarBlobUrlAtual();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {}
    }
    setCarregandoVoz(false);
    setAlvoNarrando(null);
    setPassoSendoLido(null);
  }, []);

  // Wake Lock API para manter tela ligada na bancada da cozinha + limpeza de áudio ao fechar
  useEffect(() => {
    let sentinel: any = null;
    const ativarWakeLock = async () => {
      try {
        if ('wakeLock' in navigator) {
          sentinel = await (navigator as any).wakeLock.request('screen');
          setWakeLockAtivo(true);
        }
      } catch {
        setWakeLockAtivo(false);
      }
    };
    ativarWakeLock();

    return () => {
      pararNarracao();
      if (sentinel) {
        sentinel.release().catch(() => {});
      }
    };
  }, [pararNarracao]);

  // Alerta sonoro suave Web Audio ao concluir timer
  const tocarSinoSuave = () => {
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      const ctx = new AudioCtx();
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(587.33, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.35);
      gain.gain.setValueAtTime(0.22, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 1.2);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 1.2);
    } catch {}
  };

  useEffect(() => {
    if (!timerRodando || timerSegundosRestantes === null) return;
    if (timerSegundosRestantes <= 0) {
      setTimerRodando(false);
      tocarSinoSuave();
      return;
    }
    const id = setInterval(() => {
      setTimerSegundosRestantes((s) => (s !== null && s > 0 ? s - 1 : 0));
    }, 1000);
    return () => clearInterval(id);
  }, [timerRodando, timerSegundosRestantes]);

  const passos = useMemo(() => {
    const bruto = receita.modo_preparo
      .split(/\n+/)
      .map((p) => p.replace(/^\d+[\).\-\s]+/, '').trim())
      .filter(Boolean);
    return bruto.length > 0 ? bruto : [receita.modo_preparo];
  }, [receita.modo_preparo]);

  const falarTrechoUnico = useCallback(
    async (texto: string, idSessao: number): Promise<boolean> => {
      if (sessaoNarracaoRef.current !== idSessao) return false;
      const limpo = texto.replace(/\s+/g, ' ').trim();
      if (!limpo) return true;

      setErroVoz(null);
      setCarregandoVoz(true);

      // 1. Síntese de Áudio MP3 Real PT-BR via Servidor (/api/n8n/tts) — funciona em 100% dos PCs e celulares!
      try {
        const {
          data: { session },
        } = await supabase.auth.getSession();
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (session?.access_token) {
          headers['Authorization'] = `Bearer ${session.access_token}`;
        }

        const resp = await fetch(N8N_TTS_WEBHOOK_URL, {
          method: 'POST',
          headers,
          body: JSON.stringify({ texto: limpo, velocidade: velocidadeVoz }),
        });

        if (sessaoNarracaoRef.current !== idSessao) return false;

        if (resp.ok) {
          const json = await resp.json().catch(() => null);
          if (json?.sucesso && json?.audio_base64) {
            const mime = json.mime_type || 'audio/mpeg';
            revogarBlobUrlAtual();
            const blobUrl = base64ParaBlobUrl(json.audio_base64, mime);
            blobUrlAtualRef.current = blobUrl;

            setCarregandoVoz(false);
            const tocou = await new Promise<boolean>((resolve) => {
              if (sessaoNarracaoRef.current !== idSessao) {
                resolve(false);
                return;
              }
              const player = obterPlayerPersistente();
              player.muted = false;
              player.volume = 1;
              player.src = blobUrl;
              player.playbackRate = velocidadeVoz;
              player.onended = () => resolve(true);
              player.onerror = () => resolve(false);
              player.play().catch(() => resolve(false));
            });

            if (tocou) return sessaoNarracaoRef.current === idSessao;
          }
        }
      } catch {
        // segue para fallback offline Web Speech API
      }

      setCarregandoVoz(false);
      if (sessaoNarracaoRef.current !== idSessao) return false;

      // 2. Fallback Offline: Web Speech API (somente se houver vozes instaladas no aparelho)
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        const vozes = window.speechSynthesis.getVoices() || [];
        if (vozes.length > 0) {
          return new Promise<boolean>((resolve) => {
            try {
              if (window.speechSynthesis.paused) {
                window.speechSynthesis.resume();
              }
              const utter = new SpeechSynthesisUtterance(limpo);
              utter.lang = 'pt-BR';
              utter.rate = velocidadeVoz;
              const vozPt =
                vozes.find((v) => /pt[-_]br/i.test(v.lang)) ||
                vozes.find((v) => /^pt/i.test(v.lang));
              if (vozPt) utter.voice = vozPt;
              utter.onend = () => resolve(sessaoNarracaoRef.current === idSessao);
              utter.onerror = () => resolve(false);
              window.speechSynthesis.speak(utter);
            } catch {
              resolve(false);
            }
          });
        }
      }

      setErroVoz(
        'Não foi possível reproduzir o áudio agora. Verifique o volume do aparelho e sua conexão.'
      );
      return false;
    },
    [velocidadeVoz]
  );

  const narrarPassoIndividual = async (idx: number) => {
    const chave: AlvoNarracao = `passo-${idx}`;
    if (alvoNarrando === chave) {
      pararNarracao();
      return;
    }
    pararNarracao();
    desbloquearPlayerNoClique();
    const idSessao = sessaoNarracaoRef.current;
    setAlvoNarrando(chave);
    setPassoSendoLido(idx);
    await falarTrechoUnico(`Passo ${idx + 1}. ${passos[idx]}`, idSessao);
    if (sessaoNarracaoRef.current === idSessao) {
      setAlvoNarrando(null);
      setPassoSendoLido(null);
    }
  };

  const narrarIngredientes = async () => {
    if (alvoNarrando === 'ingredientes') {
      pararNarracao();
      return;
    }
    pararNarracao();
    desbloquearPlayerNoClique();
    const idSessao = sessaoNarracaoRef.current;
    setAlvoNarrando('ingredientes');
    const lista = (receita.ingredientes || [])
      .map((i) => `${i.quantidade} ${i.unidade_medida} de ${i.nome_ingrediente}`)
      .join(', ');
    const texto = lista
      ? `Ingredientes para ${receita.nome}: ${lista}.`
      : `Receita ${receita.nome}. Confira o modo de preparo abaixo.`;
    await falarTrechoUnico(texto, idSessao);
    if (sessaoNarracaoRef.current === idSessao) {
      setAlvoNarrando(null);
    }
  };

  const narrarReceitaCompleta = useCallback(async () => {
    if (alvoNarrando === 'completa') {
      pararNarracao();
      return;
    }
    pararNarracao();
    desbloquearPlayerNoClique();
    const idSessao = sessaoNarracaoRef.current;
    setAlvoNarrando('completa');

    const listaIng = (receita.ingredientes || [])
      .map((i) => `${i.quantidade} ${i.unidade_medida} de ${i.nome_ingrediente}`)
      .join(', ');
    const abertura = listaIng
      ? `${receita.nome}. Tempo estimado de ${receita.tempo_minutos} minutos, rende ${receita.rendimento_porcoes} porções. Ingredientes: ${listaIng}.`
      : `${receita.nome}. Tempo estimado de ${receita.tempo_minutos} minutos.`;

    const okIntro = await falarTrechoUnico(abertura, idSessao);
    if (!okIntro || sessaoNarracaoRef.current !== idSessao) return;

    for (let i = 0; i < passos.length; i++) {
      if (sessaoNarracaoRef.current !== idSessao) return;
      setPassoSendoLido(i);
      const okPasso = await falarTrechoUnico(`Passo ${i + 1}. ${passos[i]}`, idSessao);
      if (!okPasso || sessaoNarracaoRef.current !== idSessao) return;
    }

    if (sessaoNarracaoRef.current === idSessao) {
      setAlvoNarrando(null);
      setPassoSendoLido(null);
    }
  }, [alvoNarrando, falarTrechoUnico, pararNarracao, passos, receita]);

  useEffect(() => {
    if (autoIniciarNarracao) {
      narrarReceitaCompleta();
    }
  }, [autoIniciarNarracao]);

  const formatarTempo = (seg: number) => {
    const m = Math.floor(seg / 60);
    const s = seg % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const iniciarTimerPasso = (minutos: number, idx: number) => {
    setTimerRotulo(`Passo ${idx + 1} (${minutos} min)`);
    setTimerSegundosRestantes(minutos * 60);
    setTimerRodando(true);
  };

  const alternarVelocidade = () => {
    setVelocidadeVoz((v) => (v === 1 ? 1.15 : v === 1.15 ? 0.9 : 1));
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#F4F7F5]/95 backdrop-blur-xl overflow-y-auto">
      <div className="max-w-2xl mx-auto px-4 py-6 pb-28 space-y-5">
        {/* Topo Modo Mãos Ocupadas */}
        <div className="flex items-center justify-between gap-3">
          <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-emerald-100 text-emerald-800 text-xs font-bold">
            <Sun className="w-4 h-4 text-emerald-600" />
            {wakeLockAtivo
              ? 'Modo Mãos Ocupadas • Tela Sempre Acesa'
              : 'Modo Cozinha Focado • Letras Amplas'}
          </div>
          <button
            type="button"
            onClick={() => {
              pararNarracao();
              onFechar();
            }}
            className="p-2.5 rounded-2xl bg-white border border-slate-200 text-slate-700 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div>
          <h2 className="text-2xl sm:text-3xl font-bold text-slate-900 leading-tight">
            {receita.nome}
          </h2>
          <p className="text-sm text-slate-500 mt-1">
            ⏱️ {receita.tempo_minutos} min • 🍽️ {receita.rendimento_porcoes} porções • Toque em cada
            passo para concluir ou ouvir
          </p>
        </div>

        {/* Barra Clean de Narração por Voz MP3 PT-BR Zero-Tokens */}
        <div className="glass-card rounded-3xl p-4 border border-emerald-200/90 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={narrarReceitaCompleta}
                className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-2xl text-xs font-bold shadow-sm transition-all cursor-pointer ${
                  alvoNarrando === 'completa'
                    ? 'bg-rose-600 hover:bg-rose-700 text-white'
                    : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                }`}
              >
                {alvoNarrando === 'completa' && carregandoVoz ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Carregando voz...
                  </>
                ) : alvoNarrando === 'completa' ? (
                  <>
                    <Square className="w-3.5 h-3.5 fill-current" />
                    Parar Narração
                  </>
                ) : (
                  <>
                    <Volume2 className="w-4 h-4" />
                    Ouvir Receita Completa
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={narrarIngredientes}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-2xl border text-xs font-bold transition-all cursor-pointer ${
                  alvoNarrando === 'ingredientes'
                    ? 'bg-rose-50 border-rose-300 text-rose-700'
                    : 'bg-white hover:bg-emerald-50 border-slate-200 text-slate-700'
                }`}
              >
                {alvoNarrando === 'ingredientes' && carregandoVoz ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Preparando...
                  </>
                ) : alvoNarrando === 'ingredientes' ? (
                  <>
                    <Square className="w-3 h-3 fill-current" />
                    Parar Ingredientes
                  </>
                ) : (
                  <>
                    <ListChecks className="w-4 h-4 text-emerald-600" />
                    Ouvir Ingredientes
                  </>
                )}
              </button>
            </div>

            <div className="flex items-center gap-2">
              <span className="px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-[10px] font-bold text-emerald-800">
                🔊 Áudio PT-BR • 0 Tokens
              </span>
              <button
                type="button"
                onClick={alternarVelocidade}
                title="Alternar velocidade da narração"
                className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold tabular-nums cursor-pointer"
              >
                {velocidadeVoz}x
              </button>
            </div>
          </div>

            {erroVoz && (
            <p className="text-xs text-rose-700 font-medium">{erroVoz}</p>
          )}

          <div className="pt-1 border-t border-slate-200/60 flex items-center justify-end">
            <button
              type="button"
              onClick={() => {
                pararNarracao();
                onConcluirReceita();
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 apple-glass-btn-primary text-xs font-bold cursor-pointer"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              ✅ Concluir Receita e Atualizar Despensa
            </button>
          </div>
        </div>

        {/* Cronômetro Flutuante Ativo */}
        {timerSegundosRestantes !== null && (
          <div className="glass-card rounded-3xl p-4 border-emerald-300 flex items-center justify-between gap-3 sticky top-3 z-20">
            <div className="flex items-center gap-3">
              <div className="p-2.5 rounded-2xl bg-emerald-500 text-white">
                <Timer className="w-5 h-5" />
              </div>
              <div>
                <p className="text-xs font-semibold text-slate-500">{timerRotulo}</p>
                <p className="text-2xl font-bold tabular-nums text-slate-900">
                  {timerSegundosRestantes === 0
                    ? '🔔 Tempo concluído!'
                    : formatarTempo(timerSegundosRestantes)}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setTimerRodando((r) => !r)}
                className="p-2.5 rounded-2xl bg-emerald-100 text-emerald-800 hover:bg-emerald-200 cursor-pointer"
              >
                {timerRodando ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
              </button>
              <button
                type="button"
                onClick={() => {
                  setTimerRodando(false);
                  setTimerSegundosRestantes(null);
                }}
                className="p-2.5 rounded-2xl bg-slate-100 text-slate-600 hover:bg-slate-200 cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* Ingredientes Rápidos */}
        <div className="glass-card rounded-3xl p-5 space-y-2.5">
          <h3 className="text-sm font-bold uppercase tracking-wider text-slate-500">
            Ingredientes na Bancada
          </h3>
          <div className="flex flex-wrap gap-2">
            {(receita.ingredientes || []).map((ing) => (
              <span
                key={ing.id}
                className="px-3.5 py-2 rounded-2xl bg-white border border-slate-200/80 text-sm font-semibold text-slate-800"
              >
                {ing.nome_ingrediente}:{' '}
                <strong className="text-emerald-700">
                  {ing.quantidade} {ing.unidade_medida}
                </strong>
              </span>
            ))}
          </div>
        </div>

        {/* Passos com Letras Grandes, Narração Individual & Pílula de Timer Embutida */}
        <div className="space-y-3.5">
          {passos.map((passo, idx) => {
            const marcado = Boolean(passosConcluidos[idx]);
            const lendoEstePasso = passoSendoLido === idx;
            const minutosDetectados = extrairMinutosDoPasso(passo);

            return (
              <div
                key={idx}
                onClick={() =>
                  setPassosConcluidos((prev) => ({ ...prev, [idx]: !prev[idx] }))
                }
                className={`p-5 rounded-3xl border transition-all cursor-pointer select-none ${
                  lendoEstePasso
                    ? 'bg-emerald-50/95 border-emerald-400 ring-2 ring-emerald-300 shadow-md'
                    : marcado
                    ? 'bg-emerald-50/80 border-emerald-300 opacity-75'
                    : 'glass-card hover:border-emerald-300'
                }`}
              >
                <div className="flex items-start gap-4">
                  <div
                    className={`w-9 h-9 rounded-2xl flex items-center justify-center font-bold text-base shrink-0 mt-0.5 transition-all ${
                      lendoEstePasso
                        ? 'bg-emerald-600 text-white scale-105'
                        : marcado
                        ? 'bg-emerald-500 text-white scale-105'
                        : 'bg-slate-200/80 text-slate-700'
                    }`}
                  >
                    {marcado ? '✓' : idx + 1}
                  </div>
                  <div className="space-y-3 flex-1">
                    <p
                      className={`text-lg sm:text-xl leading-relaxed font-medium ${
                        marcado ? 'line-through text-slate-500' : 'text-slate-900'
                      }`}
                    >
                      {passo}
                    </p>

                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="flex flex-wrap items-center gap-2"
                    >
                      <button
                        type="button"
                        onClick={() => narrarPassoIndividual(idx)}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold transition-all cursor-pointer ${
                          alvoNarrando === `passo-${idx}` || lendoEstePasso
                            ? 'bg-rose-100 hover:bg-rose-200 text-rose-800 border border-rose-200'
                            : 'bg-white/90 hover:bg-emerald-50 text-slate-700 border border-slate-200'
                        }`}
                      >
                        {alvoNarrando === `passo-${idx}` && carregandoVoz ? (
                          <>
                            <Loader2 className="w-3 h-3 animate-spin" />
                            Ouvindo...
                          </>
                        ) : alvoNarrando === `passo-${idx}` ? (
                          <>
                            <Square className="w-3 h-3 fill-current" />
                            Parar voz
                          </>
                        ) : (
                          <>
                            <Volume2 className="w-3.5 h-3.5 text-emerald-600" />
                            Ouvir passo
                          </>
                        )}
                      </button>

                      {minutosDetectados && (
                        <button
                          type="button"
                          onClick={() => iniciarTimerPasso(minutosDetectados, idx)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-emerald-100 hover:bg-emerald-200 text-emerald-900 text-xs font-bold shadow-2xs cursor-pointer"
                        >
                          <Timer className="w-3.5 h-3.5 text-emerald-700" />
                          ⏱️ Iniciar Timer {String(minutosDetectados).padStart(2, '0')}:00
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => {
            pararNarracao();
            onConcluirReceita();
          }}
          className="w-full py-4 apple-glass-btn-primary font-bold text-base flex items-center justify-center gap-2.5 cursor-pointer"
        >
          <CheckCircle2 className="w-5 h-5" />
          ✅ Concluir Receita e Atualizar Despensa
        </button>
      </div>
    </div>
  );
};
