/* Parcelados — as compras parceladas de todos os meses: quanto falta, quando
   termina e quanto pesa em cada um dos próximos meses. */
import { useMemo, useState } from "react";
import { CalendarClock, ChevronDown, ChevronRight, CreditCard, Layers } from "lucide-react";
import { Chip, EmptyState, IconBubble, Meter, PageHeader, Panel, PanelTitle, SelectMenu, Skeleton } from "../ui/core.jsx";
import { fmt, monthLabel } from "../lib/format.js";
import { buildInstallmentsView, monthKeyOf } from "../lib/installments.js";
import { BigAmount, SummaryLabel, SummaryMeta } from "./shared.jsx";

// "2027-03" -> "mar/27"
const shortMonth = (key) => {
  if (!key) return "";
  const [y, m] = key.split("-").map(Number);
  const name = new Date(y, m - 1, 1).toLocaleDateString("pt-BR", { month: "short" }).replace(".", "");
  return `${name}/${String(y).slice(2)}`;
};

function PurchaseRow({ p, onOpen }) {
  const shown = p.currentNumber ?? p.paidCount;
  return (
    <button
      type="button"
      onClick={() => onOpen(p.nextOpen?.month || p.endMonth)}
      className="w-full text-left py-4 border-b border-line last:border-0 flex items-center gap-4 hover:bg-surface-2/60 rounded-xl px-2 -mx-2 transition"
    >
      <IconBubble icon={CreditCard} tone={p.done ? "green" : "gold"} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-semibold text-ink truncate">{p.description}</span>
          {p.currentNumber != null && !p.done && <Chip tone="gold">{p.currentNumber} de {p.total}</Chip>}
        </div>
        <div className="text-[13px] text-muted truncate">
          {[p.paymentMethod, `${fmt(p.value)} por mês`, p.done ? `quitada em ${shortMonth(p.endMonth)}` : `termina em ${shortMonth(p.endMonth)}`]
            .filter(Boolean)
            .join(" · ")}
        </div>
        <div className="mt-2 flex items-center gap-3">
          <Meter value={p.paidCount} max={p.total} color="rgb(var(--positive))" className="flex-1" />
          <span className="text-[12px] text-muted whitespace-nowrap">
            {p.paidCount} de {p.total} pagas
          </span>
        </div>
      </div>
      <div className="text-right shrink-0">
        {p.done ? (
          <span className="text-[13px] font-semibold text-positive">Quitada</span>
        ) : (
          <>
            <div className="font-display font-semibold text-coral">{fmt(p.remainingAmount)}</div>
            <div className="text-[12px] text-muted">falta {p.remainingCount} {p.remainingCount === 1 ? "parcela" : "parcelas"}</div>
          </>
        )}
      </div>
      <ChevronRight size={18} className="text-muted shrink-0 hidden sm:block" aria-hidden="true" />
      <span className="sr-only">{shown != null ? `Parcela ${shown} de ${p.total}` : ""}</span>
    </button>
  );
}

export default function Parcelados({ purchases, month, onOpenMonth }) {
  const [method, setMethod] = useState("");
  const [showDone, setShowDone] = useState(false);
  /* O mês aberto manda: dezembro mostra as parcelas de dezembro em diante. */
  const today = month || monthKeyOf();
  const view = useMemo(() => buildInstallmentsView(purchases || [], { month: today, paymentMethod: method }), [purchases, today, method]);
  const peak = Math.max(0, ...view.projection.map((m) => m.total));

  return (
    <div>
      <PageHeader title="Parcelados" subtitle={`Parcelas de ${monthLabel(today).toLowerCase()} em diante`} />

      {purchases == null ? (
        <Panel>
          <Skeleton className="h-6 w-48 mb-4" />
          <Skeleton className="h-16 w-full mb-3" />
          <Skeleton className="h-16 w-full" />
        </Panel>
      ) : purchases.length === 0 ? (
        <Panel>
          <EmptyState
            icon={Layers}
            title="Nenhuma compra parcelada"
            text="Ao lançar um gasto em parcelas, ele aparece aqui com o quanto falta e quando termina."
          />
        </Panel>
      ) : (
        <>
          <div className="grid gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] mb-4">
            <Panel className="flex items-center gap-5">
              <IconBubble icon={CalendarClock} tone="coral" size="lg" />
              <div className="min-w-0">
                <SummaryLabel>Comprometido nos próximos meses</SummaryLabel>
                <BigAmount className="mt-1" tone="coral">{fmt(view.committed)}</BigAmount>
                <SummaryMeta>
                  {view.active.length} {view.active.length === 1 ? "compra em andamento" : "compras em andamento"}
                </SummaryMeta>
              </div>
            </Panel>
            <Panel>
              <PanelTitle>Parcelas por mês</PanelTitle>
              <div className="grid grid-cols-6 gap-2 items-end h-28 mt-2" role="list" aria-label="Soma das parcelas em aberto nos próximos 6 meses">
                {view.projection.map((m) => (
                  <div key={m.month} role="listitem" className="flex flex-col items-center gap-1 h-full justify-end" title={`${monthLabel(m.month)}: ${fmt(m.total)}`}>
                    <span className="text-[11px] text-muted whitespace-nowrap">{m.total > 0 ? fmt(m.total).replace(",00", "") : "—"}</span>
                    <div
                      className={`w-full rounded-md ${m.month === today ? "bg-forest" : "bg-champagne/70"}`}
                      style={{ height: `${peak > 0 ? Math.max(4, (m.total / peak) * 64) : 4}px` }}
                    />
                    <span className={`text-[12px] ${m.month === today ? "font-semibold text-ink" : "text-muted"}`}>{shortMonth(m.month)}</span>
                  </div>
                ))}
              </div>
            </Panel>
          </div>

          <Panel>
            <PanelTitle
              action={
                view.paymentMethods.length > 1 && (
                  <SelectMenu
                    icon={CreditCard}
                    label="Forma de pagamento"
                    value={method}
                    active={!!method}
                    onChange={setMethod}
                    align="right"
                    options={[{ value: "", label: "Todas as formas" }, ...view.paymentMethods.map((p) => ({ value: p, label: p }))]}
                  />
                )
              }
            >
              Em andamento
            </PanelTitle>
            {view.active.length === 0 ? (
              <p className="text-muted text-[15px] py-4">Nenhuma compra em andamento{method ? " nesta forma de pagamento" : ""}.</p>
            ) : (
              view.active.map((p) => <PurchaseRow key={p.group} p={p} onOpen={onOpenMonth} />)
            )}

            {view.done.length > 0 && (
              <div className="mt-4">
                <button
                  type="button"
                  onClick={() => setShowDone((v) => !v)}
                  className="flex items-center gap-2 text-[14px] font-semibold text-muted hover:text-ink"
                  aria-expanded={showDone}
                >
                  <ChevronDown size={16} className={`transition ${showDone ? "" : "-rotate-90"}`} aria-hidden="true" />
                  Quitadas ({view.done.length})
                </button>
                {showDone && view.done.map((p) => <PurchaseRow key={p.group} p={p} onOpen={onOpenMonth} />)}
              </div>
            )}
          </Panel>
        </>
      )}
    </div>
  );
}
