import { useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { Check, ImagePlus, LoaderCircle, LogOut, Play, Trash } from 'lucide-react';
import { logout, removeAvatar, updateProfile, uploadAvatar } from '../actions';
import { pickImageFile } from '../image';
import { playSound, SOUND_CATEGORIES, updateSoundSettings, useSounds } from '../sounds';
import { closeModal, useApp } from '../state';
import { cls, errorMessage } from '../util';
import { setNoiseMode, setStreamQuality } from '../voice/engine';
import { NOISE_MODES, STREAM_PRESETS } from '../voice/settings';
import { useVoice } from '../voice/store';
import { Avatar } from './Avatar';
import { Modal, useSubmit } from './Modals';

// ---------------------------------------------------------------------------
// Meu perfil
// ---------------------------------------------------------------------------

export function ProfileModal() {
  const me = useApp((s) => s.me)!;
  const [name, setName] = useState(me.displayName);
  const [photoBusy, setPhotoBusy] = useState(false);
  const { busy, error, submit, setError } = useSubmit(() => updateProfile(name));

  async function changePhoto() {
    const file = await pickImageFile();
    if (!file) return;
    setPhotoBusy(true);
    setError(null);
    try {
      await uploadAvatar(file);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPhotoBusy(false);
    }
  }

  async function clearPhoto() {
    setPhotoBusy(true);
    setError(null);
    try {
      await removeAvatar();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPhotoBusy(false);
    }
  }

  return (
    <Modal title="Meu perfil" subtitle="Sua foto e seu nome aparecem para todos nos seus servidores.">
      <div className="profile-photo">
        <div className="profile-photo-preview">
          <Avatar user={me} size={96} />
          {photoBusy && (
            <span className="profile-photo-busy">
              <LoaderCircle size={22} className="spin" />
            </span>
          )}
        </div>
        <div className="profile-photo-actions">
          <button type="button" className="btn primary" onClick={() => void changePhoto()} disabled={photoBusy}>
            <ImagePlus size={16} /> {me.avatarUrl ? 'Trocar foto' : 'Enviar foto'}
          </button>
          {me.avatarUrl && (
            <button type="button" className="btn ghost" onClick={() => void clearPhoto()} disabled={photoBusy}>
              <Trash size={16} /> Remover
            </button>
          )}
          <p className="field-note">PNG, JPG, WEBP ou GIF. A imagem é recortada no centro (quadrada).</p>
        </div>
      </div>

      <form onSubmit={submit}>
        <label className="field">
          <span>Nome de exibição</span>
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={32} required />
        </label>
        <p className="field-note">Usuário de login: @{me.username}</p>
        {error && <div className="form-error">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="btn ghost danger-text" onClick={logout}>
            <LogOut size={16} /> Sair da conta
          </button>
          <div className="spacer" />
          <button type="button" className="btn ghost" onClick={closeModal}>
            Fechar
          </button>
          <button className="btn primary" disabled={busy || !name.trim() || name.trim() === me.displayName}>
            {busy && <LoaderCircle size={16} className="spin" />}
            Salvar nome
          </button>
        </div>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Voz, vídeo e sons
// ---------------------------------------------------------------------------

export function VoiceSettingsModal() {
  const { noise, activeNoise, quality, status, screen } = useVoice(
    useShallow((s) => ({
      noise: s.noise,
      activeNoise: s.activeNoise,
      quality: s.quality,
      status: s.status,
      screen: s.screen,
    })),
  );
  const sounds = useSounds();
  const inCall = status !== 'idle';

  return (
    <Modal title="Voz, vídeo e sons" subtitle="As mudanças valem na hora, inclusive no meio da chamada.">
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

      <div className="field">
        <span>Sons</span>
        <label className="switch-row">
          <input
            type="checkbox"
            checked={sounds.enabled}
            onChange={(e) => updateSoundSettings({ enabled: e.target.checked })}
          />
          <span>
            <strong>Tocar sons do app</strong>
            <small>Avisos curtos ao entrar e sair de chamadas, mutar, transmitir e receber mensagens.</small>
          </span>
        </label>
        <div className={cls('sound-settings', !sounds.enabled && 'disabled')}>
          <label className="volume-row">
            <span>Volume</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={sounds.volume}
              disabled={!sounds.enabled}
              onChange={(e) => updateSoundSettings({ volume: Number(e.target.value) })}
              onPointerUp={() => playSound('peerJoin')}
              onKeyUp={() => playSound('peerJoin')}
            />
            <span className="volume-value">{Math.round(sounds.volume * 100)}%</span>
          </label>
          {SOUND_CATEGORIES.map((c) => (
            <div key={c.id} className="switch-row">
              <input
                id={`sound-${c.id}`}
                type="checkbox"
                checked={sounds.categories[c.id]}
                disabled={!sounds.enabled}
                onChange={(e) => updateSoundSettings({ categories: { ...sounds.categories, [c.id]: e.target.checked } })}
              />
              <label htmlFor={`sound-${c.id}`}>
                <strong>{c.label}</strong>
                <small>{c.detail}</small>
              </label>
              <button
                type="button"
                className="icon-btn xs"
                title="Ouvir"
                aria-label={`Ouvir o som de ${c.label}`}
                disabled={!sounds.enabled}
                onClick={() => playSound(c.sample, { force: true })}
              >
                <Play size={14} />
              </button>
            </div>
          ))}
        </div>
      </div>

      <div className="modal-actions">
        <button className="btn primary" onClick={closeModal}>
          Pronto
        </button>
      </div>
    </Modal>
  );
}
