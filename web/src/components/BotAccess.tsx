/**
 * Autorização para criar bots: o pedido (em Meus bots), o atalho de conectar o GitHub (libera na
 * hora), o guia de como fazer e ligar um bot (que aparece depois de liberado) e o painel da
 * administração que aprova ou recusa os pedidos.
 */
import { useCallback, useEffect, useState } from 'react';
import { Check, Copy, LoaderCircle, X } from 'lucide-react';
import { api } from '../api';
import { startOAuth } from '../actions';
import { useBotAccess, type BotAccess, type BotRequest } from '../botLinks';
import { toast, useOAuth } from '../state';
import { cls, errorMessage } from '../util';
import { Avatar } from './Avatar';
import { OAuthIcon } from './OAuthIcon';

const day = (ms: number | null) => (ms ? new Date(ms).toLocaleDateString('pt-BR') : '');

function copy(text: string, what: string) {
  void navigator.clipboard
    .writeText(text)
    .then(() => toast(`${what} copiado.`))
    .catch(() => toast(`Selecione e copie o ${what.toLowerCase()} manualmente.`));
}

// ---------------------------------------------------------------------------
// Pedido (Meus bots)
// ---------------------------------------------------------------------------

/** Atalho: conectar o GitHub libera criar bots na hora (e dá a insígnia Dev). Só se o servidor tiver o GitHub. */
function GithubShortcut() {
  const [configured, setConfigured] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    api<{ providers: string[] }>('/auth/oauth/providers').then(
      (r) => alive && setConfigured(r.providers.includes('github')),
      () => {},
    );
    return () => {
      alive = false;
    };
  }, []);
  if (!configured) return null;
  const connect = async () => {
    setBusy(true);
    try {
      await startOAuth('github', 'link');
      // No app desktop a página fica: o navegador abre e o app espera a volta.
      if (useOAuth.getState().waiting) setBusy(false);
    } catch (err) {
      toast(errorMessage(err));
      setBusy(false);
    }
  };
  return (
    <div className="bot-access-github">
      <p>
        Tem conta no GitHub? Conecte ela ao Concord e a criação de bots libera na hora, sem esperar a aprovação. Você ganha
        também a insígnia <strong>Dev</strong>. Desconectar depois tira as duas coisas (os bots que você já criou continuam).
      </p>
      <button type="button" className="btn" disabled={busy} onClick={() => void connect()}>
        {busy ? <LoaderCircle size={16} className="spin" /> : <OAuthIcon provider="github" size={16} />} Conectar o GitHub
      </button>
    </div>
  );
}

export function BotAccessRequest({ access }: { access: BotAccess }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (access.status === 'pending') {
    return (
      <div className="bot-access" role="status">
        <strong>Pedido enviado</strong>
        <p>
          Você pediu para criar bots em {day(access.requestedAt)}. Assim que a administração aprovar, esta tela libera a
          criação do bot, com o token e o guia de como ligá-lo. Você recebe um aviso.
        </p>
        {access.reason && <blockquote className="bot-access-reason">{access.reason}</blockquote>}
        <GithubShortcut />
      </div>
    );
  }

  const send = async () => {
    setBusy(true);
    setError('');
    try {
      const next = await api<BotAccess>('/bots/access', { method: 'POST', body: { reason } });
      useBotAccess.setState({ access: next });
      setReason('');
      toast('Pedido enviado para a administração.');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="bot-access"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <strong>Peça autorização para criar bots</strong>
      <p>
        Para criar bots no Concord, a administração precisa liberar a sua conta. Conte para que é o bot. Quando o pedido for
        aprovado, você cria o bot aqui, recebe o token dele e um guia de como fazer e ligar o bot.
      </p>
      {access.status === 'none' && <GithubShortcut />}
      {access.status === 'denied' && (
        <p className="form-error">
          Seu último pedido foi recusado{access.decidedAt ? ` em ${day(access.decidedAt)}` : ''}. Você pode pedir de novo,
          explicando melhor para que é o bot.
        </p>
      )}
      <label className="field">
        <span>Para que é o bot?</span>
        <textarea
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          maxLength={500}
          rows={3}
          placeholder="ex.: um bot de música e de enquetes para o servidor da minha turma"
          disabled={busy}
          required
        />
      </label>
      <button className="btn primary" disabled={busy || reason.trim().length < 10}>
        {busy && <LoaderCircle size={16} className="spin" />} Pedir autorização
      </button>
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
    </form>
  );
}

// ---------------------------------------------------------------------------
// Guia: como fazer, ligar e adicionar o bot
// ---------------------------------------------------------------------------

const exampleBot = (site: string) => `import { io } from 'socket.io-client';

const SITE = '${site}';
const TOKEN = process.env.BOT_TOKEN;
const headers = { Authorization: \`Bot \${TOKEN}\`, 'Content-Type': 'application/json' };

// Quem é o bot (para não responder a si mesmo).
const me = await fetch(\`\${SITE}/api/auth/me\`, { headers }).then((r) => r.json());

// Tempo real: as mensagens dos servidores onde o bot está chegam aqui.
const socket = io(SITE, { auth: { token: \`Bot \${TOKEN}\` }, transports: ['websocket'] });
socket.on('connect', () => console.log(\`\${me.displayName} está online!\`));
socket.on('connect_error', (err) => console.error('Não conectou:', err.message));

socket.on('message:new', async (msg) => {
  if (msg.author.id === me.id) return;
  if (msg.content === '!ping') {
    await fetch(\`\${SITE}/api/channels/\${msg.channelId}/messages\`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ content: 'Pong! 🏓', replyTo: msg.id }),
    });
  }
});
`;

function Code({ children, label }: { children: string; label?: string }) {
  return (
    <div className="bot-guide-code">
      <pre>
        <code>{children}</code>
      </pre>
      {label && (
        <button type="button" className="btn ghost sm" onClick={() => copy(children, label)}>
          <Copy size={14} /> Copiar
        </button>
      )}
    </div>
  );
}

export function BotGuide({ open }: { open: boolean }) {
  const site = window.location.origin;
  return (
    <details className="bot-guide" open={open}>
      <summary>Como fazer, ligar e adicionar o seu bot</summary>
      <ol>
        <li>
          <strong>Crie o bot</strong> aqui em cima e copie o token: ele aparece uma vez só. O bot fica ligado à sua conta:
          só você vê o token, troca o nome e a foto, gera outro token ou apaga o bot. Se o token vazar, gere outro.
        </li>
        <li>
          <strong>Programe o bot.</strong> Ele usa a mesma API do app, com o cabeçalho{' '}
          <code>Authorization: Bot SEU_TOKEN</code>, e recebe as mensagens em tempo real pelo Socket.IO. Um exemplo em
          Node.js (versão 18 ou mais nova), que responde <code>!ping</code>:
          <Code>{'mkdir meu-bot\ncd meu-bot\nnpm init -y\nnpm install socket.io-client'}</Code>
          <span className="small dim">
            Salve como <code>bot.mjs</code>:
          </span>
          <Code label="Código">{exampleBot(site)}</Code>
        </li>
        <li>
          <strong>Ligue o bot.</strong> No terminal, dentro da pasta do bot:
          <Code>{'# Windows (PowerShell)\n$env:BOT_TOKEN="cole_o_token_aqui"; node bot.mjs\n\n# Linux ou Mac\nBOT_TOKEN=cole_o_token_aqui node bot.mjs'}</Code>
          O bot fica <strong>online só enquanto esse programa estiver rodando</strong>: no seu computador ou num servidor
          (uma VPS, o Easypanel...). Fechou o programa ou desligou o PC, o bot fica offline.
        </li>
        <li>
          <strong>Adicione a um servidor.</strong> Clique em <strong>Link para adicionar</strong> no bot, escolha o que ele pode
          fazer e abra o link. Lá você escolhe o servidor (precisa ter <em>Gerenciar servidor</em> nele) e confirma. O bot
          entra como membro, com um cargo com o nome dele. Se o bot for público, mande o link para quem quiser adicionar.
        </li>
      </ol>
      <p className="small dim">
        O bot age como um membro: as permissões do cargo dele valem, e ele pode mandar até 8 mensagens a cada 5 segundos
        em cada canal. Bots não usam mensagens diretas, amizades nem convites. Para guardar dados sem precisar de disco, use{' '}
        <code>GET</code>/<code>PUT {site}/api/bots/@me/storage</code> com <code>{'{ "data": ... }'}</code> (até 5 MB).
      </p>
    </details>
  );
}

// ---------------------------------------------------------------------------
// Painel da administração
// ---------------------------------------------------------------------------

const STATUS_LABEL: Record<BotRequest['status'], string> = {
  none: '',
  pending: 'Esperando',
  approved: 'Aprovado',
  denied: 'Recusado',
};

export function AdminBotRequestsPanel() {
  const tick = useBotAccess((s) => s.adminTick);
  const [rows, setRows] = useState<BotRequest[] | null>(null);
  const [filter, setFilter] = useState<'pending' | 'all'>('pending');
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    api<BotRequest[]>('/admin/bot-requests')
      .then(setRows)
      .catch((err) => toast(errorMessage(err)));
  }, []);

  useEffect(load, [load, tick]);

  const decide = async (row: BotRequest, approve: boolean) => {
    setBusy(row.user.id);
    try {
      const next = await api<BotAccess>(`/admin/bot-requests/${encodeURIComponent(row.user.id)}`, {
        method: 'POST',
        body: { approve },
      });
      setRows((list) => list?.map((r) => (r.user.id === row.user.id ? { ...r, ...next } : r)) ?? null);
      toast(approve ? `${row.user.displayName} já pode criar bots.` : `Pedido de ${row.user.displayName} recusado.`);
    } catch (err) {
      toast(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const pending = (rows ?? []).filter((r) => r.status === 'pending');
  const shown = filter === 'pending' ? pending : (rows ?? []);

  return (
    <div className="admin-games admin-bot-requests">
      <h3>Pedidos para criar bots</h3>
      <p className="field-note">
        Quem quer criar bots pede aqui, em Meus bots. Aprovado, a pessoa cria os bots dela e recebe o token e o guia.
        Recusar ou revogar não apaga os bots que ela já tem: só impede criar outros.
      </p>
      <div className="admin-filters">
        <button type="button" className={cls('admin-filter', filter === 'pending' && 'active')} onClick={() => setFilter('pending')}>
          Esperando <span className="admin-count">{pending.length}</span>
        </button>
        <button type="button" className={cls('admin-filter', filter === 'all' && 'active')} onClick={() => setFilter('all')}>
          Todos <span className="admin-count">{rows?.length ?? 0}</span>
        </button>
      </div>
      {rows === null ? (
        <p role="status">Carregando pedidos…</p>
      ) : shown.length === 0 ? (
        <p className="dim small">{filter === 'pending' ? 'Nenhum pedido esperando.' : 'Ninguém pediu ainda.'}</p>
      ) : (
        <ul className="admin-bot-list">
          {shown.map((r) => (
            <li key={r.user.id} className="admin-game">
              <div className="bot-row">
                <Avatar user={r.user} size={36} />
                <div>
                  <strong>{r.user.displayName}</strong> <span className="dim small">@{r.user.username}</span>
                  <p className="small dim">
                    <span className={cls('bot-access-status', r.status)}>{STATUS_LABEL[r.status]}</span>
                    {r.via === 'github' ? ` pelo GitHub em ${day(r.decidedAt)}` : <> · pediu em {day(r.requestedAt)}</>}
                    {r.bots ? ` · ${r.bots === 1 ? '1 bot' : `${r.bots} bots`}` : ''}
                  </p>
                </div>
              </div>
              {r.reason && <blockquote className="bot-access-reason">{r.reason}</blockquote>}
              <div className="webhook-actions">
                {r.status !== 'approved' && (
                  <button className="btn primary sm" disabled={busy === r.user.id} onClick={() => void decide(r, true)}>
                    <Check size={14} /> Aprovar
                  </button>
                )}
                {r.status !== 'denied' && (
                  <button className="btn danger sm" disabled={busy === r.user.id} onClick={() => void decide(r, false)}>
                    <X size={14} /> {r.status === 'approved' ? 'Revogar' : 'Recusar'}
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
