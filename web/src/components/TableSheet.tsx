import { useState, type FormEvent } from 'react';
import { Dices, LoaderCircle, Pencil, Plus, Trash, X } from 'lucide-react';
import { changeTable, check, type Sheet, type SheetField, type Token } from '../table/store';
import { toast } from '../state';
import { cls, errorMessage } from '../util';

const field = (name: string, value: number, roll = ''): SheetField => ({ name, value, roll });
/** Pontos de partida: a pessoa muda tudo depois. */
const TEMPLATES: { label: string; sheet: Sheet }[] = [
  {
    label: 'D&D 5e',
    sheet: {
      fields: [
        ...['Força', 'Destreza', 'Constituição', 'Inteligência', 'Sabedoria', 'Carisma'].map((n) => field(n, 10, '1d20+mod')),
        field('Percepção', 0, '1d20+valor'),
        field('Ataque', 2, '1d20+valor'),
        field('Dano', 0, '1d8+valor'),
        field('Classe de Armadura', 10),
      ],
      text: '',
    },
  },
  { label: 'Simples (d20 + valor)', sheet: { fields: ['Corpo', 'Agilidade', 'Mente', 'Lábia', 'Sorte'].map((n) => field(n, 2, '1d20+valor')), text: '' } },
  { label: 'Em branco', sheet: { fields: [field('', 0, '1d20+valor')], text: '' } },
];
const mod = (value: number) => {
  const m = Math.floor((value - 10) / 2);
  return m < 0 ? `−${-m}` : `+${m}`;
};

/** Ficha do personagem: clicar numa linha rola os dados dela. Só o dono e o mestre abrem. */
export function SheetPanel({ token, onClose }: { token: Token; onClose: () => void }) {
  const [draft, setDraft] = useState<Sheet | null>(null);
  const [busy, setBusy] = useState(false);
  const { sheet } = token;
  const set = (i: number, patch: Partial<SheetField>) => setDraft((d) => d && { ...d, fields: d.fields.map((f, n) => (n === i ? { ...f, ...patch } : f)) });

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!draft || busy) return;
    setBusy(true);
    try {
      // Linha sem nome é linha que a pessoa desistiu de preencher.
      await changeTable({ op: 'sheet', id: token.id, sheet: { text: draft.text, fields: draft.fields.filter((f) => f.name.trim()) } });
      setDraft(null);
    } catch (err) {
      toast(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="table-panel table-editor table-sheet" onSubmit={save} aria-label={`Ficha de ${token.name}`}>
      <div className="table-editor-head">
        <strong className="truncate">{token.name}</strong>
        {sheet && !draft && (
          <button type="button" className="icon-btn" onClick={() => setDraft(sheet)} aria-label="Editar ficha" title="Editar ficha">
            <Pencil size={16} />
          </button>
        )}
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Fechar">
          <X size={18} />
        </button>
      </div>

      {!sheet && !draft && (
        <>
          <p className="field-note">Escolha um modelo para começar. Dá para mudar os nomes, os valores e os dados.</p>
          {TEMPLATES.map((t) => (
            <button key={t.label} type="button" className="btn ghost" onClick={() => setDraft(t.sheet)}>
              {t.label}
            </button>
          ))}
        </>
      )}

      {sheet && !draft && (
        <>
          <div className="sheet-lines">
            {sheet.fields.map((f, i) => {
              const body = (
                <>
                  <span className="truncate">{f.name}</span>
                  {/mod/i.test(f.roll) && <small>{mod(f.value)}</small>}
                  <b>{f.value}</b>
                </>
              );
              return f.roll ? (
                <button key={i} type="button" title={`Rolar ${f.roll}`} onClick={() => void check(token.id, i, f.name).catch((err) => toast(errorMessage(err)))}>
                  <Dices size={15} />
                  {body}
                </button>
              ) : (
                <div key={i}>{body}</div>
              );
            })}
          </div>
          {sheet.text && <p className="sheet-text">{sheet.text}</p>}
        </>
      )}

      {draft && (
        <>
          <div className="sheet-edit">
            <span>Nome</span>
            <span>Valor</span>
            <span>Dados</span>
            <span />
            {draft.fields.map((f, i) => (
              <div key={i} className={cls('sheet-edit-row')}>
                <input value={f.name} maxLength={24} aria-label={`Nome da linha ${i + 1}`} onChange={(e) => set(i, { name: e.target.value })} />
                <input type="number" min={-9999} max={9999} value={f.value} aria-label={`Valor de ${f.name}`} onChange={(e) => set(i, { value: Math.trunc(Number(e.target.value) || 0) })} />
                <input value={f.roll} maxLength={40} placeholder="Não rola" aria-label={`Dados de ${f.name}`} onChange={(e) => set(i, { roll: e.target.value })} />
                <button type="button" className="icon-btn" aria-label={`Tirar ${f.name || 'a linha'}`} onClick={() => setDraft({ ...draft, fields: draft.fields.filter((_, n) => n !== i) })}>
                  <Trash size={15} />
                </button>
              </div>
            ))}
          </div>
          {draft.fields.length < 40 && (
            <button type="button" className="btn ghost" onClick={() => setDraft({ ...draft, fields: [...draft.fields, field('', 0, '1d20+valor')] })}>
              <Plus size={15} /> Nova linha
            </button>
          )}
          <p className="field-note">
            Nos dados, <b>valor</b> é o número da linha e <b>mod</b> é o modificador de D&D (16 vira +3).
          </p>
          <label className="field">
            <span>Anotações</span>
            <textarea rows={5} maxLength={4000} value={draft.text} placeholder="Equipamento, magias, história…" onChange={(e) => setDraft({ ...draft, text: e.target.value })} />
          </label>
          <div className="table-row">
            <button type="button" className="btn ghost" onClick={() => setDraft(null)}>
              Cancelar
            </button>
            <button className="btn primary grow" disabled={busy}>
              {busy && <LoaderCircle size={16} className="spin" />} Salvar ficha
            </button>
          </div>
        </>
      )}
    </form>
  );
}
