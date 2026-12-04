/**
 * Conector MCP do OpenDiscord (POST /api/mcp, "Streamable HTTP" sem estado, respostas em JSON).
 * Autenticado pelo token do conector do Claude (claudeLink.ts): só superadmin. As ferramentas usam os
 * mesmos serviços do painel (profileItems.ts, customBadges.ts, badges.ts).
 *
 * Para usar direto no Claude Code, sem o script:
 *   claude mcp add --transport http opendiscord https://<host>/api/mcp --header "Authorization: Bearer odc_..."
 */
import type { Request, Response } from 'express';
import { z } from 'zod';
import { announce, BADGES, badgeDef, badgeHolders, catalogBadges, evaluateBadges, grantBadge, revokeBadge } from './badges.js';
import { currentSkill, fileData, listFiles } from './claudeLink.js';
import {
  BADGE_GLYPHS,
  type BadgeSymbol,
  type CustomBadge,
  changeCustomBadge,
  createCustomBadge,
  deleteCustomBadge,
  isCustomBadgeId,
  listCustomBadges,
} from './customBadges.js';
import { brt } from './badgeCalendar.js';
import { fetchIcon, ICON_SETS, searchIcons } from './iconCatalog.js';
import { q, tx } from './db.js';
import { currentUserId, HttpError, parse } from './http.js';
import { deleteMedia } from './media.js';
import {
  changeItem,
  changeSchema,
  createItem,
  createSchema,
  deleteItem,
  detectFont,
  ITEM_KINDS,
  listProfileItems,
  loadProfileItems,
  setItemFile,
  type ItemKind,
  type ProfileItem,
} from './profileItems.js';
import { clearLockedStyle } from './profileStyle.js';
import { findPerson, grantTurbo, listTurbo, MAX_TURBO_DAYS, revokeTurbo, TIERS } from './turbo.js';

/** Fim do prazo de quem acabou de ganhar o Turbo por `dias` (para a resposta do dar_turbo). */
const turboStatusUntil = (dias: number | undefined) => (dias ? new Date(Date.now() + dias * 86_400_000).toISOString() : 'sem prazo');

/** Versões do protocolo MCP que este servidor entende (a primeira é a preferida). */
const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const MAX_FONT_BYTES = 8 * 1024 * 1024;

type Ctx = { userId: string };
interface Tool {
  name: string;
  title: string;
  description: string;
  schema: z.ZodObject;
  readOnly?: boolean;
  destructive?: boolean;
  run: (args: never, ctx: Ctx) => Promise<unknown>;
}

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Cor inválida: use #rrggbb');
const anexo = z.string().regex(/^[0-9a-f]{32}$/, 'Id de anexo inválido').describe('Id de um anexo (veja listar_anexos ou a lista que vem no pedido)');
const glyph = z.enum(BADGE_GLYPHS);

const tool = <S extends z.ZodObject>(t: Omit<Tool, 'schema' | 'run'> & { schema: S; run: (args: z.output<S>, ctx: Ctx) => Promise<unknown> }): Tool =>
  t as unknown as Tool;

/** A imagem de um anexo (para ícone, decoração ou efeito). */
async function attachment(userId: string, id: string | undefined): Promise<Buffer | null> {
  if (!id) return null;
  return (await fileData(userId, id)).data;
}

/** Campos do ícone das insígnias (criar e alterar). */
const iconFields = {
  icone: z
    .string()
    .max(80)
    .optional()
    .describe('Ícone do catálogo, "colecao:nome" como veio de buscar_icone (ex.: "game-icons:dragon-head"). O app pinta de branco por cima de cor1/cor2.'),
  simbolo_svg: z
    .string()
    .max(512 * 1024)
    .optional()
    .describe('Símbolo em SVG desenhado por você (uma cor só: o app usa o formato e pinta de branco por cima de cor1/cor2). Para juntar ou adaptar ícones.'),
  svg: z
    .string()
    .max(512 * 1024)
    .optional()
    .describe('Ícone inteiro em SVG colorido desenhado por você (no lugar do símbolo e das cores, como uma imagem anexada).'),
  credito: z
    .string()
    .max(160)
    .optional()
    .describe('Crédito do autor do ícone quando a licença pede e o ícone não veio por "icone" (ex.: SVG adaptado de um game-icons). "" tira o crédito.'),
};
type IconArgs = { icone?: string; simbolo_svg?: string; svg?: string; anexo?: string; credito?: string };

/** Símbolo pedido (do catálogo ou desenhado) e o crédito que vem com ele. */
async function symbolOf(a: IconArgs): Promise<{ symbol: BadgeSymbol; credit: string | null } | null> {
  if (a.icone && a.simbolo_svg) throw new HttpError(400, 'Informe icone ou simbolo_svg (um dos dois).');
  if (a.icone) {
    const icon = await fetchIcon(a.icone);
    return { symbol: { svg: icon.svg, ref: icon.ref }, credit: icon.credit };
  }
  if (a.simbolo_svg) return { symbol: { svg: a.simbolo_svg, ref: null }, credit: null };
  return null;
}

/** Imagem pedida: anexo ou SVG colorido desenhado. */
async function imageOf(userId: string, a: IconArgs): Promise<Buffer | null> {
  if (a.anexo && a.svg) throw new HttpError(400, 'Informe anexo ou svg (um dos dois).');
  if (a.svg) return Buffer.from(a.svg, 'utf8');
  return attachment(userId, a.anexo);
}

/** Crédito escrito no pedido: undefined (não disse), null ("" tira) ou o texto. */
const creditText = (a: IconArgs) => (a.credito === undefined ? undefined : a.credito.trim() || null);

/** A insígnia como o Claude lê. */
const badgeOut = (b: CustomBadge) => ({
  ...b,
  icone: b.symbolRef ?? (b.symbol ? 'desenhado (simbolo_svg)' : null),
  resgate_automatico: claimOut(b.claim),
});

async function findUser(who: string) {
  const name = who.trim().replace(/^@/, '');
  const user = await q.one<{ id: string; username: string; display_name: string }>(
    'SELECT id, username, display_name FROM users WHERE (id = $1 OR lower(username) = lower($1)) AND deleted_at IS NULL',
    name,
  );
  if (!user) throw new HttpError(404, `Pessoa "${who}" não encontrada.`);
  return user;
}

function grantableDef(id: string) {
  const def = badgeDef(id);
  if (!def) throw new HttpError(404, `Insígnia "${id}" não encontrada.`);
  if (!def.grantable) throw new HttpError(400, `A insígnia ${def.name} não é dada à mão.`);
  return def;
}

/**
 * Data do período de resgate: "2026-12-24" (dia inteiro, horário de Brasília), "2026-12-24T18:00"
 * (Brasília) ou com fuso ("...Z", "...-03:00"). No fim, um dia sem hora vale até o fim daquele dia.
 */
function parseWhen(value: string, what: 'inicio' | 'fim'): number {
  const v = value.trim();
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (day) {
    const [y, m, d] = day.slice(1).map(Number);
    return brt(y, m, what === 'fim' ? d + 1 : d);
  }
  const local = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})$/.exec(v);
  if (local) {
    const [y, m, d, h, min] = local.slice(1).map(Number);
    return brt(y, m, d, h, min);
  }
  const at = /[zZ]|[+-]\d{2}:?\d{2}$/.test(v) ? Date.parse(v) : NaN;
  if (Number.isNaN(at)) throw new HttpError(400, `Data de ${what} inválida: use "2026-12-24", "2026-12-24T18:00" (horário de Brasília) ou com fuso.`);
  return at;
}
const whenText = z.string().max(40);
/** Período como o Claude lê: ISO no horário de Brasília. */
const claimOut = (c: { start: number; end: number } | null | undefined) =>
  c
    ? {
        inicio: new Date(c.start - 3 * 3_600_000).toISOString().replace('.000Z', '-03:00'),
        fim: new Date(c.end - 3 * 3_600_000).toISOString().replace('.000Z', '-03:00'),
        aberto_agora: c.start <= Date.now() && Date.now() < c.end,
      }
    : null;

/** Nível do item: quem pode usar. */
const nivel = z
  .enum(TIERS)
  .describe('Quem pode usar: normal (todo mundo), turbo (só quem tem Turbo; os outros veem bloqueado) ou superadmin (só a administração vê)');
/** SVG escrito pelo Claude (decoração e efeito), no lugar de um anexo. */
const svgText = z
  .string()
  .max(512 * 1024)
  .describe('SVG completo (<svg ...>...</svg>) para decoration/effect, no lugar do anexo. Pode animar com <style> @keyframes ou SMIL. Sem script, eventos, foreignObject nem links externos.');

const itemData = (kind: ItemKind, c1: string, c2: string) => (kind === 'theme' ? { primary: c1, accent: c2 } : { from: c1, to: c2 });

/** Grava o arquivo do item; se falhar e o item for novo, apaga o item. */
async function attachFile(item: ProfileItem, data: Buffer, userId: string, isNew: boolean): Promise<ProfileItem> {
  try {
    const saved = await tx(async (t) => {
      const { item: updated, old } = await setItemFile(t, item.id, data, userId);
      await deleteMedia(t, old);
      return updated;
    });
    await loadProfileItems();
    return saved;
  } catch (err) {
    if (isNew) await removeItem(item.id);
    throw err;
  }
}

async function removeItem(id: string): Promise<boolean> {
  const media = await tx((t) =>
    deleteItem(t, id).then(async (m) => {
      if (m) await deleteMedia(t, m);
      return m;
    }),
  );
  await loadProfileItems();
  return media !== undefined;
}

/** Baixa a fonte (peso 400, alfabeto latino) do Google Fonts. Só fala com os dois hosts do Google. */
async function googleFont(family: string): Promise<Buffer> {
  const name = family.trim();
  if (!/^[A-Za-z0-9 ]{2,60}$/.test(name)) throw new HttpError(400, 'Nome de família inválido (use o nome como no Google Fonts, ex.: "Pacifico").');
  const cssUrl = `https://fonts.googleapis.com/css2?family=${name.replace(/ +/g, '+')}&display=swap`;
  // Com um navegador moderno no User-Agent o Google responde com WOFF2.
  const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
  const css = await fetch(cssUrl, { headers: { 'User-Agent': ua }, redirect: 'error', signal: AbortSignal.timeout(10_000) }).catch(() => null);
  if (!css) throw new HttpError(502, 'Não consegui falar com o Google Fonts.');
  if (css.status === 400 || css.status === 404) throw new HttpError(404, `Família "${name}" não encontrada no Google Fonts.`);
  if (!css.ok) throw new HttpError(502, `O Google Fonts respondeu ${css.status}.`);
  const text = await css.text();
  const blocks = text.split('/* ').map((b) => ({ label: b.slice(0, b.indexOf(' */')), body: b }));
  const block = blocks.find((b) => b.label === 'latin') ?? blocks.at(-1);
  const url = /url\((https:\/\/fonts\.gstatic\.com\/[^)\s]+\.woff2)\)/.exec(block?.body ?? '')?.[1];
  if (!url) throw new HttpError(502, 'O Google Fonts não mandou um arquivo WOFF2 para esta família.');
  const file = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(20_000) }).catch(() => null);
  if (!file?.ok) throw new HttpError(502, 'Não consegui baixar a fonte do Google Fonts.');
  const data = Buffer.from(await file.arrayBuffer());
  if (data.length > MAX_FONT_BYTES || detectFont(data) !== 'font/woff2') throw new HttpError(502, 'O arquivo baixado do Google Fonts não é uma fonte WOFF2 válida.');
  return data;
}

const TOOLS: Tool[] = [
  // --- Insígnias ---------------------------------------------------------------
  tool({
    name: 'buscar_icone',
    title: 'Buscar ícone',
    description:
      'Procura ícones para insígnias no catálogo aberto (Iconify), só em coleções de licença livre. Devolve ids "colecao:nome" para usar em criar_insignia/alterar_insignia ("icone"). Busque em inglês ("dragon", "sword", "potion", "crown"). Com ver_svg, traz o desenho dos primeiros para você conferir ou adaptar (em "simbolo_svg"). As coleções com crédito obrigatório (game-icons) já levam o crédito para a insígnia sozinhas quando usadas por "icone".',
    schema: z.object({
      busca: z.string().describe('Palavra ou expressão, de preferência em inglês'),
      colecao: z
        .enum(Object.keys(ICON_SETS) as [string, ...string[]])
        .optional()
        .describe('Só numa coleção (game-icons é a de jogos e RPG)'),
      quantos: z.number().int().min(1).max(60).optional().describe('Quantos ícones (padrão 20, até 60)'),
      ver_svg: z.boolean().optional().describe('true para trazer o SVG dos primeiros (até 8)'),
    }),
    readOnly: true,
    run: async (a) => {
      const hits = await searchIcons(a.busca, { set: a.colecao, limit: a.quantos });
      const svgs = a.ver_svg
        ? await Promise.all(hits.slice(0, 8).map((h) => fetchIcon(h.id).then((i) => i.svg.toString('utf8'), () => null)))
        : [];
      return {
        icones: hits.map((h, i) => ({
          id: h.id,
          colecao: ICON_SETS[h.set]!.name,
          licenca: ICON_SETS[h.set]!.license,
          credito: ICON_SETS[h.set]!.credit,
          ...(svgs[i] ? { svg: svgs[i] } : {}),
        })),
        ...(hits.length === 0 ? { dica: 'Nada encontrado: tente outra palavra em inglês ou outra coleção.' } : {}),
        colecoes: Object.entries(ICON_SETS).map(([id, s]) => ({ id, nome: s.name, licenca: s.license, estilo: s.style })),
      };
    },
  }),
  tool({
    name: 'listar_insignias',
    title: 'Listar insígnias',
    description:
      'Lista as insígnias: as que vêm no app (não mudam por aqui), as criadas pelo superadmin (id "c_...", com ícone e se estão ativas), quantas pessoas têm cada uma e os símbolos disponíveis para o ícone.',
    schema: z.object({}),
    readOnly: true,
    run: async () => {
      const holders = await badgeHolders();
      const events = catalogBadges().filter((d) => d.kind === 'event');
      return {
        do_app: BADGES.map((d) => ({ id: d.id, nome: d.name, tipo: d.kind, dada_a_mao: !!d.grantable, pessoas: holders[d.id] ?? 0 })),
        datas_comemorativas: `${events.length} edições no catálogo (ids como "natal-2026"); as que já começaram podem ser dadas à mão.`,
        criadas: (await listCustomBadges()).map((b) => ({
          id: b.id,
          nome: b.name,
          descricao: b.description,
          como_ganhar: b.how,
          simbolo: b.glyph,
          icone: b.symbolRef ?? (b.symbol ? 'desenhado' : null),
          cores: b.colors,
          imagem: b.image,
          credito: b.credit,
          ativa: b.enabled,
          resgate_automatico: claimOut(b.claim),
          pessoas: holders[b.id] ?? 0,
        })),
        simbolos: BADGE_GLYPHS,
        dica_icones: 'Para mais ícones, use buscar_icone e passe o id em "icone".',
      };
    },
  }),
  tool({
    name: 'criar_insignia',
    title: 'Criar insígnia',
    description:
      'Cria uma insígnia nova. Sem período, é dada à mão pela administração. Com inicio e fim, vira de resgate automático: quem entra no Concord dentro do período ganha sozinho (e a administração ainda pode dar à mão). O ícone, por ordem de preferência do app: imagem (anexo PNG, GIF, WEBP, JPG ou "svg" colorido desenhado, até 2 MB), senão um símbolo branco sobre cor1 (clara) e cor2 (escura): "icone" do catálogo (buscar_icone), "simbolo_svg" desenhado ou "simbolo" da lista fixa. Aparece no catálogo na hora.',
    schema: z.object({
      nome: z.string().describe('Nome curto, até 40 caracteres'),
      descricao: z.string().describe('Uma linha, até 120 caracteres'),
      como_ganhar: z.string().describe('Critério para ganhar, até 240 caracteres'),
      simbolo: glyph.optional().describe('Símbolo do ícone (lista fixa do app)'),
      cor1: hex.optional().describe('Cor clara do ícone, #rrggbb'),
      cor2: hex.optional().describe('Cor escura do ícone, #rrggbb'),
      anexo: anexo.optional().describe('Id do anexo com a imagem do ícone (no lugar do símbolo)'),
      ...iconFields,
      ativa: z.boolean().optional().describe('false para criar escondida do catálogo'),
      inicio: whenText.optional().describe('Começo do resgate automático: "2026-12-24", "2026-12-24T18:00" (horário de Brasília) ou com fuso'),
      fim: whenText.optional().describe('Fim do resgate automático (um dia sem hora vale até o fim daquele dia). Até um ano depois do início.'),
    }),
    run: async (a, { userId }) => {
      if (!!a.inicio !== !!a.fim) throw new HttpError(400, 'Para o resgate automático, informe inicio e fim.');
      const claim = a.inicio && a.fim ? { start: parseWhen(a.inicio, 'inicio'), end: parseWhen(a.fim, 'fim') } : null;
      const image = await imageOf(userId, a);
      const sym = await symbolOf(a);
      const badge = await createCustomBadge(
        {
          name: a.nome,
          description: a.descricao,
          how: a.como_ganhar,
          glyph: a.simbolo ?? null,
          colors: [a.cor1 ?? '#ffe38a', a.cor2 ?? '#c4472f'],
          enabled: a.ativa ?? true,
          claim,
          // O da coleção do ícone (game-icons) vale mais que o escrito.
          credit: sym?.credit ?? creditText(a) ?? null,
        },
        userId,
        image,
        sym?.symbol ?? null,
      );
      return { criada: badgeOut(badge) };
    },
  }),
  tool({
    name: 'alterar_insignia',
    title: 'Alterar insígnia',
    description:
      'Muda uma insígnia criada pelo superadmin (id "c_..."): textos, ícone (símbolo, "icone" do catálogo, "simbolo_svg", imagem ou "svg"), cores, crédito, posição, período de resgate automático (inicio/fim, ou remover_periodo), ou esconde (ativa=false). Um "icone" ou "simbolo_svg" novo tira a imagem, para o símbolo novo aparecer.',
    schema: z.object({
      id: z.string().describe('Id da insígnia criada (começa com "c_")'),
      nome: z.string().optional(),
      descricao: z.string().optional(),
      como_ganhar: z.string().optional(),
      simbolo: glyph.optional(),
      cor1: hex.optional(),
      cor2: hex.optional(),
      anexo: anexo.optional().describe('Nova imagem do ícone'),
      ...iconFields,
      remover_imagem: z.boolean().optional().describe('true para voltar a usar só o símbolo'),
      remover_icone: z.boolean().optional().describe('true para tirar o símbolo em SVG (icone ou simbolo_svg) e voltar ao "simbolo" da lista'),
      ativa: z.boolean().optional(),
      posicao: z.number().int().min(0).optional(),
      inicio: whenText.optional().describe('Novo começo do resgate automático (mesmo formato de criar_insignia)'),
      fim: whenText.optional().describe('Novo fim do resgate automático'),
      remover_periodo: z.boolean().optional().describe('true para voltar a ser só dada à mão'),
    }),
    run: async (a, { userId }) => {
      if (!isCustomBadgeId(a.id)) throw new HttpError(400, 'Só as insígnias criadas pelo superadmin (id "c_...") mudam por aqui.');
      const old = (await listCustomBadges()).find((b) => b.id === a.id);
      if (!old) throw new HttpError(404, `Insígnia "${a.id}" não encontrada.`);
      if (a.remover_icone && (a.icone || a.simbolo_svg)) throw new HttpError(400, 'Informe o ícone novo ou remover_icone (um dos dois).');
      if (a.remover_imagem && (a.anexo || a.svg)) throw new HttpError(400, 'Informe a imagem nova ou remover_imagem (um dos dois).');
      const sym = await symbolOf(a);
      const newImage = await imageOf(userId, a);
      // Símbolo novo sem imagem nova: tira a imagem, senão ela continuaria aparecendo no lugar.
      const image = newImage ?? (a.remover_imagem || (sym && old.image) ? null : undefined);
      const symbol = sym ? sym.symbol : a.remover_icone ? null : undefined;
      // O crédito que a coleção do símbolo pede (game-icons) não sai; trocou de ícone sem dizer o
      // crédito: o antigo não vale mais.
      const ref = sym ? sym.symbol.ref : a.remover_icone ? null : old.symbolRef;
      const required = ref ? (ICON_SETS[ref.split(':')[0]!]?.credit ?? null) : null;
      const written = creditText(a);
      const credit = required ?? (written !== undefined ? written : sym || newImage || a.remover_icone ? null : undefined);
      if (a.remover_periodo && (a.inicio || a.fim)) throw new HttpError(400, 'Informe o período novo ou remover_periodo (um dos dois).');
      let claim: { start: number; end: number } | null | undefined;
      if (a.remover_periodo) claim = null;
      else if (a.inicio || a.fim) {
        const start = a.inicio ? parseWhen(a.inicio, 'inicio') : old.claim?.start;
        const end = a.fim ? parseWhen(a.fim, 'fim') : old.claim?.end;
        if (start === undefined || end === undefined) throw new HttpError(400, 'Esta insígnia ainda não tem período: informe inicio e fim.');
        claim = { start, end };
      }
      const badge = await changeCustomBadge(
        a.id,
        {
          name: a.nome,
          description: a.descricao,
          how: a.como_ganhar,
          glyph: a.simbolo,
          colors: a.cor1 || a.cor2 ? [a.cor1 ?? old.colors[0], a.cor2 ?? old.colors[1]] : undefined,
          enabled: a.ativa,
          position: a.posicao,
          claim,
          credit,
        },
        userId,
        image,
        symbol,
      );
      return { alterada: badge ? badgeOut(badge) : badge };
    },
  }),
  tool({
    name: 'excluir_insignia',
    title: 'Excluir insígnia',
    description: 'Apaga uma insígnia criada pelo superadmin (id "c_..."). Quem tinha deixa de ter. Não dá para desfazer.',
    schema: z.object({ id: z.string() }),
    destructive: true,
    run: async (a) => {
      if (!isCustomBadgeId(a.id)) throw new HttpError(400, 'Só as insígnias criadas pelo superadmin (id "c_...") podem ser excluídas.');
      const holders = await deleteCustomBadge(a.id);
      if (holders === null) throw new HttpError(404, `Insígnia "${a.id}" não encontrada.`);
      return { excluida: a.id, pessoas_que_tinham: holders };
    },
  }),
  tool({
    name: 'dar_insignia',
    title: 'Dar insígnia',
    description: 'Dá uma insígnia dada à mão (criada pelo superadmin, a Honraria, o Pioneiro do Beta ou uma data que já começou) para uma pessoa. Ela recebe o aviso na hora.',
    schema: z.object({
      usuario: z.string().describe('Nome de usuário (com ou sem @) ou id da pessoa'),
      insignia: z.string().describe('Id da insígnia'),
      recado: z.string().max(120).optional().describe('Só na Honraria: recado que aparece na insígnia'),
    }),
    run: async (a, { userId }) => {
      const def = grantableDef(a.insignia);
      const user = await findUser(a.usuario);
      const isNew = await grantBadge(user.id, def.id, userId, def.id === 'honor' ? a.recado?.trim() || null : null);
      announce(user.id, [...(isNew ? [{ id: def.id, tier: 1 }] : []), ...(def.kind === 'event' ? await evaluateBadges(user.id) : [])]);
      return { dada: def.id, para: user.username, nova: isNew };
    },
  }),
  tool({
    name: 'tirar_insignia',
    title: 'Tirar insígnia',
    description: 'Tira de uma pessoa uma insígnia dada à mão.',
    schema: z.object({ usuario: z.string(), insignia: z.string() }),
    destructive: true,
    run: async (a) => {
      const def = grantableDef(a.insignia);
      const user = await findUser(a.usuario);
      if (!(await revokeBadge(user.id, def.id))) throw new HttpError(404, `${user.username} não tem a insígnia ${def.name}.`);
      return { tirada: def.id, de: user.username };
    },
  }),

  // --- Itens de personalização --------------------------------------------------
  tool({
    name: 'listar_itens',
    title: 'Listar itens de personalização',
    description:
      'Lista os itens cadastrados para o editor de perfil: fontes (font), temas (theme), degradês do nome (gradient), decorações da foto (decoration) e efeitos do cartão (effect), com o nível de cada um (normal, turbo, superadmin). Inclui os escondidos (ativo=false) e os sem arquivo.',
    schema: z.object({ tipo: z.enum(ITEM_KINDS).optional() }),
    readOnly: true,
    run: async (a) => {
      const items = await listProfileItems(true);
      return items.filter((i) => !a.tipo || i.kind === a.tipo).map((i) => ({ id: i.id, tipo: i.kind, nome: i.label, nivel: i.tier, dados: i.data, arquivo: i.url, ativo: i.enabled, posicao: i.position }));
    },
  }),
  tool({
    name: 'criar_item',
    title: 'Criar item de personalização',
    description:
      'Cria um item do editor de perfil. theme: cor1 (em cima) e cor2 (embaixo) do cartão. gradient: degradê do nome de cor1 para cor2. decoration e effect: imagem anexada (PNG, GIF ou WEBP, até 8 MB) ou um SVG escrito por você (campo svg). font: anexo com a fonte (ou use subir_fonte). nivel diz quem pode usar (padrão normal).',
    schema: z.object({
      tipo: z.enum(ITEM_KINDS),
      nome: z.string().describe('Nome que aparece no editor, até 40 caracteres'),
      nivel: nivel.optional(),
      cor1: hex.optional(),
      cor2: hex.optional(),
      anexo: anexo.optional(),
      svg: svgText.optional(),
    }),
    run: async (a, { userId }) => {
      const colors = a.tipo === 'theme' || a.tipo === 'gradient';
      if (colors && (!a.cor1 || !a.cor2)) throw new HttpError(400, `Informe cor1 e cor2 para ${a.tipo}.`);
      if (a.svg && a.tipo !== 'decoration' && a.tipo !== 'effect') throw new HttpError(400, 'SVG só para decoration e effect.');
      if (a.svg && a.anexo) throw new HttpError(400, 'Informe anexo ou svg (um dos dois).');
      if (!colors && !a.anexo && !a.svg) throw new HttpError(400, `O tipo ${a.tipo} precisa de um anexo com o arquivo${a.tipo === 'font' ? '' : ' ou de um svg'}.`);
      const file = colors ? null : a.svg ? Buffer.from(a.svg, 'utf8') : (await fileData(userId, a.anexo!)).data;
      const item = await createItem(
        parse(createSchema, { kind: a.tipo, label: a.nome, tier: a.nivel, data: colors ? itemData(a.tipo, a.cor1!, a.cor2!) : {} }),
        userId,
      );
      return { criado: file ? await attachFile(item, file, userId, true) : item };
    },
  }),
  tool({
    name: 'alterar_item',
    title: 'Alterar item de personalização',
    description: 'Muda um item: nome, nível (normal, turbo, superadmin), cores (tema/degradê), arquivo (anexo ou svg), posição no editor, ou esconde do editor (ativo=false).',
    schema: z.object({
      id: z.string(),
      nome: z.string().optional(),
      nivel: nivel.optional(),
      cor1: hex.optional(),
      cor2: hex.optional(),
      anexo: anexo.optional(),
      svg: svgText.optional(),
      ativo: z.boolean().optional(),
      posicao: z.number().int().min(0).max(10_000).optional(),
    }),
    run: async (a, { userId }) => {
      const old = (await listProfileItems(true)).find((i) => i.id === a.id);
      if (!old) throw new HttpError(404, `Item "${a.id}" não encontrado.`);
      let data: Record<string, unknown> | undefined;
      if (a.cor1 || a.cor2) {
        if (old.kind !== 'theme' && old.kind !== 'gradient') throw new HttpError(400, 'Só tema e degradê têm cores.');
        const [k1, k2] = old.kind === 'theme' ? ['primary', 'accent'] : ['from', 'to'];
        data = itemData(old.kind, a.cor1 ?? String(old.data[k1]), a.cor2 ?? String(old.data[k2]));
      }
      if (a.svg && a.anexo) throw new HttpError(400, 'Informe anexo ou svg (um dos dois).');
      if (a.svg && old.kind !== 'decoration' && old.kind !== 'effect') throw new HttpError(400, 'SVG só para decoration e effect.');
      let item = await changeItem(a.id, parse(changeSchema, { label: a.nome, tier: a.nivel, enabled: a.ativo, position: a.posicao, data }));
      if (item && a.anexo) item = await attachFile(item, (await fileData(userId, a.anexo)).data, userId, false);
      if (item && a.svg) item = await attachFile(item, Buffer.from(a.svg, 'utf8'), userId, false);
      return { alterado: item };
    },
  }),
  tool({
    name: 'excluir_item',
    title: 'Excluir item de personalização',
    description: 'Apaga um item e o arquivo dele. Quem estiver usando volta para o padrão. Não dá para desfazer (para só tirar do editor, use alterar_item com ativo=false).',
    schema: z.object({ id: z.string() }),
    destructive: true,
    run: async (a) => {
      if (!(await removeItem(a.id))) throw new HttpError(404, `Item "${a.id}" não encontrado.`);
      return { excluido: a.id };
    },
  }),
  tool({
    name: 'subir_fonte',
    title: 'Subir fonte',
    description:
      'Cadastra uma fonte para o nome de exibição: de um anexo (WOFF2, WOFF, TTF ou OTF, até 8 MB) ou baixada do Google Fonts pelo nome da família (peso normal, alfabeto latino com acentos). Informe anexo OU google.',
    schema: z.object({
      nome: z.string().describe('Nome que aparece no editor, até 40 caracteres'),
      anexo: anexo.optional(),
      google: z.string().optional().describe('Família do Google Fonts, ex.: "Pacifico" ou "Press Start 2P"'),
      nivel: nivel.optional(),
    }),
    run: async (a, { userId }) => {
      if (!!a.anexo === !!a.google) throw new HttpError(400, 'Informe anexo ou google (um dos dois).');
      const data = a.anexo ? (await fileData(userId, a.anexo)).data : await googleFont(a.google!);
      if (!detectFont(data)) throw new HttpError(400, 'O anexo não é uma fonte. Use WOFF2, WOFF, TTF ou OTF.');
      const item = await createItem(parse(createSchema, { kind: 'font', label: a.nome, tier: a.nivel, data: {} }), userId);
      return { criada: await attachFile(item, data, userId, true) };
    },
  }),

  // --- Turbo ----------------------------------------------------------------------
  tool({
    name: 'listar_turbo',
    title: 'Listar quem tem Turbo',
    description: 'Pessoas com Turbo (o plano que libera os itens de nível turbo), quem deu e quando.',
    schema: z.object({}),
    readOnly: true,
    run: async () =>
      (await listTurbo()).map((m) => ({
        usuario: m.username,
        nome: m.displayName,
        desde: new Date(m.grantedAt).toISOString(),
        ate: m.expiresAt ? new Date(m.expiresAt).toISOString() : 'sem prazo',
        dado_por: m.grantedBy,
        recado: m.note,
      })),
  }),
  tool({
    name: 'dar_turbo',
    title: 'Dar Turbo',
    description:
      'Dá o Turbo a uma pessoa (nome de usuário ou id), por `dias` dias ou sem prazo. Ela passa a usar os itens de nível turbo na hora; vencido o prazo, o Turbo sai sozinho. Dar de novo troca o recado e o prazo (contado de hoje).',
    schema: z.object({
      usuario: z.string(),
      recado: z.string().max(200).optional().describe('Motivo ou observação, até 200 caracteres'),
      dias: z.number().int().min(1).max(MAX_TURBO_DAYS).optional().describe('Por quantos dias (1 a 3650). Sem: sem prazo.'),
    }),
    run: async (a, { userId }) => {
      const user = await findPerson(a.usuario);
      const isNew = await grantTurbo(user.id, userId, a.recado?.trim() || null, a.dias ?? null);
      const until = turboStatusUntil(a.dias);
      return { turbo: user.username, novo: isNew, ate: until };
    },
  }),
  tool({
    name: 'tirar_turbo',
    title: 'Tirar Turbo',
    description: 'Tira o Turbo de uma pessoa. O que ela usava de nível turbo sai do perfil dela (volta ao padrão).',
    schema: z.object({ usuario: z.string() }),
    destructive: true,
    run: async (a) => {
      const user = await findPerson(a.usuario);
      if (!(await revokeTurbo(user.id, clearLockedStyle))) throw new HttpError(404, `${user.username} não tem Turbo.`);
      return { sem_turbo: user.username };
    },
  }),
  tool({
    name: 'listar_anexos',
    title: 'Listar anexos',
    description: 'Arquivos que o superadmin anexou nos pedidos do painel (fontes, imagens e SVGs dos últimos 7 dias), com o id para usar nas outras ferramentas.',
    schema: z.object({}),
    readOnly: true,
    run: async (_a, { userId }) => (await listFiles(userId)).map((f) => ({ id: f.id, nome: f.name, tipo: f.mime, bytes: f.size })),
  }),
];

const byName = new Map(TOOLS.map((t) => [t.name, t]));

const toolList = () =>
  TOOLS.map((t) => {
    const { $schema: _ignored, ...inputSchema } = z.toJSONSchema(t.schema, { io: 'input', unrepresentable: 'any' }) as Record<string, unknown>;
    return {
      name: t.name,
      title: t.title,
      description: t.description,
      inputSchema,
      annotations: { title: t.title, readOnlyHint: !!t.readOnly, destructiveHint: !!t.destructive, openWorldHint: false },
    };
  });

type RpcMessage = { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: unknown };
const rpcError = (id: unknown, code: number, message: string) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });
const toolText = (value: unknown, isError = false) => ({
  content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }],
  ...(isError ? { isError: true } : {}),
});

async function callTool(params: Record<string, unknown>, ctx: Ctx) {
  const t = typeof params.name === 'string' ? byName.get(params.name) : undefined;
  if (!t) return null;
  const args = t.schema.safeParse(params.arguments ?? {});
  if (!args.success) {
    const issue = args.error.issues[0];
    return toolText(`Argumentos inválidos${issue?.path.length ? ` (${issue.path.join('.')})` : ''}: ${issue?.message ?? 'confira os campos'}`, true);
  }
  try {
    return toolText(await t.run(args.data as never, ctx));
  } catch (err) {
    if (err instanceof HttpError) return toolText(err.message, true);
    console.error(`[mcp] ${t.name}`, err);
    return toolText('Erro interno do servidor ao executar a ferramenta.', true);
  }
}

async function handle(msg: RpcMessage, ctx: Ctx): Promise<object | null> {
  if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
    return msg && typeof msg === 'object' && 'id' in msg ? rpcError(msg.id, -32600, 'Invalid Request') : null;
  }
  // Notificação (sem id): nada a responder.
  if (msg.id === undefined || msg.id === null) return null;
  const params = (msg.params && typeof msg.params === 'object' ? msg.params : {}) as Record<string, unknown>;
  const ok = (result: unknown) => ({ jsonrpc: '2.0', id: msg.id, result });
  switch (msg.method) {
    case 'initialize': {
      const asked = typeof params.protocolVersion === 'string' ? params.protocolVersion : '';
      return ok({
        protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
        capabilities: { tools: { listChanged: false }, prompts: { listChanged: false } },
        serverInfo: { name: 'opendiscord', title: 'OpenDiscord (superadmin)', version: '1.0.0' },
        instructions:
          'Ferramentas do superadmin do OpenDiscord (Concord) para criar insígnias, temas, degradês, decorações, efeitos e fontes. Tudo vale na hora para todo mundo. Liste antes de criar; só exclua quando pedirem. O prompt "opendiscord" traz as regras completas.',
      });
    }
    case 'ping':
      return ok({});
    case 'tools/list':
      return ok({ tools: toolList() });
    case 'tools/call': {
      const result = await callTool(params, ctx);
      return result ? ok(result) : rpcError(msg.id, -32602, `Ferramenta desconhecida: ${String(params.name)}`);
    }
    case 'prompts/list':
      return ok({
        prompts: [
          {
            name: 'opendiscord',
            title: 'Pedido ao OpenDiscord',
            description: 'Regras para criar insígnias, itens de personalização e fontes, com o seu pedido.',
            arguments: [{ name: 'pedido', description: 'O que criar ou mudar', required: true }],
          },
        ],
      });
    case 'prompts/get': {
      if (params.name !== 'opendiscord') return rpcError(msg.id, -32602, `Prompt desconhecido: ${String(params.name)}`);
      const args = (params.arguments ?? {}) as Record<string, unknown>;
      const skill = (await currentSkill(ctx.userId)).text.replace(/^---[\s\S]*?---\s*/, '');
      return ok({
        description: 'Pedido ao OpenDiscord',
        messages: [{ role: 'user', content: { type: 'text', text: `${skill}\n\n## Pedido\n\n${String(args.pedido ?? '').slice(0, 4000)}` } }],
      });
    }
    default:
      return rpcError(msg.id, -32601, `Método não suportado: ${msg.method}`);
  }
}

/** POST /api/mcp: uma mensagem JSON-RPC (ou um lote). Notificações recebem 202 sem corpo. */
export async function mcpPost(req: Request, res: Response) {
  const ctx = { userId: currentUserId(req) };
  const body = req.body as unknown;
  if (body === undefined || body === null || (Array.isArray(body) && body.length === 0)) {
    res.status(400).json(rpcError(null, -32600, 'Invalid Request'));
    return;
  }
  const list = (Array.isArray(body) ? body : [body]) as RpcMessage[];
  const replies: object[] = [];
  for (const m of list.slice(0, 50)) {
    const r = await handle(m, ctx);
    if (r) replies.push(r);
  }
  if (replies.length === 0) {
    res.status(202).end();
    return;
  }
  res.json(Array.isArray(body) ? replies : replies[0]);
}

/** Sem fluxo SSE do servidor nem sessões: GET e DELETE não se aplicam. */
export function mcpNotAllowed(_req: Request, res: Response) {
  res.setHeader('Allow', 'POST');
  res.status(405).json({ error: 'Use POST (MCP Streamable HTTP, sem sessão).' });
}
