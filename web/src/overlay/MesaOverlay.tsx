/**
 * Overlay da mesa de RPG para a live (fonte Navegador do OBS): /overlay/mesa/<servidor>/<segredo>.
 * Sem login e com fundo transparente. O servidor manda só o que os jogadores também veem (server/src/tableOverlay.ts).
 */
import { useEffect, useRef, useState } from 'react';
import { Eye } from 'lucide-react';
import { drawFace, loadImage } from '../table/art';
import { ATTRS } from '../table/sombras';
import type { Roll, Side, Token } from '../table/store';
import { cls } from '../util';
import './MesaOverlay.css';

type Shown = Pick<Token, 'id' | 'name' | 'art' | 'color' | 'imageUrl' | 'hp' | 'maxHp' | 'health' | 'layers' | 'burdens'> & { player: boolean };
interface View {
  system: 'livre' | 'sombras';
  eyes: number | null;
  dice: boolean;
  party: Shown[];
  turn: { round: number; token: Shown | null } | null;
  sides: { round: number; side: Side } | null;
}
interface Thrown {
  id: string;
  name: string;
  roll: Roll;
}
const ROLL_MS = 7000;
const RETRY_MS = 5000;

export function MesaOverlay({ serverId, secret }: { serverId: string; secret: string }) {
  const [view, setView] = useState<View | null>(null);
  const [thrown, setThrown] = useState<Thrown | null>(null);
  const [dead, setDead] = useState(false);

  useEffect(() => {
    let es: EventSource;
    let timer = 0;
    let hide = 0;
    let fails = 0;
    const open = () => {
      es = new EventSource(`/api/table-overlay/${encodeURIComponent(serverId)}/${encodeURIComponent(secret)}`);
      es.addEventListener('state', (e) => {
        fails = 0;
        setDead(false);
        setView(JSON.parse(e.data) as View);
      });
      es.addEventListener('roll', (e) => {
        setThrown(JSON.parse(e.data) as Thrown);
        window.clearTimeout(hide);
        hide = window.setTimeout(() => setThrown(null), ROLL_MS);
      });
      es.addEventListener('gone', () => {
        es.close();
        setView(null);
        setDead(true);
      });
      es.onerror = () => {
        // Queda de internet: o navegador religa sozinho. Resposta de erro (servidor reiniciando ou link velho): religamos aqui.
        if (es.readyState !== EventSource.CLOSED) return;
        if (++fails >= 3) {
          setView(null);
          setDead(true);
        }
        timer = window.setTimeout(open, RETRY_MS);
      };
    };
    open();
    return () => {
      es.close();
      window.clearTimeout(timer);
      window.clearTimeout(hide);
    };
  }, [serverId, secret]);

  if (dead) return <p className="mo-dead">Este link do overlay não vale mais. Copie o novo em Mesa, Ajustes da mesa.</p>;
  if (!view) return null;
  const { party, turn, sides, eyes } = view;
  return (
    <main className="mo">
      <header>
        {(turn || sides) && (
          <div className="mo-card mo-turn" key={turn ? `${turn.round}:${turn.token?.id}` : `${sides!.round}:${sides!.side}`}>
            <small>Rodada {(turn ?? sides)!.round}</small>
            {turn?.token && <Portrait token={turn.token} />}
            <strong>{turn ? (turn.token ? `Vez de ${turn.token.name}` : 'Vez do mestre') : sides!.side === 'jogadores' ? 'Vez dos jogadores' : 'Vez do mestre'}</strong>
          </div>
        )}
        {eyes !== null && (
          <div className="mo-card mo-eyes">
            <small>Olhos de Teracek</small>
            <div>
              {[1, 2, 3, 4, 5].map((n) => (
                <Eye key={n} className={cls(n <= eyes && 'on')} />
              ))}
            </div>
          </div>
        )}
      </header>
      {thrown && <Throw key={thrown.id} {...thrown} />}
      {party.length > 0 && (
        <footer>
          {party.map((t) => (
            <Hero key={t.id} token={t} turn={turn?.token?.id === t.id} />
          ))}
        </footer>
      )}
    </main>
  );
}

function Portrait({ token: { art, color, imageUrl } }: { token: Shown }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let alive = true;
    drawFace(ref.current!, art, color, null);
    if (imageUrl) void loadImage(imageUrl).then((img) => alive && img && drawFace(ref.current!, art, color, img));
    return () => {
      alive = false;
    };
  }, [art, color, imageUrl]);
  return <canvas ref={ref} width={200} height={200} />;
}

function Hero({ token: t, turn }: { token: Shown; turn: boolean }) {
  const marked = ATTRS.filter((_, i) => t.burdens?.[i]).map((a) => a.burden);
  const share = t.hp !== null && t.maxHp ? t.hp / t.maxHp : 0;
  return (
    <article className={cls('mo-card mo-hero', turn && 'turn', t.health === 0 && 'down')}>
      <Portrait token={t} />
      <div>
        <strong>{t.name}</strong>
        {t.hp !== null && t.maxHp ? (
          <div className={cls('mo-life', share <= 0.25 ? 'low' : share <= 0.5 && 'mid')}>
            <i style={{ width: `${share * 100}%` }} />
            <b>
              {t.hp}/{t.maxHp}
            </b>
          </div>
        ) : null}
        {t.layers && (
          <div className="mo-layers">
            <span>
              Fôlego <b>{t.layers.breath}</b>
            </span>
            <span>
              Armadura <b>{t.layers.armor}</b>
            </span>
          </div>
        )}
        {marked.length > 0 && <em>{marked.join(' · ')}</em>}
      </div>
    </article>
  );
}

function Throw({ name, roll: r }: Thrown) {
  return (
    <section className="mo-card mo-roll">
      <small>
        {name}
        {r.label ? ` · ${r.label}` : ` · ${r.formula}`}
      </small>
      <div>
        {r.dice.slice(0, 8).map((d, i) => (
          <span key={i} className={cls(d.drop && 'drop')} style={{ animationDelay: `${i * 90}ms` }}>
            {d.v}
          </span>
        ))}
        <strong>{r.total}</strong>
      </div>
      {r.outcome && <p className={r.outcome.good ? 'good' : 'bad'}>{r.outcome.text}</p>}
    </section>
  );
}
