/**
 * Qual versão do app este servidor entrega: o nome do arquivo principal em web/dist ("index-AbC123.js"),
 * que muda a cada build. O app compara com o dele ao conectar e, se for outro, atualiza sozinho
 * (web/src/appUpdate.ts). null no `npm run dev`, em que o Vite entrega a página.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { WEB_DIST } from './config.js';

export const mainScriptOf = (html: string) => /\/assets\/(index-[\w-]+\.js)/.exec(html)?.[1] ?? null;

function read(): string | null {
  try {
    return mainScriptOf(readFileSync(path.join(WEB_DIST, 'index.html'), 'utf8'));
  } catch {
    return null;
  }
}

/** Lido uma vez: num deploy o servidor sobe de novo, e todo mundo reconecta nele. */
export const WEB_BUILD = read();
