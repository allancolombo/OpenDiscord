# D2 · Amigos

## Onde fica

O logo no topo da barra de servidores virou o botão **Início**. Ele abre a área fora dos servidores, com a lista
**Amigos** (e, depois, as conversas privadas do D1). Quando há pedidos de amizade recebidos, o botão mostra a
contagem em vermelho. Recarregar a página volta para a última tela, seja o início ou um servidor.

## Lista de amigos

Abas no topo:

- **Online**: amigos conectados agora.
- **Todos**: todos os amigos, online ou não.
- **Pendentes**: pedidos recebidos (aceitar ou recusar) e enviados (cancelar). O número mostra os recebidos.
- **Adicionar amigo**: campo para o nome de usuário (com ou sem @, sem diferenciar maiúsculas).

Uma busca filtra a aba atual por nome ou usuário. Cada amigo tem o botão **Desfazer amizade**, com confirmação.
O estado online/offline dos amigos atualiza na hora, mesmo sem servidor em comum.

Quem ainda não está em nenhum servidor vê, embaixo, os atalhos **Criar servidor** e **Entrar com convite**.

## Regras

- Mandar pedido para quem já mandou um para você vira amizade na hora.
- Pedido repetido, pedido para si mesmo e para quem já é amigo são recusados com mensagem clara.
- Recusar, cancelar e desfazer apagam a relação dos dois lados, sem avisar a outra pessoa.
- Limite de 1000 amigos e pedidos enviados por pessoa.
- Avisos: quem recebe um pedido vê "X mandou um pedido de amizade."; quem mandou vê quando for aceito.

Também dá para mandar pedido pelo **cartão do membro** dentro de um servidor ("Adicionar amigo"). O cartão
mostra se vocês já são amigos ou se o pedido está pendente.

## API

- `GET /api/me/relationships` → `[{ user: { ...usuário, online }, kind: 'friend' | 'outgoing' | 'incoming', since }]`
- `POST /api/me/relationships` `{ username }` → pedido (ou amizade, se a pessoa já tinha pedido)
- `PUT /api/me/relationships/:userId` → aceitar pedido recebido
- `DELETE /api/me/relationships/:userId` → desfazer, cancelar ou recusar
- Eventos: `relationship:update` (relação como ficou) e `relationship:remove` `{ userId }`; `presence` e
  `user:update` também chegam para os amigos.
- Migração 16: tabela `relationships` (uma linha por ponto de vista; o tipo `blocked` fica reservado para o D3).
