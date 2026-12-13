import { useEffect, useState, type CSSProperties, type FormEvent, type ReactNode } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { Check, Copy, Hash, LoaderCircle, RefreshCw, Volume2, X } from 'lucide-react';
import { createChannel, createServer, fetchInvite, inviteLink, joinServer, regenerateInvite, updateChannel } from '../actions';
import { ChannelPermissions } from './ChannelPermissions';
import { CustomInviteForm } from './Invites';
import { FolderModal } from './FolderModal';
import { NotificationSettingsModal } from './NotificationSettings';
import { MentionContext, RichText } from './ChatView';
import { can, Perm, useAccess } from '../permissions';
import { closeModal, openModal, toast, useApp, type ModalState } from '../state';
import type { ChannelType } from '../types';
import { cls, errorMessage } from '../util';
import { SLOWMODE_STEPS, slowmodeLabel } from '../slowmode';
import { MemberModal, NicknameModal, ServerSettingsModal } from './ServerSettings';
import { VoiceSettingsModal } from './SettingsModals';
import { ProfileModal } from './ProfileEditor';
import { AccountModal } from './AccountModal';
import { GroupPickerModal } from './Groups';
import { CustomStatusModal } from './CustomStatus';
import { SoundsModal } from './Sounds';
import { QuickSwitcher, ShortcutsModal } from './QuickSwitcher';
import { AppearanceModal } from './AppearanceModal';
import { AttachmentViewer } from './AttachmentViewer';
import { BadgesModal } from './Badges';
import { SteamModal } from './Steam';
import { AddBotModal, DeveloperModal } from './Bots';
import { ActivitiesModal } from './Activities';
import { TvLinkModal } from './TvLink';
import { SignupInvitesModal } from './SignupInvites';
import { AddGameModal, GameInviteModal } from './MyGames';
import { IdeasModal } from './Ideas';
import { WhatsNewModal } from './WhatsNew';
import { OfficeLogoPicker, OfficeOptions, ServerKindPicker, type ServerKind } from './OfficeCreate';
import { OfficeAvatarModal } from './OfficeAvatar';
import { api } from '../api';

export function ModalHost() {
  const modal = useApp((s) => s.modal);
  useEffect(() => {
    if (!modal) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && closeModal();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [modal]);

  if (!modal) return null;
  switch (modal.type) {
    case 'createServer':
      return <CreateServerModal initialTab={modal.tab ?? 'create'} />;
    case 'createChannel':
      return modal.channelType === 'category' ? (
        <CreateCategoryModal serverId={modal.serverId} />
      ) : (
        <CreateChannelModal serverId={modal.serverId} initialType={modal.channelType} initialParent={modal.parentId ?? null} />
      );
    case 'invite':
      return <InviteModal serverId={modal.serverId} />;
    case 'confirm':
      return <ConfirmModal modal={modal} />;
    case 'voiceSettings':
      return <VoiceSettingsModal initialTab={modal.tab} />;
    case 'sounds':
      return <SoundsModal serverId={modal.serverId} channelId={modal.channelId} />;
    case 'activities':
      return <ActivitiesModal serverId={modal.serverId} channelId={modal.channelId} />;
    case 'profile':
      return <ProfileModal />;
    case 'quickSwitcher':
      return <QuickSwitcher />;
    case 'shortcuts':
      return <ShortcutsModal />;
    case 'whatsNew':
      return <WhatsNewModal />;
    case 'ideas':
      return <IdeasModal />;
    case 'appearance':
      return <AppearanceModal />;
    case 'account':
      return <AccountModal />;
    case 'serverSettings':
      return <ServerSettingsModal serverId={modal.serverId} initialTab={modal.tab} initialMember={modal.member} />;
    case 'member':
      return <MemberModal serverId={modal.serverId} userId={modal.userId} />;
    case 'nickname':
      return <NicknameModal serverId={modal.serverId} userId={modal.userId} />;
    case 'badges':
      return <BadgesModal userId={modal.userId} badge={modal.badge} back={modal.back} />;
    case 'steam':
      return <SteamModal userId={modal.userId} back={modal.back} />;
    case 'editChannel':
      return <EditChannelModal serverId={modal.serverId} channelId={modal.channelId} />;
    case 'notifications':
      return <NotificationSettingsModal serverId={modal.serverId} channelId={modal.channelId} />;
    case 'channelTopic':
      return <ChannelTopicModal serverId={modal.serverId} channelId={modal.channelId} />;
    case 'customStatus':
      return <CustomStatusModal />;
    case 'group':
      return <GroupPickerModal channelId={modal.channelId} preselect={modal.preselect} />;
    case 'folder':
      return <FolderModal folderId={modal.folderId} />;
    case 'attachment':
      return <AttachmentViewer items={modal.items} index={modal.index} />;
    case 'developer':
      return <DeveloperModal />;
    case 'addBot':
      return <AddBotModal applicationId={modal.applicationId} permissions={modal.permissions} serverId={modal.serverId} />;
    case 'linkTv':
      return <TvLinkModal code={modal.code} />;
    case 'signupInvites':
      return <SignupInvitesModal />;
    case 'addGame':
      return <AddGameModal />;
    case 'gameInvite':
      return <GameInviteModal game={modal.game} preselect={modal.preselect} />;
    case 'officeAvatar':
      return <OfficeAvatarModal />;
  }
}

/** S6: qualidades de áudio aceitas pelo servidor (bits/s). */
const VOICE_BITRATES: [number, string][] = [
  [8000, '8 kbps (economia máxima)'],
  [16000, '16 kbps'],
  [32000, '32 kbps'],
  [64000, '64 kbps (padrão)'],
  [96000, '96 kbps'],
  [128000, '128 kbps (máxima)'],
];

function useChannel(serverId: string, channelId: string) {
  return useApp((s) => s.details[serverId]?.channels.find((c) => c.id === channelId));
}

function EditChannelModal({ serverId, channelId }: { serverId: string; channelId: string }) {
  const channel = useChannel(serverId, channelId);
  const details = useApp((s) => s.details[serverId]);
  const canPerms = can(useAccess(serverId), Perm.MANAGE_ROLES) && can(useAccess(serverId, channelId), Perm.MANAGE_CHANNELS);
  const [tab, setTab] = useState<'general' | 'perms'>('general');
  const [name, setName] = useState(channel?.name ?? '');
  const [topic, setTopic] = useState(channel?.topic ?? '');
  const [parentId, setParentId] = useState<string | null>(channel?.parentId ?? null);
  const [slowmode, setSlowmode] = useState(channel?.slowmode ?? 0);
  const [userLimit, setUserLimit] = useState(channel?.userLimit ?? 0);
  const [bitrate, setBitrate] = useState(channel?.bitrate ?? 64000);
  const { busy, error, submit } = useSubmit(() =>
    updateChannel(
      channelId,
      channel?.type === 'category'
        ? { name }
        : channel?.type === 'text'
          ? { name, topic: topic.trim() || null, parentId, slowmode }
          : channel?.type === 'voice'
            ? { name, parentId, userLimit, bitrate }
            : { name, parentId },
    ),
  );
  if (!channel) return null;
  const isText = channel.type === 'text';
  const isCategory = channel.type === 'category';

  const title = isCategory ? 'Editar categoria' : 'Editar canal';
  if (tab === 'perms' && details) {
    return (
      <Modal title={title} subtitle={isText ? `#${channel.name}` : channel.name} wide>
        <EditChannelTabs tab={tab} setTab={setTab} />
        <ChannelPermissions details={details} channel={channel} />
      </Modal>
    );
  }

  return (
    <Modal title={title} subtitle={isText ? `#${channel.name}` : channel.name}>
      {canPerms && <EditChannelTabs tab={tab} setTab={setTab} />}
      <form onSubmit={submit}>
        <label className="field">
          <span>{isCategory ? 'Nome da categoria' : 'Nome do canal'}</span>
          {isCategory ? (
            <input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={40} required />
          ) : (
            <div className="input-icon">
              {isText ? <Hash size={16} /> : <Volume2 size={16} />}
              <input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={40} required />
            </div>
          )}
        </label>
        {!isCategory && <CategorySelect serverId={serverId} value={parentId} onChange={setParentId} />}
        {isText && (
          <label className="field">
            <span>Tópico</span>
            <textarea
              className="topic-input"
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="Conte para que serve este canal"
              maxLength={1024}
              rows={4}
            />
            <small className="dim field-hint">{topic.length}/1024</small>
          </label>
        )}
        {channel.type === 'voice' && (
          <div className="account-row">
            <label className="field">
              <span>Limite de pessoas</span>
              <select className="select" value={userLimit} onChange={(e) => setUserLimit(Number(e.target.value))}>
                <option value={0}>Sem limite</option>
                {Array.from({ length: 24 }, (_, i) => i + 2).map((n) => (
                  <option key={n} value={n}>
                    {n} pessoas
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Qualidade do áudio</span>
              <select className="select" value={bitrate} onChange={(e) => setBitrate(Number(e.target.value))}>
                {VOICE_BITRATES.map(([b, label]) => (
                  <option key={b} value={b}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}
        {channel.type === 'voice' && (
          <small className="dim field-hint">
            Quem pode mover membros entra mesmo com o canal cheio. Mais qualidade usa mais internet de todos na chamada.
          </small>
        )}
        {isText && (
          <label className="field">
            <span>Modo lento</span>
            <select className="select" value={slowmode} onChange={(e) => setSlowmode(Number(e.target.value))}>
              {SLOWMODE_STEPS.map((s) => (
                <option key={s} value={s}>
                  {slowmodeLabel(s)}
                </option>
              ))}
            </select>
            <small className="dim field-hint">
              Cada pessoa espera esse tempo entre uma mensagem e outra. Quem gerencia mensagens ou o canal não espera.
            </small>
          </label>
        )}
        {error && <div className="form-error">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={closeModal}>
            Cancelar
          </button>
          <button className="btn primary" disabled={busy || !name.trim()}>
            {busy && <LoaderCircle size={16} className="spin" />}
            Salvar
          </button>
        </div>
      </form>
    </Modal>
  );
}

function EditChannelTabs({ tab, setTab }: { tab: 'general' | 'perms'; setTab: (t: 'general' | 'perms') => void }) {
  return (
    <div className="tabs">
      <button type="button" className={cls('tab', tab === 'general' && 'active')} onClick={() => setTab('general')}>
        Geral
      </button>
      <button type="button" className={cls('tab', tab === 'perms' && 'active')} onClick={() => setTab('perms')}>
        Permissões
      </button>
    </div>
  );
}

function PrivateSwitch({ value, onChange, category }: { value: boolean; onChange: (v: boolean) => void; category?: boolean }) {
  return (
    <label className="switch-row">
      <input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} />
      <span>
        <strong>{category ? 'Categoria privada' : 'Canal privado'}</strong>
        <small>
          Só você, o dono e administradores veem no começo. Depois, libere cargos ou pessoas em Editar &gt; Permissões.
        </small>
      </span>
    </label>
  );
}

function ChannelTopicModal({ serverId, channelId }: { serverId: string; channelId: string }) {
  const channel = useChannel(serverId, channelId);
  const details = useApp((s) => s.details[serverId]);
  const canEdit = can(useAccess(serverId, channelId), Perm.MANAGE_CHANNELS);
  if (!channel) return null;
  return (
    <Modal title={`#${channel.name}`}>
      <div className="topic-full msg-content">
        {channel.topic ? (
          <MentionContext.Provider value={details ?? null}>
            <RichText text={channel.topic} />
          </MentionContext.Provider>
        ) : (
          <span className="dim">Este canal não tem tópico.</span>
        )}
      </div>
      <div className="modal-actions">
        {canEdit && (
          <button className="btn ghost" onClick={() => openModal({ type: 'editChannel', serverId, channelId })}>
            Editar canal
          </button>
        )}
        <button className="btn primary" onClick={closeModal}>
          Fechar
        </button>
      </div>
    </Modal>
  );
}

export function Modal({
  title,
  hideTitle = false,
  subtitle,
  wide,
  className,
  style,
  children,
}: {
  title: string;
  hideTitle?: boolean;
  subtitle?: string;
  wide?: boolean;
  className?: string;
  /** U9: variáveis do tema do perfil no cartão */
  style?: CSSProperties;
  children: ReactNode;
}) {
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && closeModal()}>
      <div className={cls('modal', wide && 'wide', className)} style={style} role="dialog" aria-modal aria-label={title}>
        <button className="icon-btn modal-close" onClick={closeModal} aria-label="Fechar">
          <X size={20} />
        </button>
        <h2 className={hideTitle ? 'sr-only' : undefined}>{title}</h2>
        {subtitle && <p className="modal-subtitle">{subtitle}</p>}
        {children}
      </div>
    </div>
  );
}

export function useSubmit(fn: () => Promise<unknown>, opts: { close?: boolean } = {}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function submit(e?: FormEvent) {
    e?.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await fn();
      if (opts.close !== false) closeModal();
      else setBusy(false);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }
  return { busy, error, submit, setError };
}

function CreateServerModal({ initialTab }: { initialTab: 'create' | 'join' }) {
  const me = useApp((s) => s.me);
  // Escritório virtual: por enquanto só a administração do Concord cria (para os outros, "Em breve").
  const officeOpen = useApp((s) => s.isAdmin);
  const [tab, setTab] = useState<'create' | 'join'>(initialTab);
  const [kind, setKind] = useState<ServerKind>('voice');
  const [template, setTemplate] = useState('escritorio');
  const [size, setSize] = useState('p');
  const [logo, setLogo] = useState<Blob | null>(null);
  const defaultName = (k: ServerKind) => (me ? `${k === 'office' ? 'Escritório' : 'Servidor'} de ${me.displayName}` : '');
  const [name, setName] = useState(defaultName('voice'));
  const [code, setCode] = useState('');
  const office = tab === 'create' && kind === 'office';
  const { busy, error, submit } = useSubmit(() =>
    tab === 'create' ? createServer(name, office ? { template, size, logo } : undefined) : joinServer(code),
  );
  function pickKind(k: ServerKind) {
    // O nome sugerido acompanha o tipo, enquanto a pessoa não escreveu outro.
    if (name === defaultName(kind)) setName(defaultName(k));
    setKind(k);
  }

  return (
    <Modal
      title="Adicionar servidor"
      subtitle="Crie um espaço para sua turma ou entre em um com um convite."
      className={tab === 'create' ? 'create-server' : undefined}
    >
      <div className="tabs">
        <button type="button" className={cls('tab', tab === 'create' && 'active')} onClick={() => setTab('create')}>
          Criar servidor
        </button>
        <button type="button" className={cls('tab', tab === 'join' && 'active')} onClick={() => setTab('join')}>
          Entrar com convite
        </button>
      </div>
      <form onSubmit={submit}>
        {tab === 'create' ? (
          <>
            <ServerKindPicker kind={kind} onChange={pickKind} officeOpen={officeOpen} />
            {office && <OfficeOptions template={template} size={size} onTemplate={setTemplate} onSize={setSize} />}
            <label className="field">
              <span>{office ? 'Nome do escritório' : 'Nome do servidor'}</span>
              <input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={60} required />
            </label>
            {office && <OfficeLogoPicker logo={logo} onChange={setLogo} />}
          </>
        ) : (
          <label className="field">
            <span>Código ou link de convite</span>
            <input
              autoFocus
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="ex.: hTx4Kp9Q ou http://…/?convite=hTx4Kp9Q"
              required
            />
          </label>
        )}
        {error && <div className="form-error">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={closeModal}>
            Cancelar
          </button>
          <button className="btn primary" disabled={busy}>
            {busy && <LoaderCircle size={16} className="spin" />}
            {tab === 'create' ? 'Criar' : 'Entrar'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function CategorySelect({ serverId, value, onChange }: { serverId: string; value: string | null; onChange: (id: string | null) => void }) {
  const categories = useApp(
    useShallow((s) => (s.details[serverId]?.channels ?? []).filter((c) => c.type === 'category').sort((a, b) => a.position - b.position)),
  );
  return (
    <label className="field">
      <span>Categoria</span>
      <select className="select" value={value ?? ''} onChange={(e) => onChange(e.target.value || null)}>
        <option value="">Sem categoria</option>
        {categories.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </select>
    </label>
  );
}

function CreateCategoryModal({ serverId }: { serverId: string }) {
  const [name, setName] = useState('');
  const [isPrivate, setPrivate] = useState(false);
  const { busy, error, submit } = useSubmit(() => createChannel(serverId, name, 'category', null, isPrivate));
  return (
    <Modal title="Criar categoria">
      <form onSubmit={submit}>
        <label className="field">
          <span>Nome da categoria</span>
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Nova categoria" maxLength={40} required />
        </label>
        <PrivateSwitch value={isPrivate} onChange={setPrivate} category />
        {error && <div className="form-error">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={closeModal}>
            Cancelar
          </button>
          <button className="btn primary" disabled={busy || !name.trim()}>
            {busy && <LoaderCircle size={16} className="spin" />}
            Criar categoria
          </button>
        </div>
      </form>
    </Modal>
  );
}

function CreateChannelModal({
  serverId,
  initialType,
  initialParent,
}: {
  serverId: string;
  initialType: ChannelType;
  initialParent: string | null;
}) {
  const [type, setType] = useState<ChannelType>(initialType);
  const [name, setName] = useState('');
  const [parentId, setParentId] = useState<string | null>(initialParent);
  const [isPrivate, setPrivate] = useState(false);
  const { busy, error, submit } = useSubmit(() => createChannel(serverId, name, type, parentId, isPrivate));

  return (
    <Modal title="Criar canal">
      <form onSubmit={submit}>
        <div className="field">
          <span>Tipo de canal</span>
          <div className="choice-list">
            <button type="button" className={cls('choice', type === 'text' && 'active')} onClick={() => setType('text')}>
              <Hash size={22} />
              <span>
                <strong>Texto</strong>
                <small>Mensagens, links e imagens</small>
              </span>
            </button>
            <button type="button" className={cls('choice', type === 'voice' && 'active')} onClick={() => setType('voice')}>
              <Volume2 size={22} />
              <span>
                <strong>Voz e transmissão</strong>
                <small>Conversa por voz, câmera e tela ao vivo</small>
              </span>
            </button>
          </div>
        </div>
        <label className="field">
          <span>Nome do canal</span>
          <div className="input-icon">
            {type === 'text' ? <Hash size={16} /> : <Volume2 size={16} />}
            <input
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={type === 'text' ? 'novo-canal' : 'Sala de transmissão'}
              maxLength={40}
              required
            />
          </div>
        </label>
        <CategorySelect serverId={serverId} value={parentId} onChange={setParentId} />
        <PrivateSwitch value={isPrivate} onChange={setPrivate} />
        {error && <div className="form-error">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={closeModal}>
            Cancelar
          </button>
          <button className="btn primary" disabled={busy || !name.trim()}>
            {busy && <LoaderCircle size={16} className="spin" />}
            Criar canal
          </button>
        </div>
      </form>
    </Modal>
  );
}

function InviteModal({ serverId }: { serverId: string }) {
  const server = useApp((s) => s.servers.find((x) => x.id === serverId));
  const canRegenerate = can(useAccess(serverId), Perm.MANAGE_SERVER);
  const [code, setCode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<'code' | 'link' | null>(null);
  const [busy, setBusy] = useState(false);
  const [accessLink, setAccessLink] = useState<string | null>(null);
  const [accessBusy, setAccessBusy] = useState(false);

  useEffect(() => {
    fetchInvite(serverId).then(setCode, (err) => setError(errorMessage(err)));
  }, [serverId]);

  if (!server) return null;
  const link = code ? inviteLink(code) : '';

  async function copy(value: string, which: 'code' | 'link') {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(which);
      window.setTimeout(() => setCopied(null), 1500);
    } catch {
      toast('Não foi possível copiar. Selecione e copie manualmente.');
    }
  }

  async function regenerate() {
    setBusy(true);
    try {
      setCode(await regenerateInvite(serverId));
      setAccessLink(null);
    } catch (err) {
      toast(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function createAccessInvite() {
    if (!code) return;
    setAccessBusy(true);
    setError(null);
    try {
      const result = await api<{ createdInvite: { link: string } }>('/me/signup-invites', { method: 'POST', body: { days: 7 } });
      const combined = new URL(result.createdInvite.link);
      combined.searchParams.set('convite', code);
      setAccessLink(combined.toString());
    } catch (err) { setError(errorMessage(err)); }
    finally { setAccessBusy(false); }
  }

  return (
    <Modal title={`Convidar para ${server.name}`} subtitle="Envie o link ou o código para quem você quer chamar.">
      {error && <div className="form-error">{error}</div>}
      {!code && !error && (
        <div className="center-row">
          <LoaderCircle size={20} className="spin dim" />
        </div>
      )}
      {code && (
        <>
          <div className="field">
            <span>Link de convite</span>
            <div className="copy-row">
              <input readOnly value={link} onFocus={(e) => e.target.select()} />
              <button className="btn primary" onClick={() => void copy(link, 'link')}>
                {copied === 'link' ? <Check size={16} /> : <Copy size={16} />}
                {copied === 'link' ? 'Copiado' : 'Copiar'}
              </button>
            </div>
          </div>
          <div className="field">
            <span>Código</span>
            <div className="copy-row">
              <input readOnly className="mono" value={code} onFocus={(e) => e.target.select()} />
              <button className="btn ghost" onClick={() => void copy(code, 'code')}>
                {copied === 'code' ? <Check size={16} /> : <Copy size={16} />}
              </button>
            </div>
          </div>
          {canRegenerate && (
            <button className="link-btn" onClick={() => void regenerate()} disabled={busy || accessBusy}>
              <RefreshCw size={14} className={cls(busy && 'spin')} /> Gerar novo código (o antigo deixa de funcionar)
            </button>
          )}
          <CustomInviteForm serverId={serverId} />
          <div className="field">
            <span>Seu amigo ainda não tem conta?</span>
            <p className="dim small">Gere um link de acesso ao Concord e a este servidor. Usa um convite do seu saldo, vale por 7 dias e permite um cadastro.</p>
            {accessLink ? <div className="copy-row">
              <input readOnly aria-label="Link para criar conta e entrar no servidor" value={accessLink} onFocus={(e) => e.target.select()} />
              <button className="btn primary" onClick={() => void copy(accessLink, 'link')}><Copy size={16} /> Copiar</button>
            </div> : <button className="btn ghost" disabled={accessBusy || busy} onClick={() => void createAccessInvite()}>
              {accessBusy && <LoaderCircle size={16} className="spin" />} Gerar convite para nova conta
            </button>}
          </div>
        </>
      )}
    </Modal>
  );
}

function ConfirmModal({ modal }: { modal: Extract<ModalState, { type: 'confirm' }> }) {
  const { busy, error, submit } = useSubmit(async () => {
    await modal.onConfirm();
  });
  return (
    <Modal title={modal.title}>
      <p className="modal-text">{modal.message}</p>
      {error && <div className="form-error">{error}</div>}
      <div className="modal-actions">
        <button className="btn ghost" onClick={closeModal}>
          Cancelar
        </button>
        <button className={cls('btn', modal.danger ? 'danger' : 'primary')} onClick={() => void submit()} disabled={busy}>
          {busy && <LoaderCircle size={16} className="spin" />}
          {modal.confirmLabel}
        </button>
      </div>
    </Modal>
  );
}
