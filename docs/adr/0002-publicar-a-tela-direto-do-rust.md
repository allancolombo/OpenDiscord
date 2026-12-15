# 0002. Publicar a transmissão de tela direto do processo do app (SDK Rust do LiveKit)

- **Status:** Proposta
- **Data:** 2026-12-15

## Contexto

No app para Windows, a tela é capturada em Rust (`desktop/src-tauri/src/capture.rs`), mas o vídeo
é codificado e enviado pela página, dentro do WebView2:

```
Rust: captura (DXGI/WGC) → reduz e converte para NV12 na placa → WebSocket local
JS:   VideoFrame → MediaStreamTrackGenerator → WebRTC do WebView2 → LiveKit (ou malha P2P / modo TV)
```

Em 15/12/2026 o caminho nativo ficou bem mais leve (fases 1 a 3: redução e NV12 na placa, sem
JPEG, simulcast com uma camada de reserva só). Ainda sobram três custos que só existem porque o
vídeo atravessa o WebView:

1. Cada quadro sai da placa para a memória, passa pelo WebSocket local (cerca de 93 MB/s em 1080p30)
   e é copiado de novo para dentro do `VideoFrame`.
2. Quem escolhe o codificador é o WebRTC do WebView2. Com quadros que vêm da memória, ele tende ao
   H.264 por software (OpenH264), que disputa a CPU com o jogo. O diagnóstico da live (fase 1) mostra
   qual codificador está em uso.
3. Não há controle fino do codificador (perfil, modo de taxa, codificador de hardware específico).

O SDK Rust do LiveKit (crate `livekit`, com `NativeVideoSource`) publica uma trilha a partir do
processo nativo. A documentação do LiveKit diz que os SDKs Rust e Python usam o codificador de
hardware da plataforma quando existe um para o codec negociado, e caem para software quando não
existe. Para o Windows, isso não está confirmado: o README oficial cita só o VideoToolbox (Apple), e um
fork cita NvEnc. Também existe `NativeVideoSource::new_encoded` (a partir do `livekit` 0.7.53) para
publicar H.264 já codificado, mas com uma camada só (sem simulcast).

## Decisão

**Proposta, ainda não decidida.** Avaliar, num protótipo separado, publicar a trilha de vídeo da tela
pelo processo do app com o SDK Rust do LiveKit, só no modo LiveKit, mantendo o caminho atual (trilha
no JS) para a malha P2P, o modo TV, o navegador e o Android.

O protótipo só vira mudança no app se, na mesma máquina e com jogo aberto, ele mostrar:

- `qualityLimitationReason` em `none` na maior parte do tempo, em 1080p30;
- codificador de hardware em uso (NVENC, AMF, QuickSync ou Media Foundation);
- uso de CPU do app bem menor que o caminho atual (fase 3);
- instalador com aumento aceitável (ver Consequências).

## Como cumprir

1. Branch própria; nada disso entra na `master` sem a medição acima.
2. Em `desktop/src-tauri`, acrescentar o crate `livekit` (com `rustls`) só no Windows.
3. Novo comando Tauri `screen_publish({ url, token, preset })`: o app entra na sala com uma identidade
   própria (por exemplo `<socket>~tela`, no mesmo esquema do celular como câmera em `lk.ts`) e publica
   `ScreenShare` a partir de um `NativeVideoSource`, alimentado pelo quadro NV12 que a fase 3 já produz.
   O servidor precisa emitir esse token (`server/src/realtime.ts`).
4. O áudio da tela pode seguir pelo caminho atual (WebSocket PCM → JS) no começo.
5. `engine.ts`: no modo LiveKit e no app desktop, `startNative` pede ao app para publicar em vez de
   montar a trilha; a prévia local (`localScreen`) vem da própria assinatura no LiveKit, com atraso,
   ou de uma trilha local de baixa resolução.
6. Medir com o diagnóstico da live (fase 1) e registrar a tabela antes/depois nesta ADR.

## Consequências

**Melhor:**
- O vídeo não passa mais pelo WebView: sem WebSocket de 93 MB/s e sem cópias extras.
- Chance real de codificador de hardware e controle do codificador, se o SDK oferecer no Windows.

**Mais caro:**
- **Tamanho do instalador:** o crate `livekit` traz o libwebrtc compilado. Hoje o instalador tem
  ~2,5 MB (`releases/windows/Concord_0.1.233_x64-setup.exe`); o libwebrtc deve somar dezenas de MB.
  Medir no protótipo.
- **Dois clientes WebRTC no mesmo app** (o da página e o do Rust) e duas conexões com o LiveKit por
  pessoa transmitindo. Permissões, moderação, sussurro (`setAudience`) e quem assiste
  (`setWatched`) precisam reconhecer a identidade extra.
- **Modo P2P e modo TV** continuam dependendo da trilha no JS: o caminho atual não pode ser removido.
  São dois caminhos de envio para manter e testar.
- **Simulcast:** com `new_encoded` (pré-codificado) não há camadas; quem tem internet fraca perde a
  camada de reserva. Com `NativeVideoSource` comum o SDK faz o simulcast, mas codifica mais de uma vez.
- Build do app mais lento e dependente do libwebrtc pré-compilado do LiveKit para Windows.

**Vigiar:** compatibilidade das versões do SDK com o servidor LiveKit em uso (`livekit/`), e o
comportamento quando o app atualiza no meio de uma chamada.
