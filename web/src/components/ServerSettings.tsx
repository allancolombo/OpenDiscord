import { GameHistory } from './GameActivity';
import { useProfileReady } from '../profilePrefetch';
import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, Ban as BanIcon, Check, Clock, Crown, Eye, EyeOff, HeadphoneOff, ImagePlus, LoaderCircle, Lock, MessageCircle, MicOff, PhoneOff, Plus, Search, Trash, User as UserIcon, UserMinus, MoreHorizontal, Send, Smile, X } from 'lucide-react';
import {
  banMember,
  createRole,
  deleteRole,
  disconnectMember,
  kickMember,
  listBans,
  moveRole,
  removeServerIcon,
  renameServer,
  updateSystemSettings,
  transferServer,
  loadProfile,
  peekProfile,
  startDm,
  openDm,
  sendMessage,
  watchStream,
  uploadEmoji,
  renameEmoji,
  deleteEmoji,
  emojiNameFromFile,
  MAX_EMOJIS,
  setMemberRoles,
  setNickname,
  unbanMember,
  updateRole,
  uploadServerIcon,
  moderateVoice,
  setMemberTimeout,
} from '../actions';
import { pickImageFile } from '../image';
import { cropImage } from './ImageCropper';
import {
  accessOf,
  can,
  canManageRole,
  isTimedOut,
  memberRoles,
  outranks,
  Perm,
  PERMISSION_GROUPS,
  roleColor,
  useAccess,
  type Access,
} from '../permissions';
import { closeModal, DM_SERVER, openModal, toast, useApp, type ServerSettingsTab } from '../state';
import { showPane } from '../mobile';
import { setWatching } from '../voice/engine';
import { useVoice } from '../voice/store';
import type { Ban, CustomEmoji, Member, Role, ServerDetails, UserProfile } from '../types';
import { customEmojiUrl } from '../markdown';
import { cls, errorMessage, formatDateTime, formatUntil, initials } from '../util';
import { UserVolumeControls } from './UserVolume';
import { SoundsManager } from './Sounds';
import { AuditLogTab } from './AuditLog';
import { ServerInsightsTab } from './ServerInsights';
import { StatusLine } from './CustomStatus';
import { BlockButton, FriendButton } from './Friends';
import { Avatar } from './Avatar';
import { Modal } from './Modals';
import { AutomodTab } from './Automod';
import { InvitesTab } from './Invites';
import { WebhooksTab } from './Webhooks';
import { GameDealsTab } from './GameDeals';
import { presenceOf } from '../presence';
import { closeContextMenu, openMenuAt } from './ContextMenu';
import { profileMoreMenu } from './menus';
import { EmojiPicker } from '../emoji/EmojiPicker';
import { BadgeRow } from './Badges';
import { bannerBackground, bannerSeeThrough, DecoratedAvatar, FadeImg, ProfileEffect, StyledName, themeProps, TurboChip } from './ProfileCard';
import { BotTag } from './Bots';
import { PlatinumPill, SteamProfileSection } from './Steam';
import { DevIntroOverlay, devIntroClass, useDevIntro } from './DevProfile';
import { FavoriteGameCard, ProfileMusicPlayer, useProfileMusicAutoplay } from './ProfileFavorites';

const ROLE_COLORS = [
  '#f0545c', '#ff8a4c', '#f5b83d', '#3ecf8e', '#22b8cf', '#5b8cff',
  '#7c5cff', '#c084fc', '#f2709c', '#94a3b8', '#e2e8f0', '#a3e635',
];

/** Pode editar este cargo? (o @everyone também, desde que esteja acima dele) */
const canEditRole = (access: Access, role: Role) => access.isOwner || role.position < access.top;

async function run(fn: () => Promise<unknown>) {
  try {
    await fn();
  } catch (err) {
    toast(errorMessage(err));
  }
}

// ---------------------------------------------------------------------------
// Configurações do servidor
// ---------------------------------------------------------------------------

export function ServerSettingsModal({
  serverId,
  initialTab,
  initialMember,
}: {
  serverId: string;
  initialTab?: ServerSettingsTab;
  /** aba Membros já com esta pessoa aberta */
  initialMember?: string;
}) {
  const details = useApp((s) => s.details[serverId]);
  const access = useAccess(serverId);
  const tabs: { id: ServerSettingsTab; label: string }[] = [];
  if (can(access, Perm.MANAGE_SERVER)) tabs.push({ id: 'overview', label: 'Visão geral' });
  if (can(access, Perm.MANAGE_ROLES)) tabs.push({ id: 'roles', label: 'Cargos' });
  if (can(access, Perm.MANAGE_EMOJIS)) tabs.push({ id: 'emojis', label: 'Emojis' });
  if (can(access, Perm.MANAGE_SOUNDS)) tabs.push({ id: 'sounds', label: 'Sons' });
  if (can(access, Perm.MANAGE_ROLES) || can(access, Perm.KICK_MEMBERS) || can(access, Perm.BAN_MEMBERS)) {
    tabs.push({ id: 'members', label: 'Membros' });
  }
  if (can(access, Perm.BAN_MEMBERS)) tabs.push({ id: 'bans', label: 'Banimentos' });
  if (can(access, Perm.MANAGE_SERVER)) tabs.push({ id: 'invites', label: 'Convites' });
  if (can(access, Perm.MANAGE_SERVER)) tabs.push({ id: 'webhooks', label: 'Webhooks' });
  if (can(access, Perm.MANAGE_SERVER)) tabs.push({ id: 'gameDeals', label: 'Promoções de jogos' });
  if (can(access, Perm.MANAGE_SERVER)) tabs.push({ id: 'automod', label: 'Filtro automático' });
  if (can(access, Perm.VIEW_AUDIT_LOG)) tabs.push({ id: 'insights', label: 'Painel' });
  if (can(access, Perm.VIEW_AUDIT_LOG)) tabs.push({ id: 'audit', label: 'Registro de auditoria' });
  const [tab, setTab] = useState<ServerSettingsTab | undefined>(
    tabs.some((t) => t.id === initialTab) ? initialTab : tabs[0]?.id,
  );

  if (!details) return null;
  return (
    <Modal title="Configurações do servidor" subtitle={details.server.name} wide>
      {tabs.length === 0 ? (
        <p className="modal-text">Você não tem permissão para mudar nada neste servidor.</p>
      ) : (
        <div className="settings-layout">
          <nav className="settings-nav">
            {tabs.map((t) => (
              <button key={t.id} className={cls('settings-tab', tab === t.id && 'active')} onClick={() => setTab(t.id)}>
                {t.label}
              </button>
            ))}
          </nav>
          <div className="settings-body">
            {tab === 'overview' && <OverviewTab details={details} />}
            {tab === 'roles' && <RolesTab details={details} access={access} />}
            {tab === 'emojis' && <EmojisTab details={details} />}
            {tab === 'sounds' && <SoundsManager serverId={serverId} />}
            {tab === 'members' && <MembersTab details={details} access={access} initialMember={initialMember} />}
            {tab === 'bans' && <BansTab serverId={serverId} />}
            {tab === 'invites' && <InvitesTab serverId={serverId} />}
            {tab === 'webhooks' && <WebhooksTab details={details} />}
            {tab === 'gameDeals' && <GameDealsTab key={serverId} details={details} />}
            {tab === 'automod' && <AutomodTab details={details} />}
            {tab === 'insights' && <ServerInsightsTab details={details} />}
            {tab === 'audit' && <AuditLogTab details={details} />}
          </div>
        </div>
      )}
    </Modal>
  );
}

/** MD5: quanto apagar das mensagens de quem é banido (horas). */
const BAN_PURGE: [number, string][] = [
  [0, 'Não apagar nada'],
  [1, 'Última hora'],
  [6, 'Últimas 6 horas'],
  [12, 'Últimas 12 horas'],
  [24, 'Últimas 24 horas'],
  [72, 'Últimos 3 dias'],
  [168, 'Últimos 7 dias'],
];

function OverviewTab({ details }: { details: ServerDetails }) {
  const { server } = details;
  const [name, setName] = useState(server.name);
  const [busy, setBusy] = useState(false);
  const [iconBusy, setIconBusy] = useState(false);

  async function changeIcon() {
    const file = await pickImageFile();
    if (!file) return;
    await run(async () => {
      const image = await cropImage(file, 'serverIcon');
      if (!image) return;
      setIconBusy(true);
      try {
        await uploadServerIcon(server.id, image);
      } finally {
        setIconBusy(false);
      }
    });
  }

  return (
    <div className="settings-section">
      <div className="profile-photo">
        <div className="profile-photo-preview">
          <span className="server-icon-lg">
            {server.iconUrl ? <img src={server.iconUrl} alt="" /> : initials(server.name)}
          </span>
          {iconBusy && (
            <span className="profile-photo-busy">
              <LoaderCircle size={22} className="spin" />
            </span>
          )}
        </div>
        <div className="profile-photo-actions">
          <button className="btn primary" onClick={() => void changeIcon()} disabled={iconBusy}>
            <ImagePlus size={16} /> {server.iconUrl ? 'Trocar ícone' : 'Enviar ícone'}
          </button>
          {server.iconUrl && (
            <button
              className="btn ghost"
              disabled={iconBusy}
              onClick={async () => {
                setIconBusy(true);
                await run(() => removeServerIcon(server.id));
                setIconBusy(false);
              }}
            >
              <Trash size={16} /> Remover
            </button>
          )}
          <p className="field-note">Ao escolher a imagem, você ajusta o enquadramento.</p>
        </div>
      </div>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          await run(() => renameServer(server.id, name));
          setBusy(false);
        }}
      >
        <label className="field">
          <span>Nome do servidor</span>
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} required />
        </label>
        <div className="modal-actions">
          <button className="btn primary" disabled={busy || !name.trim() || name.trim() === server.name}>
            Salvar nome
          </button>
        </div>
      </form>
      <SystemMessagesSettings details={details} />
      <AfkSettings details={details} />
    </div>
  );
}

/** S6: tempos aceitos para ir ao canal de ausentes (segundos). */
const AFK_TIMEOUTS: [number, string][] = [
  [60, '1 minuto'],
  [300, '5 minutos'],
  [900, '15 minutos'],
  [1800, '30 minutos'],
  [3600, '1 hora'],
];

/** S6: canal para onde vai quem fica sem falar numa chamada. */
function AfkSettings({ details }: { details: ServerDetails }) {
  const { server } = details;
  const voiceChannels = details.channels.filter((c) => c.type === 'voice');
  return (
    <div className="afk-settings">
      <h3>Canal de ausentes</h3>
      <div className="account-row">
        <label className="field">
          <span>Canal de ausentes</span>
          <select
            className="select"
            value={server.afkChannelId ?? ''}
            onChange={(e) => void run(() => updateSystemSettings(server.id, { afkChannelId: e.target.value || null }))}
          >
            <option value="">Nenhum</option>
            {voiceChannels.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label className={cls('field', !server.afkChannelId && 'disabled')}>
          <span>Mover depois de</span>
          <select
            className="select"
            value={server.afkTimeout ?? 300}
            disabled={!server.afkChannelId}
            onChange={(e) => void run(() => updateSystemSettings(server.id, { afkTimeout: Number(e.target.value) }))}
          >
            {AFK_TIMEOUTS.map(([s, label]) => (
              <option key={s} value={s}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="field-note">Quem fica esse tempo sem falar numa chamada vai para o canal de ausentes. Lá ninguém fala.</p>
    </div>
  );
}

/** M12: onde e quais avisos automáticos aparecem. */
function SystemMessagesSettings({ details }: { details: ServerDetails }) {
  const { server } = details;
  const textChannels = details.channels.filter((c) => c.type === 'text');
  const enabled = !!server.systemChannelId;
  return (
    <div className="system-settings">
      <h3>Avisos automáticos</h3>
      <label className="field">
        <span>Canal dos avisos</span>
        <select
          className="select"
          value={server.systemChannelId ?? ''}
          onChange={(e) => void run(() => updateSystemSettings(server.id, { systemChannelId: e.target.value || null }))}
        >
          <option value="">Nenhum (sem avisos)</option>
          {textChannels.map((c) => (
            <option key={c.id} value={c.id}>
              #{c.name}
            </option>
          ))}
        </select>
      </label>
      <label className={cls('switch-row', !enabled && 'disabled')}>
        <input
          type="checkbox"
          checked={server.systemJoin ?? true}
          disabled={!enabled}
          onChange={(e) => void run(() => updateSystemSettings(server.id, { systemJoin: e.target.checked }))}
        />
        <span>
          <strong>Avisar quando alguém entrar</strong>
          <small>Uma mensagem de boas-vindas aparece no canal escolhido.</small>
        </span>
      </label>
      <p className="field-note">Avisos de mensagem fixada aparecem sempre no próprio canal da mensagem.</p>
    </div>
  );
}

// --- Cargos -------------------------------------------------------------------

function RolesTab({ details, access }: { details: ServerDetails; access: Access }) {
  const roles = details.roles;
  const [selectedId, setSelectedId] = useState<string | undefined>(roles.find((r) => !r.isDefault)?.id ?? roles[0]?.id);
  const selected = roles.find((r) => r.id === selectedId) ?? roles[0];
  const [creating, setCreating] = useState(false);
  const counts = useMemo(() => {
    const map = new Map<string, number>();
    for (const m of details.members) for (const id of m.roleIds) map.set(id, (map.get(id) ?? 0) + 1);
    return map;
  }, [details.members]);

  async function add() {
    setCreating(true);
    try {
      const role = await createRole(details.server.id, { name: 'novo cargo' });
      setSelectedId(role.id);
    } catch (err) {
      toast(errorMessage(err));
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="roles-layout">
      <div className="roles-list">
        <button className="btn ghost block" onClick={() => void add()} disabled={creating}>
          <Plus size={16} /> Criar cargo
        </button>
        <p className="field-note">Cargos mais acima mandam nos de baixo.</p>
        {roles.map((role, i) => {
          const manageable = canManageRole(access, role);
          return (
            <div key={role.id} className={cls('role-item', role.id === selected?.id && 'active')}>
              <button className="role-item-main" onClick={() => setSelectedId(role.id)}>
                <span className="role-dot" style={{ background: role.color ?? 'var(--text-3)' }} />
                <span className="truncate">{role.name}</span>
                {!role.isDefault && <span className="role-count">{counts.get(role.id) ?? 0}</span>}
                {!canEditRole(access, role) && <Lock size={13} className="dim" />}
              </button>
              {manageable && (
                <span className="role-move">
                  <button
                    className="icon-btn xs"
                    title="Subir"
                    aria-label={`Subir ${role.name}`}
                    disabled={i === 0 || !canManageRole(access, roles[i - 1]!)}
                    onClick={() => void run(() => moveRole(details.server.id, role.id, 'up'))}
                  >
                    <ArrowUp size={13} />
                  </button>
                  <button
                    className="icon-btn xs"
                    title="Descer"
                    aria-label={`Descer ${role.name}`}
                    disabled={!roles[i + 1] || roles[i + 1]!.isDefault}
                    onClick={() => void run(() => moveRole(details.server.id, role.id, 'down'))}
                  >
                    <ArrowDown size={13} />
                  </button>
                </span>
              )}
            </div>
          );
        })}
      </div>
      {selected && <RoleEditor key={selected.id} role={selected} access={access} />}
    </div>
  );
}

function RoleEditor({ role, access }: { role: Role; access: Access }) {
  const editable = canEditRole(access, role);
  const [name, setName] = useState(role.name);
  const [color, setColor] = useState<string | null>(role.color);
  const [hoist, setHoist] = useState(role.hoist);
  const [mentionable, setMentionable] = useState(role.mentionable);
  const [perms, setPerms] = useState(role.permissions);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const dirty = name !== role.name || color !== role.color || hoist !== role.hoist || mentionable !== role.mentionable || perms !== role.permissions;

  async function save() {
    setBusy(true);
    await run(() =>
      updateRole(role.id, {
        name: role.isDefault ? undefined : name.trim(),
        color,
        hoist,
        mentionable: role.isDefault ? undefined : mentionable,
        permissions: perms,
      }),
    );
    setBusy(false);
  }

  return (
    <div className="role-editor">
      {!editable && (
        <div className="notice">
          <Lock size={14} /> Este cargo está no mesmo nível ou acima do seu: você só pode ver.
        </div>
      )}
      {role.isDefault && (
        <div className="notice">
          @everyone vale para todos os membros. O que você liberar aqui, todo mundo pode fazer.
        </div>
      )}
      {!role.isDefault && (
        <>
          <label className="field">
            <span>Nome do cargo</span>
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={32} disabled={!editable} />
          </label>
          <div className="field">
            <span>Cor</span>
            <div className="swatches">
              <button
                className={cls('swatch none', color === null && 'active')}
                onClick={() => setColor(null)}
                disabled={!editable}
                title="Sem cor"
                aria-label="Sem cor"
              />
              {ROLE_COLORS.map((c) => (
                <button
                  key={c}
                  className={cls('swatch', color === c && 'active')}
                  style={{ background: c }}
                  onClick={() => setColor(c)}
                  disabled={!editable}
                  aria-label={`Cor ${c}`}
                />
              ))}
              <input
                type="color"
                className="swatch-picker"
                value={color ?? '#10b4af'}
                onChange={(e) => setColor(e.target.value)}
                disabled={!editable}
                title="Outra cor"
              />
            </div>
          </div>
          <label className="switch-row">
            <input type="checkbox" checked={hoist} onChange={(e) => setHoist(e.target.checked)} disabled={!editable} />
            <span>
              <strong>Mostrar separado na lista de membros</strong>
              <small>Quem tem este cargo aparece num grupo próprio.</small>
            </span>
          </label>
          <label className="switch-row">
            <input
              type="checkbox"
              checked={mentionable}
              onChange={(e) => setMentionable(e.target.checked)}
              disabled={!editable}
            />
            <span>
              <strong>Qualquer pessoa pode mencionar este cargo</strong>
              <small>Com @{name.trim() || 'cargo'}, todos que têm o cargo são avisados.</small>
            </span>
          </label>
        </>
      )}

      {PERMISSION_GROUPS.map((group) => (
        <div key={group.title} className="perm-group">
          <h4>{group.title}</h4>
          {group.items.map((item) => {
            const on = (perms & item.flag) === item.flag;
            // Ninguém concede o que não tem (tirar sempre pode).
            const grantable = access.isOwner || (access.perms & item.flag) === item.flag || on;
            return (
              <label key={item.flag} className={cls('switch-row', (!editable || !grantable) && 'locked')}>
                <input
                  type="checkbox"
                  checked={on}
                  disabled={!editable || !grantable}
                  onChange={(e) => setPerms((p) => (e.target.checked ? p | item.flag : p & ~item.flag))}
                />
                <span>
                  <strong>{item.label}</strong>
                  <small>{item.detail}</small>
                </span>
              </label>
            );
          })}
        </div>
      ))}

      {editable && (
        <div className="modal-actions sticky-actions">
          {!role.isDefault &&
            (confirmDelete ? (
              <button
                className="btn danger"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  await run(() => deleteRole(role.id));
                  setBusy(false);
                }}
              >
                Confirmar exclusão
              </button>
            ) : (
              <button className="btn ghost" onClick={() => setConfirmDelete(true)}>
                <Trash size={16} /> Excluir cargo
              </button>
            ))}
          <div className="spacer" />
          {dirty && (
            <button
              className="btn ghost"
              onClick={() => {
                setName(role.name);
                setColor(role.color);
                setHoist(role.hoist);
                setMentionable(role.mentionable);
                setPerms(role.permissions);
              }}
            >
              Desfazer
            </button>
          )}
          <button className="btn primary" disabled={!dirty || busy || (!role.isDefault && !name.trim())} onClick={() => void save()}>
            {busy && <LoaderCircle size={16} className="spin" />}
            Salvar
          </button>
        </div>
      )}
    </div>
  );
}

// --- Membros ------------------------------------------------------------------

function MembersTab({ details, access, initialMember }: { details: ServerDetails; access: Access; initialMember?: string }) {
  // "Abrir na visualização de moderador": a busca já filtra a pessoa e ela vem aberta.
  const [query, setQuery] = useState(() => details.members.find((m) => m.id === initialMember)?.username ?? '');
  const [openId, setOpenId] = useState<string | null>(initialMember ?? null);
  const q = query.trim().toLowerCase();
  const list = details.members.filter(
    (m) =>
      !q ||
      m.displayName.toLowerCase().includes(q) ||
      m.globalName.toLowerCase().includes(q) ||
      m.username.toLowerCase().includes(q),
  );

  return (
    <div className="settings-section">
      <div className="input-icon search">
        <Search size={16} />
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar membro" />
      </div>
      <div className="member-rows">
        {list.map((m) => (
          <div key={m.id} className={cls('member-row', openId === m.id && 'open')}>
            <button className="member-row-head" onClick={() => setOpenId(openId === m.id ? null : m.id)}>
              <Avatar user={m} size={32} status={presenceOf(m)} />
              <span className="member-row-names">
                <span className="truncate strong" style={{ color: roleColor(details, m) }}>
                  {m.displayName}
                  {m.id === details.server.ownerId && <Crown size={13} className="owner-crown" />}
                </span>
                <span className="truncate dim small">@{m.username}</span>
              </span>
              <span className="role-chips">
                {memberRoles(details, m)
                  .slice(0, 3)
                  .map((r) => (
                    <RoleChip key={r.id} role={r} />
                  ))}
              </span>
            </button>
            {openId === m.id && <MemberManager details={details} member={m} access={access} />}
          </div>
        ))}
        {list.length === 0 && <p className="dim small">Ninguém encontrado.</p>}
      </div>
    </div>
  );
}

function RoleChip({ role }: { role: Role }) {
  return (
    <span className="role-chip">
      <span className="role-dot" style={{ background: role.color ?? 'var(--text-3)' }} />
      {role.name}
    </span>
  );
}

const TIMEOUT_OPTIONS: { label: string; ms: number }[] = [
  { label: '60 segundos', ms: 60_000 },
  { label: '5 minutos', ms: 5 * 60_000 },
  { label: '10 minutos', ms: 10 * 60_000 },
  { label: '1 hora', ms: 60 * 60_000 },
  { label: '1 dia', ms: 24 * 60 * 60_000 },
  { label: '1 semana', ms: 7 * 24 * 60 * 60_000 },
];

/** Pôr ou tirar alguém de castigo (MD1). */
function TimeoutField({ serverId, member }: { serverId: string; member: Member }) {
  const active = isTimedOut(member);
  return (
    <div className="field">
      <span>Castigo</span>
      {active && (
        <p className="dim small timeout-note">
          <Clock size={14} /> De castigo até {formatUntil(member.timeoutUntil!)}.
        </p>
      )}
      <div className="voice-mod">
        <select
          className="voice-move"
          value=""
          aria-label="Pôr de castigo"
          onChange={(e) => {
            const ms = Number(e.target.value);
            if (ms) void run(() => setMemberTimeout(serverId, member.id, Date.now() + ms));
          }}
        >
          <option value="">{active ? 'Mudar duração…' : 'Pôr de castigo por…'}</option>
          {TIMEOUT_OPTIONS.map((o) => (
            <option key={o.ms} value={o.ms}>
              {o.label}
            </option>
          ))}
        </select>
        {active && (
          <button className="btn ghost" onClick={() => void run(() => setMemberTimeout(serverId, member.id, null))}>
            Remover castigo
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * Cargos de uma pessoa: os que ela tem (o ponto colorido vira × para tirar) e o botão + que abre a
 * lista dos outros cargos, com busca. Cargos no seu nível ou acima aparecem com cadeado.
 */
function RolePicker({ details, member, access, canEdit }: { details: ServerDetails; member: Member; access: Access; canEdit: boolean }) {
  const serverId = details.server.id;
  const roles = details.roles.filter((r) => !r.isDefault);
  const assigned = roles.filter((r) => member.roleIds.includes(r.id));
  const available = roles.filter((r) => !member.roleIds.includes(r.id));
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  const q = query.trim().toLowerCase();
  const filtered = available.filter((r) => !q || r.name.toLowerCase().includes(q));

  async function change(next: string[]) {
    setBusy(true);
    await run(() => setMemberRoles(serverId, member.id, next));
    setBusy(false);
  }
  const add = (role: Role) => {
    if (!canManageRole(access, role)) return;
    setQuery('');
    // O botão clicado some da lista: o foco volta para a busca (e o Esc continua fechando só a lista).
    search.current?.focus();
    void change([...member.roleIds, role.id]);
  };

  if (!canEdit && assigned.length === 0) return <span className="dim small">Sem cargos</span>;
  if (canEdit && roles.length === 0) return <p className="dim small">Nenhum cargo criado ainda (Configurações do servidor › Cargos).</p>;

  return (
    <div className="role-picker">
      <ul className="role-pills" aria-label={`Cargos de ${member.displayName}`}>
        {assigned.map((role) => {
          const removable = canEdit && canManageRole(access, role);
          const color = role.color ?? 'var(--text-3)';
          return (
            <li key={role.id} className="role-pill">
              {removable ? (
                <button
                  type="button"
                  className="role-pill-dot removable"
                  style={{ background: color }}
                  disabled={busy}
                  onClick={() => void change(member.roleIds.filter((id) => id !== role.id))}
                  aria-label={`Tirar o cargo ${role.name}`}
                  title="Tirar cargo"
                >
                  <X size={10} strokeWidth={3} />
                </button>
              ) : (
                <span className="role-pill-dot" style={{ background: color }} title={canEdit ? 'Cargo no mesmo nível ou acima do seu' : undefined} />
              )}
              <span className="role-pill-name">{role.name}</span>
            </li>
          );
        })}
        {canEdit && available.length > 0 && (
          <li>
            <button
              type="button"
              className={cls('role-pill role-pill-add', open && 'open')}
              onClick={() => setOpen((o) => !o)}
              aria-expanded={open}
              aria-label="Adicionar cargo"
              title="Adicionar cargo"
            >
              <Plus size={14} />
              {assigned.length === 0 && <span>Adicionar cargo</span>}
            </button>
          </li>
        )}
      </ul>
      {open && (
        <div
          className="role-picker-panel"
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              // Fecha só a lista, não o cartão.
              e.stopPropagation();
              setOpen(false);
            }
          }}
        >
          <div className="input-icon search">
            <Search size={14} />
            <input
              ref={search}
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar cargo"
              aria-label="Buscar cargo"
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  const first = filtered.find((r) => canManageRole(access, r));
                  if (first) add(first);
                }
              }}
            />
          </div>
          <ul className="role-picker-options">
            {filtered.map((role) => {
              const manageable = canManageRole(access, role);
              return (
                <li key={role.id}>
                  <button
                    type="button"
                    disabled={!manageable || busy}
                    onClick={() => add(role)}
                    title={manageable ? `Dar o cargo ${role.name}` : 'Cargo no mesmo nível ou acima do seu'}
                  >
                    <span className="role-dot" style={{ background: role.color ?? 'var(--text-3)' }} />
                    <span className="truncate">{role.name}</span>
                    {!manageable && <Lock size={13} className="dim" />}
                  </button>
                </li>
              );
            })}
            {filtered.length === 0 && <li className="dim small role-picker-empty">{available.length ? 'Nenhum cargo com esse nome.' : 'A pessoa já tem todos os cargos.'}</li>}
          </ul>
        </div>
      )}
    </div>
  );
}

/** Cargos e ações de moderação sobre uma pessoa (usado na aba Membros e no cartão do membro). */
function MemberManager({
  details,
  member,
  access,
  quiet,
  hideRoles,
}: {
  details: ServerDetails;
  member: Member;
  access: Access;
  /** não mostra nada quando não há o que gerenciar */
  quiet?: boolean;
  /** os cargos já aparecem em outro lugar (cartão do membro) */
  hideRoles?: boolean;
}) {
  const meId = useApp((s) => s.me?.id);
  const target = accessOf(details, member.id);
  const isSelf = member.id === meId;
  const above = outranks(access, target);
  const voiceState = Object.values(details.voice)
    .flat()
    .find((p) => p.userId === member.id);
  const inVoice = !!voiceState;
  const [pending, setPending] = useState<'kick' | 'ban' | null>(null);
  const [reason, setReason] = useState('');
  const [deleteHours, setDeleteHours] = useState(0);
  const [busy, setBusy] = useState(false);
  const serverId = details.server.id;

  const canRoles = can(access, Perm.MANAGE_ROLES);
  const canKick = !isSelf && can(access, Perm.KICK_MEMBERS) && above;
  const canBan = !isSelf && can(access, Perm.BAN_MEMBERS) && above;
  const canDisconnect = inVoice && (isSelf || (can(access, Perm.MOVE_MEMBERS) && above));
  const canNick = isSelf ? can(access, Perm.CHANGE_NICKNAME) : can(access, Perm.MANAGE_NICKNAMES) && above;
  const canMute = inVoice && can(access, Perm.MUTE_MEMBERS) && (isSelf || above);
  const canDeafen = inVoice && can(access, Perm.DEAFEN_MEMBERS) && (isSelf || above);
  const canMove = inVoice && (isSelf || (can(access, Perm.MOVE_MEMBERS) && above));
  const otherVoice = details.channels.filter((c) => c.type === 'voice' && c.id !== voiceState?.channelId);
  const canTimeout = !isSelf && can(access, Perm.MODERATE_MEMBERS) && above && !can(target, Perm.ADMINISTRATOR);

  async function confirm() {
    setBusy(true);
    try {
      if (pending === 'kick') await kickMember(serverId, member.id);
      if (pending === 'ban') await banMember(serverId, member.id, reason.trim(), deleteHours);
      toast(pending === 'kick' ? `${member.displayName} foi expulso.` : `${member.displayName} foi banido.`);
      closeModal();
    } catch (err) {
      toast(errorMessage(err));
      setBusy(false);
    }
  }

  const showRoles = canRoles && !hideRoles;
  if (!showRoles && !canKick && !canBan && !canDisconnect && !canNick && !canMute && !canDeafen && !canTimeout) {
    return quiet ? null : <p className="dim small member-manager">Você não pode gerenciar esta pessoa.</p>;
  }

  return (
    <div className="member-manager">
      {canNick && <NicknameField serverId={serverId} member={member} />}
      {showRoles && (
        <div className="field">
          <span>Cargos</span>
          <RolePicker details={details} member={member} access={access} canEdit />
        </div>
      )}

      {voiceState && (canMute || canDeafen || (canMove && otherVoice.length > 0)) && (
        <div className="field">
          <span>Moderação de voz</span>
          <div className="voice-mod">
            {canMute && (
              <button
                className={cls('btn', voiceState.serverMuted ? 'danger' : 'ghost')}
                aria-pressed={voiceState.serverMuted}
                onClick={() => void run(() => moderateVoice(serverId, member.id, { mute: !voiceState.serverMuted }))}
              >
                <MicOff size={16} /> {voiceState.serverMuted ? 'Silenciado no servidor' : 'Silenciar no servidor'}
              </button>
            )}
            {canDeafen && (
              <button
                className={cls('btn', voiceState.serverDeafened ? 'danger' : 'ghost')}
                aria-pressed={voiceState.serverDeafened}
                onClick={() => void run(() => moderateVoice(serverId, member.id, { deaf: !voiceState.serverDeafened }))}
              >
                <HeadphoneOff size={16} /> {voiceState.serverDeafened ? 'Ensurdecido no servidor' : 'Ensurdecer no servidor'}
              </button>
            )}
            {canMove && otherVoice.length > 0 && (
              <select
                className="voice-move"
                value=""
                aria-label="Mover para outro canal de voz"
                onChange={(e) => {
                  const channelId = e.target.value;
                  if (channelId) void run(() => moderateVoice(serverId, member.id, { channelId }));
                }}
              >
                <option value="">Mover para…</option>
                {otherVoice.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>
      )}

      {canTimeout && <TimeoutField serverId={serverId} member={member} />}
      {access.isOwner && !isSelf && <TransferOwnership serverId={serverId} member={member} />}

      {pending ? (
        <div className="danger-zone">
          <p>
            {pending === 'kick'
              ? `Expulsar ${member.displayName}? A pessoa pode voltar com um convite.`
              : `Banir ${member.displayName}? A pessoa sai e não consegue voltar.`}
          </p>
          {pending === 'ban' && (
            <input
              className="reason-input"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Motivo (opcional, só a moderação vê)"
              maxLength={200}
            />
          )}
          {pending === 'ban' && (
            <label className="field ban-purge">
              <span>Apagar mensagens recentes</span>
              <select className="select" value={deleteHours} onChange={(e) => setDeleteHours(Number(e.target.value))}>
                {BAN_PURGE.map(([h, label]) => (
                  <option key={h} value={h}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="modal-actions">
            <button className="btn ghost" onClick={() => setPending(null)} disabled={busy}>
              Cancelar
            </button>
            <button className="btn danger" onClick={() => void confirm()} disabled={busy}>
              {busy && <LoaderCircle size={16} className="spin" />}
              {pending === 'kick' ? 'Expulsar' : 'Banir'}
            </button>
          </div>
        </div>
      ) : (
        (canKick || canBan || canDisconnect) && (
          <div className="member-actions">
            {canDisconnect && (
              <button className="btn ghost" onClick={() => void run(() => disconnectMember(serverId, member.id))}>
                <PhoneOff size={16} /> Desconectar da chamada
              </button>
            )}
            {canKick && (
              <button className="btn ghost danger-text" onClick={() => setPending('kick')}>
                <UserMinus size={16} /> Expulsar
              </button>
            )}
            {canBan && (
              <button className="btn ghost danger-text" onClick={() => setPending('ban')}>
                <BanIcon size={16} /> Banir
              </button>
            )}
          </div>
        )
      )}
    </div>
  );
}

// --- Emojis (M13) --------------------------------------------------------------

function EmojisTab({ details }: { details: ServerDetails }) {
  const emojis = details.emojis ?? [];
  const [busy, setBusy] = useState(false);
  const members = useMemo(() => new Map(details.members.map((m) => [m.id, m])), [details.members]);
  const full = emojis.length >= MAX_EMOJIS;

  async function add() {
    const file = await pickImageFile();
    if (!file) return;
    setBusy(true);
    // Se o nome já existe, acrescenta um número.
    const base = emojiNameFromFile(file.name);
    let name = base;
    for (let i = 2; emojis.some((e) => e.name.toLowerCase() === name.toLowerCase()); i++) name = `${base.slice(0, 29)}_${i}`;
    await run(() => uploadEmoji(details.server.id, file, name));
    setBusy(false);
  }

  return (
    <div className="settings-section emojis-tab">
      <p className="dim">
        Emojis enviados aqui podem ser usados por todos do servidor, nas mensagens (digite <code>:nome:</code>) e nas reações.
        Use PNG, JPG, WEBP ou GIF (GIF de até 256 KB continua animado). Imagens são recortadas num quadrado de 128 px.
      </p>
      <div className="emojis-head">
        <button className="btn primary" onClick={() => void add()} disabled={busy || full}>
          {busy ? <LoaderCircle size={16} className="spin" /> : <ImagePlus size={16} />} Enviar emoji
        </button>
        <span className={cls('dim', full && 'warn')}>
          {emojis.length} de {MAX_EMOJIS}
        </span>
      </div>
      {emojis.length === 0 ? (
        <p className="dim">Nenhum emoji ainda.</p>
      ) : (
        <div className="emoji-rows">
          {emojis.map((e) => (
            <EmojiRow key={e.id} emoji={e} by={e.createdBy ? members.get(e.createdBy)?.displayName : undefined} />
          ))}
        </div>
      )}
    </div>
  );
}

function EmojiRow({ emoji, by }: { emoji: CustomEmoji; by?: string }) {
  const [name, setName] = useState(emoji.name);
  useEffect(() => setName(emoji.name), [emoji.name]);
  function save() {
    const next = name.trim();
    if (!next || next === emoji.name) {
      setName(emoji.name);
      return;
    }
    void run(() => renameEmoji(emoji, next)).then(() => setName(useApp.getState().details[emoji.serverId]?.emojis?.find((x) => x.id === emoji.id)?.name ?? emoji.name));
  }
  return (
    <div className="emoji-row">
      <img src={customEmojiUrl(emoji.id)} alt="" className="emoji-row-img" />
      <label className="emoji-row-name">
        <span className="dim">:</span>
        <input
          value={name}
          aria-label={`Nome do emoji ${emoji.name}`}
          maxLength={32}
          onChange={(e) => setName(e.target.value.replace(/[^A-Za-z0-9_]/g, '_'))}
          onBlur={save}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
            if (e.key === 'Escape') setName(emoji.name);
          }}
        />
        <span className="dim">:</span>
      </label>
      <span className="dim small truncate">{by ? `enviado por ${by}` : ''}</span>
      <button
        className="icon-btn"
        title="Apagar emoji"
        aria-label={`Apagar emoji ${emoji.name}`}
        onClick={() => void run(() => deleteEmoji(emoji))}
      >
        <Trash size={16} />
      </button>
    </div>
  );
}

// --- Banimentos ---------------------------------------------------------------

function BansTab({ serverId }: { serverId: string }) {
  const [bans, setBans] = useState<Ban[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    listBans(serverId).then(setBans, (err) => setError(errorMessage(err)));
  }, [serverId]);

  if (error) return <div className="form-error">{error}</div>;
  if (!bans) return <LoaderCircle size={20} className="spin dim" />;
  if (bans.length === 0) return <p className="dim">Ninguém foi banido deste servidor.</p>;

  return (
    <div className="member-rows">
      {bans.map((b) => (
        <div key={b.user.id} className="member-row">
          <div className="member-row-head static">
            <Avatar user={b.user} size={32} />
            <span className="member-row-names">
              <span className="truncate strong">{b.user.displayName}</span>
              <span className="truncate dim small">
                {formatDateTime(b.createdAt)}
                {b.reason ? ` · ${b.reason}` : ''}
              </span>
            </span>
            <button
              className="btn ghost"
              onClick={() =>
                void run(async () => {
                  await unbanMember(serverId, b.user.id);
                  setBans((list) => list?.filter((x) => x.user.id !== b.user.id) ?? null);
                })
              }
            >
              Remover banimento
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Cartão do membro
// ---------------------------------------------------------------------------

/** Moldura do cartão de perfil: o modal (lista de membros, chat) ou o balão da chamada. */
export type ProfileFrame = (p: {
  title: string;
  hideTitle: boolean;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
  /** ainda esperando o perfil e as imagens: o balão fica invisível (o modal já abre pronto) */
  pending?: boolean;
}) => ReactNode;

const modalFrame: ProfileFrame = ({ title, hideTitle, className, style, children }) => (
  <Modal title={title} hideTitle={hideTitle} className={className} style={style}>
    {children}
  </Modal>
);

export function MemberModal({ serverId, userId }: { serverId: string; userId: string }) {
  return <MemberProfile serverId={serverId} userId={userId} frame={modalFrame} onDone={closeModal} />;
}

/**
 * Cartão de perfil de alguém do servidor ou da conversa privada, com a caixa "Conversar com @nome"
 * no rodapé. `compact` é o balão de quem está na chamada: sem as ferramentas de moderação (ficam no
 * perfil completo e no botão direito). `onDone` fecha a moldura depois de abrir a conversa.
 */
export function MemberProfile({
  serverId,
  userId,
  frame,
  onDone,
  compact = false,
}: {
  serverId: string;
  userId: string;
  frame: ProfileFrame;
  onDone: () => void;
  compact?: boolean;
}) {
  const details = useApp((s) => s.details[serverId]);
  const access = useAccess(serverId);
  const member = details?.members.find((m) => m.id === userId);
  const meId = useApp((s) => s.me?.id);
  const relationKind = useApp((s) => s.relationships[userId]?.kind);
  const voiceState = details ? Object.values(details.voice).flat().find((p) => p.userId === userId) : undefined;
  const inVoice = !!voiceState;
  const watching = useVoice((s) => !!voiceState && !!s.watching[voiceState.socketId]);
  const myVoiceChannelId = useVoice((s) => s.channelId);
  const musicAutoplayPref = useProfileMusicAutoplay();
  const profile = useProfile(userId);
  const { ready, late } = useProfileReady(userId);
  const devIntro = useDevIntro(userId, profile, ready);

  if (!details) return null;
  if (!member) {
    return frame({ title: 'Membro', hideTitle: false, children: <p className="modal-text">Esta pessoa não está mais no servidor.</p> });
  }
  const roles = memberRoles(details, member);
  const isOwner = member.id === details.server.ownerId;
  const isDm = serverId === DM_SERVER;
  const isMe = member.id === meId;
  const blocked = relationKind === 'blocked';
  const canRoles = !isDm && can(access, Perm.MANAGE_ROLES);
  // Bots e contas excluídas não recebem mensagem direta (o servidor também recusa).
  const canMessage = !isMe && !blocked && !member.bot && !member.deleted;
  // U9: tema, efeito, decoração da foto e estilo do nome.
  const style = profile?.style;
  const theme = themeProps(style, profile?.themeImageUrl);

  const body = (
    <>
      <ProfileEffect effect={style?.effect} />
      <DevIntroOverlay phase={devIntro} username={member.username} />
      <div className="profile-tools">
        {!isMe && !blocked && (
          relationKind === 'friend' || relationKind === 'outgoing'
            ? <span className="profile-friend-badge" title={relationKind === 'friend' ? 'Vocês são amigos' : 'Pedido de amizade enviado'}>
                {relationKind === 'friend' ? <Check size={17} /> : <Clock size={17} />}
                <span className="sr-only">{relationKind === 'friend' ? 'Vocês são amigos' : 'Pedido de amizade enviado'}</span>
              </span>
            : <FriendButton user={member} />
        )}
        <button className="icon-btn" aria-label="Mais ações do perfil" onClick={(e) => openMenuAt(e.currentTarget, [
          compact && !isDm && { label: 'Ver perfil completo', icon: <UserIcon size={15} />, onClick: () => { onDone(); openModal({ type: 'member', serverId, userId }); } },
          ...profileMoreMenu(member, serverId),
          canMessage && { label: 'Abrir conversa', icon: <MessageCircle size={15} />, onClick: () => void startDm(member.id).then(() => { showPane('main'); onDone(); }).catch((err) => toast(errorMessage(err))) },
          !isMe && 'sep',
          !isMe && { key: 'block', content: <div onClick={closeContextMenu}><BlockButton user={member} /></div> },
        ], member.displayName)}><MoreHorizontal size={18} /></button>
      </div>
      <div className="member-profile-scroll">
        <div
          className={cls('profile-banner', !profile && 'loading', bannerSeeThrough(profile) && 'see-through')}
          // A imagem do banner entra por cima da cor (FadeImg): sem pular se chegar depois.
          style={{ background: bannerBackground(profile && { ...profile, bannerUrl: null }, style) }}
        >
          {profile?.bannerUrl && <FadeImg className="profile-banner-img" src={profile.bannerUrl} />}
        </div>
        <div className="member-profile-body">
          <div className="member-card">
            <DecoratedAvatar user={member} size={88} status={presenceOf(member)} decoration={style?.decoration} />
            <div className="member-card-info">
              <div className="member-card-name">
                <StyledName style={style}>{member.displayName}</StyledName> <BotTag user={member} />
                {profile?.turbo && <TurboChip />}{' '}
                {isOwner && <Crown size={16} className="owner-crown" />}
              </div>
              <div className="dim">
                {member.nickname ? `${member.globalName} · ` : ''}@{member.username}
              </div>
              {profile?.pronouns && <div className="dim small profile-pronouns">{profile.pronouns}</div>}
              <PlatinumPill steam={profile?.steam} />
              {profile && <BadgeRow badges={profile.badges} userId={member.id} back={{ type: 'member', serverId, userId }} />}
            </div>
          </div>
          {profile?.music && (
            <ProfileMusicPlayer music={profile.music} autoplay={!compact && myVoiceChannelId === null && musicAutoplayPref} />
          )}
          {profile && (profile.mutualFriends.length > 0 || profile.mutualServers.length > 0) && (
            <div className="profile-mutual-summary">
              {profile.mutualFriends.length > 0 && <span className="profile-mutual-avatars" aria-hidden>
                {profile.mutualFriends.slice(0, 3).map((user) => <Avatar key={user.id} user={user} size={18} />)}
              </span>}
              <span>{profile.mutualFriends.length > 0 && `${profile.mutualFriends.length} ${profile.mutualFriends.length === 1 ? 'amigo mútuo' : 'amigos mútuos'}`}
                {profile.mutualFriends.length > 0 && profile.mutualServers.length > 0 && ' · '}
                {profile.mutualServers.length > 0 && `${profile.mutualServers.length} ${profile.mutualServers.length === 1 ? 'servidor mútuo' : 'servidores mútuos'}`}</span>
            </div>
          )}
          <StatusLine user={member} className="card-status" />
          {profile && <ProfileDetails profile={profile} joinedAt={isDm ? null : member.joinedAt} isOwner={isOwner} />}
          {profile?.favoriteGame && <FavoriteGameCard game={profile.favoriteGame} />}
          <GameHistory user={member} separateStatus collection />
          {profile?.steam && <SteamProfileSection steam={profile.steam} userId={member.id} isMe={member.id === meId} back={{ type: 'member', serverId, userId }} />}
          {canRoles ? (
            <div className="field profile-roles">
              <span>Cargos</span>
              <RolePicker details={details} member={member} access={access} canEdit />
            </div>
          ) : !isDm && roles.length > 0 && (
            <div className="field profile-roles">
              <span className="sr-only">Cargos</span>
              <div className="role-chips wrap">
                {roles.slice(0, 2).map((r) => <RoleChip key={r.id} role={r} />)}
                {roles.length > 2 && <details className="profile-more-roles">
                  <summary aria-label={`Mostrar mais ${roles.length - 2} cargos`}>+{roles.length - 2}</summary>
                  <div className="role-chips wrap">{roles.slice(2).map((r) => <RoleChip key={r.id} role={r} />)}</div>
                </details>}
              </div>
            </div>
          )}
          {inVoice && !isMe && (
            <div className="field">
              <span>Na chamada</span>
              <UserVolumeControls userId={member.id} />
            </div>
          )}
          {voiceState?.screen && !isMe && (
            <div className="field">
              <span>Transmissão ao vivo</span>
              <UserVolumeControls userId={member.id} kind="stream" />
              {watching ? (
                <button type="button" className="btn ghost sm profile-watch" onClick={() => setWatching(voiceState.socketId, false)}>
                  <EyeOff size={15} /> Parar de assistir
                </button>
              ) : (
                <button
                  type="button"
                  className="btn primary sm profile-watch"
                  onClick={() => {
                    watchStream(voiceState.serverId, voiceState.channelId, voiceState.socketId);
                    onDone();
                  }}
                >
                  <Eye size={15} /> Assistir transmissão
                </button>
              )}
            </div>
          )}
          {!compact && <MemberManager details={details} member={member} access={access} quiet hideRoles />}
          {blocked && <div className="profile-blocked"><BlockButton user={member} /></div>}
        </div>
      </div>
      {canMessage && <ProfileMessage key={member.id} user={member} onDone={onDone} />}
    </>
  );

  return frame({
    title: member.displayName,
    hideTitle: true,
    className: cls('member-profile', theme.className, profile?.turbo && 'turbo', late && 'pf-late', devIntroClass(devIntro)),
    style: theme.style,
    children: body,
    pending: !ready,
  });
}

// --- Perfil (U3) ---------------------------------------------------------------

/** O perfil guardado já no primeiro quadro (sem piscar vazio); vencido, atualiza por trás. */
function useProfile(userId: string) {
  const [state, setState] = useState(() => ({ id: userId, p: peekProfile(userId) }));
  const p = state.id === userId ? state.p : peekProfile(userId);
  const setP = (x: UserProfile) => setState({ id: userId, p: x });
  useEffect(() => {
    let alive = true;
    loadProfile(userId).then(
      (x) => alive && setP(x),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [userId]);
  return p;
}

function ProfileDetails({ profile: p, joinedAt, isOwner }: { profile: UserProfile; joinedAt: number | null; isOwner: boolean }) {
  const date = (at: number) => new Date(at).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short', year: 'numeric' });
  return (
    <details className="profile-biography">
      <summary>{p.bio ? 'Ver biografia completa' : 'Ver informações do perfil'}</summary>
      {p.bio && <p className="profile-bio">{p.bio}</p>}
      <div className="field">
        <span>Membro desde</span>
        <dl className="profile-dates">
          <div><dt>Na plataforma</dt><dd>{date(p.createdAt)}</dd></div>
          {joinedAt !== null && <div><dt>Neste servidor</dt><dd>{date(joinedAt)}{isOwner && ' (dono)'}</dd></div>}
        </dl>
      </div>
      {p.mutualServers.length > 0 && <p className="profile-mutual-names">Servidores em comum: {p.mutualServers.map((s) => s.name).join(', ')}</p>}
      {p.mutualFriends.length > 0 && <p className="profile-mutual-names">Amigos em comum: {p.mutualFriends.map((u) => u.displayName).join(', ')}</p>}
    </details>
  );
}

/**
 * Rodapé do cartão: "Conversar com @nome". Enter (ou Enviar) abre ou cria a conversa privada, manda
 * pelas mesmas ações do chat e só então leva para ela; se o servidor recusar (bloqueio, "só amigos"),
 * o cartão fica aberto com o erro dele.
 */
function ProfileMessage({ user, onDone }: { user: Member; onDone: () => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [picker, setPicker] = useState(false);
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const sending = useRef(false);
  const pickerClosedAt = useRef(0);
  const errorId = `profile-message-error-${user.id}`;
  function closePicker() {
    pickerClosedAt.current = performance.now();
    setPicker(false);
    // Esc (ou clique em área sem foco): o foco que estava no seletor volta para o campo.
    requestAnimationFrame(() => {
      if (!document.activeElement || document.activeElement === document.body) input.current?.focus();
    });
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    const content = text.trim();
    if (sending.current || !content) return;
    sending.current = true;
    setBusy(true);
    setError('');
    try {
      // Sem ir para a conversa antes: no balão da chamada, trocar de tela fecharia o cartão com o erro.
      const dm = await startDm(user.id, { open: false });
      await sendMessage(dm.id, content);
      openDm(dm.id);
      showPane('main');
      onDone();
    } catch (err) {
      setError(errorMessage(err));
      sending.current = false;
      setBusy(false);
      // O campo volta a valer depois do disabled: devolve o foco para tentar de novo.
      requestAnimationFrame(() => input.current?.focus());
    }
  }
  return (
    <form className="profile-message" onSubmit={submit}>
      <div className="profile-message-input">
        <input ref={input} value={text} onChange={(e) => { setText(e.target.value); if (error) setError(''); }} maxLength={2000}
          disabled={busy} placeholder={`Conversar com @${user.username}`} aria-label={`Mensagem para ${user.displayName}`}
          aria-describedby={error ? errorId : undefined} aria-invalid={error ? true : undefined} enterKeyHint="send"
          onKeyDown={(e) => { if (e.key === 'Enter' && e.nativeEvent.isComposing) e.preventDefault(); }} />
        {/* O seletor fecha sozinho no clique fora (este botão incluído): o clique não o reabre. */}
        <button type="button" className="icon-btn" disabled={busy} aria-label="Escolher emoji" aria-expanded={picker}
          onClick={() => performance.now() - pickerClosedAt.current > 400 && setPicker((o) => !o)}><Smile size={18} /></button>
        {text.trim() && <button className="icon-btn" disabled={busy} aria-label="Enviar mensagem">{busy ? <LoaderCircle size={18} className="spin" /> : <Send size={18} />}</button>}
      </div>
      {picker && <EmojiPicker className="profile-message-picker" onClose={closePicker} onPick={(emoji, keepOpen) => {
        setText((s) => (s + emoji).slice(0, 2000));
        if (keepOpen) return;
        setPicker(false);
        input.current?.focus();
      }} />}
      {error && <p id={errorId} className="form-error" role="alert">{error}</p>}
    </form>
  );
}

/** S8: passar o servidor para este membro, confirmando com a senha. */
function TransferOwnership({ serverId, member }: { serverId: string; member: Member }) {
  // A6: conta sem senha (Google/GitHub) confirma só com a caixa marcada.
  const needsPassword = useApp((s) => s.account.hasPassword);
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!open) {
    return (
      <button className="btn ghost transfer-btn" onClick={() => setOpen(true)}>
        <Crown size={16} /> Transferir propriedade
      </button>
    );
  }
  return (
    <form
      className="field transfer-box"
      onSubmit={(e) => {
        e.preventDefault();
        setBusy(true);
        void transferServer(serverId, member.id, password).then(
          () => {
            toast(`${member.displayName} agora é dono do servidor.`);
            closeModal();
          },
          (err) => {
            toast(errorMessage(err));
            setBusy(false);
          },
        );
      }}
    >
      <span>Transferir propriedade para {member.displayName}</span>
      <p className="dim small">
        {member.displayName} passa a ter todos os poderes, inclusive excluir o servidor. Você continua como membro, com os seus cargos, e não
        consegue desfazer isso sozinho.
      </p>
      <label className="switch-row">
        <input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} />
        <span>
          <strong>Entendo que vou deixar de ser o dono</strong>
        </span>
      </label>
      {needsPassword && (
        <input type="password" placeholder="Sua senha" aria-label="Sua senha" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
      )}
      <div className="modal-actions">
        <button type="button" className="btn ghost" onClick={() => setOpen(false)}>
          Cancelar
        </button>
        <button className="btn danger" disabled={!sure || (needsPassword && !password) || busy}>
          Transferir
        </button>
      </div>
    </form>
  );
}

function NicknameField({ serverId, member, onSaved }: { serverId: string; member: Member; onSaved?: () => void }) {
  const [value, setValue] = useState(member.nickname ?? '');
  const [busy, setBusy] = useState(false);
  useEffect(() => setValue(member.nickname ?? ''), [member.nickname]);
  const changed = value.trim() !== (member.nickname ?? '');

  async function save(next: string) {
    setBusy(true);
    try {
      await setNickname(serverId, member.id, next.trim() || null);
      toast(next.trim() ? 'Apelido salvo.' : 'Apelido removido.');
      onSaved?.();
    } catch (err) {
      toast(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="field nickname-field"
      onSubmit={(e) => {
        e.preventDefault();
        if (changed) void save(value);
      }}
    >
      <span>Apelido neste servidor</span>
      <div className="nickname-row">
        <input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={member.globalName}
          maxLength={32}
          disabled={busy}
          aria-label="Apelido neste servidor"
        />
        <button className="btn primary" disabled={busy || !changed}>
          Salvar
        </button>
        {member.nickname && (
          <button type="button" className="btn ghost" disabled={busy} onClick={() => void save('')}>
            Remover
          </button>
        )}
      </div>
    </form>
  );
}

/** Apelido neste servidor, aberto pelo menu da pessoa ("Editar perfil por servidor" ou "Alterar apelido"). */
export function NicknameModal({ serverId, userId }: { serverId: string; userId: string }) {
  const details = useApp((s) => s.details[serverId]);
  const member = details?.members.find((m) => m.id === userId);
  const isMe = useApp((s) => s.me?.id === userId);
  if (!details || !member) return null;
  return (
    <Modal title={isMe ? 'Editar perfil por servidor' : `Alterar apelido de ${member.displayName}`} subtitle={details.server.name}>
      <p className="modal-text dim">
        {isMe
          ? 'O apelido aparece no lugar do seu nome só neste servidor.'
          : 'O apelido aparece no lugar do nome da pessoa só neste servidor. Deixe vazio para usar o nome dela.'}
      </p>
      <NicknameField serverId={serverId} member={member} onSaved={closeModal} />
    </Modal>
  );
}
