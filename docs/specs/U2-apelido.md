# U2 · Apelido por servidor

## O que a pessoa consegue fazer

- Escolher um **apelido** diferente em cada servidor. Dentro daquele servidor, o apelido aparece no lugar do
  nome de exibição: lista de membros, mensagens, respostas, reações, quem está digitando, canais de voz e
  cartão do membro.
- No cartão do membro, quem tem permissão vê o campo **Apelido neste servidor**, com o nome de exibição
  como sugestão. Salvar vazio remove o apelido e volta a mostrar o nome de exibição.
- O cartão do membro mostra o nome de exibição e o `@usuário` abaixo do apelido, para ninguém se confundir.

## Regras

- Duas permissões novas:
  - **Mudar o próprio apelido**: dada ao `@everyone` por padrão (também nos servidores existentes).
  - **Gerenciar apelidos**: mudar ou remover o apelido de outras pessoas que estejam **abaixo** na hierarquia.
    O apelido do dono do servidor só o próprio dono muda.
- Apelido tem de 1 a 32 caracteres, sem quebras de linha. Espaços nas pontas são removidos.
- A troca aparece para todos na hora.
- Fora do servidor (ex.: perfil próprio) continua valendo o nome de exibição.
- Busca de membros nas configurações encontra tanto pelo apelido quanto pelo nome e pelo `@usuário`.
