/* Regras puras de um lancamento novo ou existente, fora do HomeScreen para
   poderem ser testadas (test/core.test.mjs). */

/* Item novo do formulario. Compra parcelada nova leva `installmentGroup` igual
   ao proprio id: o servidor faria isso sozinho, mas mandar ja deixa a tela
   coerente antes da resposta (web: saveEntry em meu-caixa.jsx). */
export function buildNewEntry(mode, data, id, createdAt = new Date().toISOString()) {
  const group = mode === "expense" && data?.installmentTotal ? { installmentGroup: id } : null;
  return { id, createdAt, ...group, ...data };
}

/* Parcela que ainda tem proximas: editar ou excluir pergunta o escopo. */
export const hasNextParcels = (e) =>
  !!e?.installmentGroup && Number(e.installmentNumber) < Number(e.installmentTotal);
