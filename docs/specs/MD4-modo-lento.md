# MD4 — Modo lento

## O que faz
Por canal de texto, quem gerencia o canal define um intervalo mínimo entre as mensagens de cada pessoa (5 s a 6 h). Quem está no canal vê "Modo lento: 10 s" abaixo da caixa de mensagem e, depois de mandar, um contador até poder mandar de novo.

## Regras
- Intervalos aceitos: desligado, 5 s, 10 s, 15 s, 30 s, 1 min, 2 min, 5 min, 10 min, 15 min, 30 min, 1 h, 2 h, 6 h.
- Só em canais de texto de servidor (conversas privadas não têm).
- Quem tem **Gerenciar mensagens** ou **Gerenciar canais** naquele canal não espera (aparece "Modo lento (você não espera)").
- O servidor é quem decide: uma mensagem cedo demais recebe 429 com `retryAfter` (ms). A tela usa esse valor para acertar o contador.
- Durante a espera, o texto fica na caixa; ao terminar o contador, Enter manda normalmente.
- A troca aparece no registro de auditoria ("Modo lento: Desligado → 10 s").

## API
- `PATCH /api/channels/:id` aceita `slowmode` (segundos, um dos valores acima).
- Canal devolve `slowmode`.
- `POST /api/channels/:id/messages` pode responder `429 { error, retryAfter }`.

## Banco
- Migração 32: `channels.slowmode` (INTEGER, 0 = desligado) e tabela `slowmode_last (channel_id, user_id, sent_at)`, gravada de forma atômica antes de aceitar a mensagem.

## Teste
`ui-md4.mjs`: permissão, valor inválido, ligar pela tela, aviso e contador para a membro, texto preservado na espera, recusa do servidor com `retryAfter`, dona isenta, envio depois do intervalo, auditoria, desligar.
