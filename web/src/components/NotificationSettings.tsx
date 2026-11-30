import { Check } from 'lucide-react';
import { closeModal, toast, useApp } from '../state';
import { isMutedPref, prefOf, saveNotifPref, useNotifPrefs, type NotifLevel } from '../notifPrefs';
import { cls, errorMessage } from '../util';
import { Modal } from './Modals';

const LEVELS: { id: NotifLevel; label: string; detail: string }[] = [
  { id: 'all', label: 'Todas as mensagens', detail: 'Som e notificação para cada mensagem nova.' },
  { id: 'mentions', label: 'Só @menções', detail: 'Só quando alguém menciona você, um cargo seu ou @everyone.' },
  { id: 'none', label: 'Nada', detail: 'Sem som nem notificação. Os contadores de menção continuam.' },
];

const MUTE_OPTIONS: { label: string; ms: number }[] = [
  { label: 'Por 15 minutos', ms: 15 * 60_000 },
  { label: 'Por 1 hora', ms: 60 * 60_000 },
  { label: 'Por 8 horas', ms: 8 * 60 * 60_000 },
  { label: 'Por 24 horas', ms: 24 * 60 * 60_000 },
  { label: 'Até eu desativar', ms: -1 },
];

function untilLabel(until: number) {
  if (until === -1) return 'até você desativar';
  return `até ${new Date(until).toLocaleString('pt-BR', { weekday: 'short', hour: '2-digit', minute: '2-digit' })}`;
}

/** Notificações de um servidor (sem channelId) ou de um canal. */
export function NotificationSettingsModal({ serverId, channelId }: { serverId: string; channelId?: string }) {
  const server = useApp((s) => s.servers.find((x) => x.id === serverId));
  const channel = useApp((s) => (channelId ? s.details[serverId]?.channels.find((c) => c.id === channelId) : undefined));
  const prefs = useNotifPrefs();
  const type = channelId ? 'channel' : 'server';
  const targetId = channelId ?? serverId;
  const pref = prefOf(prefs, type, targetId);
  const serverPref = prefOf(prefs, 'server', serverId);
  const muted = isMutedPref(pref);
  const inherited = serverPref?.level ?? 'all';

  async function save(patch: Parameters<typeof saveNotifPref>[2]) {
    try {
      await saveNotifPref(type, targetId, patch);
    } catch (err) {
      toast(errorMessage(err));
    }
  }

  if (!server || (channelId && !channel)) return null;
  const name = channel ? `#${channel.name}` : server.name;

  return (
    <Modal title="Configurações de notificação" subtitle={name}>
      <div className="field">
        <span>{channel ? 'Silenciar canal' : 'Silenciar servidor'}</span>
        {muted ? (
          <div className="mute-state">
            <span>
              Silenciado {untilLabel(pref!.mutedUntil!)}. Sem som, sem notificação e sem destaque de mensagens novas.
            </span>
            <button className="btn ghost sm" onClick={() => void save({ mutedUntil: null })}>
              Ativar de novo
            </button>
          </div>
        ) : (
          <select
            className="select"
            value=""
            aria-label="Silenciar"
            onChange={(e) => {
              const ms = Number(e.target.value);
              if (e.target.value) void save({ mutedUntil: ms === -1 ? -1 : Date.now() + ms });
            }}
          >
            <option value="">Não silenciado: escolha por quanto tempo silenciar…</option>
            {MUTE_OPTIONS.map((o) => (
              <option key={o.ms} value={o.ms}>
                {o.label}
              </option>
            ))}
          </select>
        )}
        {channel && !muted && isMutedPref(serverPref) && (
          <p className="field-note">O servidor inteiro está silenciado {untilLabel(serverPref!.mutedUntil!)}.</p>
        )}
      </div>

      <div className="field">
        <span>Quando avisar</span>
        <div className="choice-list">
          {channel && (
            <button type="button" className={cls('choice', !pref?.level && 'active')} onClick={() => void save({ level: null })}>
              <span>
                <strong>Padrão do servidor</strong>
                <small>Agora: {LEVELS.find((l) => l.id === inherited)!.label.toLowerCase()}.</small>
              </span>
              {!pref?.level && <Check size={18} className="choice-check" />}
            </button>
          )}
          {LEVELS.map((l) => {
            const active = channel ? pref?.level === l.id : (pref?.level ?? 'all') === l.id;
            return (
              <button key={l.id} type="button" className={cls('choice', active && 'active')} onClick={() => void save({ level: l.id })}>
                <span>
                  <strong>{l.label}</strong>
                  <small>{l.detail}</small>
                </span>
                {active && <Check size={18} className="choice-check" />}
              </button>
            );
          })}
        </div>
      </div>

      {!channel && (
        <label className="switch-row">
          <input
            type="checkbox"
            checked={!!pref?.suppressEveryone}
            onChange={(e) => void save({ suppressEveryone: e.target.checked })}
          />
          <span>
            <strong>Ignorar @everyone e @here</strong>
            <small>Com "Só @menções", avisos para todo mundo não tocam som nem geram notificação.</small>
          </span>
        </label>
      )}

      <div className="modal-actions">
        <button className="btn primary" onClick={closeModal}>
          Pronto
        </button>
      </div>
    </Modal>
  );
}
