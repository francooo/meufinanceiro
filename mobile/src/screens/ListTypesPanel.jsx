/* Configuracoes › Tipos de lista: alem de Mercado e Farmacia, os tipos que a
   pessoa cria ("Pet shop", "Construcao"). Cada um vira uma aba em Mais, com
   listas, Modo Mercado e finalizar compra; a categoria escolhida aqui e a
   sugerida para o gasto ao finalizar. Arquivar tira a aba; as listas ficam e
   voltam ao reativar. Espelho de src/web/screens/ListTypesPanel.jsx. */
import { useState } from "react";
import { Text, View } from "react-native";
import { Archive, Check, ChevronDown, ChevronRight, Pencil, Plus, RotateCcw, Tag } from "lucide-react-native";
import { Touchable } from "../ui/Touchable";
import { Button, IconButton, Panel, SectionTitle, Skeleton } from "../ui/kit";
import { Field, SelectField, TextField } from "../ui/fields";
import { Sheet } from "../ui/Sheet";
import { LIST_TYPE_COLORS, LIST_TYPE_ICONS, reservedListTypeName } from "../core/listTypes";
import { iconFor, STROKE } from "../ui/icons";
import { uid } from "../core/uid";
import { useTheme } from "../ui/theme";

const NO_CATEGORY = "Sem sugestão";

function TypeBadge({ color, icon, muted }) {
  const Icon = iconFor(icon);
  return (
    <View className="h-9 w-9 rounded-full items-center justify-center" style={{ backgroundColor: (muted ? "#64748B" : color) + "22" }}>
      <Icon size={18} color={muted ? "#64748B" : color} strokeWidth={STROKE} />
    </View>
  );
}

/* Uma folha para criar (item null) e editar. O id do tipo novo nasce ao abrir
   a folha e e reusado se o envio for repetido. */
function TypeSheet({ item, categories, onClose, onSave }) {
  const { colors } = useTheme();
  const [newId] = useState(() => uid());
  const [name, setName] = useState(item?.name || "");
  const [color, setColor] = useState(item?.color || LIST_TYPE_COLORS[4]);
  const [icon, setIcon] = useState(item?.icon || "Store");
  const [categoryId, setCategoryId] = useState(item ? item.categoryId || null : null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const trimmed = name.trim();
  const reserved = reservedListTypeName(trimmed);
  const categoryName = categories.find((c) => c.id === categoryId)?.name || NO_CATEGORY;

  const save = async () => {
    if (!trimmed || reserved || busy) return;
    setBusy(true);
    setError("");
    try {
      const data = { name: trimmed, color, icon, categoryId };
      await onSave(item ? data : { id: newId, ...data });
      onClose();
    } catch (err) {
      setError(err?.message === "unauthorized" ? "Sua sessão expirou." : err?.message || "Não foi possível salvar.");
      setBusy(false);
    }
  };

  return (
    <Sheet
      visible
      title={item ? "Editar tipo de lista" : "Novo tipo de lista"}
      subtitle={item ? undefined : "Ex.: Pet shop, Construção, Papelaria."}
      onClose={busy ? () => {} : onClose}
      onSave={save}
      canSave={!!trimmed && !reserved && !busy}
      saveLabel={busy ? "Salvando…" : item ? "Salvar alterações" : "Adicionar"}
    >
      <Field label="Nome" error={reserved ? "Mercado e Farmácia já existem." : error || undefined}>
        <TextField value={name} onChangeText={setName} placeholder="Ex.: Pet shop" maxLength={40} autoFocus={!item} />
      </Field>
      <Field label="Categoria do gasto" optional hint="Sugerida ao finalizar a compra. Dá para trocar na hora.">
        <SelectField
          value={categoryName}
          options={[NO_CATEGORY, ...categories.map((c) => c.name)]}
          onSelect={(n) => setCategoryId(categories.find((c) => c.name === n)?.id || null)}
          title="Categoria do gasto"
          icon={Tag}
        />
      </Field>
      <Field label="Cor">
        <View className="flex-row flex-wrap gap-2.5">
          {LIST_TYPE_COLORS.map((c) => (
            <Touchable key={c} onPress={() => setColor(c)} accessibilityLabel={`Cor ${c}`} accessibilityState={{ selected: c === color }} variant="icon">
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
          {LIST_TYPE_ICONS.map((n) => {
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

/* `types` = tipos da propria conta (os de outro morador nao entram aqui);
   null enquanto as listas nao chegaram. */
export default function ListTypesPanel({ types, categoryRegistry, error, onRetry, onCreate, onUpdate }) {
  const { colors } = useTheme();
  const [sheet, setSheet] = useState(null); // { item } | null
  const [showArchived, setShowArchived] = useState(false);
  const [rowError, setRowError] = useState("");
  const active = (types || []).filter((t) => !t.archived);
  const archived = (types || []).filter((t) => t.archived);
  const categories = (categoryRegistry || []).filter((c) => c.scope === "expense" && !c.archived);

  const quickUpdate = async (id, changes) => {
    setRowError("");
    try {
      await onUpdate(id, changes);
    } catch (err) {
      if (err?.message !== "unauthorized") setRowError(err?.message || "Não foi possível atualizar o tipo de lista.");
    }
  };

  const row = (t, i) => (
    <View key={t.id} className={"flex-row items-center gap-3 py-3 " + (i > 0 ? "border-t border-line" : "")}>
      <TypeBadge color={t.color} icon={t.icon} muted={t.archived} />
      <View className="flex-1 min-w-0">
        <Text className={"font-brand-medium text-[15px] " + (t.archived ? "text-muted" : "text-ink")} numberOfLines={1}>
          {t.name}
        </Text>
        {t.categoryId ? (
          <Text className="font-brand text-[12px] text-muted" numberOfLines={1}>
            Gasto em {categories.find((c) => c.id === t.categoryId)?.name || "categoria arquivada"}
          </Text>
        ) : null}
      </View>
      {t.archived ? (
        <IconButton icon={RotateCcw} label={`Reativar ${t.name}`} onPress={() => quickUpdate(t.id, { archived: false })} />
      ) : (
        <>
          <IconButton icon={Pencil} label={`Editar ${t.name}`} onPress={() => setSheet({ item: t })} />
          <IconButton icon={Archive} label={`Arquivar ${t.name}`} onPress={() => quickUpdate(t.id, { archived: true })} />
        </>
      )}
    </View>
  );

  return (
    <Panel>
      <SectionTitle>Tipos de lista</SectionTitle>
      <Text className="font-brand text-[13px] text-muted leading-5 mb-3">
        Além de Mercado e Farmácia. Cada tipo vira uma aba em Mais, com listas, Modo Mercado e finalizar compra. Só da sua conta; numa lista compartilhada, a casa vê o tipo junto.
      </Text>

      {error ? (
        <View className="gap-2 py-2">
          <Text className="font-brand text-[14px] text-coral">{error}</Text>
          <Touchable variant="icon" onPress={onRetry} className="self-start py-1">
            <Text className="font-brand-semibold text-[13px] text-positive">Tentar novamente</Text>
          </Touchable>
        </View>
      ) : types == null ? (
        <View className="gap-2 py-2">
          <Skeleton height={40} />
        </View>
      ) : active.length === 0 ? (
        <Text className="font-brand text-[14px] text-muted py-1">Nenhum tipo criado ainda.</Text>
      ) : (
        <View>{active.map(row)}</View>
      )}

      {rowError ? <Text className="font-brand text-[13px] text-coral mt-2">{rowError}</Text> : null}

      <View className="mt-3">
        <Button label="Adicionar tipo de lista" icon={Plus} variant="secondary" onPress={() => setSheet({ item: null })} disabled={types == null} />
      </View>

      {archived.length > 0 ? (
        <View className="mt-3 border-t border-line pt-2">
          <Touchable variant="icon" onPress={() => setShowArchived((v) => !v)} accessibilityState={{ expanded: showArchived }} className="flex-row items-center gap-1.5 self-start py-1">
            {showArchived ? <ChevronDown size={16} color={colors.muted} strokeWidth={STROKE} /> : <ChevronRight size={16} color={colors.muted} strokeWidth={STROKE} />}
            <Text className="font-brand-medium text-[13px] text-muted">Arquivados ({archived.length})</Text>
          </Touchable>
          {showArchived ? archived.map(row) : null}
        </View>
      ) : null}

      {sheet ? (
        <TypeSheet
          item={sheet.item}
          categories={categories}
          onClose={() => setSheet(null)}
          onSave={(data) => (sheet.item ? onUpdate(sheet.item.id, data) : onCreate(data))}
        />
      ) : null}
    </Panel>
  );
}
