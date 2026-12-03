/**
 * Painel do servidor (para quem vê a auditoria): quantos estão online agora, o pico do
 * período, um gráfico de online ao longo do tempo, mensagens por período e quem mais
 * participou. O servidor guarda uma amostra de online a cada 5 minutos.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { LoaderCircle } from 'lucide-react';
import { getServerInsights } from '../actions';
import type { ServerDetails, ServerInsights, User } from '../types';
import { errorMessage } from '../util';
import { Avatar } from './Avatar';
import { durationLabel } from './AuditLog';

const RANGES: { days: 1 | 7 | 30; label: string }[] = [
  { days: 1, label: 'Hoje (24 h)' },
  { days: 7, label: '7 dias' },
  { days: 30, label: '30 dias' },
];

const pad = (n: number) => String(n).padStart(2, '0');
function timeLabel(ts: number, days: number) {
  const d = new Date(ts);
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return days === 1 ? hm : `${pad(d.getDate())}/${pad(d.getMonth() + 1)} ${hm}`;
}
function tickLabel(ts: number, days: number) {
  const d = new Date(ts);
  return days === 1 ? `${pad(d.getHours())}h` : `${pad(d.getDate())}/${pad(d.getMonth() + 1)}`;
}

export function ServerInsightsTab({ details }: { details: ServerDetails }) {
  const serverId = details.server.id;
  const [days, setDays] = useState<1 | 7 | 30>(1);
  const [data, setData] = useState<ServerInsights | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setData(null);
    setError(null);
    getServerInsights(serverId, days)
      .then((d) => alive && setData(d))
      .catch((err) => alive && setError(errorMessage(err)));
    return () => {
      alive = false;
    };
  }, [serverId, days]);

  const userOf = (id: string): User | undefined => details.members.find((m) => m.id === id) ?? data?.users.find((u) => u.id === id);

  return (
    <div className="insights">
      <div className="audit-blocks" role="tablist">
        {RANGES.map((r) => (
          <button key={r.days} type="button" role="tab" aria-selected={days === r.days} className={days === r.days ? 'audit-block active' : 'audit-block'} onClick={() => setDays(r.days)}>
            {r.label}
          </button>
        ))}
      </div>
      {error && <div className="form-error">{error}</div>}
      {!data && !error && <LoaderCircle size={20} className="spin dim" />}
      {data && (
        <>
          <div className="insights-tiles">
            <Tile label="Online agora" value={data.now.online} note={`${data.now.inVoice} em chamada`} />
            <Tile label="Pico de online" value={data.peak?.online ?? 0} note={data.peak ? `às ${timeLabel(data.peak.at, days)}` : 'sem dados ainda'} />
            <Tile label="Membros" value={data.now.members} note={`+${data.totals.joins} entraram · −${data.totals.leaves} saíram`} />
            <Tile label="Mensagens" value={data.totals.messages} note={`${data.totals.edited} editadas · ${data.totals.deleted} apagadas`} />
            <Tile label="Moderação" value={data.totals.kicks + data.totals.bans} note={`${data.totals.kicks} expulsões · ${data.totals.bans} banimentos`} />
          </div>

          <section className="insights-card">
            <h4>Pessoas online</h4>
            {data.online.length < 2 ? (
              <p className="dim small">O gráfico aparece conforme as amostras chegam (uma a cada 5 minutos).</p>
            ) : (
              <Chart kind="line" points={data.online.map((p) => ({ at: p.at, v: p.online, extra: `${p.inVoice} em chamada` }))} days={days} from={data.from} bucket={data.bucket} unit="online" />
            )}
          </section>

          <section className="insights-card">
            <h4>Mensagens {days === 1 ? 'a cada 5 minutos' : days === 7 ? 'por hora' : 'a cada 6 horas'}</h4>
            {data.messages.length === 0 ? (
              <p className="dim small">Nenhuma mensagem no período.</p>
            ) : (
              <Chart kind="bar" points={data.messages.map((p) => ({ at: p.at, v: p.count }))} days={days} from={data.from} bucket={data.bucket} unit="mensagens" />
            )}
          </section>

          <div className="insights-split">
            <section className="insights-card">
              <h4>Quem mais mandou mensagens</h4>
              <Ranking rows={data.topChatters.map((c) => ({ user: userOf(c.userId), id: c.userId, value: c.count, label: `${c.count}` }))} />
            </section>
            <section className="insights-card">
              <h4>Quem mais ficou em chamada</h4>
              <Ranking rows={data.topVoice.map((c) => ({ user: userOf(c.userId), id: c.userId, value: c.ms, label: durationLabel(c.ms) }))} />
            </section>
          </div>
        </>
      )}
    </div>
  );
}

function Tile({ label, value, note }: { label: string; value: number; note: string }) {
  return (
    <div className="insights-tile">
      <span className="insights-tile-label">{label}</span>
      <span className="insights-tile-value">{value.toLocaleString('pt-BR')}</span>
      <span className="insights-tile-note">{note}</span>
    </div>
  );
}

function Ranking({ rows }: { rows: { user?: User; id: string; value: number; label: string }[] }) {
  if (!rows.length) return <p className="dim small">Ninguém no período.</p>;
  const max = Math.max(...rows.map((r) => r.value), 1);
  return (
    <ol className="insights-rank">
      {rows.map((r) => (
        <li key={r.id}>
          {r.user ? <Avatar user={r.user} size={24} /> : <span className="audit-avatar-gap" style={{ width: 24 }} />}
          <span className="insights-rank-name">{r.user?.displayName ?? 'Conta removida'}</span>
          <span className="insights-rank-bar">
            <span style={{ width: `${(r.value / max) * 100}%` }} />
          </span>
          <span className="insights-rank-value">{r.label}</span>
        </li>
      ))}
    </ol>
  );
}

type Pt = { at: number; v: number; extra?: string };

/** Gráfico de uma série (linha ou barras) em SVG, com dica ao passar o mouse. */
function Chart({ kind, points, days, from, bucket, unit }: { kind: 'line' | 'bar'; points: Pt[]; days: number; from: number; bucket: number; unit: string }) {
  const W = 640;
  const H = 180;
  const L = 32;
  const B = 22;
  const T = 8;
  const to = Date.now();
  const max = Math.max(1, ...points.map((p) => p.v));
  const niceMax = max <= 5 ? max : Math.ceil(max / 5) * 5;
  const x = (t: number) => L + ((t - from) / (to - from)) * (W - L - 4);
  const y = (v: number) => T + (1 - v / niceMax) * (H - T - B);
  const [hover, setHover] = useState<Pt | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  const ticks = useMemo(() => {
    const step = days === 1 ? 3 * 3_600_000 : days === 7 ? 86_400_000 : 5 * 86_400_000;
    const out: number[] = [];
    const start = new Date(from);
    start.setMinutes(0, 0, 0);
    if (days !== 1) start.setHours(0);
    for (let t = start.getTime() + step; t < to; t += step) out.push(t);
    return out;
  }, [days, from, to]);
  const yTicks = [0, niceMax / 2, niceMax].map((v) => Math.round(v));

  const bw = Math.max(2, ((W - L - 4) * bucket) / (to - from) - 2);
  const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(p.at + bucket / 2).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ');

  function onMove(e: React.MouseEvent) {
    const svg = svgRef.current;
    if (!svg) return;
    const r = svg.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    let best: Pt | null = null;
    for (const p of points) if (!best || Math.abs(x(p.at + bucket / 2) - px) < Math.abs(x(best.at + bucket / 2) - px)) best = p;
    setHover(best);
  }

  return (
    <div className="insights-chart">
      <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Gráfico de ${unit}`} onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
        {yTicks.map((v) => (
          <g key={v}>
            <line x1={L} x2={W} y1={y(v)} y2={y(v)} className="insights-grid" />
            <text x={L - 6} y={y(v) + 4} textAnchor="end" className="insights-axis">
              {v}
            </text>
          </g>
        ))}
        {ticks.map((t) => (
          <text key={t} x={x(t)} y={H - 6} textAnchor="middle" className="insights-axis">
            {tickLabel(t, days)}
          </text>
        ))}
        {kind === 'line' ? (
          <>
            <path d={`${line} L${x(points[points.length - 1].at + bucket / 2)},${y(0)} L${x(points[0].at + bucket / 2)},${y(0)} Z`} className="insights-area" />
            <path d={line} className="insights-line" />
          </>
        ) : (
          points.map((p) => {
            const h = Math.max(1, y(0) - y(p.v));
            return <rect key={p.at} x={x(p.at) + 1} y={y(0) - h} width={bw} height={h} rx={Math.min(2, bw / 2)} className={hover?.at === p.at ? 'insights-bar active' : 'insights-bar'} />;
          })
        )}
        {hover && (
          <>
            <line x1={x(hover.at + bucket / 2)} x2={x(hover.at + bucket / 2)} y1={T} y2={y(0)} className="insights-cross" />
            {kind === 'line' && <circle cx={x(hover.at + bucket / 2)} cy={y(hover.v)} r={4} className="insights-dot" />}
          </>
        )}
      </svg>
      {hover && (
        <div className="insights-tip" style={{ left: `${(x(hover.at + bucket / 2) / W) * 100}%` }}>
          <strong>
            {hover.v} {unit}
          </strong>
          <span>{timeLabel(hover.at, days)}</span>
          {hover.extra && <span>{hover.extra}</span>}
        </div>
      )}
    </div>
  );
}
