# D7 — Adicionar amigo pela conversa

Pedido do Allan: numa mensagem direta com quem ainda não é amigo, oferecer a opção de adicionar.

## O que faz

Numa conversa privada (não em grupo), uma faixa logo abaixo do cabeçalho mostra a situação da amizade:

- **Não são amigos**: "Vocês ainda não são amigos. Adicione *nome* para ver quando está online e conversar mais
  fácil." com **Adicionar amigo**.
- **Pedido enviado**: "Pedido de amizade enviado para *nome*. Aguardando a resposta." com **Cancelar pedido**.
- **Pedido recebido**: "*nome* quer ser seu amigo." com **Recusar** e **Aceitar pedido**.
- **Amigos** ou **bloqueado**: a faixa some.

O começo da conversa (a apresentação com a foto) ganhou os mesmos botões: **Adicionar amigo** / **Pedido enviado ·
cancelar** / **Aceitar pedido de amizade**, ou "Vocês são amigos", mais **Bloquear** (com confirmação).

Tudo muda na hora nos dois lados, pelos eventos de amizade que já existiam. Se a pessoa não aceita pedidos de
quem está pedindo (D6), aparece a mensagem de erro do servidor e nada muda.

## Como funciona

Usa as rotas e eventos de amizade de D2 (`POST /api/me/relationships`, aceitar, remover). Nenhuma rota nova.

## Teste

Conferido no navegador com duas contas: enviar, cancelar, receber, aceitar e a faixa sumindo nos dois lados.
