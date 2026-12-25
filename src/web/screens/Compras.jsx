/* Mercado e Farmácia com várias listas (fase 1). Espelho de
   mobile/src/screens/ShoppingTab.jsx e MarketMode.jsx.

   Toda escrita é por item (lib/useShopping.js). O item pendente aparece todo
   mês; o comprado aparece só no mês em que foi comprado (wishesForMonth).
   "Modo Mercado" troca a lista pela visão de carrinho: marcar no carrinho,
   preço da etiqueta, total, orçamento e Finalizar compra.

   Os tipos de lista cadastrados (Pet shop, Construção...) usam esta mesma
   tela: `kind` é o id do tipo e não há lista padrão. */
import { useEffect, useMemo, useRef, useState } from "react";
import { Archive, ArrowRightLeft, Camera, Check, ChevronDown, Home, Info, ListPlus, Merge, Pencil, Pill, Plus, ShoppingBasket, ShoppingCart, Sparkles, Trash2, X } from "lucide-react";
import { ActionMenu, Button, Checkbox, EmptyState, IconAction, IconBubble, Meter, PageHeader, Panel, PanelTitle } from "../ui/core.jsx";
import { ConfirmDialog } from "../ui/form.jsx";
import { amountToInput, fmt, formatDateBR, monthLabel, monthName, parseAmount } from "../lib/format.js";
import { doneDateForMonth, wishesForMonth } from "../lib/wishes.js";
import { budgetState, cartTotals, defaultListId, formatQty, formatSize, isDefaultList, itemTotal, listsOfKind, unitPrice } from "../lib/shopping.js";
import { BigAmount, SelectionBanner, SummaryLabel, SummaryMeta } from "./shared.jsx";
import { receiptsApi } from "../lib/receipts.js";
import { CheckoutModal, ListPickerModal, ShoppingItemModal, ShoppingListModal, ShoppingParseModal } from "../modals/shopping.jsx";
import { BUILTIN_KINDS, customTabs, kindMeta, listTypeIconFor } from "../lib/listTypes.jsx";

const KIND_ICONS = {
  mercado: { icon: ShoppingCart, rowIcon: ShoppingBasket },
  farmacia: { icon: Pill, rowIcon: Pill },
};
const iconsOf = (meta) => KIND_ICONS[meta.id] || { icon: listTypeIconFor(meta.icon), rowIcon: listTypeIconFor(meta.icon) };

/* Casa (fase 3): lista compartilhada recarrega sozinha enquanto está aberta. */
const SHARE_POLL_MS = 15000;
const PERSONAL = "__pessoal__";
const firstName = (name, email) => (name ? name.split(" ")[0] : String(email || "").split("@")[0]);

const barColor = (state) => (state === "estourou" ? "rgb(var(--coral))" : state === "alerta" ? "rgb(var(--gold))" : "rgb(var(--positive))");

/* Preço do item no carrinho. A câmera lê a etiqueta pela IA (/api/prices/tag)
   e só preenche o campo: o valor vale quando a pessoa confirma (Enter ou sair
   do campo), como se tivesse digitado. */
function ShelfPrice({ item, onCommit }) {
  const [text, setText] = useState(item.shelfPrice != null ? amountToInput(item.shelfPrice) : "");
  const [reading, setReading] = useState(false);
  const [readNote, setReadNote] = useState("");
  const [readError, setReadError] = useState("");
  const inputRef = useRef(null);
  const fileRef = useRef(null);
  const commit = () => {
    const raw = text.trim();
    const n = raw === "" ? null : parseAmount(raw);
    if (n != null && (Number.isNaN(n) || n < 0)) return;
    if (n === (item.shelfPrice ?? null)) return;
    onCommit(n);
  };
  const readTag = async (file) => {
    if (!file) return;
    setReading(true);
    setReadError("");
    setReadNote("");
    try {
      const tag = await receiptsApi.readTag(file);
      setText(amountToInput(tag.price));
      setReadNote(`Lido da etiqueta${tag.name ? `: ${tag.name}` : ""}${tag.unit === "kg" ? " (preço por kg)" : ""}${tag.promo ? " · promoção" : ""}. Confira e tecle Enter.`);
      inputRef.current?.focus();
    } catch (err) {
      setReadError(err.message);
    } finally {
      setReading(false);
    }
  };
  const weighed = item.unit && item.unit !== "un" && item.unit !== "pct";
  return (
    <div>
      <div className="flex items-center gap-2 text-[13px] text-muted">
        <label className="flex items-center gap-2">
          {weighed ? "Preço na balança" : "Preço da etiqueta"}
          <span className="relative">
            <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted">R$</span>
            <input
              ref={inputRef}
              inputMode="decimal"
              value={text}
              onChange={(e) => setText(e.target.value.replace(/[^\d.,]/g, ""))}
              onBlur={commit}
              onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
              placeholder="0,00"
              aria-label={`Preço de ${item.title}`}
              className="h-9 w-28 rounded-lg border border-line bg-surface pl-8 pr-2 text-[15px] text-ink tabular-nums"
            />
          </span>
        </label>
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          disabled={reading}
          aria-label={`Fotografar a etiqueta de ${item.title}`}
          title="Fotografar a etiqueta"
          className="h-9 w-9 grid place-items-center rounded-lg border border-line bg-surface text-ink disabled:opacity-50"
        >
          <Camera size={16} />
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(e) => {
            readTag(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
        {reading && <span>Lendo…</span>}
      </div>
      {readNote && <p className="mt-1 text-[12px] text-muted">{readNote}</p>}
      {readError && <p className="mt-1 text-[12px] text-coral">{readError}</p>}
    </div>
  );
}

export default function Compras({ kind, shop, actions, month, paymentMethods, showToast, selecting, isSelected, onToggleSelect, households, me }) {
  const meta = kindMeta(kind, shop.types);
  const cfg = { title: meta.name, subtitle: meta.subtitle, ...iconsOf(meta) };
  const lists = useMemo(() => listsOfKind(shop.lists, kind), [shop.lists, kind]);
  /* Tipo cadastrado não tem lista padrão: abre a primeira. */
  const homeId = meta.builtin ? defaultListId(kind) : null;
  const [activeId, setActiveId] = useState(homeId);
  const active = lists.find((l) => l.id === activeId) || lists[0] || null;
  const listId = active?.id;
  const items = useMemo(() => shop.items.filter((i) => i.listId === listId), [shop.items, listId]);
  const { pending, done, history } = useMemo(() => wishesForMonth(items, month), [items, month]);
  const doneElsewhere = history.filter((h) => h.month !== month);
  const totalPending = pending.reduce((s, i) => s + itemTotal(i), 0);
  const cart = useMemo(() => cartTotals(items), [items]);

  const [market, setMarket] = useState(false);
  const [showDone, setShowDone] = useState(true);
  const [showHistory, setShowHistory] = useState(false);
  const [itemModal, setItemModal] = useState(null);
  const [listModal, setListModal] = useState(null);
  const [picker, setPicker] = useState(null);
  const [confirming, setConfirming] = useState(null);
  const [parseOpen, setParseOpen] = useState(false);
  const [checkingOut, setCheckingOut] = useState(false);

  /* O aviso de erro já saiu pelo useShopping; aqui só não deixamos a promessa solta. */
  const fire = (p) => p.catch((err) => console.warn("compras:", err.message));

  const sharedWith = active?.householdId || null;
  const refresh = actions.refresh;
  useEffect(() => {
    if (!sharedWith) return undefined;
    const t = setInterval(() => {
      refresh().catch((err) => console.warn("recarregar lista da casa:", err.message));
    }, SHARE_POLL_MS);
    return () => clearInterval(t);
  }, [sharedWith, refresh]);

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
    showToast(house ? `Lista compartilhada com ${house.name}` : "A lista agora é só sua", null, () => fire(actions.shareList(id, before)));
  };

  const shareMenu = () => {
    if (isDefaultList(listId)) {
      showToast("A lista padrão é pessoal. Crie uma lista nova, compartilhe com a casa e mova os itens para ela.", null);
      return;
    }
    if (shareTargets.length === 0) {
      showToast("Crie uma casa ou entre com um código em Configurações › Casa.", null);
      return;
    }
    setPicker({ mode: "share" });
  };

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
  const selectedHere = selecting ? items.filter((i) => isSelected(i.id)) : [];

  const saveItem = (data, original) => {
    setItemModal(null);
    if (original) {
      const { id, ...changes } = data;
      fire(actions.updateItem(original.id, changes));
    } else fire(actions.createItem(listId, data));
  };
  const moveTo = async (ids, toId) => {
    const moved = await actions.moveItems(ids, toId);
    if (moved.length) showToast(`${moved.length} ${moved.length === 1 ? "item movido" : "itens movidos"} para ${nameOf(toId)}`, null, () => fire(actions.undoMove(moved)));
  };
  const mergeInto = async (intoId) => {
    const fromId = listId;
    const out = await actions.mergeLists(fromId, intoId);
    setActiveId(intoId);
    showToast(`Lista juntada em ${nameOf(intoId)}`, null, () => fire(actions.undoMerge(fromId, out).then(() => setActiveId(fromId))));
  };
  const saveList = async ({ name, budget }) => {
    const editing = listModal?.list;
    setListModal(null);
    if (editing) await fire(actions.updateList(editing.id, { name, budget }));
    else {
      const created = await actions.createList(kind, name, budget).catch((err) => console.warn("compras:", err.message));
      if (created) setActiveId(created.id);
    }
  };
  const archive = async () => {
    const id = listId;
    const name = active.name;
    await actions.updateList(id, { archived: true });
    setActiveId(homeId);
    showToast(`Lista “${name}” arquivada`, null, () => fire(actions.updateList(id, { archived: false }).then(() => setActiveId(id))));
  };

  const row = (it, idx, isDone) => {
    const extra = [formatQty(it.qty, it.unit, it.quantity), it.brand, formatSize(it.sizeValue, it.sizeUnit)].filter(Boolean).join(" · ");
    const price = it.shelfPrice ?? (it.value > 0 ? it.value : null);
    const per = price != null && it.sizeValue ? unitPrice(price, it.sizeValue, it.sizeUnit) : null;
    const total = itemTotal(it);
    const by = sharedWith && it.addedBy && it.addedBy !== me ? `por ${firstName(it.addedByName, it.addedBy)}` : null;
    return (
      <div key={it.id} className="group flex items-center gap-3 sm:gap-4 py-3.5 border-t border-line first:border-t-0">
        {selecting && <Checkbox checked={isSelected(it.id)} onChange={() => onToggleSelect(it.id)} label={`Selecionar ${it.title}`} />}
        <Checkbox
          checked={isDone}
          onChange={() => fire(actions.toggleDone(it, doneDateForMonth(month)))}
          label={isDone ? `Desmarcar ${it.title} como comprado` : `Marcar ${it.title} como comprado`}
          className={selecting ? "opacity-50" : ""}
        />
        <IconBubble icon={cfg.rowIcon} tone={isDone ? "neutral" : it.inCartAt ? "gold" : idx % 2 ? "coral" : "green"} />
        <div className="min-w-0 flex-1">
          <p className={"text-[15px] sm:text-[16px] truncate " + (isDone ? "text-muted" : "text-ink")}>{it.title}</p>
          <p className="text-[13px] text-muted truncate">
            {[extra, isDone ? `Comprado em ${formatDateBR(it.doneAt)}` : it.inCartAt ? "No carrinho" : it.note, per && !isDone ? `${fmt(per.value)} por ${per.per}` : null, by]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        {total > 0 && (
          <span className={"font-display text-[16px] sm:text-[18px] tabular-nums " + (isDone ? "text-muted line-through" : "text-ink")}>{fmt(total)}</span>
        )}
        <div className="flex items-center sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100 transition-opacity">
          <IconAction icon={Pencil} label="Editar" onClick={() => setItemModal({ item: it })} />
          <ActionMenu
            items={[
              !isDone && { label: it.inCartAt ? "Tirar do carrinho" : "Pôr no carrinho", icon: ShoppingCart, onClick: () => fire(actions.toggleCart(it)) },
              targets.length > 0 && { label: "Mover para outra lista", icon: ArrowRightLeft, onClick: () => setPicker({ mode: "move", ids: [it.id] }) },
              { label: "Excluir", icon: Trash2, onClick: () => setConfirming(it), danger: true },
            ]}
          />
        </div>
      </div>
    );
  };

  const state = budgetState(market ? cart.inCart : totalPending, active?.budget);

  return (
    <div>
      <PageHeader
        title={market ? `Modo Mercado · ${active?.name || ""}` : cfg.title}
        subtitle={market ? "Clique no item para pôr no carrinho" : cfg.subtitle}
        actions={
          market ? (
            <Button variant="secondary" icon={X} size="lg" onClick={() => setMarket(false)}>Sair do Modo Mercado</Button>
          ) : !active ? null : (
            <>
              <Button icon={Plus} size="lg" onClick={() => setItemModal({ item: null })}>Novo item</Button>
              <Button variant="secondary" icon={Sparkles} size="lg" onClick={() => setParseOpen(true)}>Texto</Button>
              <Button variant="soft" icon={ShoppingCart} size="lg" disabled={pending.length === 0} onClick={() => setMarket(true)}>Modo Mercado</Button>
            </>
          )
        }
      />

      {!market && (
        <div className="mb-4 flex flex-wrap items-center gap-2">
          {lists.map((l) => (
            <button
              key={l.id}
              type="button"
              onClick={() => setActiveId(l.id)}
              aria-pressed={l.id === listId}
              className={"h-10 px-3.5 rounded-xl border text-[14px] inline-flex items-center gap-1.5 " + (l.id === listId ? "bg-tint-green border-positive/40 text-positive font-semibold" : "bg-surface border-line text-ink hover:bg-surface-2")}
              title={l.householdName ? `Compartilhada com ${l.householdName}` : undefined}
            >
              {l.householdId && <Home size={15} aria-label="Lista da casa" />}
              {l.name}
            </button>
          ))}
          <Button variant="ghost" icon={ListPlus} onClick={() => setListModal({ list: null })}>Nova lista</Button>
          {active && (
            <ActionMenu
              label={`Opções da lista ${active.name}`}
              items={[
                { label: "Renomear e orçamento", icon: Pencil, onClick: () => setListModal({ list: active }) },
                { label: sharedWith ? "Compartilhamento" : "Compartilhar com a casa", icon: Home, onClick: shareMenu },
                targets.length > 0 && { label: "Juntar com outra lista", icon: Merge, onClick: () => setPicker({ mode: "merge" }) },
                !isDefaultList(active.id) && { label: "Arquivar lista", icon: Archive, onClick: () => fire(archive()) },
              ]}
            />
          )}
          {sharedWith && (
            <p className="w-full text-[13px] text-muted inline-flex items-center gap-1.5">
              <Home size={14} className="text-positive" /> Compartilhada com {active.householdName} · atualiza sozinha
            </p>
          )}
        </div>
      )}

      {!active && !market ? (
        <Panel>
          <EmptyState
            icon={cfg.icon}
            title={`Nenhuma lista de ${cfg.title} ainda.`}
            text="Crie a primeira lista para começar a anotar os itens."
            action={<Button icon={ListPlus} onClick={() => setListModal({ list: null })}>Criar lista</Button>}
          />
        </Panel>
      ) : market ? (
        <>
          <Panel className="mb-4">
            {pending.length === 0 ? <p className="py-4 text-[15px] text-muted">Nada pendente nesta lista.</p> : null}
            {[...pending]
              .sort((a, b) => !!a.inCartAt - !!b.inCartAt)
              .map((it) => {
                const inCart = !!it.inCartAt;
                const extra = [formatQty(it.qty, it.unit, it.quantity), it.brand, formatSize(it.sizeValue, it.sizeUnit)].filter(Boolean).join(" · ");
                const total = itemTotal(it);
                return (
                  <div key={it.id} className={"flex flex-wrap items-center gap-3 py-3.5 border-t border-line first:border-t-0 " + (inCart ? "opacity-90" : "")}>
                    <Checkbox checked={inCart} onChange={() => fire(actions.toggleCart(it))} label={inCart ? `Tirar ${it.title} do carrinho` : `Pôr ${it.title} no carrinho`} />
                    <button type="button" onClick={() => fire(actions.toggleCart(it))} className="min-w-0 flex-1 text-left">
                      <p className={"text-[18px] " + (inCart ? "text-muted" : "text-ink")}>{it.title}</p>
                      {extra && <p className="text-[14px] text-muted">{extra}</p>}
                    </button>
                    {inCart && <ShelfPrice key={`${it.id}-${it.shelfPrice ?? ""}`} item={it} onCommit={(p) => fire(actions.updateItem(it.id, { shelfPrice: p }))} />}
                    {total > 0 && <span className="font-display text-[17px] tabular-nums text-ink">{fmt(total)}</span>}
                  </div>
                );
              })}
          </Panel>
          <Panel className="sticky bottom-4 flex flex-wrap items-center gap-5">
            <div>
              <SummaryLabel>No carrinho ({cart.inCartCount})</SummaryLabel>
              <BigAmount tone="coral">{fmt(cart.inCart)}</BigAmount>
            </div>
            <div className="text-[14px] text-muted">
              Faltam {cart.missingCount} {cart.missingCount === 1 ? "item" : "itens"}
              {cart.missingEstimate > 0 && <span className="tabular-nums"> · ~{fmt(cart.missingEstimate)}</span>}
            </div>
            {state && (
              <div className="min-w-[200px] flex-1">
                <Meter value={cart.inCart} max={active.budget} color={barColor(state)} />
                <p className="mt-1 text-[13px]" style={{ color: barColor(state) }}>
                  {state === "estourou"
                    ? `Passou ${fmt(cart.inCart - active.budget)} do orçamento de ${fmt(active.budget)}`
                    : state === "alerta"
                      ? `Perto do limite: ${fmt(active.budget - cart.inCart)} até ${fmt(active.budget)}`
                      : `Orçamento: ${fmt(active.budget)} · restam ${fmt(active.budget - cart.inCart)}`}
                </p>
              </div>
            )}
            <Button icon={Check} size="lg" disabled={cart.inCartCount === 0} onClick={() => setCheckingOut(true)}>Finalizar compra</Button>
          </Panel>
        </>
      ) : (
        <>
          {selecting ? (
            <div className="mb-4 flex flex-wrap items-center gap-3">
              <SelectionBanner text="Selecione os itens que deseja somar ou mover" />
              {selectedHere.length > 0 && targets.length > 0 && (
                <Button variant="soft" icon={ArrowRightLeft} onClick={() => setPicker({ mode: "move", ids: selectedHere.map((i) => i.id) })}>
                  Mover {selectedHere.length} {selectedHere.length === 1 ? "item" : "itens"}
                </Button>
              )}
            </div>
          ) : (
            <Panel className="mb-4 flex flex-wrap items-center gap-5 sm:gap-7">
              <IconBubble icon={cfg.icon} tone="coral" size="lg" />
              <div className="min-w-0">
                <SummaryLabel>
                  <span className="inline-flex items-center gap-2">
                    Total estimado <Info size={16} className="text-gold" aria-hidden="true" />
                  </span>
                </SummaryLabel>
                <BigAmount className="mt-1" tone="coral">{fmt(totalPending)}</BigAmount>
                <SummaryMeta>{`${pending.length} ${pending.length === 1 ? "item" : "itens"} na lista`}</SummaryMeta>
              </div>
              {state && (
                <div className="min-w-[200px] flex-1">
                  <Meter value={totalPending} max={active.budget} color={barColor(state)} />
                  <p className="mt-1 text-[13px] text-muted tabular-nums">Orçamento {fmt(active.budget)}</p>
                </div>
              )}
            </Panel>
          )}
          {pending.length === 0 && done.length === 0 && history.length === 0 ? (
            <Panel>
              <EmptyState icon={cfg.icon} title="Nenhum item nesta lista" text="Adicione um item, ou escreva vários de uma vez." action={<Button icon={Plus} size="lg" onClick={() => setItemModal({ item: null })}>Novo item</Button>} />
            </Panel>
          ) : (
            <Panel>
              <PanelTitle>Itens da lista</PanelTitle>
              {pending.length === 0 ? <p className="py-4 text-[15px] text-muted">Tudo comprado.</p> : pending.map((it, i) => row(it, i, false))}
              {done.length > 0 && (
                <div className="mt-2 border-t border-line pt-3">
                  <button type="button" onClick={() => setShowDone((v) => !v)} aria-expanded={showDone} className="flex items-center gap-2 text-[15px] text-ink py-1">
                    <ChevronDown size={18} className={"transition-transform " + (showDone ? "" : "-rotate-90")} /> Comprados em {monthName(`${month}-01`)} ({done.length})
                  </button>
                  {showDone && <div className="mt-1">{done.map((it, i) => row(it, i, true))}</div>}
                </div>
              )}
              {doneElsewhere.length > 0 && (
                <div className="mt-2 border-t border-line pt-3">
                  <button type="button" onClick={() => setShowHistory((v) => !v)} aria-expanded={showHistory} className="flex items-center gap-2 text-[14px] text-muted hover:text-ink py-1">
                    <ChevronDown size={16} className={"transition-transform " + (showHistory ? "" : "-rotate-90")} />
                    {showHistory ? "Ocultar comprados de outros meses" : "Ver todos os comprados"}
                  </button>
                  {showHistory &&
                    doneElsewhere.map((h) => (
                      <div key={h.month} className="mt-3">
                        <p className="text-[13px] font-medium text-muted uppercase tracking-wide">{monthLabel(h.month)}</p>
                        {h.items.map((it, i) => row(it, i, true))}
                      </div>
                    ))}
                </div>
              )}
            </Panel>
          )}
        </>
      )}

      {itemModal && <ShoppingItemModal key={itemModal.item?.id || "novo"} kind={kind} item={itemModal.item} onClose={() => setItemModal(null)} onSave={saveItem} />}
      {listModal && <ShoppingListModal kind={kind} typeName={meta.builtin ? null : cfg.title} list={listModal.list} onClose={() => setListModal(null)} onSave={(d) => fire(saveList(d))} />}
      {picker && (
        <ListPickerModal
          title={picker.mode === "merge" ? `Juntar “${active?.name}” em…` : picker.mode === "share" ? `Compartilhar “${active?.name}” com…` : "Mover para…"}
          options={picker.mode === "share" ? shareTargets : targets}
          onClose={() => setPicker(null)}
          onPick={(toId) => {
            const p = picker;
            setPicker(null);
            if (p.mode === "merge") fire(mergeInto(toId));
            else if (p.mode === "share") fire(shareTo(toId));
            else fire(moveTo(p.ids, toId));
          }}
        />
      )}
      {parseOpen && active && (
        <ShoppingParseModal
          listName={active.name}
          onClose={() => setParseOpen(false)}
          onAdd={async (proposed) => {
            for (const it of proposed) await actions.createItem(listId, it);
          }}
        />
      )}
      {checkingOut && active && (
        <CheckoutModal
          listName={active.name}
          kind={active.kind}
          total={cart.inCart}
          count={cart.inCartCount}
          month={month}
          paymentMethods={paymentMethods}
          onClose={() => setCheckingOut(false)}
          onConfirm={async (body) => {
            const out = await actions.checkout(active.id, body);
            setCheckingOut(false);
            setMarket(false);
            showToast(out.expenseCreated ? `Compra finalizada: ${fmt(out.total)} lançado em Gastos` : `Compra finalizada: ${out.count} ${out.count === 1 ? "item" : "itens"}`, null);
          }}
        />
      )}
      {confirming && (
        <ConfirmDialog
          title="Excluir item?"
          message={`“${confirming.title}” será removido. Não dá pra desfazer.`}
          onCancel={() => setConfirming(null)}
          onConfirm={() => {
            const it = confirming;
            setConfirming(null);
            fire(actions.deleteItem(it.id));
          }}
        />
      )}
    </div>
  );
}
