# Decisões de arquitetura e regras do projeto (ADRs)

Cada arquivo desta pasta registra uma decisão ou regra que vale para todo o Concord: o contexto,
o que foi decidido e o que muda no dia a dia. **Toda pessoa e todo agente (Claude, Codex etc.) que
mexe no código segue as ADRs com status "Aceita".** O `AGENTS.md` e o `CLAUDE.md` da raiz apontam
para cá.

## Índice

| Nº | Título | Status | Data |
|----|--------|--------|------|
| [0001](0001-novidades-na-janela-de-atualizacao.md) | Toda funcionalidade nova e toda correção de bug entram na janela de novidades | Aceita | 2026-12-08 |
| [0002](0002-publicar-a-tela-direto-do-rust.md) | Publicar a transmissão de tela direto do processo do app (SDK Rust do LiveKit) | Proposta | 2026-12-15 |

## Como criar uma ADR

1. Copie [`0000-template.md`](0000-template.md) para `NNNN-titulo-curto.md`, com o próximo número
   livre (quatro dígitos) e o título em minúsculas, separado por hífens.
2. Preencha as seções. Escreva em português, direto, pensando em quem vai ler daqui a um ano.
3. Acrescente a linha no índice acima, no mesmo commit.
4. A ADR entra com status **Proposta** e passa a **Aceita** quando o dono do projeto aprova o PR.

## Como mudar uma regra

Uma ADR aceita não é reescrita. Para mudar a decisão, crie uma ADR nova que diga qual ela substitui e
mude o status da antiga para **Substituída por NNNN** (só o status e um link, o resto fica como
estava). Correções de texto que não mudam a regra podem ser feitas direto.

Status possíveis: **Proposta**, **Aceita**, **Rejeitada**, **Obsoleta**, **Substituída por NNNN**.
