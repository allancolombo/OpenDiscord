/**
 * I3: troca rápida (Ctrl+K). Digite para pular para um servidor, canal,
 * conversa ou pessoa. Prefixos filtram: # canais de texto, ! canais de voz,
 * * servidores, @ pessoas e conversas.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Hash, MessageSquare, Server, User as UserIcon, Volume2 } from 'lucide-react';
import { dmTitle, loadDetails, openDm, openVoiceChannel, selectChannel, selectServer, startDm } from '../actions';
import {
  comboFor,
  comboFromEvent,
  comboProblem,
  FIXED_SHORTCUTS,
  formatCombo,
  isDefaultCombo,
  orderedChannels,
  resetAllShortcuts,
  resetShortcut,
  setRecordingShortcut,
  setShortcut,
  SHORTCUT_DEFS,
  shortcutUsing,
  useShortcutBindings,
  type ShortcutId,
} from '../shortcuts';
import { closeModal, openModal, toast, useApp } from '../state';
import { cls, errorMessage } from '../util';
import { isDesktopApp } from './DesktopApp';
import { Modal } from './Modals';

type Kind = 'text' | 'voice' | 'server' | 'dm' | 'user';

interface Item {
  key: string;
  kind: Kind;
  label: string;
  /** servidor ou detalhe mostrado à direita */
  where?: string;
  unread: boolean;
  mentions: number;
  go: () => void;
}

const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase();

const PREFIX: Record<string, Kind[]> = { '#': ['text'], '!': ['voice'], '*': ['server'], '@': ['dm', 'user'] };

function useItems(): Item[] {
  const servers = useApp((s) => s.servers);
  const details = useApp((s) => s.details);
  const dms = useApp((s) => s.dms);
  const rels = useApp((s) => s.relationships);
  const unread = useApp((s) => s.unread);
  const mentions = useApp((s) => s.mentions);
  return useMemo(() => {
    const out: Item[] = [];
    for (const sv of servers) {
      out.push({
        key: `s:${sv.id}`,
        kind: 'server',
        label: sv.name,
        unread: Object.values(unread).includes(sv.id),
        mentions: 0,
        go: () => void selectServer(sv.id),
      });
      const d = details[sv.id];
      if (!d) continue;
      for (const c of orderedChannels(d)) {
        out.push({
          key: `c:${c.id}`,
          kind: c.type === 'voice' ? 'voice' : 'text',
          label: c.name,
          where: sv.name,
          unread: !!unread[c.id],
          mentions: mentions[c.id]?.count ?? 0,
          go: () => (c.type === 'voice' ? void openVoiceChannel(sv.id, c.id) : selectChannel(sv.id, c.id)),
        });
      }
    }
    const dmUsers = new Set<string>();
    for (const d of dms) {
      if (!d.group) dmUsers.add(d.recipient.id);
      out.push({
        key: `d:${d.id}`,
        kind: 'dm',
        label: dmTitle(d),
        where: d.group ? 'Grupo' : `@${d.recipient.username}`,
        unread: !!unread[d.id],
        mentions: mentions[d.id]?.count ?? 0,
        go: () => openDm(d.id),
      });
    }
    // Amigos sem conversa aberta: abre uma nova.
    for (const r of Object.values(rels)) {
      if (r.kind !== 'friend' || dmUsers.has(r.user.id)) continue;
      out.push({
        key: `u:${r.user.id}`,
        kind: 'user',
        label: r.user.displayName,
        where: `@${r.user.username}`,
        unread: false,
        mentions: 0,
        go: () => void startDm(r.user.id).catch((err) => toast(errorMessage(err))),
      });
    }
    return out;
  }, [servers, details, dms, rels, unread, mentions]);
}

const ICON: Record<Kind, typeof Hash> = { text: Hash, voice: Volume2, server: Server, dm: MessageSquare, user: UserIcon };

export function QuickSwitcher() {
  const [query, setQuery] = useState('');
  const [sel, setSel] = useState(0);
  const items = useItems();
  const listRef = useRef<HTMLDivElement>(null);

  // Carrega os canais dos servidores que ainda não foram abertos nesta sessão.
  useEffect(() => {
    const s = useApp.getState();
    for (const sv of s.servers) if (!s.details[sv.id]) void loadDetails(sv.id);
  }, []);

  const results = useMemo(() => {
    const kinds = PREFIX[query[0] ?? ''];
    const q = fold((kinds ? query.slice(1) : query).trim());
    let list = kinds ? items.filter((i) => kinds.includes(i.kind)) : items;
    if (!q) {
      // Sem texto: o que tem novidade primeiro.
      list = kinds ? list : list.filter((i) => i.unread || i.mentions > 0);
      return list.slice(0, 30);
    }
    const scored = list
      .map((i) => {
        const l = fold(i.label);
        const w = fold(i.where ?? '');
        const score = l.startsWith(q) ? 0 : l.includes(q) ? 1 : w.includes(q) ? 2 : -1;
        return { i, score };
      })
      .filter((x) => x.score >= 0)
      .sort((a, b) => a.score - b.score || Number(b.i.mentions > 0) - Number(a.i.mentions > 0) || Number(b.i.unread) - Number(a.i.unread));
    return scored.slice(0, 30).map((x) => x.i);
  }, [items, query]);

  useEffect(() => setSel(0), [query]);
  useEffect(() => {
    listRef.current?.querySelector('.qs-item.active')?.scrollIntoView({ block: 'nearest' });
  }, [sel]);

  const choose = (i: Item | undefined) => {
    if (!i) return;
    closeModal();
    i.go();
  };

  return (
    <Modal title="Troca rápida" subtitle="Para onde você quer ir?">
      <input
        className="qs-input"
        autoFocus
        value={query}
        placeholder="Servidor, canal, conversa ou pessoa"
        aria-label="Buscar servidor, canal, conversa ou pessoa"
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setSel((n) => Math.min(results.length - 1, n + 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setSel((n) => Math.max(0, n - 1));
          } else if (e.key === 'Enter') {
            e.preventDefault();
            choose(results[sel]);
          }
        }}
      />
      <div className="qs-list" ref={listRef} role="listbox" aria-label="Resultados">
        {results.length === 0 ? (
          <p className="dim small qs-empty">{query ? 'Nada encontrado.' : 'Nada com mensagens novas. Digite para buscar.'}</p>
        ) : (
          results.map((i, n) => {
            const Icon = ICON[i.kind];
            return (
              <button
                key={i.key}
                role="option"
                aria-selected={n === sel}
                className={cls('qs-item', n === sel && 'active', i.unread && 'unread')}
                onMouseEnter={() => setSel(n)}
                onClick={() => choose(i)}
              >
                <Icon size={16} className="dim" />
                <span className="truncate qs-label">{i.label}</span>
                {i.mentions > 0 && <span className="mention-badge">{i.mentions}</span>}
                {i.where && <span className="qs-where truncate">{i.where}</span>}
              </button>
            );
          })
        )}
      </div>
      <p className="field-note qs-hint">
        Dica: comece com <kbd>#</kbd> canais de texto, <kbd>!</kbd> voz, <kbd>*</kbd> servidores, <kbd>@</kbd> pessoas.{' '}
        <button className="link-btn" onClick={() => openModal({ type: 'shortcuts' })}>
          Ver e trocar os atalhos
        </button>
      </p>
    </Modal>
  );
}

/** Lista de atalhos com troca de tecla (na janela do Ctrl+/ e na aba Atalhos das configurações). */
export function ShortcutsTable() {
  useShortcutBindings((st) => st.custom); // redesenha quando um atalho muda
  const [editing, setEditing] = useState<ShortcutId | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  // Gravando: a próxima combinação vira o atalho (Esc cancela, Backspace desliga).
  useEffect(() => {
    if (!editing) return;
    setRecordingShortcut(true);
    const onKey = (e: KeyboardEvent) => {
      const combo = comboFromEvent(e);
      if (!combo) return;
      e.preventDefault();
      e.stopPropagation();
      if (combo === 'Escape') {
        setEditing(null);
        return;
      }
      if (combo === 'Backspace' || combo === 'Delete') {
        setShortcut(editing, '');
        setEditing(null);
        return;
      }
      const bad = comboProblem(combo);
      if (bad) {
        setProblem(bad);
        return;
      }
      const other = shortcutUsing(combo, editing);
      if (other) {
        setProblem(`${formatCombo(combo)} já é usado em "${SHORTCUT_DEFS.find((d) => d.id === other)!.what}". Troque aquele primeiro ou escolha outra.`);
        return;
      }
      setShortcut(editing, combo);
      setEditing(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      setRecordingShortcut(false);
    };
  }, [editing]);

  useEffect(() => setProblem(null), [editing]);

  return (
    <>
      <table className="shortcuts-table">
        <tbody>
          {SHORTCUT_DEFS.filter((d) => d.id !== 'overlayEdit' || isDesktopApp()).map((d) => {
            const isEditing = editing === d.id;
            return (
              <tr key={d.id} className={cls(isEditing && 'editing')}>
                <td>
                  <button
                    className={cls('shortcut-key', isEditing && 'recording')}
                    aria-label={`Trocar o atalho de ${d.what}`}
                    onClick={() => setEditing(isEditing ? null : d.id)}
                  >
                    {isEditing ? 'Aperte as teclas…' : <kbd>{formatCombo(comboFor(d.id))}</kbd>}
                  </button>
                </td>
                <td>
                  {d.what}
                  {isEditing && (
                    <div className="field-note shortcut-help">
                      {problem ?? 'Esc cancela, Backspace desliga o atalho.'}
                    </div>
                  )}
                </td>
                <td className="shortcut-reset">
                  {!isDefaultCombo(d.id) && (
                    <button className="link-btn" onClick={() => resetShortcut(d.id)} title={`Voltar para ${formatCombo(d.combo)}`}>
                      Padrão
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
          {FIXED_SHORTCUTS.map((s) => (
            <tr key={s.keys}>
              <td>
                <kbd>{s.keys}</kbd>
              </td>
              <td>{s.what}</td>
              <td />
            </tr>
          ))}
        </tbody>
      </table>
      {SHORTCUT_DEFS.some((d) => !isDefaultCombo(d.id)) && (
        <p className="field-note">
          <button className="link-btn" onClick={() => resetAllShortcuts()}>
            Voltar todos os atalhos ao padrão
          </button>
        </p>
      )}
    </>
  );
}

export function ShortcutsModal() {
  return (
    <Modal title="Atalhos de teclado" subtitle="Clique num atalho para trocar a tecla. No navegador, funcionam com a janela do app em foco.">
      <ShortcutsTable />
    </Modal>
  );
}
