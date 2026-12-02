# M18 — Apagar imagens de uma mensagem

Pedido do Rodrigo.

## O que faz
- Passando o mouse numa imagem (ou vídeo) de uma mensagem aparece uma **lixeira** no canto; em arquivos e áudios a lixeira fica ao lado do botão de baixar. No celular a lixeira fica sempre visível.
- O menu de contexto da mensagem (I2) também lista "Apagar imagem: nome" para cada anexo (até 4).
- Pede confirmação. Só aquele anexo some; o texto e os outros anexos continuam. Se era o único conteúdo (sem texto), a mensagem inteira é apagada.
- Quem pode: o autor e quem tem "Gerenciar mensagens". Quando um moderador apaga, fica no registro de auditoria ("apagou nome.png de uma mensagem de Fulano em #canal").
- O arquivo sai do disco do servidor na hora e todos veem a mudança em tempo real.

## API
`DELETE /api/messages/:id/attachments/:attachmentId` → a mensagem atualizada, ou `{ deleted: true }` quando ela foi apagada inteira.

## Teste
`ui-m18.mjs` (10 verificações).
