/**
 * Janela "Novidades": aparece uma vez quando chega uma versão com novidades (changelog.ts).
 * O botão "Novidades" (barra de servidores ou barra de título) e o número da versão abrem a caixinha
 * com tudo o que já mudou, versão por versão.
 */
import { Fragment, useEffect, useId, useMemo, useState } from 'react';
import { ChevronDown, Search, Sparkles, X } from 'lucide-react';
import { LATEST_RELEASE, RELEASES, type Release, type ReleaseItem } from '../changelog';
import { searchReleases } from '../releaseSearch';
import { LiveLogo } from './LiveLogo';
import { closeModal, openModal, useApp } from '../state';
import { cls, readLocal, writeLocal } from '../util';
import { APP_VERSION } from '../version';
import { Modal } from './Modals';
import './WhatsNew.css';

const SEEN_KEY = 'opendiscord.whatsNewSeen';

const fmtDate = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString('pt-BR', { day: 'numeric', month: 'long', year: 'numeric' });

/** Só a versão que acabou de chegar; `all` abre a caixinha com todas. */
export function openWhatsNew(all = false) {
  writeLocal(SEEN_KEY, LATEST_RELEASE.id);
  openModal({ type: 'whatsNew', all });
}

/** Mostra a janela uma vez por versão com novidades, quando nada mais está aberto. */
export function useWhatsNewOnce() {
  useEffect(() => {
    if (readLocal(SEEN_KEY) === LATEST_RELEASE.id) return;
    let tries = 0;
    // Espera o app assentar (e outra janela fechar) antes de abrir.
    const t = window.setInterval(() => {
      tries++;
      if (readLocal(SEEN_KEY) === LATEST_RELEASE.id || tries > 120) {
        window.clearInterval(t);
        return;
      }
      if (tries < 2 || useApp.getState().modal) return;
      window.clearInterval(t);
      openWhatsNew();
    }, 1000);
    return () => window.clearInterval(t);
  }, []);
}

function ItemList({ items }: { items: ReleaseItem[] }) {
  return (
    <ul className="whats-new-list">
      {items.map((item) => (
        <li key={item.title}>
          <span className="whats-new-emoji" aria-hidden>
            {item.emoji}
          </span>
          <span>
            <strong>{item.title}</strong>
            <span>{item.text}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

export function WhatsNewModal({ all = false }: { all?: boolean }) {
  const [history, setHistory] = useState(all);
  if (history) return <HistoryModal />;
  const r = LATEST_RELEASE;
  // Versão sem lista: só o nome, para deixar no ar.
  if (!r.items.length) {
    return (
      <Modal title={r.title} className="whats-new mystery">
        <LiveLogo dance />
        <div className="modal-actions whats-new-actions">
          <button type="button" className="btn primary" onClick={closeModal} autoFocus>
            ?
          </button>
        </div>
      </Modal>
    );
  }
  return (
    <Modal title="Novidades do Concord" className="whats-new">
      <div className="whats-new-head">
        <span className="whats-new-icon" aria-hidden>
          <Sparkles size={22} />
        </span>
        <div>
          <strong>{r.title}</strong>
          <span className="dim small">
            Versão {APP_VERSION.version} · {fmtDate(r.date)}
          </span>
        </div>
      </div>
      <ItemList items={r.items} />
      <div className="modal-actions whats-new-actions">
        <button type="button" className="btn ghost" onClick={() => setHistory(true)}>
          Ver tudo o que já mudou
        </button>
        <button type="button" className="btn primary" onClick={closeModal} autoFocus>
          Entendi
        </button>
      </div>
    </Modal>
  );
}

/** A caixinha: todas as versões, da mais nova para a mais antiga, com busca. */
function HistoryModal() {
  const [text, setText] = useState('');
  const [open, setOpen] = useState<Set<string>>(() => new Set([LATEST_RELEASE.id]));
  const found = useMemo(() => searchReleases(RELEASES, text), [text]);
  const searching = !!text.trim();
  const toggle = (id: string) =>
    setOpen((cur) => {
      const next = new Set(cur);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  return (
    <Modal title="Novidades do Concord" className="whats-new history">
      <div className="whats-new-head">
        <span className="whats-new-icon" aria-hidden>
          <Sparkles size={22} />
        </span>
        <div>
          <strong>Tudo o que já mudou</strong>
          <span className="dim small">
            {RELEASES.length} atualizações desde {fmtDate(RELEASES.at(-1)!.date)} · versão {APP_VERSION.version}
          </span>
        </div>
      </div>
      <div className="friends-search whats-new-search">
        <Search size={16} className="dim" aria-hidden />
        <input
          type="text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Buscar uma novidade"
          aria-label="Buscar uma novidade"
        />
        {text && (
          <button type="button" className="icon-btn" onClick={() => setText('')} aria-label="Limpar busca">
            <X size={16} />
          </button>
        )}
      </div>
      <div className="whats-new-history">
        {found.map((r, i) => (
          <Fragment key={r.id}>
            {r.date !== found[i - 1]?.date && <h3 className="whats-new-day">{fmtDate(r.date)}</h3>}
            <ReleaseBlock release={r} latest={r.id === LATEST_RELEASE.id} open={searching || open.has(r.id)} onToggle={searching ? undefined : () => toggle(r.id)} />
          </Fragment>
        ))}
        {!found.length && (
          <p className="dim small whats-new-none" role="status">
            Nada encontrado para “{text.trim()}”.
          </p>
        )}
      </div>
    </Modal>
  );
}

function ReleaseBlock({ release: r, latest, open, onToggle }: { release: Release; latest: boolean; open: boolean; onToggle?: () => void }) {
  const id = useId();
  const n = r.items.length;
  // Versão sem lista: só o nome, sem explicar (de propósito).
  const empty = n === 0;
  return (
    <section className={cls('whats-new-release', open && !empty && 'open')}>
      <button type="button" className="whats-new-release-head" onClick={onToggle} disabled={empty || !onToggle} aria-expanded={empty ? undefined : open} aria-controls={empty ? undefined : id}>
        <span className="whats-new-release-title">
          {r.title}
          {latest && <em>Mais recente</em>}
        </span>
        {!empty && <small>{n === 1 ? '1 item' : `${n} itens`}</small>}
        {!empty && onToggle && <ChevronDown size={16} aria-hidden />}
      </button>
      {open && !empty && (
        <div id={id}>
          <ItemList items={r.items} />
        </div>
      )}
    </section>
  );
}
