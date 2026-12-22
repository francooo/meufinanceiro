/* Despensa (fase 6): o que deve estar acabando, pelo ritmo de compra
   aprendido das notas e das listas (a conta é do servidor). A pessoa corrige
   com "Acabou" / "Ainda tenho" e põe na lista com um toque.

   Uma despensa pessoal e uma por casa (abastecida pelas listas da casa). */
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Modal, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Archive, Check, ListPlus, RotateCcw, X } from "lucide-react-native";
import { Button, Chip, EmptyState, IconButton, Panel } from "../ui/kit";
import { STROKE } from "../ui/icons";
import { useTheme } from "../ui/theme";
import { formatDateBR } from "../core/format";
import { pantryDetail, pantryStatusLabel, pantryTargetList, pantryTone } from "../core/pantry";
import { uid } from "../core/uid";
import { store } from "../api/store";

const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

function PantryItem({ item, target, busy, onMark, onAdd }) {
  return (
    <View className="py-3 border-t border-line gap-1.5">
      <View className="flex-row items-center gap-2">
        <Text className="flex-1 font-display text-[15px] text-heading" numberOfLines={2}>{item.name}</Text>
        <Chip tone={pantryTone(item.status)}>{pantryStatusLabel(item)}</Chip>
      </View>
      <Text className="font-brand text-[12px] text-muted">{pantryDetail(item, formatDateBR)}</Text>
      <View className="flex-row flex-wrap gap-2 mt-1">
        {item.onList ? (
          <Chip tone="neutral">Já está na lista</Chip>
        ) : (
          <Button label="Pôr na lista" icon={ListPlus} size="sm" variant="secondary" disabled={busy || !target} onPress={onAdd} />
        )}
        {item.mark ? (
          <Button label="Desfazer marca" icon={RotateCcw} size="sm" variant="secondary" disabled={busy} onPress={() => onMark(null)} />
        ) : (
          <>
            {item.status !== "out" ? <Button label="Acabou" icon={Archive} size="sm" variant="secondary" disabled={busy} onPress={() => onMark("out")} /> : null}
            {item.status === "out" || item.status === "soon" ? (
              <Button label="Ainda tenho" icon={Check} size="sm" variant="secondary" disabled={busy} onPress={() => onMark("have")} />
            ) : null}
          </>
        )}
      </View>
    </View>
  );
}

export default function PantryScreen({ visible, onClose, lists, onAddToList }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [pantries, setPantries] = useState(null);
  const [error, setError] = useState("");
  const [busyKey, setBusyKey] = useState(null);
  /* Id do item novo por produto: reusado se o envio falhar e a pessoa tocar de novo. */
  const pendingIds = useRef(new Map());

  const load = useCallback(async () => {
    setError("");
    try {
      setPantries(await store.loadPantry(localToday()));
    } catch (err) {
      setError(err?.message === "unauthorized" ? "Sua sessão expirou." : err?.message || "Não foi possível carregar a despensa.");
    }
  }, []);

  useEffect(() => {
    if (visible) load();
  }, [visible, load]);

  const run = async (key, fn, fallback) => {
    setBusyKey(key);
    setError("");
    try {
      await fn();
      await load();
    } catch (err) {
      setError(err?.message === "unauthorized" ? "Sua sessão expirou." : `${fallback}: ${err?.message || "tente de novo"}`);
    } finally {
      setBusyKey(null);
    }
  };

  const mark = (p, item, kind) =>
    run(`${p.householdId}:${item.key}`, () => store.pantryMark({ householdId: p.householdId, key: item.key, kind, date: localToday() }), "Não foi possível salvar");

  const add = (p, item, listId) => {
    const slot = `${listId}:${item.key}`;
    if (!pendingIds.current.has(slot)) pendingIds.current.set(slot, uid());
    return run(`${p.householdId}:${item.key}`, async () => {
      await onAddToList(listId, { id: pendingIds.current.get(slot), title: item.name });
      pendingIds.current.delete(slot);
    }, "Não foi possível pôr na lista");
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: colors.canvas, paddingTop: insets.top }}>
        <View className="flex-row items-center gap-3 px-4 py-3 bg-surface border-b border-line">
          <Archive size={22} color={colors.positive} strokeWidth={STROKE} />
          <View className="flex-1 min-w-0">
            <Text className="font-display text-[20px] text-heading">Despensa</Text>
            <Text className="font-brand text-[12px] text-muted">O que deve estar acabando, pelo seu ritmo de compra</Text>
          </View>
          <IconButton icon={X} label="Fechar despensa" onPress={onClose} tone="ink" boxed />
        </View>
        <ScrollView contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: insets.bottom + 24 }}>
          {error ? (
            <Panel>
              <Text className="font-brand text-[14px] text-coral">{error}</Text>
              <Button label="Tentar de novo" size="sm" variant="secondary" className="mt-2 self-start" onPress={load} />
            </Panel>
          ) : null}
          {pantries == null && !error ? <ActivityIndicator color={colors.positive} /> : null}
          {(pantries || []).map((p) => {
            const target = pantryTargetList(lists, p.householdId);
            return (
              <Panel key={p.householdId || "me"}>
                <Text className="font-brand-semibold text-[15px] text-heading">{p.name}</Text>
                {p.householdId && !target ? (
                  <Text className="font-brand text-[12px] text-muted mt-1">Para pôr na lista, crie uma lista de Mercado compartilhada com a casa.</Text>
                ) : null}
                {p.items.length === 0 ? (
                  <EmptyState
                    icon={Archive}
                    title="Nada por aqui ainda."
                    text={p.householdId ? "Os itens comprados nas listas da casa aparecem aqui." : "Salve notas fiscais ou marque itens como comprados nas listas: a despensa aprende o ritmo de cada produto."}
                  />
                ) : (
                  p.items.map((it) => (
                    <PantryItem
                      key={it.key}
                      item={it}
                      target={target}
                      busy={busyKey === `${p.householdId}:${it.key}`}
                      onMark={(kind) => mark(p, it, kind)}
                      onAdd={() => add(p, it, target)}
                    />
                  ))
                )}
              </Panel>
            );
          })}
        </ScrollView>
      </View>
    </Modal>
  );
}
