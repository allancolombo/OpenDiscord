/**
 * Conquistas da Steam: seção do cartão do perfil, tela "Ver tudo" e Configurações › Conexões.
 * Platina = 100% das conquistas de um jogo (a Steam não tem platina).
 */
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { AlertTriangle, Check, ChevronDown, ChevronLeft, ChevronRight, ExternalLink, Gamepad2, LoaderCircle, Lock, RefreshCw, Trophy } from 'lucide-react';
import { openModal, toast, useApp, type ModalState } from '../state';
import {
  connectSteam,
  disconnectSteam,
  formatCount,
  isPlatinum,
  loadSteam,
  loadSteamDetails,
  loadSteamGame,
  percentOf,
  saveSteamSettings,
  steamAgo,
  steamCapsule,
  steamCover,
  steamDate,
  syncSteamNow,
  useSteam,
} from '../steam';
import { cancelOAuthWait } from '../actions';
import type { SteamAchievement, SteamDetails, SteamGame, SteamSummary } from '../types';
import { cls, errorMessage } from '../util';
import { Modal } from './Modals';

/** Ícone redondo de platina (troféu no degradê rosa da marca). */
export function PlatinumMark({ size = 22 }: { size?: number }) {
  return (
    <span className="steam-plat-mark" style={{ '--s': `${size}px` } as CSSProperties} aria-hidden>
      <Trophy size={Math.round(size * 0.56)} strokeWidth={2.4} />
    </span>
  );
}

/** Capa do jogo (da loja da Steam); se não carregar, degradê com o nome. */
function Cover({ game, className }: { game: { appid: number; name: string }; className?: string }) {
  // 0: endereço fixo da Steam; 1: o servidor procura a capa na loja (jogos mais novos); 2: sem capa.
  const [step, setStep] = useState(0);
  const hue = (game.appid * 47) % 360;
  const failed = step >= 2;
  return (
    <span className={cls('steam-cover', className)} style={{ '--h': hue } as CSSProperties}>
      {!failed ? (
        <img
          key={step}
          src={step === 0 ? steamCover(game.appid) : `/api/steam/cover/${game.appid}`}
          alt=""
          loading="lazy"
          draggable={false}
          onError={() => setStep((s) => s + 1)}
        />
      ) : (
        <span className="steam-cover-name">{game.name}</span>
      )}
    </span>
  );
}

function Bar({ game, thin }: { game: SteamGame; thin?: boolean }) {
  const pct = percentOf(game);
  return (
    <span className={cls('steam-bar', thin && 'thin', (pct >= 85 || isPlatinum(game)) && 'hot')} role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
      <i style={{ width: `${Math.max(pct, 2)}%` }} />
    </span>
  );
}

/** "7 platinas" junto do nome (se a pessoa deixou ligado). */
export function PlatinumPill({ steam }: { steam: SteamSummary | null | undefined }) {
  if (!steam?.showBadge || !steam.platinums) return null;
  return (
    <span className="steam-pill" title="Jogos com 100% das conquistas na Steam">
      <PlatinumMark size={16} />
      {steam.platinums} {steam.platinums === 1 ? 'platina' : 'platinas'}
    </span>
  );
}

/**
 * Seção "Steam" do cartão do perfil: uma linha recolhida no mesmo estilo da "Coleção de jogos",
 * para não mudar o cartão de quem abre. Aberta, mostra os números, as platinas e o que falta pouco.
 */
export function SteamProfileSection({ steam, userId, isMe, back }: { steam: SteamSummary; userId: string; isMe: boolean; back: ModalState }) {
  const openAll = () => openModal({ type: 'steam', userId, back });
  if (steam.status === 'private' && !isMe) return null;
  const loading = steam.status === 'pending' || (steam.syncing && steam.games === 0);
  const shown = steam.recentPlatinums.slice(0, 3);
  const extra = steam.platinums - shown.length;
  const playing = steam.playingNow;
  const previews = [...steam.recentPlatinums, ...steam.nearPlatinum].slice(0, 3);
  return (
    <details className="profile-game-collection steam-collection">
      <summary>
        <span className="steam-summary-title">
          <span className="truncate">Conquistas da Steam</span>
          {steam.status === 'ok' && steam.platinums > 0 && (
            <span className="steam-summary-plat" title="Jogos com 100% das conquistas">
              <PlatinumMark size={14} />
              {formatCount(steam.platinums)}
            </span>
          )}
          {steam.status === 'private' && <AlertTriangle size={14} className="steam-summary-warn" aria-label="Detalhes de jogo privados" />}
          {loading && <LoaderCircle size={14} className="spin dim" aria-label="Sincronizando" />}
        </span>
        <span className="profile-game-previews" aria-hidden>
          {previews.map((g) => (
            <span key={g.appid} title={g.name}>
              <img src={steamCapsule(g.appid)} alt="" loading="lazy" onError={(e) => (e.currentTarget.style.visibility = 'hidden')} />
            </span>
          ))}
          {steam.games > previews.length && previews.length > 0 && <span className="steam-preview-more">+{Math.min(steam.games - previews.length, 99)}</span>}
        </span>
      </summary>
      <div className="steam-section">
        {loading ? (
          <p className="dim small steam-note">
            <LoaderCircle size={14} className="spin" /> Buscando jogos e conquistas na Steam…
          </p>
        ) : steam.status === 'private' ? (
          <p className="small steam-note warn">
            <AlertTriangle size={14} /> Seus "Detalhes de jogo" estão privados na Steam. Só você vê este aviso.{' '}
            <button type="button" className="link-btn" onClick={() => openModal({ type: 'voiceSettings', tab: 'connections' })}>
              Como resolver
            </button>
          </p>
        ) : (
          <>
            <p className="steam-line small">
              <span><b>{formatCount(steam.platinums)}</b> {steam.platinums === 1 ? 'platina' : 'platinas'}</span>
              <span><b>{formatCount(steam.achievements)}</b> conquistas</span>
              <span><b>{formatCount(steam.games)}</b> jogos</span>
            </p>
            {shown.length > 0 && (
              <div className="steam-plats">
                {shown.map((g) => (
                  <button key={g.appid} type="button" className="steam-plat" onClick={openAll} title={g.completedAt ? `${g.name} · platinado em ${steamDate(g.completedAt, true)}` : g.name}>
                    <span className="steam-plat-art">
                      <Cover game={g} />
                      <PlatinumMark size={18} />
                    </span>
                    <span className="truncate steam-plat-name">{g.name}</span>
                  </button>
                ))}
              </div>
            )}
            {steam.nearPlatinum.length > 0 && (
              <div className="steam-near">
                {steam.nearPlatinum.map((g) => {
                  const now = playing?.appid === g.appid;
                  return (
                    <button key={g.appid} type="button" className={cls('steam-near-row', now && 'now')} onClick={openAll}>
                      <Cover game={g} />
                      <span className="steam-near-info">
                        <span className="steam-near-top">
                          <strong className="truncate">{g.name}</strong>
                          <b>{percentOf(g)}%</b>
                        </span>
                        <span className={cls('tiny', now ? 'steam-now' : 'dim')}>
                          {g.achieved} de {g.total} · {now ? 'jogando agora' : 'perto da platina'}
                        </span>
                        <Bar game={g} thin />
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
            {playing && !steam.nearPlatinum.some((g) => g.appid === playing.appid) && (
              <p className="small steam-now">
                <Gamepad2 size={14} /> Jogando agora na Steam: <strong>{playing.name}</strong>
              </p>
            )}
            {steam.games === 0 && <p className="dim small">Nenhum jogo na biblioteca da Steam.</p>}
            {isMe && !!steam.privateGames && (
              <p className="dim tiny steam-private-note">
                <Lock size={12} />{' '}
                {steam.privateGames === 1
                  ? '1 jogo está marcado como privado na Steam e fica fora da conta.'
                  : `${steam.privateGames} jogos estão marcados como privados na Steam e ficam fora da conta.`}{' '}
                Só você vê este aviso.
              </p>
            )}
          </>
        )}
        <div className="steam-foot">
          <span className="dim tiny truncate">
            {steam.persona ? `${steam.persona} · ` : ''}
            {steam.syncedAt && steam.status !== 'pending' ? `sincronizado ${steamAgo(steam.syncedAt)}` : 'Steam'}
          </span>
          {steam.status === 'ok' && (
            <button type="button" className="link-btn steam-all" onClick={openAll}>
              {extra > 0 ? `Ver tudo (+${extra})` : 'Ver tudo'} <ChevronRight size={14} />
            </button>
          )}
        </div>
      </div>
    </details>
  );
}

// ---------------------------------------------------------------------------
// "Ver tudo"
// ---------------------------------------------------------------------------

type Tab = 'plat' | 'progress' | 'all';

export function SteamModal({ userId, back }: { userId: string; back?: ModalState }) {
  const me = useApp((s) => s.me);
  const [data, setData] = useState<SteamDetails | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab | null>(null);
  const [sort, setSort] = useState<'recent' | 'percent' | 'name'>('recent');
  const [open, setOpen] = useState<SteamGame | null>(null);
  const name = useApp((s) => {
    if (userId === s.me?.id) return s.me.displayName;
    for (const d of Object.values(s.details)) {
      const m = d.members.find((x) => x.id === userId);
      if (m) return m.displayName;
    }
    return '';
  });

  useEffect(() => {
    loadSteamDetails(userId).then(setData, (err) => setError(errorMessage(err)));
  }, [userId]);

  const groups = useMemo(() => {
    const games = data?.games ?? [];
    return {
      plat: games.filter(isPlatinum),
      progress: games.filter((g) => g.total > 0 && !isPlatinum(g) && g.achieved > 0),
      all: games.filter((g) => g.total > 0),
    };
  }, [data]);
  const current: Tab = tab ?? (groups.plat.length ? 'plat' : 'progress');

  const list = useMemo(() => {
    const l = [...groups[current]];
    if (sort === 'name') l.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
    else if (sort === 'percent') l.sort((a, b) => percentOf(b) - percentOf(a) || b.achieved - a.achieved);
    else l.sort((a, b) => (b.completedAt ?? b.lastPlayed ?? 0) - (a.completedAt ?? a.lastPlayed ?? 0));
    return l;
  }, [groups, current, sort]);

  const isMe = me?.id === userId;
  const title = isMe ? 'Suas conquistas' : `Conquistas de ${name}`;

  return (
    <Modal title={title} hideTitle className="steam-modal" wide>
      <header className="steam-modal-head">
        {back && (
          <button type="button" className="icon-btn" aria-label="Voltar ao perfil" onClick={() => openModal(back)}>
            <ChevronLeft size={18} />
          </button>
        )}
        <div>
          <h2>{title}</h2>
          <p className="dim small">
            Steam{data?.persona ? ` · ${data.persona}` : ''}
            {data?.syncedAt ? ` · sincronizado ${steamAgo(data.syncedAt)}` : ''}
          </p>
        </div>
      </header>
      {error && <div className="form-error">{error}</div>}
      {!data && !error && (
        <div className="center-row">
          <LoaderCircle size={20} className="spin dim" />
        </div>
      )}
      {data && open && <GameAchievements userId={userId} game={open} onBack={() => setOpen(null)} />}
      {data && !open && (
        <>
          <div className="steam-tabs" role="tablist">
            {(
              [
                ['plat', 'Platinas', groups.plat.length],
                ['progress', 'Em andamento', groups.progress.length],
                ['all', 'Todos os jogos', groups.all.length],
              ] as const
            ).map(([id, label, n]) => (
              <button key={id} type="button" role="tab" aria-selected={current === id} className={cls('steam-tab', current === id && 'active')} onClick={() => setTab(id)}>
                {label} <span>{n}</span>
              </button>
            ))}
            <label className="steam-sort">
              <select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} aria-label="Ordenar">
                <option value="recent">Mais recentes</option>
                <option value="percent">Mais perto de 100%</option>
                <option value="name">Nome</option>
              </select>
              <ChevronDown size={14} aria-hidden />
            </label>
          </div>
          {list.length === 0 && (
            <p className="dim steam-empty">
              {current === 'plat' ? 'Nenhuma platina ainda. Uma platina conta quando o jogo tem 100% das conquistas.' : 'Nenhum jogo aqui.'}
            </p>
          )}
          {current === 'plat' ? (
            <div className="steam-grid">
              {list.map((g) => (
                <button key={g.appid} type="button" className="steam-card" onClick={() => setOpen(g)}>
                  <span className="steam-card-art">
                    <Cover game={g} />
                    <PlatinumMark size={26} />
                  </span>
                  <span className="steam-card-body">
                    <strong className="truncate">{g.name}</strong>
                    {g.completedAt && <span className="dim small">Platinado em {steamDate(g.completedAt, true)}</span>}
                    <Bar game={g} thin />
                    {g.rarest && (
                      <span className="tiny steam-rare">
                        <span className="dim">Mais rara:</span> <b className="truncate">{g.rarest.name}</b>
                        <span className="steam-rare-pct">{g.rarest.percent.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}% dos jogadores</span>
                      </span>
                    )}
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <div className="steam-near steam-list">
              {list.map((g) => (
                <button key={g.appid} type="button" className="steam-near-row" onClick={() => setOpen(g)}>
                  <Cover game={g} />
                  <span className="steam-near-info">
                    <span className="steam-near-top">
                      <strong className="truncate">
                        {g.name} {isPlatinum(g) && <PlatinumMark size={16} />}
                      </strong>
                      <b>{percentOf(g)}%</b>
                    </span>
                    <span className="dim small">
                      {g.achieved} de {g.total} conquistas
                      {g.lastPlayed ? ` · ${steamAgo(g.lastPlayed)}` : ''}
                      {!isPlatinum(g) && g.total - g.achieved > 0 ? ` · faltam ${g.total - g.achieved}` : ''}
                    </span>
                    <Bar game={g} />
                  </span>
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </Modal>
  );
}

function GameAchievements({ userId, game, onBack }: { userId: string; game: SteamGame; onBack: () => void }) {
  const [list, setList] = useState<SteamAchievement[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    loadSteamGame(userId, game.appid).then(
      (r) => setList(r.achievements),
      (err) => setError(errorMessage(err)),
    );
  }, [userId, game.appid]);
  const left = game.total - game.achieved;
  return (
    <div className="steam-game">
      <button type="button" className="link-btn steam-game-back" onClick={onBack}>
        <ChevronLeft size={15} /> Todos os jogos
      </button>
      <div className="steam-game-head">
        <Cover game={game} />
        <div className="steam-near-info">
          <span className="steam-near-top">
            <strong className="steam-game-title">
              {game.name} {isPlatinum(game) && <PlatinumMark size={20} />}
            </strong>
            <b>{percentOf(game)}%</b>
          </span>
          <span className="small dim">
            {game.achieved} de {game.total} conquistas · {left > 0 ? `faltam ${left} para a platina` : game.completedAt ? `platinado em ${steamDate(game.completedAt, true)}` : 'platinado'}
          </span>
          <Bar game={game} />
        </div>
      </div>
      {error && <div className="form-error">{error}</div>}
      {!list && !error && (
        <div className="center-row">
          <LoaderCircle size={20} className="spin dim" />
        </div>
      )}
      {list && (
        <div className="steam-ach-grid">
          {list.map((a) => (
            <div key={a.id} className={cls('steam-ach', !a.achieved && 'locked')}>
              <span className="steam-ach-icon">{a.icon ? <img src={a.icon} alt="" loading="lazy" /> : <Lock size={18} />}</span>
              <span className="steam-ach-text">
                <strong className="truncate">{a.name}</strong>
                {a.description && <span className="dim tiny">{a.description}</span>}
              </span>
              <span className="steam-ach-meta tiny">
                <span className={a.achieved ? 'steam-now' : 'dim'}>{a.achieved ? (a.unlockedAt ? steamDate(a.unlockedAt) : 'feita') : 'bloqueada'}</span>
                {a.percent !== null && <span className="dim">{a.percent.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%</span>}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Configurações › Conexões
// ---------------------------------------------------------------------------

export function SteamConnections() {
  const { enabled, account, waiting } = useSteam();
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    void loadSteam().catch((err) => toast(errorMessage(err)));
  }, []);

  async function run(key: string, fn: () => Promise<unknown>) {
    setBusy(key);
    try {
      await fn();
    } catch (err) {
      toast(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  const head = (sub: string, right?: ReactNode) => (
    <div className="steam-conn-head">
      <span className="steam-conn-logo">
        <Gamepad2 size={22} />
      </span>
      <span className="steam-conn-title">
        <strong>Steam</strong>
        <span className="dim small">{sub}</span>
      </span>
      {right}
    </div>
  );

  return (
    <div className="field steam-conn">
      <span>Conexões</span>
      <p className="dim small">Mostre no seu perfil o que você joga fora do Concord.</p>
      {enabled === null ? (
        <LoaderCircle size={18} className="spin dim" />
      ) : !account ? (
        <div className="steam-conn-card">
          {head('Conquistas, platinas e jogos no seu perfil')}
          <p className="small">
            Você entra pela própria Steam: o Concord recebe só o seu ID público, nunca a sua senha. Uma platina conta quando você tem 100% das conquistas de um jogo.
          </p>
          {!enabled ? (
            <p className="dim small">A Steam ainda não foi ativada neste servidor.</p>
          ) : waiting ? (
            <p className="small">
              <LoaderCircle size={14} className="spin" /> Continue no navegador para entrar na Steam.{' '}
              <button type="button" className="link-btn" onClick={cancelOAuthWait}>
                Cancelar
              </button>
            </p>
          ) : (
            <button type="button" className="btn primary" disabled={!!busy} onClick={() => void run('connect', connectSteam)}>
              {busy === 'connect' ? <LoaderCircle size={15} className="spin" /> : <ExternalLink size={15} />} Entrar com a Steam
            </button>
          )}
        </div>
      ) : (
        <div className="steam-conn-card">
          {head(
            account.status === 'private'
              ? `${account.persona} · detalhes de jogo privados`
              : `${account.persona || 'Conta conectada'}${account.level !== null ? ` · nível ${account.level}` : ''}`,
            account.status === 'ok' && (
              <span className="steam-conn-ok">
                <Check size={13} /> Ativa
              </span>
            ),
          )}
          {account.status === 'private' && (
            <div className="steam-conn-warn">
              <AlertTriangle size={17} />
              <div>
                <strong>Não conseguimos ver suas conquistas</strong>
                <p className="small">
                  Na Steam, abra Perfil › Editar perfil › Privacidade e deixe "Detalhes de jogo" como Público. Depois toque em Tentar de novo.
                </p>
              </div>
            </div>
          )}
          {account.status === 'error' && <p className="small form-error">A Steam não respondeu na última tentativa. Tente sincronizar de novo.</p>}
          {account.status !== 'private' && (
            <>
              <Toggle
                label="Mostrar conquistas e platinas no perfil"
                hint="Quem abrir o seu cartão vê a seção Steam"
                on={account.showProfile}
                onChange={(v) => void run('profile', () => saveSteamSettings({ showProfile: v }))}
              />
              <Toggle
                label="Insígnia de platinas"
                hint={'Mostra "N platinas" ao lado do seu nome'}
                on={account.showBadge}
                onChange={(v) => void run('badge', () => saveSteamSettings({ showBadge: v }))}
              />
            </>
          )}
          <div className="steam-conn-actions">
            <button type="button" className={cls('btn', account.status === 'private' ? 'primary' : 'ghost')} disabled={!!busy || account.syncing} onClick={() => void run('sync', syncSteamNow)}>
              <RefreshCw size={15} className={cls((busy === 'sync' || account.syncing) && 'spin')} />
              {account.status === 'private' ? 'Tentar de novo' : 'Sincronizar agora'}
            </button>
            {account.status === 'private' ? (
              <a className="btn ghost" href="https://steamcommunity.com/my/edit/settings" target="_blank" rel="noreferrer">
                <ExternalLink size={15} /> Abrir privacidade da Steam
              </a>
            ) : (
              <span className="dim small">{account.syncing ? 'sincronizando…' : account.syncedAt ? steamAgo(account.syncedAt) : ''}</span>
            )}
            <button
              type="button"
              className="btn ghost steam-conn-off"
              disabled={!!busy}
              onClick={() =>
                openModal({
                  type: 'confirm',
                  title: 'Desconectar a Steam?',
                  message: 'Suas conquistas e platinas saem do perfil. Dá para conectar de novo quando quiser.',
                  confirmLabel: 'Desconectar',
                  danger: true,
                  onConfirm: async () => {
                    await disconnectSteam();
                    toast('Steam desconectada.');
                    openModal({ type: 'voiceSettings', tab: 'connections' });
                  },
                })
              }
            >
              Desconectar
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function Toggle({ label, hint, on, onChange }: { label: string; hint: string; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="switch-row">
      <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} />
      <span>
        <strong>{label}</strong>
        <small>{hint}</small>
      </span>
    </label>
  );
}

