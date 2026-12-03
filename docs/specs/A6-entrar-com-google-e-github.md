# A6 — Entrar com Google e GitHub

## Onde fica

- Tela de entrada: abaixo do botão **Entrar** (ou **Criar conta**), separados por "ou", os botões
  **Entrar com o Google** e **Entrar com o GitHub**. Cada um só aparece se o servidor tiver o provedor configurado.
- **Conta e segurança → Contas conectadas**: conectar ou desconectar o Google e o GitHub.

## Entrar

- Se a conta do Google/GitHub já está conectada a uma conta do Concord, a pessoa entra nela (uma conta
  desativada é reativada, como no login com senha).
- Se não está, uma conta nova é criada:
  - nome de usuário a partir do @login do GitHub, do e-mail ou do nome (sem acentos e espaços); se estiver em
    uso ou reservado, ganha números no fim ("admin" → "admin37"). Dá para trocar depois (A3);
  - nome de exibição e foto do provedor;
  - o e-mail do provedor, já confirmado, se ele estiver confirmado lá e livre no Concord (o e-mail privado
    `@users.noreply.github.com` não é usado);
  - **sem senha**. Para entrar, usa o Google/GitHub até definir uma senha.
- Se o e-mail do provedor já é o e-mail confirmado de outra conta do Concord, **não** cria uma conta nova nem
  junta as duas sozinho: pede para entrar nela com usuário e senha e conectar o provedor em Conta e segurança.
  Juntar sem a senha entregaria a conta a quem controlasse aquele e-mail no provedor.
- Cancelar no Google/GitHub volta para a tela de entrada com "Você cancelou a entrada com o Google."

## App desktop

- O login acontece no **navegador padrão** (o Google não permite entrar de dentro de apps). O app mostra
  "Continue no navegador…" com **Cancelar**.
- No fim, o navegador mostra "Volte para o Concord" e abre o link `concord://oauth`, que devolve a entrada ao
  app. O app registra o `concord://` no Windows (instalador e ao abrir).
- Versões antigas do app, que não recebem o link, não mostram os botões.

## Contas conectadas

- Uma conta de cada provedor por usuário; uma conta do provedor só pode estar ligada a um usuário.
- Mostra o e-mail (Google) ou o @login (GitHub) e quando foi conectada.
- Não dá para desconectar o último jeito de entrar: conta sem senha precisa definir uma (ou ter o outro
  provedor conectado) antes.
- Excluir a conta (A5) desconecta tudo: o Google/GitHub pode criar uma conta nova depois.

## Conta sem senha

- **Trocar senha** vira **Definir senha** (sem "senha atual"). Depois dela, a pessoa entra também com usuário e senha.
- Ações que pedem a senha (trocar nome de usuário ou e-mail, desativar ou excluir a conta, transferir um
  servidor) não pedem nada: a sessão aberta é a confirmação. O campo "Sua senha" some.

## Segurança

- OAuth 2.0 com PKCE junto ao provedor. Só os provedores com id e segredo configurados ficam ativos.
- A página que começa a entrada recebe um segredo e guarda consigo; o banco guarda só o sha256 dele, do
  `state` e do código de uso único. A entrada só termina com o código **e** o segredo: quem recebe por
  engano (ou de propósito) o link do provedor gerado por outra pessoa entra no Google, mas o código volta
  para o próprio navegador/app, que não tem o segredo. Não dá para "pescar" a conta de ninguém com um link.
- O código de uso único vale 5 minutos e some na primeira tentativa, certa ou errada; a entrada inteira vale 10.
- Conectar exige estar logado ao começar e ao terminar, na mesma conta.
- A página de volta não é guardada em cache nem manda o endereço (`Referrer-Policy: no-referrer`).
- A foto só é baixada dos servidores de imagem do Google/GitHub (https, até 2 MB, formato conferido).
- Limite de 60 começos e 60 términos a cada 5 minutos por IP, e no máximo 5.000 entradas em andamento.

## API

- `GET /api/auth/oauth/providers` → `{ providers: ['google', 'github'] }` (os configurados).
- `POST /api/auth/oauth/:provider/begin { intent: 'login' | 'link', client: 'web' | 'desktop' }` →
  `{ url, verifier }`. `link` exige o token.
- `GET /api/auth/oauth/:provider/callback` (volta do provedor): na web redireciona para `/?oauth=<código>`
  ou `/?oauth_error=<mensagem>`; no app desktop mostra a página que abre `concord://oauth?code=` (ou `?error=`).
- `POST /api/auth/oauth/finish { code, verifier }` → entrar: `{ token, user, created?, reactivated? }`;
  conectar (com o token): `{ linked: { provider, label } }`.
- `GET /api/auth/oauth/accounts` → `{ providers, accounts: [{ provider, label, createdAt }] }`.
- `DELETE /api/auth/oauth/accounts/:provider`.
- `GET /api/auth/me` e as respostas de entrada trazem `hasPassword`. `POST /api/auth/password` aceita só
  `{ next }` em conta sem senha; `password` fica opcional nas rotas que confirmam a senha.

## Banco

- Migração 50: `oauth_accounts` (provedor + id no provedor → usuário) e `oauth_flows` (entradas em andamento).
- Conta sem senha: `users.password_hash = '!'` (nunca confere com nenhuma senha).

## Configuração

`GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` e `GITHUB_CLIENT_ID`/`GITHUB_CLIENT_SECRET`. O endereço de retorno
cadastrado no provedor é `PUBLIC_URL/api/auth/oauth/google/callback` (ou `/github/callback`), então
`PUBLIC_URL` precisa ser o endereço que as pessoas abrem.
