/**
 * Início › Comunidades › Erros de chamada (só a administração): o que falhou nas chamadas e lives de
 * todo mundo. Em cima, cada tipo de erro com quantas vezes e com quantas pessoas; embaixo, um por um,
 * com quem, onde, em que app e o texto técnico. Clicar num tipo filtra a lista.
 */
import { useEffect, useRef, useState } from 'react';
import { CircleAlert, LoaderCircle, RefreshCw, TriangleAlert } from 'lucide-react';
import { api } from '../api';
import type { User } from '../types';
import { cls, errorMessage, formatDateTime } from '../util';
import type { VoiceErrorKind } from '../voice/audit';
import { Avatar } from './Avatar';

const DAY = 24 * 60 * 60_000;
const PERIODS = [
  { days: 1, label: '24 horas' },
  { days: 7, label: '7 dias' },
  { days: 30, label: '30 dias' },
];
type Level = 'error' | 'warn';
const LEVELS: { id: Level | null; label: string }[] = [
  { id: null, label: 'Tudo' },
  { id: 'error', label: 'Só erros' },
  { id: 'warn', label: 'Só avisos' },
];

/** Nome do erro e o que ele costuma querer dizer. */
const KINDS: Record<VoiceErrorKind, [label: string, hint: string]> = {
  join_refused: ['Entrada recusada', 'O servidor não deixou entrar: canal cheio, sem permissão ou canal apagado.'],
  join_timeout: ['Servidor não respondeu ao entrar', 'O Concord demorou mais de 10 s para responder.'],
  join_failed: ['Falha ao entrar', 'O app não conseguiu nem pedir para entrar na chamada.'],
  media_connect: ['Não conectou ao áudio e vídeo', 'Entrou no canal, mas não chegou ao LiveKit: servidor fora do ar ou porta bloqueada na rede da pessoa.'],
  media_reconnecting: ['Áudio e vídeo reconectando', 'A mídia parou por um instante e o app tentou voltar sozinho.'],
  media_lost: ['Áudio e vídeo caíram', 'A conexão com o LiveKit caiu de vez e a pessoa saiu da chamada.'],
  socket_lost: ['Queda da conexão com o Concord', 'Várias pessoas no mesmo minuto: o servidor reiniciou. Uma só: a internet dela.'],
  peer_failed: ['Conexão direta falhou (P2P)', 'Duas pessoas não conseguiram se conectar, em geral por causa do roteador ou do firewall.'],
  negotiation: ['Negociação falhou (P2P)', 'Os dois apps não se entenderam ao combinar o áudio e o vídeo.'],
  publish: ['Não enviou áudio ou vídeo', 'O começo do texto diz o quê: mic, cam, screenVideo (live) ou screenAudio (som da live).'],
  subscribe: ['Não recebeu áudio ou vídeo', 'A pessoa não ouviu ou não viu alguém da chamada.'],
  mic: ['Microfone não abriu', 'NotAllowedError: permissão negada. NotReadableError: outro programa está usando. NotFoundError: não há microfone.'],
  mic_noise: ['Filtro do microfone falhou', 'A supressão de ruído ou a detecção de voz não carregou; a voz segue sem ela.'],
  camera: ['Câmera não abriu', 'NotAllowedError: permissão negada. NotReadableError: outro programa está usando.'],
  screen_start: ['Live não começou', 'A captura da tela falhou ao iniciar.'],
  screen_audio: ['Live sem som', 'A tela foi transmitida, mas o som do computador não.'],
  screen_frame: ['Falha na imagem da live', 'O app não conseguiu transformar a captura em vídeo.'],
  screen_ended: ['Live terminou sozinha', 'A captura parou: a janela transmitida foi fechada ou a captura falhou.'],
  tv: ['Modo TV falhou', 'A TV não conseguiu receber a live.'],
  companion: ['Celular como câmera falhou', 'A câmera do celular não entrou na chamada ou caiu.'],
  live_limited: ['Live com qualidade reduzida', 'Por 30 s seguidos o PC (CPU) ou a internet de quem transmite não deu conta.'],
  bad_network: ['Internet ruim', 'Por 20 s seguidos: ping acima de 300 ms, perda acima de 8% ou muita variação.'],
};
const labelOf = (kind: string) => KINDS[kind as VoiceErrorKind]?.[0] ?? kind;

interface Item {
  id: string;
  at: number;
  kind: VoiceErrorKind;
  level: Level;
  count: number;
  message: string;
  transport: 'livekit' | 'p2p' | null;
  platform: string;
  version: string;
  user: User;
  place: { private: boolean; server: string | null; channel: string | null };
}
interface View {
  people: number;
  kinds: { kind: VoiceErrorKind; level: Level; n: number; people: number; last: number }[];
  items: Item[];
  next: string | null;
}

const nf = (n: number) => n.toLocaleString('pt-BR');
const times = (n: number) => (n === 1 ? '1 vez' : `${nf(n)} vezes`);
const persons = (n: number) => (n === 1 ? '1 pessoa' : `${nf(n)} pessoas`);

function placeLabel(p: Item['place']) {
  if (p.private) return 'Chamada privada';
  return [p.server, p.channel].filter(Boolean).join(' › ') || 'Fora de canal';
}

function LevelIcon({ level }: { level: Level }) {
  return level === 'error' ? <CircleAlert size={16} className="ver-error" aria-label="Erro" /> : <TriangleAlert size={16} className="ver-warn" aria-label="Aviso" />;
}

export function VoiceErrorsView() {
  const [days, setDays] = useState(7);
  const [level, setLevel] = useState<Level | null>(null);
  const [kind, setKind] = useState<VoiceErrorKind | null>(null);
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [reload, setReload] = useState(0);
  /** só a resposta do último pedido vale */
  const asked = useRef(0);

  useEffect(() => {
    const t = window.setTimeout(() => setSearch(text.trim()), 300);
    return () => window.clearTimeout(t);
  }, [text]);

  const fetchPage = async (before?: string) => {
    const mine = ++asked.current;
    const p = new URLSearchParams({ from: String(Date.now() - days * DAY) });
    if (level) p.set('level', level);
    if (kind) p.set('kind', kind);
    if (search) p.set('q', search);
    if (before) p.set('before', before);
    setLoading(true);
    try {
      const v = await api<View>(`/admin/voice-errors?${p}`);
      if (mine !== asked.current) return;
      setView((old) => (before && old ? { ...v, items: [...old.items, ...v.items] } : v));
      setError(null);
    } catch (e) {
      if (mine === asked.current) setError(errorMessage(e));
    } finally {
      if (mine === asked.current) setLoading(false);
    }
  };

  useEffect(() => {
    void fetchPage();
    return () => {
      asked.current++;
    };
  }, [days, level, kind, search, reload]);

  const total = view?.kinds.reduce((sum, k) => sum + k.n, 0) ?? 0;
  const filtered = !!(level || kind || search);
  return (
    <div className="ast">
      <div className="ast-head">
        <div className="ast-title">
          <h2>Erros de chamada</h2>
          <span>{view ? `${times(total)}, com ${persons(view.people)}` : 'Chamadas e lives de todos os servidores'} · guardados por 30 dias</span>
        </div>
        <div className="audit-blocks ast-periods" role="group" aria-label="Período">
          {PERIODS.map((p) => (
            <button key={p.days} type="button" aria-pressed={p.days === days} className={cls('audit-block', p.days === days && 'active')} onClick={() => setDays(p.days)}>
              {p.label}
            </button>
          ))}
        </div>
        <button type="button" className="ast-export" disabled={loading} onClick={() => setReload((n) => n + 1)}>
          <RefreshCw size={15} className={cls(loading && 'spin')} /> Atualizar
        </button>
      </div>

      <div className="ver-filters">
        <input type="search" value={text} maxLength={80} onChange={(e) => setText(e.target.value)} placeholder="Pessoa, servidor, versão ou texto do erro" aria-label="Buscar nos erros" />
        <div className="audit-blocks ast-periods" role="group" aria-label="Gravidade">
          {LEVELS.map((l) => (
            <button key={l.label} type="button" aria-pressed={l.id === level} className={cls('audit-block', l.id === level && 'active')} onClick={() => { setLevel(l.id); setKind(null); }}>
              {l.label}
            </button>
          ))}
        </div>
      </div>

      {error && <div className="form-error">{error}</div>}
      {!view && !error && <LoaderCircle size={20} className="spin dim" />}
      {view && (
        <>
          {view.kinds.length > 0 && (
            <section className="ast-card">
              <div className="ast-card-head">
                <h3>Por tipo</h3>
                <span className="ast-sub">clique para ver só aquele tipo na lista</span>
              </div>
              <div className="ver-kinds">
                {view.kinds.map((k) => (
                  <button key={`${k.kind}:${k.level}`} type="button" aria-pressed={kind === k.kind} className={cls('ver-kind', kind === k.kind && 'active')} onClick={() => setKind(kind === k.kind ? null : k.kind)}>
                    <LevelIcon level={k.level} />
                    <span className="ver-kind-text">
                      <b>{labelOf(k.kind)}</b>
                      <span>{KINDS[k.kind]?.[1]}</span>
                    </span>
                    <span className="ver-kind-n">
                      <b>{times(k.n)}</b>
                      <span>{persons(k.people)}</span>
                    </span>
                  </button>
                ))}
              </div>
            </section>
          )}
          <section className="ast-card">
            <div className="ast-card-head">
              <h3>{kind ? labelOf(kind) : 'Um por um'}</h3>
              {kind && (
                <button type="button" className="audit-block" onClick={() => setKind(null)}>
                  Ver todos os tipos
                </button>
              )}
            </div>
            {view.items.length === 0 ? (
              <p className="dim small">{filtered ? 'Nenhum erro com esses filtros.' : 'Nenhum erro de chamada no período.'}</p>
            ) : (
              <ul className="ver-list">
                {view.items.map((e) => (
                  <li key={e.id}>
                    <Avatar user={e.user} size={28} />
                    <div className="ver-item">
                      <div className="ver-item-head">
                        <LevelIcon level={e.level} />
                        <b>{labelOf(e.kind)}</b>
                        {e.count > 1 && <span className="ver-count">{times(e.count)}</span>}
                        <time dateTime={new Date(e.at).toISOString()}>{formatDateTime(e.at)}</time>
                      </div>
                      <span className="ver-meta">
                        {[e.user.displayName, placeLabel(e.place), e.platform, e.version && `v${e.version}`, e.transport === 'p2p' ? 'P2P' : e.transport === 'livekit' ? 'LiveKit' : ''].filter(Boolean).join(' · ')}
                      </span>
                      {e.message && <code>{e.message}</code>}
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {view.next && (
              <button type="button" className="ast-export ver-more" disabled={loading} onClick={() => void fetchPage(view.next!)}>
                Mostrar mais
              </button>
            )}
          </section>
        </>
      )}
    </div>
  );
}
