# V11 — Qualidade da transmissão de tela

Pedido do Rodrigo: priorizar a qualidade de imagem da transmissão.

## O que mudou
- **Presets com mais resolução e bitrate** (teto por pessoa assistindo; o navegador só usa se a internet aguentar):

  | Preset | Resolução | FPS | Teto | Codec preferido |
  |---|---|---|---|---|
  | Equilibrado (padrão) | 1080p | 30 | 5 Mbps | H.264 |
  | Fluido | 1080p | 60 | 8 Mbps | H.264 |
  | Alta definição | 1440p | 30 | 9 Mbps | H.264 |
  | Máxima (novo) | 1440p | 60 | 14 Mbps | H.264 |
  | Texto nítido | 1440p | 15 | 5 Mbps | VP9 |
  | Economia | 720p | 30 | 1,5 Mbps | H.264 |

- **Codec pelo tipo de conteúdo**: movimento usa H.264 (aceleração por hardware), com os perfis High/Main antes do Baseline; texto nítido usa VP9, que preserva letras finas no mesmo bitrate. Só entram codecs que o navegador consegue codificar. Trocar entre os dois tipos no meio da transmissão renegocia sem parar.
- **Degradação**: texto nítido segura a resolução (`maintain-resolution`); os outros seguram o FPS (`maintain-framerate`). Sem redução de escala inicial (`scaleResolutionDownBy: 1`).
- **Áudio da tela** (jogo, vídeo, música) com teto de 128 kbps em vez do padrão de voz.
- **Troca rápida**: o selo da própria transmissão ("Equilibrado · 1080p30") virou botão; abre a lista de presets e aplica na hora.
- Os parâmetros de envio da tela são reaplicados depois de cada negociação.

## Teste
`ui-v11.mjs` (10 verificações, com uma tela falsa em canvas 1920×1080): teto e FPS, degradação, codec H.264 → VP9 ao trocar para texto nítido, resolução enviada e o selo de quem assiste.
