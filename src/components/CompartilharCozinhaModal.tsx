import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Eye,
  Link2,
  Loader2,
  Mail,
  MessageCircle,
  Pencil,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { mensagemErroSegura, sanitizarTextoCurto } from '../lib/security';
import type {
  CozinhaAtividade,
  CozinhaConvite,
  CozinhaMembro,
  CozinhaResumo,
  PapelCozinha,
} from '../types/vida';

interface CompartilharCozinhaModalProps {
  cozinha: CozinhaResumo;
  modoDemo: boolean;
  atividadesRecentes: CozinhaAtividade[];
  onFechar: () => void;
  onRenomearCozinha?: (novoNome: string) => Promise<void>;
}

export const CompartilharCozinhaModal: React.FC<CompartilharCozinhaModalProps> = ({
  cozinha,
  modoDemo,
  atividadesRecentes,
  onFechar,
  onRenomearCozinha,
}) => {
  const ehDono = cozinha.papel === 'dono';

  const [membros, setMembros] = useState<CozinhaMembro[]>([]);
  const [conviteLink, setConviteLink] = useState<CozinhaConvite>({
    token: 'demo-casa-familia-link',
    cozinha_id: cozinha.id,
    papel: 'visualizador',
    ativo: true,
  });
  const [nomeCozinhaInput, setNomeCozinhaInput] = useState(cozinha.nome);
  const [emailInput, setEmailInput] = useState('');
  const [papelEmail, setPapelEmail] = useState<'editor' | 'visualizador'>('editor');
  const [carregando, setCarregando] = useState(!modoDemo);
  const [salvandoConvite, setSalvandoConvite] = useState(false);
  const [copiado, setCopiado] = useState(false);
  const [feedback, setFeedback] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(null);

  const carregarAcesso = useCallback(async () => {
    if (modoDemo) {
      setMembros([
        {
          id: 'demo-m-1',
          cozinha_id: cozinha.id,
          user_id: cozinha.owner_id,
          email_convidado: 'kelvin@appvida.com',
          nome_membro: 'Você (Dono)',
          papel: 'dono',
          status: 'ativo',
        },
      ]);
      setCarregando(false);
      return;
    }

    setCarregando(true);
    try {
      const [{ data: memDb }, { data: convDb }] = await Promise.all([
        supabase
          .from('cozinha_membros')
          .select('*')
          .eq('cozinha_id', cozinha.id)
          .order('created_at', { ascending: true }),
        supabase
          .from('cozinha_convites')
          .select('*')
          .eq('cozinha_id', cozinha.id)
          .maybeSingle(),
      ]);

      if (memDb) setMembros(memDb as CozinhaMembro[]);
      if (convDb) {
        setConviteLink(convDb as CozinhaConvite);
      } else if (ehDono) {
        const { data: novoConv } = await supabase
          .from('cozinha_convites')
          .insert({ cozinha_id: cozinha.id, papel: 'visualizador', ativo: true })
          .select('*')
          .maybeSingle();
        if (novoConv) setConviteLink(novoConv as CozinhaConvite);
      }
    } finally {
      setCarregando(false);
    }
  }, [cozinha.id, cozinha.owner_id, ehDono, modoDemo]);

  useEffect(() => {
    carregarAcesso();
  }, [carregarAcesso]);

  const urlConviteCompleta = `${window.location.origin}/?convite_cozinha=${encodeURIComponent(
    conviteLink.token
  )}`;

  const handleConvidarPorEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    const emailLimpo = emailInput.trim().toLowerCase();
    if (!emailLimpo || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(emailLimpo)) {
      setFeedback({ tipo: 'erro', texto: 'Digite um e-mail válido para convidar.' });
      return;
    }

    if (modoDemo) {
      setMembros((prev) => [
        ...prev,
        {
          id: `demo-m-${Date.now()}`,
          cozinha_id: cozinha.id,
          user_id: null,
          email_convidado: emailLimpo,
          nome_membro: emailLimpo.split('@')[0],
          papel: papelEmail,
          status: 'pendente',
        },
      ]);
      setEmailInput('');
      setFeedback({
        tipo: 'ok',
        texto: `Convite registrado na Demo (${papelEmail === 'editor' ? 'Pode editar' : 'Pode ver'}). Entre na conta Google para sincronizar na nuvem!`,
      });
      return;
    }

    setSalvandoConvite(true);
    setFeedback(null);
    try {
      const { data, error } = await supabase
        .from('cozinha_membros')
        .insert({
          cozinha_id: cozinha.id,
          email_convidado: emailLimpo,
          nome_membro: sanitizarTextoCurto(emailLimpo.split('@')[0], 50),
          papel: papelEmail,
          status: 'pendente',
        })
        .select('*')
        .single();

      if (error) throw error;
      if (data) setMembros((prev) => [...prev, data as CozinhaMembro]);
      setEmailInput('');
      setFeedback({
        tipo: 'ok',
        texto: `${emailLimpo} adicionado (${papelEmail === 'editor' ? 'Pode editar' : 'Pode ver'}). Assim que entrar com este e-mail, a despensa abre automaticamente!`,
      });
    } catch (err) {
      setFeedback({
        tipo: 'erro',
        texto: mensagemErroSegura(err, 'Este e-mail já possui convite nesta cozinha.'),
      });
    } finally {
      setSalvandoConvite(false);
    }
  };

  const handleAlterarPapelMembro = async (membro: CozinhaMembro, novoPapel: PapelCozinha) => {
    if (!ehDono || membro.papel === 'dono') return;
    setMembros((prev) =>
      prev.map((m) => (m.id === membro.id ? { ...m, papel: novoPapel } : m))
    );
    if (!modoDemo) {
      await supabase
        .from('cozinha_membros')
        .update({ papel: novoPapel })
        .eq('id', membro.id)
        .eq('cozinha_id', cozinha.id);
    }
  };

  const handleRemoverMembro = async (membro: CozinhaMembro) => {
    if (!ehDono || membro.papel === 'dono') return;
    setMembros((prev) => prev.filter((m) => m.id !== membro.id));
    if (!modoDemo) {
      await supabase
        .from('cozinha_membros')
        .delete()
        .eq('id', membro.id)
        .eq('cozinha_id', cozinha.id);
    }
  };

  const handleAlterarPermissaoLink = async (modoLink: 'visualizador' | 'editor' | 'desativado') => {
    if (!ehDono) return;
    const novoAtivo = modoLink !== 'desativado';
    const novoPapel = modoLink === 'editor' ? 'editor' : 'visualizador';

    setConviteLink((prev) => ({
      ...prev,
      ativo: novoAtivo,
      papel: modoLink === 'desativado' ? prev.papel : novoPapel,
    }));

    if (!modoDemo) {
      await supabase
        .from('cozinha_convites')
        .update({
          ativo: novoAtivo,
          ...(modoLink !== 'desativado' ? { papel: novoPapel } : {}),
        })
        .eq('cozinha_id', cozinha.id);
    }
  };

  const handleCopiarLink = async () => {
    await navigator.clipboard.writeText(urlConviteCompleta);
    setCopiado(true);
    setTimeout(() => setCopiado(false), 2400);
  };

  const handleEnviarWhatsApp = () => {
    const rotuloPerm = conviteLink.papel === 'editor' ? 'pode editar' : 'pode visualizar';
    const msg = `🏠 Entre na nossa despensa compartilhada *${cozinha.nome}* no App VIDA (${rotuloPerm} em tempo real):\n${urlConviteCompleta}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, '_blank', 'noopener,noreferrer');
  };

  return (
    <div
      onClick={onFechar}
      className="fixed inset-0 z-50 bg-slate-900/35 backdrop-blur-md flex items-end sm:items-center justify-center p-3 sm:p-4 overflow-y-auto"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg max-h-[92vh] overflow-y-auto rounded-3xl apple-glass p-5 sm:p-6 space-y-5 animate-spring"
      >
        {/* Cabeçalho Estilo Google Drive + Apple Glass */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-[#34C759]/18 text-[#34C759] flex items-center justify-center shrink-0">
              <Users className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-lg font-bold text-slate-900">
                Compartilhar &ldquo;{cozinha.nome}&rdquo;
              </h3>
              <p className="text-xs text-slate-600">
                Despensa, aba Em Falta e gastos sincronizados em tempo real.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onFechar}
            className="p-2 rounded-full apple-glass-btn text-slate-600 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Nome da Cozinha (editável pelo dono) */}
        {ehDono && onRenomearCozinha && (
          <div className="flex items-center gap-2">
            <input
              type="text"
              maxLength={60}
              value={nomeCozinhaInput}
              onChange={(e) => setNomeCozinhaInput(e.target.value)}
              placeholder="Nome da cozinha (ex: Casa da Família)"
              className="flex-1 px-3.5 py-2 rounded-2xl bg-white/75 border border-white/85 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-[#34C759]/45"
            />
            {nomeCozinhaInput.trim() && nomeCozinhaInput.trim() !== cozinha.nome && (
              <button
                type="button"
                onClick={async () => {
                  await onRenomearCozinha(nomeCozinhaInput.trim());
                  setFeedback({ tipo: 'ok', texto: 'Nome da cozinha atualizado!' });
                }}
                className="px-3.5 py-2 apple-glass-btn-primary text-xs font-bold cursor-pointer"
              >
                Salvar nome
              </button>
            )}
          </div>
        )}

        {/* 1. Convidar Morador por E-mail (Pode editar | Pode ver) */}
        {ehDono && (
          <form onSubmit={handleConvidarPorEmail} className="space-y-2">
            <label className="block text-xs font-bold text-slate-700">
              Adicionar pessoas por e-mail
            </label>
            <div className="flex flex-col sm:flex-row gap-2">
              <div className="relative flex-1">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="email"
                  value={emailInput}
                  onChange={(e) => setEmailInput(e.target.value)}
                  placeholder="email@familia.com"
                  className="w-full pl-9 pr-3 py-2 rounded-2xl bg-white/80 border border-white/90 text-xs focus:outline-none focus:ring-2 focus:ring-[#34C759]/50"
                />
              </div>

              <select
                value={papelEmail}
                onChange={(e) => setPapelEmail(e.target.value as 'editor' | 'visualizador')}
                className="px-3 py-2 rounded-2xl bg-white/80 border border-white/90 text-xs font-semibold text-slate-800"
              >
                <option value="editor">✏️ Pode editar</option>
                <option value="visualizador">👁️ Pode ver</option>
              </select>

              <button
                type="submit"
                disabled={salvandoConvite}
                className="px-4 py-2 apple-glass-btn-primary text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                {salvandoConvite ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <UserPlus className="w-3.5 h-3.5" />
                )}
                Convidar
              </button>
            </div>
          </form>
        )}

        {feedback && (
          <div
            className={`p-3 rounded-2xl text-xs font-semibold ${
              feedback.tipo === 'ok'
                ? 'bg-[#34C759]/15 text-emerald-900 border border-[#34C759]/30'
                : 'bg-rose-50/90 text-rose-800 border border-rose-200'
            }`}
          >
            {feedback.texto}
          </div>
        )}

        {/* 2. Lista de Pessoas com Acesso (Estilo Google Drive) */}
        <div className="space-y-2">
          <h4 className="text-xs font-bold text-slate-700">Pessoas com acesso</h4>
          {carregando ? (
            <div className="p-4 rounded-2xl bg-white/60 text-center text-xs text-slate-500">
              Carregando moradores...
            </div>
          ) : (
            <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
              {membros.map((m) => (
                <div
                  key={m.id}
                  className="p-3 rounded-2xl bg-white/70 border border-white/85 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-slate-900 truncate">
                      {m.nome_membro || m.email_convidado || 'Morador'}
                      {m.status === 'pendente' && (
                        <span className="ml-1.5 px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-semibold">
                          Pendente
                        </span>
                      )}
                    </p>
                    {m.email_convidado && (
                      <p className="text-[11px] text-slate-500 truncate">{m.email_convidado}</p>
                    )}
                  </div>

                  {m.papel === 'dono' ? (
                    <span className="px-2.5 py-1 rounded-full bg-slate-200/70 text-slate-700 text-[11px] font-bold shrink-0">
                      Proprietário
                    </span>
                  ) : ehDono ? (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <select
                        value={m.papel}
                        onChange={(e) =>
                          handleAlterarPapelMembro(m, e.target.value as PapelCozinha)
                        }
                        className="px-2.5 py-1 rounded-xl bg-white border border-slate-200 text-[11px] font-semibold text-slate-800"
                      >
                        <option value="editor">Pode editar</option>
                        <option value="visualizador">Pode ver</option>
                      </select>
                      <button
                        type="button"
                        onClick={() => handleRemoverMembro(m)}
                        className="p-1.5 rounded-full hover:bg-rose-50 text-slate-400 hover:text-rose-600 cursor-pointer"
                        title="Remover acesso"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <span className="px-2.5 py-1 rounded-full bg-white/80 text-slate-600 text-[11px] font-semibold inline-flex items-center gap-1 shrink-0">
                      {m.papel === 'editor' ? (
                        <>
                          <Pencil className="w-3 h-3 text-[#34C759]" /> Pode editar
                        </>
                      ) : (
                        <>
                          <Eye className="w-3 h-3 text-slate-500" /> Pode ver
                        </>
                      )}
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* 3. Acesso Geral por Link Rápido (Copiar Link + WhatsApp) */}
        <div className="p-4 rounded-2xl bg-white/70 border border-white/85 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-700 shrink-0">
                <Link2 className="w-4 h-4" />
              </div>
              <div>
                <p className="text-xs font-bold text-slate-900">Qualquer pessoa com o link</p>
                <p className="text-[11px] text-slate-500">
                  {conviteLink.ativo
                    ? conviteLink.papel === 'editor'
                      ? 'Pode editar estoque, lista Em Falta e notas'
                      : 'Pode apenas visualizar a despensa (somente leitura)'
                    : 'Link de convite desativado'}
                </p>
              </div>
            </div>

            {ehDono && (
              <select
                value={!conviteLink.ativo ? 'desativado' : conviteLink.papel}
                onChange={(e) => handleAlterarPermissaoLink(e.target.value as any)}
                className="px-3 py-1.5 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-800"
              >
                <option value="visualizador">👁️ Pode ver</option>
                <option value="editor">✏️ Pode editar</option>
                <option value="desativado">🔒 Desativado</option>
              </select>
            )}
          </div>

          {conviteLink.ativo && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                onClick={handleCopiarLink}
                className="py-2.5 px-3.5 apple-glass-btn text-xs font-bold text-slate-800 inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {copiado ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-[#34C759]" />
                    Link copiado!
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5 text-slate-700" />
                    Copiar Link
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={handleEnviarWhatsApp}
                className="py-2.5 px-3.5 apple-glass-btn-primary text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                Enviar no WhatsApp
              </button>
            </div>
          )}
        </div>

        {/* Feed em Tempo Real dos Moradores */}
        {atividadesRecentes.length > 0 && (
          <div className="space-y-1.5">
            <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Atividade ao vivo na cozinha
            </h4>
            <div className="space-y-1 max-h-32 overflow-y-auto pr-1">
              {atividadesRecentes.slice(0, 6).map((at) => (
                <div
                  key={at.id}
                  className="px-3 py-2 rounded-xl bg-white/60 border border-white/80 text-[11px] text-slate-700 flex items-center justify-between gap-2"
                >
                  <span className="truncate">⚡ {at.resumo}</span>
                  <span className="text-[10px] text-slate-400 shrink-0">
                    {new Date(at.created_at).toLocaleTimeString('pt-BR', {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
