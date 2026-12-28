/* Configurações > Formas de pagamento: o cadastro da conta (criar, renomear,
   trocar o tipo e o final do cartão, arquivar e reativar). Renomear troca o
   nome em todos os gastos, saldos e fechamentos; arquivar só tira dos seletores. */
import { useState } from "react";
import { Archive, ChevronDown, Pencil, Plus, RotateCcw } from "lucide-react";
import { Button, Chip, IconAction, IconBubble, Panel } from "../ui/core.jsx";
import { TextInput } from "../ui/form.jsx";
import { paymentMethodMeta } from "../lib/catalog.jsx";

export const PAYMENT_KIND_LABELS = {
  card: "Cartão de crédito",
  pix: "Pix",
  debit: "Débito / boleto",
  cash: "Dinheiro",
  other: "Outra",
};

const selectCls =
  "h-11 rounded-xl border border-line bg-surface px-3 text-[14px] text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-champagne/60";

function KindSelect({ value, onChange, label }) {
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className={selectCls}>
      {Object.entries(PAYMENT_KIND_LABELS).map(([k, l]) => (
        <option key={k} value={k}>
          {l}
        </option>
      ))}
    </select>
  );
}

function EditRow({ item, onSave, onCancel }) {
  const [name, setName] = useState(item.name);
  const [kind, setKind] = useState(item.kind);
  const [digits, setDigits] = useState(item.lastDigits || "");
  const [closing, setClosing] = useState(item.closingDay ? String(item.closingDay) : "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      const day = kind === "card" && closing ? Number(closing) : null;
      await onSave({ name: name.trim(), kind, lastDigits: digits.trim() || null, closingDay: day });
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  return (
    <div className="py-3 border-t border-line first:border-t-0 grid gap-2">
      <div className="flex flex-wrap gap-2">
        <div className="flex-1 min-w-[180px]">
          <TextInput aria-label="Nome" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
        </div>
        <KindSelect value={kind} onChange={setKind} label="Tipo" />
        {kind === "card" && (
          <div className="w-24">
            <TextInput aria-label="Final do cartão" value={digits} onChange={(e) => setDigits(e.target.value.replace(/\D/g, "").slice(0, 4))} placeholder="Final" inputMode="numeric" />
          </div>
        )}
        {kind === "card" && (
          <div className="w-36">
            <TextInput aria-label="Dia do fechamento" value={closing} onChange={(e) => setClosing(e.target.value.replace(/\D/g, "").slice(0, 2))} placeholder="Dia do fechamento" inputMode="numeric" />
          </div>
        )}
      </div>
      {kind === "card" && <p className="text-[13px] text-muted">Com o dia do fechamento, o app do celular avisa 2 dias antes.</p>}
      {closing && (Number(closing) < 1 || Number(closing) > 31) && <p className="text-[13px] text-coral">Use um dia de 1 a 31.</p>}
      {name.trim() !== item.name && (
        <p className="text-[13px] text-muted">O nome novo passa para todos os gastos, saldos e fechamentos que usam “{item.name}”.</p>
      )}
      {error && <p className="text-[13px] text-coral">{error}</p>}
      <div className="flex gap-2">
        <Button size="sm" onClick={save} disabled={!name.trim() || busy || (closing && (Number(closing) < 1 || Number(closing) > 31))}>
          Salvar
        </Button>
        <Button size="sm" variant="secondary" onClick={onCancel}>
          Cancelar
        </Button>
      </div>
    </div>
  );
}

export default function PaymentMethodsPanel({ registry, onCreate, onUpdate }) {
  const [name, setName] = useState("");
  const [kind, setKind] = useState("card");
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(null);
  const [showArchived, setShowArchived] = useState(false);
  const active = registry.filter((r) => !r.archived);
  const archived = registry.filter((r) => r.archived);

  const add = async (e) => {
    e.preventDefault();
    if (!name.trim()) return;
    setError("");
    try {
      await onCreate({ name: name.trim(), kind });
      setName("");
    } catch (err) {
      setError(err.message);
    }
  };

  const row = (r) =>
    editing === r.id ? (
      <EditRow
        key={r.id}
        item={r}
        onCancel={() => setEditing(null)}
        onSave={async (changes) => {
          await onUpdate(r.id, changes);
          setEditing(null);
        }}
      />
    ) : (
      <div key={r.id} className="flex items-center gap-3 py-3 border-t border-line first:border-t-0">
        <IconBubble icon={paymentMethodMeta(r.name).icon} color={paymentMethodMeta(r.name).color} size="sm" />
        <div className="min-w-0 flex-1">
          <p className={"text-[15px] font-medium truncate " + (r.archived ? "text-muted" : "text-ink")}>{r.name}</p>
          <p className="text-[13px] text-muted">
            {PAYMENT_KIND_LABELS[r.kind] || PAYMENT_KIND_LABELS.other}
            {r.lastDigits ? ` · final ${r.lastDigits}` : ""}
            {r.closingDay ? ` · fecha dia ${r.closingDay}` : ""}
          </p>
        </div>
        {r.archived ? (
          <IconAction icon={RotateCcw} label={`Reativar ${r.name}`} onClick={() => onUpdate(r.id, { archived: false })} />
        ) : (
          <>
            <IconAction icon={Pencil} label={`Editar ${r.name}`} onClick={() => setEditing(r.id)} />
            <IconAction icon={Archive} label={`Arquivar ${r.name}`} onClick={() => onUpdate(r.id, { archived: true })} />
          </>
        )}
      </div>
    );

  return (
    <Panel>
      <h2 className="font-display font-semibold text-[22px] mb-1 text-heading">Formas de pagamento</h2>
      <p className="text-sm text-muted mb-4">
        Cadastre seus cartões e contas. Elas aparecem nos gastos, filtros e cartões de todos os meses. <Chip tone="neutral">Pix</Chip> já vem pronto.
      </p>
      {active.length === 0 ? (
        <p className="text-[15px] text-muted py-2">Nenhuma forma cadastrada ainda.</p>
      ) : (
        <div>{active.map(row)}</div>
      )}
      <form onSubmit={add} className="mt-4 flex flex-wrap gap-2">
        <div className="flex-1 min-w-[180px]">
          <TextInput
            aria-label="Nome da nova forma de pagamento"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Ex.: Cartão Inter"
            maxLength={60}
          />
        </div>
        <KindSelect value={kind} onChange={setKind} label="Tipo da nova forma" />
        <Button type="submit" icon={Plus} disabled={!name.trim()}>
          Adicionar
        </Button>
      </form>
      {error && <p className="mt-2 text-[13px] text-coral">{error}</p>}
      {archived.length > 0 && (
        <div className="mt-4 border-t border-line pt-3">
          <button
            type="button"
            onClick={() => setShowArchived((v) => !v)}
            aria-expanded={showArchived}
            className="flex items-center gap-2 text-[14px] text-muted hover:text-ink py-1"
          >
            <ChevronDown size={16} className={"transition-transform " + (showArchived ? "" : "-rotate-90")} /> Arquivadas ({archived.length})
          </button>
          {showArchived && <div className="mt-1">{archived.map(row)}</div>}
        </div>
      )}
    </Panel>
  );
}
