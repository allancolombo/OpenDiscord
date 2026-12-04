/**
 * SVG para decoração da foto e efeito do cartão (o Claude desenha, inclusive animado com CSS ou
 * SMIL). O app sempre mostra por <img>, onde script não roda e nada de fora é carregado; mesmo
 * assim, aqui só passa SVG "de desenho": sem script, sem eventos, sem HTML embutido e sem nada
 * externo. E /api/media entrega com CSP sem script e em sandbox (se alguém abrir o arquivo direto).
 */
export const MAX_SVG_BYTES = 512 * 1024;

const FORBIDDEN: [RegExp, string][] = [
  [/<\s*script/i, 'script'],
  [/<\s*foreignObject/i, 'foreignObject'],
  [/<\s*(iframe|embed|object|audio|video|canvas|html|body|link|meta)\b/i, 'elemento HTML'],
  [/\son[a-z]+\s*=/i, 'atributo de evento (on...)'],
  [/javascript\s*:/i, 'javascript:'],
  [/@import/i, '@import'],
  [/<!ENTITY/i, 'ENTITY'],
  [/\b(?:href|xlink:href|src)\s*=\s*["']\s*(?!#|data:image\/(?:png|gif|webp|jpeg);base64,)/i, 'link externo (use só #id ou data:image)'],
  [/url\(\s*["']?\s*(?!#|data:image\/(?:png|gif|webp|jpeg);base64,)/i, 'url() externa (use só #id ou data:image)'],
];

/** O texto parece um SVG? (para descobrir o tipo de um arquivo enviado) */
export function looksLikeSvg(buf: Buffer): boolean {
  const head = buf.subarray(0, 1024).toString('utf8').replace(/^﻿/, '').trimStart();
  return /^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(head);
}

/**
 * Confere e normaliza um SVG. Devolve os bytes prontos para gravar ou o motivo da recusa.
 * Acrescenta o xmlns quando falta (sem ele o navegador não desenha o SVG num <img>).
 */
export function checkSvg(input: Buffer | string): { ok: true; data: Buffer } | { ok: false; error: string } {
  const text = (typeof input === 'string' ? input : input.toString('utf8')).replace(/^﻿/, '').trim();
  if (Buffer.byteLength(text) > MAX_SVG_BYTES) return { ok: false, error: `SVG grande demais (máximo de ${MAX_SVG_BYTES / 1024} KB).` };
  if (!looksLikeSvg(Buffer.from(text))) return { ok: false, error: 'Não é um SVG (precisa começar com <svg>).' };
  if (!/<\/svg>\s*$/i.test(text)) return { ok: false, error: 'O SVG precisa terminar com </svg>.' };
  if (/<!DOCTYPE/i.test(text)) return { ok: false, error: 'SVG com DOCTYPE não é aceito.' };
  for (const [re, what] of FORBIDDEN) {
    if (re.test(text)) return { ok: false, error: `SVG recusado: tem ${what}.` };
  }
  const fixed = /<svg[^>]*\sxmlns\s*=\s*["']http:\/\/www\.w3\.org\/2000\/svg["']/i.test(text)
    ? text
    : text.replace(/<svg(?=[\s>])/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  return { ok: true, data: Buffer.from(fixed, 'utf8') };
}
