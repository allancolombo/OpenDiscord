import { useState } from 'react';
import { Check, Slash, Trash, X } from 'lucide-react';
import { removeChannelOverwrite, setChannelOverwrite } from '../actions';
import { accessOf, can, CHANNEL_PERMISSIONS, Perm, PERMISSION_GROUPS } from '../permissions';
import { toast, useApp } from '../state';
import type { Channel, Overwrite, ServerDetails } from '../types';
import { cls, errorMessage } from '../util';

type Target = { type: 'role' | 'member'; id: string };
type State = 'allow' | 'inherit' | 'deny';

const ITEMS = PERMISSION_GROUPS.flatMap((g) => g.items).filter((i) => (i.flag & CHANNEL_PERMISSIONS) === i.flag);

/**
 * Exceções de permissão de um canal ou categoria: para @everyone, cargos e pessoas,
 * cada permissão fica liberada, negada ou "padrão" (vem do cargo / da categoria).
 */
export function ChannelPermissions({ details, channel }: { details: ServerDetails; channel: Channel }) {
  const meId = useApp((s) => s.me?.id);
  const everyone = details.roles.find((r) => r.isDefault)!;
  const actor = accessOf(details, meId, channel.id);
  const [selected, setSelected] = useState<Target>({ type: 'role', id: everyone.id });
  const [busy, setBusy] = useState(false);

  const find = (t: Target) => channel.overwrites.find((o) => o.type === t.type && o.id === t.id);
  const current: Overwrite = find(selected) ?? { ...selected, allow: 0, deny: 0 };
  const evOw = find({ type: 'role', id: everyone.id });
  const isPrivate = !!(evOw && evOw.deny & Perm.VIEW_CHANNEL);
  const isCategory = channel.type === 'category';

  const targets: Target[] = [
    { type: 'role', id: everyone.id },
    ...channel.overwrites.filter((o) => !(o.type === 'role' && o.id === everyone.id)).map((o) => ({ type: o.type, id: o.id })),
  ];
  if (!targets.some((t) => t.type === selected.type && t.id === selected.id)) targets.push(selected);

  const label = (t: Target) =>
    t.type === 'role'
      ? (details.roles.find((r) => r.id === t.id)?.name ?? 'Cargo excluído')
      : `@${details.members.find((m) => m.id === t.id)?.displayName ?? 'membro'}`;

  const addable = [
    ...details.roles
      .filter((r) => !r.isDefault && !find({ type: 'role', id: r.id }) && (actor.isOwner || r.position < actor.top))
      .map((r) => ({ value: `role:${r.id}`, label: r.name })),
    ...details.members
      .filter((m) => !find({ type: 'member', id: m.id }))
      .map((m) => ({ value: `member:${m.id}`, label: `@${m.displayName}` })),
  ];

  async function save(target: Target, allow: number, deny: number) {
    setBusy(true);
    try {
      if (allow === 0 && deny === 0) await removeChannelOverwrite(channel, target);
      else await setChannelOverwrite(channel, target, allow, deny);
    } catch (err) {
      toast(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  function setFlag(flag: number, state: State) {
    let { allow, deny } = current;
    allow &= ~flag;
    deny &= ~flag;
    if (state === 'allow') allow |= flag;
    if (state === 'deny') deny |= flag;
    void save(selected, allow, deny);
  }

  const stateOf = (flag: number): State => (current.allow & flag ? 'allow' : current.deny & flag ? 'deny' : 'inherit');

  return (
    <div className="channel-perms">
      <label className={cls('switch-row', busy && 'locked')}>
        <input
          type="checkbox"
          checked={isPrivate}
          disabled={busy}
          onChange={(e) => {
            const ev = evOw ?? { allow: 0, deny: 0 };
            const deny = e.target.checked ? ev.deny | Perm.VIEW_CHANNEL : ev.deny & ~Perm.VIEW_CHANNEL;
            void save({ type: 'role', id: everyone.id }, ev.allow & ~Perm.VIEW_CHANNEL, deny);
          }}
        />
        <span>
          <strong>{isCategory ? 'Categoria privada' : 'Canal privado'}</strong>
          <small>
            Só quem tiver "Ver canais" liberado aqui (por cargo ou pessoa) {isCategory ? 'vê a categoria e os canais dela' : 'vê este canal'}.
            Dono e administradores sempre veem.
          </small>
        </span>
      </label>

      <div className="channel-perms-body">
        <div className="perm-targets">
          <h4>Cargos e membros</h4>
          {targets.map((t) => (
            <button
              key={`${t.type}:${t.id}`}
              className={cls('perm-target', t.type === selected.type && t.id === selected.id && 'active')}
              onClick={() => setSelected(t)}
            >
              {label(t)}
            </button>
          ))}
          {addable.length > 0 && (
            <select
              className="select perm-add"
              value=""
              aria-label="Adicionar cargo ou membro"
              onChange={(e) => {
                const [type, id] = e.target.value.split(':') as ['role' | 'member', string];
                if (id) setSelected({ type, id });
              }}
            >
              <option value="">+ Adicionar cargo ou membro</option>
              {addable.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="perm-flags">
          <div className="perm-flags-head">
            <strong>{label(selected)}</strong>
            {!(selected.type === 'role' && selected.id === everyone.id) && find(selected) && (
              <button className="btn ghost sm danger-text" disabled={busy} onClick={() => void save(selected, 0, 0)}>
                <Trash size={14} /> Remover exceção
              </button>
            )}
          </div>
          {ITEMS.map((item) => {
            const state = stateOf(item.flag);
            const locked = busy || (!actor.isOwner && !can(actor, item.flag));
            return (
              <div key={item.flag} className={cls('perm-flag', locked && 'locked')}>
                <span>
                  <strong>{item.label}</strong>
                  <small>{item.detail}</small>
                </span>
                <div className="tri" role="radiogroup" aria-label={item.label}>
                  <button
                    className={cls('tri-btn deny', state === 'deny' && 'on')}
                    role="radio"
                    aria-checked={state === 'deny'}
                    aria-label="Negar"
                    title="Negar"
                    disabled={locked}
                    onClick={() => setFlag(item.flag, 'deny')}
                  >
                    <X size={14} />
                  </button>
                  <button
                    className={cls('tri-btn inherit', state === 'inherit' && 'on')}
                    role="radio"
                    aria-checked={state === 'inherit'}
                    aria-label="Padrão"
                    title={isCategory ? 'Padrão (vem do cargo)' : 'Padrão (vem do cargo e da categoria)'}
                    disabled={locked}
                    onClick={() => setFlag(item.flag, 'inherit')}
                  >
                    <Slash size={12} />
                  </button>
                  <button
                    className={cls('tri-btn allow', state === 'allow' && 'on')}
                    role="radio"
                    aria-checked={state === 'allow'}
                    aria-label="Liberar"
                    title="Liberar"
                    disabled={locked}
                    onClick={() => setFlag(item.flag, 'allow')}
                  >
                    <Check size={14} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
