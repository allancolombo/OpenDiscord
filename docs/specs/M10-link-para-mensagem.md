# M10 · Link para mensagem

## Copiar

Passe o mouse na mensagem e use **Copiar link**. O link tem o formato
`https://<instância>/m/<servidor>/<canal>/<mensagem>` (conversas privadas usam `@me` no lugar do servidor).

## Abrir

- **Colado numa mensagem**: vira um atalho "#canal › mensagem" (ou o texto do link, se for `[texto](link)`).
  Clicar abre o servidor e o canal, carrega o histórico até a mensagem se ela for antiga, rola até ela e a
  destaca. Esses links não geram prévia de página (M7).
- **Na barra de endereço** (ou vindo de fora do app): depois de entrar, o app vai direto para a mensagem e o
  endereço volta para `/`.
- Quem não participa do servidor, não vê o canal ou não está na conversa recebe um aviso ("Você não
  participa do servidor dessa mensagem", "Você não tem acesso ao canal…"); nada do conteúdo aparece. A
  checagem de verdade é a do servidor, ao carregar as mensagens.
- Mensagem apagada: aviso "Essa mensagem não existe mais".

## Pular para mensagens antigas

O mesmo mecanismo passa a valer para clicar numa resposta e para o "Ir para" das fixadas (M8): se a mensagem
não está carregada, o app busca o trecho do histórico entre ela e o que já está na tela (mais 25 mensagens
antes, de contexto), até 5 000 mensagens de distância.

## API

`GET /api/channels/:id/messages?until=<mensagemId>&before=<maisAntigaCarregada>` devolve todas as mensagens
desde `until` até antes de `before`, mais 25 anteriores. Acima de 5 000 mensagens: 413.
