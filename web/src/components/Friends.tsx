/**
 * Início e amigos (D2): a área fora dos servidores. Lista de amigos com abas
 * (online, todos, pendentes) e um campo para mandar pedido pelo nome de usuário.
 */
import { Roll } from './Roll';
import { useMemo, useState, type FormEvent } from 'react';
import { Ban, Check, Gamepad2, MessageCircle, Plus, Search, UserMinus, UserPlus, Users, X } from 'lucide-react';
import { acceptFriend, blockUser, closeDm, dmTitle, goHome, openDm, removeRelationship, sendFriendRequest, startDm } from '../actions';
import { BotTag } from './Bots';
import { DmAvatar } from './Groups';
import { closeModal, DM_SERVER, openModal, toast, useApp } from '../state';
import type { Relationship } from '../types';
import { cls, errorMessage } from '../util';
import { Avatar } from './Avatar';
import { PRESENCE_LABEL, presenceOf } from '../presence';
import { MobileMenuButton } from './MobileMenuButton';
import { contextMenuProps } from './ContextMenu';
import { memberMenu } from './menus';
import { CommunitiesView } from './Communities';
import { MyGamesView } from './MyGames';

type Tab = 'online' | 'all' | 'pending' | 'blocked' | 'communities' | 'games' | 'add';
const TABS: Tab[] = ['online', 'all', 'pending', 'blocked', 'communities', 'games', 'add'];
const HOME_TAB_KEY = 'opendiscord.homeTab';

/** Pedidos recebidos ainda sem resposta (para os marcadores). */
export function usePendingCount() {
  const relationships = useApp((s) => s.relationships);
  return Object.values(relationships).filter((r) => r.kind === 'incoming').length;
}

export function HomeSidebar() {
  const pending = usePendingCount();
  const allDms = useApp((s) => s.dms);
  const dms = useMemo(() => allDms.filter((d) => !d.request), [allDms]);
  const requests = useMemo(() => allDms.filter((d) => d.request), [allDms]);
  const activeDm = useApp((s) => (s.activeServerId === DM_SERVER ? s.activeChannelByServer[DM_SERVER] : null));
  const unread = useApp((s) => s.unread);
  const mentions = useApp((s) => s.mentions);
  return (
    <div className="sidebar-empty home-sidebar">
      <header className="sidebar-header static">Início</header>
      <div className="channel-scroll">
        <button className={cls('channel home-link', !activeDm && 'active')} onClick={goHome} aria-current={activeDm ? undefined : 'page'}>
          <Users size={18} />
          <span className="channel-name">Amigos</span>
          {pending > 0 && (
            <span className="mention-badge" aria-label={`${pending} pedidos de amizade`}>
              <Roll value={pending} />
            </span>
          )}
        </button>
        {requests.length > 0 && (
          <>
            <h3 className="dm-heading">Solicitações — {requests.length}</h3>
            {requests.map((d) => (
              <div
                key={d.id}
                role="button"
                tabIndex={0}
                aria-label={`Solicitação de ${dmTitle(d)}`}
                className={cls('channel dm-item request', activeDm === d.id && 'active')}
                onClick={() => openDm(d.id)}
                onKeyDown={(e) => e.key === 'Enter' && openDm(d.id)}
              >
                <DmAvatar dm={d} size={28} />
                <span className="dm-names">
                  <span className="channel-name truncate">{dmTitle(d)}</span>
                  <span className="dm-sub dim truncate">quer conversar</span>
                </span>
              </div>
            ))}
          </>
        )}
        <h3 className="dm-heading">
          Mensagens diretas
          <button
            className="icon-btn xs dm-new-group"
            title="Nova conversa em grupo"
            aria-label="Nova conversa em grupo"
            onClick={() => openModal({ type: 'group' })}
          >
            <Plus size={14} />
          </button>
        </h3>
        {dms.length === 0 && <p className="dim small dm-empty">Abra uma conversa pela lista de amigos ou pelo cartão de alguém.</p>}
        {dms.map((d) => {
          const count = mentions[d.id]?.count ?? 0;
          return (
            <div
              key={d.id}
              role="button"
              tabIndex={0}
              aria-label={`Conversa com ${dmTitle(d)}${count ? `, ${count} mensagens novas` : ''}`}
              className={cls('channel dm-item', activeDm === d.id && 'active', !!unread[d.id] && activeDm !== d.id && 'unread')}
              // Conversa a dois: o menu da pessoa (como no Discord), com "Fechar conversa" no fim.
              {...(!d.group
                ? contextMenuProps(
                    () => [
                      ...memberMenu(d.recipient, DM_SERVER),
                      'sep',
                      { label: 'Fechar conversa', onClick: () => void closeDm(d.id).catch((err) => toast(errorMessage(err))) },
                    ],
                    dmTitle(d),
                    { hideTitle: true },
                  )
                : {})}
              onClick={() => openDm(d.id)}
              onKeyDown={(e) => e.key === 'Enter' && openDm(d.id)}
            >
              <DmAvatar dm={d} size={28} />
              <span className="dm-names">
                <span className="channel-name truncate">
                  {dmTitle(d)}
                  {!d.group && <BotTag user={d.recipient} />}
                </span>
                {d.group && (
                  <span className="dm-sub dim truncate">
                    {d.group.recipients.length + 1} {d.group.recipients.length ? 'membros' : 'membro'}
                  </span>
                )}
              </span>
              {count > 0 && activeDm !== d.id ? (
                <span className="mention-badge" aria-label={`${count} mensagens novas`}>
                  <Roll value={Math.min(count, 99)} />
                </span>
              ) : (
                <button
                  className="dm-close"
                  title="Fechar conversa"
                  aria-label={`Fechar conversa com ${dmTitle(d)}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    void closeDm(d.id).catch((err) => toast(errorMessage(err)));
                  }}
                >
                  <X size={14} />
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function FriendsView() {
  const relationships = useApp((s) => s.relationships);
  const hasServers = useApp((s) => s.servers.length > 0);
  const list = useMemo(
    () => Object.values(relationships).sort((a, b) => a.user.displayName.localeCompare(b.user.displayName, 'pt-BR')),
    [relationships],
  );
  const friends = list.filter((r) => r.kind === 'friend');
  const pending = list.filter((r) => r.kind === 'incoming' || r.kind === 'outgoing');
  const blocked = list.filter((r) => r.kind === 'blocked');
  // Abre na última aba usada (padrão: Comunidades, a tela de estatísticas).
  const [tab, setTabState] = useState<Tab>(() => {
    const saved = localStorage.getItem(HOME_TAB_KEY) as Tab | null;
    return saved && TABS.includes(saved) ? saved : 'communities';
  });
  const setTab = (t: Tab) => {
    setTabState(t);
    localStorage.setItem(HOME_TAB_KEY, t);
  };
  const [filter, setFilter] = useState('');

  const base = tab === 'online' ? friends.filter((r) => r.user.online) : tab === 'all' ? friends : tab === 'blocked' ? blocked : pending;
  const shown = base.filter((r) => {
    const q = filter.trim().toLowerCase();
    return !q || r.user.displayName.toLowerCase().includes(q) || r.user.username.toLowerCase().includes(q);
  });
  const incoming = pending.filter((r) => r.kind === 'incoming').length;

  const tabs: { id: Tab; label: string; count?: number }[] = [
    { id: 'online', label: 'Online' },
    { id: 'all', label: 'Todos' },
    { id: 'pending', label: 'Pendentes', count: incoming },
    ...(blocked.length || tab === 'blocked' ? [{ id: 'blocked' as const, label: 'Bloqueados' }] : []),
  ];

  return (
    <div className="friends">
      <header className="main-header friends-header">
        <MobileMenuButton />
        <Users size={22} className="dim" />
        <h1>Amigos</h1>
        <span className="friends-sep" />
        <nav className="friends-tabs" aria-label="Lista de amigos">
          {tabs.map((t) => (
            <button key={t.id} className={cls('friends-tab', tab === t.id && 'active')} onClick={() => setTab(t.id)}>
              {t.label}
              {!!t.count && <span className="mention-badge">{t.count}</span>}
            </button>
          ))}
        </nav>
        <div className="friends-tabs-right">
          <button className={cls('friends-tab', tab === 'communities' && 'active')} onClick={() => setTab('communities')}>
            Comunidades
          </button>
          <button
            className={cls('friends-tab games', tab === 'games' && 'active')}
            onClick={() => setTab('games')}
            aria-current={tab === 'games' ? 'page' : undefined}
          >
            <Gamepad2 size={16} aria-hidden /> Meus games
          </button>
          <button
            className={cls('friends-tab add icon-only', tab === 'add' && 'active')}
            onClick={() => setTab('add')}
            title="Adicionar amigo"
            aria-label="Adicionar amigo"
          >
            <UserPlus size={18} />
          </button>
        </div>
      </header>

      <div className="friends-body">
        {tab === 'add' ? (
          <AddFriend />
        ) : tab === 'communities' ? (
          <CommunitiesView />
        ) : tab === 'games' ? (
          <MyGamesView />
        ) : (
          <>
            <label className="friends-search">
              <input placeholder="Buscar" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Buscar amigos" />
              <Search size={16} className="dim" />
            </label>
            <h2 className="friends-count">
              {tab === 'online' ? 'Online' : tab === 'all' ? 'Todos os amigos' : tab === 'blocked' ? 'Bloqueados' : 'Pendentes'} — {shown.length}
            </h2>
            {shown.length === 0 ? (
              <EmptyFriends tab={tab} filtered={!!filter.trim()} onAdd={() => setTab('add')} />
            ) : (
              <ul className="friends-list">
                {shown.map((r) => (
                  <FriendRow key={r.user.id} rel={r} />
                ))}
              </ul>
            )}
          </>
        )}
        {!hasServers && tab !== 'communities' && tab !== 'games' && (
          <div className="friends-servers-hint">
            <p className="dim">Você ainda não está em nenhum servidor.</p>
            <div className="welcome-actions">
              <button className="btn primary" onClick={() => openModal({ type: 'createServer' })}>
                <Plus size={16} /> Criar servidor
              </button>
              <button className="btn ghost" onClick={() => openModal({ type: 'createServer', tab: 'join' })}>
                <UserPlus size={16} /> Entrar com convite
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function EmptyFriends({ tab, filtered, onAdd }: { tab: Tab; filtered: boolean; onAdd: () => void }) {
  const text = filtered
    ? 'Ninguém com esse nome.'
    : tab === 'online'
      ? 'Nenhum amigo online agora.'
      : tab === 'all'
        ? 'Você ainda não adicionou ninguém.'
        : tab === 'blocked'
          ? 'Ninguém bloqueado.'
          : 'Nenhum pedido de amizade pendente.';
  return (
    <div className="friends-empty dim">
      <Users size={40} />
      <p>{text}</p>
      {!filtered && (tab === 'online' || tab === 'all') && (
        <button className="btn primary" onClick={onAdd}>
          <UserPlus size={16} /> Adicionar amigo
        </button>
      )}
    </div>
  );
}

function FriendRow({ rel }: { rel: Relationship }) {
  const [busy, setBusy] = useState(false);
  const { user, kind } = rel;
  async function act(fn: () => Promise<unknown>) {
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      toast(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  const subtitle =
    kind === 'incoming'
      ? 'Pedido de amizade recebido'
      : kind === 'outgoing'
        ? 'Pedido de amizade enviado'
        : kind === 'blocked'
          ? 'Bloqueado'
          : PRESENCE_LABEL[presenceOf(user)];

  return (
    <li className="friend-row" {...contextMenuProps(() => memberMenu(user, null), user.displayName, { hideTitle: true })}>
      <Avatar user={user} size={36} status={kind === 'friend' ? presenceOf(user) : undefined} />
      <span className="friend-names">
        <span className="truncate strong">{user.displayName}</span>
        <span className="truncate dim small">
          @{user.username} · {subtitle}
        </span>
      </span>
      <span className="friend-actions">
        {kind === 'friend' && (
          <button
            className="round-btn"
            disabled={busy}
            onClick={() => void act(() => startDm(user.id))}
            title="Mandar mensagem"
            aria-label={`Mandar mensagem para ${user.displayName}`}
          >
            <MessageCircle size={18} />
          </button>
        )}
        {kind === 'incoming' && (
          <button className="round-btn ok" disabled={busy} onClick={() => void act(() => acceptFriend(user.id))} title="Aceitar" aria-label={`Aceitar ${user.displayName}`}>
            <Check size={18} />
          </button>
        )}
        {(kind === 'incoming' || kind === 'outgoing') && (
          <button
            className="round-btn danger"
            disabled={busy}
            onClick={() => void act(() => removeRelationship(user.id))}
            title={kind === 'incoming' ? 'Recusar' : 'Cancelar pedido'}
            aria-label={`${kind === 'incoming' ? 'Recusar' : 'Cancelar pedido para'} ${user.displayName}`}
          >
            <X size={18} />
          </button>
        )}
        {kind === 'blocked' && (
          <button className="btn ghost sm" disabled={busy} onClick={() => void act(() => removeRelationship(user.id))}>
            Desbloquear
          </button>
        )}
        {kind === 'friend' && (
          <button
            className="round-btn danger"
            disabled={busy}
            title="Desfazer amizade"
            aria-label={`Desfazer amizade com ${user.displayName}`}
            onClick={() =>
              openModal({
                type: 'confirm',
                title: 'Desfazer amizade',
                message: `Tirar ${user.displayName} dos seus amigos? Para voltar, um de vocês precisa mandar outro pedido.`,
                confirmLabel: 'Desfazer amizade',
                danger: true,
                onConfirm: () => removeRelationship(user.id),
              })
            }
          >
            <UserMinus size={18} />
          </button>
        )}
      </span>
    </li>
  );
}

function AddFriend() {
  const [username, setUsername] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!username.trim()) return;
    setBusy(true);
    try {
      const rel = await sendFriendRequest(username.trim());
      setResult({
        ok: true,
        text:
          rel.kind === 'friend'
            ? `Você e ${rel.user.displayName} agora são amigos.`
            : `Pedido enviado para ${rel.user.displayName}. Vocês viram amigos quando a pessoa aceitar.`,
      });
      setUsername('');
    } catch (err) {
      setResult({ ok: false, text: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="add-friend">
      <h2>Adicionar amigo</h2>
      <p className="dim">Digite o nome de usuário da pessoa (o que aparece depois do @ no perfil).</p>
      <form className={cls('add-friend-form', result && (result.ok ? 'ok' : 'error'))} onSubmit={(e) => void submit(e)}>
        <input
          autoFocus
          value={username}
          onChange={(e) => {
            setUsername(e.target.value);
            setResult(null);
          }}
          placeholder="nome de usuário"
          aria-label="Nome de usuário"
          maxLength={64}
        />
        <button className="btn primary" disabled={busy || !username.trim()}>
          Mandar pedido
        </button>
      </form>
      {result && <p className={cls('small', result.ok ? 'add-friend-ok' : 'form-error')}>{result.text}</p>}
    </section>
  );
}

/** Botão do cartão de membro: adicionar, aceitar ou ver o estado da amizade. */
export function FriendButton({ user }: { user: { id: string; username: string } }) {
  const kind = useApp((s) => s.relationships[user.id]?.kind);
  const [busy, setBusy] = useState(false);
  async function act(fn: () => Promise<unknown>) {
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      toast(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  if (kind === 'blocked') return null;
  if (kind === 'friend') return <span className="friend-state">Vocês são amigos</span>;
  if (kind === 'outgoing') return <span className="friend-state">Pedido de amizade enviado</span>;
  if (kind === 'incoming') {
    return (
      <button className="btn primary sm friend-btn" disabled={busy} onClick={() => void act(() => acceptFriend(user.id))}>
        <Check size={16} /> Aceitar pedido de amizade
      </button>
    );
  }
  return (
    <button className="btn ghost sm friend-btn" disabled={busy} onClick={() => void act(() => sendFriendRequest(user.username))}>
      <UserPlus size={16} /> Adicionar amigo
    </button>
  );
}

/** Botão do cartão de membro para abrir a conversa privada. */
export function MessageButton({ userId }: { userId: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      className="btn primary sm friend-btn"
      disabled={busy}
      onClick={() => {
        setBusy(true);
        startDm(userId)
          .then(closeModal)
          .catch((err) => {
            toast(errorMessage(err));
            setBusy(false);
          });
      }}
    >
      <MessageCircle size={16} /> Mandar mensagem
    </button>
  );
}

/** Bloquear ou desbloquear alguém (cartão do membro). */
export function BlockButton({ user }: { user: { id: string; displayName: string } }) {
  const blocked = useApp((s) => s.relationships[user.id]?.kind === 'blocked');
  if (blocked) {
    return (
      <button className="btn ghost sm" onClick={() => void removeRelationship(user.id).catch((err) => toast(errorMessage(err)))}>
        Desbloquear
      </button>
    );
  }
  return (
    <button
      className="btn ghost sm danger-text"
      title="Bloquear"
      onClick={() =>
        openModal({
          type: 'confirm',
          title: `Bloquear ${user.displayName}?`,
          message:
            'A pessoa não vai conseguir mandar mensagem direta nem pedido de amizade para você, e a amizade (se houver) é desfeita. ' +
            'As mensagens dela nos servidores aparecem recolhidas. Ela não é avisada.',
          confirmLabel: 'Bloquear',
          danger: true,
          onConfirm: () => blockUser(user.id),
        })
      }
    >
      <Ban size={16} /> Bloquear
    </button>
  );
}
