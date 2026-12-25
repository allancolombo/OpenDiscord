/**
 * U8: insígnias. O ícone (moldura com a cor do nível e o símbolo da insígnia), a fileira do
 * cartão de perfil, a janela com os detalhes e o aviso de insígnia nova. U10: as datas
 * comemorativas (medalha redonda; a primeira edição tem aro dourado), as seções "Acontecendo
 * agora" e "Próximas datas" e o aviso de que uma data com regra começou.
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  Anchor,
  Award,
  Beer,
  Bell,
  Bird,
  BookOpen,
  Bot,
  Brain,
  Bug,
  Cake,
  CalendarClock,
  CalendarHeart,
  Camera,
  Cat,
  Check,
  ChevronLeft,
  Clock,
  CloudLightning,
  Code,
  Coffee,
  Compass,
  Crosshair,
  Crown,
  Dice5,
  Dog,
  Drama,
  Egg,
  Eye,
  EyeOff,
  Fish,
  Flag,
  Flame,
  FlaskConical,
  Flower,
  Gamepad2,
  Gem,
  Ghost,
  Gift,
  Glasses,
  Globe,
  Hammer,
  Handshake,
  Headphones,
  Heart,
  Infinity as InfinityIcon,
  Joystick,
  Key,
  Leaf,
  Lightbulb,
  LoaderCircle,
  Lock,
  Medal,
  Mic,
  Moon,
  Mountain,
  Music,
  Palette,
  PartyPopper,
  Pizza,
  Puzzle,
  Rocket,
  Shield,
  Skull,
  Smile,
  Snowflake,
  Sparkles,
  Sprout,
  Star,
  Sun,
  Sword,
  Swords,
  Target,
  Terminal,
  ThumbsUp,
  ToyBrick,
  TreePine,
  Trophy,
  Waves,
  Wifi,
  Wine,
  X,
  Zap,
} from 'lucide-react';
import {
  badgeDef,
  badgeLabel,
  dismissBadgeNotice,
  ensureBadgeCatalog,
  eventClock,
  eventDateText,
  eventPhase,
  formatBadgeValue,
  grantBadge,
  loadBadgeCatalog,
  pushEventHint,
  revokeBadge,
  ruleText,
  spanText,
  tierName,
  useBadgeCatalog,
  useBadgeNotices,
  wasHinted,
} from '../badges';
import { forgetProfile, loadProfile, saveProfileStyle } from '../actions';
import { openModal, toast, useApp, type ModalState } from '../state';
import type { BadgeCatalog, BadgeDef, BadgeId, ResultGame, UserBadge, UserProfile } from '../types';
import { confetti } from '../party';
import { cls, errorMessage } from '../util';
import { Modal } from './Modals';
import { isRockBadge, RockBadgeArt, ROCK_COLORS } from './RockBadge';
import { EVENT_ART_A } from './badgeArt/EventArtA';
import { EVENT_ART_B } from './badgeArt/EventArtB';
import { SPECIAL_ART } from './badgeArt/SpecialArt';
import { TIER_ART } from './badgeArt/TieredArt';

/** Arte própria de cada data comemorativa (badgeArt/), pela chave da data. */
const EVENT_ART = { ...EVENT_ART_A, ...EVENT_ART_B };

const GLYPHS: Record<string, typeof Award> = {
  games: Gamepad2,
  online: Wifi,
  voice: Headphones,
  age: Sprout,
  ideas: Lightbulb,
  collector: CalendarHeart,
  beta: FlaskConical,
  honor: Award,
  star: Sparkles,
  turbo: Zap,
  dev: Code,
  creator: Hammer,
};

const RESULT_GAMES: [ResultGame, string][] = [
  ['valorant', 'Valorant'],
  ['lol', 'League of Legends'],
  ['cs2', 'CS2'],
  ['deadlock', 'Deadlock'],
];

/** Cores de cada nível (claro, escuro): ferro, bronze, prata, ouro, turquesa, safira, ametista, rubi. */
const TIER_COLORS: [string, string][] = [
  ['#b3bcc8', '#5d6675'],
  ['#e8ab78', '#8a4f24'],
  ['#eef3f8', '#8796a8'],
  ['#ffdd73', '#b07d12'],
  ['#86f2e8', '#138f88'],
  ['#9db9ff', '#3446c4'],
  ['#e5a6ff', '#7a2bb8'],
  ['#ff9aad', '#b0123a'],
];

const SPECIAL_COLORS: Record<string, [string, string]> = {
  beta: ['#86f5bb', '#13764b'],
  honor: ['#ffe38a', '#c4472f'],
  star: ['#c4d0ff', '#2b1d6b'],
  turbo: ['#fff1a8', '#c2410c'],
  dev: ['#d7dde6', '#24292f'],
  creator: ['#ff74b4', '#6d35f2'],
};

/** U10: símbolo e cores de cada data comemorativa (a chave vem antes do ano no id). */
const EVENTS: Record<string, { glyph: typeof Award; colors: [string, string] }> = {
  natal: { glyph: TreePine, colors: ['#b9f3c6', '#1d6b3a'] },
  ceia: { glyph: Wine, colors: ['#ffc2cf', '#8e1b3a'] },
  virada: { glyph: PartyPopper, colors: ['#fff0a3', '#a86f08'] },
  'virada-call': { glyph: Clock, colors: ['#dfe5ff', '#1e2a78'] },
  carnaval: { glyph: Drama, colors: ['#ffd0f4', '#8d1aa0'] },
  pascoa: { glyph: Egg, colors: ['#fff0d4', '#9a6526'] },
  'orgulho-nerd': { glyph: Glasses, colors: ['#c6f1ff', '#1767a3'] },
  namorados: { glyph: Heart, colors: ['#ffc4d6', '#c2185b'] },
  arraia: { glyph: Flame, colors: ['#ffd28a', '#c2410c'] },
  'fim-do-beta': { glyph: Rocket, colors: ['#b9ffd9', '#0f766e'] },
  'dia-do-gamer': { glyph: Gamepad2, colors: ['#d8c7ff', '#4c1d95'] },
  criancas: { glyph: ToyBrick, colors: ['#fff3a3', '#1d4ed8'] },
  bruxas: { glyph: Ghost, colors: ['#ffd9a8', '#3b0764'] },
  aniversario: { glyph: Cake, colors: ['#ffe1f0', '#7c3aed'] },
};

/**
 * Símbolos das insígnias criadas pelo superadmin (pelo painel ou pelo Claude). É o espelho de
 * BADGE_GLYPHS em server/src/customBadges.ts: mude as duas juntas.
 */
const CUSTOM_GLYPHS: Record<string, typeof Award> = {
  award: Award, trophy: Trophy, medal: Medal, crown: Crown, gem: Gem, star: Star, sparkles: Sparkles, heart: Heart,
  flame: Flame, zap: Zap, rocket: Rocket, shield: Shield, sword: Sword, swords: Swords, target: Target,
  crosshair: Crosshair, flag: Flag, gift: Gift, cake: Cake, 'party-popper': PartyPopper, music: Music,
  headphones: Headphones, mic: Mic, 'gamepad-2': Gamepad2, joystick: Joystick, 'dice-5': Dice5, puzzle: Puzzle,
  ghost: Ghost, skull: Skull, bot: Bot, brain: Brain, code: Code, terminal: Terminal, bug: Bug, cat: Cat, dog: Dog,
  bird: Bird, fish: Fish, leaf: Leaf, flower: Flower, 'tree-pine': TreePine, sprout: Sprout, sun: Sun, moon: Moon,
  snowflake: Snowflake, 'cloud-lightning': CloudLightning, mountain: Mountain, waves: Waves, coffee: Coffee,
  pizza: Pizza, beer: Beer, camera: Camera, palette: Palette, 'book-open': BookOpen, hammer: Hammer, key: Key,
  bell: Bell, 'thumbs-up': ThumbsUp, smile: Smile, handshake: Handshake, infinity: InfinityIcon, anchor: Anchor,
  compass: Compass, globe: Globe, egg: Egg, drama: Drama, glasses: Glasses, clock: Clock,
  'calendar-heart': CalendarHeart, wifi: Wifi, 'flask-conical': FlaskConical,
};

/** "virada-call-2027" → "virada-call" (null se não for de data comemorativa). */
const eventKey = (id: string) => /^([a-z]+(?:-[a-z]+)*)-\d{4}$/.exec(id)?.[1] ?? null;
/** Criada pelo superadmin. */
const isCustom = (id: string) => id.startsWith('c_');

function colorsOf(id: BadgeId, tier: number): [string, string] {
  if (isCustom(id)) return useBadgeCatalog.getState()?.badges.find((b) => b.id === id)?.icon?.colors ?? ['#d9dee7', '#4b5563'];
  if (isRockBadge(id)) return ROCK_COLORS[Math.min(Math.max(tier, 1), 8) - 1];
  const key = eventKey(id);
  if (key) return EVENTS[key]?.colors ?? ['#d9dee7', '#4b5563'];
  return SPECIAL_COLORS[id] ?? TIER_COLORS[Math.min(Math.max(tier, 1), 8) - 1];
}

export function BadgeIcon({ id, tier, size = 22, locked }: { id: BadgeId; tier: number; size?: number; locked?: boolean }) {
  const custom = useBadgeCatalog((c) => (isCustom(id) ? c?.badges.find((b) => b.id === id)?.icon : undefined));
  if (isCustom(id)) return <CustomBadgeIcon id={id} icon={custom} size={size} locked={locked} />;
  if (isRockBadge(id)) return <RockBadgeIcon id={id} tier={tier} size={size} locked={locked} />;
  return <BuiltinBadgeIcon id={id} tier={tier} size={size} locked={locked} />;
}

/** Triunfo e Resiliência: mão do rock em grafite punk (RockBadge.tsx), com as cores de cada nível. */
function RockBadgeIcon({ id, tier, size, locked }: { id: BadgeId; tier: number; size: number; locked?: boolean }) {
  return (
    <span className={cls('badge-icon graffiti', `badge-${id}`, `tier-${tier}`, locked && 'locked')} style={{ width: size, height: size }} aria-hidden>
      <RockBadgeArt kind={id === 'losses' ? 'losses' : 'wins'} tier={tier} size={size} />
      {locked && size >= 32 && (
        <span className="badge-lock">
          <Lock size={Math.round(size * 0.26)} />
        </span>
      )}
    </span>
  );
}

/**
 * Insígnia criada pelo superadmin: a imagem enviada, senão o símbolo com as duas cores. O símbolo em
 * SVG (catálogo de ícones ou desenhado) vira máscara: o formato dele pintado de branco, como os da lista.
 */
function CustomBadgeIcon({ id, icon, size, locked }: { id: BadgeId; icon: BadgeDef['icon']; size: number; locked?: boolean }) {
  const [c1, c2] = icon?.colors ?? ['#d9dee7', '#4b5563'];
  const Glyph = (icon?.glyph && CUSTOM_GLYPHS[icon.glyph]) || Award;
  return (
    <span
      className={cls('badge-icon special custom', `badge-${id}`, icon?.image && 'image', locked && 'locked')}
      style={{ width: size, height: size, '--badge-c1': c1, '--badge-c2': c2 } as CSSProperties}
      aria-hidden
    >
      {icon?.image ? (
        <img src={icon.image} alt="" draggable={false} />
      ) : icon?.symbol ? (
        <span
          className="badge-symbol"
          style={{ width: Math.round(size * 0.56), height: Math.round(size * 0.56), '--badge-symbol': `url("${icon.symbol}")` } as CSSProperties}
        >
          <i />
        </span>
      ) : (
        <Glyph size={Math.round(size * 0.5)} strokeWidth={2.4} />
      )}
      {locked && size >= 32 && (
        <span className="badge-lock">
          <Lock size={Math.round(size * 0.26)} />
        </span>
      )}
    </span>
  );
}

/** Prévia de uma insígnia criada que ainda não existe (catálogo de ícones do painel). */
export function BadgePreview({ symbol, colors, size = 64 }: { symbol: string; colors: [string, string]; size?: number }) {
  return <CustomBadgeIcon id="c_previa" icon={{ glyph: null, colors, image: null, symbol }} size={size} />;
}

function BuiltinBadgeIcon({ id, tier, size, locked }: { id: BadgeId; tier: number; size: number; locked?: boolean }) {
  const key = eventKey(id);
  // A primeira edição de uma data (Primeiro Natal, Primeira Virada, 1 Ano) tem aro dourado.
  const first = useBadgeCatalog((c) => !!key && !!c?.badges.find((b) => b.id === id)?.event?.first);
  const Glyph = (key ? EVENTS[key]?.glyph : GLYPHS[id]) ?? Award;
  const [c1, c2] = colorsOf(id, tier);
  const shape = key ? 'event' : id in SPECIAL_COLORS ? 'special' : 'tiered';
  // Cada insígnia tem o seu estilo artístico (badgeArt/); o hexágono com símbolo fica para o que ainda não tiver arte.
  const TierArt = !key ? TIER_ART[id] : undefined;
  const Art = key ? EVENT_ART[key] : SPECIAL_ART[id];
  if (TierArt || Art) {
    const t = Math.min(Math.max(tier, 1), 8);
    return (
      <span
        className={cls('badge-icon art', shape, key ? `badge-ev-${key}` : `badge-${id}`, shape === 'tiered' && `tier-${tier}`, first && 'first', locked && 'locked')}
        style={{ width: size, height: size, '--badge-c1': c1, '--badge-c2': c2 } as CSSProperties}
        aria-hidden
      >
        {TierArt ? <TierArt tier={t} size={size} c1={c1} c2={c2} /> : Art && <Art size={size} />}
        {locked && size >= 32 && (
          <span className="badge-lock">
            <Lock size={Math.round(size * 0.26)} />
          </span>
        )}
      </span>
    );
  }
  return (
    <span
      className={cls('badge-icon', shape, key ? `badge-ev-${key}` : `badge-${id}`, shape === 'tiered' && `tier-${tier}`, first && 'first', locked && 'locked')}
      style={{ width: size, height: size, '--badge-c1': c1, '--badge-c2': c2 } as CSSProperties}
      aria-hidden
    >
      <Glyph size={Math.round(size * (key ? 0.46 : 0.5))} strokeWidth={2.4} />
      {locked && size >= 32 && (
        <span className="badge-lock">
          <Lock size={Math.round(size * 0.26)} />
        </span>
      )}
    </span>
  );
}

/** Fileira de insígnias do cartão de perfil: cada uma abre a janela com os detalhes. */
export function BadgeRow({ badges, userId, back }: { badges: UserBadge[]; userId: string; back?: ModalState }) {
  const catalog = useBadgeCatalog();
  useEffect(() => ensureBadgeCatalog(), []);
  const shown = badges.filter((b) => !b.hidden);
  if (!shown.length) return null;
  return (
    <div className="badge-row" role="list" aria-label="Insígnias">
      {shown.map((b) => {
        const label = badgeLabel(catalog, b);
        return (
          <button
            key={b.id}
            type="button"
            role="listitem"
            className="badge-row-item"
            title={label}
            aria-label={label || 'Insígnia'}
            onClick={() => openModal({ type: 'badges', userId, badge: b.id, back })}
          >
            <BadgeIcon id={b.id} tier={b.tier} size={24} />
          </button>
        );
      })}
    </div>
  );
}

const date = (at: number) => new Date(at).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' });
/** Data e hora do período de resgate, no horário de Brasília (o servidor conta nele). */
const claimDate = (at: number) =>
  new Date(at).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' });
/** O fim é exclusivo: mostra o último minuto que ainda vale. */
const claimText = (c: { start: number; end: number }) => `Resgate de ${claimDate(c.start)} a ${claimDate(c.end - 60_000)}`;

/** Relógio das datas que anda sozinho (a tela de "termina em…" se atualiza). */
function useEventNow(every = 30_000) {
  const [now, setNow] = useState(eventClock);
  useEffect(() => {
    const t = window.setInterval(() => setNow(eventClock()), every);
    return () => window.clearInterval(t);
  }, [every]);
  return now;
}

/** Linha das listas de datas: medalha, nome e uma linha de detalhe. */
function EventItem({ def, active, locked, sub, live, onSelect }: { def: BadgeDef; active: boolean; locked: boolean; sub: string; live?: boolean; onSelect: () => void }) {
  return (
    <li>
      <button type="button" className={cls('badges-list-item', active && 'active')} onClick={onSelect} aria-pressed={active}>
        <BadgeIcon id={def.id} tier={1} size={34} locked={locked} />
        <span className="badges-list-text">
          <span className="badges-list-name truncate">{def.name}</span>
          <span className="badges-list-sub">
            {live && <span className="badges-live-dot" aria-hidden />}
            {sub}
          </span>
        </span>
      </button>
    </li>
  );
}

/** Janela "Insígnias": as da pessoa à esquerda e os detalhes da escolhida à direita. */
export function BadgesModal({ userId, badge, back }: { userId: string; badge?: BadgeId; back?: ModalState }) {
  const me = useApp((s) => s.me);
  const isAdmin = useApp((s) => s.isAdmin);
  const isMe = me?.id === userId;
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [catalog, setCatalog] = useState<BadgeCatalog | null>(null);
  const [selected, setSelected] = useState<BadgeId | null>(badge ?? null);
  const [error, setError] = useState<string | null>(null);
  const now = useEventNow();

  async function reload() {
    try {
      const [p, c] = await Promise.all([loadProfile(userId, true), loadBadgeCatalog(true)]);
      setProfile(p);
      setCatalog(c);
      useBadgeCatalog.setState(c, true);
    } catch (err) {
      setError(errorMessage(err));
    }
  }
  useEffect(() => {
    void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  const owned = useMemo(() => new Map((profile?.badges ?? []).map((b) => [b.id, b])), [profile]);
  const events = useMemo(() => (catalog?.badges ?? []).filter((d) => d.kind === 'event'), [catalog]);
  // Só a própria pessoa vê o que está acontecendo e o que vem por aí.
  const live = isMe ? events.filter((d) => !owned.has(d.id) && eventPhase(d, now) === 'live') : [];
  const upcoming = isMe ? events.filter((d) => eventPhase(d, now) === 'soon').slice(0, 8) : [];
  const locked = useMemo(() => {
    if (!catalog) return [];
    // Para desbloquear: a própria pessoa vê tudo que falta; a administração vê o que pode dar.
    return catalog.badges.filter((d) => d.kind !== 'event' && !owned.has(d.id) && (isMe || (isAdmin && d.grantable)));
  }, [catalog, owned, isMe, isAdmin]);
  // Administração: datas que já começaram e a pessoa não tem (para quem ficou de fora por algum problema).
  const adminEvents = isAdmin ? events.filter((d) => d.grantable && !owned.has(d.id) && !live.includes(d)) : [];

  // Enquanto uma data de minutos acontece, o progresso se atualiza sozinho.
  const measuring = live.some((d) => d.event?.rule.kind !== 'online');
  useEffect(() => {
    if (!measuring) return;
    const t = window.setInterval(() => void reload(), 60_000);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [measuring, userId]);

  const current = selected ?? profile?.badges[0]?.id ?? live[0]?.id ?? locked[0]?.id ?? null;
  const currentDef = catalog && current ? badgeDef(catalog, current) : undefined;
  const name = profile?.user.displayName ?? '';
  const title = isMe ? 'Suas insígnias' : `Insígnias de ${name}`;

  return (
    <Modal title={title} hideTitle className="badges-modal" wide>
      <div className="badges-layout">
        <aside className="badges-side">
          {back && (
            <button type="button" className="link-btn badges-back" onClick={() => openModal(back)}>
              <ChevronLeft size={15} /> Voltar ao perfil
            </button>
          )}
          <p className="badges-heading" aria-hidden>
            {title}
          </p>
          <p className="dim small">
            {isMe ? 'Conquiste insígnias usando o Concord. As de nível sobem com o tempo.' : 'Clique numa insígnia para ver como ela foi conquistada.'}
          </p>
          {error && <div className="form-error">{error}</div>}
          {!profile || !catalog ? (
            <div className="center-row">
              <LoaderCircle size={20} className="spin dim" />
            </div>
          ) : (
            <>
              {profile.badges.length === 0 && <p className="dim small">{isMe ? 'Você ainda não tem insígnias.' : 'Nenhuma insígnia no perfil.'}</p>}
              <div className="badges-grid">
                {profile.badges.map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    className={cls('badges-cell', current === b.id && 'active', b.hidden && 'is-hidden')}
                    onClick={() => setSelected(b.id)}
                    title={badgeLabel(catalog, b) + (b.hidden ? ' (oculta no perfil)' : '')}
                    aria-pressed={current === b.id}
                  >
                    <BadgeIcon id={b.id} tier={b.tier} size={40} />
                    {b.hidden && <EyeOff size={12} className="badges-cell-hidden" />}
                  </button>
                ))}
              </div>
              {live.length > 0 && (
                <>
                  <h3 className="badges-subtitle">Acontecendo agora</h3>
                  <ul className="badges-list">
                    {live.map((d) => (
                      <EventItem
                        key={d.id}
                        def={d}
                        active={current === d.id}
                        locked={false}
                        live
                        sub={`Termina em ${spanText(d.event!.end - now)}`}
                        onSelect={() => setSelected(d.id)}
                      />
                    ))}
                  </ul>
                </>
              )}
              {locked.length > 0 && (
                <>
                  <h3 className="badges-subtitle">{isMe ? 'Para desbloquear' : 'Pode dar (administração)'}</h3>
                  <div className="badges-grid">
                    {locked.map((d) => (
                      <button
                        key={d.id}
                        type="button"
                        className={cls('badges-cell', current === d.id && 'active')}
                        onClick={() => setSelected(d.id)}
                        title={d.name}
                        aria-pressed={current === d.id}
                      >
                        <BadgeIcon id={d.id} tier={1} size={40} locked />
                      </button>
                    ))}
                  </div>
                </>
              )}
              {upcoming.length > 0 && (
                <>
                  <h3 className="badges-subtitle">Próximas datas</h3>
                  <ul className="badges-list">
                    {upcoming.map((d) => (
                      <EventItem key={d.id} def={d} active={current === d.id} locked sub={eventDateText(d.event!)} onSelect={() => setSelected(d.id)} />
                    ))}
                  </ul>
                </>
              )}
              {adminEvents.length > 0 && (
                <>
                  <h3 className="badges-subtitle">Datas (administração)</h3>
                  <ul className="badges-list">
                    {adminEvents.map((d) => (
                      <EventItem key={d.id} def={d} active={current === d.id} locked sub={eventDateText(d.event!)} onSelect={() => setSelected(d.id)} />
                    ))}
                  </ul>
                </>
              )}
            </>
          )}
        </aside>
        <section className="badges-detail">
          {profile && catalog && currentDef ? (
            <BadgeDetail
              key={currentDef.id}
              def={currentDef}
              catalog={catalog}
              badge={owned.get(currentDef.id) ?? null}
              progress={
                currentDef.kind === 'event'
                  ? profile.eventProgress?.[currentDef.id]
                  : profile.progress?.[currentDef.id as keyof NonNullable<UserProfile['progress']>]
              }
              profile={profile}
              isMe={isMe}
              isAdmin={isAdmin}
              userId={userId}
              now={now}
              onChanged={reload}
            />
          ) : (
            profile && catalog && <p className="dim">Nada para mostrar.</p>
          )}
        </section>
      </div>
    </Modal>
  );
}

/** Insígnia criada com período de resgate: começa em, aberto (termina em) ou acabou. */
function ClaimStatus({ claim, owned, now: tick }: { claim: { start: number; end: number }; owned: boolean; now: number }) {
  // O servidor conta no relógio de verdade (o `now` das datas só faz a tela se atualizar).
  void tick;
  const now = Date.now();
  if (owned) return null;
  if (now < claim.start) {
    return (
      <div className="badge-progress badge-event-status">
        <CalendarClock size={16} /> O resgate começa em <b>{spanText(claim.start - now)}</b>
      </div>
    );
  }
  if (now >= claim.end) return <div className="badge-progress badge-event-status dim">O período de resgate já acabou.</div>;
  return (
    <div className="badge-progress badge-event-status">
      <CalendarClock size={16} /> Resgate aberto: quem entra no Concord ganha. Termina em <b>{spanText(claim.end - now)}</b>
    </div>
  );
}

/** U10: situação da data na tela de detalhes (começa em, acontecendo com progresso, já passou). */
function EventStatus({ def, owned, progress, isMe, now }: { def: BadgeDef; owned: boolean; progress: number | undefined; isMe: boolean; now: number }) {
  const e = def.event!;
  const phase = eventPhase(def, now);
  if (owned) return null;
  if (phase === 'soon') {
    return (
      <div className="badge-progress badge-event-status">
        <CalendarClock size={16} /> Começa em <b>{spanText(e.start - now)}</b>
      </div>
    );
  }
  if (phase === 'over') {
    return <div className="badge-progress badge-event-status dim">Esta data já passou.</div>;
  }
  const rule = e.rule;
  const minutes = rule.kind === 'online' ? 0 : rule.minutes;
  const done = Math.floor((progress ?? 0) / 60_000);
  const pct = minutes > 0 ? Math.min(100, ((progress ?? 0) / (minutes * 60_000)) * 100) : 0;
  return (
    <div className="badge-progress">
      <div className="badge-progress-head">
        <span>
          <span className="badges-live-dot" aria-hidden /> Acontecendo agora · termina em <b>{spanText(e.end - now)}</b>
        </span>
      </div>
      {isMe && minutes > 0 && (
        <>
          <div className="badge-progress-head">
            <span>{ruleText(def)}</span>
            <span className="dim">
              {Math.min(done, minutes)} de {minutes} min
            </span>
          </div>
          <div className="badge-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.floor(pct)}>
            <span style={{ width: `${pct}%`, background: colorsOf(def.id, 1)[0] }} />
          </div>
        </>
      )}
      {isMe && minutes === 0 && <div className="dim small">{ruleText(def)} para ganhar.</div>}
    </div>
  );
}

function BadgeDetail({
  def,
  catalog,
  badge,
  progress,
  profile,
  isMe,
  isAdmin,
  userId,
  now,
  onChanged,
}: {
  def: BadgeDef;
  catalog: BadgeCatalog;
  badge: UserBadge | null;
  progress: number | undefined;
  profile: UserProfile;
  isMe: boolean;
  isAdmin: boolean;
  userId: string;
  now: number;
  onChanged: () => Promise<void>;
}) {
  const tier = badge?.tier ?? 0;
  const value = badge?.value ?? progress ?? 0;
  const tiered = def.kind === 'tiered';
  const isEvent = def.kind === 'event';
  const thresholds = def.thresholds ?? [];
  const next = tiered && tier < thresholds.length ? thresholds[tier] : null;
  const prev = tiered && tier > 0 ? thresholds[tier - 1] : 0;
  const pct = next === null ? 100 : Math.max(0, Math.min(100, ((value - prev) / (next - prev)) * 100));
  const holders = catalog.holders[def.id] ?? 0;
  const byGame = def.id === 'wins' || def.id === 'losses' ? (badge?.byGame ?? profile.progressByGame?.[def.id]) : undefined;
  const byGameItems = byGame
    ? RESULT_GAMES.flatMap(([key, label]) => {
        const count = byGame[key];
        return count && count > 0 ? [[key, label, count] as const] : [];
      })
    : [];
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState(badge?.note ?? '');
  // Data acontecendo agora: a medalha aparece colorida (dá para ganhar), sem cadeado.
  const lockedHero = !badge && !(isEvent && eventPhase(def, now) === 'live');

  async function run(fn: () => Promise<unknown>, done?: string) {
    setBusy(true);
    try {
      await fn();
      forgetProfile(userId);
      await onChanged();
      if (done) toast(done);
    } catch (err) {
      toast(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const hidden = profile.style.hiddenBadges.includes(def.id);
  const toggleHidden = () =>
    run(
      () =>
        saveProfileStyle({
          ...profile.style,
          hiddenBadges: hidden ? profile.style.hiddenBadges.filter((x) => x !== def.id) : [...profile.style.hiddenBadges, def.id],
        }),
      hidden ? 'A insígnia voltou a aparecer no seu perfil.' : 'A insígnia não aparece mais no seu perfil.',
    );

  return (
    <div className={cls('badge-detail', `badge-detail-${def.id}`)}>
      <div className="badge-hero" style={{ '--badge-glow': colorsOf(def.id, Math.max(tier, 1))[0] } as CSSProperties}>
        <BadgeIcon id={def.id} tier={Math.max(tier, 1)} size={104} locked={lockedHero} />
      </div>
      <div className="badge-kicker">{def.description}</div>
      <h3 className="badge-title">{tiered ? (badge ? tierName(catalog, def, tier) : def.name) : def.name}</h3>
      {tiered && badge && <div className="badge-sub">{def.name}</div>}
      {isEvent && def.event?.first && <div className="badge-first">Primeira edição</div>}
      <div className="badge-facts">
        {tiered && (badge || isMe) && <span>{formatBadgeValue(def, value)}</span>}
        {isEvent && <span>{eventDateText(def.event!)}</span>}
        {def.claim && <span>{claimText(def.claim)}</span>}
        {badge && <span>Desde {date(badge.grantedAt)}</span>}
        <span className={cls('badge-rarity', holders <= 3 && 'rare')}>
          {holders === 0 ? 'Ninguém tem ainda' : holders === 1 ? '1 pessoa tem' : `${holders.toLocaleString('pt-BR')} pessoas têm`}
        </span>
      </div>

      {byGameItems.length > 0 && (
        <div className="badge-by-game">
          {byGameItems.map(([key, label, count]) => (
            <span key={key}>
              {label} <b>{count.toLocaleString('pt-BR')}</b>
            </span>
          ))}
        </div>
      )}

      {def.id === 'honor' && badge && (badge.note || badge.grantedBy) && (
        <blockquote className="badge-note">
          {badge.note && <p>“{badge.note}”</p>}
          {badge.grantedBy && <footer>— {badge.grantedBy}</footer>}
        </blockquote>
      )}

      {isEvent && (isMe || isAdmin) && <EventStatus def={def} owned={!!badge} progress={progress} isMe={isMe} now={now} />}
      {def.claim && <ClaimStatus claim={def.claim} owned={!!badge} now={now} />}

      {tiered && (badge || isMe) && (
        <div className="badge-progress">
          {next !== null ? (
            <>
              <div className="badge-progress-head">
                <span>
                  Faltam <b>{formatBadgeValue(def, next - value)}</b> para {tierName(catalog, def, tier + 1)}
                </span>
                <span className="dim">{Math.floor(pct)}%</span>
              </div>
              <div className="badge-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.floor(pct)}>
                <span style={{ width: `${pct}%`, background: colorsOf(def.id, tier + 1)[0] }} />
              </div>
            </>
          ) : (
            <div className="badge-max">
              <Check size={15} /> Nível máximo alcançado
            </div>
          )}
        </div>
      )}

      <p className="badge-how">{def.how}</p>
      {def.icon?.credit && <p className="badge-credit">Ícone: {def.icon.credit}</p>}

      {tiered && (
        <ol className="badge-ladder">
          {thresholds.map((t, i) => {
            const reached = tier >= i + 1;
            return (
              <li key={i} className={cls(reached && 'reached', tier === i + 1 && 'current')}>
                <BadgeIcon id={def.id} tier={i + 1} size={30} locked={!reached} />
                <span className="badge-ladder-name">{catalog.tiers[i]}</span>
                <span className="badge-ladder-req">{formatBadgeValue(def, t, { short: true })}</span>
              </li>
            );
          })}
        </ol>
      )}

      {isMe && badge && (
        <button type="button" className="btn ghost sm badge-visibility" disabled={busy} onClick={() => void toggleHidden()}>
          {hidden ? <Eye size={15} /> : <EyeOff size={15} />} {hidden ? 'Mostrar no meu perfil' : 'Ocultar do meu perfil'}
        </button>
      )}

      {isAdmin && def.grantable && (
        <div className="badge-admin">
          <div className="badge-admin-title">Administração</div>
          {def.id === 'honor' && (
            <input
              value={note}
              maxLength={120}
              placeholder="Recado (opcional): por que esta pessoa merece"
              aria-label="Recado da Honraria"
              onChange={(e) => setNote(e.target.value)}
              disabled={busy}
            />
          )}
          <div className="badge-admin-actions">
            {badge ? (
              <>
                {def.id === 'honor' && (
                  <button
                    type="button"
                    className="btn ghost sm"
                    disabled={busy || note.trim() === (badge.note ?? '')}
                    onClick={() => void run(() => grantBadge(userId, def.id, note.trim() || null), 'Recado atualizado.')}
                  >
                    Salvar recado
                  </button>
                )}
                <button
                  type="button"
                  className="btn ghost sm danger-text"
                  disabled={busy}
                  onClick={() => void run(() => revokeBadge(userId, def.id), `${def.name} retirada.`)}
                >
                  <X size={15} /> Tirar {def.name}
                </button>
              </>
            ) : (
              <button
                type="button"
                className="btn primary sm"
                disabled={busy}
                onClick={() => void run(() => grantBadge(userId, def.id, note.trim() || null), `${def.name} dada a ${profile.user.displayName}.`)}
              >
                {busy && <LoaderCircle size={15} className="spin" />}
                Dar {def.name}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * U10: quando começa uma data que pede mais do que entrar (chamada, chamada a dois, jogo), avisa
 * uma vez neste computador. Confere a cada minuto, então pega também a data que começa com o
 * app aberto (a Ceia na Call às 22h, por exemplo).
 */
function useEventHints(userId: string | undefined) {
  useEffect(() => {
    if (!userId) return;
    let stop = false;
    async function check() {
      const c = await loadBadgeCatalog().catch(() => null);
      if (!c || stop) return;
      useBadgeCatalog.setState(c, true);
      const now = eventClock();
      const candidates = c.badges.filter((d) => d.event && d.event.rule.kind !== 'online' && eventPhase(d, now) === 'live' && !wasHinted(d.id));
      if (!candidates.length) return;
      const p = await loadProfile(userId!).catch(() => null);
      if (!p || stop) return;
      for (const d of candidates) if (!p.badges.some((b) => b.id === d.id)) pushEventHint(d.id);
    }
    void check();
    const t = window.setInterval(() => void check(), 60_000);
    return () => {
      stop = true;
      window.clearInterval(t);
    };
  }, [userId]);
}

/** Aviso "Insígnia nova!" (ou "Data comemorativa!") no canto da tela, um por vez. */
export function BadgeNoticeHost() {
  const notices = useBadgeNotices();
  const catalog = useBadgeCatalog();
  const me = useApp((s) => s.me);
  useEventHints(me?.id);
  const n = notices[0];
  const icon = useRef<HTMLDivElement>(null);
  const earned = n && !n.hint ? n.key : undefined;
  // Ganhou: a insígnia gira e o confete sai dela.
  useEffect(() => {
    const r = earned === undefined ? undefined : icon.current?.getBoundingClientRect();
    if (r) confetti(r.left + r.width / 2, r.top + r.height / 2, { count: 90, aim: -105, spread: 110, wait: 0.45 });
  }, [earned]);
  useEffect(() => {
    if (!n) return;
    const t = window.setTimeout(() => dismissBadgeNotice(n.key), n.hint ? 14_000 : 9000);
    return () => window.clearTimeout(t);
  }, [n]);
  if (!n || !me) return null;
  const def = badgeDef(catalog, n.badge);
  const tiered = def?.kind === 'tiered';
  const end = def?.event?.end;
  const leveled = tiered && !n.hint && n.tier > 1;
  return (
    <div className={cls('badge-notice', n.hint && 'hint')} role="status" key={n.key}>
      <div className="badge-notice-icon" ref={icon}>
        {/* Subiu de nível: a moeda começa mostrando o nível de antes e para no novo. */}
        <div className={cls('badge-coin', leveled && 'two-sided')}>
          {leveled && (
            <span className="badge-before" aria-hidden>
              <BadgeIcon id={n.badge} tier={n.tier - 1} size={52} />
            </span>
          )}
          <BadgeIcon id={n.badge} tier={n.tier} size={52} />
        </div>
      </div>
      <div className="badge-notice-text">
        <span className="badge-notice-kicker">{n.hint ? 'Data comemorativa!' : leveled ? 'Subiu de nível!' : 'Insígnia nova!'}</span>
        <strong>{def ? (tiered ? `${def.name} · ${tierName(catalog, def, n.tier)}` : def.name) : 'Insígnia'}</strong>
        {n.hint && def && (
          <span className="badge-notice-sub">
            {ruleText(def)} para ganhar{end ? ` (termina em ${spanText(end - eventClock())})` : ''}.
          </span>
        )}
        <button
          type="button"
          className="link-btn"
          onClick={() => {
            dismissBadgeNotice(n.key);
            openModal({ type: 'badges', userId: me.id, badge: n.badge });
          }}
        >
          Ver insígnia
        </button>
      </div>
      <button type="button" className="icon-btn" aria-label="Fechar aviso" onClick={() => dismissBadgeNotice(n.key)}>
        <X size={16} />
      </button>
    </div>
  );
}
