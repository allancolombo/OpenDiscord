import { useState, type FormEvent, type ReactNode } from 'react';
import { Check, Dices, Eye, LoaderCircle, Minus, Moon, Pencil, Plus, Swords, X } from 'lucide-react';
import { toast } from '../state';
import { ATTRS, CRAFTS, damageOf, GRADES, GROUPS, newHero, newThreat, ORIGINS } from '../table/sombras';
import { changeTable, tryDice, useTable, type Attr, type Die, type Hero, type Sd, type TableChange, type Threat, type Token } from '../table/store';
import { cls, errorMessage } from '../util';

const fail = (err: unknown) => toast(errorMessage(err));
const change = (c: TableChange) => changeTable(c).catch(fail);
const EDGES: Record<string, string> = { '-2': '2 desvantagens', '-1': 'Desvantagem', '0': 'Sem vantagem', '1': 'Vantagem', '2': '2 vantagens' };

// ---------------------------------------------------------------------------
// No alto do mapa: Olhos de Teracek e a vez de cada lado
// ---------------------------------------------------------------------------

export function EyesBar({ gm }: { gm: boolean }) {
  const eyes = useTable((s) => s.settings.eyes);
  return (
    <div className="table-panel sd-eyes">
      <span title="Quanto o planeta está prestando atenção no grupo">Olhos de Teracek</span>
      <div role="group" aria-label={`Olhos de Teracek: ${eyes} de 5`}>
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} type="button" disabled={!gm} className={cls(n <= eyes && 'on')} aria-label={`Pôr os Olhos em ${n === eyes ? n - 1 : n}`} onClick={() => void change({ op: 'eyes', value: n === eyes ? n - 1 : n })}>
            <Eye size={19} />
          </button>
        ))}
      </div>
      {gm && (
        <>
          <button className="btn ghost" title="Enche a Armadura e o Fôlego dos personagens" onClick={() => void change({ op: 'recover', rest: false })}>
            Fim da Cena
          </button>
          <button className="btn ghost" title="Gasta 1 Suprimento de cada personagem e enche a Saúde também" onClick={() => void change({ op: 'recover', rest: true })}>
            <Moon size={14} /> Descanso
          </button>
        </>
      )}
    </div>
  );
}

/** Não há iniciativa: os lados se alternam, e quem age é o próprio lado que escolhe. */
export function SidesBar({ gm, meId, selected, face, onPick }: { gm: boolean; meId?: string; selected: string | null; face: (t: Token) => ReactNode; onPick: (id: string) => void }) {
  const { tokens, sides } = useTable((s) => s.state!);
  const alive = tokens.filter((t) => t.health !== null && (t.ownerId || t.health > 0));
  if (!sides) {
    return gm && alive.length ? (
      <div className="table-panel table-turns" title="Pelo livro, o lado com mais gente escolhe quem começa">
        <Swords size={18} className="dim" />
        <button className="btn primary" onClick={() => void change({ op: 'sides', side: 'jogadores' })}>
          Jogadores começam
        </button>
        <button className="btn ghost" onClick={() => void change({ op: 'sides', side: 'mestre' })}>
          Ameaças começam
        </button>
      </div>
    ) : null;
  }
  const turn = alive.filter((t) => (sides.side === 'jogadores') === !!t.ownerId);
  const waits = (t: Token) => !sides.acted.includes(t.id);
  const mayEnd = (t: Token) => gm || t.ownerId === meId;
  const picked = turn.find((t) => t.id === selected && mayEnd(t)) ?? turn.find((t) => waits(t) && mayEnd(t));
  return (
    <div className="table-panel table-turns sd-sides">
      <div className="table-round">
        Rodada <b>{sides.round}</b>
      </div>
      <strong className="sd-side">{sides.side === 'jogadores' ? 'Vez dos jogadores' : 'Vez do mestre'}</strong>
      <div className="table-order">
        {turn.map((t) => (
          <button key={t.id} type="button" className={cls('table-turn', t.id === picked?.id && waits(t) && 'on', !waits(t) && 'dim')} title={waits(t) ? t.name : `${t.name} já agiu`} onClick={() => onPick(t.id)}>
            {face(t)}
            {!waits(t) && (
              <b>
                <Check size={12} />
              </b>
            )}
            <span>{t.name}</span>
          </button>
        ))}
      </div>
      {picked && (waits(picked) || gm) && (
        <button className="btn primary sd-end" title={picked.name} onClick={() => void change({ op: 'acted', id: picked.id, done: waits(picked) })}>
          {waits(picked) ? (picked.ownerId === meId ? 'Encerrar meu turno' : 'Encerrar turno') : 'Devolver a vez'}
        </button>
      )}
      {gm && (
        <button className="icon-btn" title="Encerrar o combate" aria-label="Encerrar o combate" onClick={() => void change({ op: 'end' })}>
          <X size={18} />
        </button>
      )}
    </div>
  );
}

/** Armadura, Fôlego e Fardos no cartão da fichinha. */
export function SombrasLines({ token: t }: { token: Token }) {
  const marked = ATTRS.filter((_, i) => t.burdens?.[i]).map((a) => a.burden);
  if (!t.layers && !marked.length) return null;
  return (
    <div className="sd-lines">
      {t.layers && (
        <span>
          Armadura <b>{t.layers.armor}/{t.layers.maxArmor}</b> · Fôlego <b>{t.layers.breath}/{t.layers.maxBreath}</b>
        </span>
      )}
      {marked.map((m) => (
        <em key={m}>{m}</em>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Ficha
// ---------------------------------------------------------------------------

export function SombrasSheet({ token, onClose }: { token: Token; onClose: () => void }) {
  const sd = token.sd ?? null;
  const [draft, setDraft] = useState<Sd | null>(null);
  const blank = () => setDraft(token.ownerId ? newHero() : newThreat());
  return (
    <section className="table-panel table-editor table-sheet" aria-label={`Ficha de ${token.name}`}>
      <div className="table-editor-head">
        <strong className="truncate">{token.name}</strong>
        {sd && !draft && (
          <button type="button" className="icon-btn" onClick={() => setDraft(sd)} aria-label="Editar ficha" title="Editar ficha">
            <Pencil size={16} />
          </button>
        )}
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Fechar">
          <X size={18} />
        </button>
      </div>
      {draft ? (
        <SheetForm token={token} draft={draft} setDraft={setDraft} />
      ) : sd ? (
        <SheetPlay token={token} sd={sd} />
      ) : (
        <>
          <p className="field-note">{token.ownerId ? 'Esta personagem ainda não tem ficha do Sombras do Deserto.' : 'Esta ameaça ainda não tem ficha.'}</p>
          <button type="button" className="btn primary" onClick={blank}>
            Criar ficha
          </button>
        </>
      )}
    </section>
  );
}

function Counter({ label, value, max, less, more }: { label: string; value: number; max: number; less: () => void; more: () => void }) {
  return (
    <div className="sd-counter">
      <span>{label}</span>
      <button type="button" disabled={value <= 0} onClick={less} aria-label={`Tirar 1 de ${label}`}>
        <Minus size={13} />
      </button>
      <b>
        {value}
        <small>/{max}</small>
      </b>
      <button type="button" disabled={value >= max} onClick={more} aria-label={`Somar 1 em ${label}`}>
        <Plus size={13} />
      </button>
    </div>
  );
}

function SheetPlay({ token: t, sd }: { token: Token; sd: Sd }) {
  const eyes = useTable((s) => s.settings.eyes);
  const [edge, setEdge] = useState(0);
  const [wantShadow, setShadow] = useState(false);
  const [damage, setDamage] = useState('');
  const [destiny, setDestiny] = useState(1);
  const hero = sd.kind === 'heroi' ? sd : null;
  const shadow = wantShadow && !!hero?.shadow;
  const throwIt = (kind: 'teste' | 'aposta' | 'dano', what: Attr | 'ameaca' | 'recursos') =>
    void tryDice(t.id, { kind, what, edge: kind === 'teste' ? edge : 0, shadow: shadow && kind !== 'dano' }).then(() => {
      if (kind === 'dano') return;
      setEdge(0);
      setShadow(false);
    }, fail);
  const layer = (which: 'armor' | 'breath', delta: number) => void change({ op: 'layer', id: t.id, layer: which, delta });
  const keep = (patch: Partial<Hero>) => hero && void change({ op: 'sd', id: t.id, sd: { ...hero, ...patch } });
  const burden = (i: number, label: string) => (
    <label className={cls('sd-burden', sd.burdens[i] && 'on')}>
      <input type="checkbox" checked={sd.burdens[i]} onChange={(e) => void change({ op: 'burden', id: t.id, index: i, on: e.target.checked })} /> {label}
    </label>
  );

  return (
    <>
      {hero ? (
        <p className="field-note">{[`Nível ${hero.level}`, hero.origin, hero.group].filter(Boolean).join(' · ')}</p>
      ) : (
        <p className="field-note">
          Grau {(sd as Threat).grade} · Limite de Fardos {(sd as Threat).limit}
        </p>
      )}
      <div className="sd-counters">
        {t.hp !== null && <Counter label="Saúde" value={t.hp} max={t.maxHp!} less={() => void change({ op: 'hp', id: t.id, delta: -1 })} more={() => void change({ op: 'hp', id: t.id, delta: 1 })} />}
        <Counter label="Fôlego" value={sd.breath} max={sd.maxBreath} less={() => layer('breath', -1)} more={() => layer('breath', 1)} />
        <Counter label="Armadura" value={sd.armor} max={sd.maxArmor} less={() => layer('armor', -1)} more={() => layer('armor', 1)} />
      </div>
      <form
        className="table-row sd-hit"
        onSubmit={(e) => {
          e.preventDefault();
          const amount = Math.trunc(Number(damage));
          if (!(amount >= 1 && amount <= 999)) return;
          void change({ op: 'hit', id: t.id, amount });
          setDamage('');
        }}
      >
        <input type="number" min={1} max={999} value={damage} placeholder="Dano recebido" aria-label="Dano recebido" onChange={(e) => setDamage(e.target.value)} />
        <button className="btn ghost" disabled={!damage}>
          Levar dano
        </button>
      </form>

      <div className="sd-edge" role="group" aria-label="Vantagem do próximo Teste">
        <button type="button" disabled={edge <= -2} onClick={() => setEdge(edge - 1)} aria-label="Mais desvantagem">
          <Minus size={14} />
        </button>
        <span>
          {EDGES[edge]}
          {edge !== 0 && <b> {edge > 0 ? `+${edge * 2}` : `−${-edge * 2}`}</b>}
        </span>
        <button type="button" disabled={edge >= 2} onClick={() => setEdge(edge + 1)} aria-label="Mais vantagem">
          <Plus size={14} />
        </button>
      </div>
      {hero && (
        <label className="table-check" title="Um d12 no lugar do dado do atributo, uma vez. Volta quando você Ouve os Ecos">
          <input type="checkbox" checked={shadow} disabled={!hero.shadow} onChange={(e) => setShadow(e.target.checked)} />
          {hero.shadow ? 'Usar o Dado das Sombras (d12)' : 'Dado das Sombras já usado'}
        </label>
      )}

      <div className="sd-attrs">
        {hero ? (
          ATTRS.map((a, i) => (
            <div key={a.id}>
              <span>
                {a.name} <b>d{shadow ? 12 : hero.dice[a.id]}</b>
              </span>
              <button type="button" className="btn ghost" title={`d20 + d${shadow ? 12 : hero.dice[a.id]}`} onClick={() => throwIt('teste', a.id)}>
                <Dices size={14} /> Teste
              </button>
              <button type="button" className="btn ghost" title={`Só o dado, contra os Olhos (${eyes})`} onClick={() => throwIt('aposta', a.id)}>
                Aposta
              </button>
              {burden(i, a.burden)}
            </div>
          ))
        ) : (
          <>
            <div>
              <span>
                Ameaça <b>d{(sd as Threat).die}</b>
              </span>
              <button type="button" className="btn ghost" onClick={() => throwIt('teste', 'ameaca')}>
                <Dices size={14} /> Teste
              </button>
              <button type="button" className="btn ghost" title={`Só o dado, contra o Grau (${(sd as Threat).grade})`} onClick={() => throwIt('aposta', 'ameaca')}>
                Aposta
              </button>
            </div>
            <div>
              <span>
                Recursos <b>d{(sd as Threat).res}</b>
              </span>
              <button type="button" className="btn ghost" onClick={() => throwIt('aposta', 'recursos')}>
                Aposta
              </button>
            </div>
            <div className="sd-burdens">{ATTRS.map((a, i) => <span key={a.id}>{burden(i, a.burden)}</span>)}</div>
          </>
        )}
      </div>
      <button type="button" className="btn primary" onClick={() => throwIt('dano', hero ? hero.hit : 'ameaca')}>
        <Swords size={15} /> Causar {damageOf(sd, eyes)} de dano
      </button>

      {hero && (
        <>
          <hr />
          <div className="table-row">
            <select className="select" value={destiny} aria-label="Olhos que o Desafio soma" onChange={(e) => setDestiny(Number(e.target.value))}>
              {[1, 2, 3, 4, 5].map((n) => (
                <option key={n} value={n}>
                  +{n} {n === 1 ? 'Olho' : 'Olhos'}
                </option>
              ))}
            </select>
            <button type="button" className="btn ghost grow" onClick={() => void change({ op: 'desafio', id: t.id, eyes: destiny, echo: false })}>
              Desafio ao Destino
            </button>
          </div>
          {!hero.shadow && (
            <button type="button" className="btn ghost" title="Soma 1 Olho de Teracek" onClick={() => void change({ op: 'desafio', id: t.id, eyes: 1, echo: true })}>
              Ouvir os Ecos (recupera o Dado das Sombras)
            </button>
          )}
          <div className="sd-counters two">
            <Counter label="Suprimentos" value={hero.sp} max={5} less={() => keep({ sp: hero.sp - 1 })} more={() => keep({ sp: hero.sp + 1 })} />
            <Counter label="Recursos Raros" value={hero.rr} max={5} less={() => keep({ rr: hero.rr - 1 })} more={() => keep({ rr: hero.rr + 1 })} />
          </div>
          {hero.crafts.length > 0 && <p className="sheet-text">Ofícios: {hero.crafts.join(', ')} (dão vantagem fora de combate)</p>}
          {hero.question && <p className="sheet-text sd-question">{hero.question}</p>}
        </>
      )}
      {sd.notes && <p className="sheet-text">{sd.notes}</p>}
    </>
  );
}

function SheetForm({ token, draft, setDraft }: { token: Token; draft: Sd; setDraft: (sd: Sd | null) => void }) {
  const [busy, setBusy] = useState(false);
  const hero = draft.kind === 'heroi' ? draft : null;
  const threat = draft.kind === 'ameaca' ? draft : null;
  const set = (patch: Partial<Hero> & Partial<Threat>) => setDraft({ ...draft, ...patch } as Sd);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      // A Armadura, o Fôlego, os Fardos e o que se gasta mudam durante o jogo: valem os de agora, não os de quando a ficha abriu.
      const now = useTable.getState().state?.tokens.find((t) => t.id === token.id)?.sd;
      let next: Sd = draft;
      if (now && now.kind === draft.kind) {
        next = { ...draft, breath: now.breath, burdens: now.burdens, armor: Math.max(0, now.armor + draft.maxArmor - now.maxArmor) };
        if (next.kind === 'heroi' && now.kind === 'heroi') next = { ...next, sp: now.sp, rr: now.rr, shadow: now.shadow };
      } else next = { ...draft, armor: draft.maxArmor, breath: hero ? hero.dice.for : draft.maxBreath };
      await changeTable({ op: 'sd', id: token.id, sd: next });
      setDraft(null);
    } catch (err) {
      fail(err);
      setBusy(false);
    }
  }
  const number = (label: string, key: 'level' | 'weapon' | 'maxArmor' | 'maxBreath' | 'grade' | 'damage' | 'limit', min: number, max: number) => (
    <label className="field">
      <span>{label}</span>
      <input type="number" min={min} max={max} required value={(draft as unknown as Record<string, number>)[key]} onChange={(e) => set({ [key]: Math.trunc(Number(e.target.value) || 0) })} />
    </label>
  );
  const die = (label: string, value: Die, onChange: (d: Die) => void) => (
    <label className="field" key={label}>
      <span>{label}</span>
      <select className="select" value={value} onChange={(e) => onChange(Number(e.target.value) as Die)}>
        {GRADES.map((g) => (
          <option key={g} value={g}>
            d{g}
          </option>
        ))}
      </select>
    </label>
  );
  const choice = (label: string, value: string, options: string[], onChange: (v: string) => void) => (
    <label className="field">
      <span>{label}</span>
      <select className="select" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Escolher…</option>
        {options.map((o) => (
          <option key={o}>{o}</option>
        ))}
      </select>
    </label>
  );
  const talents = hero && ORIGINS.find((o) => o.name === hero.origin)?.talents;

  return (
    <form onSubmit={save}>
      {hero && (
        <>
          <div className="table-fields two">
            {ATTRS.map((a) => die(a.name, hero.dice[a.id], (d) => set({ dice: { ...hero.dice, [a.id]: d } })))}
          </div>
          <p className="field-note">Na criação, distribua d4, d6, d8 e d10. O Fôlego é o máximo do dado de Força.</p>
          <div className="table-fields">
            {number('Nível', 'level', 1, 5)}
            {number('Armadura', 'maxArmor', 0, 5)}
            {number('Arma +', 'weapon', 0, 20)}
          </div>
          <label className="field">
            <span>Ataca com</span>
            <select className="select" value={hero.hit} onChange={(e) => set({ hit: e.target.value as Attr })}>
              {ATTRS.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
          {choice('Origem', hero.origin, ORIGINS.map((o) => o.name), (origin) => set({ origin }))}
          {talents && <p className="field-note">Escolha 1 talento e anote abaixo: {talents.join(', ')}.</p>}
          {choice('Grupo de Expedição', hero.group, GROUPS, (group) => set({ group }))}
          <div className="field" role="group" aria-label="Ofícios">
            <span>Ofícios (2 na criação)</span>
            <div className="sd-crafts">
              {CRAFTS.map((c) => (
                <button key={c} type="button" aria-pressed={hero.crafts.includes(c)} className={cls(hero.crafts.includes(c) && 'on')} disabled={!hero.crafts.includes(c) && hero.crafts.length >= 6} onClick={() => set({ crafts: hero.crafts.includes(c) ? hero.crafts.filter((x) => x !== c) : [...hero.crafts, c] })}>
                  {c}
                </button>
              ))}
            </div>
          </div>
          <label className="field">
            <span>Pergunta Essencial</span>
            <input value={hero.question} maxLength={200} placeholder="O que move esta pessoa?" onChange={(e) => set({ question: e.target.value })} />
          </label>
        </>
      )}
      {threat && (
        <>
          <div className="table-fields">
            {number('Grau', 'grade', 0, 5)}
            {die('Ameaça', threat.die, (d) => set({ die: d }))}
            {die('Recursos', threat.res, (d) => set({ res: d }))}
          </div>
          <div className="table-fields">
            {number('Fôlego', 'maxBreath', 0, 99)}
            {number('Armadura', 'maxArmor', 0, 99)}
            {number('Fardos', 'limit', 0, 20)}
          </div>
          <div className="table-fields two">
            {number('Dano (com a arma)', 'damage', 0, 99)}
            <label className="table-check">
              <input type="checkbox" checked={threat.damageEyes} onChange={(e) => set({ damageEyes: e.target.checked })} /> + Olhos
            </label>
          </div>
        </>
      )}
      <label className="field">
        <span>Anotações</span>
        <textarea rows={5} maxLength={3000} value={draft.notes} placeholder={hero ? 'Talentos, equipamento, história…' : 'Trunfos, táticas, saque…'} onChange={(e) => set({ notes: e.target.value })} />
      </label>
      <div className="table-row">
        <button type="button" className="btn ghost" onClick={() => setDraft(null)}>
          Cancelar
        </button>
        <button className="btn primary grow" disabled={busy}>
          {busy && <LoaderCircle size={16} className="spin" />} Salvar ficha
        </button>
      </div>
    </form>
  );
}
