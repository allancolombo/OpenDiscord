# M11 · Marcar como não lida e linha "Novas"

## Marcar como não lida

- Na mensagem: botão **Marcar como não lida** (envelope) ou <kbd>Alt</kbd> + clique na mensagem.
- A mensagem escolhida e todas as seguintes voltam a contar como novas, inclusive as menções (o contador
  vermelho volta). Vale em todos os aparelhos da pessoa (o ponto de leitura fica no servidor).
- Enquanto a pessoa continua no canal, ele **não** se marca como lido sozinho: aparece a barra "Canal
  marcado como não lido · Marcar como lido". Sair do canal e voltar (ou o botão da barra) marca como lido.

## Marcar como lido

- **Marcar tudo como lido** no menu do servidor (clique no nome do servidor): todos os canais que a pessoa
  vê ficam lidos, com as menções zeradas, em todos os aparelhos.
- Abrir o canal continua marcando como lido, como antes.

## Linha "Novas"

Ao entrar num canal com mensagens não lidas, uma linha vermelha "NOVAS" aparece antes da primeira mensagem
nova (de outra pessoa). Ela fica no lugar enquanto a pessoa está no canal, mesmo depois de o canal ser
marcado como lido, e some ao entrar de novo sem novidades. Marcar como não lida move a linha para a
mensagem escolhida.

## API

- `POST /api/channels/:id/unread` `{ messageId }` → o ponto de leitura vai para antes da mensagem; devolve
  `{ channelId, serverId, lastReadId, mentions }` e emite `read:unread` para os aparelhos da pessoa.
- `POST /api/servers/:id/ack` → marca o servidor como lido (204) e emite `read:ack` por canal.
