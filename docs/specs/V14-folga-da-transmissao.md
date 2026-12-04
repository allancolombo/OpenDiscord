# V14 — Folga da transmissão (internet instável)

Pedido: na transmissão de tela, quem transmite e quem assiste se ajustam ao ping de cada pessoa,
com um buffer (atraso) para não perder a transmissão nem tanto FPS.

## Quem assiste: folga no buffer
- O vídeo e o som da tela que estou assistindo passam por um buffer de reprodução
  (`RTCRtpReceiver.jitterBufferTarget`; no Chromium antigo, `playoutDelayHint`). A voz da chamada
  fica de fora: a conversa continua sem atraso.
- A cada 2 s a folga é recalculada pelo ping, pela variação de atraso (lida no áudio: a do vídeo
  vem inflada pelo tamanho dos quadros), pela perda e pelos pacotes por quadro do vídeo.
- Conta (`web/src/voice/streamBuffer.ts`): um quadro + 3× a variação + um **reenvio** (ping × 1,3
  + 2× a variação) para cada reenvio que a perda pede. Pacote perdido, o navegador pede de novo e
  ele leva um ping para chegar; se o reenvio também se perde, mais um ping. Com perda *l* e *n*
  pacotes por quadro, um quadro fica incompleto depois de *k* reenvios com chance ≈ *n·l^(k+1)*: a
  folga cobre o menor *k* (até 4) que deixa no máximo uma travada por minuto (Mais estável: uma a
  cada cinco minutos).
- **Sobe na hora**; se travou mesmo assim, sobe mais 25% (até o dobro do que a conta pede).
  **Desce devagar**: nada nos 20 s depois de uma travada, depois no máximo 10% por leitura. A perda
  lembrada também cai 10% por leitura.
- Modos (Configurações > Voz e vídeo > "Atraso da live que você assiste", salvo no navegador):

  | Modo | Folga | Para quê |
  |---|---|---|
  | Automático (pelo ping), padrão | 40–800 ms | quase nada numa internet boa, o necessário numa instável |
  | Mais estável | 150–1500 ms | Wi-Fi fraco, internet de celular |
  | Menor atraso | a do navegador | imagem o mais rápido possível, pode travar |

- O selo da live mostra a folga em uso: "720p · 20 fps · 5,8 Mbps · H264 · folga 558 ms".

## Quem transmite: uma cópia por pessoa
- Na malha cada pessoa assistindo recebe uma cópia própria. O retorno do WebRTC de cada uma
  (`remote-inbound-rtp`: perda e ping) decide o nível da cópia dela:

  | Nível | Quando | Resolução | Bitrate | FPS |
  |---|---|---|---|---|
  | 0 | normal | a do preset | teto do preset | o do preset |
  | 1 | perda ≥ 3% ou ping ≥ 400 ms | ÷ 1,5 | 60% | o mesmo |
  | 2 | perda ≥ 8% | ÷ 2 | 35% | o mesmo |

- Baixa depois de 2 leituras ruins seguidas (4 s), direto ao nível pedido; sobe um nível por vez
  depois de 5 leituras boas (10 s), com régua mais exigente para subir. Texto nítido segura a
  resolução (só o bitrate baixa). Quadros menores têm menos pacotes para perder, o que também
  diminui a folga que quem assiste precisa.
- O selo da própria transmissão avisa: "1 pessoa em resolução menor".

## Teste
- `tests/stream-buffer.mjs` (7 casos, `node --test`): conta da folga e dos reenvios, subir e
  descer, travada, limites e modos; níveis de quem transmite e os parâmetros de envio.
- De ponta a ponta, com dois Edge 158 sem tela e um relé UDP piorando a rede de quem assiste (60 ms
  de atraso, ±20 ms de variação, 6% de perda; ping ~120 ms), tela falsa em 1080p30, 60 s:

  | Modo | Travadas | Tempo travado | Folga em uso |
  |---|---|---|---|
  | Menor atraso (o navegador sozinho) | 52 | 15,8 s | ~190 ms |
  | Automático, primeira versão (só +1 ping; medido em 30 s) | 23 | 6,7 s | ~230 ms |
  | Automático (esta conta) | 1 | 0,25 s | 560–730 ms |

  Os quadros mostrados por segundo ficaram iguais nos três (~20, o limite da CPU do teste): a folga
  troca travada por atraso, não por quadros. Quem transmite baixou essa pessoa para o nível 1 (720p, mesmo FPS) e as outras seguiriam em
  1080p. Rede boa: folga 84 ms, 1080p, sem redução.
