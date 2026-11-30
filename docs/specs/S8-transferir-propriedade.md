# S8 · Transferir propriedade

O dono pode passar o servidor para outro membro.

## Como

1. Abra o cartão do membro.
2. Clique em **Transferir propriedade**.
3. Marque "Entendo que vou deixar de ser o dono".
4. Digite a sua senha.
5. Clique em **Transferir**.

## O que acontece

- O novo dono recebe todos os poderes, inclusive o de excluir o servidor.
- O antigo dono continua no servidor como membro, com os mesmos cargos.
- Ele passa a poder sair do servidor.
- Só o novo dono consegue devolver o servidor.
- Todos os membros veem a mudança em tempo real (evento `server:update`).
- A transferência fica registrada na auditoria como `server.owner`.

## API

`PUT /api/servers/:id/owner` com o corpo `{ userId, password }`.

Respostas de erro:
- **403** se quem pede não é o dono ou se a senha está errada;
- **400** se a pessoa não está no servidor.

## Teste

`tests/ui-s8.mjs` cobre:
- só o dono pode transferir;
- senha errada;
- transferência feita pela tela;
- os menus de quem ficou dono e de quem deixou de ser;
- o registro na auditoria.
