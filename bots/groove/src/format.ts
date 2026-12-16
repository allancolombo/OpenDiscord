/**
 * Textos do Groove: tempos ("3:45"), barra de progresso, leitura de tempos digitados ("1:30",
 * "90", "1m30s") e nomes seguros para colocar entre crases. Sem dependências (os testes importam
 * este arquivo direto).
 */

/** 225 -> "3:45"; 3725 -> "1:02:05"; sem duração (ao vivo) -> "AO VIVO". */
export function formatDuration(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds)) return 'AO VIVO';
  const total = Math.max(0, Math.floor(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/**
 * Tempo digitado em segundos: "90", "1:30", "1:02:03", "1m30s", "2m", "45s", "1h2m".
 * null quando não dá para entender.
 */
export function parseTime(input: string): number | null {
  const text = input.trim().toLowerCase();
  if (!text) return null;
  if (/^\d+$/.test(text)) return Number(text);
  if (/^\d+(:\d{1,2}){1,2}$/.test(text)) {
    const parts = text.split(':').map(Number);
    if (parts.slice(1).some((p) => p >= 60)) return null;
    return parts.reduce((acc, p) => acc * 60 + p, 0);
  }
  const m = /^(?:(\d+)h)?\s*(?:(\d+)m(?:in)?)?\s*(?:(\d+)s)?$/.exec(text);
  if (m && (m[1] || m[2] || m[3])) return Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
  return null;
}

/** Barra de progresso no estilo dos bots de música: "▬▬▬▬🔘▬▬▬▬▬▬▬". */
export function progressBar(position: number, duration: number | null, width = 16): string {
  if (!duration || duration <= 0) return '▬'.repeat(width - 1) + '🔴';
  const ratio = Math.min(1, Math.max(0, position / duration));
  const at = Math.min(width - 1, Math.round(ratio * (width - 1)));
  return '▬'.repeat(at) + '🔘' + '▬'.repeat(width - 1 - at);
}

/** Texto seguro dentro de `crases`: sem crases nem quebras de linha, com tamanho máximo. */
export function code(text: string, max = 80): string {
  const clean = text.replace(/[`\r\n]+/g, ' ').replace(/\s+/g, ' ').trim() || '—';
  return '`' + (clean.length > max ? `${clean.slice(0, max - 1)}…` : clean) + '`';
}

/** Texto seguro em **negrito** (sem marcações que quebrariam a mensagem). */
export function bold(text: string, max = 90): string {
  const clean = text.replace(/[*_~`|\\\r\n]+/g, ' ').replace(/\s+/g, ' ').trim() || '—';
  return '**' + (clean.length > max ? `${clean.slice(0, max - 1)}…` : clean) + '**';
}

/** "1 música" / "3 músicas". */
export function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** Votos necessários para pular: a maioria de quem está ouvindo (pelo menos 1). */
export function votesNeeded(listeners: number): number {
  return Math.max(1, Math.ceil(listeners / 2));
}
