import { GameHistory } from './GameActivity';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { Bell, Check, Gamepad2, Headphones, ImagePlus, Keyboard, KeyRound, LoaderCircle, LogOut, Mic, Monitor, Play, Trash, Video, Volume2 } from 'lucide-react';
import { loadProfile, logout, removeAvatar, removeBanner, saveProfileDetails, updateProfile, uploadAvatar, uploadBanner } from '../actions';
import type { UserProfile } from '../types';
import { pickImageFile } from '../image';
import { playSound, SOUND_CATEGORIES, updateSoundSettings, useSounds } from '../sounds';
import { setDesktopNotifications, useNotify } from '../notify';
import { closeModal, openModal, toast, useApp, type VoiceSettingsTab } from '../state';
import { cls, errorMessage } from '../util';
import { canPickOutput, deviceLabel, startMicTest, useDevices, type MicTest } from '../voice/devices';
import { setDevice, setInputMode, setNoiseMode, setPttDelay, setPttKey, setStreamQuality, setVadAuto, setVadThreshold } from '../voice/engine';
import { addLevelSource, DB_MAX, DB_MIN, dbToUnit, liveLevel, VoiceGate } from '../voice/vad';
import { setCapturingKey } from '../voice/ptt';
import { keyLabel, NOISE_MODES, STREAM_PRESETS } from '../voice/settings';
import { useVoice } from '../voice/store';
import { Avatar } from './Avatar';
import { desktopOverlay, isDesktopApp, OVERLAY_POSITIONS, OVERLAY_SIZES, type OverlaySettings } from './DesktopApp';
import { Logo } from './Logo';
import { ShortcutsTable } from './QuickSwitcher';
import { AdminGamesPanel } from './AdminGames';
import { Modal, useSubmit } from './Modals';

// ---------------------------------------------------------------------------
// Meu perfil
// ---------------------------------------------------------------------------

const BANNER_COLORS = ['#5865f2', '#3ba55d', '#faa61a', '#ed4245', '#eb459e', '#9b59b6', '#1abc9c', '#2c2f33'];

/** U3/U5: banner, pronomes e "sobre mim". Cada campo salva ao sair dele. */
function ProfileExtrasEditor() {
  const me = useApp((s) => s.me)!;
  const [p, setP] = useState<UserProfile | null>(null);
  const [bio, setBio] = useState('');
  const [pronouns, setPronouns] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    loadProfile(me.id, true).then((x) => {
      setP(x);
      setBio(x.bio);
      setPronouns(x.pronouns);
    }, (err) => toast(errorMessage(err)));
  }, [me.id]);
  if (!p) return null;
  const reload = async () => {
    const x = await loadProfile(me.id, true);
    setP(x);
  };
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      await reload();
    } catch (err) {
      toast(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="profile-extras">
      <div className="field">
        <span>Banner</span>
        <div
          className="profile-banner small"
          style={{ background: p.bannerUrl ? `center / cover no-repeat url(${p.bannerUrl})` : (p.bannerColor ?? undefined) }}
        />
        <div className="banner-controls">
          {BANNER_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              className={cls('color-dot', !p.bannerUrl && p.bannerColor === c && 'on')}
              style={{ background: c }}
              aria-label={`Banner na cor ${c}`}
              disabled={busy}
              onClick={() => void run(async () => {
                if (p.bannerUrl) await removeBanner();
                await saveProfileDetails({ bannerColor: c });
              })}
            />
          ))}
          <button
            type="button"
            className="btn ghost sm"
            disabled={busy}
            onClick={() =>
              void pickImageFile().then((file) => file && run(() => uploadBanner(file)))
            }
          >
            <ImagePlus size={14} /> Imagem
          </button>
          {(p.bannerUrl || p.bannerColor) && (
            <button
              type="button"
              className="btn ghost sm"
              disabled={busy}
              onClick={() => void run(async () => {
                if (p.bannerUrl) await removeBanner();
                await saveProfileDetails({ bannerColor: null });
              })}
            >
              <Trash size={14} /> Tirar
            </button>
          )}
        </div>
      </div>
      <label className="field">
        <span>Pronomes</span>
        <input
          value={pronouns}
          maxLength={40}
          placeholder="ex.: ela/dela"
          onChange={(e) => setPronouns(e.target.value)}
          onBlur={() => pronouns.trim() !== p.pronouns && void run(() => saveProfileDetails({ pronouns }))}
        />
      </label>
      <label className="field">
        <span>Sobre mim</span>
        <textarea
          value={bio}
          maxLength={190}
          rows={3}
          placeholder="Conte um pouco sobre você"
          onChange={(e) => setBio(e.target.value)}
          onBlur={() => bio.trim() !== p.bio && void run(() => saveProfileDetails({ bio }))}
        />
        <small className="field-note">{190 - bio.length} caracteres restantes · salva ao sair do campo</small>
      </label>
    </div>
  );
}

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
          <p className="field-note">PNG, JPG ou WEBP (recortada no centro) ou GIF animado de até 8 MB. O GIF anima no perfil e quando passam o mouse.</p>
        </div>
      </div>

      <ProfileExtrasEditor />

      <form onSubmit={submit}>
        <label className="field">
          <span>Nome de exibição</span>
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={32} required />
        </label>
        <p className="field-note">Usuário de login: @{me.username}</p>
        {error && <div className="form-error">{error}</div>}
        <GameHistory user={me} />
        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={() => openModal({ type: 'account' })}>
            <KeyRound size={16} /> Conta e segurança
          </button>
          <button type="button" className="btn ghost danger-text" onClick={() => logout()}>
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

const VOICE_TABS: { id: VoiceSettingsTab; label: string; icon: ReactNode }[] = [
  { id: 'voice', label: 'Voz', icon: <Mic size={16} /> },
  { id: 'video', label: 'Vídeo e tela', icon: <Video size={16} /> },
  { id: 'sounds', label: 'Sons', icon: <Volume2 size={16} /> },
  { id: 'shortcuts', label: 'Atalhos', icon: <Keyboard size={16} /> },
  { id: 'notifications', label: 'Notificações', icon: <Bell size={16} /> },
  // Só dentro do app para Windows.
  { id: 'desktop', label: 'App desktop', icon: <Monitor size={16} /> },
  // Só para quem está em ADMIN_EMAILS no servidor.
  { id: 'admin', label: 'Admin: jogos', icon: <Gamepad2 size={16} /> },
];

export function VoiceSettingsModal({ initialTab = 'voice' }: { initialTab?: VoiceSettingsTab }) {
  const isAdmin = useApp((s) => s.isAdmin);
  const tabs = VOICE_TABS.filter((t) => (t.id !== 'desktop' || isDesktopApp()) && (t.id !== 'admin' || isAdmin));
  const [tab, setTab] = useState<VoiceSettingsTab>(tabs.some((t) => t.id === initialTab) ? initialTab : 'voice');
  return (
    <Modal title="Configurações" subtitle="As mudanças valem na hora, inclusive no meio da chamada." wide className="tabbed">
      <div className="settings-layout">
        <nav className="settings-nav" role="tablist" aria-label="Seções das configurações">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              className={cls('settings-tab with-icon', tab === t.id && 'active')}
              onClick={() => setTab(t.id)}
            >
              {t.icon}
              {t.label}
            </button>
          ))}
        </nav>
        <div className="settings-body" role="tabpanel">
          {tab === 'voice' && (
            <>
              <DeviceSettings kinds={['input', 'output']} />
              <InputModeSettings />
              <NoiseSettings />
            </>
          )}
          {tab === 'video' && (
            <>
              <DeviceSettings kinds={['camera']} />
              <StreamQualitySettings />
            </>
          )}
          {tab === 'sounds' && <SoundSettings />}
          {tab === 'shortcuts' && <ShortcutSettings />}
          {tab === 'notifications' && <DesktopNotificationSettings />}
          {tab === 'desktop' && <OverlaySettingsPanel />}
          {tab === 'admin' && isAdmin && <AdminGamesPanel />}
        </div>
      </div>
    </Modal>
  );
}

/** Aba Atalhos: a mesma lista do Ctrl+/, com a explicação de onde cada um funciona. */
function ShortcutSettings() {
  const ptt = useVoice((s) => (s.inputMode === 'ptt' ? s.pttKey : null));
  return (
    <div className="field">
      <span>Atalhos de teclado</span>
      <p className="field-note">
        Clique num atalho para trocar a tecla.{' '}
        {isDesktopApp()
          ? 'No app para Windows, silenciar, ensurdecer e apertar para falar funcionam também dentro dos jogos e de outros programas; os demais, com o Concord em foco.'
          : 'No navegador, funcionam com a janela do app em foco. No app para Windows, silenciar, ensurdecer e apertar para falar funcionam também dentro dos jogos.'}
      </p>
      <ShortcutsTable />
      <p className="field-note">
        {ptt ? (
          <>
            Apertar para falar: <kbd>{keyLabel(ptt)}</kbd>. Troque a tecla na aba Voz.
          </>
        ) : (
          'Apertar para falar: escolha o modo e a tecla na aba Voz.'
        )}
      </p>
    </div>
  );
}

/** Ícone flutuante nos jogos (app desktop): liga/desliga e tamanho, gravados no próprio app. */
function OverlaySettingsPanel() {
  const [settings, setSettings] = useState<OverlaySettings | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    desktopOverlay.get().then(setSettings, () => setFailed(true));
  }, []);

  const change = (next: Partial<OverlaySettings>) => {
    if (!settings) return;
    const wanted = { ...settings, ...next };
    setSettings(wanted);
    desktopOverlay.set(wanted).then(setSettings, (err) => {
      setSettings(settings);
      toast(errorMessage(err));
    });
  };

  if (failed) {
    return (
      <div className="field">
        <span>Ícone flutuante nos jogos</span>
        <p className="field-note">Esta versão do app não tem o ícone flutuante. Baixe a versão nova do Concord para Windows.</p>
      </div>
    );
  }
  if (!settings) {
    return (
      <div className="field">
        <LoaderCircle size={18} className="spin dim" />
      </div>
    );
  }
  return (
    <div className="field">
      <span>Ícone flutuante nos jogos</span>
      <label className="switch-row">
        <input type="checkbox" checked={settings.enabled} onChange={(e) => change({ enabled: e.target.checked })} />
        <span>
          <strong>Mostrar o ícone do Concord nos jogos</strong>
          <small>
            Aparece quando um jogo está em tela cheia, sem tirar o foco do jogo. Clique nele para abrir o Concord.
            Navegador, vídeo e programas de trabalho não contam como jogo.
          </small>
        </span>
      </label>
      <div className={cls('overlay-options', !settings.enabled && 'disabled')}>
        <div className="overlay-option">
          <span className="overlay-option-title">Posição na tela do jogo</span>
          <div className="overlay-screen" role="radiogroup" aria-label="Posição do ícone na tela do jogo">
            <span className="overlay-screen-label" aria-hidden>
              tela do jogo
            </span>
            {OVERLAY_POSITIONS.map((p) => (
              <button
                key={p.id}
                type="button"
                role="radio"
                aria-checked={settings.position === p.id}
                aria-label={p.label}
                title={p.label}
                className={cls('overlay-spot', `at-${p.id}`, settings.position === p.id && 'active')}
                disabled={!settings.enabled}
                onClick={() => change({ position: p.id })}
              >
                {settings.position === p.id && <Logo size={11} />}
              </button>
            ))}
          </div>
          <small className="overlay-option-note">{OVERLAY_POSITIONS.find((p) => p.id === settings.position)?.label}</small>
        </div>
        <div className="overlay-option">
          <span className="overlay-option-title">Tamanho</span>
          <div className="overlay-sizes" role="radiogroup" aria-label="Tamanho do ícone">
            {OVERLAY_SIZES.map((size) => (
              <button
                key={size}
                type="button"
                role="radio"
                aria-checked={settings.size === size}
                className={cls('overlay-size', settings.size === size && 'active')}
                disabled={!settings.enabled}
                onClick={() => change({ size })}
              >
                <span className="overlay-size-stage">
                  <span className="overlay-preview" style={{ width: size, height: size }}>
                    <Logo size={Math.round(size * 0.62)} />
                  </span>
                </span>
                <span className="overlay-size-label">{size} px</span>
              </button>
            ))}
          </div>
        </div>
      </div>
      <p className="field-note">Também liga e desliga pelo ícone do Concord na bandeja.</p>
    </div>
  );
}

function NoiseSettings() {
  const { noise, activeNoise, inCall } = useVoice(
    useShallow((s) => ({ noise: s.noise, activeNoise: s.activeNoise, inCall: s.status !== 'idle' })),
  );
  return (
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
  );
}

function StreamQualitySettings() {
  const { quality, screen } = useVoice(useShallow((s) => ({ quality: s.quality, screen: s.screen })));
  return (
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
  );
}

function SoundSettings() {
  const sounds = useSounds();
  return (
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
  );
}

function DesktopNotificationSettings() {
  const { enabled, permission } = useNotify();
  return (
    <div className="field">
      <span>Notificações</span>
      <label className={cls('switch-row', (permission === 'denied' || permission === 'unsupported') && 'locked')}>
        <input
          type="checkbox"
          checked={enabled && permission === 'granted'}
          disabled={permission === 'denied' || permission === 'unsupported'}
          onChange={(e) => void setDesktopNotifications(e.target.checked)}
        />
        <span>
          <strong>Notificações na área de trabalho</strong>
          <small>
            {permission === 'unsupported'
              ? 'Este navegador não mostra notificações.'
              : permission === 'denied'
                ? 'O navegador está bloqueando as notificações deste site. Libere nas configurações do site (ícone ao lado do endereço) e volte aqui.'
                : 'Avisa fora do app quando chega mensagem e você não está olhando o canal, conforme a configuração de notificação de cada servidor e canal.'}
          </small>
        </span>
      </label>
    </div>
  );
}

type DeviceKind = 'input' | 'output' | 'camera';

/** Escolha de dispositivos: a aba Voz mostra microfone e saída (com o teste), a aba Vídeo a câmera. */
function DeviceSettings({ kinds }: { kinds: DeviceKind[] }) {
  const devices = useDevices();
  const { inputDevice, outputDevice, cameraDevice } = useVoice(
    useShallow((s) => ({ inputDevice: s.inputDevice, outputDevice: s.outputDevice, cameraDevice: s.cameraDevice })),
  );
  const showOutput = kinds.includes('output') && canPickOutput();

  const select = (
    label: string,
    kind: DeviceKind,
    value: string,
    list: MediaDeviceInfo[],
    fallback: string,
  ) => (
    <label className="device-row">
      <span>{label}</span>
      <select value={list.some((d) => d.deviceId === value) ? value : ''} onChange={(e) => void setDevice(kind, e.target.value)}>
        <option value="">Padrão do sistema</option>
        {list.map((d, i) => (
          <option key={d.deviceId} value={d.deviceId}>
            {deviceLabel(d, i, fallback)}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <div className="field">
      <span>Dispositivos</span>
      {devices.needsPermission && (
        <div className="device-permission">
          <span className="dim small">O navegador só mostra os nomes dos dispositivos depois que você permitir o acesso.</span>
          <button type="button" className="btn ghost sm" onClick={() => void devices.requestPermission()}>
            Permitir acesso
          </button>
        </div>
      )}
      <div className="device-grid">
        {kinds.includes('input') && select('Microfone', 'input', inputDevice, devices.input, 'Microfone')}
        {showOutput && select('Saída de áudio', 'output', outputDevice, devices.output, 'Saída')}
        {kinds.includes('camera') && select('Câmera', 'camera', cameraDevice, devices.camera, 'Câmera')}
      </div>
      {kinds.includes('input') && <MicTestPanel inputId={inputDevice} outputId={outputDevice} />}
    </div>
  );
}

function MicTestPanel({ inputId, outputId }: { inputId: string; outputId: string }) {
  const [running, setRunning] = useState(false);
  const [monitor, setMonitor] = useState(false);
  const [level, setLevel] = useState(0);
  const test = useRef<MicTest | null>(null);

  function stop() {
    test.current?.stop();
    test.current = null;
    setRunning(false);
    setLevel(0);
  }

  async function start() {
    try {
      test.current = await startMicTest(inputId, outputId);
      test.current.setMonitor(monitor);
      setRunning(true);
    } catch {
      toastError();
    }
  }

  // Reinicia o teste se trocar de dispositivo no meio; para ao fechar a janela.
  useEffect(() => {
    if (!running) return;
    let alive = true;
    void startMicTest(inputId, outputId).then((t) => {
      if (!alive) return t.stop();
      test.current?.stop();
      test.current = t;
      t.setMonitor(monitor);
    });
    return () => {
      alive = false;
    };
  }, [inputId, outputId]);

  useEffect(() => () => test.current?.stop(), []);

  // V4: enquanto o teste roda, a sensibilidade mostra o nível dele (com o mesmo portão da chamada).
  useEffect(() => {
    if (!running) return;
    const gate = new VoiceGate();
    let last = { db: -100, threshold: 0, open: false };
    const timer = window.setInterval(() => {
      if (!test.current) return;
      const { vadAuto, vadThreshold } = useVoice.getState();
      const db = test.current.db();
      gate.update(db, performance.now(), vadAuto, vadThreshold);
      last = { db, threshold: gate.threshold(vadAuto, vadThreshold), open: gate.open };
    }, 20);
    const remove = addLevelSource(() => last);
    return () => {
      window.clearInterval(timer);
      remove();
    };
  }, [running]);

  useEffect(() => {
    if (!running) return;
    let raf = 0;
    const tick = () => {
      if (test.current) setLevel(test.current.level());
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [running]);

  return (
    <div className="mic-test">
      <button type="button" className={cls('btn sm', running ? 'ghost' : 'primary')} onClick={() => (running ? stop() : void start())}>
        <Mic size={15} /> {running ? 'Parar teste' : 'Testar microfone'}
      </button>
      <div className="mic-meter" aria-label="Volume do microfone" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(level * 100)}>
        <div style={{ width: `${level * 100}%` }} className={cls(level > 0.85 && 'hot')} />
      </div>
      <label className={cls('mic-monitor', !running && 'disabled')} title="Use fone para não dar microfonia">
        <input
          type="checkbox"
          checked={monitor}
          disabled={!running}
          onChange={(e) => {
            setMonitor(e.target.checked);
            test.current?.setMonitor(e.target.checked);
          }}
        />
        <Headphones size={15} /> Ouvir meu áudio
      </label>
    </div>
  );
}

function toastError() {
  toast('Não foi possível acessar o microfone para o teste.');
}

// ---------------------------------------------------------------------------
// Modo de entrada (V3)
// ---------------------------------------------------------------------------

function InputModeSettings() {
  const { inputMode, pttKey, pttDelay } = useVoice(
    useShallow((s) => ({ inputMode: s.inputMode, pttKey: s.pttKey, pttDelay: s.pttDelay })),
  );
  const [capturing, setCapturing] = useState(false);

  useEffect(() => {
    if (!capturing) return;
    setCapturingKey(true);
    const finish = (code: string | null) => {
      if (code) setPttKey(code);
      setCapturing(false);
    };
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      finish(e.code === 'Escape' ? null : e.code);
    };
    const onMouse = (e: MouseEvent) => {
      if (e.button < 3) return;
      e.preventDefault();
      finish(`Mouse${e.button + 1}`);
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('mousedown', onMouse, true);
    return () => {
      setCapturingKey(false);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('mousedown', onMouse, true);
    };
  }, [capturing]);

  const modes = [
    { id: 'voice' as const, label: 'Detecção de voz', detail: 'O microfone transmite sempre que você fala.' },
    { id: 'ptt' as const, label: 'Apertar para falar', detail: 'Só transmite enquanto você segura uma tecla.' },
  ];

  return (
    <div className="field">
      <span>Modo de entrada</span>
      <div className="choice-list two">
        {modes.map((m) => (
          <button key={m.id} type="button" className={cls('choice', inputMode === m.id && 'active')} onClick={() => setInputMode(m.id)}>
            <span>
              <strong>{m.label}</strong>
              <small>{m.detail}</small>
            </span>
            {inputMode === m.id && <Check size={18} className="choice-check" />}
          </button>
        ))}
      </div>
      {inputMode === 'voice' && <SensitivitySettings />}
      {inputMode === 'ptt' && (
        <div className="ptt-settings">
          <div className="ptt-key-row">
            <span className="dim small">Tecla</span>
            <kbd className="ptt-key">{capturing ? 'Aperte uma tecla…' : keyLabel(pttKey)}</kbd>
            <button type="button" className="btn ghost sm" onClick={() => setCapturing((c) => !c)}>
              {capturing ? 'Cancelar' : 'Alterar tecla'}
            </button>
          </div>
          <label className="volume-row">
            <span>Atraso ao soltar</span>
            <input
              type="range"
              min={0}
              max={1000}
              step={20}
              value={pttDelay}
              onChange={(e) => setPttDelay(Number(e.target.value))}
              aria-label="Atraso ao soltar a tecla"
            />
            <span className="volume-value">{pttDelay} ms</span>
          </label>
          <p className="field-note">
            No navegador, a tecla só funciona com a janela do app em foco. Letras e números não contam enquanto você
            digita numa caixa de texto. Também dá para usar os botões laterais do mouse.
          </p>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Sensibilidade de entrada (V4)
// ---------------------------------------------------------------------------

function SensitivitySettings() {
  const { vadAuto, vadThreshold } = useVoice(useShallow((s) => ({ vadAuto: s.vadAuto, vadThreshold: s.vadThreshold })));
  const [live, setLive] = useState<ReturnType<typeof liveLevel>>(null);

  useEffect(() => {
    let raf = 0;
    const tick = () => {
      setLive(liveLevel());
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  const threshold = vadAuto ? (live?.threshold ?? null) : vadThreshold;
  return (
    <div className="vad-settings">
      <label className="switch-row">
        <input type="checkbox" checked={vadAuto} onChange={(e) => setVadAuto(e.target.checked)} />
        <span>
          <strong>Ajustar a sensibilidade automaticamente</strong>
          <small>O limite acompanha o barulho do ambiente. Desligue para escolher você mesmo.</small>
        </span>
      </label>
      <div className="vad-meter-wrap">
        <div className={cls('vad-meter', live?.open && 'open')} role="meter" aria-label="Nível do microfone"
          aria-valuemin={DB_MIN} aria-valuemax={DB_MAX} aria-valuenow={live ? Math.round(live.db) : DB_MIN}>
          <div className="vad-level" style={{ width: `${live ? dbToUnit(live.db) * 100 : 0}%` }} />
          {threshold !== null && <div className="vad-threshold" style={{ left: `${dbToUnit(threshold) * 100}%` }} />}
        </div>
        {!vadAuto && (
          <input
            type="range"
            className="vad-slider"
            min={DB_MIN}
            max={DB_MAX}
            step={1}
            value={vadThreshold}
            onChange={(e) => setVadThreshold(Number(e.target.value))}
            aria-label="Limite de sensibilidade"
          />
        )}
      </div>
      <p className="field-note">
        {live
          ? `${live.open ? 'Transmitindo' : 'Em silêncio'} · nível ${Math.round(live.db)} dB · limite ${Math.round(live.threshold)} dB. `
          : 'Entre numa chamada ou use "Testar microfone" para ver seu nível. '}
        O microfone só transmite quando a barra passa da marca.
      </p>
    </div>
  );
}
