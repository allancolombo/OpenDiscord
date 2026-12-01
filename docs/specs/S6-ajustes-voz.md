# S6 — Ajustes do canal de voz

## O que faz
- **Editar canal de voz** ganhou:
  - **Limite de pessoas** (sem limite, ou 2 a 25). A barra lateral mostra `02/05` e fica vermelha quando cheio.
  - **Qualidade do áudio**: 8, 16, 32, 64 (padrão), 96 ou 128 kbps. Vira o teto de bitrate do microfone de todos na chamada, aplicado na hora (sem renegociar).
- **Configurações do servidor → Visão geral → Canal de ausentes**: escolher um canal de voz e o tempo (1, 5, 15, 30 min ou 1 h). Quem fica esse tempo sem falar numa chamada vai sozinho para o canal de ausentes e vê um aviso. No canal de ausentes ninguém consegue se desmutar.

## Regras
- O limite geral do servidor (`MAX_VOICE_PARTICIPANTS`, por causa do P2P) continua valendo acima de tudo.
- Quem tem **Mover membros** entra mesmo com o canal cheio (respeitando o limite geral); mover alguém para um canal cheio também.
- "Sem falar": o medidor do próprio microfone não passou do limiar (mutado conta como sem falar). Entrar na chamada zera o contador.
- Auditoria: limite e qualidade em `channel.update`; canal e tempo de ausentes em `server.update`.

## API
- `PATCH /api/channels/:id` aceita `userLimit` (0 a 99) e `bitrate` (8000, 16000, 32000, 64000, 96000, 128000), só em voz.
- `PATCH /api/servers/:id` aceita `afkChannelId` (voz) e `afkTimeout` (60, 300, 900, 1800, 3600).
- Canal de voz devolve `userLimit` e `bitrate`; servidor devolve `afkChannelId` e `afkTimeout`.

## Banco
- Migração 35: `channels.user_limit`, `channels.bitrate`, `servers.afk_channel_id`, `servers.afk_timeout`.

## Teste
`ui-s6.mjs` (14 verificações): validações, editar pela tela, contador 00/02 e 02/02, recusa quando cheio, microfone com `maxBitrate` 32000, configurar ausentes, ir para ausentes (gancho de teste `window.__odVoice.expireAfk()`, só em desenvolvimento), silenciada lá e sem conseguir desmutar, auditoria.
