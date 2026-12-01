# M5 · Seletor de emoji

## O que a pessoa consegue fazer

- Na caixa de mensagem há um botão de emoji. Ele abre um painel acima da caixa com:
  - um campo de busca (por nome e palavras-chave em português, ou pelo código curto);
  - abas por categoria (carinhas, pessoas, animais e natureza, comida, viagens, atividades, objetos,
    símbolos, bandeiras) e uma seção **Recentes** no topo;
  - uma grade de emojis; ao passar o mouse, o rodapé mostra o nome e o código curto (ex.: `:rosto_sorridente:`);
  - um seletor de **tom de pele**, que vale para todos os emojis que aceitam tom.
- Clicar num emoji insere o emoji na posição do cursor. Com `Shift` pressionado o painel continua aberto
  para escolher vários; sem `Shift` ele fecha.
- `Esc` ou clicar fora fecha o painel.
- Digitando `:` seguido de pelo menos 2 letras, aparece uma lista com até 8 sugestões. `↑`/`↓` escolhem,
  `Enter` ou `Tab` inserem, `Esc` fecha a lista.
- Digitar um código completo, como `:coracao_vermelho:` ou `:heart:`, troca o texto pelo emoji na hora.

## Regras

- Os dados de emoji vêm do padrão Unicode (nomes e palavras-chave do CLDR em português). Emojis de versões
  do padrão que o sistema da pessoa ainda não desenha não aparecem no painel (evita quadradinhos vazios). Os códigos curtos
  aceitos são os nomes do CLDR em português e os códigos em inglês do conjunto aberto `emojibase`.
- Os **Recentes** guardam até 24 emojis por navegador, do mais recente para o mais antigo.
- O tom de pele escolhido fica salvo no navegador.
- Os dados não entram no carregamento inicial do app: são baixados em segundo plano logo depois que a
  caixa de mensagem aparece, para que `:codigo:` já funcione na primeira vez.
- O painel é reutilizável: o mesmo componente serve para escolher reações (M2).

## Fora do escopo

- Emojis personalizados do servidor (M13).
