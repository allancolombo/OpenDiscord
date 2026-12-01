# M12 · Avisos do sistema

Mensagens automáticas que contam o que aconteceu no canal, além do aviso de mensagem fixada (M8).

## Entrada no servidor

- Quando alguém entra por convite, aparece no **canal dos avisos** uma mensagem de boas-vindas com o nome
  da pessoa. A frase varia (seis frases próprias), escolhida pelo id da mensagem, então todos veem a mesma.
- Servidor novo: o canal dos avisos é o `#geral`. Servidores que já existiam recebem o primeiro canal de
  texto (migração 24).
- **Configurações do servidor › Visão geral › Avisos automáticos**:
  - *Canal dos avisos*: qualquer canal de texto do servidor, ou **Nenhum** (desliga os avisos de entrada).
  - *Avisar quando alguém entrar*: liga/desliga só esse aviso.
- Mudanças ficam no registro de auditoria (`server.update`, chaves `system_channel` e `system_join`).
- Quem tem *Gerenciar mensagens* pode apagar o aviso.

## Chamadas na conversa privada

- Quem inicia uma chamada sem ninguém nela cria o aviso "**X** iniciou uma chamada", com o botão **Entrar**
  enquanto ela durar.
- Quando a última pessoa sai, o aviso é atualizado em tempo real:
  - alguém atendeu → "**X** iniciou uma chamada que durou 3 minutos";
  - ninguém atendeu → para quem ligou, "… que ninguém atendeu"; para os outros, "Chamada perdida de **X**"
    (ícone vermelho).

## Regras dos avisos

Como os de fixar: não se editam, não se respondem, não se fixam, não tocam som nem geram menção, e não se
agrupam com as mensagens vizinhas.

## API e dados

- `servers.system_channel_id` (nulo = sem avisos) e `servers.system_join` (padrão ligado); a API devolve
  `systemChannelId` e `systemJoin` no servidor.
- `PATCH /api/servers/:id` aceita `name`, `systemChannelId` (canal de texto deste servidor ou `null`) e
  `systemJoin`. Exige *Gerenciar servidor*.
- Mensagens `type: 'join'` (conteúdo vazio, autor = quem entrou) e `type: 'call'` (conteúdo JSON
  `{ startedAt, endedAt?, answered? }`, autor = quem ligou). O fim da chamada chega como `message:update`.

## Teste

`tests/ui-m12.mjs`: aviso de entrada (inclusive em tempo real), permissões e validação do PATCH, desligar e
"Nenhum" pelo painel, auditoria, chamada em andamento com botão Entrar e chamada perdida dos dois lados.
