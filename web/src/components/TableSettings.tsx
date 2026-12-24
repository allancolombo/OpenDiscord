import { useEffect, useState } from 'react';
import { Copy, Mic, RefreshCw, X } from 'lucide-react';
import { openModal, toast, useApp } from '../state';
import { myMask } from '../table/hearing';
import { changeTable, speakAs, useTable, type TableChange, type TableSettings, type Token } from '../table/store';
import { TOKEN_VOICES, type TokenVoice } from '../table/voices';
import { errorMessage } from '../util';
import { useVoice } from '../voice/store';

const fail = (err: unknown) => toast(errorMessage(err));
const change = (c: TableChange) => changeTable(c).catch(fail);

/** O que vale para a mesa inteira: regras, voz na chamada e overlay da live. Só o mestre abre. */
export function SettingsPanel({ serverId, onClose }: { serverId: string; onClose: () => void }) {
  const { voice, system, overlay } = useTable((s) => s.settings);
  const meters = useTable((s) => s.state!.grid.meters);
  const [reach, setReach] = useState(voice.reach);
  useEffect(() => setReach(voice.reach), [voice.reach]);
  const saveVoice = (patch: Partial<TableSettings['voice']>) => void change({ op: 'hearing', ...voice, ...patch });
  const saveReach = () => reach !== voice.reach && saveVoice({ reach });
  const link = overlay?.key ? `${window.location.origin}/overlay/mesa/${serverId}/${overlay.key}` : null;
  const show = (label: string, key: 'party' | 'dice' | 'turns') => (
    <label className="table-check">
      <input type="checkbox" checked={overlay![key]} onChange={(e) => void change({ op: 'overlay', party: overlay!.party, dice: overlay!.dice, turns: overlay!.turns, [key]: e.target.checked })} /> {label}
    </label>
  );
  const renew = () =>
    openModal({
      type: 'confirm',
      title: 'Trocar o link do overlay',
      message: 'O link atual para de funcionar na hora. Você vai precisar colar o novo no OBS.',
      confirmLabel: 'Trocar',
      onConfirm: async () => {
        await changeTable({ op: 'overlayKey', on: true });
      },
    });

  return (
    <div className="table-panel table-map table-settings" role="group" aria-label="Ajustes da mesa">
      <div className="table-editor-head">
        <strong>Ajustes da mesa</strong>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Fechar">
          <X size={18} />
        </button>
      </div>

      <label>
        Regras
        <select className="select" value={system} onChange={(e) => void change({ op: 'system', system: e.target.value as TableSettings['system'] })}>
          <option value="livre">Livre (qualquer sistema)</option>
          <option value="sombras">Sombras do Deserto</option>
        </select>
      </label>
      {system === 'sombras' && <p className="field-note">Liga a ficha do livro, os Olhos de Teracek, os turnos por lado e as ameaças prontas.</p>}

      <h3>Voz na chamada</h3>
      <label className="table-check">
        <input type="checkbox" checked={voice.on} onChange={(e) => saveVoice({ on: e.target.checked })} /> Quem está longe no mapa fala mais baixo
      </label>
      {voice.on && (
        <>
          <label>
            Alcance: {reach} quadrados ({Math.round(reach * meters * 10) / 10} m)
            <input type="range" min={3} max={40} value={reach} onChange={(e) => setReach(Number(e.target.value))} onPointerUp={saveReach} onKeyUp={saveReach} />
          </label>
          <label className="table-check">
            <input type="checkbox" checked={voice.walls} onChange={(e) => saveVoice({ walls: e.target.checked })} /> Paredes e portas fechadas abafam
          </label>
        </>
      )}
      <p className="field-note">Vale nos canais de voz deste servidor. Quem não tem fichinha na cena, como o mestre, ouve todos e é ouvido por todos.</p>

      <h3>Overlay para a live</h3>
      {link ? (
        <>
          <button className="btn primary" onClick={() => void navigator.clipboard.writeText(link).then(() => toast('Link do overlay copiado.'), fail)}>
            <Copy size={15} /> Copiar link
          </button>
          <div className="table-row">
            <button className="btn ghost grow" onClick={renew}>
              <RefreshCw size={14} /> Trocar
            </button>
            <button className="btn ghost grow" onClick={() => void change({ op: 'overlayKey', on: false })}>
              Desligar
            </button>
          </div>
          {show('Grupo e vida', 'party')}
          {show('Dados', 'dice')}
          {show('Turnos', 'turns')}
          <p className="field-note">No OBS, crie uma fonte Navegador com este link, em 1920 × 1080. Dados escondidos e inimigos ocultos não aparecem. Quem tiver o link consegue ver o overlay.</p>
        </>
      ) : (
        <>
          <button className="btn primary" onClick={() => void change({ op: 'overlayKey', on: true })}>
            Criar link para o OBS
          </button>
          <p className="field-note">Mostra na live o grupo, os dados e de quem é a vez.</p>
        </>
      )}
    </div>
  );
}

/** No cartão da fichinha, para o mestre: a voz dela e falar por ela. */
export function TokenVoiceRow({ serverId, token }: { serverId: string; token: Token }) {
  const masked = useTable((s) => myMask(s.masks)?.id === token.id);
  const inCall = useVoice((s) => s.status !== 'idle' && s.serverId === serverId);
  return (
    <div className="table-row">
      <select className="select" value={token.voice ?? ''} aria-label={`Voz de ${token.name}`} onChange={(e) => void change({ op: 'voice', id: token.id, voice: (e.target.value || null) as TokenVoice | null })}>
        <option value="">Voz normal</option>
        {TOKEN_VOICES.map((v) => (
          <option key={v.id} value={v.id}>
            {v.label}
          </option>
        ))}
      </select>
      <button
        className={masked ? 'btn primary' : 'btn ghost'}
        aria-pressed={masked}
        title={masked ? 'Voltar à sua voz' : 'Na chamada, sua voz sai com este efeito e deste lugar do mapa'}
        onClick={() => {
          void speakAs(masked ? null : token.id).catch(fail);
          if (!masked && !inCall) toast('Entre num canal de voz deste servidor para o grupo ouvir.');
        }}
      >
        <Mic size={14} /> {masked ? 'Falando' : 'Falar por ela'}
      </button>
    </div>
  );
}

/** Lembrete de que o microfone está com a voz de uma fichinha. */
export function MaskBar() {
  const me = useApp((s) => s.me?.id);
  const mask = useTable((s) => (me ? s.masks[me] : undefined));
  if (!mask) return null;
  return (
    <div className="table-panel table-preparing table-mask" role="status">
      <Mic size={16} />
      <span className="truncate">
        Você fala como <b>{mask.name}</b>
      </span>
      <button className="btn ghost" onClick={() => void speakAs(null).catch(fail)}>
        Voltar à minha voz
      </button>
    </div>
  );
}
