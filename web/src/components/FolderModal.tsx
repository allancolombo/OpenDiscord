/** S7: nome e cor de uma pasta de servidores, ou desfazer a pasta. */
import { useState, type FormEvent } from 'react';
import { Check, FolderX } from 'lucide-react';
import { saveServerLayout } from '../actions';
import { closeModal, useApp } from '../state';
import { dissolveFolder, fromBlocks, toBlocks, updateFolder } from '../serverLayout';
import { cls } from '../util';
import { Modal } from './Modals';
import { FOLDER_DEFAULT_COLOR } from './ServerRail';

const FOLDER_COLORS = ['#5b8cff', '#7c5cff', '#c084fc', '#f2709c', '#f0545c', '#ff8a4c', '#f5b83d', '#3ecf8e', '#22b8cf', '#94a3b8'];

export function FolderModal({ folderId }: { folderId: string }) {
  const folder = useApp((s) => s.folders.find((f) => f.id === folderId));
  const [name, setName] = useState(folder?.name ?? '');
  const [color, setColor] = useState(folder?.color ?? FOLDER_DEFAULT_COLOR);
  if (!folder) return null;

  function save(transform: (b: ReturnType<typeof toBlocks>) => ReturnType<typeof toBlocks>) {
    const s = useApp.getState();
    const layout = fromBlocks(transform(toBlocks(s.servers.map((x) => x.id), s.folders)));
    void saveServerLayout(layout.serverIds, layout.folders);
    closeModal();
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    save((b) => updateFolder(b, folderId, { name: name.trim(), color }));
  }

  return (
    <Modal title="Configurações da pasta" subtitle={`${folder.serverIds.length} servidores`}>
      <form onSubmit={submit}>
        <label className="field">
          <span>Nome da pasta</span>
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={32} placeholder="Sem nome (mostra os nomes dos servidores)" />
        </label>
        <div className="field">
          <span>Cor</span>
          <div className="swatches" role="radiogroup" aria-label="Cor da pasta">
            {FOLDER_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={color === c}
                aria-label={`Cor ${c}`}
                className={cls('swatch', color === c && 'active')}
                style={{ background: c }}
                onClick={() => setColor(c)}
              >
                {color === c && <Check size={14} />}
              </button>
            ))}
          </div>
        </div>
        <div className="modal-actions">
          <button type="button" className="btn ghost danger-text" onClick={() => save((b) => dissolveFolder(b, folderId))}>
            <FolderX size={16} /> Desfazer pasta
          </button>
          <div className="spacer" />
          <button type="button" className="btn ghost" onClick={closeModal}>
            Cancelar
          </button>
          <button className="btn primary">Salvar</button>
        </div>
      </form>
    </Modal>
  );
}
