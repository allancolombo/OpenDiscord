# I5 — Acessibilidade (junto com I4 — Aparência)

Janela **Aparência e acessibilidade** (menu do usuário ou Ctrl + ,). Vale só neste aparelho (`opendiscord.appearance` no navegador) e muda na hora.

## I4 — Aparência
- **Tema**: escuro (padrão), claro ou do sistema (segue o claro/escuro do computador e muda junto).
- **Espaçamento**: confortável ou compacto (menos espaço entre mensagens, fotos de 24 px).
- **Tamanho do texto das mensagens**: 12 a 20 px.
- **Escala da interface**: 80% a 150%; o app continua cabendo na janela e os menus abrem onde se clicou.

## I5 — Acessibilidade
- **Reduzir animações**: tira transições e animações; fotos em GIF ficam paradas.
- **Alto contraste**: textos e bordas mais fortes; contorno grosso no item em foco.
- **Sublinhar links** nas mensagens.
- **Anunciar mensagens novas para leitores de tela** (ligado por padrão): uma região `aria-live` lê quem mandou e o texto das mensagens que chegam no canal aberto.
- Já existiam: navegação por teclado nos menus (I2/I3), contorno de foco, texto alternativo nas imagens anexadas (nome do arquivo).

## Código
`appearance.ts` (estado e aplicação como atributos no `<html>`: `data-theme`, `data-density`, `data-zoomed`, `data-reduce-motion`, `data-high-contrast`, `data-underline-links`, `--chat-font`, `--zoom`), `components/AppearanceModal.tsx` (janela e `ScreenReaderAnnouncer`).

## Teste
`ui-i4.mjs` (12 verificações).
