/* Configuracoes › Carteiras: de onde sai (gasto) e para onde entra (ganho) o
   dinheiro que a Sobra acompanha. Criar, renomear, trocar cor e icone,
   arquivar e reativar. Os lancamentos guardam o id da carteira: renomear nao
   mexe em nenhum deles; arquivar tira dos seletores e da Sobra. Espelho de
   src/web/screens/WalletsPanel.jsx. */
import { useState } from "react";
import { Text, View } from "react-native";
import { Archive, Check, ChevronDown, ChevronRight, Pencil, Plus, RotateCcw } from "lucide-react-native";
import { Touchable } from "../ui/Touchable";
import { Button, IconButton, Panel, SectionTitle, Skeleton } from "../ui/kit";
import { Field, TextField } from "../ui/fields";
import { Sheet } from "../ui/Sheet";
import { WALLET_COLORS, WALLET_ICONS } from "../core/wallets";
import { iconFor, STROKE } from "../ui/icons";
import { uid } from "../core/uid";
import { useTheme } from "../ui/theme";

function WalletBadge({ color, icon, muted }) {
  const Icon = iconFor(icon);
  return (
    <View className="h-9 w-9 rounded-full items-center justify-center" style={{ backgroundColor: (muted ? "#64748B" : color) + "22" }}>
      <Icon size={18} color={muted ? "#64748B" : color} strokeWidth={STROKE} />
    </View>
  );
}

/* Uma folha para adicionar (item null) e editar. O id da carteira nova nasce
   ao abrir a folha e e reusado se o envio for repetido. */
function WalletSheet({ item, onClose, onSave }) {
  const { colors } = useTheme();
  const [newId] = useState(() => uid());
  const [name, setName] = useState(item?.name || "");
  const [color, setColor] = useState(item?.color || WALLET_COLORS[1]);
  const [icon, setIcon] = useState(item?.icon || "Wallet");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const trimmed = name.trim();

  const save = async () => {
    if (!trimmed || busy) return;
    setBusy(true);
    setError("");
    try {
      await onSave(item ? { name: trimmed, color, icon } : { id: newId, name: trimmed, color, icon });
      onClose();
    } catch (err) {
      setError(err?.message === "unauthorized" ? "Sua sessão expirou." : err?.message || "Não foi possível salvar.");
      setBusy(false);
    }
  };

  return (
    <Sheet
      visible
      title={item ? "Editar carteira" : "Nova carteira"}
      subtitle={item ? undefined : "Ex.: Freela, Conta conjunta, Poupança."}
      onClose={busy ? () => {} : onClose}
      onSave={save}
      canSave={!!trimmed && !busy}
      saveLabel={busy ? "Salvando…" : item ? "Salvar alterações" : "Adicionar"}
    >
      <Field label="Nome" error={error || undefined}>
        <TextField value={name} onChangeText={setName} placeholder="Ex.: Freela" maxLength={40} autoFocus={!item} />
      </Field>
      <Field label="Cor">
        <View className="flex-row flex-wrap gap-2.5">
          {WALLET_COLORS.map((c) => (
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
          {WALLET_ICONS.map((n) => {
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

export default function WalletsPanel({ wallets, error, onRetry, onCreate, onUpdate }) {
  const { colors } = useTheme();
  const [sheet, setSheet] = useState(null); // { item } | null
  const [showArchived, setShowArchived] = useState(false);
  const [rowError, setRowError] = useState("");
  const active = (wallets || []).filter((w) => !w.archived);
  const archived = (wallets || []).filter((w) => w.archived);

  const quickUpdate = async (id, changes) => {
    setRowError("");
    try {
      await onUpdate(id, changes);
    } catch (err) {
      if (err?.message !== "unauthorized") setRowError(err?.message || "Não foi possível atualizar a carteira.");
    }
  };

  const row = (w, i) => (
    <View key={w.id} className={"flex-row items-center gap-3 py-3 " + (i > 0 ? "border-t border-line" : "")}>
      <WalletBadge color={w.color} icon={w.icon} muted={w.archived} />
      <Text className={"flex-1 min-w-0 font-brand-medium text-[15px] " + (w.archived ? "text-muted" : "text-ink")} numberOfLines={1}>
        {w.name}
      </Text>
      {w.archived ? (
        <IconButton icon={RotateCcw} label={`Reativar ${w.name}`} onPress={() => quickUpdate(w.id, { archived: false })} />
      ) : (
        <>
          <IconButton icon={Pencil} label={`Editar ${w.name}`} onPress={() => setSheet({ item: w })} />
          {/* A ultima ativa fica: a Sobra precisa de uma carteira. */}
          {active.length > 1 ? <IconButton icon={Archive} label={`Arquivar ${w.name}`} onPress={() => quickUpdate(w.id, { archived: true })} /> : null}
        </>
      )}
    </View>
  );

  return (
    <Panel>
      <SectionTitle>Carteiras</SectionTitle>
      <Text className="font-brand text-[13px] text-muted leading-5 mb-3">
        De onde sai e para onde entra o dinheiro que a Sobra do mês acompanha. Só da sua conta. Arquivar tira dos seletores e da Sobra; os lançamentos antigos continuam marcados.
      </Text>

      {error ? (
        <View className="gap-2 py-2">
          <Text className="font-brand text-[14px] text-coral">{error}</Text>
          <Touchable variant="icon" onPress={onRetry} className="self-start py-1">
            <Text className="font-brand-semibold text-[13px] text-positive">Tentar novamente</Text>
          </Touchable>
        </View>
      ) : wallets == null ? (
        <View className="gap-2 py-2">
          <Skeleton height={40} />
          <Skeleton height={40} />
        </View>
      ) : (
        <View>{active.map(row)}</View>
      )}

      {rowError ? <Text className="font-brand text-[13px] text-coral mt-2">{rowError}</Text> : null}

      <View className="mt-3">
        <Button label="Adicionar carteira" icon={Plus} variant="secondary" onPress={() => setSheet({ item: null })} disabled={wallets == null} />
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
        <WalletSheet item={sheet.item} onClose={() => setSheet(null)} onSave={(data) => (sheet.item ? onUpdate(sheet.item.id, data) : onCreate(data))} />
      ) : null}
    </Panel>
  );
}
