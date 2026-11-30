# V4 — Sensibilidade de entrada

## O que faz
No modo **Detecção de voz**, o microfone só transmite quando o nível passa de um limite. Em **Voz, vídeo, sons e notificações → Modo de entrada** aparece:
- **Ajustar a sensibilidade automaticamente** (ligado por padrão): o limite acompanha o barulho do ambiente.
- Desligado, um controle deslizante de -60 dB a 0 dB define o limite fixo.
- Um medidor ao vivo mostra o nível do microfone, a marca do limite e se está transmitindo (verde) ou em silêncio (amarelo). Funciona durante a chamada e também com "Testar microfone".

## Como funciona
- O nível é medido num AudioWorklet (`voice/levelWorklet.js`), a cada 20 ms, sobre uma cópia da faixa do microfone. Medir no processo de áudio evita os timers lentos de abas em segundo plano.
- Limite automático: o ruído de fundo é o nível que fica abaixo de 85% das medidas dos últimos 3 s; o limite fica 12 dB acima dele, entre -55 e -25 dB.
- Depois que a voz some, o portão fica aberto mais 400 ms para não cortar o fim das palavras.
- O portão só desliga a faixa (`track.enabled = false`); não há renegociação.
- Apertar para falar (V3) ignora o portão.

## Qualidade do áudio na rede
- O envio do microfone ganha `priority: high` e `networkPriority: high`, para a voz não perder banda para a câmera ou a transmissão de tela quando a internet aperta.
- Sem qualidade definida no canal (S6), o teto é 64 kbps. Os parâmetros são reaplicados após cada negociação.

## Preferências (no navegador)
`opendiscord.vadAuto` (`1`/`0`) e `opendiscord.vadThreshold` (dB).

## Teste
`ui-v4.mjs` (10 verificações); `ui-v3.mjs` continua passando.
