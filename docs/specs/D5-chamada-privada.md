# D5 · Chamada privada

## Ligar

Na conversa privada (D1), o botão de telefone no cabeçalho começa uma chamada de voz. A chamada aparece no topo
da própria conversa, com as mesmas peças das chamadas de servidor: microfone, áudio, câmera, transmissão de
tela, volume por pessoa e o botão de sair. Enquanto a outra pessoa não atende, aparece "Chamando X…".

## Receber

Quem recebe vê um aviso no topo da tela, em qualquer lugar do app, com a foto e o nome de quem liga e dois
botões: **Atender** (entra na chamada e abre a conversa) e **Recusar**.

- O toque é um som próprio que se repete enquanto o aviso estiver aberto, e para depois de 45 segundos.
- Em **Não perturbe** (U1) o aviso aparece, mas sem som.
- Atender em um aparelho para o toque nos outros aparelhos da mesma pessoa.
- Recusar avisa quem ligou ("X recusou a chamada."); quem ligou continua na chamada até sair.
- Quando todo mundo sai, a chamada termina e o toque para.
- Se a chamada já está acontecendo, o cabeçalho da conversa mostra **Entrar na chamada**.

## Regras

- Mesmas regras de quem pode conversar (D1): amigos ou servidor em comum, sem bloqueio (D3).
- Uma chamada por pessoa: entrar numa chamada privada sai da chamada de servidor (e vice-versa).
- A mídia continua ponto a ponto, como nas chamadas de servidor.

## Técnica

- A chamada usa o canal da conversa: `voice:join { channelId }` com o id da conversa.
- Estados: `voice:states` com `serverId: '@me'` (o mesmo id local que o app usa para as conversas).
- `GET /api/me/dms/voice`: chamadas em andamento nas minhas conversas.
- Eventos: `call:ring { channelId, callerId }`, `call:answered`, `call:ended`, `call:declined { userId }`;
  o cliente manda `call:decline { channelId }`.
