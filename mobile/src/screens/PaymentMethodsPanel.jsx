/* Configuracoes › Formas de pagamento: o cadastro da conta (criar, renomear,
   trocar o tipo e o final do cartao, arquivar e reativar). Renomear troca o nome
   em todos os gastos, saldos e fechamentos; arquivar so tira dos seletores.
   Espelho de src/web/screens/PaymentMethodsPanel.jsx. */
import { useState } from "react";
import { Text, View } from "react-native";
import { Archive, ChevronDown, ChevronRight, Pencil, Plus, RotateCcw } from "lucide-react-native";
import { Touchable } from "../ui/Touchable";
import { Button, Chip, IconButton, Panel, SectionTitle, Skeleton } from "../ui/kit";
import { Field, SelectField, TextField } from "../ui/fields";
import { Sheet } from "../ui/Sheet";
import { PaymentIcon } from "../ui/PaymentIcon";
import { PAYMENT_KIND_LABELS } from "../core/catalog";
import { STROKE } from "../ui/icons";
import { useTheme } from "../ui/theme";

const KIND_OPTIONS = Object.values(PAYMENT_KIND_LABELS);
const kindOfLabel = (label) => Object.keys(PAYMENT_KIND_LABELS).find((k) => PAYMENT_KIND_LABELS[k] === label) || "other";

/* Uma folha para adicionar (item null) e para editar. Exportada para o
   "Novo cartão" do fechamento (CardClosingModal), que abre a mesma folha
   com o nome já digitado lá (presetName). */
export function MethodSheet({ item, presetName = "", onClose, onSave }) {
  const [name, setName] = useState(item?.name || presetName);
  const [kind, setKind] = useState(item?.kind || "card");
  const [digits, setDigits] = useState(item?.lastDigits || "");
  const [closing, setClosing] = useState(item?.closingDay ? String(item.closingDay) : "");
  const closingBad = closing !== "" && (Number(closing) < 1 || Number(closing) > 31);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const trimmed = name.trim();
  const renamed = !!item && trimmed !== "" && trimmed !== item.name;

  const save = async () => {
    if (!trimmed || busy || closingBad) return;
    setBusy(true);
    setError("");
    try {
      await onSave({
        name: trimmed,
        kind,
        lastDigits: kind === "card" ? digits.trim() || null : null,
        closingDay: kind === "card" && closing ? Number(closing) : null,
      });
      onClose();
    } catch (err) {
      /* 409 (nome repetido) e qualquer outra falha aparecem aqui, com a
         mensagem do servidor. */
      setError(err?.message === "unauthorized" ? "Sua sessão expirou." : err?.message || "Não foi possível salvar.");
      setBusy(false);
    }
  };

  return (
    <Sheet
      visible
      title={item ? "Editar forma de pagamento" : "Nova forma de pagamento"}
      onClose={busy ? () => {} : onClose}
      onSave={save}
      canSave={!!trimmed && !busy && !closingBad}
      saveLabel={busy ? "Salvando…" : item ? "Salvar alterações" : "Adicionar"}
    >
      <Field label="Nome" error={error || undefined}>
        <TextField value={name} onChangeText={setName} placeholder="Ex.: Cartão Inter" maxLength={60} autoFocus={!item} />
      </Field>
      {renamed ? (
        <Text className="font-brand text-[13px] text-muted leading-5 -mt-2">
          O nome novo passa para todos os gastos, saldos e fechamentos que usam “{item.name}”.
        </Text>
      ) : null}
      <Field label="Tipo">
        <SelectField value={PAYMENT_KIND_LABELS[kind]} options={KIND_OPTIONS} onSelect={(l) => setKind(kindOfLabel(l))} title="Tipo" />
      </Field>
      {kind === "card" ? (
        <Field label="Final do cartão" optional>
          <TextField value={digits} onChangeText={(t) => setDigits(t.replace(/\D/g, "").slice(0, 4))} placeholder="Ex.: 4821" keyboardType="number-pad" maxLength={4} />
        </Field>
      ) : null}
      {kind === "card" ? (
        <Field label="Dia do fechamento" optional error={closingBad ? "Use um dia de 1 a 31." : undefined}>
          <TextField value={closing} onChangeText={(t) => setClosing(t.replace(/\D/g, "").slice(0, 2))} placeholder="Ex.: 5" keyboardType="number-pad" maxLength={2} />
        </Field>
      ) : null}
      {kind === "card" ? (
        <Text className="font-brand text-[13px] text-muted leading-5 -mt-2">Com o dia do fechamento, o lembrete avisa 2 dias antes.</Text>
      ) : null}
    </Sheet>
  );
}

export default function PaymentMethodsPanel({ registry, error, onRetry, onCreate, onUpdate }) {
  const { colors } = useTheme();
  const [sheet, setSheet] = useState(null); // { item } | null
  const [showArchived, setShowArchived] = useState(false);
  const [rowError, setRowError] = useState("");
  const list = registry || [];
  const active = list.filter((r) => !r.archived);
  const archived = list.filter((r) => r.archived);

  /* Arquivar e reativar sao um toque: a falha aparece embaixo da lista. */
  const quickUpdate = async (id, changes) => {
    setRowError("");
    try {
      await onUpdate(id, changes);
    } catch (err) {
      if (err?.message !== "unauthorized") setRowError(err?.message || "Não foi possível atualizar a forma de pagamento.");
    }
  };

  const row = (r, i) => (
    <View key={r.id} className={"flex-row items-center gap-3 py-3 " + (i > 0 ? "border-t border-line" : "")}>
      <PaymentIcon name={r.name} muted={r.archived} />
      <View className="flex-1 min-w-0">
        <Text className={"font-brand-medium text-[15px] " + (r.archived ? "text-muted" : "text-ink")} numberOfLines={1}>
          {r.name}
        </Text>
        <Text className="font-brand text-[12px] text-muted">
          {PAYMENT_KIND_LABELS[r.kind] || PAYMENT_KIND_LABELS.other}
          {r.lastDigits ? ` · final ${r.lastDigits}` : ""}
          {r.closingDay ? ` · fecha dia ${r.closingDay}` : ""}
        </Text>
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
      <SectionTitle>Formas de pagamento</SectionTitle>
      <View className="flex-row flex-wrap items-center gap-1.5 mb-3">
        <Text className="font-brand text-[13px] text-muted leading-5">
          Cadastre seus cartões e contas. Elas aparecem nos gastos, filtros e cartões de todos os meses.
        </Text>
        <Chip tone="neutral">Pix</Chip>
        <Text className="font-brand text-[13px] text-muted">já vem pronto.</Text>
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
        <Text className="font-brand text-[14px] text-muted py-2">Nenhuma forma cadastrada ainda.</Text>
      ) : (
        <View>{active.map(row)}</View>
      )}

      {rowError ? <Text className="font-brand text-[13px] text-coral mt-2">{rowError}</Text> : null}

      <View className="mt-3">
        <Button label="Adicionar forma" icon={Plus} variant="secondary" onPress={() => setSheet({ item: null })} disabled={registry == null} />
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
        <MethodSheet
          item={sheet.item}
          onClose={() => setSheet(null)}
          onSave={(data) => (sheet.item ? onUpdate(sheet.item.id, data) : onCreate(data))}
        />
      ) : null}
    </Panel>
  );
}
