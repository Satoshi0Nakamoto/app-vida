import React, { useRef, useState } from 'react';
import {
  Send,
  Crown,
  Users,
  Gift,
  LogOut,
  CheckCircle2,
  Cpu,
  Bell,
  Copy,
  ShieldCheck,
  Camera,
  KeyRound,
  AlertTriangle,
  Pencil,
  FileText,
  Cookie,
  Trash2,
  Lock,
} from 'lucide-react';
import { supabase, TELEGRAM_BOT_USERNAME } from '../lib/supabase';
import type { PaginaLegalTipo } from './PaginasLegaisModal';
import {
  contemPayloadMalicioso,
  mensagemErroSegura,
  obterAvatarUrlSegura,
  sanitizarTextoCurto,
  sanitizarUsernameTelegram,
  validarERecodificarFotoReal,
  validarSenhaForteAntiVazamento,
} from '../lib/security';
import {
  avaliarStatusAssinaturaTrial,
  DURACAO_TRIAL_PRO_DIAS,
} from '../lib/vidaUtils';
import type { PerfilUsuario } from '../types/vida';

interface PerfilAssinaturaTabProps {
  perfil: PerfilUsuario;
  modoDemo: boolean;
  onAtualizarPerfil: (parcial: Partial<PerfilUsuario>) => Promise<void>;
  onAbrirPaywall: () => void;
  onAbrirPaginaLegal: (aba: PaginaLegalTipo) => void;
  onSair: () => Promise<void>;
}

const OPCOES_RESTRICOES = [
  'Sem Lactose',
  'Sem Glúten',
  'Vegetariano',
  'Vegano',
  'Sem Açúcar',
  'Low Carb',
];

export const PerfilAssinaturaTab: React.FC<PerfilAssinaturaTabProps> = ({
  perfil,
  modoDemo,
  onAtualizarPerfil,
  onAbrirPaywall,
  onAbrirPaginaLegal,
  onSair,
}) => {
  const [botUsername, setBotUsername] = useState(TELEGRAM_BOT_USERNAME);
  const [codigoFamiliaInput, setCodigoFamiliaInput] = useState(
    perfil.casa_compartilhada_codigo || ''
  );
  const [copiadoIndique, setCopiadoIndique] = useState(false);

  // Edição segura de Nome (Anti-XSS) + Upload verificado de Foto Real (Magic Bytes)
  const [editandoNome, setEditandoNome] = useState(false);
  const [nomeInput, setNomeInput] = useState(perfil.nome);
  const [enviandoFoto, setEnviandoFoto] = useState(false);
  const [revogandoSessoes, setRevogandoSessoes] = useState(false);
  const [novaSenhaInput, setNovaSenhaInput] = useState('');
  const [salvandoNovaSenha, setSalvandoNovaSenha] = useState(false);
  const [avisoSeguranca, setAvisoSeguranca] = useState<{
    tipo: 'ok' | 'erro';
    texto: string;
  } | null>(null);
  const inputFotoRef = useRef<HTMLInputElement | null>(null);

  const statusAssinatura = avaliarStatusAssinaturaTrial(perfil);
  const pctRestanteTrial = Math.min(
    100,
    Math.max(
      4,
      Math.round((statusAssinatura.diasRestantesTrial / DURACAO_TRIAL_PRO_DIAS) * 100)
    )
  );

  // NUNCA expõe perfil.id (UUID real) na URL do Telegram — usa token secreto rotativo!
  const tokenTelegramSeguro = perfil.telegram_link_token || 'CONECTE_SUA_CONTA_REAL';
  const botLimpo = sanitizarUsernameTelegram(botUsername);
  const linkMagicoTelegram = `https://t.me/${botLimpo}?start=${encodeURIComponent(
    tokenTelegramSeguro
  )}`;

  const avatarSeguro = obterAvatarUrlSegura(perfil.avatar_url);

  const alternarRestricao = async (item: string) => {
    const atual = perfil.restricoes_alimentares || [];
    const novaLista = atual.includes(item)
      ? atual.filter((r) => r !== item)
      : [...atual, item];
    await onAtualizarPerfil({ restricoes_alimentares: novaLista });
  };

  const handleSalvarNomeSeguro = async (e: React.FormEvent) => {
    e.preventDefault();
    setAvisoSeguranca(null);

    if (contemPayloadMalicioso(nomeInput)) {
      setAvisoSeguranca({
        tipo: 'erro',
        texto:
          'Bloqueado pelo escudo anti-XSS: scripts (<script>), eventos HTML ou códigos não são permitidos no nome!',
      });
      return;
    }

    const nomeLimpo = sanitizarTextoCurto(nomeInput, 60);
    if (!nomeLimpo) {
      setAvisoSeguranca({ tipo: 'erro', texto: 'Informe um nome válido.' });
      return;
    }

    try {
      await onAtualizarPerfil({ nome: nomeLimpo });
      setNomeInput(nomeLimpo);
      setEditandoNome(false);
      setAvisoSeguranca({ tipo: 'ok', texto: 'Nome atualizado com validação anti-XSS!' });
    } catch (err) {
      setAvisoSeguranca({ tipo: 'erro', texto: mensagemErroSegura(err) });
    }
  };

  const handleSelecionarFoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const arquivo = e.target.files?.[0];
    e.target.value = '';
    if (!arquivo) return;

    setAvisoSeguranca(null);
    setEnviandoFoto(true);

    try {
      // 1. Verifica Magic Bytes reais + bloqueia .svg/.exe/.html/.js + recodifica pixels em Canvas limpo
      const { blobLimpo, mimeType, extensao } = await validarERecodificarFotoReal(arquivo);

      if (modoDemo) {
        setAvisoSeguranca({
          tipo: 'ok',
          texto:
            'Foto verificada (assinatura binária real confirmada e metadados removidos)! Faça login real para salvar no Supabase Storage.',
        });
        return;
      }

      const caminho = `${perfil.id}/avatar-${Date.now()}.${extensao}`;
      const { error: upErr } = await supabase.storage.from('avatars').upload(caminho, blobLimpo, {
        contentType: mimeType,
        upsert: true,
      });

      if (upErr) throw upErr;

      const { data: pub } = supabase.storage.from('avatars').getPublicUrl(caminho);
      if (pub?.publicUrl) {
        await onAtualizarPerfil({ avatar_url: pub.publicUrl });
        setAvisoSeguranca({
          tipo: 'ok',
          texto: 'Foto de perfil verificada, limpa de scripts/metadados e salva com segurança!',
        });
      }
    } catch (err) {
      setAvisoSeguranca({
        tipo: 'erro',
        texto:
          err instanceof Error
            ? err.message
            : mensagemErroSegura(err, 'Arquivo bloqueado: envie apenas uma fotografia real.'),
      });
    } finally {
      setEnviandoFoto(false);
    }
  };

  const handleSalvarNovaSenha = async (e: React.FormEvent) => {
    e.preventDefault();
    setAvisoSeguranca(null);

    if (modoDemo) {
      setAvisoSeguranca({
        tipo: 'erro',
        texto: 'Entre na sua conta real para definir ou alterar sua senha de acesso.',
      });
      return;
    }

    const validacao = validarSenhaForteAntiVazamento(novaSenhaInput);
    if (!validacao.valida) {
      setAvisoSeguranca({
        tipo: 'erro',
        texto: validacao.erro || 'Escolha uma senha forte com pelo menos 8 caracteres.',
      });
      return;
    }

    setSalvandoNovaSenha(true);
    try {
      const { error } = await supabase.auth.updateUser({ password: novaSenhaInput });
      if (error) throw error;
      setNovaSenhaInput('');
      setAvisoSeguranca({
        tipo: 'ok',
        texto: 'Senha definida/atualizada com sucesso! Agora você pode entrar direto com seu Gmail e senha.',
      });
    } catch (err) {
      setAvisoSeguranca({
        tipo: 'erro',
        texto: mensagemErroSegura(err, 'Não foi possível atualizar sua senha agora.'),
      });
    } finally {
      setSalvandoNovaSenha(false);
    }
  };

  const handleRevogarSessoesETrocarCodigo = async () => {
    setAvisoSeguranca(null);
    if (modoDemo) {
      await onSair();
      return;
    }

    setRevogandoSessoes(true);
    try {
      // 1. Invalida o token secreto de vínculo do Telegram no banco
      await supabase.rpc('regenerar_token_seguranca', { desvincular_telegram: false });
      // 2. Derruba IMEDIATAMENTE tokens/sessões ativas em TODOS os navegadores e aparelhos
      await supabase.auth.signOut({ scope: 'global' });
    } catch (err) {
      setAvisoSeguranca({
        tipo: 'erro',
        texto: mensagemErroSegura(err, 'Não foi possível revogar todas as sessões.'),
      });
    } finally {
      setRevogandoSessoes(false);
    }
  };

  const handleCopiarIndique = async () => {
    const cod = (perfil.codigo_indicacao || 'VIDACHEF').replace(/[^A-Z0-9_-]/gi, '');
    const link = `${window.location.origin}?convite=${encodeURIComponent(cod)}`;
    await navigator.clipboard.writeText(
      `🌱 Experimente 1 mês (30 dias) grátis no plano VIDA Pro para acabar com o desperdício de alimentos e economizar no supermercado: ${link}`
    );
    setCopiadoIndique(true);
    setTimeout(() => setCopiadoIndique(false), 2500);
  };

  return (
    <div className="space-y-4 pb-28 animate-spring">
      {avisoSeguranca && (
        <div
          className={`p-3.5 rounded-2xl text-xs font-semibold flex items-start gap-2 ${
            avisoSeguranca.tipo === 'ok'
              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
              : 'bg-rose-50 text-rose-800 border border-rose-200'
          }`}
        >
          {avisoSeguranca.tipo === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
          )}
          <span>{avisoSeguranca.texto}</span>
        </div>
      )}

      {/* Card Plano, Foto Verificada & Nome Protegido contra XSS */}
      <div className="glass-card rounded-3xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3.5">
            <div className="relative">
              {avatarSeguro ? (
                <img
                  src={avatarSeguro}
                  alt={perfil.nome}
                  referrerPolicy="no-referrer"
                  className="w-14 h-14 rounded-2xl object-cover shadow-md border border-white"
                />
              ) : (
                <div
                  className={`w-14 h-14 rounded-2xl flex items-center justify-center text-white shadow-md ${
                    perfil.plano === 'pro'
                      ? 'bg-gradient-to-br from-emerald-500 to-teal-600'
                      : 'bg-slate-800'
                  }`}
                >
                  <Crown className="w-6 h-6" />
                </div>
              )}

              <input
                ref={inputFotoRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={handleSelecionarFoto}
                className="hidden"
              />
              <button
                type="button"
                disabled={enviandoFoto}
                onClick={() => inputFotoRef.current?.click()}
                title="Enviar foto de perfil verificada (bloqueia arquivos que não são fotos)"
                className="absolute -bottom-1.5 -right-1.5 w-7 h-7 rounded-xl bg-white hover:bg-emerald-50 border border-slate-200 shadow-sm flex items-center justify-center text-emerald-700 cursor-pointer"
              >
                <Camera className="w-3.5 h-3.5" />
              </button>
            </div>

            <div>
              {editandoNome ? (
                <form onSubmit={handleSalvarNomeSeguro} className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={nomeInput}
                    maxLength={60}
                    onChange={(e) => setNomeInput(e.target.value)}
                    className="px-2.5 py-1 rounded-xl bg-white border border-slate-300 text-sm font-bold w-40 sm:w-52"
                  />
                  <button
                    type="submit"
                    className="px-2.5 py-1 rounded-xl bg-emerald-600 text-white text-xs font-bold cursor-pointer"
                  >
                    Salvar
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setNomeInput(perfil.nome);
                      setEditandoNome(false);
                    }}
                    className="px-2 py-1 text-xs text-slate-500 cursor-pointer"
                  >
                    Cancelar
                  </button>
                </form>
              ) : (
                <div className="flex items-center gap-2">
                  <h2 className="text-lg font-bold text-slate-900">{perfil.nome}</h2>
                  <button
                    type="button"
                    onClick={() => {
                      setNomeInput(perfil.nome);
                      setEditandoNome(true);
                    }}
                    title="Editar nome"
                    className="p-1 rounded-lg hover:bg-slate-200/70 text-slate-500 cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase ${
                      statusAssinatura.assinaturaPagaAtiva
                        ? 'bg-emerald-100 text-emerald-800'
                        : statusAssinatura.emTrial30Dias
                        ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                        : 'bg-amber-100 text-amber-900'
                    }`}
                  >
                    {statusAssinatura.assinaturaPagaAtiva
                      ? 'VIDA PRO ATIVO'
                      : statusAssinatura.emTrial30Dias
                      ? `PRO • ${statusAssinatura.diasRestantesTrial}D RESTANTES`
                      : 'TESTE ENCERRADO'}
                  </span>
                </div>
              )}
              <p className="text-xs text-slate-500">
                {enviandoFoto
                  ? 'Inspecionando bytes da foto...'
                  : modoDemo
                  ? 'Modo Bancada Demo Local'
                  : perfil.email}
              </p>
            </div>
          </div>

          {!statusAssinatura.assinaturaPagaAtiva ? (
            <button
              type="button"
              onClick={onAbrirPaywall}
              className="px-5 py-2.5 rounded-2xl bg-gradient-to-r from-emerald-500 to-emerald-600 hover:from-emerald-600 hover:to-emerald-700 text-white text-xs font-bold shadow-md shadow-emerald-500/20 cursor-pointer"
            >
              Assinar VIDA Pro
            </button>
          ) : (
            <button
              type="button"
              onClick={onAbrirPaywall}
              className="text-xs font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 px-3.5 py-2 rounded-xl border border-emerald-200 cursor-pointer"
            >
              Assinatura {perfil.ciclo_plano || 'anual'} ativa • Ver planos
            </button>
          )}
        </div>

        {statusAssinatura.emTrial30Dias && (
          <div className="pt-2.5 border-t border-slate-200/70 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-medium text-slate-600">
                1 mês (30 dias) grátis no VIDA Pro
                {statusAssinatura.dataFimTrialFormatada
                  ? ` • válido até ${statusAssinatura.dataFimTrialFormatada}`
                  : ''}
              </span>
              <span className="font-bold text-emerald-800">
                {statusAssinatura.diasRestantesTrial} de {DURACAO_TRIAL_PRO_DIAS} dias restantes
              </span>
            </div>
            <div className="h-2.5 rounded-full bg-slate-200/80 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all ${
                  statusAssinatura.diasRestantesTrial <= 5 ? 'bg-amber-500' : 'bg-emerald-500'
                }`}
                style={{ width: `${pctRestanteTrial}%` }}
              />
            </div>
            <p className="text-[11px] text-slate-500">
              Após os 30 dias, é necessário assinar o VIDA Pro para continuar usando o aplicativo.
            </p>
          </div>
        )}
      </div>

      {/* Conexão Mágica 1-Clique com Bot do Telegram (Via Token Rotativo — Sem expor ID do usuário) */}
      <div className="glass-card rounded-3xl p-5 space-y-3.5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="p-2.5 rounded-2xl bg-sky-100 text-sky-700">
              <Send className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Alertas Matinais às 09h00 no Telegram
              </h3>
              <p className="text-xs text-slate-500">
                {perfil.telegram_chat_id
                  ? '✅ Conectado com token criptográfico exclusivo'
                  : 'Vínculo protegido por token secreto rotativo (seu ID real nunca vai na URL).'}
              </p>
            </div>
          </div>

          <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
            <Bell className="w-3.5 h-3.5 text-emerald-600" />
            <input
              type="checkbox"
              checked={perfil.alertas_ativos}
              onChange={(e) => onAtualizarPerfil({ alertas_ativos: e.target.checked })}
              className="accent-emerald-600 w-4 h-4"
            />
            09h00 Ativo
          </label>
        </div>

        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            value={botUsername}
            maxLength={32}
            onChange={(e) => setBotUsername(e.target.value.replace(/[^a-zA-Z0-9_@]/g, ''))}
            placeholder="@username_do_seu_bot"
            className="flex-1 px-3.5 py-2.5 rounded-2xl bg-white border border-slate-200 text-xs"
          />
          <a
            href={linkMagicoTelegram}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-2xl bg-[#0088cc] hover:bg-[#0077b5] text-white text-xs font-bold shadow-sm"
          >
            <Send className="w-3.5 h-3.5" />
            Conectar Telegram Seguro
          </a>
        </div>
      </div>

      {/* Preferências Alimentares & Pessoas na Casa */}
      <div className="glass-card rounded-3xl p-5 space-y-3.5">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-900">
            Preferências da Cozinha (Personaliza o Gemini)
          </h3>
          <div className="flex items-center gap-2 text-xs">
            <span className="text-slate-500">Moradores:</span>
            <select
              value={perfil.pessoas_na_casa}
              onChange={(e) =>
                onAtualizarPerfil({ pessoas_na_casa: Number(e.target.value) || 2 })
              }
              className="px-2.5 py-1 rounded-xl bg-white border border-slate-200 font-bold"
            >
              {[1, 2, 3, 4, 5, 6].map((n) => (
                <option key={n} value={n}>
                  {n} {n === 1 ? 'pessoa' : 'pessoas'}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {OPCOES_RESTRICOES.map((op) => {
            const ativo = (perfil.restricoes_alimentares || []).includes(op);
            return (
              <button
                key={op}
                type="button"
                onClick={() => alternarRestricao(op)}
                className={`px-3 py-1.5 rounded-2xl text-xs font-semibold border transition-all cursor-pointer ${
                  ativo
                    ? 'bg-emerald-600 text-white border-emerald-600'
                    : 'bg-white/85 text-slate-700 border-slate-200 hover:bg-emerald-50'
                }`}
              >
                {ativo ? '✓ ' : ''}
                {op}
              </button>
            );
          })}
        </div>
      </div>

      {/* Casa Compartilhada (Pro) + Indique e Ganhe */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="glass-card rounded-3xl p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-emerald-600" />
            <h3 className="text-sm font-bold text-slate-900">Casa Compartilhada (Família)</h3>
          </div>
          <p className="text-xs text-slate-600">
            Sincronize a mesma geladeira e livro de receitas com cônjuge ou moradores da casa.
          </p>
          {statusAssinatura.temAcessoAtivo ? (
            <div className="flex gap-2">
              <input
                type="text"
                maxLength={24}
                value={codigoFamiliaInput}
                onChange={(e) =>
                  setCodigoFamiliaInput(e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, ''))
                }
                placeholder="Código da Casa (ex.: CASA-VIDA)"
                className="flex-1 px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs"
              />
              <button
                type="button"
                onClick={() =>
                  onAtualizarPerfil({
                    casa_compartilhada_codigo: sanitizarTextoCurto(
                      codigoFamiliaInput || 'CASA-VIDA',
                      24
                    ),
                  })
                }
                className="px-3 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold cursor-pointer"
              >
                Sincronizar
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={onAbrirPaywall}
              className="w-full py-2 rounded-xl bg-emerald-50 text-emerald-800 border border-emerald-200 text-xs font-bold cursor-pointer"
            >
              Disponível no VIDA Pro
            </button>
          )}
        </div>

        <div className="glass-card rounded-3xl p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Gift className="w-4 h-4 text-emerald-600" />
            <h3 className="text-sm font-bold text-slate-900">Convide Amigos para o VIDA</h3>
          </div>
          <p className="text-xs text-slate-600">
            Compartilhe o App VIDA com amigos e familiares — toda nova conta recebe 1 mês (30 dias)
            grátis no plano VIDA Pro.
          </p>
          <button
            type="button"
            onClick={handleCopiarIndique}
            className="w-full py-2 rounded-xl bg-white hover:bg-emerald-50 border border-slate-200 text-slate-800 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
          >
            {copiadoIndique ? (
              <>
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                Convite copiado!
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5 text-emerald-600" />
                Copiar Link de Convite
              </>
            )}
          </button>
        </div>
      </div>

      {/* Central de Segurança da Conta (Proteção contra Token Roubado / Dispositivos Desconhecidos) */}
      <div className="glass-card rounded-3xl p-5 space-y-3 border border-emerald-200/80">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="p-2.5 rounded-2xl bg-emerald-100 text-emerald-800 shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h4 className="text-sm font-bold text-slate-900">
                Escudo de Segurança da Conta (PKCE + RLS + Anti-Fraude)
              </h4>
              <p className="text-xs text-slate-600 mt-0.5">
                Se suspeitar que alguém descobriu seu código ou acessou sua conta em outro aparelho,
                encerre todas as sessões e gire seu token secreto em 1 clique.
              </p>
            </div>
          </div>
        </div>

        <form
          onSubmit={handleSalvarNovaSenha}
          className="p-3.5 rounded-2xl bg-white/80 border border-slate-200/90 space-y-2"
        >
          <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
            <Lock className="w-3.5 h-3.5 text-emerald-600" />
            <span>Definir ou Alterar Senha de Login ({perfil.email || 'E-mail'})</span>
          </div>
          <p className="text-[11px] text-slate-500">
            Entrou por Link Mágico ou Google? Defina uma senha forte aqui para poder entrar também
            com e-mail e senha quando quiser.
          </p>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="password"
              minLength={8}
              maxLength={128}
              autoComplete="new-password"
              value={novaSenhaInput}
              onChange={(e) => setNovaSenhaInput(e.target.value)}
              placeholder="Nova senha forte (mín. 8 caracteres, letra + número)"
              className="flex-1 px-3.5 py-2 rounded-xl bg-white border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-400"
            />
            <button
              type="submit"
              disabled={salvandoNovaSenha || novaSenhaInput.length < 8}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer shrink-0"
            >
              {salvandoNovaSenha ? 'Salvando...' : 'Salvar Senha'}
            </button>
          </div>
        </form>

        <button
          type="button"
          disabled={revogandoSessoes}
          onClick={handleRevogarSessoesETrocarCodigo}
          className="w-full py-2.5 px-4 rounded-2xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
        >
          <KeyRound className="w-3.5 h-3.5 text-emerald-400" />
          {revogandoSessoes
            ? 'Revogando tokens em todos os dispositivos...'
            : 'Desconectar Todos os Aparelhos e Trocar Código de Segurança'}
        </button>
      </div>

      {/* Integrações Smart Kitchen */}
      <div className="glass-card rounded-3xl p-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-2xl bg-slate-100 text-slate-700">
            <Cpu className="w-5 h-5" />
          </div>
          <div>
            <h4 className="text-xs font-bold text-slate-900">
              Ecossistema Smart Kitchen (Amazon Alexa & Smart Fridges)
            </h4>
            <p className="text-[11px] text-slate-500">
              Webhooks autenticados por JWT para comandos por Alexa e painéis inteligentes.
            </p>
          </div>
        </div>
        <span className="px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 text-[10px] font-bold shrink-0">
          API Protegida
        </span>
      </div>

      <button
        type="button"
        onClick={onSair}
        className="w-full py-3 rounded-2xl bg-white/80 hover:bg-rose-50 border border-slate-200 text-rose-600 text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
      >
        <LogOut className="w-4 h-4" />
        {modoDemo ? 'Voltar para Tela de Login' : 'Sair deste Navegador'}
      </button>

      {/* Central LGPD, Termos, Preferências de Cookies e Exclusão Definitiva de Conta (Google Play) */}
      <div className="glass-card rounded-3xl p-5 space-y-3.5 border border-slate-200/85">
        <div>
          <h4 className="text-xs font-bold text-slate-900">
            Privacidade (LGPD), Termos, Cookies & Exclusão de Conta
          </h4>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Consulte seus direitos (Lei nº 13.709/2018), gerencie cookies, baixe seus dados ou
            solicite a exclusão definitiva da sua conta e histórico.
          </p>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <button
            type="button"
            onClick={() => onAbrirPaginaLegal('privacidade')}
            className="py-2.5 px-3 rounded-xl bg-white hover:bg-emerald-50 border border-slate-200 text-slate-700 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
            Privacidade
          </button>

          <button
            type="button"
            onClick={() => onAbrirPaginaLegal('termos')}
            className="py-2.5 px-3 rounded-xl bg-white hover:bg-emerald-50 border border-slate-200 text-slate-700 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <FileText className="w-3.5 h-3.5 text-emerald-600" />
            Termos & CDC
          </button>

          <button
            type="button"
            onClick={() => onAbrirPaginaLegal('cookies')}
            className="py-2.5 px-3 rounded-xl bg-white hover:bg-emerald-50 border border-slate-200 text-slate-700 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Cookie className="w-3.5 h-3.5 text-emerald-600" />
            Cookies
          </button>

          <button
            type="button"
            onClick={() => onAbrirPaginaLegal('excluir-conta')}
            className="py-2.5 px-3 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Excluir Conta
          </button>
        </div>
      </div>
    </div>
  );
};
