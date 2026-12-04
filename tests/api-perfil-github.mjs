// GitHub conectado libera bots e dá a insígnia Dev; foto do tema do perfil (Turbo). Migração 66.
// Rode num banco e num app isolados, nunca no banco de produção. Antes: `npm run build -w server`
// (o teste usa a função que o login com GitHub chama e a migração 66 de server/dist).
// DATABASE_URL=postgres://.../opendiscord_perfil_test PERFIL_BASE_URL=http://127.0.0.1:3312 node tests/api-perfil-github.mjs
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import pg from 'pg';

const database = process.env.DATABASE_URL;
assert.ok(database && new URL(database).pathname.endsWith('_test'), 'Use a database whose name ends with _test.');
const { grantBotsViaGithub } = await import('../server/dist/routes/botAccess.js');
const { MIGRATIONS } = await import('../server/dist/migrations.js');
const BASE = process.env.PERFIL_BASE_URL ?? 'http://127.0.0.1:3312';
const base = `${BASE}/api`;
const pool = new pg.Pool({ connectionString: database });
const sfx = randomBytes(3).toString('hex');
let checks = 0;
const ok = (cond, msg) => {
  if (!cond) throw new Error(`FALHOU: ${msg}`);
  checks++;
};

async function call(path, { method = 'GET', token, body, file, status } = {}) {
  const headers = {};
  if (token) headers.authorization = `Bearer ${token}`;
  let payload;
  if (file) {
    headers['content-type'] = 'application/octet-stream';
    payload = file;
  } else if (body !== undefined) {
    headers['content-type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(base + path, { method, headers, body: payload });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (status !== undefined && res.status !== status) throw new Error(`FALHOU: ${method} ${path} deu ${res.status} (esperava ${status}): ${text.slice(0, 200)}`);
  checks += status !== undefined ? 1 : 0;
  return data;
}

const register = async (name) => {
  const r = await call('/auth/register', { method: 'POST', status: 201, body: { username: `${name}_${sfx}`, password: randomBytes(9).toString('hex') } });
  return { id: r.user.id, username: r.user.username, token: r.token };
};
const linkGithub = async (user, ghId) => {
  await pool.query(
    "INSERT INTO oauth_accounts (provider, provider_user_id, user_id, label, created_at) VALUES ('github', $1, $2, $3, $4)",
    [ghId, user.id, `gh-${ghId}`, Date.now()],
  );
  await grantBotsViaGithub(user.id);
};
const access = (u) => call('/bots/access', { token: u.token, status: 200 });
const profile = (viewer, of) => call(`/users/${of.id}/profile`, { token: viewer.token, status: 200 });
const hasBadge = (p, id) => p.badges.some((b) => b.id === id);
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');

// --- Contas, um servidor em comum (para verem o perfil um do outro) e um superadmin -----------------
const admin = await register('pf_admin');
const a = await register('pf_a');
const b = await register('pf_b');
const c = await register('pf_c');
const srv = await call('/servers', { method: 'POST', token: a.token, status: 201, body: { name: `Perfil ${sfx}` } });
const { rows: inv } = await pool.query('SELECT invite_code FROM servers WHERE id = $1', [srv.id ?? srv.server?.id]);
for (const u of [b, c, admin]) await call('/servers/join', { method: 'POST', token: u.token, status: 200, body: { inviteCode: inv[0].invite_code } });
await pool.query('UPDATE users SET is_superadmin = TRUE WHERE id = $1', [admin.id]);
// O servidor relê os superadmins a cada minuto.
for (let i = 0; ; i++) {
  if ((await call('/admin/me', { token: admin.token })).admin) break;
  if (i > 30) throw new Error('FALHOU: o superadmin não foi relido');
  await new Promise((r) => setTimeout(r, 3000));
}
console.log('preparado');

// --- GitHub libera bots e dá a insígnia Dev -------------------------------------------------------
ok((await access(a)).status === 'none', 'A começa sem liberação');
await call('/applications', { method: 'POST', token: a.token, status: 403, body: { name: 'Bot A' } });
ok(!hasBadge(await profile(b, a), 'dev'), 'A ainda não tem Dev');
await linkGithub(a, `1${sfx}`);
const accA = await access(a);
ok(accA.status === 'approved' && accA.via === 'github', 'GitHub liberou A (via github)');
await call('/applications', { method: 'POST', token: a.token, status: 201, body: { name: 'Bot A' } });
const seenByB = await profile(b, a);
ok(hasBadge(seenByB, 'dev'), 'B vê a insígnia Dev de A');
ok(seenByB.badges.findIndex((x) => x.id === 'dev') === 0, 'Dev vem primeiro (A não tem Turbo)');
const reqs = await call('/admin/bot-requests', { token: admin.token, status: 200 });
ok(reqs.some((r) => r.user.id === a.id && r.via === 'github' && r.status === 'approved'), 'painel do admin mostra A liberado pelo GitHub');
const catalog = await call('/badges', { token: a.token, status: 200 });
ok(catalog.badges.some((x) => x.id === 'dev' && x.name === 'Dev'), 'catálogo tem a Dev');
ok(catalog.holders.dev >= 1, 'raridade conta quem tem Dev');

// Esconder a Dev
const styleA = (await profile(a, a)).style;
await call('/me/profile-style', { method: 'PUT', token: a.token, status: 200, body: { ...styleA, hiddenBadges: ['dev'] } });
ok(!hasBadge(await profile(b, a), 'dev'), 'Dev escondida some para B');
ok((await profile(a, a)).badges.find((x) => x.id === 'dev')?.hidden === true, 'A vê a Dev marcada como oculta');
await call('/me/profile-style', { method: 'PUT', token: a.token, status: 200, body: { ...styleA, hiddenBadges: [] } });

// Desconectar tira a liberação e a Dev (o bot criado continua)
await call('/auth/oauth/accounts/github', { method: 'DELETE', token: a.token, status: 204 });
ok((await access(a)).status === 'none', 'desconectar tirou a liberação de A');
await call('/applications', { method: 'POST', token: a.token, status: 403, body: { name: 'Bot A2' } });
ok(!hasBadge(await profile(b, a), 'dev'), 'Dev saiu do perfil de A');
const appsA = await call('/applications', { token: a.token, status: 200 });
ok((Array.isArray(appsA) ? appsA : appsA.applications ?? []).length === 1, 'o bot que A criou continua');

// Pedido esperando: o GitHub aprova
await call('/bots/access', { method: 'POST', token: b.token, status: 201, body: { reason: 'Um bot que avisa quando começa a live.' } });
await linkGithub(b, `2${sfx}`);
const accB = await access(b);
ok(accB.status === 'approved' && accB.via === 'github', 'pedido esperando virou liberado pelo GitHub');

// Recusado pela administração continua recusado
await call('/bots/access', { method: 'POST', token: c.token, status: 201, body: { reason: 'Um bot de enquetes para a turma.' } });
await call(`/admin/bot-requests/${c.id}`, { method: 'POST', token: admin.token, status: 200, body: { approve: false } });
await linkGithub(c, `3${sfx}`);
ok((await access(c)).status === 'denied', 'GitHub não passa por cima da recusa');
await call('/applications', { method: 'POST', token: c.token, status: 403, body: { name: 'Bot C' } });
ok(hasBadge(await profile(b, c), 'dev'), 'mesmo recusado, quem conectou o GitHub tem a Dev');

// Revogar quem o GitHub liberou: vale a administração; desconectar depois não apaga a decisão
await call(`/admin/bot-requests/${b.id}`, { method: 'POST', token: admin.token, status: 200, body: { approve: false } });
let accB2 = await access(b);
ok(accB2.status === 'denied' && accB2.via === null, 'revogar apaga o via');
await call('/auth/oauth/accounts/github', { method: 'DELETE', token: b.token, status: 204 });
accB2 = await access(b);
ok(accB2.status === 'denied', 'desconectar não apaga a recusa da administração');

// Migração 66 de novo: quem tem GitHub conectado e não tinha liberação entra liberado
const d = await register('pf_d');
await pool.query(
  "INSERT INTO oauth_accounts (provider, provider_user_id, user_id, label, created_at) VALUES ('github', $1, $2, 'gh-d', $3)",
  [`4${sfx}`, d.id, Date.now()],
);
await pool.query(MIGRATIONS.find((m) => m.version === 66).sql);
const accD = await access(d);
ok(accD.status === 'approved' && accD.via === 'github', 'a migração libera quem já tinha GitHub');
ok((await access(c)).status === 'denied', 'a migração não passa por cima da recusa');

// --- Foto do tema (Turbo) -----------------------------------------------------------------------
await call('/me/profile-background', { method: 'PUT', token: a.token, file: PNG, status: 403 });
await call('/admin/turbo', { method: 'POST', token: admin.token, status: 201, body: { username: a.username } });
const up = await call('/me/profile-background', { method: 'PUT', token: a.token, file: PNG, status: 200 });
ok(typeof up.themeImageUrl === 'string' && up.themeImageUrl.startsWith('/api/media/'), 'foto do tema salva');
const img = await fetch(BASE + up.themeImageUrl);
ok(img.ok && (img.headers.get('content-type') ?? '').startsWith('image/'), 'a foto do tema abre');
ok((await profile(b, a)).themeImageUrl === up.themeImageUrl, 'B vê a foto do tema de A');
const gif = await call('/me/profile-background', { method: 'PUT', token: a.token, file: GIF, status: 200 });
ok(gif.themeImageUrl && gif.themeImageUrl !== up.themeImageUrl, 'GIF aceito no tema com Turbo');
const oldId = up.themeImageUrl.split('/').pop();
ok((await pool.query('SELECT 1 FROM media WHERE id = $1', [oldId])).rowCount === 0, 'a foto anterior foi apagada');
await call(`/admin/turbo/${a.id}`, { method: 'DELETE', token: admin.token, status: 204 });
ok((await profile(b, a)).themeImageUrl === null, 'sem Turbo, B não vê a foto do tema');
const own = await profile(a, a);
ok(own.themeImageUrl === null && own.themeImageHidden === true, 'sem Turbo, A vê que a foto está guardada');
await call('/me/profile-background', { method: 'DELETE', token: a.token, status: 200 });
ok(!(await profile(a, a)).themeImageHidden, 'tirar a foto funciona sem Turbo');
const gifId = gif.themeImageUrl.split('/').pop();
ok((await pool.query('SELECT 1 FROM media WHERE id = $1', [gifId])).rowCount === 0, 'a foto tirada foi apagada');

await pool.end();
console.log(`ok - perfil e GitHub (${checks} verificações)`);
process.exit(0);
