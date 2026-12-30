/**
 * U9: "Meu perfil" — personalizar o perfil com prévia ao vivo. À esquerda as opções (foto e
 * decoração, nome e estilo do nome, banner, tema, efeito, pronomes, sobre mim e insígnias); à
 * direita o cartão como os outros vão ver. A personalização salva sozinha logo depois de mudar.
 */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Check, Eye, EyeOff, ImagePlus, KeyRound, LoaderCircle, Lock, LogOut, Medal, ShieldCheck, Trash, Zap } from 'lucide-react';
import {
  loadProfile,
  logout,
  removeAvatar,
  removeBanner,
  removeThemeImage,
  saveProfileDetails,
  saveProfileStyle,
  updateProfile,
  uploadAvatar,
  uploadBanner,
  uploadThemeImage,
} from '../actions';
import { badgeLabel, ensureBadgeCatalog, useBadgeCatalog } from '../badges';
import { pickImageFile } from '../image';
import { cropImage } from './ImageCropper';
import { customId, fontFamilyOf, itemsOf, loadProfileItems, useProfileItems, type ProfileItem } from '../profileItems';
import { canUseItem, loadTurbo, tierOf, useTurbo, type TurboStatus } from '../turbo';
import { closeModal, openModal, toast, useApp } from '../state';
import type { ProfileStyle, User, UserProfile } from '../types';
import { cls, errorMessage } from '../util';
import { Avatar } from './Avatar';
import { BadgeIcon, BadgeRow } from './Badges';
import { Modal } from './Modals';
import {
  bannerBackground,
  bannerSeeThrough,
  DECORATIONS,
  DecoratedAvatar,
  EFFECTS,
  GAME_SETS,
  EMPTY_STYLE,
  NAME_EFFECTS,
  NAME_FONTS,
  NAME_GRADIENTS,
  ProfileEffect,
  StyledName,
  THEME_PRESETS,
  themeProps,
  TurboChip,
} from './ProfileCard';
import { FavoriteGameCard, ProfileMusicPlayer } from './ProfileFavorites';
import { FavoriteGameSection, ProfileMusicSection } from './ProfileFavoritesEditor';

const BANNER_COLORS = ['#5865f2', '#3ba55d', '#faa61a', '#ed4245', '#eb459e', '#9b59b6', '#1abc9c', '#2c2f33'];

const sameColor = (a: { from: string; to: string | null } | null, b: { from: string; to: string | null } | null) =>
  a?.from === b?.from && (a?.to ?? null) === (b?.to ?? null);

export function ProfileModal() {
  const me = useApp((s) => s.me)!;
  // Itens cadastrados pelo superadmin (aparecem depois dos que vêm no app).
  const catalog = useProfileItems((s) => s.items);
  useEffect(() => void loadProfileItems(), []);
  // Itens de nível Turbo aparecem para todo mundo, mas só quem tem Turbo aplica.
  const turbo = useTurbo((s) => s.status);
  useEffect(() => void loadTurbo(true), []);
  /** Aplica o item, ou avisa que é do Turbo. */
  const pick = (item: Pick<ProfileItem, 'tier'>, apply: () => void) => {
    if (canUseItem(item, turbo)) apply();
    else toast('Este item é exclusivo do Turbo. Veja em Configurações > Turbo.');
  };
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

  // Perdeu o Turbo (ou o item mudou de nível) com o editor aberto: o servidor já tirou do perfil;
  // aqui solta também, senão a próxima mudança mandaria o item bloqueado e seria recusada.
  useEffect(() => {
    if (!turbo) return;
    const locked = (value: string | null | undefined) => {
      const id = customId(value);
      const item = id ? catalog.find((i) => i.id === id) : undefined;
      if (item) return !canUseItem(item, turbo);
      const builtin = [...DECORATIONS, ...EFFECTS, ...NAME_EFFECTS, ...NAME_FONTS].find((o) => !!o.id && o.id === value);
      return !!builtin && !canUseItem(builtinTier(builtin), turbo);
    };
    const unlock = (cur: ProfileStyle): ProfileStyle => {
      const patch: Partial<ProfileStyle> = {};
      if (locked(cur.decoration)) patch.decoration = null;
      if (locked(cur.effect)) patch.effect = null;
      if (locked(cur.nameFont)) patch.nameFont = null;
      if (locked(cur.nameEffect)) patch.nameEffect = null;
      return Object.keys(patch).length > 0 ? { ...cur, ...patch } : cur;
    };
    setStyle(unlock);
    if (pending.current) pending.current = unlock(pending.current);
  }, [turbo, catalog]);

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

  /** Escolhe a imagem, abre o recorte e envia. GIF vai inteiro para continuar animado. */
  async function chooseImage(kind: 'avatar' | 'banner') {
    const file = await pickImageFile();
    if (!file) return;
    const upload = kind === 'avatar' ? uploadAvatar : uploadBanner;
    if (file.type === 'image/gif') {
      // GIF animado no banner é do Turbo (o servidor confere de novo).
      if (kind === 'banner' && !canUseItem({ tier: 'turbo' }, turbo)) {
        toast('GIF animado no banner é exclusivo do Turbo. Veja em Configurações > Turbo.');
        return;
      }
      await run(() => upload(file));
      return;
    }
    const image = await cropImage(file, kind).catch((err: unknown) => {
      toast(errorMessage(err));
      return null;
    });
    if (image) await run(() => upload(image));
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
                      onClick={() => void chooseImage('avatar')}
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
                  {DECORATIONS.map((d) => {
                    const tier = builtinTier(d);
                    return (
                      <Tile
                        key={d.id}
                        active={style.decoration === d.id}
                        label={d.label}
                        onClick={() => pick(tier, () => changeStyle({ decoration: d.id }))}
                        mark={<TierMark item={tier} status={turbo} />}
                        locked={!canUseItem(tier, turbo)}
                      >
                        {(live) => <DecoratedAvatar user={me} size={44} decoration={d.id} still={!live} />}
                      </Tile>
                    );
                  })}
                  {customDecos.map((d) => (
                    <Tile
                      key={d.id}
                      active={style.decoration === `c:${d.id}`}
                      label={d.label}
                      onClick={() => pick(d, () => changeStyle({ decoration: `c:${d.id}` }))}
                      mark={<TierMark item={d} status={turbo} />}
                      locked={!canUseItem(d, turbo)}
                    >
                      <DecoratedAvatar user={me} size={40} decoration={`c:${d.id}`} />
                    </Tile>
                  ))}
                </div>
              </Section>

              <Section title="Conjuntos de jogo" hint="Moldura, efeito do cartão, nome e cores do jogo num clique. Depois dá para trocar cada parte.">
                <div className="pe-tiles sets" role="radiogroup" aria-label="Conjuntos de jogo">
                  {GAME_SETS.map((g) => {
                    const tier = builtinTier(g);
                    const set = { decoration: g.id, effect: g.id, nameEffect: g.id, theme: g.theme };
                    return (
                      <Tile
                        key={g.id}
                        active={style.decoration === g.id && style.effect === g.id && style.nameEffect === g.id}
                        label={g.label}
                        onClick={() => pick(tier, () => changeStyle(set))}
                        mark={<TierMark item={tier} status={turbo} />}
                        locked={!canUseItem(tier, turbo)}
                      >
                        {(live) => (
                          <span className="pe-effect-box" style={effectBox({ ...EMPTY_STYLE, theme: g.theme })}>
                            <ProfileEffect effect={g.id} still={!live} />
                            <DecoratedAvatar user={me} size={44} decoration={g.id} still={!live} />
                          </span>
                        )}
                      </Tile>
                    );
                  })}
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
                  {NAME_FONTS.map((f) => {
                    const tier = builtinTier(f);
                    return (
                      <button
                        key={f.id ?? 'padrao'}
                        type="button"
                        role="radio"
                        aria-checked={(style.nameFont ?? null) === f.id}
                        className={cls('pe-chip', f.id && `font-${f.id}`, (style.nameFont ?? null) === f.id && 'active', !canUseItem(tier, turbo) && 'locked')}
                        style={f.family ? { fontFamily: f.family } : undefined}
                        onClick={() => pick(tier, () => changeStyle({ nameFont: f.id }))}
                      >
                        {f.label}
                        <TierMark item={tier} status={turbo} />
                      </button>
                    );
                  })}
                  {customFonts.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      role="radio"
                      aria-checked={style.nameFont === `c:${f.id}`}
                      className={cls('pe-chip', style.nameFont === `c:${f.id}` && 'active', !canUseItem(f, turbo) && 'locked')}
                      style={{ fontFamily: fontFamilyOf(f.id) }}
                      onClick={() => pick(f, () => changeStyle({ nameFont: `c:${f.id}` }))}
                    >
                      {f.label}
                      <TierMark item={f} status={turbo} />
                    </button>
                  ))}
                </div>
                <div className="pe-sub">Efeito do nome</div>
                <div className="pe-tiles names" role="radiogroup" aria-label="Efeito do nome">
                  <Tile active={!style.nameEffect} label="Nenhum" onClick={() => changeStyle({ nameEffect: null })}>
                    <span className="pe-name-fx">Nome</span>
                  </Tile>
                  {NAME_EFFECTS.map((e) => {
                    const tier = builtinTier(e);
                    return (
                      <Tile
                        key={e.id}
                        active={style.nameEffect === e.id}
                        label={e.label}
                        onClick={() => pick(tier, () => changeStyle({ nameEffect: e.id }))}
                        mark={<TierMark item={tier} status={turbo} />}
                        locked={!canUseItem(tier, turbo)}
                      >
                        <StyledName className="pe-name-fx" style={{ ...EMPTY_STYLE, nameEffect: e.id, nameColor: style.nameColor }}>
                          Nome
                        </StyledName>
                      </Tile>
                    );
                  })}
                </div>
                <div className="pe-sub">Cor do nome</div>
                {style.nameEffect && <small className="field-note">Com um efeito no nome, a cor só muda o Letreiro neon e a Falha.</small>}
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
                        className={cls('pe-swatch', sameColor(style.nameColor, g) && 'active', !canUseItem(it, turbo) && 'locked')}
                        style={{ background: `linear-gradient(90deg, ${g.from}, ${g.to})` }}
                        onClick={() => pick(it, () => changeStyle({ nameColor: g }))}
                        aria-label={it.label}
                        title={tierTitle(it)}
                      >
                        <TierMark item={it} status={turbo} />
                      </button>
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
                      className={cls(
                        'color-dot',
                        !profile.bannerUrl && (style.theme ? style.theme.primary === c : profile.bannerColor === c) && 'on',
                      )}
                      style={{ background: c }}
                      aria-label={`Banner na cor ${c}`}
                      disabled={busy}
                      onClick={() => {
                        // Com tema, o banner é a cor de cima do tema: a bolinha muda essa cor.
                        if (style.theme) {
                          changeStyle({ theme: { primary: c, accent: style.theme.accent } });
                          if (profile.bannerUrl) void run(removeBanner);
                          return;
                        }
                        void run(async () => {
                          if (profile.bannerUrl) await removeBanner();
                          await saveProfileDetails({ bannerColor: c });
                        });
                      }}
                    />
                  ))}
                  <button
                    type="button"
                    className="btn ghost sm"
                    disabled={busy}
                    onClick={() => void chooseImage('banner')}
                  >
                    <ImagePlus size={14} /> Imagem
                  </button>
                  {(profile.bannerUrl || profile.bannerColor || profile.bannerHidden) && (
                    <button
                      type="button"
                      className="btn ghost sm"
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          if (profile.bannerUrl || profile.bannerHidden) await removeBanner();
                          await saveProfileDetails({ bannerColor: null });
                        })
                      }
                    >
                      <Trash size={14} /> Tirar
                    </button>
                  )}
                </div>
                {profile.bannerHidden && (
                  <small className="field-note pe-locked-note">
                    <Lock size={12} /> Seu banner é um GIF animado: ele só aparece com o Turbo. Escolha outra imagem ou uma cor.
                  </small>
                )}
                <small className="field-note">
                  Ao escolher a imagem, você ajusta o enquadramento. GIF animado (até 8 MB) é do Turbo <Zap size={11} className="pe-turbo-inline" />. Com tema e sem imagem,
                  o banner acompanha o tema: usa a cor de cima dele (as bolinhas mudam essa cor) ou, com foto no tema, a própria foto.
                </small>
              </Section>

              <Section title="Tema do perfil" hint="Duas cores que pintam o seu cartão de cima a baixo e, com o Turbo, uma foto no fundo.">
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
                        className={cls(
                          'pe-swatch tall',
                          style.theme?.primary === t.primary && style.theme?.accent === t.accent && 'active',
                          !canUseItem(it, turbo) && 'locked',
                        )}
                        style={{ background: `linear-gradient(180deg, ${t.primary}, ${t.accent})` }}
                        onClick={() => pick(it, () => changeStyle({ theme: t }))}
                        aria-label={`Tema ${it.label}`}
                        title={tierTitle(it)}
                      >
                        <TierMark item={it} status={turbo} />
                      </button>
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
                <div className="pe-theme-photo">
                  <button
                    type="button"
                    className={cls('btn ghost sm', !canUseItem({ tier: 'turbo' }, turbo) && 'locked')}
                    disabled={busy}
                    onClick={() => {
                      // A foto do tema é do Turbo (o servidor confere de novo).
                      if (!canUseItem({ tier: 'turbo' }, turbo)) {
                        toast('A foto do tema é exclusiva do Turbo. Veja em Configurações > Turbo.');
                        return;
                      }
                      void pickImageFile().then((file) => file && run(() => uploadThemeImage(file)));
                    }}
                  >
                    {canUseItem({ tier: 'turbo' }, turbo) ? <ImagePlus size={14} /> : <Lock size={14} />}
                    {profile.themeImageUrl ? 'Trocar a foto' : 'Foto no fundo'}
                    <Zap size={11} className="pe-turbo-inline" />
                  </button>
                  {(profile.themeImageUrl || profile.themeImageHidden) && (
                    <button type="button" className="btn ghost sm" disabled={busy} onClick={() => void run(removeThemeImage)}>
                      <Trash size={14} /> Tirar a foto
                    </button>
                  )}
                </div>
                {profile.themeImageHidden && (
                  <small className="field-note pe-locked-note">
                    <Lock size={12} /> Sua foto do tema está guardada, mas só aparece com o Turbo.
                  </small>
                )}
                <small className="field-note">
                  Com o Turbo <Zap size={11} className="pe-turbo-inline" />, uma foto (ou GIF animado de até 8 MB) no fundo do cartão inteiro. As cores do
                  tema ficam por cima dela, como um véu.
                </small>
              </Section>

              <Section title="Efeito do perfil" hint="Uma animação por cima do cartão. Passe o mouse para ver. Quem pede menos movimento vê parado.">
                <div className="pe-tiles" role="radiogroup" aria-label="Efeito do perfil">
                  <Tile active={!style.effect} label="Nenhum" onClick={() => changeStyle({ effect: null })}>
                    <span className="pe-effect-box" style={effectBox(style)} />
                  </Tile>
                  {EFFECTS.map((e) => {
                    const tier = builtinTier(e);
                    return (
                      <Tile
                        key={e.id}
                        active={style.effect === e.id}
                        label={e.label}
                        onClick={() => pick(tier, () => changeStyle({ effect: e.id }))}
                        mark={<TierMark item={tier} status={turbo} />}
                        locked={!canUseItem(tier, turbo)}
                      >
                        {(live) => (
                          <span className="pe-effect-box" style={effectBox(style)}>
                            <ProfileEffect effect={e.id} still={!live} />
                          </span>
                        )}
                      </Tile>
                    );
                  })}
                  {customEffects.map((e) => (
                    <Tile
                      key={e.id}
                      active={style.effect === `c:${e.id}`}
                      label={e.label}
                      onClick={() => pick(e, () => changeStyle({ effect: `c:${e.id}` }))}
                      mark={<TierMark item={e} status={turbo} />}
                      locked={!canUseItem(e, turbo)}
                    >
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

              <FavoriteGameSection profile={profile} onChange={(patch) => setProfile((p) => p && { ...p, ...patch })} />

              <ProfileMusicSection profile={profile} turbo={turbo} onChange={(patch) => setProfile((p) => p && { ...p, ...patch })} />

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

function Tile({
  active,
  label,
  onClick,
  children,
  mark,
  locked,
}: {
  active: boolean;
  label: string;
  onClick: () => void;
  /** a função recebe se a miniatura deve se mexer (escolhida ou debaixo do mouse) */
  children: ReactNode | ((live: boolean) => ReactNode);
  mark?: ReactNode;
  locked?: boolean;
}) {
  const [over, setOver] = useState(false);
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      className={cls('pe-tile', active && 'active', locked && 'locked')}
      onClick={onClick}
      onPointerEnter={() => setOver(true)}
      onPointerLeave={() => setOver(false)}
      onFocus={() => setOver(true)}
      onBlur={() => setOver(false)}
    >
      <span className="pe-tile-art">{typeof children === 'function' ? children(over || active) : children}</span>
      <span className="pe-tile-label">{label}</span>
      {mark}
    </button>
  );
}

/** Nível de uma decoração ou efeito que vem no app. */
const builtinTier = (o: { turbo?: true }): Pick<ProfileItem, 'tier'> => ({ tier: o.turbo ? 'turbo' : 'normal' });

const tierTitle = (item: ProfileItem) =>
  tierOf(item) === 'turbo' ? `${item.label} (Turbo)` : tierOf(item) === 'superadmin' ? `${item.label} (só administração)` : item.label;

/** Selo do nível no item: raio do Turbo (com cadeado se a pessoa não tem) ou escudo da administração. */
function TierMark({ item, status }: { item: Pick<ProfileItem, 'tier'>; status: TurboStatus | null }) {
  const tier = tierOf(item);
  if (tier === 'normal') return null;
  if (tier === 'superadmin') {
    return (
      <span className="pe-tier admin" title="Só a administração vê e usa">
        <ShieldCheck size={10} />
      </span>
    );
  }
  const locked = !canUseItem(item, status);
  return (
    <span className={cls('pe-tier turbo', locked && 'locked')} title={locked ? 'Exclusivo do Turbo' : 'Turbo'}>
      {locked ? <Lock size={10} /> : <Zap size={10} />}
    </span>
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
  const theme = themeProps(style, profile.themeImageUrl);
  const myStatus = useApp((s) => s.myStatus);
  const badges = profile.badges.map((b) => ({ ...b, hidden: style.hiddenBadges.includes(b.id) }));
  const since = new Date(profile.createdAt).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short', year: 'numeric' });
  return (
    <div className={cls('member-profile profile-preview', theme.className, profile.turbo && 'turbo')} style={theme.style}>
      <ProfileEffect effect={style.effect} />
      <div
        className={cls('profile-banner', bannerSeeThrough(profile) && 'see-through')}
        style={{ background: bannerBackground(profile, style) }}
      />
      <div className="member-profile-body">
        <div className="member-card">
          <DecoratedAvatar user={me} size={88} status={myStatus === 'invisible' ? 'invisible' : myStatus} decoration={style.decoration} />
          <div className="member-card-info">
            <div className="member-card-name">
              <StyledName style={style}>{name}</StyledName>
              {profile.turbo && <TurboChip />}
            </div>
            <div className="dim">@{me.username}</div>
            {pronouns && <div className="dim small profile-pronouns">{pronouns}</div>}
            <BadgeRow badges={badges} userId={me.id} back={{ type: 'profile' }} />
          </div>
        </div>
        {profile.music && <ProfileMusicPlayer music={profile.music} autoplay={false} />}
        {bio && <p className="profile-bio">{bio}</p>}
        <div className="field">
          <span>Membro desde</span>
          <div className="small pe-since">{since}</div>
        </div>
        {profile.favoriteGame && <FavoriteGameCard game={profile.favoriteGame} />}
      </div>
    </div>
  );
}
