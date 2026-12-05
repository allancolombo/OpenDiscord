/**
 * "Fulano iniciou tal jogo" (estilo Steam): um amigo que está numa chamada abriu um jogo pelo app
 * desktop. O servidor só manda quando o amigo está online ou ausente e já estava na chamada; aqui
 * o meu "não perturbe" segura o aviso. O servidor e o canal só vêm quando são servidores em comum.
 */
import { useEffect, type CSSProperties } from 'react';
import { create } from 'zustand';
import { Gamepad2, Volume2, X } from 'lucide-react';
import { useBadgeNotices } from '../badges';
import { useNotify } from '../notify';
import { useApp } from '../state';
import type { User } from '../types';
import { Avatar } from './Avatar';
import { isDesktopApp, showOverlayToast } from './DesktopApp';

export interface FriendGamePlace {
  serverId: string;
  serverName: string;
  /** null: o amigo está num canal que eu não vejo (aparece só o servidor) */
  channelId: string | null;
  channelName: string | null;
}

export interface FriendGameMsg {
  user: User;
  game: { name: string; icon: string | null; color: string | null };
  place: FriendGamePlace | null;
}

interface Notice extends FriendGameMsg {
  key: number;
}

const SHOW_MS = 8000;
const MAX_ON_SCREEN = 3;

const useFriendGames = create<Notice[]>(() => []);
let nextKey = 0;

const dismiss = (key: number) => useFriendGames.setState((list) => list.filter((n) => n.key !== key), true);

/** "em 🔊 Geral · Servidor X", "no servidor X" ou nada (sem servidor em comum). */
export function placeText(place: FriendGamePlace | null): string {
  if (!place) return '';
  return place.channelName ? `em ${place.channelName} · ${place.serverName}` : `no servidor ${place.serverName}`;
}

/** Com a janela escondida ou sem foco, vira notificação do sistema (se a pessoa ligou). */
function systemNotification(msg: FriendGameMsg, onClick: () => void): boolean {
  const { enabled } = useNotify.getState();
  if (!enabled || typeof Notification === 'undefined' || Notification.permission !== 'granted') return false;
  try {
    const where = placeText(msg.place);
    const n = new Notification(`${msg.user.displayName} iniciou ${msg.game.name}`, {
      body: where ? where.charAt(0).toUpperCase() + where.slice(1) : 'Jogando agora',
      icon: msg.user.avatarUrl ?? undefined,
      // Um aviso por amigo: abrir outro jogo substitui o anterior.
      tag: `friend-game-${msg.user.id}`,
    });
    n.onclick = () => {
      window.focus();
      onClick();
      n.close();
    };
    return true;
  } catch {
    return false;
  }
}

let openServer: (serverId: string) => void = () => {};
/** Para o clique abrir o servidor sem import circular com actions. */
export function setFriendGameOpener(fn: (serverId: string) => void) {
  openServer = fn;
}

export function pushFriendGame(msg: FriendGameMsg) {
  const s = useApp.getState();
  if (s.myStatus === 'dnd' || msg.user.id === s.me?.id) return;
  if (!isDesktopApp()) return showHere(msg);
  // App desktop com um jogo em tela cheia na frente: o aviso aparece por cima do jogo.
  const where = placeText(msg.place);
  void showOverlayToast({
    who: msg.user.id,
    name: msg.user.displayName,
    game: msg.game.name,
    place: where ? where.charAt(0).toUpperCase() + where.slice(1) : null,
    avatarUrl: msg.user.avatarUrl,
    color: msg.user.avatarColor ?? null,
    gameIcon: msg.game.icon,
    gameColor: msg.game.color,
  }).then((shown) => shown || showHere(msg));
}

/** Notificação do sistema (janela escondida ou sem foco) ou o aviso no canto do app. */
function showHere(msg: FriendGameMsg) {
  const open = () => msg.place && openServer(msg.place.serverId);
  if ((document.hidden || !document.hasFocus()) && systemNotification(msg, open)) return;
  useFriendGames.setState((list) => {
    // Várias abas ou o mesmo amigo de novo: fica só o aviso mais novo dele.
    const rest = list.filter((n) => n.user.id !== msg.user.id);
    return [...rest, { ...msg, key: ++nextKey }].slice(-MAX_ON_SCREEN);
  }, true);
}

function FriendGameCard({ n }: { n: Notice }) {
  useEffect(() => {
    const t = window.setTimeout(() => dismiss(n.key), SHOW_MS);
    return () => window.clearTimeout(t);
  }, [n.key]);
  const { user, game, place } = n;
  const accent = game.color ?? 'var(--accent)';
  const body = (
    <>
      <span className="fg-avatar">
        <Avatar user={user} size={44} />
        <span className="fg-game" style={{ background: game.color ?? '#5865f2' }} aria-hidden>
          {game.icon ? <img src={game.icon} alt="" draggable={false} /> : <Gamepad2 size={13} />}
        </span>
      </span>
      <span className="fg-text">
        <span className="fg-line">
          <strong>{user.displayName}</strong> iniciou
        </span>
        <strong className="fg-name">{game.name}</strong>
        {place && (
          <span className="fg-place">
            {place.channelName && <Volume2 size={12} aria-hidden />}
            {placeText(place)}
          </span>
        )}
      </span>
    </>
  );
  return (
    <div className="fg-notice" role="status" style={{ '--fg-accent': accent } as CSSProperties}>
      {place ? (
        <button
          type="button"
          className="fg-body"
          title={`Abrir ${place.serverName}`}
          onClick={() => {
            dismiss(n.key);
            openServer(place.serverId);
          }}
        >
          {body}
        </button>
      ) : (
        <div className="fg-body">{body}</div>
      )}
      <button type="button" className="icon-btn" aria-label="Fechar aviso" onClick={() => dismiss(n.key)}>
        <X size={15} />
      </button>
    </div>
  );
}

/** Pilha no canto de baixo à direita (sobe quando o aviso de insígnia está na tela). */
export function FriendGameHost() {
  const list = useFriendGames();
  const badge = useBadgeNotices((l) => l.length > 0);
  if (!list.length) return null;
  return (
    <div className={badge ? 'fg-stack raised' : 'fg-stack'}>
      {list.map((n) => (
        <FriendGameCard key={n.key} n={n} />
      ))}
    </div>
  );
}
