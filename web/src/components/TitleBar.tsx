import { useEffect, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, ArrowRight, AtSign, Building2, Dices, CircleHelp, Copy, Download, Hash, Minus, Sparkles, Square, Star, Users, Volume2, X } from 'lucide-react';
import { openWhatsNew } from './WhatsNew';
import { OFFICE_VIEW } from '../office/store';
import { TABLE_VIEW } from '../table/store';
import { dmTitle, goHome, openDm, selectChannel, selectServer } from '../actions';
import { DM_SERVER, openModal, useApp } from '../state';
import { cls } from '../util';
import { desktopInvoke, isDesktopApp } from './DesktopApp';
import { InboxButton } from './Inbox';

/**
 * Barra de título própria do app desktop (a janela não tem a moldura branca do Windows).
 * Só aparece quando o app avisa que tirou a moldura (`__CONCORD_TITLEBAR__`): versões antigas do
 * app continuam com a barra do Windows e não ficam com duas barras.
 *
 * Arrastar a barra move a janela e o clique duplo maximiza. Não usa o data-tauri-drag-region do Tauri:
 * ele pede o arrasto já no clique e, num clique rápido, o botão é solto antes do pedido chegar; o Windows
 * fica "segurando" a janela até o próximo clique, que maximiza ou restaura (encaixe no topo da tela).
 * Aqui o arrasto só começa quando o mouse anda com o botão apertado.
 */
export function hasTitleBar(): boolean {
  return isDesktopApp() && '__CONCORD_TITLEBAR__' in window;
}

if (hasTitleBar()) document.documentElement.dataset.titlebar = '';

// ---------------------------------------------------------------------------
// Voltar / avançar entre as telas visitadas (amigos, conversas, canais)
// ---------------------------------------------------------------------------

type Place = { serverId: string | null; channelId: string | null };
const keyOf = (p: Place) => `${p.serverId ?? ''}:${p.channelId ?? ''}`;

const nav = { stack: [] as Place[], index: -1, jumping: false };
const listeners = new Set<() => void>();
let snapshot = { back: false, forward: false };

function emit() {
  snapshot = { back: nav.index > 0, forward: nav.index < nav.stack.length - 1 };
  listeners.forEach((l) => l());
}

function currentPlace(): Place {
  const s = useApp.getState();
  const serverId = s.activeServerId;
  return { serverId, channelId: serverId ? (s.activeChannelByServer[serverId] ?? null) : null };
}

function record() {
  if (!useApp.getState().me) return;
  const place = currentPlace();
  const top = nav.stack[nav.index];
  if (top && keyOf(top) === keyOf(place)) return;
  // Servidor aberto sem canal escolhido ainda: o canal chega logo em seguida e substitui.
  if (top && top.serverId === place.serverId && top.serverId && !top.channelId) nav.stack[nav.index] = place;
  else if (nav.jumping) nav.stack[nav.index] = place;
  else {
    nav.stack = nav.stack.slice(0, nav.index + 1);
    nav.stack.push(place);
    if (nav.stack.length > 100) nav.stack.shift();
    nav.index = nav.stack.length - 1;
  }
  emit();
}

let started = false;
function startHistory() {
  if (started) return;
  started = true;
  record();
  useApp.subscribe((s, prev) => {
    if (s.activeServerId !== prev.activeServerId || s.activeChannelByServer !== prev.activeChannelByServer || s.me !== prev.me) record();
  });
}

function go(step: -1 | 1) {
  const target = nav.stack[nav.index + step];
  if (!target) return;
  nav.index += step;
  nav.jumping = true;
  const { details, dms } = useApp.getState();
  try {
    if (!target.serverId) goHome();
    else if (target.serverId === DM_SERVER) {
      if (target.channelId && dms.some((d) => d.id === target.channelId)) openDm(target.channelId);
      else goHome();
    } else if (target.channelId && details[target.serverId]?.channels.some((c) => c.id === target.channelId)) {
      selectChannel(target.serverId, target.channelId);
    } else void selectServer(target.serverId);
  } finally {
    nav.jumping = false;
  }
  emit();
}

function useNavState() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => snapshot,
  );
}

// ---------------------------------------------------------------------------
// Tela atual (ícone + nome no meio da barra)
// ---------------------------------------------------------------------------

function useCurrentTitle(): { icon: React.ReactNode; title: string } {
  const me = useApp((s) => s.me);
  const serverId = useApp((s) => s.activeServerId);
  const channelId = useApp((s) => (serverId ? s.activeChannelByServer[serverId] : undefined));
  const channel = useApp((s) => (serverId && channelId ? s.details[serverId]?.channels.find((c) => c.id === channelId) : undefined));
  const dm = useApp((s) => (serverId === DM_SERVER && channelId ? s.dms.find((d) => d.id === channelId) : undefined));
  const serverName = useApp((s) => (serverId && serverId !== DM_SERVER ? s.servers.find((x) => x.id === serverId)?.name : undefined));

  if (!me) return { icon: null, title: 'Concord' };
  if (!serverId) return { icon: <Users size={16} />, title: 'Amigos' };
  if (serverId === DM_SERVER) {
    if (dm) return { icon: dm.group ? <Users size={16} /> : <AtSign size={16} />, title: dmTitle(dm) };
    return { icon: <Users size={16} />, title: 'Amigos' };
  }
  if (channel) {
    const icon = channel.type === 'voice' ? <Volume2 size={16} /> : <Hash size={16} />;
    return { icon, title: serverName ? `${channel.name} · ${serverName}` : channel.name };
  }
  if (channelId === OFFICE_VIEW) return { icon: <Building2 size={16} />, title: serverName ? `Escritório · ${serverName}` : 'Escritório' };
  if (channelId === TABLE_VIEW) return { icon: <Dices size={16} />, title: serverName ? `Mesa · ${serverName}` : 'Mesa' };
  return { icon: null, title: serverName ?? 'Concord' };
}

// ---------------------------------------------------------------------------
// A barra
// ---------------------------------------------------------------------------

const win = (cmd: string) => desktopInvoke(`plugin:window|${cmd}`, { label: 'main' }).catch(() => undefined);

function useMaximized(): boolean {
  const [maximized, setMaximized] = useState(false);
  useEffect(() => {
    let alive = true;
    const check = () =>
      void desktopInvoke<boolean>('plugin:window|is_maximized', { label: 'main' })
        .then((m) => alive && setMaximized(m))
        .catch(() => undefined);
    check();
    window.addEventListener('resize', check);
    return () => {
      alive = false;
      window.removeEventListener('resize', check);
    };
  }, []);
  return maximized;
}

/** Clicou na barra mesmo (não num botão dela)? */
const onBar = (e: React.MouseEvent) => e.button === 0 && !(e.target as HTMLElement).closest('button, a, input, [role=button], .pins-panel');

function useWindowDrag() {
  const [start, setStart] = useState<{ x: number; y: number } | null>(null);
  useEffect(() => {
    if (!start) return;
    const onMove = (e: MouseEvent) => {
      if (!(e.buttons & 1)) return setStart(null);
      if (Math.abs(e.screenX - start.x) + Math.abs(e.screenY - start.y) < 4) return;
      setStart(null);
      void win('start_dragging');
    };
    const onUp = () => setStart(null);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [start]);
  return {
    onMouseDown: (e: React.MouseEvent) => {
      if (!onBar(e)) return;
      e.preventDefault();
      setStart({ x: e.screenX, y: e.screenY });
    },
    onDoubleClick: (e: React.MouseEvent) => {
      if (onBar(e)) void win('toggle_maximize');
    },
  };
}

// ---------------------------------------------------------------------------
// Versão do executável e atualização pronta para instalar
// ---------------------------------------------------------------------------

type AppInfo = { version: string; update: string | null };

function useAppInfo(): AppInfo | null {
  const [info, setInfo] = useState<AppInfo | null>(null);
  useEffect(() => {
    let alive = true;
    void desktopInvoke<AppInfo>('app_info')
      .then((i) => alive && setInfo(i))
      .catch(() => undefined); // app antigo: sem versão nem botão
    // O app avisa quando termina de baixar uma versão nova.
    const w = window as unknown as { __concordUpdate?: (v: string | null) => void };
    w.__concordUpdate = (update) => setInfo((i) => (i ? { ...i, update } : i));
    return () => {
      alive = false;
      delete w.__concordUpdate;
    };
  }, []);
  return info;
}

function UpdateButton({ version }: { version: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className="titlebar-btn titlebar-update"
      disabled={busy}
      onClick={() => {
        setBusy(true);
        void desktopInvoke('install_update').catch(() => setBusy(false));
      }}
      title={`Atualizar para a versão ${version} (o Concord reabre sozinho)`}
      aria-label={`Atualizar o Concord para a versão ${version}`}
    >
      <Download size={16} />
    </button>
  );
}

function TitleBarInner() {
  const me = useApp((s) => s.me);
  const { back, forward } = useNavState();
  const { icon, title } = useCurrentTitle();
  const maximized = useMaximized();
  const drag = useWindowDrag();
  const info = useAppInfo();

  useEffect(() => {
    startHistory();
    // Avisa o app que a página desenhou a barra: ele mantém a janela sem a moldura do Windows.
    void desktopInvoke('titlebar_ready').catch(() => undefined);
  }, []);

  // Botões laterais do mouse (voltar/avançar), como num navegador.
  useEffect(() => {
    const onMouse = (e: MouseEvent) => {
      if (e.button === 3 || e.button === 4) {
        e.preventDefault();
        go(e.button === 3 ? -1 : 1);
      }
    };
    window.addEventListener('mouseup', onMouse);
    return () => window.removeEventListener('mouseup', onMouse);
  }, []);

  return (
    <header className="titlebar" {...drag}>
      <div className="titlebar-side">
        {me && (
          <>
            <button type="button" className="titlebar-btn" disabled={!back} onClick={() => go(-1)} title="Voltar" aria-label="Voltar">
              <ArrowLeft size={16} />
            </button>
            <button type="button" className="titlebar-btn" disabled={!forward} onClick={() => go(1)} title="Avançar" aria-label="Avançar">
              <ArrowRight size={16} />
            </button>
          </>
        )}
      </div>
      <div className="titlebar-title">
        {icon && <span className="titlebar-icon">{icon}</span>}
        <span className="truncate">{title}</span>
      </div>
      <div className="titlebar-side right">
        {info?.update && <UpdateButton version={info.update} />}
        {me && (
          <>
            <InboxButton compact />
            <button type="button" className="titlebar-btn titlebar-ideas" data-ideas-star onClick={() => openModal({ type: 'ideas' })} title="Ideias da comunidade" aria-label="Ideias da comunidade">
              <Star size={16} />
            </button>
            <button type="button" className="titlebar-btn" onClick={() => openWhatsNew(true)} title="Novidades do Concord" aria-label="Novidades do Concord">
              <Sparkles size={16} />
            </button>
            <button type="button" className="titlebar-btn" onClick={() => openModal({ type: 'shortcuts' })} title="Ajuda e atalhos (Ctrl+/)" aria-label="Ajuda e atalhos">
              <CircleHelp size={16} />
            </button>
          </>
        )}
        {info && (
          <span className="titlebar-version" title="Versão do app instalado">
            v{info.version}
          </span>
        )}
        <span className="titlebar-sep" aria-hidden />
        <button type="button" className="titlebar-win" onClick={() => win('minimize')} title="Minimizar" aria-label="Minimizar">
          <Minus size={16} />
        </button>
        <button type="button" className="titlebar-win" onClick={() => win('toggle_maximize')} title={maximized ? 'Restaurar' : 'Maximizar'} aria-label={maximized ? 'Restaurar' : 'Maximizar'}>
          {maximized ? <Copy size={13} style={{ transform: 'scaleX(-1)' }} /> : <Square size={13} />}
        </button>
        <button type="button" className={cls('titlebar-win', 'close')} onClick={() => win('close')} title="Fechar" aria-label="Fechar">
          <X size={17} />
        </button>
      </div>
    </header>
  );
}

/** Fica fora do #root (não cresce nem diminui com a escala da interface). */
export function TitleBar() {
  if (!hasTitleBar()) return null;
  return createPortal(<TitleBarInner />, document.body);
}
