/**
 * Importa jogos conhecidos (executável → nome) para a tabela games, já aprovados, para que o
 * "Jogando …" apareça sem esperar o admin. Fonte: a lista pública de aplicativos detectáveis do
 * Discord. Não é uma API documentada para terceiros: rode à mão, de vez em quando.
 *
 *   npm run import:games -w server                 (baixa a lista)
 *   npm run import:games -w server -- lista.json   (usa um arquivo já baixado)
 *
 * Regras: só executáveis de Windows que não são launcher; executável que aparece em jogos
 * diferentes (game.exe, launcher.exe, hl2.exe…) fica de fora; cadastro que já existe nunca é
 * alterado. Capa e cor vêm da Steam/IGDB na primeira vez que alguém jogar.
 */
import { readFileSync } from 'node:fs';
import { migrate, pool, q, waitForDatabase } from '../db.js';
import { cleanExe } from '../games.js';

const URL = 'https://discord.com/api/v9/applications/detectable';

interface App {
  name: string;
  executables?: { name: string; os: string; is_launcher?: boolean }[];
}

const file = process.argv[2];
const apps: App[] = file
  ? JSON.parse(readFileSync(file, 'utf8'))
  : await fetch(URL, { headers: { 'User-Agent': 'Concord/1.0 (game import)' } }).then((r) => {
      if (!r.ok) throw new Error(`Lista indisponível (${r.status})`);
      return r.json() as Promise<App[]>;
    });

// exe → nomes de jogo em que ele aparece.
const byExe = new Map<string, Set<string>>();
for (const app of apps) {
  const name = app.name?.trim();
  if (!name || name.length > 64) continue;
  for (const e of app.executables ?? []) {
    if (e.os !== 'win32' || e.is_launcher) continue;
    const exe = cleanExe(e.name.split(/[\\/]/).pop());
    if (!exe) continue;
    (byExe.get(exe) ?? byExe.set(exe, new Set()).get(exe)!).add(name);
  }
}
const rows = [...byExe].filter(([, names]) => names.size === 1).map(([exe, names]) => [exe, [...names][0]!] as const);
console.log(`${apps.length} apps na lista · ${byExe.size} executáveis · ${rows.length} sem ambiguidade`);

await waitForDatabase();
await migrate();
const now = Date.now();
let added = 0;
for (let i = 0; i < rows.length; i += 500) {
  const chunk = rows.slice(i, i + 500);
  added += await q.run(
    `INSERT INTO games (exe, name, status, first_seen, last_seen, seen_count, source)
     SELECT exe, name, 'approved', $3, $3, 0, 'discord' FROM unnest($1::text[], $2::text[]) AS t(exe, name)
     ON CONFLICT (exe) DO NOTHING`,
    chunk.map((r) => r[0]),
    chunk.map((r) => r[1]),
    now,
  );
}
console.log(`${added} jogos novos importados (os que já existiam ficaram como estavam).`);
console.log('Reinicie o servidor para ele carregar a lista.');
await pool.end();
