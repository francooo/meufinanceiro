/* Lembretes do celular (APK 1.6.0): a regra de QUANDO avisar fica aqui, no
   servidor; o app só agenda no próprio aparelho o que esta lista disser.
   Puro (sem banco), para testar sem Postgres.

   - Contas a vencer: na véspera e no dia, uma notificação por dia (várias
     contas no mesmo dia viram uma só, com a soma).
   - Fechamento do cartão: 2 dias antes do dia de fechamento cadastrado na
     forma de pagamento (dia 31 em fevereiro vira o último dia do mês).
   - Fim do mês: no último dia, à noite, para conferir e abrir o próximo. */

export const REMINDER_WINDOW_DAYS = 45;
export const CLOSING_NOTICE_DAYS = 2;

const pad = (n) => String(n).padStart(2, "0");
const iso = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
const parts = (s) => s.split("-").map(Number);
const daysInMonth = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();

export function addDays(s, n) {
  const [y, m, d] = parts(s);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return iso(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const money = (v) => (Number(v) || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const dayMonth = (s) => `${s.slice(8, 10)}/${s.slice(5, 7)}`;

function listNames(names) {
  if (names.length <= 1) return names[0] || "";
  const shown = names.slice(0, 3);
  const rest = names.length - shown.length;
  if (rest > 0) return `${shown.join(", ")} e mais ${rest}`;
  return `${shown.slice(0, -1).join(", ")} e ${shown[shown.length - 1]}`;
}

/* bills: [{ description, value, dueDate }] (só as não pagas)
   cards: [{ name, closingDay }] (formas ativas do tipo cartão)
   from: AAAA-MM-DD, o "hoje" do aparelho (o fuso é o da pessoa, não o da Vercel). */
export function buildReminders({ from, bills = [], cards = [], days = REMINDER_WINDOW_DAYS }) {
  const end = addDays(from, days);
  const inWindow = (d) => d >= from && d <= end;
  const out = [];

  const byDay = new Map();
  for (const b of bills) {
    if (!b.dueDate || !inWindow(b.dueDate)) continue;
    if (!byDay.has(b.dueDate)) byDay.set(b.dueDate, []);
    byDay.get(b.dueDate).push(b);
  }
  for (const [due, group] of byDay) {
    const total = group.reduce((s, b) => s + (Number(b.value) || 0), 0);
    const names = listNames(group.map((b) => b.description || "Conta"));
    const one = group.length === 1;
    const eve = addDays(due, -1);
    if (inWindow(eve)) {
      out.push({
        id: `due-${due}-eve`, kind: "due", date: eve, hour: 9,
        title: one ? `Vence amanhã: ${names}` : `${group.length} contas vencem amanhã`,
        body: one ? `${money(total)} · vence ${dayMonth(due)}` : `${names} · ${money(total)}`,
      });
    }
    out.push({
      id: `due-${due}-day`, kind: "due", date: due, hour: 9,
      title: one ? `Vence hoje: ${names}` : `${group.length} contas vencem hoje`,
      body: one ? `${money(total)} · marque como pago depois de pagar` : `${names} · ${money(total)}`,
    });
  }

  const [fy, fm] = parts(from);
  const [ey, em] = parts(end);
  for (let y = fy, m = fm; y < ey || (y === ey && m <= em); m === 12 ? (y++, (m = 1)) : m++) {
    for (const c of cards) {
      const day = Math.min(Number(c.closingDay), daysInMonth(y, m));
      if (!day) continue;
      const closing = iso(y, m, day);
      const notice = addDays(closing, -CLOSING_NOTICE_DAYS);
      if (!inWindow(notice)) continue;
      out.push({
        id: `closing-${closing}-${c.name}`, kind: "closing", date: notice, hour: 9,
        title: `${c.name} fecha em ${CLOSING_NOTICE_DAYS} dias`,
        body: `A fatura fecha em ${dayMonth(closing)}. Confira os gastos do cartão.`,
      });
    }
    const last = iso(y, m, daysInMonth(y, m));
    if (inWindow(last)) {
      const next = MONTHS[m % 12];
      out.push({
        id: `month-${y}-${pad(m)}`, kind: "month", date: last, hour: 19,
        title: "Fim do mês",
        body: `Confira os gastos e ganhos de ${MONTHS[m - 1]} e abra ${next} no app.`,
      });
    }
  }

  return out.sort((a, b) => (a.date + pad(a.hour)).localeCompare(b.date + pad(b.hour)) || a.id.localeCompare(b.id));
}
