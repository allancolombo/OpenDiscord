# I1 · Celular e app instalável

## Layout em tela pequena (até 760 px de largura)

Aparece **um painel por vez**:

| Painel | O que mostra | Como chegar |
|--------|--------------|-------------|
| Navegação | barra de servidores + canais do servidor (ou Amigos e conversas, no Início) | botão de menu (☰) no cabeçalho, deslizar para a direita, botão voltar |
| Canal | o canal, a conversa, a chamada ou a tela de Amigos, em tela cheia | tocar num canal ou conversa, deslizar para a esquerda |
| Membros | a lista de membros, deslizando por cima do canal | botão de membros no cabeçalho, deslizar para a esquerda no canal |

- Tocar num servidor mostra os canais dele; tocar num canal abre o canal.
- O botão **voltar** do aparelho (ou do navegador) volta um painel, em vez de sair do app.
- O botão de menu mostra um ponto quando há canais com mensagens não lidas.
- Os gestos não disparam em controles deslizantes nem dentro da caixa de mensagem.
- Os modais viram uma folha que sobe da parte de baixo da tela, com rolagem.
- Os campos usam fonte de 16 px (o iOS não dá zoom ao focar), os alvos de toque têm pelo menos 40 px e as
  ações que no computador só aparecem ao passar o mouse ficam sempre visíveis.
- Respeita as áreas seguras de telas com entalhe (`safe-area-inset`) e a altura real da tela com o teclado
  aberto (`100dvh`, `interactive-widget=resizes-content`).
- Com "reduzir movimento" ligado no sistema, as animações dos painéis ficam desligadas.

No computador nada muda: os painéis continuam lado a lado.

## Instalável como app (PWA)

- `manifest.webmanifest` com nome, cores, modo `standalone` e ícones 192/512, mais um ícone *maskable*
  (Android recorta no formato do aparelho) e o `apple-touch-icon` para iOS.
- A tela de abertura do Android sai do manifesto (cor de fundo + ícone); no iOS, o fundo escuro aparece antes
  do app carregar, sem piscar branco. Depois, o app mostra a própria tela de carregamento com o logo.
- Quando o navegador permite instalar (Chrome, Edge, Android), aparece **Instalar app** no menu da própria
  foto. No iOS, a instalação é pelo "Adicionar à Tela de Início" do Safari.

### Service worker (`/sw.js`, só no build de produção)

- A API (`/api/*`), o tempo real (`/socket.io`) e os arquivos enviados **nunca** passam pelo cache.
- `/assets/*` (nomes com hash) vêm do cache primeiro.
- A página vem da rede; sem rede, abre a última cópia guardada (o app mostra "tentando reconectar").
- O servidor agora entrega `/assets/*` com `Cache-Control: immutable, max-age=1 ano`.

Notificações push com o app fechado são o item N5, que depende deste.
