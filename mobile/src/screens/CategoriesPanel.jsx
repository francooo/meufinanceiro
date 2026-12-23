/* Configuracoes › Categorias: o cadastro da conta, para gastos e para dividas
   (Serasa). Criar, renomear, trocar cor e icone, arquivar e reativar. Renomear
   troca o nome em todos os gastos (ou dividas) da conta; arquivar so tira dos
   seletores. Espelho de src/web/screens/CategoriesPanel.jsx. */
import { useState } from "react";
import { Text, View } from "react-native";
import { Archive, Check, ChevronDown, ChevronRight, Pencil, Plus, RotateCcw } from "lucide-react-native";
import { Touchable } from "../ui/Touchable";
import { Button, IconButton, Panel, SectionTitle, Skeleton } from "../ui/kit";
import { Field, SegmentedField, TextField } from "../ui/fields";
import { Sheet } from "../ui/Sheet";
import { CATEGORY_COLORS, CATEGORY_ICONS } from "../core/catalog";
import { iconFor, STROKE } from "../ui/icons";
import { uid } from "../core/uid";
import { useTheme } from "../ui/theme";

const SCOPES = [
  { value: "expense", label: "Gastos" },
  { value: "debt", label: "Dívidas" },
];

function CategoryBadge({ color, icon, muted }) {
  const Icon = iconFor(icon);
  return (
    <View className="h-9 w-9 rounded-full items-center justify-center" style={{ backgroundColor: (muted ? "#64748B" : color) + "22" }}>
      <Icon size={18} color={muted ? "#64748B" : color} strokeWidth={STROKE} />
    </View>
  );
}

/* Uma folha para adicionar (item null) e para editar. O id da categoria nova e
   gerado ao abrir a folha e reusado se o envio for repetido. */
function CategorySheet({ item, scope, onClose, onSave }) {
  const { colors } = useTheme();
  const [newId] = useState(() => uid());
  const [name, setName] = useState(item?.name || "");
  const [color, setColor] = useState(item?.color || CATEGORY_COLORS[0]);
  const [icon, setIcon] = useState(item?.icon || "Tag");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const trimmed = name.trim();
  const renamed = !!item && trimmed !== "" && trimmed !== item.name;
  const isDebt = (item?.scope || scope) === "debt";

  const save = async () => {
    if (!trimmed || busy) return;
    setBusy(true);
    setError("");
    try {
      await onSave(item ? { name: trimmed, color, icon } : { id: newId, scope, name: trimmed, color, icon });
      onClose();
    } catch (err) {
      setError(err?.message === "unauthorized" ? "Sua sessão expirou." : err?.message || "Não foi possível salvar.");
      setBusy(false);
    }
  };

  return (
    <Sheet
      visible
      title={item ? "Editar categoria" : isDebt ? "Novo tipo de dívida" : "Nova categoria"}
      onClose={busy ? () => {} : onClose}
      onSave={save}
      canSave={!!trimmed && !busy}
      saveLabel={busy ? "Salvando…" : item ? "Salvar alterações" : "Adicionar"}
    >
      <Field label="Nome" error={error || undefined}>
        <TextField value={name} onChangeText={setName} placeholder={isDebt ? "Ex.: Crediário" : "Ex.: Pet"} maxLength={60} autoFocus={!item} />
      </Field>
      {renamed ? (
        <Text className="font-brand text-[13px] text-muted leading-5 -mt-2">
          O nome novo passa para {isDebt ? "todas as dívidas" : "todos os gastos"} que usam “{item.name}”, em todos os meses.
        </Text>
      ) : null}
      <Field label="Cor">
        <View className="flex-row flex-wrap gap-2.5">
          {CATEGORY_COLORS.map((c) => (
            <Touchable
              key={c}
              onPress={() => setColor(c)}
              accessibilityLabel={`Cor ${c}`}
              accessibilityState={{ selected: c === color }}
              variant="icon"
            >
              {/* A cor vai numa View: no Touchable o NativeWind substitui o style. */}
              <View
                className="h-9 w-9 rounded-full items-center justify-center"
                style={{ backgroundColor: c, borderWidth: c === color ? 3 : 0, borderColor: colors.ink }}
              >
                {c === color ? <Check size={16} color="#FFFFFF" strokeWidth={2.4} /> : null}
              </View>
            </Touchable>
          ))}
        </View>
      </Field>
      <Field label="Ícone">
        <View className="flex-row flex-wrap gap-2">
          {CATEGORY_ICONS.map((n) => {
            const Icon = iconFor(n);
            const on = n === icon;
            return (
              <Touchable
                key={n}
                onPress={() => setIcon(n)}
                accessibilityLabel={`Ícone ${n}`}
                accessibilityState={{ selected: on }}
                className={"h-11 w-11 rounded-[12px] items-center justify-center border " + (on ? "border-champagne bg-tint-gold" : "border-line bg-surface")}
              >
                <Icon size={20} color={on ? color : colors.ink} strokeWidth={STROKE} />
              </Touchable>
            );
          })}
        </View>
      </Field>
    </Sheet>
  );
}

export default function CategoriesPanel({ registry, error, onRetry, onCreate, onUpdate }) {
  const { colors } = useTheme();
  const [scope, setScope] = useState("expense");
  const [sheet, setSheet] = useState(null); // { item } | null
  const [showArchived, setShowArchived] = useState(false);
  const [rowError, setRowError] = useState("");
  const list = (registry || []).filter((r) => r.scope === scope);
  const active = list.filter((r) => !r.archived);
  const archived = list.filter((r) => r.archived);

  const quickUpdate = async (id, changes) => {
    setRowError("");
    try {
      await onUpdate(id, changes);
    } catch (err) {
      if (err?.message !== "unauthorized") setRowError(err?.message || "Não foi possível atualizar a categoria.");
    }
  };

  const row = (r, i) => (
    <View key={r.id} className={"flex-row items-center gap-3 py-3 " + (i > 0 ? "border-t border-line" : "")}>
      <CategoryBadge color={r.color} icon={r.icon} muted={r.archived} />
      <View className="flex-1 min-w-0">
        <Text className={"font-brand-medium text-[15px] " + (r.archived ? "text-muted" : "text-ink")} numberOfLines={1}>
          {r.name}
        </Text>
        {r.role === "cards" ? <Text className="font-brand text-[12px] text-muted">Agrupa os gastos por cartão</Text> : null}
      </View>
      {r.archived ? (
        <IconButton icon={RotateCcw} label={`Reativar ${r.name}`} onPress={() => quickUpdate(r.id, { archived: false })} />
      ) : (
        <>
          <IconButton icon={Pencil} label={`Editar ${r.name}`} onPress={() => setSheet({ item: r })} />
          <IconButton icon={Archive} label={`Arquivar ${r.name}`} onPress={() => quickUpdate(r.id, { archived: true })} />
        </>
      )}
    </View>
  );

  return (
    <Panel>
      <SectionTitle>Categorias</SectionTitle>
      <Text className="font-brand text-[13px] text-muted leading-5 mb-3">
        As suas categorias, só da sua conta. Arquivar tira dos seletores; os lançamentos antigos continuam com o nome.
      </Text>
      <View className="mb-2">
        <SegmentedField value={scope} options={SCOPES} onSelect={(v) => { setScope(v); setShowArchived(false); setRowError(""); }} />
      </View>

      {error ? (
        <View className="gap-2 py-2">
          <Text className="font-brand text-[14px] text-coral">{error}</Text>
          <Touchable variant="icon" onPress={onRetry} className="self-start py-1">
            <Text className="font-brand-semibold text-[13px] text-positive">Tentar novamente</Text>
          </Touchable>
        </View>
      ) : registry == null ? (
        <View className="gap-2 py-2">
          <Skeleton height={40} />
          <Skeleton height={40} />
        </View>
      ) : active.length === 0 ? (
        <Text className="font-brand text-[14px] text-muted py-2">Nenhuma categoria ativa.</Text>
      ) : (
        <View>{active.map(row)}</View>
      )}

      {rowError ? <Text className="font-brand text-[13px] text-coral mt-2">{rowError}</Text> : null}

      <View className="mt-3">
        <Button
          label={scope === "debt" ? "Adicionar tipo de dívida" : "Adicionar categoria"}
          icon={Plus}
          variant="secondary"
          onPress={() => setSheet({ item: null })}
          disabled={registry == null}
        />
      </View>

      {archived.length > 0 ? (
        <View className="mt-3 border-t border-line pt-2">
          <Touchable variant="icon" onPress={() => setShowArchived((v) => !v)} accessibilityState={{ expanded: showArchived }} className="flex-row items-center gap-1.5 self-start py-1">
            {showArchived ? <ChevronDown size={16} color={colors.muted} strokeWidth={STROKE} /> : <ChevronRight size={16} color={colors.muted} strokeWidth={STROKE} />}
            <Text className="font-brand-medium text-[13px] text-muted">Arquivadas ({archived.length})</Text>
          </Touchable>
          {showArchived ? archived.map(row) : null}
        </View>
      ) : null}

      {sheet ? (
        <CategorySheet
          item={sheet.item}
          scope={scope}
          onClose={() => setSheet(null)}
          onSave={(data) => (sheet.item ? onUpdate(sheet.item.id, data) : onCreate(data))}
        />
      ) : null}
    </Panel>
  );
}
