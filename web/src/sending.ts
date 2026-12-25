import { create } from 'zustand';

/** Mensagens de texto que acabei de mandar e o servidor ainda não devolveu: aparecem na hora, apagadinhas. */
export interface SendingMessage {
  key: number;
  channelId: string;
  /** já com as menções no formato do servidor */
  content: string;
  at: number;
  /** a última mensagem do canal quando enviei: a minha de verdade vem depois dela */
  after: number;
}

export const useSending = create<{ list: SendingMessage[] }>(() => ({ list: [] }));

let nextKey = 1;

/** Mostra já a mensagem; a função devolvida a tira (chegou ou falhou). */
export function showSending(channelId: string, content: string, after: number) {
  const key = nextKey++;
  useSending.setState((s) => ({ list: [...s.list, { key, channelId, content, at: Date.now(), after }] }));
  return () => useSending.setState((s) => ({ list: s.list.filter((m) => m.key !== key) }));
}
