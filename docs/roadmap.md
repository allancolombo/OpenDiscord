# Roadmap

Ideias combinadas para depois. Ao começar uma, ela vira spec em `docs/specs/`.

## Próxima etapa

- **Melhorar a tela Aparência e acessibilidade** (Configurações > Aparência): pedido em 04/12/2026, a partir
  de um print da tela atual (tema, espaçamento, tamanho do texto, escala da interface, acessibilidade).
  Definir com o usuário o que muda antes de começar.

## Insígnias

- ~~Insígnia com período de resgate automático (pela skill do Claude)~~ **feito em 04/12/2026**:
  `criar_insignia`/`alterar_insignia` aceitam `inicio` e `fim` (horário de Brasília); quem entra no Concord
  dentro do período ganha sozinho; a tela da insígnia mostra o período (migração 61).
  - Depois: criar e editar o período também pelo painel (hoje é só pelo Claude).
- ~~Ícones do catálogo nas insígnias~~ **feito em 04/12/2026**: `buscar_icone` no conector (Iconify, só coleções
  de licença livre; game-icons com crédito obrigatório), `icone`, `simbolo_svg`, `svg` e `credito` em
  criar/alterar_insignia; o crédito aparece na tela da insígnia (migração 62).
  - ~~Buscar e escolher o ícone pelo painel~~ **feito em 04/12/2026**: Admin > Personalização >
    "Catálogo de ícones" (busca em português ou inglês, filtro por coleção, prévia na insígnia com as cores)
    põe o ícone escolhido no pedido ao Claude.
  - Depois: criar a insígnia direto pelo painel (nome, descrição, ícone e cores), sem passar pelo Claude.

## Turbo

- **Assinatura paga do Turbo**: a aba Configurações > Turbo já mostra o plano com o botão de assinar
  bloqueado ("em breve"). Por enquanto só a administração dá e tira o Turbo.
- ~~Espirro do turbo ao entrar na chamada~~ **feito em 04/12/2026**: quem tem Turbo entra com o som
  `web/public/sounds/turbo.mp3` no lugar do som de entrada, para a sala toda; dá para trocar por um som
  próprio de até 2 s em Configurações > Turbo (migração 63).
- ~~Turbo por prazo~~ **feito em 04/12/2026**: o painel e o `dar_turbo` aceitam dias (ou sem prazo);
  vencido, sai sozinho (migração 64).
  - Depois: avisar a pessoa uns dias antes do Turbo vencer.
- **Esconder o "Jogando" e as horas jogadas** (personalização do Turbo): pedido em 05/12/2026. Uma opção em
  Configurações > Turbo para a pessoa tirar do perfil o jogo que está jogando agora e as horas jogadas
  (seção de jogos do cartão de perfil). Definir antes de começar se esconde também o "JOGANDO" ao lado do nome
  na lista da chamada e na lista de membros, e se o tempo continua contando nas estatísticas da administração.

## Chamadas e transmissão

- ~~Trocar a malha P2P por um SFU~~ **feito em 06/12/2026**: voz, câmera e tela pelo LiveKit
  self-hosted (tela em simulcast, live só chega a quem assiste, mute de moderação imposto pelo
  servidor, limite de 25 por canal). Indicador "LiveKit ligado" no status da chamada.
  Pendente: modo TV pelo LiveKit (ainda P2P).
- ~~Modificador de voz~~ **feito em 06/12/2026**, exclusivo de Turbo/admin, com "Ouvir minha voz".
- ~~Som para quem transmite quando alguém começa a assistir~~ **feito em 04/12/2026** (categoria
  Transmissão em Configurações > Sons; um aviso por pessoa a cada 10 s).
