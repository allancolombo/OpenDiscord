# A3 — Trocar nome de usuário

## O que faz
A pessoa troca o próprio nome de usuário (o `@` único usado para entrar e para pedidos de amizade) em **Conta e segurança → Nome de usuário**, confirmando com a senha.

## Regras
- Mesmo formato do cadastro: 3 a 32 caracteres, letras, números, `_` ou `.`.
- Único sem diferenciar maiúsculas; em uso → 409 "Esse nome de usuário já está em uso".
- Senha errada → 400. Igual ao atual → 400.
- Limite: **2 trocas por hora**. A terceira devolve 429 dizendo em quantos minutos tentar de novo.
- Mudar só maiúsculas/minúsculas (ex.: `ana` → `Ana`) não conta para o limite.
- O nome antigo fica livre na hora (outra pessoa pode registrá-lo).
- Quem está em servidores, conversas ou amizades com a pessoa recebe `user:update` e vê o `@` novo em tempo real.

## API
- `POST /api/auth/username` `{ username, password }` → usuário público atualizado.

## Banco
- Migração 31: tabela `username_changes (user_id, old_name, changed_at)` com índice por pessoa e data.

## Teste
`ui-a3.mjs`: senha errada, nome inválido, nome em uso, troca pela tela, login com o nome novo, nome antigo livre, membros veem o novo `@`, troca só de maiúsculas, limite de 2 por hora.
