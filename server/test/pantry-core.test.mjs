// Despensa com previsão (fase 6), sem banco.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildPantry } from "../pantry-core.js";

const r = (name, date) => ({ name, date, source: "receipt" });
const l = (name, date) => ({ name, date, source: "list" });

test("ciclo pela mediana dos intervalos; compras próximas contam como uma ida", () => {
  const [arroz] = buildPantry({
    today: "2026-12-22",
    purchases: [r("Arroz 5 kg", "2026-10-01"), r("Arroz 5 kg", "2026-10-02"), r("Arroz 5 kg", "2026-10-31"), r("Arroz 5 kg", "2026-12-01")],
  });
  assert.equal(arroz.trips, 3); // 01/10 e 02/10 são a mesma ida
  assert.equal(arroz.cycleDays, 30); // intervalos 29 e 31
  assert.equal(arroz.lastBought, "2026-12-01");
  assert.equal(arroz.daysLeft, 9); // 01/12 + 30 = 31/12
  assert.equal(arroz.status, "ok");
});

test("status: acabando, deve ter acabado e comprado uma vez só", () => {
  const items = buildPantry({
    today: "2026-12-22",
    purchases: [
      r("Café 500 g", "2026-11-22"), r("Café 500 g", "2026-12-02"), // ciclo 10 → acabou dia 12
      r("Leite integral 1 l", "2026-12-08"), r("Leite integral 1 l", "2026-12-15"), // ciclo 7 → acaba dia 22
      r("Sabão em pó", "2026-12-10"),
    ],
  });
  assert.deepEqual(items.map((i) => [i.name, i.status]), [
    ["Café 500 g", "out"], ["Leite integral 1 l", "out"], ["Sabão em pó", "new"],
  ]);
  const soon = buildPantry({ today: "2026-12-20", purchases: [r("Leite integral 1 l", "2026-12-08"), r("Leite integral 1 l", "2026-12-15")] });
  assert.equal(soon[0].status, "soon");
  assert.equal(soon[0].daysLeft, 2);
});

test("item da lista se junta ao produto da nota; o que está na lista é marcado", () => {
  const [leite] = buildPantry({
    today: "2026-12-22",
    purchases: [r("Leite integral 1 l", "2026-12-01"), l("leite", "2026-12-08")],
    pending: ["Leite"],
  });
  assert.equal(leite.name, "Leite integral 1 l");
  assert.equal(leite.trips, 2);
  assert.equal(leite.onList, true);
});

test("marcas: 'acabou' e 'ainda tenho' valem até a próxima compra", () => {
  const purchases = [r("Arroz 5 kg", "2026-11-01"), r("Arroz 5 kg", "2026-12-01")];
  const out = buildPantry({ today: "2026-12-10", purchases, marks: [{ key: "arroz 5 kg", kind: "out", date: "2026-12-10" }] });
  assert.equal(out[0].status, "out");
  assert.equal(out[0].mark, "out");
  const have = buildPantry({ today: "2026-12-31", purchases, marks: [{ key: "arroz 5 kg", kind: "have", date: "2026-12-31" }] });
  assert.equal(have[0].daysLeft, 8); // ciclo 30 → pelo menos 30/4 ≈ 8 dias à frente
  const stale = buildPantry({ today: "2026-12-10", purchases, marks: [{ key: "arroz 5 kg", kind: "out", date: "2026-11-15" }] });
  assert.equal(stale[0].mark, null); // comprou depois da marca
});

test("produto que deixou de ser comprado some", () => {
  const items = buildPantry({ today: "2026-12-22", purchases: [r("Panetone", "2025-12-10"), r("Panetone", "2025-12-20")] });
  assert.deepEqual(items, []);
});
