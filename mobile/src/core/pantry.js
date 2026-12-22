/* Textos da despensa (fase 6). A previsão é do servidor (server/pantry-core.js);
   aqui só a exibição. Espelho de src/web/lib/pantry.js. */
export function pantryStatusLabel(item) {
  const d = item.daysLeft;
  if (item.status === "out") return item.mark === "out" ? "Acabou" : "Deve ter acabado";
  if (item.status === "soon") return `Acaba em ~${d} ${d === 1 ? "dia" : "dias"}`;
  if (item.status === "ok") return `Acaba em ~${d} dias`;
  return "Comprado 1 vez";
}

export const pantryTone = (status) => (status === "out" ? "coral" : status === "soon" ? "gold" : status === "ok" ? "green" : "neutral");

export function pantryDetail(item, formatDate) {
  const last = `última compra em ${formatDate(item.lastBought)}`;
  if (!item.cycleDays) return `A previsão começa na 2ª compra · ${last}`;
  return `Compra a cada ~${item.cycleDays} dias · ${last}`;
}

/* Lista de destino do "Pôr na lista": a padrão do Mercado na despensa
   pessoal; na da casa, a primeira lista de Mercado da casa que não está
   arquivada (null se a casa ainda não tem lista). */
export function pantryTargetList(lists, householdId) {
  if (!householdId) return "default-mercado";
  const l = (lists || []).find((x) => x.householdId === householdId && x.kind === "mercado" && !x.archivedAt);
  return l ? l.id : null;
}
