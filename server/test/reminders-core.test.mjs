// Regra dos lembretes do celular, sem banco.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildReminders, addDays } from "../reminders-core.js";

test("contas: véspera e dia, agrupadas por dia, fora da janela não entram", () => {
  const r = buildReminders({
    from: "2026-12-22",
    bills: [
      { description: "Luz", value: 120, dueDate: "2026-12-23" },
      { description: "Água", value: 80.5, dueDate: "2026-12-23" },
      { description: "Internet", value: 99.9, dueDate: "2026-12-30" },
      { description: "Velha", value: 10, dueDate: "2026-12-01" },
      { description: "Longe", value: 10, dueDate: "2027-06-01" },
    ],
  }).filter((x) => x.kind === "due");
  assert.deepEqual(r.map((x) => [x.date, x.title]), [
    ["2026-12-22", "2 contas vencem amanhã"],
    ["2026-12-23", "2 contas vencem hoje"],
    ["2026-12-29", "Vence amanhã: Internet"],
    ["2026-12-30", "Vence hoje: Internet"],
  ]);
  assert.match(r[0].body, /Luz e Água · R\$\s?200,50/);
});

test("cartão: 2 dias antes do fechamento; dia 31 em fevereiro vira o último dia", () => {
  const r = buildReminders({ from: "2027-01-25", cards: [{ name: "Nubank", closingDay: 31 }] }).filter((x) => x.kind === "closing");
  assert.deepEqual(r.map((x) => x.date), ["2027-01-29", "2027-02-26"]);
  assert.equal(r[0].title, "Nubank fecha em 2 dias");
  assert.match(r[1].body, /28\/02/);
});

test("fim do mês: no último dia às 19h, com o nome do próximo mês", () => {
  const r = buildReminders({ from: "2026-12-22" }).filter((x) => x.kind === "month");
  assert.deepEqual(r.map((x) => [x.date, x.hour]), [["2026-12-31", 19], ["2027-01-31", 19]]);
  assert.match(r[0].body, /dezembro e abra janeiro/);
});

test("addDays atravessa mês e ano", () => {
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(addDays("2027-03-01", -1), "2027-02-28");
});
