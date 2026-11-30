/**
 * S7: pastas de servidores. A barra é uma lista de blocos: um servidor solto ou uma
 * pasta com servidores. Aqui ficam as operações puras de arrastar e soltar; quem
 * chama salva o resultado com `saveServerLayout`.
 */
import type { ServerFolder } from './types';

export type Block = { kind: 'server'; id: string } | { kind: 'folder'; folder: ServerFolder };

/** Monta os blocos a partir da ordem dos servidores e das pastas (servidores desconhecidos são ignorados). */
export function toBlocks(order: string[], folders: ServerFolder[]): Block[] {
  const known = new Set(order);
  const folderOf = new Map<string, ServerFolder>();
  for (const f of folders) for (const id of f.serverIds) if (known.has(id)) folderOf.set(id, f);
  const blocks: Block[] = [];
  const done = new Set<string>();
  for (const id of order) {
    const f = folderOf.get(id);
    if (!f) {
      blocks.push({ kind: 'server', id });
      continue;
    }
    if (done.has(f.id)) continue;
    done.add(f.id);
    blocks.push({ kind: 'folder', folder: { ...f, serverIds: order.filter((x) => folderOf.get(x)?.id === f.id) } });
  }
  return blocks;
}

export function fromBlocks(blocks: Block[]): { serverIds: string[]; folders: ServerFolder[] } {
  const serverIds: string[] = [];
  const folders: ServerFolder[] = [];
  for (const b of blocks) {
    if (b.kind === 'server') serverIds.push(b.id);
    else if (b.folder.serverIds.length) {
      serverIds.push(...b.folder.serverIds);
      folders.push(b.folder);
    }
  }
  return { serverIds, folders };
}

/** Tira um servidor de onde estiver (pasta que fica vazia some). */
function without(blocks: Block[], id: string): Block[] {
  return blocks
    .map((b): Block | null => {
      if (b.kind === 'server') return b.id === id ? null : b;
      const serverIds = b.folder.serverIds.filter((x) => x !== id);
      return serverIds.length ? { kind: 'folder', folder: { ...b.folder, serverIds } } : null;
    })
    .filter((b): b is Block => b !== null);
}

const folderIndexOf = (blocks: Block[], serverId: string) =>
  blocks.findIndex((b) => b.kind === 'folder' && b.folder.serverIds.includes(serverId));

let tempIds = 0;
/** Pasta nova ainda sem id do servidor (o servidor cria o id ao salvar). */
export const newFolder = (serverIds: string[]): ServerFolder => ({ id: `new-${++tempIds}`, name: '', color: null, serverIds });

/** Soltar um servidor antes ou depois de outro servidor (entra na pasta do alvo, se ele estiver numa). */
export function placeServer(blocks: Block[], dragId: string, targetId: string, where: 'before' | 'after'): Block[] {
  if (dragId === targetId) return blocks;
  const rest = without(blocks, dragId);
  const fi = folderIndexOf(rest, targetId);
  if (fi >= 0) {
    const b = rest[fi] as Extract<Block, { kind: 'folder' }>;
    const ids = [...b.folder.serverIds];
    ids.splice(ids.indexOf(targetId) + (where === 'after' ? 1 : 0), 0, dragId);
    rest[fi] = { kind: 'folder', folder: { ...b.folder, serverIds: ids } };
    return rest;
  }
  const ti = rest.findIndex((b) => b.kind === 'server' && b.id === targetId);
  if (ti < 0) return blocks;
  rest.splice(ti + (where === 'after' ? 1 : 0), 0, { kind: 'server', id: dragId });
  return rest;
}

/** Soltar um servidor em cima de outro: cria uma pasta com os dois (ou entra na pasta do alvo). */
export function mergeServers(blocks: Block[], dragId: string, targetId: string): Block[] {
  if (dragId === targetId) return blocks;
  if (folderIndexOf(blocks, targetId) >= 0) return placeServer(blocks, dragId, targetId, 'after');
  const rest = without(blocks, dragId);
  const ti = rest.findIndex((b) => b.kind === 'server' && b.id === targetId);
  if (ti < 0) return blocks;
  rest[ti] = { kind: 'folder', folder: newFolder([targetId, dragId]) };
  return rest;
}

/** Soltar um servidor em cima de uma pasta: entra no fim dela. */
export function addToFolder(blocks: Block[], dragId: string, folderId: string): Block[] {
  const rest = without(blocks, dragId);
  const fi = rest.findIndex((b) => b.kind === 'folder' && b.folder.id === folderId);
  if (fi < 0) return blocks;
  const b = rest[fi] as Extract<Block, { kind: 'folder' }>;
  rest[fi] = { kind: 'folder', folder: { ...b.folder, serverIds: [...b.folder.serverIds, dragId] } };
  return rest;
}

/** Soltar um servidor antes ou depois de uma pasta (fica solto, fora dela). */
export function placeServerByFolder(blocks: Block[], dragId: string, folderId: string, where: 'before' | 'after'): Block[] {
  const rest = without(blocks, dragId);
  const fi = rest.findIndex((b) => b.kind === 'folder' && b.folder.id === folderId);
  if (fi < 0) return blocks;
  rest.splice(fi + (where === 'after' ? 1 : 0), 0, { kind: 'server', id: dragId });
  return rest;
}

/** Mover uma pasta inteira para antes ou depois de outro bloco (servidor solto ou pasta). */
export function placeFolder(blocks: Block[], folderId: string, target: { serverId?: string; folderId?: string }, where: 'before' | 'after'): Block[] {
  const from = blocks.findIndex((b) => b.kind === 'folder' && b.folder.id === folderId);
  if (from < 0 || target.folderId === folderId) return blocks;
  const moving = blocks[from]!;
  const rest = blocks.filter((_, i) => i !== from);
  let ti = target.folderId
    ? rest.findIndex((b) => b.kind === 'folder' && b.folder.id === target.folderId)
    : rest.findIndex((b) => (b.kind === 'server' ? b.id === target.serverId : b.folder.serverIds.includes(target.serverId ?? '')));
  if (ti < 0) return blocks;
  if (where === 'after') ti += 1;
  rest.splice(ti, 0, moving);
  return rest;
}

/** Desfazer a pasta: os servidores voltam soltos, no mesmo lugar. */
export function dissolveFolder(blocks: Block[], folderId: string): Block[] {
  return blocks.flatMap((b): Block[] =>
    b.kind === 'folder' && b.folder.id === folderId ? b.folder.serverIds.map((id) => ({ kind: 'server', id })) : [b],
  );
}

export function updateFolder(blocks: Block[], folderId: string, patch: Partial<Pick<ServerFolder, 'name' | 'color'>>): Block[] {
  return blocks.map((b) => (b.kind === 'folder' && b.folder.id === folderId ? { kind: 'folder', folder: { ...b.folder, ...patch } } : b));
}
