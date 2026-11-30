# A1 · E-mail da conta e recuperação de senha

## Onde fica

- **Conta e segurança → E-mail**: adicionar ou trocar o e-mail, ver se está confirmado e reenviar o link.
- Tela de entrada: **Esqueci a senha**, abaixo do campo de senha.

## E-mail da conta

- O e-mail é opcional e só o dono vê (não aparece em perfil, lista de membros nem em nenhuma outra resposta).
- Para cadastrar ou trocar, a pessoa informa a senha atual, porque o e-mail permite redefini-la.
- Um e-mail só pode estar em uma conta (sem diferenciar maiúsculas de minúsculas).
- Ao cadastrar ou trocar, o e-mail fica **aguardando confirmação** e chega um link válido por 24 horas.
  O link funciona mesmo aberto em outro aparelho, sem estar logado; as janelas abertas da conta mudam para
  "Confirmado" na hora.
- Trocar o e-mail invalida os links de redefinição de senha que ainda estavam valendo.

## Esqueci a senha

1. A pessoa informa o usuário ou o e-mail confirmado.
2. A resposta é sempre a mesma ("se existir uma conta... enviamos um link"), para não revelar quais contas existem
   ou têm e-mail. O link só vai para e-mail **confirmado**.
3. O link vale por 30 minutos e uma vez só. Pedir outro invalida o anterior.
4. Ao abrir o link, a pessoa escolhe a nova senha. Todas as sessões abertas são encerradas e ela já entra.

Há um limite de 5 pedidos a cada 15 minutos por conta, por login informado e por IP.

## Segurança

- O banco guarda só o hash (SHA-256) dos tokens dos links, nunca o token.
- O token sai da barra de endereço assim que a página o lê.
- Os links usam `PUBLIC_URL`, nunca o cabeçalho `Host` do pedido (evita links envenenados).

## Configuração

| Variável | Uso |
|----------|-----|
| `SMTP_URL` | Servidor SMTP, ex.: `smtp://usuario:senha@smtp.exemplo.com:587` (ou `smtps://` na 465) |
| `MAIL_FROM` | Remetente |
| `PUBLIC_URL` | Endereço que as pessoas abrem no navegador; os links apontam para ele |

Sem `SMTP_URL`, nada é enviado: o e-mail (com o link) é escrito no log do servidor, e a tela de conta avisa
isso. Serve para desenvolvimento e para instâncias pequenas em que o administrador repassa o link.

## API

| Método | Rota | Corpo | Resposta |
|--------|------|-------|----------|
| `GET` | `/api/auth/me` | | inclui `email`, `emailVerified`, `emailEnabled` |
| `PUT` | `/api/auth/email` | `{ email, password }` | dados da conta; manda o link de confirmação |
| `POST` | `/api/auth/email/resend` | | `{ ok }` |
| `POST` | `/api/auth/email/verify` | `{ token }` | `{ ok, email }` (sem login) |
| `POST` | `/api/auth/forgot` | `{ login }` (usuário ou e-mail) | sempre `{ ok }` (sem login) |
| `POST` | `/api/auth/reset` | `{ token, password }` | `{ token, user }` (sem login) |

Evento em tempo real para o dono: `user:email` `{ email, emailVerified }`.

Migração 20: colunas `users.email` (única, sem diferenciar maiúsculas) e `users.email_verified`, e a tabela
`email_tokens`.
