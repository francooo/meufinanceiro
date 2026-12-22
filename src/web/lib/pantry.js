/* Textos da despensa (fase 6). Espelho de mobile/src/core/pantry.js — mudou aqui, muda lá. */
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

export function pantryTargetList(lists, householdId) {
  if (!householdId) return "default-mercado";
  const l = (lists || []).find((x) => x.householdId === householdId && x.kind === "mercado" && !x.archivedAt);
  return l ? l.id : null;
}

async function api(path, { method = "GET", body } = {}) {
  const res = await fetch(path, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401) window.dispatchEvent(new Event("mf:unauthorized"));
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

export const pantryApi = {
  load: async (today) => (await api(`/api/pantry?today=${encodeURIComponent(today)}`)).pantries || [],
  mark: (body) => api("/api/pantry/marks", { method: "POST", body }),
};
