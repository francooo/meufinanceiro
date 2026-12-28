/* Mercado › Preços: histórico por produto e loja, montado com os itens das
   notas fiscais salvas. Cada compra mostra o valor pago, a quantidade da nota
   e, nos itens pesados, as peças que a pessoa informar. Filtros por tipo,
   período e loja; a tag diz onde o produto está mais barato, e produtos com
   nomes diferentes podem ser juntados à mão (regras em server/receipt-core).

   "Possíveis repetidos" lista pares de nomes parecidos: Juntar usa a mesma
   junção manual; "Não são iguais" esconde o par de vez. Com uma loja filtrada,
   "Renomear loja" dá a ela o nome que a pessoa quiser. */
import { useCallback, useEffect, useState } from "react";
import { ChevronDown, Copy, Link2, Pencil, Store, TrendingDown, TrendingUp, Tags, Trophy, Unlink } from "lucide-react";
import { Field, Modal, ModalFooter, TextInput } from "../ui/form.jsx";
import { EmptyState, IconBubble, PageHeader, Panel, PanelTitle, SelectMenu, Switch, Toast } from "../ui/core.jsx";
import { fmt, formatDateBR, monthLabel } from "../lib/format.js";
import { cheapestTag, purchaseLine, receiptsApi } from "../lib/receipts.js";
import { SearchField } from "./shared.jsx";

const KINDS = [
  { value: "", label: "Mercado e farmácia" },
  { value: "mercado", label: "Só mercado" },
  { value: "farmacia", label: "Só farmácia" },
];
const PERIODS = [
  { value: "30d", label: "Últimos 30 dias" },
  { value: "90d", label: "Últimos 3 meses" },
  { value: "365d", label: "Últimos 12 meses" },
  { value: "all", label: "Todo o período" },
];

/* Uma compra: data, loja, preço e "Pago R$ 7,54 · 98 g a R$ 76,94/kg · 6
   peças (R$ 1,26/peça)". Item pesado aceita informar as peças. */
function PurchaseRow({ h, cheapest, onSaved }) {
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
      await receiptsApi.setPieces(h.receiptId, h.idx, pieces);
      setEditing(false);
      onSaved();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }
  function submit(e) {
    e.preventDefault();
    const t = value.trim();
    if (!t) return save(null);
    const n = Number(t);
    if (!Number.isInteger(n) || n < 1 || n > 999) return setError("Peças: um número inteiro de 1 a 999.");
    save(n);
  }

  return (
    <div className="py-2 border-t border-line first:border-t-0">
      <div className="flex items-center gap-3 text-[14px]">
        <span className="w-24 shrink-0 whitespace-nowrap text-muted tabular-nums">{formatDateBR(h.date)}</span>
        <span className="flex-1 min-w-0 truncate text-ink">{h.store}</span>
        <span className={"tabular-nums " + (cheapest ? "text-positive font-semibold" : "text-ink")}>{fmt(h.unitPrice)}</span>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-0.5">
        <span className="text-[13px] text-muted tabular-nums">{purchaseLine(h)}</span>
        {canEdit && weighed && !editing && (
          <button type="button" onClick={() => setEditing(true)} className="text-[13px] font-medium text-positive hover:underline">
            {h.pieces ? "Alterar peças" : "Informar peças"}
          </button>
        )}
      </div>
      {editing && (
        <form onSubmit={submit} className="flex items-center gap-2 mt-1.5">
          <input
            value={value}
            onChange={(e) => setValue(e.target.value.replace(/\D/g, "").slice(0, 3))}
            inputMode="numeric"
            placeholder="Peças"
            aria-label="Quantidade de peças"
            autoFocus
            className="h-9 w-24 rounded-lg border border-line bg-surface px-3 text-[14px] text-ink"
          />
          <button type="submit" disabled={saving} className="h-9 px-3 rounded-lg bg-tint-green text-positive text-[13px] font-semibold disabled:opacity-50">
            {saving ? "Salvando…" : "Salvar"}
          </button>
          <button type="button" onClick={() => { setEditing(false); setError(""); }} className="h-9 px-2 text-[13px] text-muted">
            Cancelar
          </button>
        </form>
      )}
      {error && <p className="text-[13px] text-coral mt-1">{error}</p>}
    </div>
  );
}

function ProductRow({ p, products, open, store, onToggle, onPieces, onJoin, onUnlink }) {
  const up = p.change != null && p.change > 0;
  const down = p.change != null && p.change < 0;
  const tag = cheapestTag(p, store);
  const others = products.filter((x) => x.key !== p.key).map((x) => ({ value: x.key, label: x.name })).sort((a, b) => a.label.localeCompare(b.label));
  return (
    <div className="border-t border-line first:border-t-0">
      <button type="button" onClick={onToggle} aria-expanded={open} className="w-full flex items-center gap-3 sm:gap-4 py-3.5 text-left">
        <IconBubble icon={up ? TrendingUp : down ? TrendingDown : Tags} tone={up ? "coral" : "green"} />
        <div className="min-w-0 flex-1">
          <p className="text-[15px] sm:text-[16px] text-ink truncate">{p.name}</p>
          <p className="text-[13px] text-muted truncate">
            Último: {p.last.store} em {formatDateBR(p.last.date)} · {p.count} {p.count === 1 ? "compra" : "compras"}
            {p.last.total != null ? ` · pago ${fmt(p.last.total)}` : ""}
          </p>
          {tag && (
            <span className={"inline-block mt-1 rounded-full px-2.5 py-0.5 text-[12px] font-medium tabular-nums " + (tag.good ? "bg-tint-green text-positive" : "bg-tint-coral text-coral")}>
              {tag.text}
            </span>
          )}
        </div>
        <div className="text-right">
          <p className="font-display text-[17px] tabular-nums text-ink">{fmt(p.last.unitPrice)}<span className="text-[12px] text-muted"> /{p.unit}</span></p>
          {p.change != null && <p className={"text-[13px] tabular-nums " + pctTone(p.change)}>{pct(p.change)}</p>}
        </div>
        <ChevronDown size={18} className={"text-muted transition-transform " + (open ? "" : "-rotate-90")} />
      </button>
      {open && (
        <div className="mb-3 ml-0 sm:ml-14 space-y-2">
          {p.byStore.length >= 2 && (
            <div className="rounded-xl bg-surface-2 px-4 py-2">
              <p className="text-[13px] font-semibold text-muted mb-1">Por mercado (último preço por {p.unit})</p>
              {p.byStore.map((s, k) => (
                <div key={s.store} className={"flex items-center gap-3 py-0.5 text-[14px] " + (k === 0 ? "text-positive font-semibold" : "text-ink")}>
                  <span className="flex-1 min-w-0 truncate">{s.store}</span>
                  <span className="text-[13px] font-normal text-muted tabular-nums">{formatDateBR(s.date)}</span>
                  <span className="tabular-nums">{fmt(s.unitPrice)}</span>
                </div>
              ))}
            </div>
          )}
          <div className="rounded-xl bg-surface-2 px-4 py-1">
            {p.history.map((h, k) => (
              <PurchaseRow key={`${h.receiptId}-${h.idx}-${k}`} h={h} cheapest={h.unitPrice === p.min && p.count > 1} onSaved={onPieces} />
            ))}
          </div>
          {p.aliases.map((a) => (
            <div key={a.key} className="flex items-center gap-2 px-1 text-[13px] text-muted">
              <Link2 size={14} />
              <span className="flex-1 min-w-0 truncate">Juntado com “{a.name}”</span>
              <button type="button" onClick={() => onUnlink(a.key)} className="inline-flex items-center gap-1 font-medium text-coral hover:underline">
                <Unlink size={14} /> Separar
              </button>
            </div>
          ))}
          {others.length > 0 && (
            <SelectMenu icon={Link2} label="Juntar com outro produto" value={null} options={others} onChange={(key) => onJoin(p, products.find((x) => x.key === key))} />
          )}
        </div>
      )}
    </div>
  );
}

function Duplicates({ reloadKey, onJoin, onDismiss }) {
  const [pairs, setPairs] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let alive = true;
    receiptsApi
      .duplicates()
      .then((p) => alive && (setPairs(p), setError("")))
      .catch((err) => alive && setError(err.message));
    return () => {
      alive = false;
    };
  }, [reloadKey]);
  if (error) return <p className="mb-3 text-[14px] text-coral">Possíveis repetidos: {error}</p>;
  if (!pairs?.length) return null;
  return (
    <Panel className="mb-4">
      <p className="flex items-center gap-2 text-[15px] font-semibold text-ink"><Copy size={18} className="text-gold" /> Possíveis repetidos</p>
      <p className="text-[13px] text-muted mb-1">Nomes parecidos podem ser o mesmo produto lido de jeitos diferentes.</p>
      {pairs.slice(0, 5).map((p) => (
        <div key={p.a.key + "|" + p.b.key} className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line first:border-t-0 py-2 text-[14px]">
          <span className="flex-1 min-w-[200px] text-ink">{p.a.name} <span className="text-muted">·</span> {p.b.name}</span>
          <button type="button" onClick={() => onJoin(p.a, p.b)} className="font-semibold text-positive hover:underline">Juntar</button>
          <button type="button" onClick={() => onDismiss(p)} className="font-semibold text-muted hover:underline">Não são iguais</button>
        </div>
      ))}
    </Panel>
  );
}

function RenameStoreModal({ label, onClose, onSave }) {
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
    <Modal title="Renomear loja" subtitle="O nome vale para todas as notas desta loja." onClose={onClose} size="sm" footer={<ModalFooter onCancel={onClose} onSubmit={save} disabled={saving} submitLabel={saving ? "Salvando…" : "Salvar"} />}>
      <Field label="Nome da loja" hint="Deixe em branco para voltar ao nome oficial." error={error || undefined}>
        <TextInput icon={Store} value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoFocus />
      </Field>
    </Modal>
  );
}

export default function Precos() {
  const [q, setQ] = useState("");
  const [kind, setKind] = useState("");
  const [period, setPeriod] = useState("all");
  const [store, setStore] = useState("");
  const [compared, setCompared] = useState(false);
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [toast, setToast] = useState(null);
  const [actionError, setActionError] = useState("");
  const [renaming, setRenaming] = useState(false);
  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  /* Busca no servidor com uma pequena espera: não faz uma chamada por tecla. */
  useEffect(() => {
    let alive = true;
    const t = setTimeout(async () => {
      setError("");
      try {
        const out = await receiptsApi.prices({ q, kind, period, store, compared });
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
  }, [q, kind, period, store, compared, reloadKey]);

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
      await receiptsApi.linkProducts(product.key, target.key);
      setOpen(target.key);
      setToast({ message: `“${product.name}” juntado com “${target.name}”`, undo: () => receiptsApi.unlinkProduct(product.key) });
      reload();
    } catch (err) {
      setActionError(err.message);
    }
  }
  async function dismiss(pair) {
    setActionError("");
    try {
      await receiptsApi.dismissDuplicate(pair.a.key, pair.b.key);
      reload();
    } catch (err) {
      setActionError(err.message);
    }
  }
  /* A loja filtrada é um nome exibido; renomeia toda loja que aparece com ele. */
  async function renameFiltered(name) {
    const keys = (await receiptsApi.stores()).filter((s) => s.label === store).map((s) => s.key);
    if (!keys.length) throw new Error("Loja não encontrada. Recarregue a página.");
    for (const key of keys) await receiptsApi.renameStore(key, name);
    setRenaming(false);
    setStore("");
    reload();
  }
  async function unlink(aliasKey) {
    setActionError("");
    try {
      await receiptsApi.unlinkProduct(aliasKey);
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

  return (
    <div>
      <PageHeader title="Preços" subtitle="Quanto você pagou em cada produto, por loja, ao longo do tempo" />
      <InflationPanel key={reloadKey} />
      <SearchField value={q} onChange={setQ} placeholder="Buscar produto (ex.: leite, arroz)" className="mb-3" />
      <div className="flex flex-wrap items-center gap-2 mb-4">
        <SelectMenu label="Mercado e farmácia" value={kind} options={KINDS} onChange={setKind} active={Boolean(kind)} />
        <SelectMenu label="Todo o período" value={period} options={PERIODS} onChange={setPeriod} active={period !== "all"} />
        <SelectMenu
          icon={Store}
          label="Todas as lojas"
          value={store}
          options={[{ value: "", label: "Todas as lojas" }, ...(data?.stores || []).map((s) => ({ value: s.name, label: `${s.name} (${s.count})` }))]}
          onChange={setStore}
          active={Boolean(store)}
        />
        <span className="ml-1"><Switch checked={compared} onChange={setCompared} label="Só com comparação" /></span>
        {store && (
          <button type="button" onClick={() => setRenaming(true)} className="ml-1 inline-flex items-center gap-1.5 text-[14px] font-semibold text-positive hover:underline">
            <Pencil size={14} /> Renomear loja
          </button>
        )}
      </div>
      {actionError && <p className="mb-3 text-[14px] text-coral">{actionError}</p>}
      {!filtered && <Duplicates reloadKey={reloadKey} onJoin={join} onDismiss={dismiss} />}
      {ranking.length >= 2 && ranking[0].wins > 0 && (
        <Panel className="mb-4">
          <p className="flex items-center gap-2 text-[15px] font-semibold text-ink">
            <Trophy size={18} className="text-gold" />
            {ranking[0].store} foi mais barato em {ranking[0].wins} de {ranking[0].common} {ranking[0].common === 1 ? "produto" : "produtos"} em comum
          </p>
          {ranking.slice(1, 4).map((r) => (
            <p key={r.store} className="text-[13px] text-muted mt-1 truncate">{r.store}: mais barato em {r.wins} de {r.common}</p>
          ))}
        </Panel>
      )}
      <Panel>
        <PanelTitle>Produtos</PanelTitle>
        {data === null ? (
          <p className="py-4 text-[15px] text-muted">Carregando…</p>
        ) : error ? (
          <p className="py-4 text-[15px] text-coral">{error}</p>
        ) : products.length === 0 ? (
          <EmptyState
            icon={Tags}
            title={filtered ? "Nenhum produto com esses filtros" : "Ainda não há preços"}
            text={compared ? "A comparação aparece quando o mesmo produto foi comprado em mais de uma loja. Você pode juntar produtos com nomes diferentes." : "O histórico é montado com as notas fiscais que você salva em Notas fiscais."}
          />
        ) : (
          products.map((p) => (
            <ProductRow
              key={p.key}
              p={p}
              products={products}
              open={open === p.key}
              store={store}
              onToggle={() => setOpen(open === p.key ? null : p.key)}
              onPieces={reload}
              onJoin={join}
              onUnlink={unlink}
            />
          ))
        )}
      </Panel>
      {renaming && <RenameStoreModal label={store} onClose={() => setRenaming(false)} onSave={renameFiltered} />}
      {toast && <Toast message={toast.message} actionLabel="Desfazer" onAction={undoToast} onClose={() => setToast(null)} />}
    </div>
  );
}

const pct = (n) => `${n > 0 ? "+" : ""}${String(n).replace(".", ",")}%`;
const pctTone = (n) => (n > 0 ? "text-coral" : n < 0 ? "text-positive" : "text-muted");

/* Inflação da sua cesta: variação, mês a mês, do preço dos produtos que você
   compra de fato (calculada no servidor com os itens das notas, ponderada pelo
   que você gastou em cada um). Some enquanto não há dois meses de notas. */
function InflationPanel() {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    receiptsApi.inflation().then(
      (d) => alive && setData(d),
      (err) => alive && setError(err.message),
    );
    return () => {
      alive = false;
    };
  }, []);

  if (error) return <p className="mb-4 text-[14px] text-coral">Inflação da cesta: {error}</p>;
  const months = (data?.months || []).filter((m) => m.change != null);
  if (months.length === 0) return null;
  const last = months[months.length - 1];

  return (
    <Panel className="mb-4">
      <PanelTitle>Inflação da sua cesta</PanelTitle>
      <div className="flex items-baseline gap-3 flex-wrap">
        <p className={"font-display text-[28px] tabular-nums " + pctTone(last.change)}>{pct(last.change)}</p>
        <p className="text-[14px] text-muted">
          em {monthLabel(last.month)}, comparando {last.matched} {last.matched === 1 ? "produto" : "produtos"} que você já tinha comprado
        </p>
      </div>
      {months.length > 1 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {months.slice(-6).map((m) => (
            <span key={m.month} className="rounded-lg bg-surface-2 px-3 py-1.5 text-[13px]">
              <span className="text-muted">{monthLabel(m.month)} </span>
              <span className={"tabular-nums " + pctTone(m.change)}>{pct(m.change)}</span>
            </span>
          ))}
        </div>
      )}
      {data.movers?.length > 0 && (
        <div className="mt-4">
          <p className="text-[13px] text-muted mb-1">O que mais mudou de preço</p>
          {data.movers.slice(0, 5).map((m) => (
            <div key={m.key} className="flex items-center gap-3 py-1.5 text-[14px] border-t border-line first:border-t-0">
              <span className="flex-1 min-w-0 truncate text-ink">{m.name}</span>
              <span className="text-muted tabular-nums">{fmt(m.before)} → {fmt(m.now)}</span>
              <span className={"w-16 text-right tabular-nums " + pctTone(m.change)}>{pct(m.change)}</span>
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
}
