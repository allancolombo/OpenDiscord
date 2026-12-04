// O servidor buscando páginas (prévia de links e atividades por link) e a regra de quais sites
// deixam ser abertos dentro do app. Sem banco nem servidor rodando:
//   node --import tsx --test tests/link-fetch.mjs
import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, test } from 'node:test';

// Antes de carregar os módulos: o site do teste é local, e o banco nunca é usado aqui.
process.env.LINK_PREVIEW_ALLOW_PRIVATE = '1';
process.env.DATABASE_URL ??= 'postgres://teste@127.0.0.1:1/teste';
const { probeUrl } = await import('../server/src/linkPreview.ts');
const { allowsFraming } = await import('../server/src/activities.ts');

// Numa porta que o servidor aceita buscar, em IPv4 e IPv6 ("localhost" pode ser os dois).
const PORT = Number(process.env.LINK_FETCH_PORT ?? 8080);
const site = http.createServer((req, res) => {
  if (req.url === '/volta') {
    res.writeHead(301, { Location: '/jogo' });
    return res.end();
  }
  res.writeHead(200, { 'Content-Type': 'text/html', 'X-Frame-Options': 'SAMEORIGIN' });
  res.end('<!doctype html><title>Jogo</title>');
});
before(() => new Promise((resolve, reject) => {
  site.once('error', reject);
  site.listen({ port: PORT, host: '::', ipv6Only: false }, resolve);
}));
after(() => site.close());

test('busca um site pelo nome (o Node 20+ pede a lista de endereços ao conectar)', async () => {
  const r = await probeUrl(`http://localhost:${PORT}/volta`, 'teste');
  assert.equal(r.status, 200);
  assert.equal(r.url, `http://localhost:${PORT}/jogo`, 'segue o redirecionamento');
  assert.equal(r.headers['x-frame-options'], 'SAMEORIGIN');
});

test('porta fora da lista não é buscada', async () => {
  await assert.rejects(probeUrl('http://localhost:1/', 'teste'), /endereço não aceito/);
});

const app = ['https://app.exemplo'];
const frames = (headers, origins = app) => allowsFraming(headers, origins);
const csp = (v) => ({ 'content-security-policy': v });

test('X-Frame-Options', () => {
  assert.equal(frames({}), true, 'sem cabeçalho: abre');
  assert.equal(frames({ 'x-frame-options': 'SAMEORIGIN' }), false);
  assert.equal(frames({ 'x-frame-options': 'deny' }), false);
  assert.equal(frames({ 'x-frame-options': 'SAMEORIGIN, SAMEORIGIN' }), false);
  assert.equal(frames({ 'x-frame-options': 'ALLOW-FROM https://app.exemplo' }), true, 'ALLOW-FROM: os navegadores ignoram');
});

test('frame-ancestors (vale mais que X-Frame-Options)', () => {
  assert.equal(frames(csp("frame-ancestors 'none'")), false);
  assert.equal(frames(csp("default-src 'self'; frame-ancestors 'self'")), false);
  assert.equal(frames({ ...csp('frame-ancestors *'), 'x-frame-options': 'DENY' }), true);
  assert.equal(frames(csp("default-src 'self'")), true, 'CSP sem frame-ancestors: não impede');
  assert.equal(frames({ ...csp("default-src 'self'"), 'x-frame-options': 'DENY' }), false);
  assert.equal(frames(csp('frame-ancestors https://app.exemplo')), true);
  assert.equal(frames(csp('frame-ancestors https://outro.exemplo')), false);
  assert.equal(frames(csp('frame-ancestors app.exemplo')), true, 'sem esquema');
  assert.equal(frames(csp('frame-ancestors https://*.exemplo')), true);
  assert.equal(frames(csp('frame-ancestors https://*.app.exemplo')), false, '*. não inclui o próprio domínio');
  assert.equal(frames(csp('frame-ancestors https:')), true);
  assert.equal(frames(csp('frame-ancestors https:'), ['http://app.exemplo']), false);
  assert.equal(frames(csp('frame-ancestors http://app.exemplo')), true, 'http inclui o https');
  assert.equal(frames(csp('frame-ancestors https://app.exemplo:8443')), false, 'outra porta');
  assert.equal(frames(csp('frame-ancestors https://app.exemplo:8443'), ['https://app.exemplo:8443']), true);
  assert.equal(frames(csp('frame-ancestors https://app.exemplo/jogos/')), true, 'caminho não importa');
  assert.equal(frames(csp("frame-ancestors *, frame-ancestors 'self'")), false, 'duas políticas: as duas precisam deixar');
  assert.equal(frames({ 'content-security-policy': ["frame-ancestors 'self'", 'frame-ancestors *'] }), false);
  assert.equal(frames(csp('frame-ancestors https://outro.exemplo https://app.exemplo'), ['http://localhost:3001', 'https://app.exemplo']), true);
});
