/* Raio-X do mercado (fase 5), na visão geral: quanto das notas fiscais do mês
   foi para mercado e farmácia, o peso disso nos gastos do mês, a comparação com
   o mês anterior e as lojas onde mais se gastou. Calculado no servidor a partir
   das notas salvas; some quando o mês não tem nota. */
import { useEffect, useState } from "react";
import { Pill, ShoppingCart } from "lucide-react";
import { Meter, Panel, PanelTitle } from "../ui/core.jsx";
import { fmt, monthLabel } from "../lib/format.js";
import { receiptsApi } from "../lib/receipts.js";

const pct = (n) => `${n > 0 ? "+" : ""}${String(n).replace(".", ",")}%`;

export default function RaioX({ month, totalGastos, version, onGo }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    setError("");
    receiptsApi.summary(month).then(
      (d) => alive && setData(d),
      (err) => alive && setError(err.message),
    );
    return () => {
      alive = false;
    };
  }, [month, version]);

  if (error) return <p className="mt-4 text-[14px] text-coral">Raio-X do mercado: {error}</p>;
  if (!data || data.month !== month || data.count === 0) return null;

  const share = totalGastos > 0 ? Math.round((data.total / totalGastos) * 1000) / 10 : null;
  const maxStore = data.byStore[0]?.total || 1;

  return (
    <Panel className="mt-4">
      <div className="flex items-start justify-between gap-3">
        <PanelTitle>Raio-X do mercado</PanelTitle>
        <button type="button" onClick={() => onGo("notas")} className="text-[13px] text-muted hover:text-ink">
          Ver notas
        </button>
      </div>
      <div className="flex items-baseline gap-3 flex-wrap">
        <p className="font-display text-[28px] tabular-nums text-ink">{fmt(data.total)}</p>
        <p className="text-[14px] text-muted">
          em {data.count} {data.count === 1 ? "nota" : "notas"}
          {share != null && ` · ${String(share).replace(".", ",")}% dos gastos do mês`}
        </p>
      </div>
      {data.change != null && (
        <p className="text-[14px] text-muted mt-1">
          <span className={data.change > 0 ? "text-coral" : data.change < 0 ? "text-positive" : ""}>{pct(data.change)}</span> em relação a{" "}
          {monthLabel(data.previous.month)} ({fmt(data.previous.total)})
        </p>
      )}

      <div className="mt-4 grid grid-cols-2 gap-3">
        {[
          ["mercado", "Mercado", ShoppingCart],
          ["farmacia", "Farmácia", Pill],
        ].map(([k, label, Icon]) => (
          <div key={k} className="rounded-xl bg-surface-2 px-4 py-3">
            <p className="flex items-center gap-1.5 text-[13px] text-muted">
              <Icon size={14} /> {label}
            </p>
            <p className="font-display text-[18px] tabular-nums text-ink">{fmt(data.byKind[k])}</p>
          </div>
        ))}
      </div>

      {data.byStore.length > 0 && (
        <div className="mt-4">
          <p className="text-[13px] text-muted mb-1">Onde você mais gastou</p>
          {data.byStore.slice(0, 5).map((s) => (
            <div key={s.store} className="py-1.5">
              <div className="flex items-center gap-3 text-[14px]">
                <span className="flex-1 min-w-0 truncate text-ink">{s.store}</span>
                <span className="text-muted">{s.count} {s.count === 1 ? "nota" : "notas"}</span>
                <span className="w-24 text-right tabular-nums text-ink">{fmt(s.total)}</span>
              </div>
              <Meter value={s.total} max={maxStore} className="mt-1" />
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
}
