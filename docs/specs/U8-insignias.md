# U8 — Insígnias

Pedido do Allan: gamificação por insígnias, com níveis que sobem com o tempo ("Novato 10 h… e assim subindo").

## O que faz

- As insígnias aparecem numa fileira no cartão de perfil (no servidor, nas conversas e na prévia de **Meu perfil**).
  Clicar numa abre a janela **Insígnias**: à esquerda as que a pessoa tem; à direita, a escolhida em destaque com
  nível, valor atual, data, quantas pessoas têm e a escada de níveis.
- Na própria janela, a pessoa vê também **Para desbloquear** (as que ainda não tem) e, nas de nível, a barra
  **"Faltam X para o próximo nível"** com a porcentagem. O progresso só aparece para a própria pessoa.
- Quando ganha uma insígnia ou sobe de nível, aparece um aviso no canto ("Insígnia nova!" / "Subiu de nível!") com
  **Ver insígnia**. Some sozinho em 9 segundos.
- Em **Meu perfil → Insígnias** dá para esconder qualquer uma do perfil (o olho). Escondida continua sendo sua e
  aparece só para você, marcada como oculta.

### Insígnias de nível

Oito níveis, iguais para todas: **Novato, Aprendiz, Veterano, Experiente, Mestre, Grão-Mestre, Lenda, Imortal**.
Cada nível tem uma cor própria (ferro, bronze, prata, ouro, turquesa, safira, ametista, rubi).

| Insígnia | Conta | Níveis |
|---|---|---|
| **Jogatina** | Horas jogando jogos reconhecidos com o app desktop aberto, sem o tempo ausente | 10 · 50 · 150 · 300 · 600 · 1.000 · 2.000 · 5.000 h |
| **Presença** | Horas com o Concord aberto e em uso (com todos os aparelhos ausentes, para de contar) | 10 · 50 · 150 · 400 · 1.000 · 2.500 · 5.000 · 10.000 h |
| **Resenha** | Horas em chamadas de voz (servidor ou conversa privada), fora o canal de ausentes | 5 · 25 · 75 · 200 · 500 · 1.000 · 2.000 · 5.000 h |
| **Raízes** | Dias desde que a conta foi criada | 7 · 30 · 90 · 180 · 365 · 730 · 1.095 · 1.825 dias |

O nível nunca desce.

### Insígnias especiais

- **Pioneiro do Beta**: dada uma vez a quem criou a conta enquanto o beta estava aberto. O beta fica aberto até
  `BETA_ENDS_AT` (vazio = aberto). Quem já tinha conta ganha na primeira avaliação (ao conectar ou abrir um perfil).
- **Honraria**: só a administração do Concord (superadmin) dá, com um recado opcional (até 120 caracteres) que
  aparece entre aspas com o nome de quem deu.
- **Estrela Cadente**: ninguém dá. A cada minuto conectado, o servidor sorteia para cada pessoa online com chance
  de **1 em 1 bilhão (0,0000001%)**. `BADGE_STAR_ONE_IN` muda a chance, só para testes.
- **Dev**: fica no perfil enquanto a conta estiver conectada ao GitHub, e sai quando desconecta. Não é
  guardada: vem da conexão (`oauth_accounts`), como a do Turbo. Aparece logo depois da Turbo e pode ser
  escondida. Conectar o GitHub também libera a criação de bots (B2).

### Administração

Quem é superadmin vê, na janela de insígnias de outra pessoa, **Pode dar (administração)**: dar ou tirar
**Honraria** (com o recado) e **Pioneiro do Beta**. Um Pioneiro do Beta tirado não volta sozinho. As insígnias de
nível não podem ser dadas nem tiradas.

## Como funciona

- Tempo online e tempo em voz ficam em memória no servidor e são somados no banco a cada minuto (`user_stats`);
  ao desligar o servidor, o que falta é gravado antes de fechar o banco. Uma falha ao gravar devolve o tempo para a
  memória, sem perder nada.
- O tempo de jogo vem das sessões de jogos reconhecidos que o app já registra.
- As insígnias são reavaliadas a cada 5 minutos para quem está conectado e sempre que alguém abre um perfil.
  Insígnia nova ou nível novo emite `badge:unlocked` só para a própria pessoa.
- Uma linha com `tier = 0` é uma insígnia tirada pela administração: o Pioneiro do Beta não volta sozinho.

## API

- `GET /api/badges` → `{ tiers, badges, holders }` (catálogo e quantas pessoas têm cada uma).
- `GET /api/users/:id/profile` traz `badges` (as ocultas só para a própria pessoa, com `hidden: true`) e, para a
  própria pessoa, `progress` (valor atual de cada insígnia de nível, em ms).
- `PUT /api/admin/users/:id/badges/:badge` `{ note? }` e `DELETE` no mesmo caminho: só superadmin (403), só
  insígnias que podem ser dadas (400), recado só na Honraria.
- Migração 51: `user_stats`, `user_badges` (com índice das insígnias ativas) e `users.profile_style`.

## Teste

`tests/api-u8.mjs` (64 verificações): catálogo, beta, progresso, valores e níveis, ocultar, validação do estilo,
dar e tirar como superadmin, evento, contagem, sorteio da estrela (com `BADGE_STAR_ONE_IN=1`) e gravação do tempo.
