/* Mercado › Preços (fase 4): histórico por produto e loja, montado com os
   itens das notas fiscais salvas. Último preço, mais barato, mais caro e a
   variação desde a primeira compra registrada. */
import { useEffect, useState } from "react";
import { ChevronDown, TrendingDown, TrendingUp, Tags } from "lucide-react";
import { EmptyState, IconBubble, PageHeader, Panel, PanelTitle } from "../ui/core.jsx";
import { fmt, formatDateBR, monthLabel } from "../lib/format.js";
import { receiptsApi } from "../lib/receipts.js";
import { SearchField } from "./shared.jsx";

export default function Precos() {
  const [q, setQ] = useState("");
  const [products, setProducts] = useState(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(null);

  /* Busca no servidor com uma pequena espera: não faz uma chamada por tecla. */
  useEffect(() => {
    let alive = true;
    const t = setTimeout(async () => {
      setError("");
      try {
        const list = await receiptsApi.prices(q.trim());
        if (alive) setProducts(list);
      } catch (err) {
        if (alive) {
          setError(err.message);
          setProducts([]);
        }
      }
    }, 300);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [q]);

  return (
    <div>
      <PageHeader title="Preços" subtitle="Quanto você pagou em cada produto, por loja, ao longo do tempo" />
      <InflationPanel />
      <SearchField value={q} onChange={setQ} placeholder="Buscar produto (ex.: leite, arroz)" className="mb-4" />
      <Panel>
        <PanelTitle>Produtos</PanelTitle>
        {products === null ? (
          <p className="py-4 text-[15px] text-muted">Carregando…</p>
        ) : error ? (
          <p className="py-4 text-[15px] text-coral">{error}</p>
        ) : products.length === 0 ? (
          <EmptyState
            icon={Tags}
            title={q ? "Nenhum produto com esse nome" : "Ainda não há preços"}
            text="O histórico é montado com as notas fiscais que você salva em Notas fiscais."
          />
        ) : (
          products.map((p) => {
            const up = p.change != null && p.change > 0;
            const down = p.change != null && p.change < 0;
            return (
              <div key={p.key} className="border-t border-line first:border-t-0">
                <button type="button" onClick={() => setOpen(open === p.key ? null : p.key)} aria-expanded={open === p.key} className="w-full flex items-center gap-3 sm:gap-4 py-3.5 text-left">
                  <IconBubble icon={up ? TrendingUp : down ? TrendingDown : Tags} tone={up ? "coral" : "green"} />
                  <div className="min-w-0 flex-1">
                    <p className="text-[15px] sm:text-[16px] text-ink truncate">{p.name}</p>
                    <p className="text-[13px] text-muted truncate">
                      Último: {p.last.store} em {formatDateBR(p.last.date)} · {p.count} {p.count === 1 ? "compra" : "compras"}
                      {p.stores > 1 ? ` em ${p.stores} lojas` : ""}
                      {p.count > 1 ? ` · de ${fmt(p.min)} a ${fmt(p.max)}` : ""}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="font-display text-[17px] tabular-nums text-ink">{fmt(p.last.unitPrice)}<span className="text-[12px] text-muted"> /{p.unit}</span></p>
                    {p.change != null && (
                      <p className={"text-[13px] tabular-nums " + (up ? "text-coral" : down ? "text-positive" : "text-muted")}>
                        {p.change > 0 ? "+" : ""}{String(p.change).replace(".", ",")}%
                      </p>
                    )}
                  </div>
                  <ChevronDown size={18} className={"text-muted transition-transform " + (open === p.key ? "" : "-rotate-90")} />
                </button>
                {open === p.key && (
                  <div className="mb-3 ml-14 rounded-xl bg-surface-2 px-4 py-2">
                    {p.history.map((h, i) => (
                      <div key={i} className="flex items-center gap-3 py-1.5 text-[14px]">
                        <span className="w-24 text-muted tabular-nums">{formatDateBR(h.date)}</span>
                        <span className="flex-1 min-w-0 truncate text-ink">{h.store}</span>
                        <span className={"tabular-nums " + (h.unitPrice === p.min && p.count > 1 ? "text-positive font-semibold" : "text-ink")}>{fmt(h.unitPrice)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })
        )}
      </Panel>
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
