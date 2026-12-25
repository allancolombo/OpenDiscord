/**
 * O visual das respostas dos bots. Um cartão (message.card, do servidor: messageCard.ts) com capa, foto,
 * barra, campos e ranking; e o balão das respostas de uma linha, na cor do bot. O texto da mensagem
 * continua existindo: é ele que vai na notificação e no "copiar texto".
 */
import { useContext, type CSSProperties, type ReactNode } from 'react';
import type { MessageCard, User } from '../types';
import { cls } from '../util';
import { youtubeThumb } from '../voice/youtube';
import { Avatar } from './Avatar';
import { BotAnime, isGroove, type AnimePose } from './BotAnime';
import { MentionContext, RichText } from './Markdown';
import './botCard.css';
import './animeCard.css';

const MEDALS = ['🥇', '🥈', '🥉'];

const tint = (bot: Pick<User, 'avatarColor'>) => ({ '--bot': bot.avatarColor }) as CSSProperties;

/** Resposta curta de um bot: erro em vermelho, confirmação em verde, o resto na cor dele. */
export function BotBubble({ bot, text, children }: { bot: User; text: string; children: ReactNode }) {
  const tone = /^(❌|⚠️|🚫)/u.test(text) ? 'bad' : /^(✅|👍)/u.test(text) ? 'ok' : undefined;
  return (
    <div className="msg-content bot-bubble" data-tone={tone} style={tint(bot)}>
      {children}
    </div>
  );
}

function Cover({ video }: { video: string }) {
  return <img src={youtubeThumb(video)} alt="" loading="lazy" referrerPolicy="no-referrer" draggable={false} />;
}

/** Barrinhas de som: dançam por alguns segundos e param (uma conversa cheia não pode pesar). */
const Bars = () => (
  <span className="bot-card-bars" aria-hidden>
    <i />
    <i />
    <i />
    <i />
  </span>
);

/** Barra, campos, lista e rodapé: iguais nos dois estilos, só muda a roupa (CSS). */
function CardBody({ card, suffix }: { card: MessageCard; suffix?: ReactNode }) {
  const details = useContext(MentionContext);
  const rows = card.rows ?? [];
  // Barra atrás do nome só existe em ranking: aí o lugar vira medalha.
  const ranking = rows.some((r) => r.ratio !== undefined);
  return (
    <>
      {card.progress && (
        <div className="bot-card-progress">
          <span className="bot-card-track" role="progressbar" aria-valuenow={Math.round(card.progress.value * 100)} aria-valuemin={0} aria-valuemax={100} aria-label={card.progress.label ?? card.title}>
            <i style={{ width: `${Math.max(card.progress.value * 100, card.progress.value > 0 ? 3 : 0)}%` }} />
          </span>
          {card.progress.label && <span className="bot-card-label">{card.progress.label}</span>}
        </div>
      )}
      {!!card.fields?.length && (
        <div className="bot-card-fields">
          {card.fields.map((f, i) => (
            <div key={i} className={cls('bot-card-field', f.wide && 'wide')}>
              <span className="bot-card-field-name">{f.name}</span>
              <RichText text={f.value} />
            </div>
          ))}
        </div>
      )}
      {rows.length > 0 && (
        <ol className={cls('bot-card-rows', ranking && 'ranking')}>
          {rows.map((r, i) => {
            const who = details?.members.find((m) => m.id === r.user);
            return (
              <li key={i} style={{ '--ratio': r.ratio ?? 0 } as CSSProperties}>
                {ranking && <span className="bot-card-place">{MEDALS[i] ?? i + 1}</span>}
                {r.video ? (
                  <span className="bot-card-thumb">
                    <Cover video={r.video} />
                  </span>
                ) : who ? (
                  <Avatar user={who} size={26} />
                ) : (
                  r.icon && <span aria-hidden>{r.icon}</span>
                )}
                <span className="bot-card-row-name truncate">{r.name}</span>
                {r.value && <span className="bot-card-row-value">{r.value}</span>}
              </li>
            );
          })}
        </ol>
      )}
      {(card.footer || suffix) && (
        <div className="bot-card-footer">
          {card.footer}
          {suffix}
        </div>
      )}
    </>
  );
}

/** O som escrito na página, como nos mangás. */
const SOUNDS: Record<AnimePose, string> = {
  feliz: 'ヤッター!',
  brilho: 'ワクワク',
  pisca: 'キラッ',
  choro: 'ガーン',
  sono: 'スヤスヤ',
  amor: 'ドキドキ',
  mistico: 'ゴゴゴ',
  campeao: 'ドン!',
  susto: 'ギクッ',
  poder: 'ドドドド',
  'groove-toca': 'ズンズン',
  'groove-danca': 'ノリノリ',
  'groove-dorme': 'スヤスヤ',
  'groove-busca': 'キョロキョロ',
  'groove-gira': 'グルグル',
  'groove-erro': 'ブブー!',
  'groove-amor': 'ドキドキ',
  'groove-dj': 'キュキュッ',
  'groove-vazio': 'シーン...',
  'groove-mestre': 'ジャーン!',
};

/** Duas pessoas num quadro cortado na diagonal, com o coração no meio (ship e abraço). */
function Duo({ people, label, cold }: { people: { name: string; user?: User }[]; label?: string; cold?: boolean }) {
  return (
    <div className={cls('anime-duo', cold && 'cold')}>
      {people.map((p, i) => (
        <span key={i} className="anime-duo-side">
          {p.user && <Avatar user={p.user} size={64} />}
          <strong className="truncate">{p.name}</strong>
        </span>
      ))}
      <span className="anime-duo-heart">
        <svg viewBox="-18 -25 36 34" aria-hidden>
          <path d="M0 7 C-3 -1 -15 -3 -15 -12 C-15 -21 -4 -22 0 -14 C4 -22 15 -21 15 -12 C15 -3 3 -1 0 7 Z" />
        </svg>
        {label && <b>{label}</b>}
      </span>
    </div>
  );
}

/** Cartão em estilo anime, com o bot saindo da página: quadro de mangá do Lorito, pôster de show do Groove. */
function AnimeCard({ bot, card, pose, user, suffix }: { bot: User; card: MessageCard; pose: AnimePose; user?: User; suffix?: ReactNode }) {
  const details = useContext(MentionContext);
  const rows = card.rows ?? [];
  const duo = rows.length === 2 && rows.every((r) => r.user && r.value === undefined && r.ratio === undefined);
  const rest = duo ? { ...card, rows: undefined } : card;
  const hasBody = duo || !!(rest.progress || rest.fields?.length || rest.rows?.length || rest.footer || suffix);
  const size = card.title.length <= 3 ? 'xl' : card.title.length <= 13 ? 'l' : card.title.length <= 30 ? 'm' : 's';
  return (
    <div className={cls('bot-card anime', isGroove(pose) && 'groove', card.big && 'big', card.video && 'music')} data-pose={pose} style={tint(bot)}>
      <div className="anime-head">
        <span className="anime-lines" aria-hidden />
        <span className="anime-sound" lang="ja" aria-hidden>
          {SOUNDS[pose]}
        </span>
        {card.tone === 'party' && (
          <span className="anime-petals" aria-hidden>
            <i />
            <i />
            <i />
            <i />
            <i />
            <i />
          </span>
        )}
        {card.video && (
          <span className={cls('anime-cover', card.playing && 'on')}>
            <i className="anime-disc" />
            <span className="anime-sleeve">
              <Cover video={card.video} />
              {card.playing && <Bars />}
            </span>
          </span>
        )}
        {user && (
          <span className="anime-photo">
            <Avatar user={user} size={card.big ? 84 : 58} animate />
          </span>
        )}
        <div className="anime-names">
          {card.badge && !duo && <span className="anime-tag">{card.badge}</span>}
          <strong className="anime-title" data-size={size}>
            <span>{card.title}</span>
          </strong>
          {card.subtitle && <span className="anime-sub">{card.subtitle}</span>}
          {card.text && (
            <div className="anime-text">
              <RichText text={card.text} />
            </div>
          )}
        </div>
        <BotAnime pose={pose} className="anime-bot" />
      </div>
      {hasBody && (
        <div className="anime-body">
          {duo && <Duo people={rows.map((r) => ({ name: r.name, user: details?.members.find((m) => m.id === r.user) }))} label={card.badge} cold={!!card.progress && card.progress.value < 0.3} />}
          <CardBody card={rest} suffix={suffix} />
        </div>
      )}
    </div>
  );
}

export function BotCard({ bot, card, suffix }: { bot: User; card: MessageCard; suffix?: ReactNode }) {
  const details = useContext(MentionContext);
  const user = details?.members.find((m) => m.id === card.user);
  if (card.anime) return <AnimeCard bot={bot} card={card} pose={card.anime} user={user} suffix={suffix} />;
  return (
    <div className={cls('bot-card', card.big && 'big', card.video && 'music')} data-tone={card.tone} style={tint(bot)}>
      {card.video && (
        <span className="bot-card-backdrop" aria-hidden>
          <Cover video={card.video} />
        </span>
      )}
      <div className="bot-card-head">
        <span className="bot-card-art">
          {card.video ? (
            <>
              <Cover video={card.video} />
              {card.playing && <Bars />}
            </>
          ) : user ? (
            <Avatar user={user} size={card.big ? 88 : 48} animate />
          ) : (
            <span className="bot-card-icon" aria-hidden>
              {card.icon ?? '🤖'}
            </span>
          )}
        </span>
        <span className="bot-card-names">
          <strong className="bot-card-title">{card.title}</strong>
          {card.subtitle && <span className="bot-card-sub">{card.subtitle}</span>}
        </span>
        {card.badge && <span className="bot-card-badge">{card.badge}</span>}
      </div>
      {card.text && (
        <div className="bot-card-text">
          <RichText text={card.text} />
        </div>
      )}
      <CardBody card={card} suffix={suffix} />
    </div>
  );
}
