/* Configurações > Categorias: o cadastro da conta, para gastos e para dívidas
   (Serasa). Criar, renomear, trocar cor e ícone, arquivar e reativar. Renomear
   troca o nome em todos os gastos (ou dívidas) da conta; arquivar só tira dos
   seletores. Espelho de mobile/src/screens/CategoriesPanel.jsx. */
import { useState } from "react";
import { Archive, Check, ChevronDown, Pencil, Plus, RotateCcw } from "lucide-react";
import { Button, IconAction, IconBubble, Panel } from "../ui/core.jsx";
import { TextInput } from "../ui/form.jsx";
import { CATEGORY_COLORS, CATEGORY_ICONS, iconFor } from "../lib/catalog.jsx";
import { uid } from "../lib/format.js";

const SCOPES = [
  ["expense", "Gastos"],
  ["debt", "Dívidas"],
];

function ColorPicker({ value, onChange }) {
  return (
    <div role="radiogroup" aria-label="Cor" className="flex flex-wrap gap-2">
      {CATEGORY_COLORS.map((c) => (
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
      {CATEGORY_ICONS.map((n) => {
        const Icon = iconFor(n);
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

/* Formulário de criar (item null) e de editar. O id da categoria nova nasce
   com o formulário e é reusado se o envio for repetido. */
function CategoryForm({ item, scope, onSave, onCancel }) {
  const [newId, setNewId] = useState(() => uid());
  const [name, setName] = useState(item?.name || "");
  const [color, setColor] = useState(item?.color || CATEGORY_COLORS[0]);
  const [icon, setIcon] = useState(item?.icon || "Tag");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const isDebt = (item?.scope || scope) === "debt";
  const save = async (e) => {
    e?.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      await onSave(item ? { name: name.trim(), color, icon } : { id: newId, scope, name: name.trim(), color, icon });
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
        <IconBubble icon={iconFor(icon)} color={color} size="sm" />
        <div className="flex-1 min-w-[180px]">
          <TextInput
            aria-label={item ? "Nome" : isDebt ? "Nome do novo tipo de dívida" : "Nome da nova categoria"}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={isDebt ? "Ex.: Crediário" : "Ex.: Pet"}
            maxLength={60}
          />
        </div>
      </div>
      <ColorPicker value={color} onChange={setColor} />
      <IconPicker value={icon} color={color} onChange={setIcon} />
      {item && name.trim() && name.trim() !== item.name && (
        <p className="text-[13px] text-muted">
          O nome novo passa para {isDebt ? "todas as dívidas" : "todos os gastos"} que usam “{item.name}”, em todos os meses.
        </p>
      )}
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

export default function CategoriesPanel({ registry, onCreate, onUpdate }) {
  const [scope, setScope] = useState("expense");
  const [editing, setEditing] = useState(null);
  const [showArchived, setShowArchived] = useState(false);
  const [rowError, setRowError] = useState("");
  const list = (registry || []).filter((r) => r.scope === scope);
  const active = list.filter((r) => !r.archived);
  const archived = list.filter((r) => r.archived);

  const quick = async (id, changes) => {
    setRowError("");
    try {
      await onUpdate(id, changes);
    } catch (err) {
      setRowError(err.message);
    }
  };

  const row = (r) =>
    editing === r.id ? (
      <CategoryForm
        key={r.id}
        item={r}
        scope={scope}
        onCancel={() => setEditing(null)}
        onSave={async (changes) => {
          await onUpdate(r.id, changes);
          setEditing(null);
        }}
      />
    ) : (
      <div key={r.id} className="flex items-center gap-3 py-3 border-t border-line first:border-t-0">
        <IconBubble icon={iconFor(r.icon)} color={r.archived ? "#64748B" : r.color} size="sm" />
        <div className="min-w-0 flex-1">
          <p className={"text-[15px] font-medium truncate " + (r.archived ? "text-muted" : "text-ink")}>{r.name}</p>
          {r.role === "cards" && <p className="text-[13px] text-muted">Agrupa os gastos por cartão</p>}
        </div>
        {r.archived ? (
          <IconAction icon={RotateCcw} label={`Reativar ${r.name}`} onClick={() => quick(r.id, { archived: false })} />
        ) : (
          <>
            <IconAction icon={Pencil} label={`Editar ${r.name}`} onClick={() => setEditing(r.id)} />
            <IconAction icon={Archive} label={`Arquivar ${r.name}`} onClick={() => quick(r.id, { archived: true })} />
          </>
        )}
      </div>
    );

  return (
    <Panel>
      <h2 className="font-display font-semibold text-[22px] mb-1 text-heading">Categorias</h2>
      <p className="text-sm text-muted mb-4">
        As suas categorias, só da sua conta. Arquivar tira dos seletores; os lançamentos antigos continuam com o nome.
      </p>
      <div role="tablist" aria-label="Tipo de categoria" className="flex gap-2 mb-2">
        {SCOPES.map(([v, label]) => (
          <button
            key={v}
            type="button"
            role="tab"
            aria-selected={scope === v}
            onClick={() => {
              setScope(v);
              setEditing(null);
              setShowArchived(false);
              setRowError("");
            }}
            className={"h-10 flex-1 rounded-lg border text-[14px] " + (scope === v ? "bg-tint-gold border-champagne text-gold font-semibold" : "bg-surface border-line text-ink")}
          >
            {label}
          </button>
        ))}
      </div>
      {registry == null ? (
        <p className="text-[15px] text-muted py-2">Carregando…</p>
      ) : active.length === 0 ? (
        <p className="text-[15px] text-muted py-2">Nenhuma categoria ativa.</p>
      ) : (
        <div>{active.map(row)}</div>
      )}
      {rowError && <p className="mt-2 text-[13px] text-coral">{rowError}</p>}
      {registry != null && <CategoryForm key={scope} scope={scope} onSave={onCreate} />}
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
