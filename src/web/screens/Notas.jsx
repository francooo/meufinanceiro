/* Mercado › Notas fiscais (fase 2): tirar/escolher a foto da nota, conferir
   o que a IA leu e salvar. A nota vira gasto do mês da compra; os itens
   alimentam o histórico de preços. A foto não é guardada.

   Corrigir muda só loja, CNPJ e nomes dos itens (o gasto não muda). */
import { useCallback, useEffect, useRef, useState } from "react";
import { Camera, ChevronDown, Loader2, Pencil, ReceiptText, Trash2 } from "lucide-react";
import { ActionMenu, Button, EmptyState, IconBubble, PageHeader, Panel, PanelTitle } from "../ui/core.jsx";
import { ConfirmDialog } from "../ui/form.jsx";
import { fmt, formatDateBR, monthLabel } from "../lib/format.js";
import { MAX_PHOTOS, receiptsApi } from "../lib/receipts.js";
import ReceiptReviewModal from "../modals/receipt.jsx";
import ReceiptFixModal from "../modals/receiptFix.jsx";

export default function Notas({ month, shopItems, paymentMethods, showToast, onChanged }) {
  const inputRef = useRef(null);
  const [receipts, setReceipts] = useState(null); // null = carregando
  const [loadError, setLoadError] = useState("");
  const [reading, setReading] = useState(false);
  const [readError, setReadError] = useState("");
  const [proposal, setProposal] = useState(null);
  const [open, setOpen] = useState(null);
  const [confirming, setConfirming] = useState(null);
  const [fixing, setFixing] = useState(null);

  const load = useCallback(async () => {
    setLoadError("");
    try {
      setReceipts(await receiptsApi.list(month));
    } catch (err) {
      setLoadError(err.message);
      setReceipts([]);
    }
  }, [month]);
  useEffect(() => {
    setReceipts(null);
    load();
  }, [load]);

  const pick = async (fileList) => {
    const files = [...(fileList || [])];
    if (inputRef.current) inputRef.current.value = "";
    if (!files.length) return;
    if (files.length > MAX_PHOTOS) {
      setReadError(`Escolha no máximo ${MAX_PHOTOS} fotos da mesma nota.`);
      return;
    }
    setReading(true);
    setReadError("");
    try {
      setProposal(await receiptsApi.read(files));
    } catch (err) {
      setReadError(err.message || "Não foi possível ler a nota.");
    } finally {
      setReading(false);
    }
  };

  const remove = async (r) => {
    setConfirming(null);
    try {
      const out = await receiptsApi.remove(r.id);
      showToast(out.expenseDeleted ? `Nota de ${r.storeName} desfeita, e o gasto saiu de ${monthLabel(out.month)}` : `Nota de ${r.storeName} apagada`, null);
      await onChanged({ month: out.month, expense: out.expenseDeleted });
    } catch (err) {
      showToast(`Não foi possível desfazer a nota: ${err.message}`, null);
    }
    await load();
  };

  return (
    <div>
      <PageHeader
        title="Notas fiscais"
        subtitle="Tire uma foto da nota: a IA lê a loja, os itens e os preços"
        actions={
          <Button icon={reading ? Loader2 : Camera} size="lg" disabled={reading} onClick={() => inputRef.current?.click()}>
            {reading ? "Lendo a nota…" : "Ler nota por foto"}
          </Button>
        }
      />
      {/* capture abre a câmera direto no celular; no computador, o seletor de arquivos. */}
      <input ref={inputRef} type="file" accept="image/*" capture="environment" multiple hidden onChange={(e) => pick(e.target.files)} />

      <Panel className="mb-4 text-[14px] text-muted leading-6">
        Nota comprida? Escolha até {MAX_PHOTOS} fotos da mesma nota de uma vez, em ordem. Com boa luz, a nota esticada e o texto
        inteiro no quadro, a leitura acerta mais. A foto não é guardada, e o CPF impresso na nota é descartado.
        {readError && <p className="mt-2 text-coral">{readError}</p>}
      </Panel>

      <Panel>
        <PanelTitle>Notas de {monthLabel(month)}</PanelTitle>
        {receipts === null ? (
          <p className="py-4 text-[15px] text-muted">Carregando…</p>
        ) : loadError ? (
          <p className="py-4 text-[15px] text-coral">
            {loadError} <Button variant="ghost" onClick={load}>Tentar de novo</Button>
          </p>
        ) : receipts.length === 0 ? (
          <EmptyState icon={ReceiptText} title="Nenhuma nota neste mês" text="As notas aparecem no mês da data da compra." />
        ) : (
          receipts.map((r) => (
            <div key={r.id} className="border-t border-line first:border-t-0">
              <div className="flex items-center gap-3 sm:gap-4 py-3.5">
                <IconBubble icon={ReceiptText} tone={r.kind === "farmacia" ? "coral" : "green"} />
                <button type="button" onClick={() => setOpen(open === r.id ? null : r.id)} aria-expanded={open === r.id} className="min-w-0 flex-1 text-left">
                  <p className="text-[15px] sm:text-[16px] text-ink truncate">{r.storeLabel || r.storeName}</p>
                  <p className="text-[13px] text-muted">
                    {formatDateBR(r.date)}{r.time ? ` às ${r.time}` : ""} · {r.items.length} {r.items.length === 1 ? "item" : "itens"}
                    {r.expenseId ? " · lançada em Gastos" : ""}
                  </p>
                </button>
                <span className="font-display text-[17px] tabular-nums text-ink">{fmt(r.total)}</span>
                <ChevronDown size={18} className={"text-muted transition-transform " + (open === r.id ? "" : "-rotate-90")} />
                <ActionMenu items={[{ label: "Corrigir loja e nomes", icon: Pencil, onClick: () => setFixing(r) }, { label: r.expenseId ? "Desfazer nota e gasto" : "Apagar nota", icon: Trash2, danger: true, onClick: () => setConfirming(r) }]} />
              </div>
              {open === r.id && (
                <div className="mb-3 ml-14 rounded-xl bg-surface-2 px-4 py-2">
                  {r.items.map((it) => (
                    <div key={it.idx} className="flex items-center gap-3 py-1.5 text-[14px]">
                      <span className="flex-1 min-w-0 truncate text-ink">{it.name}</span>
                      <span className="text-muted tabular-nums">{String(it.qty).replace(".", ",")} {it.unit} × {fmt(it.unitPrice)}</span>
                      <span className="w-24 text-right tabular-nums text-ink">{fmt(it.total)}</span>
                    </div>
                  ))}
                  {r.discount > 0 && <p className="py-1.5 text-right text-[14px] text-muted">Desconto −{fmt(r.discount)}</p>}
                </div>
              )}
            </div>
          ))
        )}
      </Panel>

      {proposal && (
        <ReceiptReviewModal
          proposal={proposal}
          shopItems={shopItems}
          paymentMethods={paymentMethods}
          onClose={() => setProposal(null)}
          onSaved={async (out, info) => {
            setProposal(null);
            showToast(
              info.createExpense ? `Nota de ${info.store} salva: ${fmt(info.total)} lançado em ${monthLabel(out.month)}` : `Nota de ${info.store} salva`,
              null
            );
            await onChanged({ month: out.month, expense: info.createExpense });
            await load();
          }}
        />
      )}
      {fixing && (
        <ReceiptFixModal
          receipt={fixing}
          onClose={() => setFixing(null)}
          onSaved={async (store) => {
            setFixing(null);
            showToast(`Nota de ${store} corrigida`, null);
            await load();
          }}
        />
      )}
      {confirming && (
        <ConfirmDialog
          title={confirming.expenseId ? "Desfazer a nota?" : "Apagar a nota?"}
          message={
            confirming.expenseId
              ? `A nota de ${confirming.storeName} e o gasto de ${fmt(confirming.total)} que ela lançou serão removidos.`
              : `A nota de ${confirming.storeName} será removida, junto com os preços dela no histórico.`
          }
          confirmLabel={confirming.expenseId ? "Desfazer" : "Apagar"}
          onCancel={() => setConfirming(null)}
          onConfirm={() => remove(confirming)}
        />
      )}
    </div>
  );
}
