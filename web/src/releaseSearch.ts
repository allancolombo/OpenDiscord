/** Busca na caixinha de novidades: sem acento, sem maiúscula, e cada palavra em qualquer lugar. */
import type { Release } from './changelog';

const plain = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

/** Versão cujo nome bate vem inteira; senão, só os itens que batem. */
export function searchReleases(releases: Release[], text: string): Release[] {
  const words = plain(text).split(/\s+/).filter(Boolean);
  if (!words.length) return releases;
  const hit = (s: string) => {
    const p = plain(s);
    return words.every((w) => p.includes(w));
  };
  return releases.flatMap((r) => {
    if (hit(r.title)) return [r];
    const items = r.items.filter((i) => hit(`${i.title} ${i.text}`));
    return items.length ? [{ ...r, items }] : [];
  });
}
