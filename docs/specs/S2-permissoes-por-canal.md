# S2 · Permissões por canal e canais privados

## O que a pessoa consegue fazer

- Ao criar um canal ou uma categoria, marcar **"Canal privado"**: o `@everyone` deixa de ver; quem criou continua
  vendo (dono e administradores sempre veem).
- Em **Editar canal > Permissões** (ou Editar categoria), para o `@everyone`, para cada cargo e para cada pessoa,
  deixar cada permissão em um de três estados:
  - **Liberar** (✓), **Negar** (✗) ou **Padrão** (/), que mantém o que vem do cargo e da categoria.
- Adicionar um cargo ou membro à lista, ou remover a exceção dele.
- Ver um **cadeado** no ícone dos canais que o `@everyone` não vê.

## Permissões que valem por canal

Ver canais (nova, ligada no `@everyone`), Gerenciar canais, Enviar mensagens, Adicionar reações, Anexar arquivos,
Gerenciar mensagens, Conectar, Falar, Vídeo e transmissão.

## Como o resultado é calculado

1. Começa pelas permissões dos cargos no servidor. Dono e Administrador ignoram tudo abaixo.
2. Aplica as exceções da **categoria** e depois as do **canal**. Em cada uma, nesta ordem:
   `@everyone` (nega, depois libera), os cargos da pessoa somados (nega, depois libera) e a própria pessoa.
3. Sem **Ver canais**, nenhuma outra permissão vale naquele canal.

## O que muda para quem não vê um canal

- O canal não aparece na lista. Mensagens, digitando, reações e quem está na chamada daquele canal não chegam.
- Endereços diretos respondem "não encontrado", como se o canal não existisse.
- Uma categoria aparece se a pessoa a vê ou vê algum canal dentro dela.
- As mudanças valem na hora: canais aparecem e somem sem recarregar. Quem perder Conectar sai da chamada.

## Quem pode editar

- Quem tem **Gerenciar cargos** no servidor e **Gerenciar canais** naquele canal.
- Ninguém libera nem nega uma permissão que não tem no canal.
- Exceção de cargo só para cargos abaixo do seu cargo mais alto (o `@everyone` sempre pode).
