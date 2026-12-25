/* Mais › Mercado / Farmácia com várias listas (fase 1). Substitui o
   ChecklistTab nessas duas abas; Desejos continua nele. Os tipos de lista
   cadastrados (Pet shop, Construção...) usam esta mesma tela: `kind` é o id
   do tipo, não há lista padrão, e nota fiscal, preços e despensa ficam só em
   Mercado e Farmácia.

   Toda escrita é por item (hooks/useShopping.js). O item pendente aparece todo
   mês; o comprado aparece só no mês em que foi comprado (wishesForMonth), como
   antes. Mover e juntar têm "Desfazer" no aviso de baixo.

   Casa (fase 3): uma lista compartilhada mostra o selo da casa e quem
   adicionou cada item, e recarrega sozinha a cada 15 s enquanto está aberta
   (sem websocket: outra pessoa pode estar marcando itens no mercado). */
import { memo, useEffect, useMemo, useState } from "react";
import { Alert, ScrollView, Text, View } from "react-native";
import {
  Archive, ArrowRightLeft, Check, ChevronDown, ChevronRight, Home, Info, ListPlus, Merge, MoreHorizontal as MoreIcon, Pencil,
  Pill, Plus, ReceiptText, ShoppingBasket, ShoppingCart, Sparkles, Tags, Trash2,
} from "lucide-react-native";
import { Touchable } from "../ui/Touchable";
import { ActionSheet, BigAmount, Button, EmptyState, FilterChip, IconBubble, IconButton, Meter, OptionSheet, PageHeader, Panel, SectionTitle } from "../ui/kit";
import { SelectCheckbox, SelectionHint } from "../ui/SelectionBar";
import { STROKE } from "../ui/icons";
import { NUM, useTheme } from "../ui/theme";
import { fmt, formatDateBR, monthLabel, monthName } from "../core/format";
/* doneDateFor: mesma regra de Desejos, a data de "comprado" cai dentro do mês aberto. */
import { doneDateForMonth as doneDateFor, wishesForMonth } from "../core/checklist";
import { budgetState, defaultListId, formatQty, formatSize, isDefaultList, itemTotal, listsOfKind, unitPrice } from "../core/shopping";
import { BUILTIN_KINDS, customTabs, kindMeta } from "../core/listTypes";
import { iconFor } from "../ui/icons";
import ShoppingItemModal from "../modals/ShoppingItemModal";
import ShoppingListModal from "../modals/ShoppingListModal";
import ShoppingParseSheet from "../modals/ShoppingParseSheet";
import ConfirmModal from "../modals/ConfirmModal";
import MarketMode from "./MarketMode";

/* Ícone grande e o da linha. Mercado tem a cesta na linha; os cadastrados
   usam o ícone escolhido nos dois. */
const KIND_ICONS = {
  mercado: { icon: ShoppingCart, rowIcon: ShoppingBasket },
  farmacia: { icon: Pill, rowIcon: Pill },
};
const iconsOf = (meta) => KIND_ICONS[meta.id] || { icon: iconFor(meta.icon), rowIcon: iconFor(meta.icon) };

const SHARE_POLL_MS = 15000;
const PERSONAL = "__pessoal__";
const firstName = (name, email) => (name ? name.split(" ")[0] : String(email || "").split("@")[0]);

const ItemRow = memo(function ItemRow({ item, rowIcon, addedBy, onToggleDone, onMore, selected, onToggleSelect }) {
  const { colors } = useTheme();
  const done = !!item.doneAt;
  const extra = [formatQty(item.qty, item.unit, item.quantity), item.brand, formatSize(item.sizeValue, item.sizeUnit)].filter(Boolean).join(" · ");
  const price = item.shelfPrice ?? (item.value > 0 ? item.value : null);
  const per = price != null && item.sizeValue ? unitPrice(price, item.sizeValue, item.sizeUnit) : null;
  const total = itemTotal(item);
  return (
    <View className="flex-row items-center gap-3 px-3.5 py-3 bg-surface">
      {onToggleSelect ? (
        <SelectCheckbox selected={selected} onToggle={onToggleSelect} />
      ) : (
        <SelectCheckbox selected={done} onToggle={onToggleDone} label={done ? "Desmarcar comprado" : "Marcar como comprado"} />
      )}
      <IconBubble icon={rowIcon} tone={done ? "neutral" : item.inCartAt ? "gold" : "green"} size="md" />
      <View className="flex-1 min-w-0 gap-0.5">
        <Text className={"font-display text-[15px] " + (done ? "text-muted line-through" : "text-heading")} numberOfLines={2}>
          {item.title}
        </Text>
        {extra ? <Text className="font-brand text-[12px] text-muted" numberOfLines={1}>{extra}</Text> : null}
        {done ? (
          <Text className="font-brand text-[12px] text-muted">Comprado em {formatDateBR(item.doneAt)}</Text>
        ) : item.inCartAt ? (
          <Text className="font-brand-medium text-[12px] text-gold">No carrinho</Text>
        ) : item.note ? (
          <Text className="font-brand text-[12px] text-muted" numberOfLines={1}>{item.note}</Text>
        ) : null}
        {addedBy ? <Text className="font-brand text-[11px] text-muted" numberOfLines={1}>por {addedBy}</Text> : null}
        {per && !done ? (
          <Text className="font-brand text-[11px] text-muted" style={NUM}>{fmt(per.value)} por {per.per}</Text>
        ) : null}
      </View>
      {total > 0 ? (
        <Text className={"font-display text-[15px] " + (done ? "text-muted line-through" : "text-heading")} style={NUM}>
          {fmt(total)}
        </Text>
      ) : null}
      {onMore ? <IconButton icon={MoreIcon} label="Mais ações" onPress={onMore} size={34} /> : null}
    </View>
  );
});

export default function ShoppingTab({
  kind, shop, actions, month, paymentMethods, guard, editable, showUndo, onCheckout, onOpenReceipts, onOpenPrices, onOpenPantry,
  selecting, isSelected, onToggleSelect, households, me,
}) {
  const { colors } = useTheme();
  const meta = kindMeta(kind, shop.types);
  const cfg = { title: meta.name, subtitle: meta.subtitle, ...iconsOf(meta) };
  const builtin = !!meta.builtin;
  const lists = useMemo(() => listsOfKind(shop.lists, kind), [shop.lists, kind]);
  /* Tipo cadastrado não tem lista padrão: abre a primeira. */
  const homeId = builtin ? defaultListId(kind) : null;
  const [activeId, setActiveId] = useState(homeId);
  const active = lists.find((l) => l.id === activeId) || lists[0] || null;
  const listId = active?.id;
  const items = useMemo(() => shop.items.filter((i) => i.listId === listId), [shop.items, listId]);
  const { pending, done, history } = useMemo(() => wishesForMonth(items, month), [items, month]);
  const doneElsewhere = history.filter((h) => h.month !== month);
  const totalPending = pending.reduce((s, i) => s + itemTotal(i), 0);
  const state = budgetState(totalPending, active?.budget);

  const [showDone, setShowDone] = useState(true);
  const [showHistory, setShowHistory] = useState(false);
  const [rowMenu, setRowMenu] = useState(null);
  const [listMenu, setListMenu] = useState(false);
  const [itemModal, setItemModal] = useState(null); // { item } | null
  const [listModal, setListModal] = useState(null); // { list } | null
  const [picker, setPicker] = useState(null); // { mode: "move"|"merge", ids? }
  const [confirming, setConfirming] = useState(null);
  const [parseOpen, setParseOpen] = useState(false);
  const [marketOpen, setMarketOpen] = useState(false);

  /* Lista da casa aberta: recarrega de tempos em tempos. A falha não vira
     Alert a cada 15 s; o próximo ciclo tenta de novo e escrever avisa. */
  const sharedWith = active?.householdId || null;
  const refresh = actions.refresh;
  useEffect(() => {
    if (!sharedWith) return undefined;
    const t = setInterval(() => {
      refresh().catch((err) => console.warn("recarregar lista da casa:", err?.message));
    }, SHARE_POLL_MS);
    return () => clearInterval(t);
  }, [sharedWith, refresh]);

  /* Erros de escrita já viraram Alert e recarga no useShopping; aqui só não
     deixamos a promessa rejeitada solta. */
  const fire = (p) => p.catch((err) => console.warn("compras:", err?.message));

  /* Destinos de mover/juntar: qualquer lista ativa de uma aba visível, menos a aberta. */
  const targets = useMemo(
    () =>
      [...BUILTIN_KINDS, ...customTabs(shop.types, shop.lists).map((t) => t.id)]
        .flatMap((k) => listsOfKind(shop.lists, k))
        .filter((l) => l.id !== listId)
        .map((l) => {
          const label = l.kind === kind ? l.name : `${l.name} (${kindMeta(l.kind, shop.types).name})`;
          return { value: l.id, label: l.householdName ? `${label} · ${l.householdName}` : label };
        }),
    [shop.lists, shop.types, listId, kind]
  );
  const nameOf = (id) => shop.lists.find((l) => l.id === id)?.name || "outra lista";

  const selectedHere = selecting && isSelected ? pending.concat(done).filter((i) => isSelected(i.id)) : [];

  const saveItem = (data, original) => {
    setItemModal(null);
    if (original) {
      const { id, ...changes } = data;
      fire(actions.updateItem(original.id, changes));
    } else {
      fire(actions.createItem(listId, data));
    }
  };

  const moveTo = async (ids, toListId) => {
    const moved = await actions.moveItems(ids, toListId);
    if (moved.length) {
      showUndo(`${moved.length} ${moved.length === 1 ? "item movido" : "itens movidos"} para ${nameOf(toListId)}`, () =>
        fire(actions.undoMove(moved))
      );
    }
  };

  const mergeInto = async (intoId) => {
    const fromId = listId;
    const out = await actions.mergeLists(fromId, intoId);
    setActiveId(intoId);
    showUndo(`Lista juntada em ${nameOf(intoId)}`, () => fire(actions.undoMerge(fromId, out).then(() => setActiveId(fromId))));
  };

  const saveList = async ({ name, budget }) => {
    const editing = listModal?.list;
    setListModal(null);
    if (editing) {
      await fire(actions.updateList(editing.id, { name, budget }));
    } else {
      const created = await actions.createList(kind, name, budget).catch((err) => console.warn("compras:", err?.message));
      if (created) setActiveId(created.id);
    }
  };

  /* Destinos de compartilhar: as casas (menos a atual) e, se já é da casa,
     voltar a ser só da pessoa. */
  const shareTargets = useMemo(() => {
    const opts = (households || []).filter((h) => h.id !== sharedWith).map((h) => ({ value: h.id, label: h.name }));
    if (sharedWith) opts.push({ value: PERSONAL, label: "Só minha (tirar da casa)" });
    return opts;
  }, [households, sharedWith]);

  const shareTo = async (value) => {
    const id = listId;
    const before = sharedWith ? { id: sharedWith, name: active.householdName } : null;
    const house = value === PERSONAL ? null : (households || []).find((h) => h.id === value);
    await actions.shareList(id, house);
    showUndo(house ? `Lista compartilhada com ${house.name}` : "A lista agora é só sua", () => fire(actions.shareList(id, before)));
  };

  const shareMenu = () => {
    if (isDefaultList(listId)) {
      Alert.alert(
        "Lista padrão é pessoal",
        "Crie uma lista nova, compartilhe com a casa e mova os itens para ela (selecione os itens e toque em Mover)."
      );
      return;
    }
    if (shareTargets.length === 0) {
      Alert.alert("Nenhuma casa ainda", "Crie uma casa ou entre com um código em Mais › Ajustes › Casa.");
      return;
    }
    setPicker({ mode: "share" });
  };

  const archive = async () => {
    const id = listId;
    await actions.updateList(id, { archived: true });
    setActiveId(homeId);
    showUndo(`Lista “${active.name}” arquivada`, () => fire(actions.updateList(id, { archived: false }).then(() => setActiveId(id))));
  };

  const renderRow = (it, idx) => (
    <View key={it.id} className={idx > 0 ? "border-t border-line" : ""}>
      <ItemRow
        item={it}
        rowIcon={cfg.rowIcon}
        addedBy={sharedWith && it.addedBy && it.addedBy !== me ? firstName(it.addedByName, it.addedBy) : null}
        onToggleDone={guard(() => fire(actions.toggleDone(it, doneDateFor(month))))}
        onMore={selecting ? undefined : () => setRowMenu(it)}
        selected={isSelected ? isSelected(it.id) : false}
        onToggleSelect={selecting ? () => onToggleSelect(it.id) : undefined}
      />
    </View>
  );

  return (
    <View className="gap-3.5">
      <PageHeader title={cfg.title} subtitle={cfg.subtitle} />

      {/* notas fiscais por foto e preços (APK 1.5.0): só Mercado e Farmácia */}
      {builtin ? <View className="flex-row gap-2">
        <View className="flex-1">
          <Button label="Notas fiscais" icon={ReceiptText} variant="secondary" size="sm" full onPress={guard(onOpenReceipts)} />
        </View>
        <View className="flex-1">
          <Button label="Preços" icon={Tags} variant="secondary" size="sm" full onPress={onOpenPrices} />
        </View>
        <View className="flex-1">
          <Button label="Despensa" icon={Archive} variant="secondary" size="sm" full onPress={onOpenPantry} />
        </View>
      </View> : null}

      {/* seletor de listas */}
      <View className="flex-row items-center gap-2">
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }} style={{ flex: 1 }}>
          {lists.map((l) => (
            <FilterChip key={l.id} icon={l.householdId ? Home : undefined} label={l.name} active={l.id === listId} chevron={false} onPress={() => setActiveId(l.id)} />
          ))}
          <FilterChip icon={ListPlus} label="Nova lista" chevron={false} onPress={guard(() => setListModal({ list: null }))} />
        </ScrollView>
        {active ? <IconButton icon={MoreIcon} label={`Opções da lista ${active.name}`} onPress={guard(() => setListMenu(true))} boxed /> : null}
      </View>
      {sharedWith ? (
        <View className="flex-row items-center gap-1.5 -mt-1">
          <Home size={14} color={colors.positive} strokeWidth={STROKE} />
          <Text className="font-brand text-[12px] text-muted flex-1" numberOfLines={1}>
            Compartilhada com {active.householdName} · atualiza sozinha
          </Text>
        </View>
      ) : null}

      {!active ? (
        <Panel>
          <EmptyState icon={cfg.icon} title={`Nenhuma lista de ${cfg.title} ainda.`} text="Crie a primeira lista para começar a anotar os itens." />
          <Button label="Criar lista" icon={ListPlus} onPress={guard(() => setListModal({ list: null }))} />
        </Panel>
      ) : null}

      {!active ? null : selecting ? (
        <>
          <SelectionHint text="Selecione os itens que deseja somar ou mover" />
          {selectedHere.length > 0 && editable ? (
            <Button
              label={`Mover ${selectedHere.length} ${selectedHere.length === 1 ? "item" : "itens"}`}
              icon={ArrowRightLeft}
              variant="gold"
              onPress={() => setPicker({ mode: "move", ids: selectedHere.map((i) => i.id) })}
            />
          ) : null}
        </>
      ) : (
        <Panel className="gap-3">
          <View className="flex-row items-center gap-4">
            <IconBubble icon={cfg.icon} tone="coral" size="lg" />
            <View className="flex-1 min-w-0">
              <View className="flex-row items-center gap-1.5">
                <Text className="font-display-regular text-[15px] text-ink">Total estimado</Text>
                <Info size={15} color={colors.gold} />
              </View>
              <BigAmount tone="coral">{fmt(totalPending)}</BigAmount>
              <Text className="font-display-regular text-[14px] text-muted">
                {pending.length} {pending.length === 1 ? "item" : "itens"} na lista
              </Text>
            </View>
          </View>
          {state ? (
            <View className="gap-1">
              <Meter value={totalPending} max={active.budget} height={7} color={state === "estourou" ? colors.coral : state === "alerta" ? colors.gold : colors.positive} />
              <Text className="font-brand text-[12px] text-muted" style={NUM}>Orçamento {fmt(active.budget)}</Text>
            </View>
          ) : null}
        </Panel>
      )}

      {active ? <>
      <Button label="Novo item" icon={Plus} size="lg" onPress={guard(() => setItemModal({ item: null }))} />
      <View className="flex-row gap-2">
        <View className="flex-1">
          <Button label="Texto ou voz" icon={Sparkles} variant="secondary" full onPress={guard(() => setParseOpen(true))} />
        </View>
        <View className="flex-1">
          <Button label="Modo Mercado" icon={ShoppingCart} variant="gold" full disabled={pending.length === 0} onPress={guard(() => setMarketOpen(true))} />
        </View>
      </View>

      <Panel padded={false} className="overflow-hidden">
        {pending.length === 0 && done.length === 0 && history.length === 0 ? (
          <EmptyState icon={cfg.icon} title="Nenhum item nesta lista." text="Adicione um item, ou escreva/fale vários de uma vez." />
        ) : (
          <>
            <View className="px-4 pt-4">
              <SectionTitle>Itens da lista</SectionTitle>
            </View>
            {pending.length === 0 ? <Text className="font-brand text-[14px] text-muted px-4 pb-4">Tudo comprado.</Text> : null}
            {pending.length > 0 ? <View className="border-t border-line">{pending.map(renderRow)}</View> : null}
            {done.length > 0 ? (
              <View className="border-t border-line">
                <Touchable variant="row" onPress={() => setShowDone((v) => !v)} accessibilityState={{ expanded: showDone }} className="flex-row items-center gap-2 px-4 h-12">
                  {showDone ? <ChevronDown size={17} color={colors.ink} strokeWidth={STROKE} /> : <ChevronRight size={17} color={colors.ink} strokeWidth={STROKE} />}
                  <Text className="font-brand-medium text-[14px] text-ink">Comprados em {monthName(month)} ({done.length})</Text>
                </Touchable>
                {showDone ? done.map(renderRow) : null}
              </View>
            ) : null}
            {doneElsewhere.length > 0 ? (
              <View className="border-t border-line">
                <Touchable variant="row" onPress={() => setShowHistory((v) => !v)} accessibilityState={{ expanded: showHistory }} className="flex-row items-center gap-2 px-4 h-12">
                  {showHistory ? <ChevronDown size={17} color={colors.muted} strokeWidth={STROKE} /> : <ChevronRight size={17} color={colors.muted} strokeWidth={STROKE} />}
                  <Text className="font-brand-medium text-[14px] text-muted">{showHistory ? "Ocultar comprados de outros meses" : "Ver todos os comprados"}</Text>
                </Touchable>
                {showHistory
                  ? doneElsewhere.map((h) => (
                      <View key={h.month}>
                        <Text className="font-brand-semibold text-[12px] text-muted px-4 pt-3 pb-1 uppercase">{monthLabel(h.month)}</Text>
                        {h.items.map(renderRow)}
                      </View>
                    ))
                  : null}
              </View>
            ) : null}
          </>
        )}
      </Panel>
      </> : null}

      {/* menu do item */}
      <ActionSheet
        visible={!!rowMenu}
        title={rowMenu?.title}
        onClose={() => setRowMenu(null)}
        actions={
          rowMenu
            ? [
                { label: rowMenu.doneAt ? "Desfazer comprado" : "Marcar como comprado", icon: Check, onPress: guard(() => fire(actions.toggleDone(rowMenu, doneDateFor(month)))) },
                !rowMenu.doneAt ? { label: rowMenu.inCartAt ? "Tirar do carrinho" : "Pôr no carrinho", icon: ShoppingCart, onPress: guard(() => fire(actions.toggleCart(rowMenu))) } : null,
                { label: "Editar", icon: Pencil, onPress: guard(() => setItemModal({ item: rowMenu })) },
                targets.length ? { label: "Mover para outra lista", icon: ArrowRightLeft, onPress: guard(() => setPicker({ mode: "move", ids: [rowMenu.id] })) } : null,
                { label: "Excluir", icon: Trash2, danger: true, onPress: guard(() => setConfirming(rowMenu)) },
              ]
            : []
        }
      />

      {/* menu da lista */}
      <ActionSheet
        visible={listMenu}
        title={active?.name}
        onClose={() => setListMenu(false)}
        actions={
          active
            ? [
                { label: "Renomear e orçamento", icon: Pencil, onPress: () => setListModal({ list: active }) },
                { label: sharedWith ? "Compartilhamento" : "Compartilhar com a casa", icon: Home, onPress: shareMenu },
                targets.length ? { label: "Juntar com outra lista", icon: Merge, onPress: () => setPicker({ mode: "merge" }) } : null,
                !isDefaultList(active.id) ? { label: "Arquivar lista", icon: Archive, onPress: () => fire(archive()) } : null,
              ]
            : []
        }
      />

      <OptionSheet
        visible={!!picker}
        title={picker?.mode === "merge" ? `Juntar “${active?.name}” em…` : picker?.mode === "share" ? `Compartilhar “${active?.name}” com…` : "Mover para…"}
        options={picker?.mode === "share" ? shareTargets : targets}
        value={null}
        onClose={() => setPicker(null)}
        onSelect={(toId) => {
          const p = picker;
          setPicker(null);
          if (p?.mode === "merge") fire(mergeInto(toId));
          else if (p?.mode === "share") fire(shareTo(toId));
          else if (p?.ids?.length) fire(moveTo(p.ids, toId));
        }}
      />

      {itemModal ? (
        <ShoppingItemModal visible key={itemModal.item?.id || "novo"} kind={kind} item={itemModal.item} onClose={() => setItemModal(null)} onSave={saveItem} />
      ) : null}

      {listModal ? (
        <ShoppingListModal visible key={listModal.list?.id || "nova"} kind={kind} typeName={builtin ? null : cfg.title} list={listModal.list} onClose={() => setListModal(null)} onSave={(d) => fire(saveList(d))} />
      ) : null}

      {parseOpen && active ? (
        <ShoppingParseSheet
          visible
          listName={active.name}
          onClose={() => setParseOpen(false)}
          onAdd={async (proposed) => {
            /* Em sequência: cada item é uma chamada; o primeiro erro interrompe
               e a folha continua aberta com os mesmos ids para tentar de novo. */
            for (const it of proposed) await actions.createItem(listId, it);
          }}
        />
      ) : null}

      {marketOpen && active ? (
        <MarketMode
          visible
          list={active}
          items={items}
          month={month}
          paymentMethods={paymentMethods}
          onClose={() => setMarketOpen(false)}
          onToggleCart={(it) => fire(actions.toggleCart(it))}
          onShelfPrice={(id, p) => fire(actions.setShelfPrice(id, p))}
          onCheckout={async (id, body) => {
            const out = await onCheckout(id, body);
            setMarketOpen(false);
            showUndo(
              out.expenseCreated ? `Compra finalizada: ${fmt(out.total)} lançado em Gastos` : `Compra finalizada: ${out.count} ${out.count === 1 ? "item" : "itens"}`,
              null
            );
          }}
        />
      ) : null}

      <ConfirmModal
        visible={!!confirming}
        item={confirming}
        onCancel={() => setConfirming(null)}
        onConfirm={() => {
          const it = confirming;
          setConfirming(null);
          fire(actions.deleteItem(it.id));
        }}
      />
    </View>
  );
}

