# U7 — GIF como foto de perfil

Pedido do Rodrigo.

## O que faz
- Em **Meu perfil → Enviar/Trocar foto**, um GIF animado é enviado como veio (sem recorte nem conversão), até **8 MB**. PNG, JPG e WEBP continuam recortados no centro e reduzidos no navegador (até 2 MB).
- A foto animada:
  - **anima sempre** nas fotos grandes (64 px ou mais: perfil, chamada, chamada recebida);
  - nas listas (conversa, membros, mensagens diretas, amigos, painel do usuário) aparece **parada no primeiro quadro** e **anima ao passar o mouse** na linha;
  - com "reduzir movimento" ligado no sistema, só anima no hover.
- O recorte redondo é feito na exibição (`object-fit: cover`).

## Como funciona
- `Avatar` descobre se a foto é GIF lendo os 4 primeiros bytes (a mídia é imutável, então o resultado fica em cache pela sessão) e gera o quadro parado com `createImageBitmap` + canvas.
- Dois `<img>` (parado e animado); o CSS escolhe qual mostrar.
- Servidor: a rota `PUT /api/me/avatar` aceita até 8 MB, mas recusa formatos que não são GIF acima de 2 MB. O erro 413 do limite do corpo agora informa o limite certo.

## Teste
`ui-u7.mjs` (8 verificações); `ui-u2`, `ui-u3` e `ui-s4` continuam passando.
