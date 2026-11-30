import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { CustomEmoji } from '../types';
import { customEmojiToken, customEmojiUrl } from '../markdown';
import { LoaderCircle, Search } from 'lucide-react';
import { cls } from '../util';
import {
  baseEmoji,
  getRecent,
  getSkinTone,
  loadEmojiData,
  pushRecent,
  searchEmoji,
  setSkinTone,
  withSkin,
  type EmojiData,
  type EmojiEntry,
} from './data';

const SKIN_SAMPLES = ['✋', '✋🏻', '✋🏼', '✋🏽', '✋🏾', '✋🏿'];
const SKIN_LABELS = ['Padrão', 'Pele clara', 'Pele morena clara', 'Pele morena', 'Pele morena escura', 'Pele escura'];

export function useEmojiData(): EmojiData | null {
  const [data, setData] = useState<EmojiData | null>(null);
  useEffect(() => {
    let alive = true;
    void loadEmojiData().then((d) => alive && setData(d));
    return () => {
      alive = false;
    };
  }, []);
  return data;
}

/**
 * Painel de emoji. `onPick` recebe o emoji já com o tom de pele escolhido e se o
 * painel deve continuar aberto (Shift pressionado).
 */
export function EmojiPicker({
  onPick,
  onClose,
  className,
  style,
  custom = [],
}: {
  onPick: (emoji: string, keepOpen: boolean) => void;
  onClose: () => void;
  className?: string;
  style?: CSSProperties;
  /** emojis do servidor (M13): escolhidos, chegam como <:nome:id> */
  custom?: CustomEmoji[];
}) {
  const [hoverCustom, setHoverCustom] = useState<CustomEmoji | null>(null);
  const data = useEmojiData();
  const [query, setQuery] = useState('');
  const [tone, setTone] = useState(getSkinTone);
  const [toneOpen, setToneOpen] = useState(false);
  const [hover, setHover] = useState<EmojiEntry | null>(null);
  const [recent, setRecent] = useState(getRecent);
  const rootRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    searchRef.current?.focus();
    function onDown(e: PointerEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) onClose();
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    }
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [onClose]);

  const results = useMemo(() => (data && query.trim() ? searchEmoji(data, query) : null), [data, query]);
  const recentEntries = useMemo(
    () => (data ? recent.map((u) => baseEmoji(data, u)).filter((e): e is EmojiEntry => !!e) : []),
    [data, recent],
  );

  function pick(e: EmojiEntry, shift: boolean) {
    pushRecent(e.unicode);
    setRecent(getRecent());
    onPick(withSkin(e, tone), shift);
  }

  const customResults = useMemo(() => {
    const qy = query.trim().toLowerCase().replace(/:/g, '');
    return qy ? custom.filter((e) => e.name.toLowerCase().includes(qy)) : custom;
  }, [custom, query]);

  const customGrid = (list: CustomEmoji[]) => (
    <div className="emoji-grid">
      {list.map((e) => (
        <button
          key={e.id}
          className="emoji-cell custom"
          title={`:${e.name}:`}
          aria-label={`:${e.name}:`}
          onMouseEnter={() => {
            setHover(null);
            setHoverCustom(e);
          }}
          onFocus={() => setHoverCustom(e)}
          onClick={(ev) => onPick(customEmojiToken(e), ev.shiftKey)}
        >
          <img src={customEmojiUrl(e.id)} alt="" draggable={false} />
        </button>
      ))}
    </div>
  );

  function chooseTone(t: number) {
    setTone(t);
    setSkinTone(t);
    setToneOpen(false);
  }

  function jump(id: string) {
    const el = bodyRef.current?.querySelector<HTMLElement>(`[data-section="${id}"]`);
    if (el && bodyRef.current) bodyRef.current.scrollTop = el.offsetTop - bodyRef.current.offsetTop;
  }

  const grid = (list: EmojiEntry[]) => (
    <div className="emoji-grid">
      {list.map((e) => (
        <button
          key={e.unicode}
          className="emoji-cell"
          title={e.label}
          aria-label={e.label}
          onMouseEnter={() => {
            setHoverCustom(null);
            setHover(e);
          }}
          onFocus={() => setHover(e)}
          onClick={(ev) => pick(e, ev.shiftKey)}
        >
          {withSkin(e, tone)}
        </button>
      ))}
    </div>
  );

  return (
    <div ref={rootRef} className={cls('emoji-picker', className)} style={style} role="dialog" aria-label="Escolher emoji">
      <div className="emoji-top">
        <label className="emoji-search">
          <Search size={15} className="dim" />
          <input
            ref={searchRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar emoji"
            aria-label="Buscar emoji"
          />
        </label>
        <div className="emoji-tone">
          <button
            className="emoji-tone-btn"
            onClick={() => setToneOpen((o) => !o)}
            title={`Tom de pele: ${SKIN_LABELS[tone]}`}
            aria-label="Escolher tom de pele"
            aria-expanded={toneOpen}
          >
            {SKIN_SAMPLES[tone]}
          </button>
          {toneOpen && (
            <div className="emoji-tone-menu">
              {SKIN_SAMPLES.map((s, i) => (
                <button
                  key={s}
                  className={cls('emoji-cell', i === tone && 'selected')}
                  onClick={() => chooseTone(i)}
                  title={SKIN_LABELS[i]}
                  aria-label={SKIN_LABELS[i]}
                >
                  {s}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {data && !results && (
        <nav className="emoji-tabs" aria-label="Categorias">
          {custom.length > 0 && (
            <button onClick={() => jump('custom')} title="Deste servidor" aria-label="Deste servidor">
              <img className="emoji-tab-img" src={customEmojiUrl(custom[0]!.id)} alt="" />
            </button>
          )}
          {recentEntries.length > 0 && (
            <button onClick={() => jump('recent')} title="Recentes" aria-label="Recentes">
              🕘
            </button>
          )}
          {data.groups.map((g) => (
            <button key={g.id} onClick={() => jump(String(g.id))} title={g.label} aria-label={g.label}>
              {g.emojis[0]!.unicode}
            </button>
          ))}
        </nav>
      )}

      <div
        className="emoji-body"
        ref={bodyRef}
        onMouseLeave={() => {
          setHover(null);
          setHoverCustom(null);
        }}
      >
        {!data && (
          <div className="emoji-empty">
            <LoaderCircle size={20} className="spin" />
          </div>
        )}
        {results && customResults.length > 0 && (
          <section data-section="custom">
            <h4>Deste servidor</h4>
            {customGrid(customResults)}
          </section>
        )}
        {results &&
          (results.length ? (
            grid(results)
          ) : customResults.length ? null : (
            <div className="emoji-empty dim">Nenhum emoji encontrado.</div>
          ))}
        {!results && custom.length > 0 && (
          <section data-section="custom">
            <h4>Deste servidor</h4>
            {customGrid(custom)}
          </section>
        )}
        {data && !results && (
          <>
            {recentEntries.length > 0 && (
              <section data-section="recent">
                <h4>Recentes</h4>
                {grid(recentEntries)}
              </section>
            )}
            {data.groups.map((g) => (
              <section key={g.id} data-section={String(g.id)}>
                <h4>{g.label}</h4>
                {grid(g.emojis)}
              </section>
            ))}
          </>
        )}
      </div>

      <div className="emoji-footer">
        {hoverCustom && !hover ? (
          <>
            <img className="emoji-footer-big custom" src={customEmojiUrl(hoverCustom.id)} alt="" />
            <span className="truncate">
              :{hoverCustom.name}: <span className="dim">· deste servidor</span>
            </span>
          </>
        ) : hover ? (
          <>
            <span className="emoji-footer-big">{withSkin(hover, tone)}</span>
            <span className="truncate">
              {hover.label}
              {hover.shortcodes[0] && <span className="dim"> · :{hover.shortcodes[0]}:</span>}
            </span>
          </>
        ) : (
          <span className="dim">Shift + clique para escolher vários</span>
        )}
      </div>
    </div>
  );
}
