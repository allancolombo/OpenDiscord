/**
 * Cria (ou promove) uma conta de superadmin: todas as permissões em todos os servidores e o painel
 * de admin. Só funciona com nomes reservados (ADMIN_USERNAMES, padrão "admin,allan").
 *
 *   npm run admin -w server -- allan
 *
 * Pede a senha no terminal. Se a conta já existir, Enter vazio mantém a senha e só promove.
 */
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import { hashPassword } from '../auth.js';
import { RESERVED_USERNAMES } from '../config.js';
import { migrate, pool, q, waitForDatabase } from '../db.js';

const username = process.argv[2]?.trim();
if (!username || !RESERVED_USERNAMES.has(username.toLowerCase())) {
  console.error(`Uso: npm run admin -w server -- <usuario>   (um destes: ${[...RESERVED_USERNAMES].join(', ')})`);
  process.exit(1);
}

/** Lê a senha sem mostrar o que é digitado. */
function askPassword(prompt: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const out = rl as unknown as { _writeToOutput: (s: string) => void; output: NodeJS.WriteStream };
    let shown = false;
    out._writeToOutput = (s: string) => {
      if (!shown) {
        out.output.write(s);
        shown = true;
      }
    };
    rl.question(prompt, (answer) => {
      rl.close();
      process.stdout.write('\n');
      resolve(answer);
    });
  });
}

await waitForDatabase();
await migrate();
const existing = await q.one<{ id: string }>('SELECT id FROM users WHERE lower(username) = lower($1)', username);
const password = await askPassword(
  existing ? `Nova senha para "${username}" (Enter = manter a atual): ` : `Senha para "${username}" (mínimo 8 caracteres): `,
);
if ((password || !existing) && password.length < 8) {
  console.error('Senha curta demais.');
  process.exit(1);
}
if (existing) {
  if (password) await q.run('UPDATE users SET password_hash = $2 WHERE id = $1', existing.id, await hashPassword(password));
  await q.run('UPDATE users SET is_superadmin = TRUE WHERE id = $1', existing.id);
  console.log(`"${username}" agora é superadmin${password ? ' (senha trocada)' : ''}.`);
} else {
  await q.run(
    `INSERT INTO users (id, username, display_name, password_hash, avatar_color, created_at, is_superadmin)
     VALUES ($1, $2, $2, $3, '#10b4af', $4, TRUE)`,
    randomUUID(),
    username.toLowerCase(),
    await hashPassword(password),
    Date.now(),
  );
  console.log(`Conta "${username}" criada como superadmin.`);
}
console.log('O servidor coloca a conta em todos os servidores em até 1 minuto (ou ao reiniciar).');
await pool.end();
