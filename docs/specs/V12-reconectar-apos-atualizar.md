# V12: voltar para a chamada depois de atualizar a página

## Problema
Ao apertar F5 (ou quando o cliente é atualizado e a página recarrega) no meio de uma chamada, a pessoa caía da voz e precisava entrar de novo no canal.

## Comportamento
- Recarregar a aba durante uma chamada traz a pessoa de volta ao mesmo canal (servidor ou conversa privada), com o microfone e o áudio como estavam (silenciado/ensurdecido).
- Só vale para **recarregar a mesma aba** em até 2 minutos. Fechar a aba, abrir o endereço de novo ou duplicar a aba não entra sozinho.
- Quem saiu da chamada antes de atualizar não volta.
- Se o canal sumiu ou a pessoa perdeu a permissão de conectar, não tenta entrar.
- Se o navegador bloquear o som até o primeiro clique, aparece um aviso ("Clique em qualquer lugar para ativar o áudio") e o áudio é retomado no primeiro clique ou tecla.

## Implementação
- `web/src/voice/engine.ts`: no `pagehide`, com a chamada conectada, grava `{serverId, channelId, muted, deafened, at}` em `sessionStorage` (`opendiscord.resumeVoice`). `resumeVoiceAfterReload()` lê e apaga a entrada, confere `PerformanceNavigationTiming.type === 'reload'` e o prazo, espera o socket conectar e chama `joinVoice`.
- `web/src/actions.ts`: `startSession` chama `resumeVoiceAfterReload(canResumeVoice)`; `canResumeVoice` confere se o servidor e o canal de voz ainda existem e se há permissão de conectar.
- `web/src/components/Media.tsx`: o evento `od:audio-unlock` retoma o AudioContext de reprodução e os elementos de áudio parados.
- O servidor já derruba a sessão antiga do mesmo usuário ao entrar de novo, então não fica participante duplicado.

## Teste
`tests/ui-reconnect.mjs`: entra, silencia, F5 volta silenciado; sair e atualizar não volta; abrir o endereço de novo não volta.
