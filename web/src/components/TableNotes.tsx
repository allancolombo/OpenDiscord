import { useEffect, useState, type FormEvent } from 'react';
import { ChevronLeft, ImagePlus, LoaderCircle, Plus, Trash, X } from 'lucide-react';
import { openImage, pickImageFile, renderCrop } from '../image';
import { openModal, toast } from '../state';
import { deleteNote, markNotesRead, removeNoteImage, saveNote, shareNote, uploadNoteImage, useTable, type Note } from '../table/store';
import type { Member } from '../types';
import { cls, errorMessage } from '../util';

const fail = (err: unknown) => toast(errorMessage(err));

/** Imagem da nota: inteira, só reduzida para um envio leve. */
async function noteImage(file: File): Promise<Blob> {
  const img = await openImage(file);
  try {
    for (const [side, quality] of [
      [2048, 0.86],
      [1600, 0.7],
      [1100, 0.6],
    ] as const) {
      const k = Math.min(1, side / Math.max(img.width, img.height));
      const blob = await renderCrop(img, { x: 0, y: 0, w: img.width, h: img.height }, Math.max(1, Math.round(img.width * k)), Math.max(1, Math.round(img.height * k)), quality);
      if (blob.size <= 2 * 1024 * 1024) return blob;
    }
  } finally {
    img.close();
  }
  throw new Error('Essa imagem ficou grande demais. Tente uma menor.');
}

const sharedLabel = (n: Note, members: Map<string, Member>) =>
  n.shared === 'all' ? 'Entregue para todos' : Array.isArray(n.shared) ? `Entregue para ${n.shared.map((id) => members.get(id)?.displayName ?? 'quem saiu').join(', ')}` : 'Só você vê';

/** Mestre: as notas e a quem entregar. Jogador: as pistas que recebeu. */
export function NotesPanel({ serverId, gm, meId, members, onOpen, onClose }: { serverId: string; gm: boolean; meId?: string; members: Map<string, Member>; onOpen: (id: string) => void; onClose: () => void }) {
  const notes = useTable((s) => s.notes);
  const read = useTable((s) => s.read);
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  // Ao fechar, tudo o que estava na lista conta como lido.
  useEffect(() => () => void (!gm && markNotesRead()), [gm]);
  const current = notes.find((n) => n.id === editing);
  const title = gm ? 'Notas do mestre' : 'Pistas';

  if (gm && (editing === 'new' || current)) {
    return <NoteEditor key={current?.id ?? 'new'} serverId={serverId} note={current ?? null} meId={meId} members={members} onBack={() => setEditing(null)} onSaved={setEditing} onClose={onClose} />;
  }
  return (
    <div className="table-panel table-editor table-notes" role="group" aria-label={title}>
      <div className="table-editor-head">
        <strong>{title}</strong>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Fechar">
          <X size={18} />
        </button>
      </div>
      {!notes.length && <p className="field-note">{gm ? 'Escreva aqui o que só você sabe. Quando quiser, entregue uma nota aos jogadores como pista.' : 'O mestre ainda não entregou nenhuma pista a você.'}</p>}
      <div className="scene-list">
        {notes.map((n) => (
          <button key={n.id} type="button" className={cls(!gm && !read.includes(n.id) && 'unread')} onClick={() => (gm ? setEditing(n.id) : onOpen(n.id))}>
            <span className="truncate">{n.title}</span>
            {gm && <small className="truncate">{sharedLabel(n, members)}</small>}
          </button>
        ))}
      </div>
      {gm && (
        <button type="button" className="btn primary" onClick={() => setEditing('new')}>
          <Plus size={15} /> Nova nota
        </button>
      )}
    </div>
  );
}

function NoteEditor({
  serverId,
  note,
  meId,
  members,
  onBack,
  onSaved,
  onClose,
}: {
  serverId: string;
  note: Note | null;
  meId?: string;
  members: Map<string, Member>;
  onBack: () => void;
  onSaved: (id: string) => void;
  onClose: () => void;
}) {
  const [title, setTitle] = useState(note?.title ?? '');
  const [body, setBody] = useState(note?.body ?? '');
  const [busy, setBusy] = useState(false);
  const dirty = title !== (note?.title ?? '') || body !== (note?.body ?? '');
  const people = [...members.values()].filter((m) => !m.bot && m.id !== meId);
  const got = Array.isArray(note?.shared) ? note.shared : [];

  async function run(work: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    try {
      await work();
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  }
  const save = async () => {
    const { id } = await saveNote({ id: note?.id, title: title.trim(), body });
    return id;
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => onSaved(await save()));
  };
  const share = (to: 'none' | 'all' | string[]) =>
    run(async () => {
      // Entregar também salva: ninguém recebe a versão antiga do que está na tela.
      const id = dirty || !note ? await save() : note.id;
      await shareNote(id, to);
      onSaved(id);
    });
  const pickImage = () =>
    run(async () => {
      const file = await pickImageFile();
      if (!file) return;
      const blob = await noteImage(file);
      const id = dirty || !note ? await save() : note.id;
      await uploadNoteImage(serverId, id, blob);
      onSaved(id);
    });

  return (
    <form className="table-panel table-editor table-notes" onSubmit={submit} aria-label={note ? 'Editar nota' : 'Nova nota'}>
      <div className="table-editor-head">
        <button type="button" className="icon-btn" onClick={onBack} aria-label="Voltar para as notas">
          <ChevronLeft size={18} />
        </button>
        <strong>{note ? 'Editar nota' : 'Nova nota'}</strong>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Fechar">
          <X size={18} />
        </button>
      </div>
      <label className="field">
        <span>Título</span>
        <input autoFocus={!note} value={title} maxLength={80} required onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label className="field">
        <span>Texto</span>
        <textarea rows={7} value={body} maxLength={5000} onChange={(e) => setBody(e.target.value)} />
      </label>
      {note?.imageUrl && <img src={note.imageUrl} alt="Imagem da nota" />}
      <div className="table-row">
        <button type="button" className="btn ghost grow" disabled={busy || !title.trim()} onClick={() => void pickImage()}>
          <ImagePlus size={15} /> {note?.imageUrl ? 'Trocar imagem' : 'Pôr imagem'}
        </button>
        {note?.imageUrl && (
          <button type="button" className="btn ghost" disabled={busy} onClick={() => void run(() => removeNoteImage(serverId, note.id))}>
            Tirar
          </button>
        )}
      </div>
      <div className="table-row">
        {note && (
          <button
            type="button"
            className="btn danger"
            aria-label="Excluir nota"
            title="Excluir nota"
            onClick={() =>
              openModal({
                type: 'confirm',
                title: `Excluir "${note.title}"`,
                message: 'A nota some para você e para quem recebeu. Isso não pode ser desfeito.',
                confirmLabel: 'Excluir',
                danger: true,
                onConfirm: async () => {
                  await deleteNote(note.id);
                  onBack();
                },
              })
            }
          >
            <Trash size={15} />
          </button>
        )}
        <button className="btn primary grow" disabled={busy || !title.trim() || !dirty}>
          {busy && <LoaderCircle size={15} className="spin" />} Salvar
        </button>
      </div>
      <fieldset className="note-share" disabled={busy || !title.trim()}>
        <legend>Entregar como pista</legend>
        <label className="table-check">
          <input type="checkbox" checked={note?.shared === 'all'} onChange={(e) => void share(e.target.checked ? 'all' : 'none')} /> Todos os jogadores
        </label>
        {note?.shared !== 'all' &&
          people.map((m) => (
            <label key={m.id} className="table-check">
              <input type="checkbox" checked={got.includes(m.id)} onChange={(e) => void share(e.target.checked ? [...got, m.id] : got.filter((id) => id !== m.id))} />
              <span className="truncate">{m.displayName}</span>
            </label>
          ))}
      </fieldset>
    </form>
  );
}

/** Uma pista aberta por cima do mapa, como um papel entregue na mesa. */
export function Handout({ note, fresh, onClose }: { note: Note; fresh: boolean; onClose: () => void }) {
  return (
    <div className="table-handout" onClick={(e) => e.target === e.currentTarget && onClose()} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <article role="dialog" aria-label={note.title}>
        {fresh && <small>O mestre entregou uma pista</small>}
        <h2>{note.title}</h2>
        {note.imageUrl && (
          <a href={note.imageUrl} target="_blank" rel="noreferrer" title="Abrir a imagem inteira">
            <img src={note.imageUrl} alt="" />
          </a>
        )}
        {note.body && <p>{note.body}</p>}
        <button className="btn primary" autoFocus onClick={onClose}>
          Guardar
        </button>
      </article>
    </div>
  );
}
