/**
 * Início › Comunidades › Admin (só superadmin): como o Concord todo foi usado num período.
 * Os números do topo comparam com o mesmo trecho do período anterior; depois vêm a gente online ao
 * longo do tempo, os servidores com mais gente online por mais tempo, quem mais usa, os jogos mais
 * jogados e os horários de pico. Atualiza sozinho a cada minuto e exporta tudo em CSV.
 */
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { Activity, ArrowDown, ArrowUp, Clock, Download, Gamepad2, Headphones, Info, LoaderCircle, MessageSquare, Users } from 'lucide-react';
import { api } from '../api';
import { selectServer } from '../actions';
import type { User } from '../types';
import { cls, errorMessage, initials } from '../util';
import { toast } from '../state';
import { Avatar } from './Avatar';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

interface Period {
  id: 'today' | '7d' | '30d' | '90d';
  label: string;
  days: number;
  vs: string;
}
const PERIODS: Period[] = [
  { id: 'today', label: 'Hoje', days: 1, vs: 'vs. ontem até esta hora' },
  { id: '7d', label: '7 dias', days: 7, vs: 'vs. os 7 dias antes' },
  { id: '30d', label: '30 dias', days: 30, vs: 'vs. os 30 dias antes' },
  { id: '90d', label: '90 dias', days: 90, vs: 'vs. os 90 dias antes' },
];
const PERIOD_KEY = 'admin-stats-period';

interface Summary {
  active: number;
  usageMs: number;
  voiceMs: number;
  gamesMs: number;
  games: number;
  peak: { online: number; at: number } | null;
  messages: number;
}
interface StatsServer { id: string; name: string; iconUrl: string | null; members: number; personMs: number; avgOnline: number; peak: number; voiceMs: number }
interface StatsUser { user: User; usageMs: number; voiceMs: number; gamesMs: number; platform: string | null; online: boolean; lastSeen: number | null }
interface StatsGame { name: string; icon: string | null; color: string | null; ms: number; players: number }
interface Stats {
  from: number;
  to: number;
  bucket: number;
  heatFrom: number;
  /** Primeiro registro de tempo de uso (user_usage) e de gente online (app_stats); null = nenhum ainda. */
  since: { usage: number | null; online: number | null };
  accounts: number;
  newAccounts: number;
  current: Summary;
  previous: Summary;
  timeline: { at: number; online: number; inVoice: number }[];
  /** [dia da semana, 0 = domingo][hora]: média de gente online; null = sem amostra. */
  heat: (number | null)[][];
  servers: StatsServer[];
  users: StatsUser[];
  games: StatsGame[];
}

/** De meia-noite (no fuso de quem vê) de `days - 1` dias atrás até agora; o anterior é o mesmo trecho `days` dias antes. */
function rangeOf(days: number) {
  const now = Date.now();
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - (days - 1));
  const from = start.getTime();
  return { from, to: now, prevFrom: from - days * DAY, prevTo: now - days * DAY };
}

const WEEK = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const pad = (n: number) => String(n).padStart(2, '0');
const dm = (t: number) => {
  const d = new Date(t);
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}`;
};
const hm = (t: number) => {
  const d = new Date(t);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const dayLabel = (t: number) => `${WEEK[new Date(t).getDay()]} ${dm(t)}`;
const nf = (n: number, digits = 0) => n.toLocaleString('pt-BR', { minimumFractionDigits: digits, maximumFractionDigits: digits });

/** "45 min", "12,5 h", "1.234 h". */
function hoursLabel(ms: number) {
  if (ms < HOUR) return `${Math.round(ms / MIN)} min`;
  const h = ms / HOUR;
  return h < 100 ? `${nf(h, 1)} h` : `${nf(Math.round(h))} h`;
}
/** Média de gente online: inteiro a partir de 10, senão com uma casa. */
const avgLabel = (v: number) => (v >= 10 ? nf(Math.round(v)) : nf(v, 1));

function startOfToday() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** "hoje às 21:40", "ontem às 22:10", "sáb 28/11 às 22:10". */
function whenLabel(t: number) {
  const today = startOfToday();
  if (t >= today) return `hoje às ${hm(t)}`;
  if (t >= today - DAY) return `ontem às ${hm(t)}`;
  return `${dayLabel(t)} às ${hm(t)}`;
}

function rangeLabel(from: number, to: number) {
  return from >= startOfToday() ? `hoje, ${dm(to)}` : `${dm(from)} a ${dm(to)}`;
}

function seenLabel(t: number | null, now: number) {
  if (!t) return '—';
  const diff = now - t;
  if (diff < 5 * MIN) return 'agora há pouco';
  if (diff < HOUR) return `há ${Math.round(diff / MIN)} min`;
  if (diff < DAY) return `há ${Math.round(diff / HOUR)} h`;
  if (diff < 2 * DAY) return 'ontem';
  if (diff < 30 * DAY) return `há ${Math.round(diff / DAY)} dias`;
  return dm(t);
}

export function AdminStatsView() {
  const [period, setPeriod] = useState<Period>(() => PERIODS.find((p) => p.id === localStorage.getItem(PERIOD_KEY)) ?? PERIODS[1]);
  const [data, setData] = useState<{ period: Period['id']; stats: Stats; prevFrom: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    localStorage.setItem(PERIOD_KEY, period.id);
    let alive = true;
    const load = () => {
      const r = rangeOf(period.days);
      const tz = -new Date().getTimezoneOffset();
      api<Stats>(`/admin/stats?from=${r.from}&to=${r.to}&prevFrom=${r.prevFrom}&prevTo=${r.prevTo}&tz=${tz}`)
        .then((stats) => {
          if (!alive) return;
          setData({ period: period.id, stats, prevFrom: r.prevFrom });
          setError(null);
        })
        .catch((e) => alive && setError(errorMessage(e)));
    };
    load();
    const t = setInterval(load, 60_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [period]);

  const s = data?.stats;
  const stale = !!data && data.period !== period.id;
  return (
    <div className="ast">
      <div className="ast-head">
        <div className="ast-title">
          <h2>Painel geral do Concord</h2>
          <span>{s ? `Todos os servidores e contas · ${rangeLabel(s.from, s.to)} · atualiza sozinho a cada minuto` : 'Todos os servidores e contas'}</span>
        </div>
        <div className="audit-blocks ast-periods" role="tablist" aria-label="Período">
          {PERIODS.map((p) => (
            <button key={p.id} type="button" role="tab" aria-selected={p.id === period.id} className={cls('audit-block', p.id === period.id && 'active')} onClick={() => setPeriod(p)}>
              {p.label}
            </button>
          ))}
        </div>
        <button type="button" className="ast-export" disabled={!s || stale} onClick={() => s && exportCsv(s, period)}>
          <Download size={15} /> Exportar CSV
        </button>
      </div>
      <VoiceModeCard />
      {error && <div className="form-error">{error}</div>}
      {!s && !error && <LoaderCircle size={20} className="spin dim" />}
      {s && data && (
        <div className={cls('ast-body', stale && 'stale')}>
          <Body s={s} period={PERIODS.find((p) => p.id === data.period)!} prevFrom={data.prevFrom} />
        </div>
      )}
    </div>
  );
}

function Body({ s, period, prevFrom }: { s: Stats; period: Period; prevFrom: number }) {
  const now = Date.now();
  const c = s.current;
  const p = s.previous;
  // Tempo de uso, pessoas ativas e pico só comparam se já havia registro no começo do período anterior.
  const usageOk = s.since.usage !== null && s.since.usage <= prevFrom;
  const onlineOk = s.since.online !== null && s.since.online <= prevFrom;
  const starts = [s.since.usage, s.since.online].filter((v): v is number => v !== null);
  const recordedSince = starts.length === 2 ? Math.max(...starts) : null;
  const partial = recordedSince === null || recordedSince > s.from + HOUR;
  const maxServer = Math.max(1, ...s.servers.map((v) => v.personMs));
  const maxGame = Math.max(1, ...s.games.map((g) => g.ms));

  return (
    <>
      {partial && (
        <p className="ast-notice">
          <Info size={15} />
          <span>
            {recordedSince === null
              ? 'O tempo de uso por pessoa, o pico e o gráfico de gente online começam a ser registrados agora: em alguns minutos aparecem os primeiros números.'
              : `O tempo de uso por pessoa, o pico e o gráfico de gente online são registrados desde ${whenLabel(recordedSince)}; antes disso esses números ficam incompletos.`}{' '}
            Jogos, mensagens e o ranking de servidores já vêm de antes.
          </span>
        </p>
      )}

      <div className="ast-tiles">
        <Tile icon={<Users size={14} />} label="Pessoas ativas" value={nf(c.active)} note={`de ${nf(s.accounts)} contas · ${s.accounts ? Math.round((c.active / s.accounts) * 100) : 0}%`}>
          <Delta cur={c.active} prev={p.active} ok={usageOk} vs={period.vs} />
        </Tile>
        <Tile icon={<Clock size={14} />} label="Tempo de uso" value={hoursLabel(c.usageMs)} note={c.active ? `média de ${hoursLabel(c.usageMs / c.active)} por pessoa` : 'ninguém no período'}>
          <Delta cur={c.usageMs} prev={p.usageMs} ok={usageOk} vs={period.vs} />
        </Tile>
        <Tile icon={<Headphones size={14} />} label="Em chamada" value={hoursLabel(c.voiceMs)} note={c.usageMs ? `${Math.min(100, Math.round((c.voiceMs / c.usageMs) * 100))}% do tempo de uso` : 'sem tempo de uso registrado'}>
          <Delta cur={c.voiceMs} prev={p.voiceMs} ok={usageOk} vs={period.vs} />
        </Tile>
        <Tile icon={<Gamepad2 size={14} />} label="Jogando" value={hoursLabel(c.gamesMs)} note={c.games === 1 ? '1 jogo' : `${nf(c.games)} jogos diferentes`}>
          <Delta cur={c.gamesMs} prev={p.gamesMs} ok vs={period.vs} />
        </Tile>
        <Tile icon={<Activity size={14} />} label="Pico de gente online" value={c.peak ? nf(c.peak.online) : '—'} note={c.peak ? `ao mesmo tempo · ${whenLabel(c.peak.at)}` : 'sem amostras ainda'}>
          <Delta cur={c.peak?.online ?? 0} prev={p.peak?.online ?? 0} ok={onlineOk} vs={period.vs} abs />
        </Tile>
        <Tile icon={<MessageSquare size={14} />} label="Mensagens" value={nf(c.messages)} note={`${nf(s.newAccounts)} ${s.newAccounts === 1 ? 'conta nova' : 'contas novas'} no período`}>
          <Delta cur={c.messages} prev={p.messages} ok vs={period.vs} />
        </Tile>
      </div>

      <section className="ast-card">
        <div className="ast-card-head">
          <h3>Gente online ao longo do tempo</h3>
          <span className="ast-sub">no Concord todo, cada pessoa conta uma vez · média a cada {bucketLabel(s.bucket)}</span>
          <span className="ast-legend">
            <span><i className="ast-key on" />Online</span>
            <span><i className="ast-key voice" />Em chamada</span>
          </span>
        </div>
        <OnlineChart s={s} />
      </section>

      <section className="ast-card">
        <div className="ast-card-head">
          <h3>Servidores com mais gente online por mais tempo</h3>
          <span className="ast-sub">“Tempo somado” = o tempo de cada pessoa online no servidor, somado (2 pessoas por 1 h = 2 h). Superadmin só conta onde está em chamada.</span>
        </div>
        {s.servers.length === 0 ? (
          <p className="dim small">Nenhum servidor teve gente online no período.</p>
        ) : (
          <div className="ast-table-wrap">
            <div className="ast-table ast-servers" role="table" aria-label="Servidores com mais gente online">
              <div className="ast-row ast-th" role="row">
                <span role="columnheader">#</span>
                <span role="columnheader">Servidor</span>
                <span role="columnheader">Tempo somado online</span>
                <span role="columnheader" className="r">Média online</span>
                <span role="columnheader" className="r">Pico</span>
                <span role="columnheader" className="r">Em chamada</span>
                <span role="columnheader" className="r">Membros</span>
              </div>
              {s.servers.map((v, i) => (
                <div key={v.id} className="ast-row" role="row">
                  <span role="cell" className="ast-rank">{i + 1}</span>
                  <span role="cell">
                    <button type="button" className="ast-server" onClick={() => void selectServer(v.id)} title="Abrir o servidor">
                      <span className="ast-server-icon">{v.iconUrl ? <img src={v.iconUrl} alt="" /> : initials(v.name)}</span>
                      <b className="truncate">{v.name}</b>
                    </button>
                  </span>
                  <span role="cell" className="ast-bar-cell">
                    <span className="ast-bar">
                      <span style={{ width: `${(v.personMs / maxServer) * 100}%` }} />
                    </span>
                    <b>{hoursLabel(v.personMs)}</b>
                  </span>
                  <span role="cell" className="r">{avgLabel(v.avgOnline)}</span>
                  <span role="cell" className="r">{nf(v.peak)}</span>
                  <span role="cell" className="r">{hoursLabel(v.voiceMs)}</span>
                  <span role="cell" className="r dim">{nf(v.members)}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      <div className="ast-split">
        <section className="ast-card">
          <div className="ast-card-head">
            <h3>Quem mais usa</h3>
            <span className="ast-sub">tempo com o app aberto e em uso (ausente não conta)</span>
          </div>
          {s.users.length === 0 ? (
            <p className="dim small">Ninguém com tempo de uso registrado no período.</p>
          ) : (
            <div className="ast-table-wrap">
              <div className="ast-table ast-users" role="table" aria-label="Quem mais usa">
                <div className="ast-row ast-th" role="row">
                  <span role="columnheader">Pessoa</span>
                  <span role="columnheader" className="r">Uso</span>
                  <span role="columnheader" className="r">Chamada</span>
                  <span role="columnheader" className="r">Jogando</span>
                  <span role="columnheader">Visto</span>
                </div>
                {s.users.map((u) => (
                  <div key={u.user.id} className="ast-row" role="row">
                    <span role="cell" className="ast-person">
                      <Avatar user={u.user} size={28} />
                      <span className="ast-person-text">
                        <b className="truncate">{u.user.displayName}</b>
                        <span className="truncate">{u.platform ?? '—'}</span>
                      </span>
                    </span>
                    <span role="cell" className="r strong">{hoursLabel(u.usageMs)}</span>
                    <span role="cell" className="r">{hoursLabel(u.voiceMs)}</span>
                    <span role="cell" className="r">{u.gamesMs ? hoursLabel(u.gamesMs) : '—'}</span>
                    <span role="cell" className={cls('ast-seen', u.online && 'online')}>
                      {u.online ? (
                        <>
                          <i className="cm-dot" /> online agora
                        </>
                      ) : (
                        seenLabel(u.lastSeen, now)
                      )}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>

        <section className="ast-card">
          <div className="ast-card-head">
            <h3>Jogos mais jogados</h3>
            <span className="ast-sub">horas somadas de todo mundo</span>
          </div>
          {s.games.length === 0 ? (
            <p className="dim small">Ninguém jogou no período (só conta com o app desktop aberto).</p>
          ) : (
            <ul className="ast-games">
              {s.games.map((g) => (
                <li key={g.name}>
                  <span className="cm-game-icon" style={{ width: 34, height: 34, background: g.icon ? undefined : (g.color ?? 'var(--accent)') }}>
                    {g.icon ? <img src={g.icon} alt="" draggable={false} /> : <Gamepad2 size={20} />}
                  </span>
                  <span className="ast-game-info">
                    <span className="ast-game-head">
                      <b className="truncate">{g.name}</b>
                      <b className="ast-num">{hoursLabel(g.ms)}</b>
                      <span className="dim">{g.players === 1 ? '1 pessoa' : `${g.players} pessoas`}</span>
                    </span>
                    <span className="ast-bar">
                      <span style={{ width: `${(g.ms / maxGame) * 100}%` }} />
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section className="ast-card">
        <div className="ast-card-head">
          <h3>Horários de pico</h3>
          <span className="ast-sub">
            média de gente online por dia da semana e hora · {s.heatFrom < s.from ? 'últimos 7 dias' : 'no período'} · passe o mouse num quadrinho
          </span>
        </div>
        <Heatmap s={s} />
      </section>
    </>
  );
}

function Tile({ icon, label, value, note, children }: { icon: ReactNode; label: string; value: string; note: string; children: ReactNode }) {
  return (
    <div className="ast-tile">
      <span className="ast-tile-label">
        {icon}
        {label}
      </span>
      <span className="ast-tile-value">{value}</span>
      <span className="ast-tile-note">{note}</span>
      {children}
    </div>
  );
}

/** Diferença para o período anterior: em % ou, com `abs`, em número de pessoas. */
function Delta({ cur, prev, ok, vs, abs }: { cur: number; prev: number; ok: boolean; vs: string; abs?: boolean }) {
  if (!ok || prev <= 0) return <span className="ast-delta">ainda sem dados para comparar</span>;
  const diff = cur - prev;
  const pct = Math.round((diff / prev) * 100);
  if (abs ? diff === 0 : pct === 0) {
    return (
      <span className="ast-delta">
        igual <span>{vs}</span>
      </span>
    );
  }
  return (
    <span className={cls('ast-delta', diff > 0 ? 'up' : 'down')}>
      {diff > 0 ? <ArrowUp size={12} /> : <ArrowDown size={12} />}
      <b>{abs ? nf(Math.abs(diff)) : `${nf(Math.abs(pct))}%`}</b> <span>{vs}</span>
    </span>
  );
}

function bucketLabel(ms: number) {
  if (ms < HOUR) return `${Math.round(ms / MIN)} min`;
  if (ms < DAY) return ms === HOUR ? 'hora' : `${Math.round(ms / HOUR)} horas`;
  return 'dia';
}

/** Passo "redondo" da escala (1, 2, 5, 10, 20, 50…) para 4 linhas cobrirem `max`. */
function niceStep(max: number) {
  const raw = Math.max(max / 4, 0.25);
  const mag = 10 ** Math.floor(Math.log10(raw));
  const n = raw / mag;
  const step = (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * mag;
  return Math.max(1, step);
}

/** Marcas do eixo X: de 3 em 3 horas (um dia), a cada meia-noite (uma semana) ou a cada 5/15 dias. */
function xTicks(from: number, to: number) {
  const span = to - from;
  const out: { t: number; label: string }[] = [];
  const d = new Date(from);
  if (span <= 1.5 * DAY) {
    d.setMinutes(0, 0, 0);
    while (d.getTime() < from || d.getHours() % 3) d.setHours(d.getHours() + 1);
    for (; d.getTime() < to; d.setHours(d.getHours() + 3)) out.push({ t: d.getTime(), label: `${pad(d.getHours())}h` });
    return out;
  }
  const every = span <= 8 * DAY ? 1 : span <= 31 * DAY ? 5 : 15;
  d.setHours(0, 0, 0, 0);
  if (d.getTime() < from) d.setDate(d.getDate() + 1);
  for (; d.getTime() < to; d.setDate(d.getDate() + every)) out.push({ t: d.getTime(), label: every === 1 ? dayLabel(d.getTime()) : dm(d.getTime()) });
  return out;
}

function pointLabel(at: number, bucket: number) {
  const day = at >= startOfToday() ? 'hoje' : dayLabel(at);
  if (bucket <= HOUR) return `${day} · ${hm(at)}–${hm(at + bucket)}`;
  if (bucket < DAY) return `${day} · ${pad(new Date(at).getHours())}h–${pad(new Date(at + bucket).getHours() || 24)}h`;
  return dayLabel(at);
}

type Point = Stats['timeline'][number];

/** Duas séries (online e em chamada) na mesma escala de pessoas, com dica ao passar o mouse. */
function OnlineChart({ s }: { s: Stats }) {
  const plot = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const pts = s.timeline;
  if (pts.length < 2) {
    return <p className="dim small">O gráfico aparece conforme as amostras chegam (uma a cada 5 minutos).</p>;
  }
  const { from, to, bucket } = s;
  const span = to - from;
  const mid = (p: Point) => Math.min(to, Math.max(from, p.at + bucket / 2));
  const frac = (t: number) => (t - from) / span;
  const step = niceStep(Math.max(...pts.map((p) => p.online)));
  const ymax = step * 4;
  const X = (t: number) => (frac(t) * 1000).toFixed(1);
  const Y = (v: number) => (200 - (v / ymax) * 200).toFixed(1);
  const top = (v: number) => (1 - v / ymax) * 100;

  // Um buraco nas amostras (servidor fora do ar) corta a linha em vez de ligar os pontos.
  const segs: Point[][] = [];
  pts.forEach((p, i) => {
    if (i === 0 || p.at - pts[i - 1].at > bucket * 2.5) segs.push([]);
    segs[segs.length - 1].push(p);
  });
  const line = (seg: Point[], key: 'online' | 'inVoice') => seg.map((p, i) => `${i ? 'L' : 'M'}${X(mid(p))},${Y(p[key])}`).join(' ');
  const area = (seg: Point[], key: 'online' | 'inVoice') =>
    seg.length < 2 ? '' : `${line(seg, key)} L${X(mid(seg[seg.length - 1]))},200 L${X(mid(seg[0]))},200 Z`;

  // Rótulos no fim das linhas, afastados se ficarem um em cima do outro.
  const last = pts[pts.length - 1];
  let onEnd = top(last.online);
  let voEnd = top(last.inVoice);
  if (Math.abs(onEnd - voEnd) < 10) {
    const m = (onEnd + voEnd) / 2;
    onEnd = Math.max(0, m - 5);
    voEnd = Math.min(100, m + 5);
  }

  function onMove(e: MouseEvent) {
    const r = plot.current?.getBoundingClientRect();
    if (!r) return;
    const t = from + ((e.clientX - r.left) / r.width) * span;
    let best = 0;
    pts.forEach((p, i) => {
      if (Math.abs(mid(p) - t) < Math.abs(mid(pts[best]) - t)) best = i;
    });
    setHover(best);
  }

  const h = hover !== null ? pts[hover] : null;
  const hLeft = h ? frac(mid(h)) * 100 : 0;
  const yTicks = [0, 1, 2, 3, 4].map((i) => i * step);
  return (
    <div className="ast-chart">
      <div className="ast-chart-y" aria-hidden="true">
        {yTicks.map((v) => (
          <span key={v} style={{ top: `${top(v)}%` }}>
            {nf(v)}
          </span>
        ))}
      </div>
      <div className="ast-chart-main">
        <div
          ref={plot}
          className="ast-plot"
          role="img"
          aria-label={`Gente online ao longo do tempo: no máximo ${avgLabel(Math.max(...pts.map((p) => p.online)))} em média por ${bucketLabel(bucket)}.`}
          onMouseMove={onMove}
          onMouseLeave={() => setHover(null)}
        >
          {yTicks.map((v) => (
            <div key={v} className={cls('ast-grid', v === 0 && 'base')} style={{ top: `${top(v)}%` }} />
          ))}
          <svg viewBox="0 0 1000 200" preserveAspectRatio="none" aria-hidden="true">
            {segs.map((seg, i) => (
              <g key={i}>
                <path d={area(seg, 'online')} className="ast-area on" />
                <path d={area(seg, 'inVoice')} className="ast-area voice" />
                <path d={line(seg, 'online')} className="ast-line on" />
                <path d={line(seg, 'inVoice')} className="ast-line voice" />
              </g>
            ))}
          </svg>
          <span className="ast-end" style={{ top: `${onEnd}%` }}>
            Online
          </span>
          <span className="ast-end" style={{ top: `${voEnd}%` }}>
            Em chamada
          </span>
          {h && (
            <div className="ast-hover" aria-hidden="true">
              <div className="ast-hover-line" style={{ left: `${hLeft}%` }} />
              <div className="ast-dot on" style={{ left: `${hLeft}%`, top: `${top(h.online)}%` }} />
              <div className="ast-dot voice" style={{ left: `${hLeft}%`, top: `${top(h.inVoice)}%` }} />
              <div className="ast-tip" style={{ left: `${hLeft}%`, transform: `translateX(${hLeft < 15 ? '8px' : hLeft > 85 ? 'calc(-100% - 8px)' : '-50%'})` }}>
                <b>{pointLabel(h.at, bucket)}</b>
                <span>
                  <i className="ast-key on" />
                  Online (média) <b>{avgLabel(h.online)}</b>
                </span>
                <span>
                  <i className="ast-key voice" />
                  Em chamada <b>{avgLabel(h.inVoice)}</b>
                </span>
              </div>
            </div>
          )}
        </div>
        <div className="ast-chart-x" aria-hidden="true">
          {xTicks(from, to)
            .filter((t) => frac(t.t) > 0.02 && frac(t.t) < 0.98)
            .map((t) => (
              <span key={t.t} style={{ left: `${frac(t.t) * 100}%` }}>
                {t.label}
              </span>
            ))}
        </div>
      </div>
    </div>
  );
}

const HEAT_ORDER = [1, 2, 3, 4, 5, 6, 0];

/** Dia da semana × hora; a cor é a média de gente online (5 tons relativos ao horário mais cheio). */
function Heatmap({ s }: { s: Stats }) {
  const values = s.heat.flat().filter((v): v is number => v !== null);
  if (!values.length) return <p className="dim small">Ainda sem amostras: o mapa enche conforme o Concord é usado.</p>;
  const max = Math.max(...values);
  let best = { d: 0, h: 0, v: -1 };
  s.heat.forEach((row, d) => row.forEach((v, h) => v !== null && v > best.v && (best = { d, h, v })));
  const level = (v: number | null) => (v === null ? 'none' : max <= 0 || v <= 0 ? 'l0' : `l${Math.min(5, Math.max(1, Math.ceil((v / max) * 5)))}`);
  const busiest = `${WEEK[best.d]} às ${pad(best.h)}h, média de ${avgLabel(best.v)} online`;
  return (
    <>
      <div className="ast-table-wrap">
        <div className="ast-heat" role="img" aria-label={`Horários de pico. Mais movimentado: ${busiest}.`}>
          {HEAT_ORDER.map((d) => (
            <div key={d} className="ast-heat-row">
              <span className="ast-heat-day">{WEEK[d]}</span>
              {s.heat[d].map((v, h) => (
                <span key={h} className={cls('ast-heat-cell', level(v))} title={v === null ? `${WEEK[d]} ${pad(h)}h · sem amostra` : `${WEEK[d]} ${pad(h)}h · média de ${avgLabel(v)} online`} />
              ))}
            </div>
          ))}
          <div className="ast-heat-row ast-heat-hours">
            <span className="ast-heat-day" />
            {Array.from({ length: 24 }, (_, h) => (
              <span key={h}>{h % 3 === 0 ? `${pad(h)}h` : ''}</span>
            ))}
          </div>
        </div>
      </div>
      <div className="ast-heat-foot">
        <span>
          Mais movimentado: <b>{busiest}</b>
        </span>
        <span className="ast-heat-legend" aria-hidden="true">
          menos
          {['l0', 'l1', 'l2', 'l3', 'l4', 'l5'].map((l) => (
            <i key={l} className={cls('ast-heat-cell', l)} />
          ))}
          mais · máx. {avgLabel(max)}
        </span>
      </div>
    </>
  );
}

/** Tudo do período numa planilha (separador ";" e vírgula decimal, como o Excel em português abre). */
function exportCsv(s: Stats, period: Period) {
  const h = (ms: number) => nf(ms / HOUR, 1);
  const esc = (v: string | number) => {
    const t = String(v);
    return /[;"\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  const when = (t: number) => new Date(t).toLocaleString('pt-BR');
  const c = s.current;
  const rows: (string | number)[][] = [
    ['Painel geral do Concord', period.label, rangeLabel(s.from, s.to)],
    [],
    ['Resumo', 'Valor'],
    ['Pessoas ativas', c.active],
    ['Contas', s.accounts],
    ['Tempo de uso (h)', h(c.usageMs)],
    ['Em chamada (h)', h(c.voiceMs)],
    ['Jogando (h)', h(c.gamesMs)],
    ['Jogos diferentes', c.games],
    ['Pico de gente online', c.peak ? `${c.peak.online} (${when(c.peak.at)})` : ''],
    ['Mensagens', c.messages],
    ['Contas novas', s.newAccounts],
    [],
    ['Servidor', 'Tempo somado online (h)', 'Média online', 'Pico', 'Em chamada (h)', 'Membros'],
    ...s.servers.map((v) => [v.name, h(v.personMs), nf(v.avgOnline, 1), v.peak, h(v.voiceMs), v.members]),
    [],
    ['Pessoa', 'Usuário', 'Uso (h)', 'Em chamada (h)', 'Jogando (h)', 'Plataforma', 'Visto por último'],
    ...s.users.map((u) => [u.user.displayName, u.user.username, h(u.usageMs), h(u.voiceMs), h(u.gamesMs), u.platform ?? '', u.online ? 'online agora' : u.lastSeen ? when(u.lastSeen) : '']),
    [],
    ['Jogo', 'Horas', 'Pessoas'],
    ...s.games.map((g) => [g.name, h(g.ms), g.players]),
    [],
    [`Gente online (média a cada ${bucketLabel(s.bucket)})`, 'Online', 'Em chamada'],
    ...s.timeline.map((p) => [when(p.at), nf(p.online, 1), nf(p.inVoice, 1)]),
  ];
  const csv = '﻿' + rows.map((r) => r.map(esc).join(';')).join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  const d = new Date();
  a.href = url;
  a.download = `concord-painel-${period.id}-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

type VoiceMode = 'livekit' | 'p2p';
interface VoiceModeView {
  mode: VoiceMode;
  choice: VoiceMode;
  livekitAvailable: boolean;
}

/** Modo de voz do Concord todo: LiveKit (servidor de mídia) ou P2P (compatível com os apps antigos). */
function VoiceModeCard() {
  const [view, setView] = useState<VoiceModeView | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api<VoiceModeView>('/admin/voice-mode').then(setView).catch(() => {});
  }, []);
  if (!view) return null;

  const pick = async (mode: VoiceMode) => {
    if (mode === view.mode || busy) return;
    const label = mode === 'p2p' ? 'P2P' : 'LiveKit';
    if (!confirm(`Trocar as chamadas de voz para ${label}? Quem está em chamada agora sai e precisa entrar de novo.`)) return;
    setBusy(true);
    try {
      setView(await api<VoiceModeView>('/admin/voice-mode', { method: 'PUT', body: { mode } }));
      toast(`Chamadas de voz agora em ${label}.`);
    } catch (e) {
      toast(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="ast-voice">
      <div className="ast-voice-text">
        <strong>Modo de voz</strong>
        <span>
          {view.mode === 'p2p'
            ? 'P2P: cada um conecta direto com os outros. Funciona com os apps antigos (até 0.1.184); bom para poucas pessoas por canal.'
            : 'LiveKit: a mídia passa pelo servidor de mídia. Aguenta mais gente, mas quem está no app antigo não ouve ninguém.'}
          {!view.livekitAvailable && ' O LiveKit não está configurado neste servidor.'}
        </span>
      </div>
      <div className="audit-blocks ast-periods" role="radiogroup" aria-label="Modo de voz">
        {(['livekit', 'p2p'] as const).map((m) => (
          <button
            key={m}
            type="button"
            role="radio"
            aria-checked={view.mode === m}
            className={cls('audit-block', view.mode === m && 'active')}
            disabled={busy || (m === 'livekit' && !view.livekitAvailable)}
            onClick={() => void pick(m)}
          >
            {m === 'livekit' ? 'LiveKit' : 'P2P'}
          </button>
        ))}
      </div>
    </div>
  );
}
