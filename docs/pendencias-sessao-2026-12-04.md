# Pendências da sessão de 04/12/2026

O que foi feito compila (web, servidor e app desktop), mas nada foi testado rodando:
o banco não estava acessível aqui e o app instalado na máquina estava na versão 0.1.140.

## Precisa publicar

- **Servidor**: migrações 52 (`games.forced` + `minecraft.exe`) e 53 (`profile_items`).
  Rodam sozinhas ao subir o servidor.
- **App desktop**: versão nova para valer o botão de atualizar, a versão na barra,
  o "Selecionar processo" e a detecção de jogo em janela / Minecraft (Modrinth).

## Testar depois de publicar

### Atualização pelo topo
- [ ] Com versão nova publicada, o ícone verde de download aparece na barra de título
      (ao lado da caixa de entrada) quando o app termina de baixar.
- [ ] Clicar instala e reabre, inclusive no meio de uma chamada.
- [ ] Fora de chamada continua instalando sozinho (como antes).
- [ ] O canto direito da barra mostra `vX.Y.Z` = versão do executável instalado.
- Observação: o botão só aparece na barra própria do app (versões com `__CONCORD_TITLEBAR__`).
  O ícone não aparece no navegador.

### Verde de quem fala
- [ ] Falar normal: o verde fica aceso sem piscar entre as sílabas.
- [ ] Ruído baixo de fundo não acende.
- Ajuste fino, se precisar: `SPEAK_ON`, `SPEAK_OFF` e `SPEAK_HOLD_MS` em `web/src/voice/engine.ts`.

### Arrastar para outro canal de voz
- [ ] Clicar e segurar numa pessoa da lista de canais e soltar em outro canal de voz move ela.
- [ ] Só funciona com a permissão "Mover membros" (já existia nos cargos) e cargo acima
      (ou arrastando a si mesmo).

### Banner com GIF
- [ ] Enviar GIF animado no banner continua animado no cartão (até 8 MB).

### Painel de personalização (superadmin)
Fica em Configurações > Admin, abaixo dos jogos.
- [ ] Fonte: enviar WOFF2/TTF; aparece em Editar perfil > Fonte do nome e no cartão dos outros.
- [ ] Tema e degradê: aparecem nas cores do editor.
- [ ] Decoração: imagem/GIF transparente aparece em volta da foto (tamanho 1,4× a foto;
      ajustar em `.deco.deco-custom > .deco-img` no `styles.css` se ficar grande/pequena).
- [ ] Efeito: imagem/GIF por cima do cartão.
- [ ] Esconder (olho) tira do editor; quem já usava volta ao padrão na próxima vez que salvar o perfil.
- [ ] Excluir apaga o item e o arquivo do banco.

## Não feito / ideias

- **Vozes do Concord vazando na transmissão**: não reproduzido. A captura já exclui o processo do
  Concord e os filhos dele (conferido na biblioteca WASAPI e na árvore de processos do WebView2).
  Falta saber: tela inteira ou janela, app ou navegador, e qual versão.
- **Decorações/efeitos animados por código (CSS)** continuam só os que vêm no app. Os novos do painel
  são por imagem/GIF. Criar uma animação nova em CSS ainda exige mudar o código.
- **Ordem dos itens no painel**: o servidor aceita `position`, mas o painel ainda não tem arrastar
  para reordenar (entram na ordem de criação).
- **Itens escondidos/excluídos**: o perfil de quem usava guarda o id antigo até salvar de novo; o
  cartão ignora id desconhecido (mostra o padrão), então não quebra nada.
