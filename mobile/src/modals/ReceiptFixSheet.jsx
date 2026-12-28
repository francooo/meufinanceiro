/* Corrigir uma nota já salva: nome da loja, CNPJ e nomes dos itens. Valores,
   data e o gasto lançado não mudam aqui (mudar a data mexeria no mês do gasto;
   para isso, apague a nota e lance de novo).

   Com CNPJ, "Buscar nome oficial" consulta o servidor (que consulta a
   BrasilAPI, com cache). Falha na consulta ou ao salvar aparece na folha. */
import { useEffect, useState } from "react";
import { Alert, Text, TextInput, View } from "react-native";
import { AlertTriangle, Search, Store } from "lucide-react-native";
import { Sheet } from "../ui/Sheet";
import { Field, TextField } from "../ui/fields";
import { Button } from "../ui/kit";
import { useTheme } from "../ui/theme";
import { cnpjDigits, formatCnpj, renamedItems } from "../core/receipts";
import { Suggest } from "./ReceiptReviewSheet";

export default function ReceiptFixSheet({ receipt, onClose, onSave, onLookup, onSuggest }) {
  const { colors } = useTheme();
  const [store, setStore] = useState(receipt.storeName || "");
  const [cnpj, setCnpj] = useState(formatCnpj(receipt.cnpj || ""));
  const [names, setNames] = useState(() => Object.fromEntries((receipt.items || []).map((it) => [it.idx, it.name || it.description || ""])));
  const [official, setOfficial] = useState("");
  const [looking, setLooking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [suggestions, setSuggestions] = useState({});
  const [suggestError, setSuggestError] = useState("");

  /* Sugestões de nome (o usado em outra nota da mesma loja, ou o produto mais
     parecido). Só ajudam: se falharem, a correção continua e a falha aparece. */
  useEffect(() => {
    if (!onSuggest) return undefined;
    let alive = true;
    onSuggest()
      .then((out) => alive && setSuggestions(Object.fromEntries((out?.items || []).map((s) => [s.idx, s]))))
      .catch((err) => alive && setSuggestError(err.message || "Não foi possível buscar sugestões de nomes agora."));
    return () => {
      alive = false;
    };
  }, [receipt.id]);

  const digits = cnpjDigits(cnpj);
  const cnpjBad = digits.length > 0 && digits.length !== 14;

  const lookup = async () => {
    setError("");
    setLooking(true);
    try {
      const out = await onLookup(digits);
      const name = out?.label || "";
      if (name) setOfficial(name);
      else setError("A consulta não trouxe nome para este CNPJ.");
    } catch (err) {
      setError(err.message || "Não foi possível consultar o CNPJ.");
    } finally {
      setLooking(false);
    }
  };

  const save = async () => {
    if (saving) return;
    if (!store.trim()) return Alert.alert("Falta corrigir", "Informe o nome da loja.");
    if (cnpjBad) return Alert.alert("Falta corrigir", "O CNPJ tem 14 dígitos. Deixe em branco se não souber.");
    const { items, blank } = renamedItems(receipt.items, names);
    if (blank) return Alert.alert("Falta corrigir", "Todo item precisa de nome.");
    setSaving(true);
    setError("");
    try {
      await onSave({ storeName: store.trim(), cnpj: digits || null, items });
    } catch (err) {
      setError(err.message || "Falha ao salvar a correção.");
      Alert.alert("Correção não salva", err.message || "Falha ao salvar a correção.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Sheet
      visible
      title="Corrigir nota"
      subtitle="Loja e nomes dos itens. Valores, data e gasto continuam como estão."
      onClose={onClose}
      onSave={save}
      canSave={!saving}
      saveLabel={saving ? "Salvando…" : "Salvar correção"}
    >
      {error ? (
        <View className="flex-row items-start gap-2.5 rounded-[14px] px-4 py-3 bg-tint-coral">
          <AlertTriangle size={18} color={colors.coral} />
          <Text className="flex-1 font-brand text-[14px] text-coral">{error}</Text>
        </View>
      ) : null}
      <Field label="Loja">
        <TextField value={store} onChangeText={setStore} placeholder="Nome do mercado ou farmácia" icon={Store} maxLength={120} invalid={!store.trim()} />
      </Field>
      <Field label="CNPJ" optional error={cnpjBad ? "O CNPJ tem 14 dígitos." : undefined} hint="Está no topo da nota. Com ele, as notas da mesma filial se juntam.">
        <TextField value={cnpj} onChangeText={(v) => setCnpj(formatCnpj(v))} placeholder="00.000.000/0000-00" keyboardType="number-pad" maxLength={18} invalid={cnpjBad} />
        {digits.length === 14 ? (
          <View className="mt-2 self-start">
            <Button label={looking ? "Consultando…" : "Buscar nome oficial"} icon={Search} variant="ghost" disabled={looking} onPress={lookup} />
          </View>
        ) : null}
        {official && official !== store ? (
          <View className="flex-row items-center gap-2 rounded-[10px] bg-tint-green px-3 py-2 mt-1.5">
            <Text className="flex-1 font-brand text-[13px] text-ink">Nome oficial: {official}</Text>
            <Button label="Usar" variant="ghost" onPress={() => setStore(official)} />
          </View>
        ) : null}
      </Field>

      <Field label={`Itens (${(receipt.items || []).length})`}>
        {suggestError ? <Text className="font-brand text-[12px] text-muted mb-1.5">{suggestError}</Text> : null}
        <View className="rounded-[14px] border border-line">
          {(receipt.items || []).map((it, i) => (
            <View key={it.idx} className={"px-3 py-2.5 gap-1 " + (i > 0 ? "border-t border-line" : "")}>
              <TextInput
                value={names[it.idx]}
                onChangeText={(v) => setNames((prev) => ({ ...prev, [it.idx]: v }))}
                accessibilityLabel="Nome do item"
                placeholder="Nome do item"
                placeholderTextColor={colors.muted}
                className={"h-10 rounded-[10px] border bg-surface px-3 font-brand text-[14px] text-ink " + ((names[it.idx] || "").trim() ? "border-line" : "border-coral")}
              />
              {it.description && it.description !== names[it.idx] ? (
                <Text className="font-brand text-[12px] text-muted">Na nota: {it.description}</Text>
              ) : null}
              {suggestions[it.idx] && suggestions[it.idx].name !== names[it.idx] ? (
                <Suggest
                  text={(suggestions[it.idx].sameCode ? "Nome que você já usou nesta loja: " : "Parece com: ") + suggestions[it.idx].name}
                  action="Usar"
                  onPress={() => setNames((prev) => ({ ...prev, [it.idx]: suggestions[it.idx].name }))}
                />
              ) : null}
            </View>
          ))}
        </View>
      </Field>
    </Sheet>
  );
}
