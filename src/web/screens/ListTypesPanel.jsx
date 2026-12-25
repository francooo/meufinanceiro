/* Configurações > Tipos de lista: além de Mercado e Farmácia, os tipos que a
   pessoa cria ("Pet shop", "Construção"). Cada um vira um item em Mercado no
   menu, com listas, Modo Mercado e finalizar compra; a categoria escolhida
   aqui é a sugerida para o gasto ao finalizar. Arquivar tira do menu; as
   listas ficam e voltam ao reativar. Espelho de
   mobile/src/screens/ListTypesPanel.jsx. */
import { useState } from "react";
import { Archive, Check, ChevronDown, Pencil, Plus, RotateCcw } from "lucide-react";
import { Button, IconAction, IconBubble, Panel } from "../ui/core.jsx";
import { TextInput } from "../ui/form.jsx";
import { LIST_TYPE_COLORS, LIST_TYPE_ICONS, listTypeIconFor, reservedListTypeName } from "../lib/listTypes.jsx";
import { uid } from "../lib/format.js";

function ColorPicker({ value, onChange }) {
  return (
    <div role="radiogroup" aria-label="Cor" className="flex flex-wrap gap-2">
      {LIST_TYPE_COLORS.map((c) => (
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
      {LIST_TYPE_ICONS.map((n) => {
        const Icon = listTypeIconFor(n);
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

/* Criar (item null) e editar. O id do tipo novo nasce com o formulário e é
   reusado se o envio for repetido. */
function TypeForm({ item, categories, onSave, onCancel }) {
  const [newId, setNewId] = useState(() => uid());
  const [name, setName] = useState(item?.name || "");
  const [color, setColor] = useState(item?.color || LIST_TYPE_COLORS[4]);
  const [icon, setIcon] = useState(item?.icon || "Store");
  const [categoryId, setCategoryId] = useState(item?.categoryId || "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const trimmed = name.trim();
  const reserved = reservedListTypeName(trimmed);
  const save = async (e) => {
    e?.preventDefault();
    if (!trimmed || reserved || busy) return;
    setBusy(true);
    setError("");
    try {
      const data = { name: trimmed, color, icon, categoryId: categoryId || null };
      await onSave(item ? data : { id: newId, ...data });
      if (!item) {
        setName("");
        setCategoryId("");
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
        <IconBubble icon={listTypeIconFor(icon)} color={color} size="sm" />
        <div className="flex-1 min-w-[180px]">
          <TextInput
            aria-label={item ? "Nome" : "Nome do novo tipo de lista"}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Ex.: Pet shop, Construção, Papelaria"
            maxLength={40}
          />
        </div>
        <select
          aria-label="Categoria do gasto ao finalizar a compra"
          value={categoryId}
          onChange={(e) => setCategoryId(e.target.value)}
          className="h-11 min-w-[180px] rounded-xl border border-line bg-surface px-3.5 text-[15px] text-ink"
        >
          <option value="">Categoria: sem sugestão</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>Categoria: {c.name}</option>
          ))}
        </select>
      </div>
      <ColorPicker value={color} onChange={setColor} />
      <IconPicker value={icon} color={color} onChange={setIcon} />
      {reserved && <p className="text-[13px] text-coral">Mercado e Farmácia já existem. Escolha outro nome.</p>}
      {error && <p className="text-[13px] text-coral">{error}</p>}
      <div className="flex gap-2">
        <Button type="submit" size="sm" icon={item ? undefined : Plus} disabled={!trimmed || reserved || busy}>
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

/* `types` = tipos da própria conta (os de outro morador não entram); null
   enquanto as listas não chegaram. */
export default function ListTypesPanel({ types, categoryRegistry, onCreate, onUpdate }) {
  const [editing, setEditing] = useState(null);
  const [showArchived, setShowArchived] = useState(false);
  const [rowError, setRowError] = useState("");
  const active = (types || []).filter((t) => !t.archived);
  const archived = (types || []).filter((t) => t.archived);
  const categories = (categoryRegistry || []).filter((c) => c.scope === "expense" && !c.archived);

  const quick = async (id, changes) => {
    setRowError("");
    try {
      await onUpdate(id, changes);
    } catch (err) {
      setRowError(err.message);
    }
  };

  const row = (t) =>
    editing === t.id ? (
      <TypeForm
        key={t.id}
        item={t}
        categories={categories}
        onCancel={() => setEditing(null)}
        onSave={async (changes) => {
          await onUpdate(t.id, changes);
          setEditing(null);
        }}
      />
    ) : (
      <div key={t.id} className="flex items-center gap-3 py-3 border-t border-line first:border-t-0">
        <IconBubble icon={listTypeIconFor(t.icon)} color={t.archived ? "#64748B" : t.color} size="sm" />
        <div className="min-w-0 flex-1">
          <p className={"text-[15px] font-medium truncate " + (t.archived ? "text-muted" : "text-ink")}>{t.name}</p>
          {t.categoryId && (
            <p className="text-[13px] text-muted truncate">
              Gasto em {categories.find((c) => c.id === t.categoryId)?.name || "categoria arquivada"}
            </p>
          )}
        </div>
        {t.archived ? (
          <IconAction icon={RotateCcw} label={`Reativar ${t.name}`} onClick={() => quick(t.id, { archived: false })} />
        ) : (
          <>
            <IconAction icon={Pencil} label={`Editar ${t.name}`} onClick={() => setEditing(t.id)} />
            <IconAction icon={Archive} label={`Arquivar ${t.name}`} onClick={() => quick(t.id, { archived: true })} />
          </>
        )}
      </div>
    );

  return (
    <Panel>
      <h2 className="font-display font-semibold text-[22px] mb-1 text-heading">Tipos de lista</h2>
      <p className="text-sm text-muted mb-4">
        Além de Mercado e Farmácia. Cada tipo ganha a própria página em Mercado, com listas, Modo Mercado e finalizar compra. Só da sua conta; numa lista compartilhada, a casa vê o tipo junto.
      </p>
      {types == null ? (
        <p className="text-[15px] text-muted py-2">Carregando…</p>
      ) : active.length === 0 ? (
        <p className="text-[15px] text-muted py-1">Nenhum tipo criado ainda.</p>
      ) : (
        <div>{active.map(row)}</div>
      )}
      {rowError && <p className="mt-2 text-[13px] text-coral">{rowError}</p>}
      {types != null && <TypeForm categories={categories} onSave={onCreate} />}
      {archived.length > 0 && (
        <div className="mt-4 border-t border-line pt-3">
          <button
            type="button"
            onClick={() => setShowArchived((v) => !v)}
            aria-expanded={showArchived}
            className="flex items-center gap-2 text-[14px] text-muted hover:text-ink py-1"
          >
            <ChevronDown size={16} className={"transition-transform " + (showArchived ? "" : "-rotate-90")} /> Arquivados ({archived.length})
          </button>
          {showArchived && <div className="mt-1">{archived.map(row)}</div>}
        </div>
      )}
    </Panel>
  );
}
