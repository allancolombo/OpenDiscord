import { customEmojiToken } from './markdown';
/**
 * Menções: na mensagem ficam marcadores (<@id> pessoa, <@&id> cargo, <#id> canal,
 * @everyone, @here). Na caixa de texto a pessoa vê e digita nomes ("@Ana", "#geral");
 * a conversão acontece ao enviar e ao começar a editar.
 */
import type { Channel, Member, Message, Role, ServerDetails, User } from './types';

export type MentionItem =
  | { kind: 'member'; id: string; label: string; sub: string; member: Member }
  | { kind: 'role'; id: string; label: string; sub: string; color: string | null }
  | { kind: 'channel'; id: string; label: string; sub: string }
  | { kind: 'everyone'; id: 'everyone' | 'here'; label: string; sub: string };

/** Nome mostrado → marcador, para o que foi escolhido nas sugestões. */
export type Picks = Map<string, string>;

export const tokenOf = (item: MentionItem) =>
  item.kind === 'member'
    ? `<@${item.id}>`
    : item.kind === 'role'
      ? `<@&${item.id}>`
      : item.kind === 'channel'
        ? `<#${item.id}>`
        : `@${item.id}`;

const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();

/** O que está sendo digitado logo antes do cursor: "@ana" ou "#ger". */
export function mentionQuery(el: HTMLTextAreaElement): { trigger: '@' | '#'; query: string } | null {
  const before = el.value.slice(0, el.selectionStart ?? el.value.length);
  const m = /(^|\s)([@#])([^\s@#]{0,32})$/u.exec(before);
  return m ? { trigger: m[2] as '@' | '#', query: m[3]! } : null;
}

export function searchMentions(
  details: ServerDetails,
  trigger: '@' | '#',
  query: string,
  opts: { canMentionAll: boolean; visibleChannels: Channel[] },
  limit = 8,
): MentionItem[] {
  const q = fold(query);
  const score = (...names: string[]) => {
    let best = -1;
    for (const n of names) {
      const f = fold(n);
      if (f.startsWith(q)) best = Math.max(best, 2);
      else if (f.includes(q)) best = Math.max(best, 1);
    }
    return best;
  };
  const out: { item: MentionItem; s: number }[] = [];
  if (trigger === '#') {
    for (const c of opts.visibleChannels) {
      if (c.type !== 'text') continue;
      const s = score(c.name);
      if (s >= 0) out.push({ item: { kind: 'channel', id: c.id, label: `#${c.name}`, sub: 'canal' }, s });
    }
  } else {
    for (const m of details.members) {
      const s = score(m.displayName, m.username, m.globalName ?? '');
      if (s >= 0) out.push({ item: { kind: 'member', id: m.id, label: `@${m.displayName}`, sub: `@${m.username}`, member: m }, s });
    }
    for (const r of details.roles) {
      if (r.isDefault || (!r.mentionable && !opts.canMentionAll)) continue;
      const s = score(r.name);
      if (s >= 0) out.push({ item: { kind: 'role', id: r.id, label: `@${r.name}`, sub: 'cargo', color: r.color }, s: s - 0.5 });
    }
    if (opts.canMentionAll) {
      for (const [id, sub] of [
        ['everyone', 'todos que veem o canal'],
        ['here', 'quem está online'],
      ] as const) {
        const s = score(id);
        if (s >= 0) out.push({ item: { kind: 'everyone', id, label: `@${id}`, sub }, s: s - 1 });
      }
    }
  }
  return out
    .sort((a, b) => b.s - a.s || a.item.label.localeCompare(b.item.label, 'pt-BR'))
    .slice(0, limit)
    .map((x) => x.item);
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Texto da caixa → texto com marcadores. */
export function encodeMentions(text: string, picks: Picks, details: ServerDetails): string {
  let out = text;
  // Nomes escolhidos nas sugestões, do maior para o menor ("@Ana Maria" antes de "@Ana").
  for (const label of [...picks.keys()].sort((a, b) => b.length - a.length)) {
    out = out.replace(new RegExp(`(^|[^\\w])${escapeRe(label)}(?![\\w])`, 'gu'), (_m, pre: string) => pre + picks.get(label)!);
  }
  // Digitado à mão: @usuario e #canal (sem espaços).
  out = out.replace(/(^|\s)@([\p{L}\p{N}_.]{2,32})/gu, (m, pre: string, name: string) => {
    const f = fold(name);
    const member = details.members.find((x) => fold(x.username) === f);
    return member ? `${pre}<@${member.id}>` : m;
  });
  out = out.replace(/(^|\s)#([\p{L}\p{N}_-]{1,40})/gu, (m, pre: string, name: string) => {
    const c = details.channels.find((x) => x.type === 'text' && x.name === name.toLowerCase());
    return c ? `${pre}<#${c.id}>` : m;
  });
  // :nome: de um emoji do servidor (M13). Não mexe no que já é <:nome:id>.
  const emojis = details.emojis ?? [];
  if (emojis.length) {
    out = out.replace(/(^|[^\w<]):([A-Za-z0-9_]{2,32}):(?![a-f0-9]{32}>)/g, (m, pre: string, name: string) => {
      const e = emojis.find((x) => x.name.toLowerCase() === name.toLowerCase());
      return e ? pre + customEmojiToken(e) : m;
    });
  }
  return out;
}

/** Texto com marcadores → texto para editar, com os nomes registrados para voltar a marcadores. */
export function decodeForEdit(content: string, details: ServerDetails): { text: string; picks: Picks } {
  const picks: Picks = new Map();
  const text = content.replace(TOKEN, (m, userId?: string, roleId?: string, channelId?: string) => {
    const label = userId
      ? `@${details.members.find((x) => x.id === userId)?.displayName ?? ''}`
      : roleId
        ? `@${details.roles.find((x) => x.id === roleId)?.name ?? ''}`
        : channelId
          ? `#${details.channels.find((x) => x.id === channelId)?.name ?? ''}`
          : null;
    if (!label || label.length < 2) return m;
    picks.set(label, m);
    return label;
  });
  // Emojis do servidor voltam a :nome: (os apagados ficam como estão).
  const emojis = details.emojis ?? [];
  const withEmojis = text.replace(/<a?:[A-Za-z0-9_]{2,32}:([a-f0-9]{32})>/g, (m, id: string) => {
    const e = emojis.find((x) => x.id === id);
    return e ? `:${e.name}:` : m;
  });
  return { text: withEmojis, picks };
}

export const TOKEN = /<@!?([0-9a-zA-Z-]{1,64})>|<@&([0-9a-zA-Z-]{1,64})>|<#([0-9a-zA-Z-]{1,64})>/g;

/** A mensagem me avisa? (menção direta, a um cargo meu, @everyone/@here ou resposta com menção) */
export function mentionsUser(message: Message, me: User | null | undefined, details: ServerDetails | undefined): boolean {
  if (!me || message.author.id === me.id) return false;
  const m = message.mentions;
  if (m?.everyone || m?.users.includes(me.id)) return true;
  if (m?.roles.length && details) {
    const mine = details.members.find((x) => x.id === me.id)?.roleIds ?? [];
    if (m.roles.some((r) => mine.includes(r))) return true;
  }
  return !!message.replyMention && message.replyTo?.deleted === false && message.replyTo.author.id === me.id;
}


export type { Role };
