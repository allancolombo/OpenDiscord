import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Check, Copy, Hash, LoaderCircle, RefreshCw, Volume2, X } from 'lucide-react';
import { createChannel, createServer, inviteLink, joinServer, regenerateInvite, renameServer } from '../actions';
import { closeModal, toast, useApp, type ModalState } from '../state';
import type { ChannelType } from '../types';
import { cls, errorMessage } from '../util';
import { useShallow } from 'zustand/react/shallow';
import { setNoiseMode, setStreamQuality } from '../voice/engine';
import { NOISE_MODES, STREAM_PRESETS } from '../voice/settings';
import { useVoice } from '../voice/store';

export function ModalHost() {
  const modal = useApp((s) => s.modal);
  useEffect(() => {
    if (!modal) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && closeModal();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [modal]);

  if (!modal) return null;
  switch (modal.type) {
    case 'createServer':
      return <CreateServerModal initialTab={modal.tab ?? 'create'} />;
    case 'createChannel':
      return <CreateChannelModal serverId={modal.serverId} initialType={modal.channelType} />;
    case 'invite':
      return <InviteModal serverId={modal.serverId} />;
    case 'renameServer':
      return <RenameServerModal serverId={modal.serverId} />;
    case 'confirm':
      return <ConfirmModal modal={modal} />;
    case 'voiceSettings':
      return <VoiceSettingsModal />;
  }
}

function VoiceSettingsModal() {
  const { noise, activeNoise, quality, status, screen } = useVoice(
    useShallow((s) => ({
      noise: s.noise,
      activeNoise: s.activeNoise,
      quality: s.quality,
      status: s.status,
      screen: s.screen,
    })),
  );
  const inCall = status !== 'idle';

  return (
    <Modal title="Voz e vídeo" subtitle="As mudanças valem na hora, inclusive no meio da chamada.">
      <div className="field">
        <span>Supressão de ruído do microfone</span>
        <div className="choice-list">
          {NOISE_MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              className={cls('choice', noise === m.id && 'active')}
              onClick={() => void setNoiseMode(m.id)}
            >
              <span>
                <strong>{m.label}</strong>
                <small>{m.detail}</small>
              </span>
              {noise === m.id && <Check size={18} className="choice-check" />}
            </button>
          ))}
        </div>
        {inCall && noise === 'ai' && activeNoise && activeNoise !== 'ai' && (
          <div className="form-error">A IA não carregou neste navegador; o filtro padrão está em uso.</div>
        )}
      </div>

      <div className="field">
        <span>Qualidade da transmissão de tela</span>
        <div className="choice-list">
          {STREAM_PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              className={cls('choice', quality === p.id && 'active')}
              onClick={() => void setStreamQuality(p.id)}
            >
              <span>
                <strong>{p.label}</strong>
                <small>{p.detail}</small>
              </span>
              {quality === p.id && <Check size={18} className="choice-check" />}
            </button>
          ))}
        </div>
        <p className="field-note">
          {screen ? 'Aplicado na transmissão em andamento. ' : ''}A mídia vai direto do seu PC para cada pessoa
          assistindo: com muita gente ou upload fraco, escolha uma qualidade menor.
        </p>
      </div>

      <div className="modal-actions">
        <button className="btn primary" onClick={closeModal}>
          Pronto
        </button>
      </div>
    </Modal>
  );
}

function Modal({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && closeModal()}>
      <div className="modal" role="dialog" aria-modal aria-label={title}>
        <button className="icon-btn modal-close" onClick={closeModal} aria-label="Fechar">
          <X size={20} />
        </button>
        <h2>{title}</h2>
        {subtitle && <p className="modal-subtitle">{subtitle}</p>}
        {children}
      </div>
    </div>
  );
}

function useSubmit(fn: () => Promise<unknown>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function submit(e?: FormEvent) {
    e?.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await fn();
      closeModal();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }
  return { busy, error, submit };
}

function CreateServerModal({ initialTab }: { initialTab: 'create' | 'join' }) {
  const me = useApp((s) => s.me);
  const [tab, setTab] = useState<'create' | 'join'>(initialTab);
  const [name, setName] = useState(me ? `Servidor de ${me.displayName}` : '');
  const [code, setCode] = useState('');
  const { busy, error, submit } = useSubmit(() => (tab === 'create' ? createServer(name) : joinServer(code)));

  return (
    <Modal title="Adicionar servidor" subtitle="Crie um espaço para sua turma ou entre em um com um convite.">
      <div className="tabs">
        <button type="button" className={cls('tab', tab === 'create' && 'active')} onClick={() => setTab('create')}>
          Criar servidor
        </button>
        <button type="button" className={cls('tab', tab === 'join' && 'active')} onClick={() => setTab('join')}>
          Entrar com convite
        </button>
      </div>
      <form onSubmit={submit}>
        {tab === 'create' ? (
          <label className="field">
            <span>Nome do servidor</span>
            <input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={60} required />
          </label>
        ) : (
          <label className="field">
            <span>Código ou link de convite</span>
            <input
              autoFocus
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="ex.: hTx4Kp9Q ou http://…/?convite=hTx4Kp9Q"
              required
            />
          </label>
        )}
        {error && <div className="form-error">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={closeModal}>
            Cancelar
          </button>
          <button className="btn primary" disabled={busy}>
            {busy && <LoaderCircle size={16} className="spin" />}
            {tab === 'create' ? 'Criar' : 'Entrar'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function CreateChannelModal({ serverId, initialType }: { serverId: string; initialType: ChannelType }) {
  const [type, setType] = useState<ChannelType>(initialType);
  const [name, setName] = useState('');
  const { busy, error, submit } = useSubmit(() => createChannel(serverId, name, type));

  return (
    <Modal title="Criar canal">
      <form onSubmit={submit}>
        <div className="field">
          <span>Tipo de canal</span>
          <div className="choice-list">
            <button
              type="button"
              className={cls('choice', type === 'text' && 'active')}
              onClick={() => setType('text')}
            >
              <Hash size={22} />
              <span>
                <strong>Texto</strong>
                <small>Mensagens, links e imagens</small>
              </span>
            </button>
            <button
              type="button"
              className={cls('choice', type === 'voice' && 'active')}
              onClick={() => setType('voice')}
            >
              <Volume2 size={22} />
              <span>
                <strong>Voz e transmissão</strong>
                <small>Conversa por voz, câmera e tela ao vivo</small>
              </span>
            </button>
          </div>
        </div>
        <label className="field">
          <span>Nome do canal</span>
          <div className="input-icon">
            {type === 'text' ? <Hash size={16} /> : <Volume2 size={16} />}
            <input
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={type === 'text' ? 'novo-canal' : 'Sala de transmissão'}
              maxLength={40}
              required
            />
          </div>
        </label>
        {error && <div className="form-error">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={closeModal}>
            Cancelar
          </button>
          <button className="btn primary" disabled={busy || !name.trim()}>
            {busy && <LoaderCircle size={16} className="spin" />}
            Criar canal
          </button>
        </div>
      </form>
    </Modal>
  );
}

function InviteModal({ serverId }: { serverId: string }) {
  const server = useApp((s) => s.servers.find((x) => x.id === serverId));
  const me = useApp((s) => s.me);
  const [copied, setCopied] = useState<'code' | 'link' | null>(null);
  const [busy, setBusy] = useState(false);
  if (!server) return null;
  const link = inviteLink(server.inviteCode);

  async function copy(value: string, which: 'code' | 'link') {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(which);
      window.setTimeout(() => setCopied(null), 1500);
    } catch {
      toast('Não foi possível copiar. Selecione e copie manualmente.');
    }
  }

  async function regenerate() {
    setBusy(true);
    try {
      await regenerateInvite(serverId);
    } catch (err) {
      toast(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={`Convidar para ${server.name}`} subtitle="Envie o link ou o código para quem você quer chamar.">
      <div className="field">
        <span>Link de convite</span>
        <div className="copy-row">
          <input readOnly value={link} onFocus={(e) => e.target.select()} />
          <button className="btn primary" onClick={() => void copy(link, 'link')}>
            {copied === 'link' ? <Check size={16} /> : <Copy size={16} />}
            {copied === 'link' ? 'Copiado' : 'Copiar'}
          </button>
        </div>
      </div>
      <div className="field">
        <span>Código</span>
        <div className="copy-row">
          <input readOnly className="mono" value={server.inviteCode} onFocus={(e) => e.target.select()} />
          <button className="btn ghost" onClick={() => void copy(server.inviteCode, 'code')}>
            {copied === 'code' ? <Check size={16} /> : <Copy size={16} />}
          </button>
        </div>
      </div>
      {server.ownerId === me?.id && (
        <button className="link-btn" onClick={() => void regenerate()} disabled={busy}>
          <RefreshCw size={14} className={cls(busy && 'spin')} /> Gerar novo código (o antigo deixa de funcionar)
        </button>
      )}
    </Modal>
  );
}

function RenameServerModal({ serverId }: { serverId: string }) {
  const server = useApp((s) => s.servers.find((x) => x.id === serverId));
  const [name, setName] = useState(server?.name ?? '');
  const { busy, error, submit } = useSubmit(() => renameServer(serverId, name));
  return (
    <Modal title="Renomear servidor">
      <form onSubmit={submit}>
        <label className="field">
          <span>Nome do servidor</span>
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={60} required />
        </label>
        {error && <div className="form-error">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={closeModal}>
            Cancelar
          </button>
          <button className="btn primary" disabled={busy}>
            Salvar
          </button>
        </div>
      </form>
    </Modal>
  );
}

function ConfirmModal({ modal }: { modal: Extract<ModalState, { type: 'confirm' }> }) {
  const { busy, error, submit } = useSubmit(async () => {
    await modal.onConfirm();
  });
  return (
    <Modal title={modal.title}>
      <p className="modal-text">{modal.message}</p>
      {error && <div className="form-error">{error}</div>}
      <div className="modal-actions">
        <button className="btn ghost" onClick={closeModal}>
          Cancelar
        </button>
        <button className={cls('btn', modal.danger ? 'danger' : 'primary')} onClick={() => void submit()} disabled={busy}>
          {busy && <LoaderCircle size={16} className="spin" />}
          {modal.confirmLabel}
        </button>
      </div>
    </Modal>
  );
}
