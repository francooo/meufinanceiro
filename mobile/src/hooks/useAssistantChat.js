/* Conversa com a assistente. Vive no HomeScreen para sobreviver a fechar e
   abrir o painel; some ao sair da conta (o HomeScreen desmonta). Nada aqui e
   gravado no aparelho: o que importa (o lancamento) vai pelo autosave. */
import { useCallback, useState } from "react";
import { store } from "../api/store";
import { monthKey } from "../core/format";
import { uid } from "../core/uid";
import { isActionable } from "../core/proposal";

/* So as ultimas mensagens vao para a API: limita custo e a cota da Groq. */
const HISTORY_LIMIT = 12;

export function useAssistantChat(month) {
  const [messages, setMessages] = useState([]);
  const [thinking, setThinking] = useState(false);
  const [error, setError] = useState(null);

  const ask = useCallback(
    async (history) => {
      setThinking(true);
      setError(null);
      try {
        const res = await store.assistantChat({
          messages: history.slice(-HISTORY_LIMIT).map(({ role, content }) => ({ role, content })),
          month,
          today: monthKey(new Date()),
        });
        const proposal = res?.proposal && isActionable(res.proposal) ? { ...res.proposal, status: "pending" } : null;
        setMessages((prev) => [...prev, { id: uid(), role: "assistant", content: res?.reply || "Não entendi. Pode repetir?", proposal }]);
      } catch (err) {
        /* Nao engolido: aparece no painel com "Tentar novamente". */
        if (err?.message !== "unauthorized") setError(err);
      } finally {
        setThinking(false);
      }
    },
    [month]
  );

  const send = useCallback(
    (raw) => {
      const content = String(raw || "").trim();
      if (!content || thinking) return;
      const next = [...messages, { id: uid(), role: "user", content }];
      setMessages(next);
      ask(next);
    },
    [messages, thinking, ask]
  );

  /* Reenvia o mesmo historico (a mensagem da pessoa ja esta nele). */
  const retry = useCallback(() => {
    if (!thinking && messages.length) ask(messages);
  }, [messages, thinking, ask]);

  /* Desfecho do cartao, registrado no chat para a IA saber o que ja foi feito. */
  const settle = useCallback((messageId, status, note) => {
    setMessages((prev) => [
      ...prev.map((m) => (m.id === messageId && m.proposal ? { ...m, proposal: { ...m.proposal, status } } : m)),
      ...(note ? [{ id: uid(), role: "assistant", content: note }] : []),
    ]);
  }, []);

  const clear = useCallback(() => {
    setMessages([]);
    setError(null);
  }, []);

  return { messages, thinking, error, send, retry, settle, clear };
}
