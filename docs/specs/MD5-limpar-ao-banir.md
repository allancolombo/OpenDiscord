# MD5 — Limpar mensagens ao banir e apagar em lote

## O que faz
1. **Ao banir**, quem bane escolhe apagar as mensagens da pessoa neste servidor: não apagar, última hora, 6 h, 12 h, 24 h, 3 dias ou 7 dias.
2. **Apagar em lote**: quem gerencia mensagens clica em "Selecionar mensagens" (ícone de lista) numa mensagem e entra no modo de seleção. Cada clique numa mensagem marca ou desmarca. Uma barra acima da caixa mostra quantas estão marcadas, com **Cancelar** e **Apagar N**. Esc sai da seleção; trocar de canal também.

## Regras
- Lote: até 100 mensagens por vez, só do canal aberto, só quem tem **Gerenciar mensagens** no canal. Só em canais de servidor.
- Banimento: até 168 h (7 dias); só mensagens do banido em canais deste servidor.
- Anexos das mensagens apagadas saem do disco na hora.
- Quem está nos canais recebe um único evento `message:bulk-delete { channelId, ids }` por canal; respostas que citavam as apagadas são reenviadas para mostrar a citação como apagada.
- Auditoria: `message.bulk_delete` (canal e quantidade) e, no `member.ban`, quantas horas e quantas mensagens foram apagadas.

## API
- `POST /api/channels/:id/messages/bulk-delete { ids }` → `{ deleted }`.
- `POST /api/servers/:id/bans` aceita `deleteHours` (0 a 168).

## Teste
`ui-md5.mjs`: permissão, limite de 100, seleção pela tela (marca, desmarca), apagar só as marcadas, tempo real para outra pessoa, resposta preservada, auditoria, Esc, banir limpando 24 h, banir sem limpar.
