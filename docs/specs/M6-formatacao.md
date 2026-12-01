# M6 · Formatação completa

Parser próprio (`web/src/markdown.ts`) que gera elementos React; nenhum HTML vindo da mensagem é inserido na
página. A mensagem guardada continua sendo o texto digitado.

## Trechos

| Escreva | Resultado |
|---------|-----------|
| `**texto**` | **negrito** |
| `*texto*` ou `_texto_` | *itálico* (`_` só vale nas bordas de palavra: `nome_de_variavel` fica como está) |
| `***texto***` | negrito e itálico |
| `__texto__` | sublinhado |
| `~~texto~~` | tachado |
| `\|\|texto\|\|` | spoiler: fica coberto até a pessoa clicar (ou Enter/Espaço) |
| `` `código` `` | código em linha |
| `[texto](https://…)` | link com texto; ao passar o mouse aparece o endereço real e há uma setinha indicando link externo |
| `<https://…>` | link sem prévia de imagem |
| `<t:1767225600:F>` | data e hora exibidas no fuso e no idioma de quem lê |
| `\*` | mostra o caractere sem formatar |

Estilos de data (`<t:segundos:estilo>`): `t` 14:30 · `T` 14:30:15 · `d` 01/01/2026 · `D` 1 de janeiro de 2026 ·
`f` (padrão) 1 de janeiro de 2026 às 14:30 · `F` com dia da semana · `R` relativo ("há 5 minutos"), que se
atualiza sozinho. Passar o mouse mostra a data completa.

## Blocos

| Escreva no começo da linha | Resultado |
|----------------------------|-----------|
| `# `, `## `, `### ` | títulos de três tamanhos |
| `> ` | citação (linhas seguidas formam uma citação só) |
| `>>> ` | cita tudo até o fim da mensagem |
| `- ` ou `* ` | lista com marcadores |
| `1. ` | lista numerada (começa no número digitado) |
| ```` ```linguagem ```` … ```` ``` ```` | bloco de código com realce de sintaxe |

## Realce de sintaxe

Realçador próprio e leve (`highlight.tsx`): comentários, textos, números, palavras-chave, literais e chamadas
de função. Linguagens: JavaScript/TypeScript (js, ts, jsx, tsx), Python, Go, Rust, Java/Kotlin/Swift, C/C++,
C#, PHP, Ruby, shell (sh, bash, powershell), SQL, CSS/SCSS, JSON, YAML/TOML/INI, HTML/XML e `diff` (linhas +/−
coloridas). Linguagem desconhecida aparece sem cor. O nome da linguagem aparece no canto do bloco. Blocos com
mais de 20 mil caracteres ficam sem realce.

## Onde o texto aparece sem formatação

Prévia da resposta, tópico no cabeçalho e notificações do sistema mostram o texto sem marcações, com os nomes
no lugar das menções e o spoiler trocado por "▒▒▒" (o conteúdo escondido não vaza na notificação).
