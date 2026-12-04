/**
 * U8: insígnias. O ícone (moldura com a cor do nível e o símbolo da insígnia), a fileira do
 * cartão de perfil, a janela com os detalhes e o aviso de insígnia nova.
 */
import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { Award, Check, ChevronLeft, Eye, EyeOff, FlaskConical, Gamepad2, Headphones, LoaderCircle, Lock, Sparkles, Sprout, Wifi, X } from 'lucide-react';
import {
  badgeDef,
  dismissBadgeNotice,
  ensureBadgeCatalog,
  formatBadgeValue,
  grantBadge,
  loadBadgeCatalog,
  revokeBadge,
  tierName,
  useBadgeCatalog,
  useBadgeNotices,
  badgeLabel,
} from '../badges';
import { forgetProfile, loadProfile, saveProfileStyle } from '../actions';
import { openModal, toast, useApp, type ModalState } from '../state';
import type { BadgeCatalog, BadgeDef, BadgeId, UserBadge, UserProfile } from '../types';
import { cls, errorMessage } from '../util';
import { Modal } from './Modals';

const GLYPHS: Record<BadgeId, typeof Award> = {
  games: Gamepad2,
  online: Wifi,
  voice: Headphones,
  age: Sprout,
  beta: FlaskConical,
  honor: Award,
  star: Sparkles,
};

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

const SPECIAL_COLORS: Partial<Record<BadgeId, [string, string]>> = {
  beta: ['#86f5bb', '#13764b'],
  honor: ['#ffe38a', '#c4472f'],
  star: ['#c4d0ff', '#2b1d6b'],
};

function colorsOf(id: BadgeId, tier: number): [string, string] {
  return SPECIAL_COLORS[id] ?? TIER_COLORS[Math.min(Math.max(tier, 1), 8) - 1];
}

export function BadgeIcon({ id, tier, size = 22, locked }: { id: BadgeId; tier: number; size?: number; locked?: boolean }) {
  const Glyph = GLYPHS[id] ?? Award;
  const [c1, c2] = colorsOf(id, tier);
  const special = id in SPECIAL_COLORS;
  return (
    <span
      className={cls('badge-icon', special ? 'special' : 'tiered', `badge-${id}`, !special && `tier-${tier}`, locked && 'locked')}
      style={{ width: size, height: size, '--badge-c1': c1, '--badge-c2': c2 } as CSSProperties}
      aria-hidden
    >
      <Glyph size={Math.round(size * 0.5)} strokeWidth={2.4} />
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

/** Janela "Insígnias": as da pessoa à esquerda e os detalhes da escolhida à direita. */
export function BadgesModal({ userId, badge, back }: { userId: string; badge?: BadgeId; back?: ModalState }) {
  const me = useApp((s) => s.me);
  const isAdmin = useApp((s) => s.isAdmin);
  const isMe = me?.id === userId;
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [catalog, setCatalog] = useState<BadgeCatalog | null>(null);
  const [selected, setSelected] = useState<BadgeId | null>(badge ?? null);
  const [error, setError] = useState<string | null>(null);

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
  const locked = useMemo(() => {
    if (!catalog) return [];
    // Para desbloquear: a própria pessoa vê tudo que falta; a administração vê o que pode dar.
    return catalog.badges.filter((d) => !owned.has(d.id) && (isMe || (isAdmin && d.grantable)));
  }, [catalog, owned, isMe, isAdmin]);

  const current = selected ?? profile?.badges[0]?.id ?? locked[0]?.id ?? null;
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
            </>
          )}
        </aside>
        <section className="badges-detail">
          {profile && catalog && current ? (
            <BadgeDetail
              key={current}
              def={badgeDef(catalog, current)!}
              catalog={catalog}
              badge={owned.get(current) ?? null}
              progress={profile.progress?.[current as keyof NonNullable<UserProfile['progress']>]}
              profile={profile}
              isMe={isMe}
              isAdmin={isAdmin}
              userId={userId}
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

function BadgeDetail({
  def,
  catalog,
  badge,
  progress,
  profile,
  isMe,
  isAdmin,
  userId,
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
  onChanged: () => Promise<void>;
}) {
  const tier = badge?.tier ?? 0;
  const value = badge?.value ?? progress ?? 0;
  const tiered = def.kind === 'tiered';
  const thresholds = def.thresholds ?? [];
  const next = tiered && tier < thresholds.length ? thresholds[tier] : null;
  const prev = tiered && tier > 0 ? thresholds[tier - 1] : 0;
  const pct = next === null ? 100 : Math.max(0, Math.min(100, ((value - prev) / (next - prev)) * 100));
  const holders = catalog.holders[def.id] ?? 0;
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState(badge?.note ?? '');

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
        <BadgeIcon id={def.id} tier={Math.max(tier, 1)} size={104} locked={!badge} />
      </div>
      <div className="badge-kicker">{def.description}</div>
      <h3 className="badge-title">{tiered ? (badge ? tierName(catalog, def, tier) : def.name) : def.name}</h3>
      {tiered && badge && <div className="badge-sub">{def.name}</div>}
      <div className="badge-facts">
        {tiered && (badge || isMe) && <span>{formatBadgeValue(def, value)}</span>}
        {badge && <span>Desde {date(badge.grantedAt)}</span>}
        <span className={cls('badge-rarity', holders <= 3 && 'rare')}>
          {holders === 0 ? 'Ninguém tem ainda' : holders === 1 ? '1 pessoa tem' : `${holders.toLocaleString('pt-BR')} pessoas têm`}
        </span>
      </div>

      {def.id === 'honor' && badge && (badge.note || badge.grantedBy) && (
        <blockquote className="badge-note">
          {badge.note && <p>“{badge.note}”</p>}
          {badge.grantedBy && <footer>— {badge.grantedBy}</footer>}
        </blockquote>
      )}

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

/** Aviso "Insígnia nova!" no canto da tela (um por vez). */
export function BadgeNoticeHost() {
  const notices = useBadgeNotices();
  const catalog = useBadgeCatalog();
  const me = useApp((s) => s.me);
  const n = notices[0];
  useEffect(() => {
    if (!n) return;
    const t = window.setTimeout(() => dismissBadgeNotice(n.key), 9000);
    return () => window.clearTimeout(t);
  }, [n]);
  if (!n || !me) return null;
  const def = badgeDef(catalog, n.badge);
  const tiered = def?.kind === 'tiered';
  return (
    <div className="badge-notice" role="status" key={n.key}>
      <div className="badge-notice-icon">
        <BadgeIcon id={n.badge} tier={n.tier} size={52} />
      </div>
      <div className="badge-notice-text">
        <span className="badge-notice-kicker">{tiered && n.tier > 1 ? 'Subiu de nível!' : 'Insígnia nova!'}</span>
        <strong>{def ? (tiered ? `${def.name} · ${tierName(catalog, def, n.tier)}` : def.name) : 'Insígnia'}</strong>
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
