/* Proposta lida pela IA → proposta com o que o servidor já sabe da pessoa:
 *   - nome oficial da loja pelo CNPJ (BrasilAPI, com cache);
 *   - sem CNPJ válido: a loja dela com nome parecido ("É a loja X?");
 *   - por item: o nome que ela já usou (mesma loja e mesma descrição da nota)
 *     ou o produto mais parecido que ela já comprou.
 * Tudo é SUGESTÃO para a tela de conferência; nada é gravado aqui. */
import { getStores, getNameHistory } from "./db.js";
import { lookupCnpj } from "./cnpj-lookup.js";
import { storeKeyOf, suggestNames, suggestStore, titleCase } from "./receipt-core.js";

export const todayBR = () => new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });

export async function enrichProposal(email, receipt) {
  const warnings = [...(receipt.warnings || [])];
  const store = { ...receipt.store };
  const storeKey = storeKeyOf(store.cnpj, store.name);
  try {
    const stores = await getStores(email);
    const known = stores.find((s) => s.key === storeKey);
    if (known && known.customName) store.label = known.label;
    if (store.cnpj) {
      const official = await lookupCnpj(store.cnpj);
      if (official?.error) warnings.push({ field: "store", message: `${official.error} Ficou o nome lido da foto.` });
      else if (official && !official.notFound) {
        const label = titleCase(official.fantasia || official.razao || "");
        if (label) store.official = label;
      }
    } else if (store.name) {
      const s = suggestStore(store.name, stores);
      if (s) {
        const hit = stores.find((x) => x.key === s.key);
        store.suggestion = { key: s.key, label: s.label, name: hit?.readName || s.label, cnpj: hit?.cnpj || null };
      }
    }
    const names = suggestNames(receipt.items, await getNameHistory(email), storeKey);
    const items = receipt.items.map((it, i) => (names[i] ? { ...it, suggestion: names[i] } : it));
    return { ...receipt, store, items, warnings };
  } catch (err) {
    /* A leitura já foi paga (IA); sem as sugestões a pessoa ainda confere e
       grava. A falha fica no log e aparece como aviso na tela. */
    console.error("receipt enrich failed:", err);
    warnings.push({ field: "store", message: "Não foi possível buscar sugestões de nomes agora." });
    return { ...receipt, warnings };
  }
}
