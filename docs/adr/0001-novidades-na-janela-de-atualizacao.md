# 0001. Toda funcionalidade nova e toda correção de bug entram na janela de novidades

- **Status:** Aceita
- **Data:** 2026-12-08

## Contexto

O Concord muda quase todo dia, e quem usa não fica sabendo o que chegou nem o que foi consertado.
Já existe a janela **"Novidades do Concord"** (`web/src/components/WhatsNew.tsx`): ela abre sozinha uma
vez quando chega uma versão com novidades e pode ser aberta de novo pelo número da versão, embaixo da
barra de servidores. O conteúdo dela vem de `web/src/changelog.ts`.

Sem uma regra, a lista só é atualizada quando alguém lembra, e a janela perde o sentido.

## Decisão

**Toda funcionalidade nova e toda correção de bug que a pessoa usuária consegue perceber são
registradas em `web/src/changelog.ts` no mesmo commit (ou PR) que entrega a mudança.** Uma mudança
assim não é considerada pronta sem o item na janela de novidades.

Ficam de fora só as mudanças que ninguém percebe usando o app: refatoração, testes, documentação,
CI, scripts de build, ajustes internos de desempenho sem efeito visível. Na dúvida, registre.

## Como cumprir

### Onde

`web/src/changelog.ts`, na lista `RELEASES`. A janela que abre sozinha mostra apenas a **primeira**
entrada da lista, e cada pessoa a vê uma vez por `id`. O botão "Novidades" abre a caixinha com todas
as entradas, então as antigas continuam sendo lidas.

### Acrescentar na entrada atual ou criar uma nova

- **A primeira entrada ainda não chegou à `master`** (foi criada neste mesmo ciclo da `desenv`):
  acrescente o seu item no `items` dela. Se o título dela não cobrir mais o conjunto, ajuste o título.
- **A primeira entrada já chegou à `master`** (já foi vista por quem usa): crie uma entrada nova
  **no começo** da lista, com um `id` novo. O `id` novo é o que faz a janela abrir de novo para todo
  mundo.

Formato do `id`: `AAAA-MM-DD-assunto-curto` (por exemplo `2026-12-10-mensagens`). Nunca reaproveite
um `id` e nunca mude o `id` de uma entrada que já chegou à `master` (a janela abriria de novo com o
mesmo conteúdo). As entradas antigas ficam na lista como histórico; não apague.

### Como escrever o item

```ts
{ emoji: '🎵', title: 'Rádio da chamada', text: 'Use o botão de música para montar uma fila do YouTube que todos ouvem juntos.' },
```

- **`title`**: o nome da funcionalidade como a pessoa vê na tela, curto (duas a quatro palavras).
  Tem que ser único dentro da entrada (é a chave da lista na janela).
- **`text`**: uma ou duas frases dizendo **onde fica e como usar**, em português simples, falando
  com a pessoa ("Clique…", "Segure…"). Sem nome de arquivo, de componente ou de API. Se só funciona
  num lugar (app para Windows, celular, só para administradores), diga.
- **`emoji`**: um emoji que lembre a funcionalidade.
- **Correção de bug:** use o emoji `🐛` e um título que diga o que voltou a funcionar, não o
  defeito. Exemplo: `{ emoji: '🐛', title: 'Áudio da live', text: 'O som da transmissão não some mais quando alguém entra na chamada depois de ela começar.' }`.
- Ordem dos itens: novidades primeiro (as mais importantes em cima), correções no fim.

### Antes de abrir o PR ou fazer o merge

- [ ] A mudança é visível para quem usa? Se sim, tem item em `web/src/changelog.ts`.
- [ ] O item entrou na entrada certa (atual se ainda não está na `master`, nova se já está).
- [ ] O `id`, quando novo, segue `AAAA-MM-DD-assunto` e não repete nenhum outro.
- [ ] O texto diz onde fica e como usar, sem termos técnicos.

## Consequências

- Quem usa fica sabendo de cada novidade e correção uma vez, logo depois da atualização.
- Cada funcionalidade e correção custa alguns minutos a mais para escrever o item.
- Em merges com várias branches, `changelog.ts` pode dar conflito na primeira entrada. Resolva juntando
  os itens das duas partes.
- Se a lista de uma entrada ficar longa demais para a janela, é sinal de que a entrada já devia ter
  ido para a `master` e uma nova devia ter sido aberta.
