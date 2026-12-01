# V5 — Qualidade da conexão

## O que faz
- No painel de voz (canto inferior esquerdo), o botão **Qualidade da conexão** abre a lista das pessoas na chamada com **ping**, **perda de pacotes** e **variação de atraso** de cada uma, mais o ping médio.
- A cor do status "Voz conectada" segue a pior conexão: verde (boa), amarelo (instável), vermelho (ruim). O ícone de sinal também muda.
- No quadro de uma pessoa com conexão instável ou ruim aparece um ícone de sinal fraco; passando o mouse, mostra ping e perda.

## Como mede
- A cada 2 s, `getStats()` de cada conexão (`voice/netStats.ts`):
  - ping: `currentRoundTripTime` do par de candidatos escolhido (ou `roundTripTime` do `remote-inbound-rtp`);
  - perda: a pior entre a perda recente do áudio que chega (diferença de `packetsLost`/`packetsReceived` desde a leitura anterior) e a `fractionLost` que a outra pessoa informa sobre o nosso envio;
  - variação: `jitter` do áudio que chega.
- Níveis: **ruim** se ping > 300 ms, perda > 8% ou variação > 60 ms; **instável** se ping > 150 ms, perda > 2% ou variação > 30 ms; senão **boa**.

## Estado
`useVoice.net: Record<socketId, { rtt, loss, jitter, level }>`; limpo ao sair da chamada ou quando a pessoa sai.

## Teste
`ui-v5.mjs` (8 verificações).
