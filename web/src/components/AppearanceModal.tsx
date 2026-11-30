/** I4/I5: janela "Aparência e acessibilidade" (vale só neste aparelho). */
import { useEffect, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import { CHAT_FONTS, DEFAULT_APPEARANCE, updateAppearance, useAppearance, ZOOMS, type Density, type Theme } from '../appearance';
import { DM_SERVER, useApp } from '../state';
import { cls } from '../util';
import { closeModal } from '../state';
import { Modal } from './Modals';

const THEMES: { id: Theme; label: string; detail: string }[] = [
  { id: 'dark', label: 'Escuro', detail: 'O padrão.' },
  { id: 'light', label: 'Claro', detail: 'Fundo branco, bom em ambientes claros.' },
  { id: 'system', label: 'Do sistema', detail: 'Segue o claro/escuro do seu computador ou celular.' },
];

const DENSITIES: { id: Density; label: string; detail: string }[] = [
  { id: 'cozy', label: 'Confortável', detail: 'Mais espaço entre as mensagens.' },
  { id: 'compact', label: 'Compacto', detail: 'Mais mensagens na tela, fotos menores.' },
];

export function AppearanceModal() {
  const a = useAppearance();
  return (
    <Modal title="Aparência e acessibilidade" subtitle="Vale só neste aparelho e muda na hora.">
      <div className="field">
        <span>Tema</span>
        <div className="choice-list three">
          {THEMES.map((t) => (
            <button key={t.id} type="button" className={cls('choice', a.theme === t.id && 'active')} onClick={() => updateAppearance({ theme: t.id })}>
              <span>
                <strong>{t.label}</strong>
                <small>{t.detail}</small>
              </span>
              {a.theme === t.id && <Check size={18} className="choice-check" />}
            </button>
          ))}
        </div>
      </div>

      <div className="field">
        <span>Espaçamento das mensagens</span>
        <div className="choice-list two">
          {DENSITIES.map((d) => (
            <button key={d.id} type="button" className={cls('choice', a.density === d.id && 'active')} onClick={() => updateAppearance({ density: d.id })}>
              <span>
                <strong>{d.label}</strong>
                <small>{d.detail}</small>
              </span>
              {a.density === d.id && <Check size={18} className="choice-check" />}
            </button>
          ))}
        </div>
      </div>

      <div className="field">
        <span>Tamanho do texto das mensagens</span>
        <label className="volume-row">
          <span>A</span>
          <input
            type="range"
            min={0}
            max={CHAT_FONTS.length - 1}
            step={1}
            value={CHAT_FONTS.indexOf(a.chatFont)}
            onChange={(e) => updateAppearance({ chatFont: CHAT_FONTS[Number(e.target.value)]! })}
            aria-label="Tamanho do texto das mensagens"
          />
          <span className="volume-value">{a.chatFont} px</span>
        </label>
        <p className="appearance-sample msg-content">Assim fica o texto das mensagens na conversa.</p>
      </div>

      <div className="field">
        <span>Escala da interface</span>
        <div className="zoom-row" role="radiogroup" aria-label="Escala da interface">
          {ZOOMS.map((z) => (
            <button key={z} type="button" role="radio" aria-checked={a.zoom === z} className={cls('btn sm', a.zoom === z ? 'primary' : 'ghost')} onClick={() => updateAppearance({ zoom: z })}>
              {z}%
            </button>
          ))}
        </div>
      </div>

      <div className="field">
        <span>Acessibilidade</span>
        <Toggle checked={a.reduceMotion} onChange={(v) => updateAppearance({ reduceMotion: v })} label="Reduzir animações" detail="Tira transições e animações, e deixa as fotos em GIF paradas." />
        <Toggle checked={a.highContrast} onChange={(v) => updateAppearance({ highContrast: v })} label="Alto contraste" detail="Textos e bordas mais fortes e contorno grosso no item em foco." />
        <Toggle checked={a.underlineLinks} onChange={(v) => updateAppearance({ underlineLinks: v })} label="Sublinhar links" detail="Links nas mensagens sempre sublinhados, não só pela cor." />
        <Toggle checked={a.announce} onChange={(v) => updateAppearance({ announce: v })} label="Anunciar mensagens novas para leitores de tela" detail="O leitor de tela lê as mensagens que chegam no canal aberto." />
      </div>

      <div className="modal-actions">
        <button className="btn ghost" onClick={() => updateAppearance(DEFAULT_APPEARANCE)}>
          Voltar ao padrão
        </button>
        <button className="btn primary" onClick={closeModal}>
          Pronto
        </button>
      </div>
    </Modal>
  );
}

function Toggle({ checked, onChange, label, detail }: { checked: boolean; onChange: (v: boolean) => void; label: string; detail: string }) {
  return (
    <label className="switch-row">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>
        <strong>{label}</strong>
        <small>{detail}</small>
      </span>
    </label>
  );
}

/**
 * I5: região invisível que o leitor de tela lê em voz alta. Anuncia as
 * mensagens que chegam de outras pessoas no canal aberto.
 */
export function ScreenReaderAnnouncer() {
  const enabled = useAppearance((s) => s.announce);
  const channelId = useApp((s) => (s.activeServerId ? s.activeChannelByServer[s.activeServerId] : undefined));
  const last = useApp((s) => (channelId ? s.messages[channelId]?.items.at(-1) : undefined));
  const meId = useApp((s) => s.me?.id);
  const [text, setText] = useState('');
  const seen = useRef<{ channelId?: string; id?: number }>({});

  useEffect(() => {
    const prev = seen.current;
    seen.current = { channelId, id: last?.id };
    // Trocar de canal não anuncia o histórico; só o que chega depois.
    if (!enabled || !last || prev.channelId !== channelId || prev.id === undefined || last.id <= prev.id) return;
    if (last.author.id === meId || (last.type ?? 'default') !== 'default') return;
    const s = useApp.getState();
    const where = s.activeServerId === DM_SERVER ? '' : ` em ${s.details[last.serverId]?.channels.find((c) => c.id === channelId)?.name ?? 'canal'}`;
    const body = last.content ? last.content.slice(0, 300) : last.attachments?.length ? 'enviou um anexo' : '';
    setText(`${last.author.displayName}${where}: ${body}`);
  }, [channelId, last, enabled, meId]);

  return (
    <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
      {text}
    </div>
  );
}
