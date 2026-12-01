# MD3 · Moderação de voz: silenciar, ensurdecer e mover

## O que a moderação consegue fazer

Pelo cartão do membro (clicando no nome), quando a pessoa está numa chamada do servidor:

- **Silenciar no servidor**: o microfone dela fica desligado em todas as chamadas do servidor. Ela não consegue
  ativá-lo até um moderador desfazer.
- **Ensurdecer no servidor**: ela deixa de ouvir e de falar em todas as chamadas do servidor, até um moderador desfazer.
- **Mover para…**: escolher outro canal de voz do servidor; a pessoa sai da chamada atual e entra na escolhida.
- **Desconectar da chamada** (já existia).

## Permissões

| Ação | Permissão |
|---|---|
| Silenciar / tirar silenciamento | Silenciar membros (nova) |
| Ensurdecer / tirar ensurdecimento | Ensurdecer membros (nova) |
| Mover e desconectar | Mover membros (antes "Desconectar membros") |

- Só vale sobre quem está **abaixo** na hierarquia; o dono do servidor não pode ser alvo.
- As permissões novas não vêm ligadas no `@everyone`; Administrador e dono têm todas.
- Mover respeita o limite de pessoas do canal de destino e exige que a pessoa possa "Conectar".

## O que a pessoa moderada vê

- Um aviso quando é silenciada, ensurdecida, liberada ou movida, com o som correspondente.
- Os botões de microfone e áudio aparecem desligados; ao clicar, um aviso explica que foi um moderador.
- O estado continua ao sair e voltar para qualquer chamada do servidor.

## O que os outros veem

- Na lista do canal e no quadro da chamada, o ícone de microfone ou fone cortado fica **vermelho** quando foi
  um moderador (cinza quando a própria pessoa se silenciou).

## Limites conhecidos

- A mídia é P2P: o servidor corrige o estado e manda o app obedecer, mas não consegue cortar o áudio de um app
  modificado (o mesmo limite que já vale para a permissão "Falar").
