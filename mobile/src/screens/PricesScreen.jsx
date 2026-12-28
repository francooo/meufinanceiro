/* Preços: inflação da sua cesta e histórico por produto e loja, montados no
   servidor com os itens das notas salvas. Cada compra mostra o valor pago, a
   quantidade da nota e, nos itens pesados, as peças que a pessoa informar.
   Filtros por tipo, período e loja; a tag diz onde o produto está mais
   barato, e produtos com nomes diferentes podem ser juntados à mão.

   "Possíveis repetidos" lista pares de nomes parecidos (o servidor calcula):
   Juntar usa a mesma junção manual; "Não são iguais" esconde o par de vez.
   Com uma loja filtrada, "Renomear loja" dá a ela o nome que a pessoa quiser. */
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Modal, ScrollView, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ChevronDown, Copy, Link2, Pencil, Store, Tags, Trophy, Unlink, X } from "lucide-react-native";
import { Sheet } from "../ui/Sheet";
import { Field, TextField } from "../ui/fields";
import { EmptyState, FilterChip, IconButton, OptionSheet, Panel, SearchField, Toast, ToggleChip } from "../ui/kit";
import { Touchable } from "../ui/Touchable";
import { STROKE } from "../ui/icons";
import { NUM, useTheme } from "../ui/theme";
import { fmt, formatDateBR, monthLabel } from "../core/format";
import { cheapestTag, pctLabel, purchaseLine } from "../core/receipts";
import { store as api } from "../api/store";

const KINDS = [
  { value: "", label: "Mercado e farmácia" },
  { value: "mercado", label: "Só mercado" },
  { value: "farmacia", label: "Só farmácia" },
];
const KIND_LABEL = { mercado: "Só mercado", farmacia: "Só farmácia" };
const PERIODS = [
  { value: "30d", label: "Últimos 30 dias" },
  { value: "90d", label: "Últimos 3 meses" },
  { value: "365d", label: "Últimos 12 meses" },
  { value: "all", label: "Todo o período" },
];

function Inflation() {
  const { colors } = useTheme();
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let alive = true;
    api.inflation().then((d) => alive && setData(d), (err) => alive && setError(err.message));
    return () => {
      alive = false;
    };
  }, []);
  const tone = (n) => (n > 0 ? colors.coral : n < 0 ? colors.positive : colors.muted);

  if (error) return <Text className="font-brand text-[13px] text-coral">Inflação da cesta: {error}</Text>;
  const months = (data?.months || []).filter((m) => m.change != null);
  if (!months.length) return null;
  const last = months[months.length - 1];
  return (
    <Panel>
      <Text className="font-brand-semibold text-[15px] text-heading">Inflação da sua cesta</Text>
      <Text className="font-display text-[30px] mt-1" style={[NUM, { color: tone(last.change) }]}>{pctLabel(last.change)}</Text>
      <Text className="font-brand text-[13px] text-muted">
        em {monthLabel(last.month)}, comparando {last.matched} {last.matched === 1 ? "produto" : "produtos"} que você já tinha comprado
      </Text>
      {months.length > 1 ? (
        <View className="flex-row flex-wrap gap-2 mt-3">
          {months.slice(-6).map((m) => (
            <View key={m.month} className="rounded-[10px] bg-surface-2 px-2.5 py-1.5 flex-row gap-1">
              <Text className="font-brand text-[12px] text-muted">{monthLabel(m.month)}</Text>
              <Text className="font-brand-semibold text-[12px]" style={[NUM, { color: tone(m.change) }]}>{pctLabel(m.change)}</Text>
            </View>
          ))}
        </View>
      ) : null}
      {data.movers?.length ? (
        <View className="mt-3">
          <Text className="font-brand text-[12px] text-muted mb-1">O que mais mudou de preço</Text>
          {data.movers.slice(0, 5).map((m) => (
            <View key={m.key} className="flex-row items-center gap-2 py-1.5 border-t border-line">
              <Text className="flex-1 font-brand text-[14px] text-ink" numberOfLines={1}>{m.name}</Text>
              <Text className="font-brand text-[12px] text-muted" style={NUM}>{fmt(m.before)} → {fmt(m.now)}</Text>
              <Text className="w-14 text-right font-brand-semibold text-[13px]" style={[NUM, { color: tone(m.change) }]}>{pctLabel(m.change)}</Text>
            </View>
          ))}
        </View>
      ) : null}
    </Panel>
  );
}

/* Uma compra: data inteira (largura fixa, uma linha), loja e a linha
   "Pago R$ 7,54 · 98 g a R$ 76,94/kg · 6 peças (R$ 1,26/peça)". Item pesado
   aceita informar as peças, gravadas na hora (o erro aparece na linha). */
function PurchaseRow({ h, first, cheapest, onSaved }) {
  const { colors } = useTheme();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(h.pieces ? String(h.pieces) : "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const weighed = h.unit !== "un" && h.unit !== "pct";
  const canEdit = h.receiptId != null && h.idx != null;

  async function save(pieces) {
    setSaving(true);
    setError("");
    try {
      await api.setPieces(h.receiptId, h.idx, pieces);
      setEditing(false);
      onSaved();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }
  function submit() {
    const t = value.trim();
    if (!t) return save(null);
    const n = Number(t);
    if (!Number.isInteger(n) || n < 1 || n > 999) return setError("Peças: um número inteiro de 1 a 999.");
    save(n);
  }

  return (
    <View className={"py-2" + (first ? "" : " border-t border-line")}>
      <View className="flex-row items-center gap-2">
        <Text className="font-brand text-[13px] text-muted" style={[NUM, { width: 84 }]} numberOfLines={1}>{formatDateBR(h.date)}</Text>
        <Text className="flex-1 font-brand text-[13px] text-ink" numberOfLines={1}>{h.store}</Text>
        <Text className={"font-brand text-[13px] " + (cheapest ? "text-positive font-brand-semibold" : "text-ink")} style={NUM}>{fmt(h.unitPrice)}</Text>
      </View>
      <Text className="font-brand text-[12px] text-muted mt-0.5" style={NUM}>{purchaseLine(h)}</Text>
      {canEdit && weighed && !editing ? (
        <Touchable variant="icon" onPress={() => setEditing(true)} className="self-start py-1">
          <Text className="font-brand-medium text-[12px] text-positive">{h.pieces ? "Alterar peças" : "Informar peças"}</Text>
        </Touchable>
      ) : null}
      {editing ? (
        <View className="flex-row items-center gap-2 mt-1">
          <TextInput
            value={value}
            onChangeText={(t) => setValue(t.replace(/\D/g, "").slice(0, 3))}
            keyboardType="number-pad"
            placeholder="Peças"
            placeholderTextColor={colors.muted}
            autoFocus
            onSubmitEditing={submit}
            className="h-10 w-24 rounded-[10px] border border-line bg-surface px-3 font-brand text-[14px] text-ink"
          />
          <Touchable onPress={submit} disabled={saving} className="h-10 px-3 rounded-[10px] bg-tint-green items-center justify-center">
            <Text className="font-brand-semibold text-[13px] text-positive">{saving ? "Salvando…" : "Salvar"}</Text>
          </Touchable>
          <Touchable variant="icon" onPress={() => { setEditing(false); setError(""); }} className="h-10 px-2 items-center justify-center">
            <Text className="font-brand text-[13px] text-muted">Cancelar</Text>
          </Touchable>
        </View>
      ) : null}
      {error ? <Text className="font-brand text-[12px] text-coral mt-1">{error}</Text> : null}
    </View>
  );
}

function ProductRow({ p, first, open, store, onToggle, onPieces, onJoin, onUnlink }) {
  const { colors } = useTheme();
  const up = p.change != null && p.change > 0;
  const down = p.change != null && p.change < 0;
  const tag = cheapestTag(p, store);
  return (
    <View className={first ? "" : "border-t border-line"}>
      <Touchable variant="row" onPress={onToggle} accessibilityState={{ expanded: open }} className="flex-row items-center gap-3 py-3">
        <View className="flex-1 min-w-0">
          <Text className="font-brand text-[15px] text-ink" numberOfLines={1}>{p.name}</Text>
          <Text className="font-brand text-[12px] text-muted" numberOfLines={2}>
            Último: {p.last.store} em {formatDateBR(p.last.date)} · {p.count} {p.count === 1 ? "compra" : "compras"}
            {p.last.total != null ? ` · pago ${fmt(p.last.total)}` : ""}
          </Text>
          {tag ? (
            <View className={"self-start rounded-full px-2.5 py-0.5 mt-1 " + (tag.good ? "bg-tint-green" : "bg-tint-coral")}>
              <Text className={"font-brand-medium text-[11px] " + (tag.good ? "text-positive" : "text-coral")} style={NUM} numberOfLines={1}>{tag.text}</Text>
            </View>
          ) : null}
        </View>
        <View className="items-end">
          <Text className="font-display text-[16px] text-heading" style={NUM}>{fmt(p.last.unitPrice)}<Text className="font-brand text-[11px] text-muted"> /{p.unit}</Text></Text>
          {p.change != null ? (
            <Text className="font-brand text-[12px]" style={[NUM, { color: up ? colors.coral : down ? colors.positive : colors.muted }]}>{pctLabel(p.change)}</Text>
          ) : null}
        </View>
        <ChevronDown size={16} color={colors.muted} style={{ transform: [{ rotate: open ? "0deg" : "-90deg" }] }} />
      </Touchable>
      {open ? (
        <View className="mb-3 gap-2">
          {p.byStore.length >= 2 ? (
            <View className="rounded-[12px] bg-surface-2 px-3 py-2">
              <Text className="font-brand-semibold text-[12px] text-muted mb-1">Por mercado (último preço por {p.unit})</Text>
              {p.byStore.map((s, k) => (
                <View key={s.store} className="flex-row items-center gap-2 py-0.5">
                  <Text className={"flex-1 font-brand text-[13px] " + (k === 0 ? "text-positive font-brand-semibold" : "text-ink")} numberOfLines={1}>{s.store}</Text>
                  <Text className="font-brand text-[12px] text-muted" style={NUM}>{formatDateBR(s.date)}</Text>
                  <Text className={"font-brand text-[13px] " + (k === 0 ? "text-positive font-brand-semibold" : "text-ink")} style={NUM}>{fmt(s.unitPrice)}</Text>
                </View>
              ))}
            </View>
          ) : null}
          <View className="rounded-[12px] bg-surface-2 px-3 py-1">
            {p.history.map((h, k) => (
              <PurchaseRow key={`${h.receiptId}-${h.idx}-${k}`} h={h} first={k === 0} cheapest={h.unitPrice === p.min && p.count > 1} onSaved={onPieces} />
            ))}
          </View>
          {p.aliases.map((a) => (
            <View key={a.key} className="flex-row items-center gap-2 px-1">
              <Link2 size={14} color={colors.muted} strokeWidth={STROKE} />
              <Text className="flex-1 font-brand text-[12px] text-muted" numberOfLines={1}>Juntado com “{a.name}”</Text>
              <Touchable variant="icon" onPress={() => onUnlink(a.key)} className="flex-row items-center gap-1 py-1">
                <Unlink size={14} color={colors.coral} strokeWidth={STROKE} />
                <Text className="font-brand-medium text-[12px] text-coral">Separar</Text>
              </Touchable>
            </View>
          ))}
          <Touchable variant="icon" onPress={onJoin} className="self-start flex-row items-center gap-1.5 px-1 py-1">
            <Link2 size={15} color={colors.positive} strokeWidth={STROKE} />
            <Text className="font-brand-medium text-[13px] text-positive">Juntar com outro produto</Text>
          </Touchable>
        </View>
      ) : null}
    </View>
  );
}

/* Pares de produtos com nomes parecidos, para juntar ou descartar. */
function Duplicates({ reloadKey, onJoin, onDismiss }) {
  const { colors } = useTheme();
  const [pairs, setPairs] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let alive = true;
    api
      .duplicates()
      .then((p) => alive && (setPairs(p), setError("")))
      .catch((err) => alive && setError(err.message));
    return () => {
      alive = false;
    };
  }, [reloadKey]);
  if (error) return <Text className="font-brand text-[13px] text-coral">Possíveis repetidos: {error}</Text>;
  if (!pairs?.length) return null;
  return (
    <Panel>
      <View className="flex-row items-center gap-2 mb-1">
        <Copy size={18} color={colors.gold} strokeWidth={STROKE} />
        <Text className="flex-1 font-brand-semibold text-[14px] text-heading">Possíveis repetidos</Text>
      </View>
      <Text className="font-brand text-[12px] text-muted mb-1">Nomes parecidos podem ser o mesmo produto lido de jeitos diferentes.</Text>
      {pairs.slice(0, 5).map((p, i) => (
        <View key={p.a.key + "|" + p.b.key} className={"py-2 gap-1.5 " + (i > 0 ? "border-t border-line" : "")}>
          <Text className="font-brand text-[13px] text-ink">{p.a.name}</Text>
          <Text className="font-brand text-[13px] text-ink">{p.b.name}</Text>
          <View className="flex-row gap-4">
            <Touchable variant="icon" onPress={() => onJoin(p.a, p.b)} className="py-1">
              <Text className="font-brand-semibold text-[13px] text-positive">Juntar</Text>
            </Touchable>
            <Touchable variant="icon" onPress={() => onDismiss(p)} className="py-1">
              <Text className="font-brand-semibold text-[13px] text-muted">Não são iguais</Text>
            </Touchable>
          </View>
        </View>
      ))}
    </Panel>
  );
}

/* Dar nome a uma loja: vale para todas as notas dela (vazio volta ao nome oficial ou lido). */
function RenameStoreSheet({ label, onClose, onSave }) {
  const [name, setName] = useState(label);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const save = async () => {
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      await onSave(name.trim());
    } catch (err) {
      setError(err.message || "Falha ao renomear a loja.");
    } finally {
      setSaving(false);
    }
  };
  return (
    <Sheet visible title="Renomear loja" subtitle="O nome vale para todas as notas desta loja." onClose={onClose} onSave={save} canSave={!saving} saveLabel={saving ? "Salvando…" : "Salvar"}>
      <Field label="Nome da loja" hint="Deixe em branco para voltar ao nome oficial." error={error || undefined}>
        <TextField value={name} onChangeText={setName} icon={Store} maxLength={60} autoFocus />
      </Field>
    </Sheet>
  );
}

export default function PricesScreen({ visible, onClose }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [q, setQ] = useState("");
  const [kind, setKind] = useState("");
  const [period, setPeriod] = useState("all");
  const [store, setStore] = useState("");
  const [compared, setCompared] = useState(false);
  const [sheet, setSheet] = useState(null); // "kind" | "period" | "store" | {join: product}
  const [data, setData] = useState(null); // { products, stores, ranking }
  const [error, setError] = useState("");
  const [open, setOpen] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [toast, setToast] = useState(null); // { message, undo }
  const [actionError, setActionError] = useState("");
  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  /* Espera curta: não faz uma chamada por tecla. */
  useEffect(() => {
    if (!visible) return;
    let alive = true;
    const t = setTimeout(async () => {
      setError("");
      try {
        const out = await api.prices({ q, kind, period, store, compared });
        if (alive) setData(out);
      } catch (err) {
        if (alive) {
          setError(err.message);
          setData({ products: [], stores: [], ranking: [] });
        }
      }
    }, 300);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [q, kind, period, store, compared, visible, reloadKey]);

  /* Loja escolhida que sumiu com outro filtro: volta para todas. */
  useEffect(() => {
    if (store && data?.stores && !data.stores.some((s) => s.name === store)) setStore("");
  }, [data, store]);

  /* O aviso com "Desfazer" some sozinho depois de alguns segundos. */
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 7000);
    return () => clearTimeout(t);
  }, [toast]);

  const products = data?.products || [];
  const ranking = (data?.ranking || []).filter((r) => r.common > 0);
  const filtered = Boolean(q || kind || period !== "all" || store || compared);

  async function join(product, target) {
    setActionError("");
    try {
      await api.linkProducts(product.key, target.key);
      setOpen(target.key);
      setToast({ message: `“${product.name}” juntado com “${target.name}”`, undo: () => api.unlinkProduct(product.key) });
      reload();
    } catch (err) {
      setActionError(err.message);
    }
  }
  async function dismiss(pair) {
    setActionError("");
    try {
      await api.dismissDuplicate(pair.a.key, pair.b.key);
      reload();
    } catch (err) {
      setActionError(err.message);
    }
  }
  /* A loja filtrada é um nome exibido; renomeia toda loja que aparece com ele. */
  async function renameFiltered(name) {
    const keys = (await api.stores()).filter((s) => s.label === store).map((s) => s.key);
    if (!keys.length) throw new Error("Loja não encontrada. Recarregue a tela.");
    for (const key of keys) await api.renameStore(key, name);
    setSheet(null);
    setStore("");
    reload();
  }
  async function unlink(aliasKey) {
    setActionError("");
    try {
      await api.unlinkProduct(aliasKey);
      reload();
    } catch (err) {
      setActionError(err.message);
    }
  }
  async function undoToast() {
    const t = toast;
    setToast(null);
    try {
      await t.undo();
      reload();
    } catch (err) {
      setActionError(err.message);
    }
  }

  const joinFor = sheet && typeof sheet === "object" ? sheet.join : null;

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: colors.canvas, paddingTop: insets.top }}>
        <View className="flex-row items-center gap-3 px-4 py-3 bg-surface border-b border-line">
          <Tags size={22} color={colors.positive} strokeWidth={STROKE} />
          <View className="flex-1 min-w-0">
            <Text className="font-display text-[20px] text-heading">Preços</Text>
            <Text className="font-brand text-[12px] text-muted">Quanto você pagou, por loja, ao longo do tempo</Text>
          </View>
          <IconButton icon={X} label="Fechar preços" onPress={onClose} tone="ink" boxed />
        </View>
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 16, gap: 12, paddingBottom: insets.bottom + 90 }} keyboardShouldPersistTaps="handled">
          {visible ? <Inflation key={reloadKey} /> : null}
          <SearchField value={q} onChangeText={setQ} placeholder="Buscar produto (ex.: leite, arroz)" />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }} keyboardShouldPersistTaps="handled">
            <FilterChip label={kind ? KIND_LABEL[kind] : "Mercado e farmácia"} active={Boolean(kind)} onPress={() => setSheet("kind")} />
            <FilterChip label={PERIODS.find((p) => p.value === period).label} active={period !== "all"} onPress={() => setSheet("period")} />
            <FilterChip icon={Store} label={store || "Todas as lojas"} active={Boolean(store)} onPress={() => setSheet("store")} />
            <ToggleChip label="Só com comparação" value={compared} onChange={setCompared} />
          </ScrollView>
          {store ? (
            <View className="self-start">
              <Touchable variant="icon" onPress={() => setSheet("rename")} className="flex-row items-center gap-1.5 py-1">
                <Pencil size={14} color={colors.positive} />
                <Text className="font-brand-semibold text-[13px] text-positive">Renomear loja</Text>
              </Touchable>
            </View>
          ) : null}
          {actionError ? <Text className="font-brand text-[13px] text-coral">{actionError}</Text> : null}
          {visible && !filtered ? <Duplicates reloadKey={reloadKey} onJoin={join} onDismiss={dismiss} /> : null}
          {ranking.length >= 2 && ranking[0].wins > 0 ? (
            <Panel>
              <View className="flex-row items-center gap-2">
                <Trophy size={18} color={colors.gold} strokeWidth={STROKE} />
                <Text className="flex-1 font-brand-semibold text-[14px] text-heading">
                  {ranking[0].store} foi mais barato em {ranking[0].wins} de {ranking[0].common} {ranking[0].common === 1 ? "produto" : "produtos"} em comum
                </Text>
              </View>
              {ranking.slice(1, 4).map((r) => (
                <Text key={r.store} className="font-brand text-[12px] text-muted mt-1" numberOfLines={1}>
                  {r.store}: mais barato em {r.wins} de {r.common}
                </Text>
              ))}
            </Panel>
          ) : null}
          {data === null ? (
            <ActivityIndicator color={colors.muted} />
          ) : error ? (
            <Text className="font-brand text-[14px] text-coral">{error}</Text>
          ) : products.length === 0 ? (
            <EmptyState
              icon={Tags}
              title={filtered ? "Nenhum produto com esses filtros" : "Ainda não há preços"}
              text={compared ? "A comparação aparece quando o mesmo produto foi comprado em mais de uma loja. Você pode juntar produtos com nomes diferentes." : "O histórico é montado com as notas fiscais que você salva."}
            />
          ) : (
            <Panel>
              {products.map((p, i) => (
                <ProductRow
                  key={p.key}
                  p={p}
                  first={i === 0}
                  open={open === p.key}
                  store={store}
                  onToggle={() => setOpen(open === p.key ? null : p.key)}
                  onPieces={reload}
                  onJoin={() => setSheet({ join: p })}
                  onUnlink={unlink}
                />
              ))}
            </Panel>
          )}
        </ScrollView>
        <OptionSheet visible={sheet === "kind"} title="Tipo de nota" value={kind} options={KINDS} onSelect={setKind} onClose={() => setSheet(null)} />
        <OptionSheet visible={sheet === "period"} title="Período" value={period} options={PERIODS} onSelect={setPeriod} onClose={() => setSheet(null)} />
        <OptionSheet
          visible={sheet === "store"}
          title="Loja"
          value={store}
          options={[{ value: "", label: "Todas as lojas" }, ...(data?.stores || []).map((s) => ({ value: s.name, label: `${s.name} (${s.count})` }))]}
          onSelect={setStore}
          onClose={() => setSheet(null)}
        />
        <OptionSheet
          visible={Boolean(joinFor)}
          title={joinFor ? `Juntar “${joinFor.name}” com…` : ""}
          value={null}
          options={products.filter((x) => joinFor && x.key !== joinFor.key).map((x) => ({ value: x.key, label: x.name })).sort((a, b) => a.label.localeCompare(b.label))}
          onSelect={(key) => join(joinFor, products.find((x) => x.key === key))}
          onClose={() => setSheet(null)}
        >
          <Text className="font-brand text-[12px] text-muted pb-2">O histórico dos dois vira um só, e as próximas notas também entram juntas. Dá para separar depois.</Text>
        </OptionSheet>
        {sheet === "rename" ? <RenameStoreSheet label={store} onClose={() => setSheet(null)} onSave={renameFiltered} /> : null}
        {toast ? <Toast message={toast.message} actionLabel="Desfazer" onAction={undoToast} onClose={() => setToast(null)} bottom={insets.bottom + 16} /> : null}
      </View>
    </Modal>
  );
}
