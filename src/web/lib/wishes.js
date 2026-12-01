/* Desejos por mês. Espelho de wishesForMonth e doneDateForMonth em
   mobile/src/core/checklist.js: mudou lá, muda aqui.
   Os pendentes aparecem sempre; um desejo realizado aparece só no mês em que
   foi realizado (o mês do doneAt). `history` traz todos os realizados por mês. */

const byOrderThenTitle = (a, b) => {
  if (a.order != null && b.order != null) return a.order - b.order;
  if (a.order != null) return -1;
  if (b.order != null) return 1;
  return (a.title || "").localeCompare(b.title || "");
};

export function wishesForMonth(items, month) {
  const pending = items.filter((i) => !i.doneAt).sort(byOrderThenTitle);
  const done = items.filter((i) => i.doneAt).sort(byOrderThenTitle);
  const byMonth = new Map();
  for (const w of done) {
    const m = String(w.doneAt).slice(0, 7);
    if (!byMonth.has(m)) byMonth.set(m, []);
    byMonth.get(m).push(w);
  }
  return {
    pending,
    done: byMonth.get(month) || [],
    history: [...byMonth.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1)).map(([m, list]) => ({ month: m, items: list })),
    totalPending: pending.reduce((s, i) => s + (Number(i.value) || 0), 0),
  };
}

/* "Realizado" marcado com um mês aberto: hoje no mês corrente, o último dia num
   mês passado, o primeiro num mês futuro — sempre dentro do mês aberto. */
export function doneDateForMonth(month, today) {
  const t = today || (() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  })();
  const current = t.slice(0, 7);
  if (!month || month === current) return t;
  if (month > current) return `${month}-01`;
  const [y, m] = month.split("-").map(Number);
  return `${month}-${String(new Date(y, m, 0).getDate()).padStart(2, "0")}`;
}
