# A5 — Desativar ou excluir conta

## O que faz
Em **Conta e segurança → Desativar ou excluir conta**, com a senha:
- **Desativar**: encerra todas as sessões; ninguém consegue mandar mensagem direta nem pedido de amizade. Entrar de novo reativa a conta (aviso "Sua conta foi reativada").
- **Excluir** (precisa marcar "Entendo que excluir não tem volta"): a conta vira **"Conta excluída"** (nome, foto, banner, bio, status e e-mail apagados), o nome de usuário fica livre, sai de todos os servidores e grupos e perde as amizades. As mensagens continuam, com o autor "Conta excluída". Não dá mais para entrar.

## Regras
- Dono de servidor precisa transferir a propriedade (S8) ou excluir os servidores antes; a mensagem cita os servidores.
- Conversas 1:1 antigas continuam visíveis para a outra pessoa, mas não aceitam mensagens novas.
- O usuário público ganha `deleted: true` quando a conta foi excluída.

## API
- `POST /api/auth/account/disable { password }`, `POST /api/auth/account/delete { password }`.
- `POST /api/auth/login` devolve `reactivated: true` ao reativar.

## Banco
- Migração 37: `users.disabled_at`, `users.deleted_at`.

## Teste
`ui-a5.mjs` (14 verificações).
