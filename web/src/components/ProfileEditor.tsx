/**
 * U9: "Meu perfil" — personalizar o perfil com prévia ao vivo. À esquerda as opções (foto e
 * decoração, nome e estilo do nome, banner, tema, efeito, pronomes, sobre mim e insígnias); à
 * direita o cartão como os outros vão ver. A personalização salva sozinha logo depois de mudar.
 */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Check, Eye, EyeOff, ImagePlus, KeyRound, LoaderCircle, LogOut, Medal, Trash } from 'lucide-react';
import {
  loadProfile,
  logout,
  removeAvatar,
  removeBanner,
  saveProfileDetails,
  saveProfileStyle,
  updateProfile,
  uploadAvatar,
  uploadBanner,
} from '../actions';
import { badgeLabel, ensureBadgeCatalog, useBadgeCatalog } from '../badges';
import { pickImageFile } from '../image';
import { fontFamilyOf, itemsOf, loadProfileItems, useProfileItems } from '../profileItems';
import { closeModal, openModal, toast, useApp } from '../state';
import type { ProfileStyle, User, UserProfile } from '../types';
import { cls, errorMessage } from '../util';
import { Avatar } from './Avatar';
import { BadgeIcon, BadgeRow } from './Badges';
import { Modal } from './Modals';
import {
  DECORATIONS,
  DecoratedAvatar,
  EFFECTS,
  EMPTY_STYLE,
  NAME_FONTS,
  NAME_GRADIENTS,
  ProfileEffect,
  StyledName,
  THEME_PRESETS,
  themeProps,
} from './ProfileCard';

const BANNER_COLORS = ['#5865f2', '#3ba55d', '#faa61a', '#ed4245', '#eb459e', '#9b59b6', '#1abc9c', '#2c2f33'];

const sameColor = (a: { from: string; to: string | null } | null, b: { from: string; to: string | null } | null) =>
  a?.from === b?.from && (a?.to ?? null) === (b?.to ?? null);

export function ProfileModal() {
  const me = useApp((s) => s.me)!;
  // Itens cadastrados pelo superadmin (aparecem depois dos que vêm no app).
  const catalog = useProfileItems((s) => s.items);
  useEffect(() => void loadProfileItems(), []);
  const customDecos = itemsOf(catalog, 'decoration');
  const customFonts = itemsOf(catalog, 'font');
  const customEffects = itemsOf(catalog, 'effect');
  const customThemes = itemsOf(catalog, 'theme');
  const customGradients = itemsOf(catalog, 'gradient');
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [style, setStyle] = useState<ProfileStyle>(EMPTY_STYLE);
  const [name, setName] = useState(me.displayName);
  const [bio, setBio] = useState('');
  const [pronouns, setPronouns] = useState('');
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState<'idle' | 'saving' | 'saved'>('idle');
  const pending = useRef<ProfileStyle | null>(null);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    ensureBadgeCatalog();
    loadProfile(me.id, true).then(
      (p) => {
        setProfile(p);
        setStyle(p.style ?? EMPTY_STYLE);
        setBio(p.bio);
        setPronouns(p.pronouns);
      },
      (err) => toast(errorMessage(err)),
    );
  }, [me.id]);

  // Salva a personalização um instante depois da última mudança (e ao fechar, se faltou).
  const flush = () => {
    window.clearTimeout(timer.current);
    const next = pending.current;
    if (!next) return;
    pending.current = null;
    setSaving('saving');
    saveProfileStyle(next).then(
      () => setSaving(pending.current ? 'saving' : 'saved'),
      (err) => {
        setSaving('idle');
        toast(errorMessage(err));
      },
    );
  };
  useEffect(() => () => flush(), []); // eslint-disable-line react-hooks/exhaustive-deps

  function changeStyle(patch: Partial<ProfileStyle>) {
    const next = { ...style, ...patch };
    setStyle(next);
    pending.current = next;
    setSaving('saving');
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(flush, 500);
  }

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    try {
      await fn();
      const p = await loadProfile(me.id, true);
      setProfile((cur) => (cur ? { ...p, style: cur.style } : p));
    } catch (err) {
      toast(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const nameChanged = name.trim() !== me.displayName && !!name.trim();

  return (
    <Modal title="Meu perfil" hideTitle className="profile-editor">
      <header className="pe-head">
        <h2>Personalizar perfil</h2>
        <span className={cls('pe-saving', saving)} aria-live="polite">
          {saving === 'saving' ? (
            <>
              <LoaderCircle size={13} className="spin" /> Salvando…
            </>
          ) : saving === 'saved' ? (
            <>
              <Check size={13} /> Salvo
            </>
          ) : null}
        </span>
      </header>
      <div className="pe-layout">
        <div className="pe-form">
          {!profile ? (
            <div className="center-row">
              <LoaderCircle size={22} className="spin dim" />
            </div>
          ) : (
            <>
              <Section title="Foto e decoração" hint="A decoração é uma moldura animada em volta da sua foto no perfil.">
                <div className="pe-photo">
                  <Avatar user={me} size={64} />
                  <div className="pe-photo-actions">
                    <button
                      type="button"
                      className="btn primary sm"
                      disabled={busy}
                      onClick={() => void pickImageFile().then((file) => file && run(() => uploadAvatar(file)))}
                    >
                      <ImagePlus size={15} /> {me.avatarUrl ? 'Trocar foto' : 'Enviar foto'}
                    </button>
                    {me.avatarUrl && (
                      <button type="button" className="btn ghost sm" disabled={busy} onClick={() => void run(removeAvatar)}>
                        <Trash size={15} /> Remover
                      </button>
                    )}
                    <small className="field-note">PNG, JPG, WEBP ou GIF animado (até 8 MB).</small>
                  </div>
                </div>
                <div className="pe-tiles" role="radiogroup" aria-label="Decoração da foto">
                  <Tile active={!style.decoration} label="Nenhuma" onClick={() => changeStyle({ decoration: null })}>
                    <Avatar user={me} size={40} />
                  </Tile>
                  {DECORATIONS.map((d) => (
                    <Tile key={d.id} active={style.decoration === d.id} label={d.label} onClick={() => changeStyle({ decoration: d.id })}>
                      <DecoratedAvatar user={me} size={40} decoration={d.id} />
                    </Tile>
                  ))}
                  {customDecos.map((d) => (
                    <Tile key={d.id} active={style.decoration === `c:${d.id}`} label={d.label} onClick={() => changeStyle({ decoration: `c:${d.id}` })}>
                      <DecoratedAvatar user={me} size={40} decoration={`c:${d.id}`} />
                    </Tile>
                  ))}
                </div>
              </Section>

              <Section title="Nome de exibição">
                <form
                  className="pe-row"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (nameChanged) void run(() => updateProfile(name.trim())).then(() => toast('Nome salvo.'));
                  }}
                >
                  <input className="pe-input" value={name} onChange={(e) => setName(e.target.value)} maxLength={32} required aria-label="Nome de exibição" />
                  <button className="btn primary sm" disabled={busy || !nameChanged}>
                    Salvar nome
                  </button>
                </form>
                <small className="field-note">Usuário de login: @{me.username}</small>
                <div className="pe-sub">Fonte do nome</div>
                <div className="pe-chips" role="radiogroup" aria-label="Fonte do nome">
                  {NAME_FONTS.map((f) => (
                    <button
                      key={f.id ?? 'padrao'}
                      type="button"
                      role="radio"
                      aria-checked={(style.nameFont ?? null) === f.id}
                      className={cls('pe-chip', (style.nameFont ?? null) === f.id && 'active')}
                      style={f.family ? { fontFamily: f.family } : undefined}
                      onClick={() => changeStyle({ nameFont: f.id })}
                    >
                      {f.label}
                    </button>
                  ))}
                  {customFonts.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      role="radio"
                      aria-checked={style.nameFont === `c:${f.id}`}
                      className={cls('pe-chip', style.nameFont === `c:${f.id}` && 'active')}
                      style={{ fontFamily: fontFamilyOf(f.id) }}
                      onClick={() => changeStyle({ nameFont: `c:${f.id}` })}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
                <div className="pe-sub">Cor do nome</div>
                <div className="pe-swatches">
                  <button
                    type="button"
                    className={cls('pe-swatch none', !style.nameColor && 'active')}
                    onClick={() => changeStyle({ nameColor: null })}
                    aria-label="Cor padrão"
                    title="Cor padrão"
                  >
                    Aa
                  </button>
                  {NAME_GRADIENTS.map((g) => (
                    <button
                      key={g.from + g.to}
                      type="button"
                      className={cls('pe-swatch', sameColor(style.nameColor, g) && 'active')}
                      style={{ background: `linear-gradient(90deg, ${g.from}, ${g.to})` }}
                      onClick={() => changeStyle({ nameColor: g })}
                      aria-label={`Degradê de ${g.from} para ${g.to}`}
                    />
                  ))}
                  {customGradients.map((it) => {
                    const g = { from: String(it.data.from), to: String(it.data.to) };
                    return (
                      <button
                        key={it.id}
                        type="button"
                        className={cls('pe-swatch', sameColor(style.nameColor, g) && 'active')}
                        style={{ background: `linear-gradient(90deg, ${g.from}, ${g.to})` }}
                        onClick={() => changeStyle({ nameColor: g })}
                        aria-label={it.label}
                        title={it.label}
                      />
                    );
                  })}
                </div>
                <div className="pe-colors">
                  <ColorField
                    label="Cor"
                    value={style.nameColor?.from ?? '#ffffff'}
                    onChange={(from) => changeStyle({ nameColor: { from, to: style.nameColor?.to ?? null } })}
                  />
                  <label className="pe-check">
                    <input
                      type="checkbox"
                      checked={!!style.nameColor?.to}
                      onChange={(e) =>
                        changeStyle({
                          nameColor: { from: style.nameColor?.from ?? '#ffffff', to: e.target.checked ? (style.nameColor?.to ?? '#10b4af') : null },
                        })
                      }
                    />
                    Degradê
                  </label>
                  {style.nameColor?.to && (
                    <ColorField label="Até" value={style.nameColor.to} onChange={(to) => changeStyle({ nameColor: { from: style.nameColor!.from, to } })} />
                  )}
                </div>
              </Section>

              <Section title="Banner">
                <div className="banner-controls">
                  {BANNER_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      className={cls('color-dot', !profile.bannerUrl && profile.bannerColor === c && 'on')}
                      style={{ background: c }}
                      aria-label={`Banner na cor ${c}`}
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          if (profile.bannerUrl) await removeBanner();
                          await saveProfileDetails({ bannerColor: c });
                        })
                      }
                    />
                  ))}
                  <button type="button" className="btn ghost sm" disabled={busy} onClick={() => void pickImageFile().then((file) => file && run(() => uploadBanner(file)))}>
                    <ImagePlus size={14} /> Imagem
                  </button>
                  {(profile.bannerUrl || profile.bannerColor) && (
                    <button
                      type="button"
                      className="btn ghost sm"
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          if (profile.bannerUrl) await removeBanner();
                          await saveProfileDetails({ bannerColor: null });
                        })
                      }
                    >
                      <Trash size={14} /> Tirar
                    </button>
                  )}
                </div>
                <small className="field-note">A imagem é recortada em 680×240; GIF animado continua animado (até 8 MB). Sem banner, ele usa a cor de cima do tema.</small>
              </Section>

              <Section title="Tema do perfil" hint="Duas cores que pintam o seu cartão de cima a baixo.">
                <div className="pe-swatches">
                  <button
                    type="button"
                    className={cls('pe-swatch none', !style.theme && 'active')}
                    onClick={() => changeStyle({ theme: null })}
                    aria-label="Sem tema"
                    title="Sem tema"
                  >
                    ∅
                  </button>
                  {THEME_PRESETS.map((t) => (
                    <button
                      key={t.label}
                      type="button"
                      className={cls('pe-swatch tall', style.theme?.primary === t.primary && style.theme?.accent === t.accent && 'active')}
                      style={{ background: `linear-gradient(180deg, ${t.primary}, ${t.accent})` }}
                      onClick={() => changeStyle({ theme: { primary: t.primary, accent: t.accent } })}
                      aria-label={`Tema ${t.label}`}
                      title={t.label}
                    />
                  ))}
                  {customThemes.map((it) => {
                    const t = { primary: String(it.data.primary), accent: String(it.data.accent) };
                    return (
                      <button
                        key={it.id}
                        type="button"
                        className={cls('pe-swatch tall', style.theme?.primary === t.primary && style.theme?.accent === t.accent && 'active')}
                        style={{ background: `linear-gradient(180deg, ${t.primary}, ${t.accent})` }}
                        onClick={() => changeStyle({ theme: t })}
                        aria-label={`Tema ${it.label}`}
                        title={it.label}
                      />
                    );
                  })}
                </div>
                <div className="pe-colors">
                  <ColorField
                    label="Em cima"
                    value={style.theme?.primary ?? '#1d6f6c'}
                    onChange={(primary) => changeStyle({ theme: { primary, accent: style.theme?.accent ?? '#0f2a33' } })}
                  />
                  <ColorField
                    label="Embaixo"
                    value={style.theme?.accent ?? '#0f2a33'}
                    onChange={(accent) => changeStyle({ theme: { primary: style.theme?.primary ?? '#1d6f6c', accent } })}
                  />
                </div>
              </Section>

              <Section title="Efeito do perfil" hint="Uma animação leve por cima do cartão. Quem pede menos movimento no sistema vê parado.">
                <div className="pe-tiles" role="radiogroup" aria-label="Efeito do perfil">
                  <Tile active={!style.effect} label="Nenhum" onClick={() => changeStyle({ effect: null })}>
                    <span className="pe-effect-box" style={effectBox(style)} />
                  </Tile>
                  {EFFECTS.map((e) => (
                    <Tile key={e.id} active={style.effect === e.id} label={e.label} onClick={() => changeStyle({ effect: e.id })}>
                      <span className="pe-effect-box" style={effectBox(style)}>
                        <ProfileEffect effect={e.id} />
                      </span>
                    </Tile>
                  ))}
                  {customEffects.map((e) => (
                    <Tile key={e.id} active={style.effect === `c:${e.id}`} label={e.label} onClick={() => changeStyle({ effect: `c:${e.id}` })}>
                      <span className="pe-effect-box" style={effectBox(style)}>
                        <ProfileEffect effect={`c:${e.id}`} />
                      </span>
                    </Tile>
                  ))}
                </div>
              </Section>

              <Section title="Sobre você">
                <label className="field">
                  <span>Pronomes</span>
                  <input
                    value={pronouns}
                    maxLength={40}
                    placeholder="ex.: ela/dela"
                    onChange={(e) => setPronouns(e.target.value)}
                    onBlur={() => pronouns.trim() !== profile.pronouns && void run(() => saveProfileDetails({ pronouns }))}
                  />
                </label>
                <label className="field">
                  <span>Sobre mim</span>
                  <textarea
                    className="pe-textarea"
                    value={bio}
                    maxLength={190}
                    rows={3}
                    placeholder="Conte um pouco sobre você"
                    onChange={(e) => setBio(e.target.value)}
                    onBlur={() => bio.trim() !== profile.bio && void run(() => saveProfileDetails({ bio }))}
                  />
                  <small className="field-note">{190 - bio.length} caracteres restantes · salva ao sair do campo</small>
                </label>
              </Section>

              <BadgesSection profile={profile} style={style} onToggle={(hiddenBadges) => changeStyle({ hiddenBadges })} />
            </>
          )}
        </div>

        <aside className="pe-preview" aria-label="Prévia do perfil">
          <div className="pe-preview-label">Prévia</div>
          {profile ? (
            <ProfilePreview me={me} profile={profile} style={style} name={name.trim() || me.displayName} bio={bio.trim()} pronouns={pronouns.trim()} />
          ) : (
            <div className="member-profile profile-preview loading" />
          )}
        </aside>
      </div>
      <div className="modal-actions pe-actions">
        <button type="button" className="btn ghost" onClick={() => openModal({ type: 'account' })}>
          <KeyRound size={16} /> Conta e segurança
        </button>
        <button type="button" className="btn ghost danger-text" onClick={() => logout()}>
          <LogOut size={16} /> Sair da conta
        </button>
        <div className="spacer" />
        <button type="button" className="btn primary" onClick={closeModal}>
          Pronto
        </button>
      </div>
    </Modal>
  );
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="pe-section">
      <h3>{title}</h3>
      {hint && <p className="pe-hint">{hint}</p>}
      {children}
    </section>
  );
}

function Tile({ active, label, onClick, children }: { active: boolean; label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" role="radio" aria-checked={active} className={cls('pe-tile', active && 'active')} onClick={onClick}>
      <span className="pe-tile-art">{children}</span>
      <span className="pe-tile-label">{label}</span>
    </button>
  );
}

function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="pe-color">
      <input type="color" value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} />
      <span>{label}</span>
    </label>
  );
}

/** Fundo das miniaturas de efeito: o tema escolhido (ou o fundo do cartão). */
const effectBox = (style: ProfileStyle): CSSProperties =>
  style.theme ? { background: `linear-gradient(180deg, ${style.theme.primary}, ${style.theme.accent})` } : {};

function BadgesSection({ profile, style, onToggle }: { profile: UserProfile; style: ProfileStyle; onToggle: (hidden: ProfileStyle['hiddenBadges']) => void }) {
  const catalog = useBadgeCatalog();
  return (
    <Section title="Insígnias" hint="Escolha quais aparecem no seu perfil. As ocultas continuam suas.">
      {profile.badges.length === 0 ? (
        <p className="dim small">Você ainda não tem insígnias. Elas chegam com o tempo de jogo, online, em chamada e de casa.</p>
      ) : (
        <ul className="pe-badges">
          {profile.badges.map((b) => {
            const hidden = style.hiddenBadges.includes(b.id);
            return (
              <li key={b.id} className={cls(hidden && 'is-hidden')}>
                <BadgeIcon id={b.id} tier={b.tier} size={28} />
                <span className="truncate">{badgeLabel(catalog, b)}</span>
                <button
                  type="button"
                  className="icon-btn"
                  aria-pressed={!hidden}
                  aria-label={hidden ? `Mostrar ${badgeLabel(catalog, b)} no perfil` : `Ocultar ${badgeLabel(catalog, b)} do perfil`}
                  title={hidden ? 'Oculta: clique para mostrar' : 'Aparece no perfil: clique para ocultar'}
                  onClick={() => onToggle(hidden ? style.hiddenBadges.filter((x) => x !== b.id) : [...style.hiddenBadges, b.id])}
                >
                  {hidden ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <button type="button" className="btn ghost sm" onClick={() => openModal({ type: 'badges', userId: profile.user.id, back: { type: 'profile' } })}>
        <Medal size={15} /> Ver todas as insígnias e o progresso
      </button>
    </Section>
  );
}

/** O cartão como os outros veem, com o que está sendo editado. */
function ProfilePreview({ me, profile, style, name, bio, pronouns }: { me: User; profile: UserProfile; style: ProfileStyle; name: string; bio: string; pronouns: string }) {
  const theme = themeProps(style);
  const myStatus = useApp((s) => s.myStatus);
  const badges = profile.badges.map((b) => ({ ...b, hidden: style.hiddenBadges.includes(b.id) }));
  const since = new Date(profile.createdAt).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short', year: 'numeric' });
  return (
    <div className={cls('member-profile profile-preview', theme.className)} style={theme.style}>
      <ProfileEffect effect={style.effect} />
      <div
        className="profile-banner"
        style={{ background: profile.bannerUrl ? `center / cover no-repeat url(${profile.bannerUrl})` : (profile.bannerColor ?? style.theme?.primary ?? '#59406a') }}
      />
      <div className="member-profile-body">
        <div className="member-card">
          <DecoratedAvatar user={me} size={88} status={myStatus === 'invisible' ? 'invisible' : myStatus} decoration={style.decoration} />
          <div className="member-card-info">
            <div className="member-card-name">
              <StyledName style={style}>{name}</StyledName>
            </div>
            <div className="dim">@{me.username}</div>
            {pronouns && <div className="dim small profile-pronouns">{pronouns}</div>}
            <BadgeRow badges={badges} userId={me.id} back={{ type: 'profile' }} />
          </div>
        </div>
        {bio && <p className="profile-bio">{bio}</p>}
        <div className="field">
          <span>Membro desde</span>
          <div className="small pe-since">{since}</div>
        </div>
      </div>
    </div>
  );
}
