# B1 — Webhooks de entrada

Quem tem Gerenciar servidor pode criar até 10 webhooks por canal de texto que consegue ver.
Configurações do servidor › Webhooks permite escolher canal, nome e avatar HTTPS opcional,
listar, renovar o endereço secreto e revogar. O segredo só aparece na criação/renovação;
o banco guarda seu SHA-256. Renovar invalida o endereço antigo. Revogar não apaga mensagens.

## Contrato

- `GET /api/servers/:id/webhooks`: lista metadados, sem segredos, apenas em canais visíveis.
- `POST /api/channels/:id/webhooks`: `{ name, avatarUrl? }`; devolve metadados e `token` uma vez.
- `PATCH /api/webhooks/:id`: renova e devolve um novo `token`.
- `DELETE /api/webhooks/:id`: revoga (204).
- `POST /api/webhooks/:id/:token`, sem login: `{ content, username?, avatar_url? }`.
  Texto não vazio, até 2000 caracteres; nome até 80; avatar HTTPS sem credenciais, até 2048.
  Devolve a mensagem criada (201). Segredo inválido/revogado: 404. JSON inválido: 400.
  Limite persistido de 8 mensagens por 5 segundos por webhook: 429 e `Retry-After`.

O endereço usa a origem pública em que o app foi aberto. Trate-o como uma senha.
Só publique o endereço na configuração do sistema que vai enviar as mensagens.

## Mensagens e acesso

Mensagens guardam uma cópia do nome/avatar do envio, aparecem no histórico e em tempo real,
na busca, nas respostas e nas fixadas. Não representam uma conta de pessoa; não têm perfil,
edição por membros nem pedidos de amizade. Quem gerencia mensagens pode apagá-las.
Menções não disparam notificações. O webhook é uma integração autorizada pelo gestor:
não usa permissões, modo lento ou castigos de uma conta, nem as regras de automod de membros.
Não aceita anexos, comandos, edição ou exclusão por token nesta versão.
Apagar o canal ou servidor também revoga seus webhooks. Mensagens existentes mantêm identidade
mesmo após renovar/revogar. Auditoria registra criação, renovação e revogação sem o segredo.

## Validação

Teste HTTP em banco isolado: permissões de gestão e canal privado, envio sem sessão, validação
de payload, identidade no histórico/resposta/busca, limite, renovação, revogação, auditoria e
persistência das mensagens. Verificar também uma mensagem normal após a migração.

Implementado na migração 38. `tests/api-b1.mjs` valida 67 respostas e garantias de contrato,
incluindo criações e envios simultâneos. O teste exige um banco cujo nome termine em `_test`.
Criação, renovação e revogação também foram verificadas pela interface no navegador.
