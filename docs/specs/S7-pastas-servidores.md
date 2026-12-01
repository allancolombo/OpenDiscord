# S7 — Pastas de servidores

## O que faz
- Arrastar um servidor e soltar **em cima** de outro (no meio do ícone) cria uma pasta com os dois.
- Soltar em cima de uma pasta coloca o servidor no fim dela. Soltar acima ou abaixo de um servidor que está dentro de uma pasta aberta coloca ele na pasta, naquela posição.
- Para tirar da pasta, soltar acima ou abaixo de um servidor solto (ou de uma pasta).
- A pasta também pode ser arrastada inteira para outra posição.
- **Fechada**: mostra até 4 ícones pequenos num quadrado com a cor da pasta, o marcador de mensagens novas e a soma das menções dos servidores dela. **Aberta**: ícone de pasta colorido e os servidores logo abaixo, sobre um fundo da cor da pasta. Clique abre e fecha; o estado aberto/fechado fica salvo no navegador.
- **Clique direito** na pasta abre "Configurações da pasta": nome (até 32 caracteres; sem nome mostra os nomes dos servidores), cor (10 opções) e **Desfazer pasta** (os servidores voltam soltos no mesmo lugar).

## Regras
- As pastas são de cada pessoa (como a ordem dos servidores) e aparecem na hora nas outras abas dela.
- Pasta sem servidores some (por exemplo, ao sair do último servidor dela).
- A barra inteira é salva de uma vez (ordem + pastas), aplicada na hora e desfeita se o servidor recusar.

## API
- `GET /api/me/folders` → `[{ id, name, color, serverIds }]`.
- `PUT /api/me/server-layout { serverIds, folders: [{ id?, name, color, serverIds }] }` → mesmo formato; evento `servers:layout` para as outras abas.

## Banco
- Migração 36: tabela `server_folders` e `members.folder_id`.

## Teste
`ui-s7.mjs` (14 verificações): criar pasta arrastando, ícones pequenos, abrir, soltar na pasta, nome e cor pelo clique direito, tirar da pasta, ordem final, outra aba, fechado depois de recarregar, menção somada na pasta fechada, desfazer.

## Ajuste junto
- O bloco "Canal de ausentes" (S6) usava a mesma classe do bloco de avisos automáticos e quebrava um seletor do teste da M12; ganhou classe própria.
