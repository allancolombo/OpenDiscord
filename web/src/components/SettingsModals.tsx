import { AdminFeaturesPanel, NudgePreviewRow } from './Nudge';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { Bell, Bot, BotMessageSquare, Check, Gamepad2, Headphones, Keyboard, Link2, LoaderCircle, Mail, Megaphone, Mic, Monitor, Palette, Play, Star, Video, Volume2, Zap } from 'lucide-react';
import { useAppearance } from '../appearance';
import { useNatal } from '../natalTheme';
import { playSound, previewTurboSound, SOUND_CATEGORIES, updateSoundSettings, useSounds } from '../sounds';
import { sendTestPush, setDesktopNotifications, setNotifyKind, useNotify, type PushState } from '../notify';
import { toast, useApp, type VoiceSettingsTab } from '../state';
import { cls, errorMessage } from '../util';
import { canPickOutput, deviceLabel, startMicTest, useDevices, type MicTest } from '../voice/devices';
import { setDevice, setInputMode, setNoiseMode, setPttDelay, setPttKey, setStreamBuffer, setStreamQuality, setVadAuto, setVadThreshold, setVoiceFx } from '../voice/engine';
import { STREAM_BUFFER_MODES } from '../voice/streamBuffer';
import { addLevelSource, DB_MAX, DB_MIN, dbToUnit, liveLevel, VoiceGate } from '../voice/vad';
import { setCapturingKey } from '../voice/ptt';
import { keyLabel, NOISE_MODES, STREAM_PRESETS } from '../voice/settings';
import { useVoice } from '../voice/store';
import { PITCH_MAX, PITCH_MIN, pitchLabel, VOICE_EFFECTS } from '../voice/voiceFx';
import { useCanUseVoiceFx } from '../voice/fxAccess';
import { loadTurbo } from '../turbo';
import {
  desktopAutostart,
  desktopOverlay,
  isDesktopApp,
  OVERLAY_POSITIONS,
  OVERLAY_SIZES,
  type AutostartSettings,
  type OverlaySettings,
} from './DesktopApp';
import { Logo } from './Logo';
import { ShortcutsTable } from './QuickSwitcher';
import { AdminGamesPanel } from './AdminGames';
import { AdminProfileItemsPanel } from './AdminProfileItems';
import { AdminEmailPanel } from './AdminEmail';
import { AdminConcordPanel } from './AdminConcord';
import { AdminClaudePanel, ClaudeRequests } from './AdminClaude';
import { AdminTurboPanel, TurboPanel } from './Turbo';
import { AdminBotRequestsPanel } from './BotAccess';
import { AdminIdeasPanel } from './Ideas';
import { AdminIntegrationsPanel } from './AdminIntegrations';
import { GamePicker } from './GamePicker';
import { Modal } from './Modals';
import { SteamConnections } from './Steam';

// ---------------------------------------------------------------------------
// Voz, vídeo e sons
// ---------------------------------------------------------------------------

const VOICE_TABS: { id: VoiceSettingsTab; label: string; icon: ReactNode; admin?: boolean }[] = [
  { id: 'voice', label: 'Voz', icon: <Mic size={16} /> },
  { id: 'video', label: 'Vídeo e tela', icon: <Video size={16} /> },
  { id: 'sounds', label: 'Sons', icon: <Volume2 size={16} /> },
  { id: 'shortcuts', label: 'Atalhos', icon: <Keyboard size={16} /> },
  { id: 'notifications', label: 'Notificações', icon: <Bell size={16} /> },
  { id: 'connections', label: 'Conexões', icon: <Link2 size={16} /> },
  // Só dentro do app para Windows.
  { id: 'desktop', label: 'App desktop', icon: <Monitor size={16} /> },
  { id: 'turbo', label: 'Turbo', icon: <Zap size={16} /> },
  // Grupo Admin: só superadmin (users.is_superadmin).
  { id: 'admin', label: 'Games', icon: <Gamepad2 size={16} />, admin: true },
  { id: 'adminBots', label: 'Bots', icon: <BotMessageSquare size={16} />, admin: true },
  { id: 'adminTurbo', label: 'Turbo', icon: <Zap size={16} />, admin: true },
  { id: 'adminConcord', label: 'Mensagens', icon: <Megaphone size={16} />, admin: true },
  { id: 'adminClaude', label: 'Claude', icon: <Bot size={16} />, admin: true },
  { id: 'adminItems', label: 'Personalização', icon: <Palette size={16} />, admin: true },
  { id: 'adminIdeas', label: 'Ideias', icon: <Star size={16} />, admin: true },
  { id: 'adminEmail', label: 'E-mail', icon: <Mail size={16} />, admin: true },
  { id: 'adminFeatures', label: 'Recursos', icon: <Zap size={16} />, admin: true },
  { id: 'adminIntegrations', label: 'Integrações', icon: <Link2 size={16} />, admin: true },
];

export function VoiceSettingsModal({ initialTab = 'voice' }: { initialTab?: VoiceSettingsTab }) {
  const isAdmin = useApp((s) => s.isAdmin);
  const tabs = VOICE_TABS.filter((t) => (t.id !== 'desktop' || isDesktopApp()) && (!t.admin || isAdmin));
  const [tab, setTab] = useState<VoiceSettingsTab>(tabs.some((t) => t.id === initialTab) ? initialTab : 'voice');
  const tabButton = (t: (typeof VOICE_TABS)[number]) => (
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
  );
  const adminTabs = tabs.filter((t) => t.admin);
  return (
    <Modal title="Configurações" subtitle="As mudanças valem na hora, inclusive no meio da chamada." wide className="tabbed">
      <div className="settings-layout">
        <nav className="settings-nav" role="tablist" aria-label="Seções das configurações">
          {tabs.filter((t) => !t.admin).map(tabButton)}
          {adminTabs.length > 0 && (
            <>
              <div className="settings-nav-heading" role="presentation">
                Admin
              </div>
              {adminTabs.map(tabButton)}
            </>
          )}
        </nav>
        <div className="settings-body" role="tabpanel">
          {tab === 'voice' && (
            <>
              <DeviceSettings kinds={['input', 'output']} />
              <InputModeSettings />
              <NoiseSettings />
              <VoiceFxSettings />
            </>
          )}
          {tab === 'video' && (
            <>
              <DeviceSettings kinds={['camera']} />
              <StreamQualitySettings />
              <StreamBufferSettings />
            </>
          )}
          {tab === 'sounds' && <SoundSettings />}
          {tab === 'shortcuts' && <ShortcutSettings />}
          {tab === 'notifications' && <DesktopNotificationSettings />}
          {tab === 'connections' && <SteamConnections />}
          {tab === 'desktop' && (
            <>
              <AutostartPanel />
              <OverlaySettingsPanel />
              <GamePicker />
            </>
          )}
          {tab === 'turbo' && <TurboPanel />}
          {tab === 'admin' && isAdmin && <AdminGamesPanel />}
          {tab === 'adminBots' && isAdmin && <AdminBotRequestsPanel />}
          {tab === 'adminTurbo' && isAdmin && <AdminTurboPanel />}
          {tab === 'adminConcord' && isAdmin && <AdminConcordPanel />}
          {tab === 'adminClaude' && isAdmin && <AdminClaudePanel onOpenRequests={() => setTab('adminItems')} />}
          {tab === 'adminIdeas' && isAdmin && <AdminIdeasPanel />}
          {tab === 'adminEmail' && isAdmin && <AdminEmailPanel />}
          {tab === 'adminFeatures' && isAdmin && <AdminFeaturesPanel />}
          {tab === 'adminIntegrations' && isAdmin && <AdminIntegrationsPanel />}
          {tab === 'adminItems' && isAdmin && (
            <>
              <ClaudeRequests onSetup={() => setTab('adminClaude')} />
              <AdminProfileItemsPanel />
            </>
          )}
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

/** Iniciar com o Windows (app desktop): gravado no próprio Windows, não na conta. */
function AutostartPanel() {
  const [settings, setSettings] = useState<AutostartSettings | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    desktopAutostart.get().then(setSettings, () => setFailed(true));
  }, []);

  const change = (next: Partial<AutostartSettings>) => {
    if (!settings) return;
    const wanted = { ...settings, ...next };
    setSettings(wanted);
    desktopAutostart.set(wanted).then(setSettings, (err) => {
      setSettings(settings);
      toast(errorMessage(err));
    });
  };

  if (failed) {
    return (
      <div className="field">
        <span>Iniciar com o Windows</span>
        <p className="field-note">Esta versão do app não abre sozinha com o Windows. Baixe a versão nova do Concord para Windows.</p>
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
      <span>Iniciar com o Windows</span>
      <label className="switch-row">
        <input type="checkbox" checked={settings.enabled} onChange={(e) => change({ enabled: e.target.checked })} />
        <span>
          <strong>Abrir o Concord quando o computador ligar</strong>
          <small>O Concord abre sozinho quando você entra no Windows, para não perder mensagens e chamadas.</small>
        </span>
      </label>
      <label className={cls('switch-row', !settings.enabled && 'disabled')}>
        <input
          type="checkbox"
          checked={settings.minimized}
          disabled={!settings.enabled}
          onChange={(e) => change({ minimized: e.target.checked })}
        />
        <span>
          <strong>Abrir só na bandeja</strong>
          <small>Sem mostrar a janela. Clique no ícone do Concord perto do relógio para abrir.</small>
        </span>
      </label>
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
                {settings.position === p.id && <Logo size={11} original />}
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
                    <Logo size={Math.round(size * 0.62)} original />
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

/** Modificador de voz: efeito e tom que todos da chamada ouvem. */
function VoiceFxSettings() {
  const fx = useVoice((s) => s.voiceFx);
  const pitchRef = useRef<HTMLInputElement>(null);
  const allowed = useCanUseVoiceFx();
  useEffect(() => void loadTurbo(), []);
  if (!allowed) {
    return (
      <div className="field">
        <span>
          Modificador de voz <Zap size={13} className="turbo-join-icon" aria-hidden /> Turbo
        </span>
        <p className="field-note">
          Mude sua voz na chamada com efeitos (robô, rádio, caverna…) e tom mais grave ou mais agudo. Exclusivo de quem
          tem Turbo.
        </p>
      </div>
    );
  }
  return (
    <div className="field">
      <span>
        Modificador de voz <Zap size={13} className="turbo-join-icon" aria-hidden /> Turbo
      </span>
      <div className="choice-list two" role="radiogroup" aria-label="Efeito de voz">
        {VOICE_EFFECTS.map((e) => (
          <button
            key={e.id}
            type="button"
            role="radio"
            aria-checked={fx.effect === e.id}
            className={cls('choice', fx.effect === e.id && 'active')}
            onClick={() => void setVoiceFx({ ...fx, effect: e.id })}
          >
            <span>
              <strong>{e.label}</strong>
              <small>{e.detail}</small>
            </span>
            {fx.effect === e.id && <Check size={18} className="choice-check" />}
          </button>
        ))}
      </div>
      <div className="volume-row voice-pitch">
        <span aria-hidden>Tom</span>
        <small className="dim" aria-hidden>
          Grave
        </small>
        <input
          ref={pitchRef}
          type="range"
          min={PITCH_MIN}
          max={PITCH_MAX}
          step={1}
          value={fx.pitch}
          onChange={(e) => void setVoiceFx({ ...fx, pitch: Number(e.target.value) })}
          aria-label="Tom da voz"
          aria-valuetext={fx.pitch === 0 ? 'Natural' : `${pitchLabel(fx.pitch)} semitons, ${fx.pitch < 0 ? 'mais grave' : 'mais agudo'}`}
        />
        <small className="dim" aria-hidden>
          Agudo
        </small>
        <span className="volume-value">{fx.pitch === 0 ? '0' : pitchLabel(fx.pitch)}</span>
        <button
          type="button"
          className="btn ghost sm"
          disabled={fx.pitch === 0}
          onClick={() => {
            void setVoiceFx({ ...fx, pitch: 0 });
            // O botão desativa ao voltar ao natural: o foco segue para o controle do tom.
            pitchRef.current?.focus();
          }}
        >
          Natural
        </button>
      </div>
      <VoiceFxPreview />
      <p className="field-note">
        Todos na chamada ouvem sua voz assim. Use "Ouvir minha voz" para escutar o efeito antes (de preferência com
        fone, para não dar microfonia). Mudar muito o tom deixa a voz um pouco metálica.
      </p>
    </div>
  );
}

/** Retorno do modificador: você se ouve com o efeito e o tom atuais, trocando na hora. */
function VoiceFxPreview() {
  const { inputId, outputId, fx } = useVoice(
    useShallow((s) => ({ inputId: s.inputDevice, outputId: s.outputDevice, fx: s.voiceFx })),
  );
  const [on, setOn] = useState(false);
  const test = useRef<MicTest | null>(null);

  // Liga/desliga e reinicia se trocar de dispositivo; para ao fechar a janela.
  useEffect(() => {
    if (!on) return;
    let alive = true;
    startMicTest(inputId, outputId, useVoice.getState().voiceFx).then(
      (t) => {
        if (!alive) return t.stop();
        test.current = t;
        t.setMonitor(true);
      },
      () => {
        if (!alive) return;
        toastError();
        setOn(false);
      },
    );
    return () => {
      alive = false;
      test.current?.stop();
      test.current = null;
    };
  }, [on, inputId, outputId]);

  useEffect(() => test.current?.setFx(fx), [fx]);

  return (
    <button
      type="button"
      className={cls('btn sm', on ? 'primary' : 'ghost')}
      aria-pressed={on}
      onClick={() => setOn((v) => !v)}
      title="Use fone para não dar microfonia"
    >
      <Headphones size={15} /> {on ? 'Parar de me ouvir' : 'Ouvir minha voz'}
    </button>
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

/** V14: folga da live quando eu assisto. */
function StreamBufferSettings() {
  const mode = useVoice((s) => s.streamBuffer);
  return (
    <div className="field">
      <span>Atraso da live que você assiste</span>
      <div className="choice-list">
        {STREAM_BUFFER_MODES.map((m) => (
          <button
            key={m.id}
            type="button"
            className={cls('choice', mode === m.id && 'active')}
            onClick={() => setStreamBuffer(m.id)}
          >
            <span>
              <strong>{m.label}</strong>
              <small>{m.detail}</small>
            </span>
            {mode === m.id && <Check size={18} className="choice-check" />}
          </button>
        ))}
      </div>
      <p className="field-note">
        Vale para a imagem e o som da tela; a voz da chamada continua sem atraso. Quem transmite também se ajusta:
        se a sua internet estiver instável, a live chega para você em resolução menor, sem perder FPS.
      </p>
    </div>
  );
}

function SoundSettings() {
  const sounds = useSounds();
  const wearingNatal = useAppearance((a) => a.palette === 'natal');
  const natal = useNatal((s) => !!s.status?.owned) || wearingNatal;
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
          <small>Controla os avisos da interface e as entradas personalizadas da chamada. Os sons enviados no painel de sons têm volume próprio.</small>
        </span>
      </label>
      <div className={cls('sound-settings', !sounds.enabled && 'disabled')}>
        <label className="switch-row">
          <input type="checkbox" checked={sounds.defaultSounds} disabled={!sounds.enabled} onChange={e => updateSoundSettings({ defaultSounds: e.target.checked })} />
          <span><strong>Áudios padrão do Concord</strong><small>Desligado por padrão: oculta e silencia os efeitos padrão do painel de sons. Os sons personalizados enviados pelos usuários continuam disponíveis, e os avisos do app (mensagem, entrar e sair da chamada) seguem as opções abaixo.</small></span>
        </label>
        <label className="volume-row">
          <span>Volume</span>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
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
        <NudgePreviewRow />
        {/* Só vale com "Entradas e saídas" ligado: desligado, nenhuma entrada toca som. */}
        <div className={cls('switch-row', sounds.enabled && !sounds.categories.calls && 'disabled')}>
          <input
            id="sound-turbo-join"
            type="checkbox"
            checked={sounds.turboJoin}
            disabled={!sounds.enabled || !sounds.categories.calls}
            onChange={(e) => updateSoundSettings({ turboJoin: e.target.checked })}
          />
          <label htmlFor="sound-turbo-join">
            <strong>
              <Zap size={13} className="turbo-join-icon" aria-hidden /> Entrada Turbo
            </strong>
            <small>
              {sounds.turboJoin
                ? 'Ouvir o espirro do turbo ou o som personalizado de quem entra.'
                : 'Sons personalizados de entrada desligados neste aparelho.'}
            </small>
          </label>
          <button
            type="button"
            className="icon-btn xs"
            title="Ouvir"
            aria-label="Ouvir o som da Entrada Turbo"
            disabled={!sounds.enabled || !sounds.categories.calls || !sounds.turboJoin}
            onClick={() => previewTurboSound(null)}
          >
            <Play size={14} />
          </button>
        </div>
        {natal && (
          <div className="switch-row">
            <input
              id="sound-natal-music"
              type="checkbox"
              checked={sounds.natalMusic}
              disabled={!sounds.enabled}
              onChange={(e) => updateSoundSettings({ natalMusic: e.target.checked })}
            />
            <label htmlFor="sound-natal-music">
              <strong>Música de Natal</strong>
              <small>Com o tema de Natal, toca ao deixar o mouse no ícone do Concord. Só você ouve.</small>
            </label>
          </div>
        )}
      </div>
    </div>
  );
}

function DesktopNotificationSettings() {
  const { enabled, permission, messages, voice, push, pushError } = useNotify();
  const [testing, setTesting] = useState(false);
  const blocked = permission === 'denied' || permission === 'unsupported';
  const on = enabled && permission === 'granted';

  async function test() {
    setTesting(true);
    try {
      await sendTestPush();
      toast('Notificação de teste enviada. Ela aparece em alguns segundos (com o app em segundo plano).');
    } catch (err) {
      toast(errorMessage(err));
    } finally {
      setTesting(false);
    }
  }

  return (
    <>
      <div className="field">
        <span>Notificações</span>
        <label className={cls('switch-row', blocked && 'locked')}>
          <input
            type="checkbox"
            checked={on}
            disabled={blocked}
            onChange={(e) => void setDesktopNotifications(e.target.checked)}
          />
          <span>
            <strong>Ativar notificações</strong>
            <small>
              {permission === 'unsupported'
                ? push === 'install'
                  ? 'No iPhone e no iPad, as notificações só funcionam com o Concord na Tela de Início (veja abaixo).'
                  : 'Este navegador não mostra notificações.'
                : permission === 'denied'
                  ? 'O navegador está bloqueando as notificações deste site. Libere nas configurações do site (ícone ao lado do endereço) e volte aqui.'
                  : 'Avisa quando chega mensagem e quando um amigo entra numa call, mesmo com o Concord em segundo plano.'}
            </small>
          </span>
        </label>
        {on && <PushStatus push={push} error={pushError} testing={testing} onTest={() => void test()} />}
        {push === 'install' && (
          <div className="notif-hint">
            <strong>Receber no iPhone ou iPad</strong>
            <ol>
              <li>
                No Safari, toque em <b>Compartilhar</b> (o quadrado com a seta para cima).
              </li>
              <li>
                Escolha <b>Adicionar à Tela de Início</b> e confirme.
              </li>
              <li>Abra o Concord pelo ícone novo e ative as notificações aqui.</li>
            </ol>
          </div>
        )}
      </div>
      <div className={cls('field', !on && 'field-off')}>
        <span>O que avisar</span>
        <label className={cls('switch-row', !on && 'locked')}>
          <input type="checkbox" checked={messages} disabled={!on} onChange={(e) => void setNotifyKind('messages', e.target.checked)} />
          <span>
            <strong>Mensagens</strong>
            <small>
              Conversas privadas e mensagens dos servidores, conforme a configuração de notificação de cada servidor e canal
              (todas, só @menções ou nada). Em Não perturbe, nada chega.
            </small>
          </span>
        </label>
        <label className={cls('switch-row', !on && 'locked')}>
          <input type="checkbox" checked={voice} disabled={!on} onChange={(e) => void setNotifyKind('voice', e.target.checked)} />
          <span>
            <strong>Amigo entrou na call</strong>
            <small>Quando um amigo entra num canal de voz de um servidor que vocês têm em comum (no máximo um aviso a cada 10 minutos por amigo).</small>
          </span>
        </label>
      </div>
    </>
  );
}

/** Situação das notificações com o app fechado (push) neste aparelho. */
function PushStatus({ push, error, testing, onTest }: { push: PushState; error: string | null; testing: boolean; onTest: () => void }) {
  if (push === 'unsupported') {
    return (
      <p className="field-note">
        {isDesktopApp()
          ? 'No app para Windows, os avisos aparecem enquanto o Concord estiver aberto, inclusive minimizado na bandeja.'
          : 'Este navegador só avisa com o Concord aberto. Para receber com ele fechado, use o Chrome, o Edge, o Firefox ou o Safari atualizados.'}
      </p>
    );
  }
  if (push === 'install' || push === 'off') return null;
  return (
    <div className={cls('push-status', push)}>
      {push === 'working' && (
        <>
          <LoaderCircle size={14} className="spin" /> Ligando as notificações com o app fechado…
        </>
      )}
      {push === 'on' && (
        <>
          <Check size={14} />
          <span>Neste aparelho, chegam também com o Concord fechado.</span>
          <button type="button" className="btn ghost sm" disabled={testing} onClick={onTest}>
            {testing ? 'Enviando…' : 'Enviar teste'}
          </button>
        </>
      )}
      {push === 'error' && (
        <>
          <span>Com o app fechado não vai dar: {error ?? 'erro desconhecido'}. Com ele aberto, os avisos continuam.</span>
          <button type="button" className="btn ghost sm" onClick={() => void setDesktopNotifications(true)}>
            Tentar de novo
          </button>
        </>
      )}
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
      test.current = await startMicTest(inputId, outputId, useVoice.getState().voiceFx);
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
    void startMicTest(inputId, outputId, useVoice.getState().voiceFx).then((t) => {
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

  // Modificador de voz: "Ouvir meu áudio" acompanha a troca de efeito e de tom.
  const voiceFx = useVoice((s) => s.voiceFx);
  useEffect(() => test.current?.setFx(voiceFx), [voiceFx]);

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
