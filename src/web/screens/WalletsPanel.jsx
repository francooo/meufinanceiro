/* Configurações > Carteiras: de onde sai (gasto) e para onde entra (ganho) o
   dinheiro que a Sobra acompanha. Criar, renomear, trocar cor e ícone,
   arquivar e reativar. Os lançamentos guardam o id da carteira: renomear não
   mexe em nenhum deles. Espelho de mobile/src/screens/WalletsPanel.jsx. */
import { useState } from "react";
import { Archive, Check, ChevronDown, Pencil, Plus, RotateCcw } from "lucide-react";
import { Button, IconAction, IconBubble, Panel } from "../ui/core.jsx";
import { TextInput } from "../ui/form.jsx";
import { WALLET_COLORS, WALLET_ICONS, walletIconFor } from "../lib/wallets.jsx";
import { uid } from "../lib/format.js";

function ColorPicker({ value, onChange }) {
  return (
    <div role="radiogroup" aria-label="Cor" className="flex flex-wrap gap-2">
      {WALLET_COLORS.map((c) => (
        <button
          key={c}
          type="button"
          role="radio"
          aria-checked={c === value}
          aria-label={`Cor ${c}`}
          onClick={() => onChange(c)}
          className={"h-8 w-8 rounded-full grid place-items-center " + (c === value ? "ring-2 ring-offset-2 ring-ink" : "")}
          style={{ backgroundColor: c }}
        >
          {c === value && <Check size={14} className="text-white" aria-hidden="true" />}
        </button>
      ))}
    </div>
  );
}

function IconPicker({ value, color, onChange }) {
  return (
    <div role="radiogroup" aria-label="Ícone" className="flex flex-wrap gap-1.5">
      {WALLET_ICONS.map((n) => {
        const Icon = walletIconFor(n);
        const on = n === value;
        return (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={`Ícone ${n}`}
            onClick={() => onChange(n)}
            className={"h-9 w-9 rounded-lg border grid place-items-center " + (on ? "border-champagne bg-tint-gold" : "border-line bg-surface hover:bg-tint-gold/40")}
          >
            <Icon size={18} style={{ color: on ? color : undefined }} className={on ? "" : "text-ink"} aria-hidden="true" />
          </button>
        );
      })}
    </div>
  );
}

/* Criar (item null) e editar. O id da carteira nova nasce com o formulário e
   é reusado se o envio for repetido. */
function WalletForm({ item, onSave, onCancel }) {
  const [newId, setNewId] = useState(() => uid());
  const [name, setName] = useState(item?.name || "");
  const [color, setColor] = useState(item?.color || WALLET_COLORS[1]);
  const [icon, setIcon] = useState(item?.icon || "Wallet");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async (e) => {
    e?.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      await onSave(item ? { name: name.trim(), color, icon } : { id: newId, name: name.trim(), color, icon });
      if (!item) {
        setName("");
        setNewId(uid());
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={save} className={"grid gap-3 " + (item ? "py-3 border-t border-line first:border-t-0" : "mt-4")}>
      <div className="flex flex-wrap gap-2 items-center">
        <IconBubble icon={walletIconFor(icon)} color={color} size="sm" />
        <div className="flex-1 min-w-[180px]">
          <TextInput
            aria-label={item ? "Nome" : "Nome da nova carteira"}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Ex.: Freela, Conta conjunta"
            maxLength={40}
          />
        </div>
      </div>
      <ColorPicker value={color} onChange={setColor} />
      <IconPicker value={icon} color={color} onChange={setIcon} />
      {error && <p className="text-[13px] text-coral">{error}</p>}
      <div className="flex gap-2">
        <Button type="submit" size="sm" icon={item ? undefined : Plus} disabled={!name.trim() || busy}>
          {item ? "Salvar" : "Adicionar"}
        </Button>
        {item && (
          <Button size="sm" variant="secondary" onClick={onCancel}>
            Cancelar
          </Button>
        )}
      </div>
    </form>
  );
}

export default function WalletsPanel({ wallets, onCreate, onUpdate }) {
  const [editing, setEditing] = useState(null);
  const [showArchived, setShowArchived] = useState(false);
  const [rowError, setRowError] = useState("");
  const active = (wallets || []).filter((w) => !w.archived);
  const archived = (wallets || []).filter((w) => w.archived);

  const quick = async (id, changes) => {
    setRowError("");
    try {
      await onUpdate(id, changes);
    } catch (err) {
      setRowError(err.message);
    }
  };

  const row = (w) =>
    editing === w.id ? (
      <WalletForm
        key={w.id}
        item={w}
        onCancel={() => setEditing(null)}
        onSave={async (changes) => {
          await onUpdate(w.id, changes);
          setEditing(null);
        }}
      />
    ) : (
      <div key={w.id} className="flex items-center gap-3 py-3 border-t border-line first:border-t-0">
        <IconBubble icon={walletIconFor(w.icon)} color={w.archived ? "#64748B" : w.color} size="sm" />
        <p className={"min-w-0 flex-1 text-[15px] font-medium truncate " + (w.archived ? "text-muted" : "text-ink")}>{w.name}</p>
        {w.archived ? (
          <IconAction icon={RotateCcw} label={`Reativar ${w.name}`} onClick={() => quick(w.id, { archived: false })} />
        ) : (
          <>
            <IconAction icon={Pencil} label={`Editar ${w.name}`} onClick={() => setEditing(w.id)} />
            {/* A última ativa fica: a Sobra precisa de uma carteira. */}
            {active.length > 1 && <IconAction icon={Archive} label={`Arquivar ${w.name}`} onClick={() => quick(w.id, { archived: true })} />}
          </>
        )}
      </div>
    );

  return (
    <Panel>
      <h2 className="font-display font-semibold text-[22px] mb-1 text-heading">Carteiras</h2>
      <p className="text-sm text-muted mb-4">
        De onde sai e para onde entra o dinheiro que a Sobra do mês acompanha. Só da sua conta. Arquivar tira dos seletores e da Sobra; os lançamentos antigos continuam marcados.
      </p>
      {wallets == null ? <p className="text-[15px] text-muted py-2">Carregando…</p> : <div>{active.map(row)}</div>}
      {rowError && <p className="mt-2 text-[13px] text-coral">{rowError}</p>}
      {wallets != null && <WalletForm onSave={onCreate} />}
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
