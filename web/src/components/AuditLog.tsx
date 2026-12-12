/**
 * Registro de auditoria (MD2): lista de quem mudou o quê no servidor, com filtros
 * por pessoa e por tipo de ação. Cada linha diz a ação em português e, embaixo, os
 * detalhes do que mudou.
 */
import { INVITE_AGES } from './Invites';
import { slowmodeLabel } from '../slowmode';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { LoaderCircle, ScrollText } from 'lucide-react';
import { listAuditLog } from '../actions';
import { PERMISSION_GROUPS } from '../permissions';
import type { AuditEntry, ServerDetails, User } from '../types';
import { errorMessage, formatDateTime, formatUntil } from '../util';
import { Avatar } from './Avatar';

/** Blocos do registro: cada um junta um tipo de acontecimento. */
const BLOCKS: { value: string; label: string }[] = [
  { value: '', label: 'Tudo' },
  { value: 'member.join,member.leave', label: 'Entradas e saídas' },
  { value: 'member.kick,member.ban,member.unban,member.timeout,member.voice,member.disconnect,automod.trigger', label: 'Moderação' },
  { value: 'message.', label: 'Mensagens e arquivos' },
  { value: 'voice.', label: 'Chamadas' },
  { value: 'member.roles,member.nickname,role.', label: 'Cargos e apelidos' },
  { value: 'server.,channel.,emoji.,sound.,activity.,invite.,webhook.,automod.create,automod.update,automod.delete', label: 'Configurações' },
];

const PERM_LABEL = new Map(PERMISSION_GROUPS.flatMap((g) => g.items.map((i) => [i.flag, i.label] as const)));

function bitsOf(n: number): number[] {
  const out: number[] = [];
  for (let bit = 1; bit > 0 && bit <= n; bit <<= 1) if (n & bit) out.push(bit);
  return out;
}
const permNames = (n: number) => bitsOf(n).map((b) => PERM_LABEL.get(b) ?? `bit ${Math.log2(b)}`).join(', ');

export function AuditLogTab({ details }: { details: ServerDetails }) {
  const serverId = details.server.id;
  const [entries, setEntries] = useState<AuditEntry[] | null>(null);
  const [users, setUsers] = useState<Map<string, User>>(new Map());
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actorId, setActorId] = useState('');
  const [action, setAction] = useState('');

  async function load(before?: string) {
    setLoading(true);
    try {
      const page = await listAuditLog(serverId, { before, actorId, action });
      setEntries((list) => (before ? [...(list ?? []), ...page.entries] : page.entries));
      setUsers((m) => new Map([...(before ? m : []), ...page.users.map((u) => [u.id, u] as const)]));
      setHasMore(page.hasMore);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setEntries(null);
    void load();
  }, [serverId, actorId, action]);

  const people = useMemo(
    () => [...details.members].sort((a, b) => a.displayName.localeCompare(b.displayName)),
    [details.members],
  );

  /** Nome atual (com apelido) de quem ainda está no servidor; senão o guardado. */
  const nameOf = (id: string | null, fallback?: string | null) =>
    (id && details.members.find((m) => m.id === id)?.displayName) || (id && users.get(id)?.displayName) || fallback || 'alguém';

  return (
    <div className="audit">
      <div className="audit-blocks" role="tablist">
        {BLOCKS.map((f) => (
          <button key={f.value} type="button" role="tab" aria-selected={action === f.value} className={action === f.value ? 'audit-block active' : 'audit-block'} onClick={() => setAction(f.value)}>
            {f.label}
          </button>
        ))}
      </div>
      <div className="audit-filters">
        <select aria-label="Filtrar por pessoa" value={actorId} onChange={(e) => setActorId(e.target.value)}>
          <option value="">Todas as pessoas</option>
          {people.map((m) => (
            <option key={m.id} value={m.id}>
              {m.displayName}
            </option>
          ))}
        </select>
      </div>

      {error && <div className="form-error">{error}</div>}
      {!entries && !error && <LoaderCircle size={20} className="spin dim" />}
      {entries && entries.length === 0 && (
        <div className="audit-empty dim">
          <ScrollText size={28} />
          <p>{actorId || action ? 'Nada encontrado neste bloco.' : 'Nada registrado ainda. As mudanças no servidor aparecem aqui.'}</p>
        </div>
      )}

      <ul className="audit-list">
        {entries?.map((e) => {
          const actor = (e.actorId && (details.members.find((m) => m.id === e.actorId) ?? users.get(e.actorId))) || null;
          const { text, lines } = describe(e, details, nameOf);
          return (
            <li key={e.id} className="audit-entry">
              {actor ? <Avatar user={actor} size={32} /> : <span className="audit-avatar-gap" />}
              <div className="audit-main">
                <div className="audit-text">
                  <strong>{nameOf(e.actorId, 'Conta removida')}</strong> {text}
                </div>
                {lines.length > 0 && (
                  <ul className="audit-changes">
                    {lines.map((l, i) => (
                      <li key={i}>{l}</li>
                    ))}
                  </ul>
                )}
                <div className="dim small">{formatDateTime(e.createdAt)}</div>
              </div>
            </li>
          );
        })}
      </ul>

      {hasMore && entries && (
        <button className="btn ghost audit-more" disabled={loading} onClick={() => void load(entries[entries.length - 1].id)}>
          {loading ? 'Carregando…' : 'Carregar mais'}
        </button>
      )}
    </div>
  );
}

type NameOf = (id: string | null, fallback?: string | null) => string;

const b = (s: ReactNode) => <strong>{s}</strong>;
const show = (v: unknown) => (v === null || v === undefined || v === '' ? <em className="dim">vazio</em> : String(v));
const yesNo = (v: unknown) => (v ? 'sim' : 'não');

function change(e: AuditEntry, key: string) {
  return e.changes.find((c) => c.key === key);
}

/** "o canal #x" ou, com `em`, "no canal #x" (e o mesmo para voz e categoria). */
function channelLabel(type: unknown, name: string | null, em = false) {
  if (type === 'category') return <>{em ? 'na' : 'a'} categoria {b(name ?? '?')}</>;
  if (type === 'voice') return <>{em ? 'no' : 'o'} canal de voz {b(name ?? '?')}</>;
  return <>{em ? 'no' : 'o'} canal {b(`#${name ?? '?'}`)}</>;
}

function describe(e: AuditEntry, details: ServerDetails, nameOf: NameOf): { text: ReactNode; lines: ReactNode[] } {
  const target = e.target;
  const who = b(target.type === 'member' ? nameOf(target.id, target.name) : (target.name ?? '?'));
  const lines: ReactNode[] = [];
  const liveType = details.channels.find((c) => c.id === target.id)?.type;

  switch (e.action) {
    case 'server.update': {
      for (const c of e.changes) {
        if (c.key === 'name') lines.push(<>Nome: {show(c.old)} → {show(c.new)}</>);
        if (c.key === 'system_channel') {
          const name = (id: unknown) => (id ? `#${details.channels.find((x) => x.id === id)?.name ?? 'canal excluído'}` : 'nenhum');
          lines.push(<>Canal dos avisos: {name(c.old)} → {name(c.new)}</>);
        }
        if (c.key === 'system_join') lines.push(<>Avisar quando alguém entrar: {c.new ? 'ligado' : 'desligado'}</>);
        if (c.key === 'afk_channel') {
          const name = (id: unknown) => (id ? (details.channels.find((x) => x.id === id)?.name ?? 'canal excluído') : 'nenhum');
          lines.push(<>Canal de ausentes: {name(c.old)} → {name(c.new)}</>);
        }
        if (c.key === 'afk_timeout') lines.push(<>Tempo até ausente: {Number(c.old) / 60} min → {Number(c.new) / 60} min</>);
        if (c.key === 'sound_max') lines.push(<>Duração máxima dos sons: {Number(c.old) / 1000} s → {Number(c.new) / 1000} s</>);
      }
      const renamed = e.changes.some((c) => c.key === 'name');
      return { text: renamed && e.changes.length === 1 ? 'renomeou o servidor' : 'mudou as configurações do servidor', lines };
    }
    case 'server.icon':
      return { text: change(e, 'icon')?.new ? 'trocou o ícone do servidor' : 'removeu o ícone do servidor', lines };
    case 'office.map':
      return { text: 'editou o mapa do escritório', lines };
    case 'server.invite':
      return { text: 'gerou um novo link de convite (o antigo parou de funcionar)', lines };
    case 'bot.add':
      return { text: <>adicionou o bot {b(target.name ?? '?')}</>, lines };
    case 'webhook.create':
      return { text: <>criou o webhook {b(target.name ?? '?')}</>, lines };
    case 'webhook.rotate':
      return { text: <>renovou o endereço do webhook {b(target.name ?? '?')}</>, lines };
    case 'webhook.delete':
      return { text: <>revogou o webhook {b(target.name ?? '?')}</>, lines };
    case 'invite.create': {
      const age = Number(change(e, 'maxAge')?.new ?? 0);
      const uses = Number(change(e, 'maxUses')?.new ?? 0);
      lines.push(<>Validade: {age ? (INVITE_AGES.find(([v]) => v === age)?.[1] ?? `${age} s`) : 'nunca expira'}</>);
      lines.push(<>Usos: {uses || 'sem limite'}</>);
      if (change(e, 'temporary')?.new) lines.push('Acesso temporário');
      return { text: <>criou o convite {b(target.name ?? '?')}</>, lines };
    }
    case 'invite.delete':
      lines.push(<>Usado {Number(change(e, 'uses')?.new ?? 0)} vez(es)</>);
      return { text: <>revogou o convite {b(target.name ?? '?')}</>, lines };

    case 'server.owner':
      return { text: <>passou o servidor para {b(target.name ?? 'alguém')}</>, lines };
    case 'emoji.create':
      return { text: <>enviou o emoji {b(`:${target.name ?? 'emoji'}:`)}</>, lines };
    case 'emoji.update': {
      const c = change(e, 'name');
      return { text: <>renomeou o emoji {b(`:${String(c?.old ?? '')}:`)} para {b(`:${String(c?.new ?? '')}:`)}</>, lines };
    }
    case 'emoji.delete':
      return { text: <>apagou o emoji {b(`:${target.name ?? 'emoji'}:`)}</>, lines };
    case 'sound.create':
      return { text: <>enviou o som {b(target.name ?? 'som')}</>, lines };
    case 'sound.update':
      for (const c of e.changes) {
        if (c.key === 'name') lines.push(<>Nome: {show(c.old)} → {show(c.new)}</>);
        if (c.key === 'emoji') lines.push(<>Emoji: {show(c.old)} → {show(c.new)}</>);
        if (c.key === 'channel') lines.push(<>Onde vale: {c.old ? `canal ${String(c.old)}` : 'servidor todo'} → {c.new ? `canal ${String(c.new)}` : 'servidor todo'}</>);
        if (c.key === 'volume') lines.push(<>Volume: {Math.round(Number(c.old) * 100)}% → {Math.round(Number(c.new) * 100)}%</>);
      }
      return { text: <>editou o som {b(target.name ?? 'som')}</>, lines };
    case 'sound.delete':
      return { text: <>apagou o som {b(target.name ?? 'som')}</>, lines };
    case 'activity.create':
      return { text: <>enviou o jogo {b(target.name ?? 'jogo')} para as atividades</>, lines };
    case 'activity.delete':
      return { text: <>apagou o jogo {b(target.name ?? 'jogo')} das atividades</>, lines };
    case 'automod.create':
      return { text: <>criou a regra do filtro automático {b(target.name ?? '?')}</>, lines };
    case 'automod.update':
      for (const c of e.changes) {
        if (c.key === 'enabled') lines.push(c.new ? 'Ligou a regra' : 'Desligou a regra');
        if (c.key === 'name') lines.push(<>Nome: {show(c.old)} → {show(c.new)}</>);
        if (c.key === 'config') lines.push('Mudou o que a regra procura');
        if (c.key === 'block') lines.push(c.new ? 'Passou a bloquear' : 'Deixou de bloquear');
      }
      return { text: <>editou a regra do filtro automático {b(target.name ?? '?')}</>, lines };
    case 'automod.delete':
      return { text: <>excluiu a regra do filtro automático {b(target.name ?? '?')}</>, lines };
    case 'automod.trigger': {
      const ch = change(e, 'channel')?.new as { name?: string } | undefined;
      const why = change(e, 'reason')?.new;
      if (why) lines.push(<>Motivo: {String(why)}</>);
      if (change(e, 'timeoutUntil')?.new) lines.push(<>Castigo até {formatDateTime(Number(change(e, 'timeoutUntil')!.new))}</>);
      return {
        text: (
          <>
            teve uma mensagem {change(e, 'blocked')?.new ? 'bloqueada' : 'sinalizada'} pela regra {b(target.name ?? '?')} em {b(`#${ch?.name ?? '?'}`)}
          </>
        ),
        lines,
      };
    }
    case 'channel.create':
      if (change(e, 'private')?.new) lines.push('Privado');
      return { text: <>criou {channelLabel(change(e, 'type')?.new, target.name)}</>, lines };
    case 'channel.delete':
      return { text: <>excluiu {channelLabel(change(e, 'type')?.old, target.name)}</>, lines };
    case 'channel.update':
      for (const c of e.changes) {
        if (c.key === 'name') lines.push(<>Nome: {show(c.old)} → {show(c.new)}</>);
        if (c.key === 'topic') lines.push(<>Tópico: {show(c.old)} → {show(c.new)}</>);
        if (c.key === 'userLimit') lines.push(<>Limite de pessoas: {Number(c.old) || 'sem limite'} → {Number(c.new) || 'sem limite'}</>);
        if (c.key === 'bitrate') lines.push(<>Qualidade do áudio: {Number(c.old) / 1000} kbps → {Number(c.new) / 1000} kbps</>);
        if (c.key === 'slowmode') lines.push(<>Modo lento: {slowmodeLabel(Number(c.old ?? 0))} → {slowmodeLabel(Number(c.new ?? 0))}</>);
        if (c.key === 'parent') lines.push(<>Categoria: {c.old ? String(c.old) : 'nenhuma'} → {c.new ? String(c.new) : 'nenhuma'}</>);
      }
      return { text: <>editou {channelLabel(liveType, target.name)}</>, lines };
    case 'channel.permissions': {
      const t = change(e, 'target')?.new as { type?: string; id?: string; name?: string } | undefined;
      const forWho = t?.type === 'member' ? nameOf(t.id ?? null, t.name) : (t?.name ?? '?');
      const before = { allow: Number(change(e, 'allow')?.old ?? 0), deny: Number(change(e, 'deny')?.old ?? 0) };
      const after = { allow: Number(change(e, 'allow')?.new ?? 0), deny: Number(change(e, 'deny')?.new ?? 0) };
      const allowed = after.allow & ~before.allow;
      const denied = after.deny & ~before.deny;
      const reset = (before.allow | before.deny) & ~(after.allow | after.deny);
      if (allowed) lines.push(<>Liberou: {permNames(allowed)}</>);
      if (denied) lines.push(<>Negou: {permNames(denied)}</>);
      if (reset) lines.push(<>Voltou ao padrão: {permNames(reset)}</>);
      return { text: <>mudou as permissões de {b(forWho)} {channelLabel(liveType, target.name, true)}</>, lines };
    }

    case 'role.create':
    case 'role.update':
      for (const c of e.changes) {
        if (c.key === 'name' && e.action === 'role.update') lines.push(<>Nome: {show(c.old)} → {show(c.new)}</>);
        if (c.key === 'color') {
          lines.push(
            <>
              Cor: <Swatch color={c.old} /> → <Swatch color={c.new} />
            </>,
          );
        }
        if (c.key === 'permissions') {
          const on = Number(c.new ?? 0) & ~Number(c.old ?? 0);
          const off = Number(c.old ?? 0) & ~Number(c.new ?? 0);
          if (on) lines.push(<>Ligou: {permNames(on)}</>);
          if (off) lines.push(<>Desligou: {permNames(off)}</>);
        }
        if (c.key === 'hoist' && (e.action === 'role.update' || c.new)) lines.push(<>Mostrar separado na lista: {yesNo(c.new)}</>);
        if (c.key === 'mentionable' && (e.action === 'role.update' || c.new)) lines.push(<>Qualquer pessoa pode mencionar: {yesNo(c.new)}</>);
      }
      return { text: <>{e.action === 'role.create' ? 'criou' : 'editou'} o cargo {who}</>, lines };
    case 'role.delete':
      return { text: <>excluiu o cargo {who}</>, lines };

    case 'member.roles': {
      const names = (v: unknown) => (Array.isArray(v) ? v.map((r: { name?: string }) => r.name ?? '?').join(', ') : '');
      const added = change(e, 'added');
      const removed = change(e, 'removed');
      if (added) lines.push(<>Adicionou: {names(added.new)}</>);
      if (removed) lines.push(<>Removeu: {names(removed.old)}</>);
      return { text: <>mudou os cargos de {who}</>, lines };
    }
    case 'member.nickname': {
      const c = change(e, 'nickname');
      lines.push(
        <>
          {c?.old ? String(c.old) : <em className="dim">sem apelido</em>} → {c?.new ? String(c.new) : <em className="dim">sem apelido</em>}
        </>,
      );
      return { text: e.actorId === target.id ? 'mudou o próprio apelido' : <>mudou o apelido de {who}</>, lines };
    }
    case 'member.kick':
      return { text: <>expulsou {who}</>, lines };
    case 'member.ban': {
      if (e.reason) lines.push(<>Motivo: {e.reason}</>);
      const hours = Number(change(e, 'deleteHours')?.new ?? 0);
      if (hours) {
        const n = Number(change(e, 'deleted')?.new ?? 0);
        lines.push(<>Apagou {n === 1 ? '1 mensagem' : `${n} mensagens`} {hours >= 24 ? `dos últimos ${hours / 24} dia(s)` : `das últimas ${hours} h`}</>);
      }
      return { text: <>baniu {who}</>, lines };
    }
    case 'member.unban':
      return { text: <>removeu o banimento de {who}</>, lines };
    case 'member.timeout': {
      const until = change(e, 'until')?.new;
      if (typeof until === 'number') return { text: <>pôs {who} de castigo até {formatUntil(until)}</>, lines };
      return { text: <>tirou {who} do castigo</>, lines };
    }
    case 'member.voice': {
      const parts: ReactNode[] = [];
      for (const c of e.changes) {
        if (c.key === 'mute') parts.push(c.new ? 'silenciou' : 'tirou o silenciamento de');
        if (c.key === 'deaf') parts.push(c.new ? 'ensurdeceu' : 'tirou o ensurdecimento de');
        if (c.key === 'channel') {
          const to = (c.new as { name?: string } | null)?.name ?? '?';
          lines.push(<>Moveu para {b(to)}</>);
        }
      }
      if (!parts.length) return { text: <>moveu {who} de canal de voz</>, lines };
      return { text: <>{parts.join(' e ')} {who} nas chamadas do servidor</>, lines };
    }
    case 'member.disconnect':
      return { text: <>desconectou {who} da chamada</>, lines };

    case 'message.bulk_delete': {
      const n = Number(change(e, 'count')?.new ?? 0);
      return { text: <>apagou {n === 1 ? '1 mensagem' : `${n} mensagens`} de uma vez em {b(`#${target.name ?? '?'}`)}</>, lines };
    }
    case 'message.attachment_delete': {
      const ch = change(e, 'channel')?.new as { name?: string } | undefined;
      const file = change(e, 'file')?.new as string | undefined;
      if (e.actorId === target.id) return { text: <>apagou {file ? b(file) : 'um anexo'} que tinha mandado em {b(`#${ch?.name ?? '?'}`)}</>, lines };
      return { text: <>apagou {file ? b(file) : 'um anexo'} de uma mensagem de {who} em {b(`#${ch?.name ?? '?'}`)}</>, lines };
    }
    case 'message.delete': {
      const ch = change(e, 'channel')?.new as { name?: string } | undefined;
      const text = change(e, 'content')?.old;
      const files = change(e, 'files')?.old;
      if (text) lines.push(<>Texto: “{String(text)}”</>);
      if (Array.isArray(files) && files.length) lines.push(<>Arquivos: {files.join(', ')}</>);
      const own = e.actorId === target.id;
      return { text: own ? <>apagou a própria mensagem em {b(`#${ch?.name ?? '?'}`)}</> : <>apagou uma mensagem de {who} em {b(`#${ch?.name ?? '?'}`)}</>, lines };
    }
    case 'message.edit': {
      const ch = change(e, 'channel')?.new as { name?: string } | undefined;
      const c = change(e, 'content');
      lines.push(<>Antes: “{show(c?.old)}”</>);
      lines.push(<>Depois: “{show(c?.new)}”</>);
      return { text: <>editou a própria mensagem em {b(`#${ch?.name ?? '?'}`)}</>, lines };
    }
    case 'member.join': {
      const code = change(e, 'invite')?.new;
      if (code) lines.push(<>Convite: {String(code)}</>);
      return { text: 'entrou no servidor', lines };
    }
    case 'member.leave':
      return { text: change(e, 'temporary')?.new ? 'saiu do servidor (o acesso temporário terminou)' : 'saiu do servidor', lines };
    case 'voice.join':
    case 'voice.leave': {
      const ch = change(e, 'channel')?.new as { name?: string } | undefined;
      const ms = Number(change(e, 'duration')?.new ?? 0);
      if (ms) lines.push(<>Ficou {durationLabel(ms)}</>);
      return { text: <>{e.action === 'voice.join' ? 'entrou na chamada' : 'saiu da chamada'} {b(ch?.name ?? '?')}</>, lines };
    }
    case 'message.pin':
    case 'message.unpin': {
      const ch = change(e, 'channel')?.new as { name?: string } | undefined;
      return {
        text: (
          <>
            {e.action === 'message.pin' ? 'fixou' : 'desafixou'} uma mensagem de {who} em {b(`#${ch?.name ?? '?'}`)}
          </>
        ),
        lines,
      };
    }
    case 'message.reactions_clear': {
      const ch = change(e, 'channel')?.new as { name?: string } | undefined;
      return { text: <>limpou as reações de uma mensagem em {b(`#${ch?.name ?? '?'}`)}</>, lines };
    }
  }
  return { text: e.action, lines };
}

/** 3700000 → "1 h 1 min". */
export function durationLabel(ms: number) {
  const min = Math.round(ms / 60000);
  if (min < 1) return 'menos de 1 min';
  const h = Math.floor(min / 60);
  return h ? `${h} h${min % 60 ? ` ${min % 60} min` : ''}` : `${min} min`;
}

function Swatch({ color }: { color: unknown }) {
  if (typeof color !== 'string') return <em className="dim">sem cor</em>;
  return (
    <span className="audit-swatch">
      <span className="role-dot" style={{ background: color }} />
      {color}
    </span>
  );
}
