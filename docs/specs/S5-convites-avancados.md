# S5 — Convites avançados

## O que faz
- Cada servidor tem **vários convites**. O link que já existia vira o **convite padrão** (sem prazo e sem limite).
- No modal **Convidar pessoas**, "Criar um link com validade ou limite de usos" gera um link novo com:
  - validade: 30 min, 1 h, 6 h, 12 h, 1 dia, 7 dias ou nunca;
  - limite de usos: sem limite, 1, 5, 10, 25, 50 ou 100;
  - **acesso temporário**: quem entra por ele sai sozinho ao ficar offline, a não ser que tenha recebido um cargo.
- **Configurações do servidor → Convites** (Gerenciar servidor) lista os convites ativos com criador, data, usos ("2 de 5 usos"), validade e se é temporário, e permite revogar com confirmação na própria linha.

## Regras
- Criar convite: permissão **Convidar pessoas**. Listar: **Gerenciar servidor**. Revogar: quem criou ou quem gerencia o servidor.
- Um uso é contado de forma atômica ao entrar; quem já é membro abre o servidor sem gastar uso (mesmo com convite esgotado).
- Convites vencidos ou esgotados deixam de funcionar e somem da lista.
- Revogar o convite padrão cria outro padrão na próxima vez que alguém pedir o link.
- Até 100 convites por servidor.
- Acesso temporário: depois de 60 s sem nenhuma conexão (recarregar a página não derruba), a pessoa sai do servidor e vê "Seu acesso temporário a X terminou". Se ganhou um cargo, vira membro normal.
- Auditoria: `invite.create` (validade, usos, temporário) e `invite.delete` (quantas vezes foi usado).
- Os filtros do registro de auditoria ganharam "Convites" e "Filtro automático".

## API
- `GET /api/servers/:id/invites`, `POST /api/servers/:id/invites { maxAge, maxUses, temporary }`, `DELETE /api/invites/:code`.
- `GET/POST /api/servers/:id/invite` (convite padrão) continuam.

## Banco
- Migração 34: tabela `invites` (o `invite_code` de cada servidor é copiado como convite padrão) e `members.temporary`.

## Teste
`ui-s5.mjs` (20 verificações). O servidor de teste usa `TEMPORARY_GRACE_MS=3000`.

## Ajuste junto
- A exclusão de regra do filtro automático (MD6) também passou a confirmar na própria linha, porque a janela de confirmação fechava as configurações.

## Convite direto

- Na janela **Convidar pessoas**, quem tem a permissão escolhe um amigo ou digita um **@usuário**. A pessoa recebe
  um cartão na conversa e um pop-up na tela, e só entra no servidor quando aceita.
- Se estava fora, o pop-up aparece quando ela abrir o app. O **X** deixa para depois: o cartão continua na conversa.
- Quem não é amigo nem divide um servidor só recebe se aceita pedidos de amizade de quem convida (D6). Bloqueios valem.
- Quem convidou pode cancelar. O convite perde a validade se quem convidou não puder mais convidar.
- Limites: um pendente por pessoa, 3 por dia para a mesma pessoa, 24 h depois de uma recusa e 30 a cada 10 min.
- API: `GET/POST /api/servers/:id/direct-invites`, `GET /api/me/server-invites`, `POST /api/messages/:id/server-invite`.
- Migração 90: tabela `server_invites`. Mensagem do tipo `server_invite`. Teste: `tests/api-convite-direto.mjs`.
