/** Grupos privados (D4): ícone, escolher amigos, membros e ações do grupo. */
import { useEffect, useMemo, useState } from 'react';
import { Crown, ImagePlus, LogOut, Trash, UserMinus, UserPlus, Users } from 'lucide-react';
import {
  addToGroup,
  createGroup,
  dmTitle,
  leaveGroup,
  MAX_GROUP,
  removeFromGroup,
  renameGroup,
  setGroupIcon,
  startDm,
  transferGroup,
} from '../actions';
import { pickImageFile } from '../image';
import { presenceOf } from '../presence';
import { closeModal, openModal, toast, useApp } from '../state';
import type { DirectMessage } from '../types';
import { cls, errorMessage } from '../util';
import { Avatar } from './Avatar';
import { cropImage } from './ImageCropper';
import { Modal } from './Modals';

/** Ícone do grupo: a imagem escolhida ou as iniciais de até duas pessoas sobrepostas. */
export function GroupAvatar({ dm, size = 28 }: { dm: DirectMessage; size?: number }) {
  if (dm.group?.iconUrl) {
    return (
      <span className="avatar group-avatar" style={{ width: size, height: size }}>
        <img src={dm.group.iconUrl} alt="" />
      </span>
    );
  }
  const people = dm.group?.recipients.slice(0, 2) ?? [];
  if (people.length < 2) {
    return (
      <span className="avatar group-avatar plain" style={{ width: size, height: size }}>
        <Users size={Math.round(size * 0.55)} />
      </span>
    );
  }
  const small = Math.round(size * 0.68);
  return (
    <span className="group-avatar-stack" style={{ width: size, height: size }}>
      <span className="back">
        <Avatar user={people[1]} size={small} />
      </span>
      <span className="front">
        <Avatar user={people[0]} size={small} />
      </span>
    </span>
  );
}

/** Avatar de qualquer conversa: pessoa ou grupo. */
export function DmAvatar({ dm, size = 28 }: { dm: DirectMessage; size?: number }) {
  return dm.group ? <GroupAvatar dm={dm} size={size} /> : <Avatar user={dm.recipient} size={size} status={presenceOf(dm.recipient)} />;
}

/** Escolher amigos: cria um grupo novo ou adiciona a um existente. */
export function GroupPickerModal({ channelId, preselect = [] }: { channelId?: string; preselect?: string[] }) {
  const relationships = useApp((s) => s.relationships);
  const dm = useApp((s) => (channelId ? s.dms.find((d) => d.id === channelId) : undefined));
  const inGroup = useMemo(() => new Set(dm?.group?.recipients.map((u) => u.id) ?? []), [dm]);
  const friends = useMemo(
    () =>
      Object.values(relationships)
        .filter((r) => r.kind === 'friend' && !inGroup.has(r.user.id))
        .map((r) => r.user)
        .sort((a, b) => a.displayName.localeCompare(b.displayName, 'pt-BR')),
    [relationships, inGroup],
  );
  const [picked, setPicked] = useState<string[]>(preselect);
  const [filter, setFilter] = useState('');
  const [busy, setBusy] = useState(false);
  const room = MAX_GROUP - 1 - inGroup.size;
  const shown = friends.filter((u) => `${u.displayName} ${u.username}`.toLowerCase().includes(filter.trim().toLowerCase()));

  function toggle(id: string) {
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length >= room ? p : [...p, id]));
  }

  async function submit() {
    setBusy(true);
    try {
      if (channelId) await addToGroup(channelId, picked);
      // Uma pessoa só: abre (ou reabre) a conversa a dois.
      else if (picked.length === 1) await startDm(picked[0]!);
      else await createGroup(picked);
      closeModal();
    } catch (err) {
      toast(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <Modal
      title={channelId ? 'Adicionar amigos ao grupo' : 'Nova conversa em grupo'}
      subtitle={room > 0 ? `Você pode escolher mais ${room - picked.length} ${room - picked.length === 1 ? 'amigo' : 'amigos'}.` : 'O grupo está cheio.'}
    >
      <label className="friends-search">
        <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Buscar amigos" aria-label="Buscar amigos" autoFocus />
      </label>
      <div className="group-pick-list">
        {friends.length === 0 && <p className="dim small">Nenhum amigo para adicionar. Grupos só aceitam amigos.</p>}
        {shown.map((u) => (
          <label key={u.id} className={cls('group-pick', picked.includes(u.id) && 'on')}>
            <Avatar user={u} size={32} />
            <span className="truncate">
              <strong>{u.displayName}</strong> <span className="dim small">@{u.username}</span>
            </span>
            <input type="checkbox" checked={picked.includes(u.id)} onChange={() => toggle(u.id)} aria-label={u.displayName} />
          </label>
        ))}
      </div>
      <div className="modal-actions">
        <button className="btn ghost" onClick={closeModal}>
          Cancelar
        </button>
        <button className="btn primary" disabled={!picked.length || busy} onClick={() => void submit()}>
          {channelId ? 'Adicionar' : picked.length > 1 ? 'Criar grupo' : 'Abrir conversa'}
        </button>
      </div>
    </Modal>
  );
}

/** Título do grupo que se edita ao clicar (Enter salva, Esc cancela). */
export function GroupTitle({ dm }: { dm: DirectMessage }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(dm.group?.name ?? '');
  useEffect(() => setValue(dm.group?.name ?? ''), [dm.group?.name]);
  if (!editing) {
    return (
      <button className="channel-title group-title truncate" onClick={() => setEditing(true)} title="Renomear grupo">
        {dmTitle(dm)}
      </button>
    );
  }
  const save = () => {
    setEditing(false);
    if (value.trim() !== (dm.group?.name ?? '')) void renameGroup(dm.id, value.trim()).catch((err) => toast(errorMessage(err)));
  };
  return (
    <input
      className="group-title-input"
      autoFocus
      value={value}
      maxLength={100}
      placeholder={dm.group?.recipients.map((u) => u.displayName).join(', ')}
      aria-label="Nome do grupo"
      onChange={(e) => setValue(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => {
        if (e.key === 'Enter') save();
        if (e.key === 'Escape') {
          setValue(dm.group?.name ?? '');
          setEditing(false);
        }
      }}
    />
  );
}

/** Botões do cabeçalho do grupo: adicionar amigos e a lista de participantes. */
export function GroupHeaderButtons({ dm }: { dm: DirectMessage }) {
  const [open, setOpen] = useState(false);
  const count = (dm.group?.recipients.length ?? 0) + 1;
  return (
    <>
      <button
        className="icon-btn"
        onClick={() => openModal({ type: 'group', channelId: dm.id })}
        title="Adicionar amigos ao grupo"
        aria-label="Adicionar amigos ao grupo"
        disabled={count >= MAX_GROUP}
      >
        <UserPlus size={20} />
      </button>
      <span className="pins-anchor">
        <button
          className={cls('icon-btn', open && 'active')}
          onClick={() => setOpen((o) => !o)}
          title="Participantes"
          aria-label="Participantes do grupo"
          aria-expanded={open}
        >
          <Users size={20} />
        </button>
        {open && <GroupPanel dm={dm} onClose={() => setOpen(false)} />}
      </span>
    </>
  );
}

function GroupPanel({ dm, onClose }: { dm: DirectMessage; onClose: () => void }) {
  const me = useApp((s) => s.me);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  if (!me || !dm.group) return null;
  const owner = dm.group.ownerId;
  const people = [{ ...me, online: true }, ...dm.group.recipients];
  const iAmOwner = owner === me.id;
  const run = (fn: () => Promise<unknown>) => void fn().catch((err) => toast(errorMessage(err)));

  async function changeIcon() {
    const file = await pickImageFile();
    if (!file) return;
    run(async () => {
      const image = await cropImage(file, 'groupIcon');
      if (image) await setGroupIcon(dm.id, image);
    });
  }

  return (
    <>
      <div className="menu-backdrop" onClick={onClose} />
      <div className="pins-panel group-panel" role="dialog" aria-label="Participantes do grupo">
        <header>
          <Users size={16} /> Participantes <span className="dim small">{people.length} de {MAX_GROUP}</span>
        </header>
        <div className="group-panel-icon">
          <GroupAvatar dm={dm} size={48} />
          <button className="btn ghost sm" onClick={() => void changeIcon()}>
            <ImagePlus size={14} /> Trocar ícone
          </button>
          {dm.group.iconUrl && (
            <button className="btn ghost sm" onClick={() => run(() => setGroupIcon(dm.id, null))}>
              <Trash size={14} /> Tirar
            </button>
          )}
        </div>
        <div className="pins-list">
          {people.map((u) => (
            <div key={u.id} className="group-member">
              <Avatar user={u} size={32} status={presenceOf(u)} />
              <span className="truncate">
                {u.displayName}
                {u.id === me.id && <span className="dim small"> (você)</span>}
              </span>
              {u.id === owner && (
                <span className="group-owner" title="Dono do grupo" aria-label="Dono do grupo">
                  <Crown size={14} />
                </span>
              )}
              <div className="spacer" />
              {iAmOwner && u.id !== me.id && (
                <>
                  <button
                    className="icon-btn xs"
                    title="Tornar dono do grupo"
                    aria-label={`Tornar ${u.displayName} dono do grupo`}
                    onClick={() =>
                      openModal({
                        type: 'confirm',
                        title: 'Passar o grupo',
                        message: `${u.displayName} vira dono do grupo e você perde o poder de tirar pessoas.`,
                        confirmLabel: 'Passar',
                        onConfirm: () => transferGroup(dm.id, u.id),
                      })
                    }
                  >
                    <Crown size={14} />
                  </button>
                  <button
                    className="icon-btn xs"
                    title="Tirar do grupo"
                    aria-label={`Tirar ${u.displayName} do grupo`}
                    onClick={() => run(() => removeFromGroup(dm.id, u.id))}
                  >
                    <UserMinus size={14} />
                  </button>
                </>
              )}
            </div>
          ))}
        </div>
        <button
          className="btn danger group-leave"
          onClick={() =>
            openModal({
              type: 'confirm',
              title: `Sair de "${dmTitle(dm)}"`,
              message: 'Você deixa de receber as mensagens do grupo e só volta se alguém adicionar você de novo.',
              confirmLabel: 'Sair do grupo',
              danger: true,
              onConfirm: () => leaveGroup(dm.id),
            })
          }
        >
          <LogOut size={16} /> Sair do grupo
        </button>
      </div>
    </>
  );
}

