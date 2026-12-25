/**
 * Início → Comunidades: meus servidores (foto, membros, online e, no hover, os jogos sendo jogados
 * agora por quem está numa chamada do servidor) e os jogos que joguei nesta semana com o tempo de cada um.
 * Superadmin tem três abas: Visão geral (isto), Admin (painel geral do Concord, AdminStats) e
 * Erros de chamada (auditoria das chamadas e lives, VoiceErrors).
 */
import { useEffect, useState, type CSSProperties } from 'react';
import { Gamepad2, LayoutGrid, ShieldCheck, TriangleAlert, Trophy, Users } from 'lucide-react';
import { api } from '../api';
import { selectServer } from '../actions';
import { useApp } from '../state';
import { cls, initials, errorMessage } from '../util';
import { formatLong } from './GameActivity';
import { Avatar } from './Avatar';
import { AdminStatsView } from './AdminStats';
import { VoiceErrorsView } from './VoiceErrors';

interface OverviewGame { name: string; icon: string | null; color: string | null; players: number }
interface OverviewServer { id: string; name: string; iconUrl: string | null; members: number; online: number; games: OverviewGame[] }
interface WeekGame { exe: string; name: string; icon: string | null; color: string | null; totalMs: number; days: number; rank: number; players: number; now: NowPlaying }
interface NowPlaying {
  online: number;
  byServer: { serverId: string; serverName: string; users: { id: string; displayName: string; avatarUrl: string | null; avatarColor: string }[] }[];
}
interface Overview { servers: OverviewServer[]; week: WeekGame[] }

/** Segunda-feira 00:00, no fuso de quem está vendo. */
function weekStart(): number {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.getTime();
}

function GameIcon({ g, size }: { g: { icon: string | null; color: string | null }; size: number }) {
  return (
    <span className="cm-game-icon" style={{ width: size, height: size, background: g.icon ? undefined : (g.color ?? '#5865f2') }}>
      {g.icon ? <img src={g.icon} alt="" draggable={false} /> : <Gamepad2 size={Math.round(size * 0.6)} />}
    </span>
  );
}

function ServerCard({ s }: { s: OverviewServer }) {
  const [pos, setPos] = useState<CSSProperties | null>(null);
  const show = (el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    const left = Math.min(r.left, window.innerWidth - 270);
    setPos(r.bottom + 220 < window.innerHeight ? { top: r.bottom + 6, left } : { bottom: window.innerHeight - r.top + 6, left });
  };
  return (
    <li>
      <button
        type="button"
        className="cm-server"
        onClick={() => void selectServer(s.id)}
        onMouseEnter={(e) => show(e.currentTarget)}
        onMouseLeave={() => setPos(null)}
        onFocus={(e) => show(e.currentTarget)}
        onBlur={() => setPos(null)}
      >
        <span className="cm-server-icon">{s.iconUrl ? <img src={s.iconUrl} alt="" /> : initials(s.name)}</span>
        <span className="cm-server-info">
          <span className="cm-server-name truncate">{s.name}</span>
          <span className="cm-server-stats">
            <span><Users size={12} /> {s.members} {s.members === 1 ? 'membro' : 'membros'}</span>
            <span><i className="cm-dot" /> {s.online} online</span>
          </span>
        </span>
        {s.games.length > 0 && (
          <span className="cm-server-playing" aria-label={`${s.games.length} jogos agora`}>
            {s.games.slice(0, 3).map((g) => <GameIcon key={g.name} g={g} size={36} />)}
          </span>
        )}
      </button>
      {pos && (
        <div className="cm-pop" style={pos} role="tooltip">
          <div className="cm-pop-title">Jogando agora nas chamadas</div>
          {s.games.length === 0 ? (
            <div className="dim cm-pop-empty">Ninguém está jogando numa chamada deste servidor.</div>
          ) : (
            <ul>
              {s.games.map((g) => (
                <li key={g.name} style={{ '--game-color': g.color ?? '#5865f2' } as CSSProperties}>
                  <GameIcon g={g} size={28} />
                  <span className="truncate">{g.name}</span>
                  <span className="cm-pop-count">{g.players} jogando</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </li>
  );
}

/** "● 3 online agora"; no hover, quem está jogando em cada servidor. */
function OnlineNow({ now }: { now: NowPlaying }) {
  const [pos, setPos] = useState<CSSProperties | null>(null);
  if (!now.online) return null;
  const show = (el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    const left = Math.min(r.left, window.innerWidth - 270);
    setPos(r.bottom + 240 < window.innerHeight ? { top: r.bottom + 6, left } : { bottom: window.innerHeight - r.top + 6, left });
  };
  return (
    <span
      className="cm-online-now"
      tabIndex={0}
      onMouseEnter={(e) => show(e.currentTarget)}
      onMouseLeave={() => setPos(null)}
      onFocus={(e) => show(e.currentTarget)}
      onBlur={() => setPos(null)}
    >
      <i className="cm-dot" /> {now.online} online agora
      {pos && (
        <div className="cm-pop" style={pos} role="tooltip">
          {now.byServer.map((s) => (
            <div key={s.serverId} className="cm-pop-server">
              <div className="cm-pop-title">{s.serverName}</div>
              <ul>
                {s.users.map((u) => (
                  <li key={u.id}>
                    <Avatar user={u} size={22} />
                    <span className="truncate">{u.displayName}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </span>
  );
}

const VIEW_KEY = 'communities-view';
type CommunitiesTab = 'overview' | 'admin' | 'errors';
const savedTab = (): CommunitiesTab => {
  const v = localStorage.getItem(VIEW_KEY);
  return v === 'admin' || v === 'errors' ? v : 'overview';
};

export function CommunitiesView() {
  const isAdmin = useApp((s) => s.isAdmin);
  const [view, setView] = useState<CommunitiesTab>(savedTab);
  const pick = (v: CommunitiesTab) => {
    setView(v);
    localStorage.setItem(VIEW_KEY, v);
  };
  if (!isAdmin) return <OverviewView />;
  return (
    <div className="communities">
      <div className="cm-views" role="tablist" aria-label="Comunidades">
        <button type="button" role="tab" aria-selected={view === 'overview'} className={cls('cm-view', view === 'overview' && 'active')} onClick={() => pick('overview')}>
          <LayoutGrid size={16} /> Visão geral
        </button>
        <button type="button" role="tab" aria-selected={view === 'admin'} className={cls('cm-view', view === 'admin' && 'active')} onClick={() => pick('admin')}>
          <ShieldCheck size={16} /> Admin
        </button>
        <button type="button" role="tab" aria-selected={view === 'errors'} className={cls('cm-view', view === 'errors' && 'active')} onClick={() => pick('errors')}>
          <TriangleAlert size={16} /> Erros de chamada
        </button>
      </div>
      {view === 'admin' ? <AdminStatsView /> : view === 'errors' ? <VoiceErrorsView /> : <OverviewView />}
    </div>
  );
}

/** Aba Visão geral: meus servidores e meus jogos da semana. */
function OverviewView() {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () =>
      api<Overview>(`/me/overview?since=${weekStart()}`)
        .then((d) => alive && (setData(d), setError(null)))
        .catch((e) => alive && setError(errorMessage(e)));
    void load();
    const t = setInterval(load, 30_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);
  if (error && !data) return <p className="dim">{error}</p>;
  if (!data) return <p className="dim">Carregando…</p>;
  const max = Math.max(1, ...data.week.map((g) => g.totalMs));
  const total = data.week.reduce((n, g) => n + g.totalMs, 0);
  return (
    <div className="communities">
      <h2 className="friends-count">Servidores — {data.servers.length}</h2>
      {data.servers.length === 0 ? (
        <p className="dim">Você ainda não está em nenhum servidor.</p>
      ) : (
        <ul className="cm-servers">
          {data.servers.map((s) => <ServerCard key={s.id} s={s} />)}
        </ul>
      )}

      <h2 className="friends-count">
        Seus jogos nesta semana{total > 0 && <> — {formatLong(total)}</>}
      </h2>
      {data.week.length === 0 ? (
        <p className="dim">Nenhum jogo nesta semana. Com o app desktop aberto, o que você jogar aparece aqui.</p>
      ) : (
        <ul className="cm-week">
          {data.week.map((g) => (
            <li key={g.exe} style={{ '--game-color': g.color ?? '#5865f2' } as CSSProperties}>
              <GameIcon g={g} size={40} />
              <span className="cm-week-info">
                <span className="cm-week-head">
                  <b className="truncate">{g.name}</b>
                  <span className="cm-week-time">{formatLong(g.totalMs)}</span>
                  <OnlineNow now={g.now} />
                </span>
                <span className="cm-week-bar"><span style={{ width: `${(g.totalMs / max) * 100}%` }} /></span>
                <span className="cm-week-foot">
                  <span className="cm-week-days dim">{g.days === 1 ? 'em 1 dia' : `em ${g.days} dias`}</span>
                  {g.rank > 0 && (
                    <span className={cls('cm-week-rank', g.rank <= 3 && `top${g.rank}`)}>
                      <Trophy size={12} /> Rank global: <b>{g.rank}º lugar</b> <span className="dim">de {g.players}</span>
                    </span>
                  )}
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
