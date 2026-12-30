/** I4/I5: janela "Aparência e acessibilidade" (vale só neste aparelho). */
import { playThemeIntro } from '../themeIntro';
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Accessibility, Check, Lock, Palette, Zap } from 'lucide-react';
import { CHAT_FONTS, DEFAULT_APPEARANCE, updateAppearance, useAppearance, ZOOMS, type Density, type Theme } from '../appearance';
import { DM_SERVER, toast, useApp } from '../state';
import { cls, errorMessage } from '../util';
import { closeModal } from '../state';
import { Modal } from './Modals';
import { INTERFACE_PALETTES } from '../interfaceColors';
import { decideNatal, useNatal } from '../natalTheme';
import { canUseItem, loadTurbo, useTurbo } from '../turbo';
import { Ransom } from './DeadlockPunk';

/** Desenhos de fora que pedem crédito, mostrados com o tema em uso. */
const SKIN_CREDITS: Record<string, string> = {
  cs2: ' Tema de fã, sem ligação com a Valve. Os agentes de Counter-Strike 2 são arte da Valve.',
  minecraft: ' O tema Minecraft do Concord é de fã e usa arte do jogo, que é da Mojang e da Microsoft. Não é um produto oficial do Minecraft, nem aprovado pela Mojang ou pela Microsoft, nem ligado a elas.',
  lol: ' O tema League of Legends do Concord foi criado sob a política "Legal Jibber Jabber" da Riot Games, com recursos que pertencem à Riot Games. A Riot Games não endossa nem patrocina este projeto.',
  valorant: ' O tema Valorant do Concord foi criado sob a política "Legal Jibber Jabber" da Riot Games, com recursos que pertencem à Riot Games. A Riot Games não endossa nem patrocina este projeto.',
};

/** O que cada tema do Turbo muda, no cartão da escolha. */
const SKIN_BLURBS: Record<string, string> = {
  deadlock: 'Colagem punk com tinta e papel rasgado.',
  cs2: 'Cartazes de agentes na parede do bombsite.',
  valorant: 'Jett, Omen e Phoenix em vermelho e azul-noite.',
  lol: 'Ouro hextech, runas e campeões que se revezam.',
  minecraft: 'Mundo em blocos e o chat igual ao do jogo.',
};

const THEMES: { id: Theme; label: string; detail: string }[] = [
  { id: 'dark', label: 'Escuro', detail: 'O padrão.' },
  { id: 'light', label: 'Claro', detail: 'Fundo branco, bom em ambientes claros.' },
  { id: 'system', label: 'Do sistema', detail: 'Segue o claro/escuro do seu computador ou celular.' },
];

const DENSITIES: { id: Density; label: string; detail: string }[] = [
  { id: 'cozy', label: 'Confortável', detail: 'Mais espaço entre as mensagens.' },
  { id: 'compact', label: 'Compacto', detail: 'Mais mensagens na tela, fotos menores.' },
];

type Tab = 'appearance' | 'accessibility';

const TABS: { id: Tab; label: string; icon: ReactNode }[] = [
  { id: 'appearance', label: 'Aparência', icon: <Palette size={16} aria-hidden /> },
  { id: 'accessibility', label: 'Acessibilidade', icon: <Accessibility size={16} aria-hidden /> },
];

export function AppearanceModal() {
  const [tab, setTab] = useState<Tab>('appearance');
  const ids = useId();
  const tabId = (t: Tab) => `${ids}-tab-${t}`;
  const panelId = (t: Tab) => `${ids}-panel-${t}`;
  const tabRefs = useRef<Partial<Record<Tab, HTMLButtonElement | null>>>({});

  // Abas no padrão do leitor de tela: setas trocam de aba, Home/End vão às pontas.
  const onTabKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    const at = TABS.findIndex((t) => t.id === tab);
    let next = -1;
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') next = (at + 1) % TABS.length;
    else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') next = (at - 1 + TABS.length) % TABS.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = TABS.length - 1;
    if (next < 0) return;
    e.preventDefault();
    const id = TABS[next]!.id;
    setTab(id);
    tabRefs.current[id]?.focus();
  };

  return (
    <Modal title="Aparência e acessibilidade" subtitle="Vale só neste aparelho e muda na hora." wide className="tabbed appearance-modal">
      <div className="settings-layout">
        <nav className="settings-nav" role="tablist" aria-label="Seções de aparência e acessibilidade">
          {TABS.map((t) => (
            <button
              key={t.id}
              ref={(el) => {
                tabRefs.current[t.id] = el;
              }}
              id={tabId(t.id)}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              aria-controls={panelId(t.id)}
              tabIndex={tab === t.id ? 0 : -1}
              className={cls('settings-tab with-icon', tab === t.id && 'active')}
              onClick={() => setTab(t.id)}
              onKeyDown={onTabKey}
            >
              {t.icon}
              {t.label}
            </button>
          ))}
        </nav>
        {/* key: cada aba abre do topo, sem herdar a rolagem da outra */}
        <div key={tab} className="settings-body ap-body" role="tabpanel" id={panelId(tab)} aria-labelledby={tabId(tab)}>
          {tab === 'appearance' ? <AppearanceTab /> : <AccessibilityTab />}
        </div>
      </div>

      <div className="modal-actions ap-actions">
        <button type="button" className="btn ghost" onClick={() => updateAppearance(DEFAULT_APPEARANCE)}>
          Voltar ao padrão
        </button>
        <button type="button" className="btn primary" onClick={closeModal}>
          Pronto
        </button>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Aba Aparência
// ---------------------------------------------------------------------------

function AppearanceTab() {
  const a = useAppearance();
  const ids = useId();
  const hasTurbo = canUseItem({ tier: 'turbo' }, useTurbo((s) => s.status));
  const natal = useNatal((s) => s.status);
  const pickNatal = () => {
    if (natal?.owned) {
      updateAppearance({ palette: 'natal' });
      playThemeIntro('natal');
    } else void decideNatal(true).then(() => toast('Tema de Natal resgatado. Agora ele é seu!'), (err) => toast(errorMessage(err)));
  };
  useEffect(() => void loadTurbo(true), []);
  const fontIndex = CHAT_FONTS.indexOf(a.chatFont);
  const selectedPalette = INTERFACE_PALETTES.find(p => p.id === a.palette);
  const background = selectedPalette ? (document.documentElement.dataset.theme === 'light' ? selectedPalette.light : selectedPalette.dark) : a.background;
  const accent = selectedPalette?.accent ?? a.accent;
  return (
    <>
      <Section title="Tema" description="As cores do app inteiro.">
        <div className="ap-themes" role="radiogroup" aria-label="Tema">
          {THEMES.map((t) => (
            <label key={t.id} className={cls('ap-card ap-theme', a.theme === t.id && 'active')}>
              <input
                type="radio"
                className="sr-only"
                name={`${ids}-theme`}
                checked={a.theme === t.id}
                onChange={() => updateAppearance({ theme: t.id })}
                aria-labelledby={`${ids}-theme-${t.id}`}
                aria-describedby={`${ids}-theme-${t.id}-detail`}
              />
              <ThemeMock theme={t.id} />
              <span className="ap-card-text">
                <strong id={`${ids}-theme-${t.id}`}>{t.label}</strong>
                <small id={`${ids}-theme-${t.id}-detail`}>{t.detail}</small>
              </span>
              <span className="ap-card-check" aria-hidden>
                <Check size={14} strokeWidth={3} />
              </span>
            </label>
          ))}
        </div>
      </Section>

      <Section title="Cores da interface" description="Personalize o chat, as barras laterais, os campos e os menus.">
        <div className="ap-palettes" role="radiogroup" aria-label="Paleta da interface">
          {INTERFACE_PALETTES.filter(p => !p.turbo && !p.gift).map(p => <label key={p.id} className={cls('ap-card ap-palette', a.palette === p.id && 'active')}>
            <input type="radio" className="sr-only" name={`${ids}-palette`} checked={a.palette === p.id} onChange={() => updateAppearance({ palette: p.id })} />
            <span className="ap-palette-colors" aria-hidden><i style={{ background: p.dark }} /><i style={{ background: p.light }} /><i style={{ background: p.accent }} /></span>
            <strong>{p.label}</strong><span className="ap-card-check" aria-hidden><Check size={14} /></span>
          </label>)}
          <label className={cls('ap-card ap-palette', a.palette === 'custom' && 'active')}>
            <input type="radio" className="sr-only" name={`${ids}-palette`} checked={a.palette === 'custom'} onChange={() => updateAppearance({ palette: 'custom' })} />
            <Palette size={20} aria-hidden /><strong>Personalizada</strong><span className="ap-card-check" aria-hidden><Check size={14} /></span>
          </label>
          {natal && (natal.owned || natal.open) && <label className={cls('ap-card ap-skin natal', a.palette === 'natal' && 'active')}>
            <input type="radio" className="sr-only" name={`${ids}-palette`} checked={a.palette === 'natal'} aria-label="Natal" aria-describedby={`${ids}-skin-natal`} onChange={pickNatal} />
            <strong>Natal</strong>
            <small id={`${ids}-skin-natal`}>{natal.owned ? 'Neve, trenó, luzinhas e música no ícone do Concord. Você resgatou: é seu.' : 'Neve, trenó, luzinhas e música no ícone do Concord. Presente para todos, com resgate até 31 de dezembro.'}</small>
            {!natal.owned && a.palette === 'natal' && <button type="button" className="btn primary" onClick={pickNatal}>Ficar com o tema</button>}
            <span className="ap-card-check" aria-hidden><Check size={14} /></span>
          </label>}
          {INTERFACE_PALETTES.filter(p => p.turbo).map(p => <label key={p.id} className={cls('ap-card ap-skin', p.id, a.palette === p.id && 'active', !hasTurbo && 'locked')}>
            <input type="radio" className="sr-only" name={`${ids}-palette`} checked={a.palette === p.id} disabled={!hasTurbo} aria-label={`${p.label}, exclusiva do Turbo`} aria-describedby={`${ids}-skin-${p.id}`} onChange={() => { updateAppearance({ palette: p.id }); playThemeIntro(p.id); }} />
            {p.id === 'deadlock' ? <Ransom text={p.label} /> : <strong className={`${p.id}-title`}>{p.label}</strong>}
            <small id={`${ids}-skin-${p.id}`}>{hasTurbo ? SKIN_BLURBS[p.id] : 'Só para quem tem Turbo. Veja em Configurações > Turbo.'}</small>
            <span className="ap-skin-tier" aria-hidden>{hasTurbo ? <Zap size={12} /> : <Lock size={12} />} Turbo</span>
            <span className="ap-card-check" aria-hidden><Check size={14} /></span>
          </label>)}
        </div>
        <div className="ap-custom-colors">
          <label className="field"><span>Cor de fundo</span><input type="color" value={background} onChange={e => updateAppearance({ palette: 'custom', background: e.target.value, accent })} /></label>
          <label className="field"><span>Cor de destaque</span><input type="color" value={accent} onChange={e => updateAppearance({ palette: 'custom', background, accent: e.target.value })} /></label>
        </div>
        <p className="ap-note">Muda na hora e fica salvo neste aparelho. Nas cores personalizadas, o contraste do texto é automático. O alto contraste usa as cores de acessibilidade.{SKIN_CREDITS[a.palette]}</p>
      </Section>

      <Section title="Mensagens" description="Como as conversas aparecem na tela.">
        <ChatPreview />

        <div className="ap-control">
          <div className="ap-control-head">
            <label htmlFor={`${ids}-font`}>Tamanho do texto</label>
            <output htmlFor={`${ids}-font`} className="ap-value">
              {a.chatFont} px
            </output>
          </div>
          <div className="ap-slider">
            <span className="ap-slider-a small" aria-hidden>
              A
            </span>
            <input
              id={`${ids}-font`}
              type="range"
              min={0}
              max={CHAT_FONTS.length - 1}
              step={1}
              value={fontIndex}
              onChange={(e) => updateAppearance({ chatFont: CHAT_FONTS[Number(e.target.value)]! })}
              aria-valuetext={`${a.chatFont} pixels${a.chatFont === DEFAULT_APPEARANCE.chatFont ? ', o padrão' : ''}`}
              aria-describedby={`${ids}-font-note`}
            />
            <span className="ap-slider-a big" aria-hidden>
              A
            </span>
          </div>
          <div className="ap-ticks" aria-hidden>
            {CHAT_FONTS.map((f, i) => (
              <span key={f} className={cls(i === fontIndex && 'on', f === DEFAULT_APPEARANCE.chatFont && 'default')}>
                {f}
              </span>
            ))}
          </div>
          <p className="ap-note" id={`${ids}-font-note`}>
            Só o texto das mensagens. Para aumentar tudo, use a escala da interface.
          </p>
        </div>

        <fieldset className="ap-control">
          <legend>Espaçamento</legend>
          <div className="ap-options two">
            {DENSITIES.map((d) => (
              <label key={d.id} className={cls('ap-card ap-option', a.density === d.id && 'active')}>
                <input
                  type="radio"
                  className="sr-only"
                  name={`${ids}-density`}
                  checked={a.density === d.id}
                  onChange={() => updateAppearance({ density: d.id })}
                  aria-labelledby={`${ids}-density-${d.id}`}
                  aria-describedby={`${ids}-density-${d.id}-detail`}
                />
                <DensityIcon density={d.id} />
                <span className="ap-card-text">
                  <strong id={`${ids}-density-${d.id}`}>{d.label}</strong>
                  <small id={`${ids}-density-${d.id}-detail`}>{d.detail}</small>
                </span>
                <span className="ap-card-check" aria-hidden>
                  <Check size={14} strokeWidth={3} />
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      </Section>

      <Section title="Escala da interface" description="Aumenta ou diminui tudo: menus, botões e textos.">
        <div className="ap-segmented" role="radiogroup" aria-label="Escala da interface">
          {ZOOMS.map((z) => (
            <label key={z} className={cls('ap-seg', a.zoom === z && 'active')}>
              <input
                type="radio"
                className="sr-only"
                name={`${ids}-zoom`}
                checked={a.zoom === z}
                onChange={() => updateAppearance({ zoom: z })}
                aria-label={z === DEFAULT_APPEARANCE.zoom ? `${z}%, o padrão` : `${z}%`}
              />
              {z}%
            </label>
          ))}
        </div>
        <p className="ap-note">100% é o tamanho normal.</p>
      </Section>

      <Section title="Chamadas">
        <SwitchRow
          checked={a.callDecorations}
          onChange={(v) => updateAppearance({ callDecorations: v })}
          label="Mostrar molduras nos quadros"
          detail="A decoração da foto de cada pessoa aparece em volta dela no quadro da chamada."
        />
      </Section>
    </>
  );
}

/** Miniatura do app com as cores do tema (o "Do sistema" mostra metade de cada). */
function ThemeMock({ theme }: { theme: Theme }) {
  const mock = (variant: 'dark' | 'light', extra?: string) => (
    <span className={cls('ap-mock', variant, extra)}>
      <span className="ap-mock-rail">
        <i />
        <i />
      </span>
      <span className="ap-mock-side">
        <i />
        <i />
        <i />
      </span>
      <span className="ap-mock-main">
        <span className="ap-mock-msg">
          <b />
          <span>
            <i />
            <i />
          </span>
        </span>
        <span className="ap-mock-msg">
          <b />
          <span>
            <i />
            <i />
          </span>
        </span>
        <span className="ap-mock-input" />
      </span>
    </span>
  );
  return (
    <span className="ap-mock-frame" aria-hidden>
      {theme === 'system' ? (
        <>
          {mock('dark')}
          {mock('light', 'half')}
        </>
      ) : (
        mock(theme)
      )}
    </span>
  );
}

function DensityIcon({ density }: { density: Density }) {
  const rows = density === 'cozy' ? 2 : 4;
  return (
    <span className={cls('ap-density', density)} aria-hidden>
      {Array.from({ length: rows }, (_, i) => (
        <span key={i}>
          <b />
          <i />
        </span>
      ))}
    </span>
  );
}

/** Prévia ao vivo: usa o tamanho do texto e o espaçamento escolhidos. */
function ChatPreview() {
  return (
    <div className="ap-preview" aria-hidden>
      <span className="ap-preview-label">Prévia</span>
      <div className="ap-chat">
        <PreviewMsg name="Ana" color="#0c8480" time="14:02" text="Alguém topa uma partida mais tarde?" />
        <PreviewMsg name="Léo" color="#6d5bd0" time="14:03" text="Bora! Às 20h fica bom para mim." />
        <PreviewMsg name="Bia" color="#b4532a" time="14:05" text="Fechado, eu chamo o resto do pessoal." />
      </div>
    </div>
  );
}

function PreviewMsg({ name, color, time, text }: { name: string; color: string; time: string; text: string }) {
  return (
    <div className="ap-chat-msg">
      <span className="ap-chat-avatar" style={{ background: color }}>
        {name[0]}
      </span>
      <div className="ap-chat-body">
        <div className="ap-chat-head">
          <strong>{name}</strong>
          <span>Hoje às {time}</span>
        </div>
        <div className="msg-content">{text}</div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Aba Acessibilidade
// ---------------------------------------------------------------------------

function AccessibilityTab() {
  const a = useAppearance();
  return (
    <>
      <Section title="Movimento">
        <SwitchRow
          checked={a.reduceMotion}
          onChange={(v) => updateAppearance({ reduceMotion: v })}
          label="Reduzir animações"
          detail="Tira transições e animações, e deixa as fotos em GIF paradas."
        />
      </Section>

      <Section title="Contraste e leitura">
        <SwitchRow
          checked={a.highContrast}
          onChange={(v) => updateAppearance({ highContrast: v })}
          label="Alto contraste"
          detail="Textos e bordas mais fortes e contorno grosso no item em foco."
        />
        <SwitchRow
          checked={a.underlineLinks}
          onChange={(v) => updateAppearance({ underlineLinks: v })}
          label="Sublinhar links"
          detail="Links nas mensagens sempre sublinhados, não só pela cor."
        />
        <div className="ap-preview" aria-hidden>
          <span className="ap-preview-label">Prévia</span>
          <div className="ap-chat">
            <div className="ap-chat-msg">
              <span className="ap-chat-avatar" style={{ background: '#0c8480' }}>
                A
              </span>
              <div className="ap-chat-body">
                <div className="ap-chat-head">
                  <strong>Ana</strong>
                  <span>Hoje às 14:02</span>
                </div>
                <div className="msg-content">
                  O link da sala é <a>exemplo.com/sala</a>, entra lá às 20h.
                </div>
              </div>
            </div>
          </div>
        </div>
      </Section>

      <Section title="Leitor de tela">
        <SwitchRow
          checked={a.announce}
          onChange={(v) => updateAppearance({ announce: v })}
          label="Anunciar mensagens novas"
          detail="O leitor de tela lê as mensagens que chegam no canal aberto."
        />
      </Section>
    </>
  );
}

// ---------------------------------------------------------------------------
// Peças
// ---------------------------------------------------------------------------

function Section({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  const id = useId();
  return (
    <section className="ap-section" aria-labelledby={id}>
      <header className="ap-section-head">
        <h3 id={id}>{title}</h3>
        {description && <p>{description}</p>}
      </header>
      {children}
    </section>
  );
}

/** Linha com interruptor: a linha toda é clicável; o nome e a descrição vão para o leitor de tela. */
function SwitchRow({ checked, onChange, label, detail }: { checked: boolean; onChange: (v: boolean) => void; label: string; detail: string }) {
  const id = useId();
  return (
    <label className="ap-switch-row" htmlFor={id}>
      <span className="ap-switch-text">
        <strong id={`${id}-label`}>{label}</strong>
        <small id={`${id}-detail`}>{detail}</small>
      </span>
      <input
        id={id}
        type="checkbox"
        role="switch"
        className="ap-switch"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        aria-labelledby={`${id}-label`}
        aria-describedby={`${id}-detail`}
      />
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
