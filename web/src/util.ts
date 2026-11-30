export function cls(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

export function initials(name: string): string {
  // Só letras e números contam (emoji e símbolos no nome ou apelido ficam de fora),
  // e por ponto de código, para não cortar caracteres ao meio.
  const words = name
    .trim()
    .split(/\s+/)
    .map((w) => Array.from(w).filter((c) => /[\p{L}\p{N}]/u.test(c)))
    .filter((w) => w.length > 0);
  if (words.length === 0) return '?';
  if (words.length === 1) return words[0]!.slice(0, 2).join('').toUpperCase();
  return (words[0]![0]! + words[1]![0]!).toUpperCase();
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0).replace('.', ',')} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 / 1024).toFixed(1).replace('.', ',')} MB`;
  return `${(n / 1024 ** 3).toFixed(1).replace('.', ',')} GB`;
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : 'Erro inesperado';
}

export function readLocal(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeLocal(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* ignora */
  }
}

const timeFmt = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' });
const dateFmt = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
const longDateFmt = new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'long', year: 'numeric' });

const sameDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

export const formatTime = (ts: number) => timeFmt.format(ts);
export const formatLongDate = (ts: number) => longDateFmt.format(ts);
export const dayKey = (ts: number) => new Date(ts).toDateString();

export function formatDateTime(ts: number): string {
  const d = new Date(ts);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (sameDay(d, today)) return `Hoje às ${formatTime(ts)}`;
  if (sameDay(d, yesterday)) return `Ontem às ${formatTime(ts)}`;
  return `${dateFmt.format(d)} ${formatTime(ts)}`;
}

/** "hoje às 14:05", "amanhã às 09:00" ou "12/12 às 14:05" (para prazos futuros). */
export function formatUntil(ts: number): string {
  const d = new Date(ts);
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  if (sameDay(d, new Date())) return `hoje às ${formatTime(ts)}`;
  if (sameDay(d, tomorrow)) return `amanhã às ${formatTime(ts)}`;
  return `${dateFmt.format(d)} às ${formatTime(ts)}`;
}
