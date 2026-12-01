# MD2 · Registro de auditoria

## O que é

Nas configurações do servidor, a aba **Registro de auditoria** mostra quem mudou o quê, do mais novo para o mais
antigo. Cada linha traz a pessoa, a ação em português, os detalhes do que mudou e o horário.

## O que entra no registro

| Área | Ações |
|---|---|
| Servidor | renomear, trocar ou remover o ícone, gerar novo link de convite |
| Canais | criar, editar (nome, tópico, categoria), excluir, mudar exceções de permissão |
| Cargos | criar, editar (nome, cor, permissões ligadas e desligadas, separado, mencionável), excluir |
| Membros | dar e tirar cargos, mudar apelido, expulsar, banir (com motivo), desbanir, castigo e remoção do castigo |
| Voz | silenciar, ensurdecer, mover e desconectar outra pessoa |
| Mensagens | apagar mensagem de outra pessoa, limpar reações |

Não entram: mensagens que a pessoa apaga das próprias, reordenar canais ou servidores, e ações sobre si mesmo na voz.

Cada entrada guarda o **nome do alvo naquele momento**, então canais e cargos excluídos continuam legíveis.
O registro guarda 90 dias; entradas mais antigas são apagadas sozinhas.

## Filtros

- Por pessoa (quem fez).
- Por tipo: Servidor e convite, Canais e permissões, Cargos, Membros e moderação, Mensagens.
- "Carregar mais" busca a página seguinte (50 por vez).

## Permissões

- Permissão nova **Ver registro de auditoria** (`VIEW_AUDIT_LOG`, bit 22). Não vem ligada no `@everyone`;
  dono e Administrador têm.

## API

- `GET /api/servers/:id/audit-log?before=<id>&limit=<1-100>&actorId=<id>&action=<ação ou prefixo terminado em ".">`
- Resposta: `{ entries: [{ id, action, actorId, target: { type, id, name }, changes: [{ key, old, new }], reason, createdAt }], users, hasMore }`.
- Migração 15: tabela `audit_log`.
