/* Notas fiscais do mês (fase 2 no app): fotografar ou escolher da galeria (até
   3 fotos da mesma nota, para a nota comprida), a IA lê, a pessoa confere na
   ReceiptReviewSheet e grava. A foto não é guardada em lugar nenhum.

   Gravar e apagar passam pelo HomeScreen (onSave/onDelete): com gasto, o
   servidor cria/apaga o gasto e o mês aberto precisa ser recarregado.

   Corrigir (lápis) muda só loja, CNPJ e nomes dos itens, direto pela API:
   o gasto e os valores não mudam, então o mês não precisa recarregar. */
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Alert, Modal, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Camera, Images, Pencil, ReceiptText, Trash2, X } from "lucide-react-native";
import { Button, EmptyState, IconButton, Panel } from "../ui/kit";
import { STROKE } from "../ui/icons";
import { NUM, useTheme } from "../ui/theme";
import { fmt, formatDateBR, monthLabel } from "../core/format";
import { store as api } from "../api/store";
import { pickPhotos } from "../api/photo";
import ReceiptReviewSheet from "../modals/ReceiptReviewSheet";
import ReceiptFixSheet from "../modals/ReceiptFixSheet";
import { MAX_RECEIPT_PHOTOS, savedMessage } from "../core/receipts";

/* Câmera: uma foto por vez; depois de cada uma, pergunta se a nota continua. */
const askMore = (count) =>
  new Promise((resolve) =>
    Alert.alert("Nota comprida?", `${count} ${count === 1 ? "foto" : "fotos"} desta nota. Se ela não coube inteira, tire mais uma da parte de baixo.`, [
      { text: "Mais uma foto", onPress: () => resolve(true) },
      { text: "Ler a nota", onPress: () => resolve(false) },
    ], { cancelable: false })
  );

export default function ReceiptsScreen({ visible, month, shopItems, paymentMethods, onClose, onSave, onDelete }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [receipts, setReceipts] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [reading, setReading] = useState(false);
  const [readError, setReadError] = useState("");
  const [proposal, setProposal] = useState(null);
  const [fixing, setFixing] = useState(null);

  const load = useCallback(async () => {
    setLoadError("");
    try {
      setReceipts(await api.listReceipts(month));
    } catch (err) {
      setLoadError(err.message);
      setReceipts([]);
    }
  }, [month]);

  useEffect(() => {
    if (visible) load();
  }, [visible, load]);

  const read = async (source) => {
    setReadError("");
    try {
      let uris = [];
      if (source === "camera") {
        for (;;) {
          const shot = await pickPhotos({ source: "camera", max: 1 });
          if (!shot.length) break;
          uris = [...uris, ...shot];
          if (uris.length >= MAX_RECEIPT_PHOTOS || !(await askMore(uris.length))) break;
        }
      } else {
        uris = await pickPhotos({ source: "library", max: MAX_RECEIPT_PHOTOS });
      }
      if (!uris.length) return;
      setReading(true);
      setProposal(await api.readReceipt(uris));
    } catch (err) {
      setReadError(err.message || "Falha ao ler a nota.");
    } finally {
      setReading(false);
    }
  };

  const confirmDelete = (r) =>
    Alert.alert(
      "Apagar nota?",
      r.expenseId ? `A nota de ${r.storeName} e o gasto de ${fmt(r.total)} lançado por ela serão apagados.` : `A nota de ${r.storeName} será apagada.`,
      [
        { text: "Cancelar", style: "cancel" },
        {
          text: "Apagar",
          style: "destructive",
          onPress: async () => {
            try {
              await onDelete(r);
              await load();
            } catch (err) {
              Alert.alert("Nota não apagada", err.message);
            }
          },
        },
      ]
    );

  const total = (receipts || []).reduce((s, r) => s + (Number(r.total) || 0), 0);

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: colors.canvas, paddingTop: insets.top }}>
        <View className="flex-row items-center gap-3 px-4 py-3 bg-surface border-b border-line">
          <ReceiptText size={22} color={colors.positive} strokeWidth={STROKE} />
          <View className="flex-1 min-w-0">
            <Text className="font-display text-[20px] text-heading">Notas fiscais</Text>
            <Text className="font-brand text-[12px] text-muted">{monthLabel(month)}</Text>
          </View>
          <IconButton icon={X} label="Fechar notas fiscais" onPress={onClose} tone="ink" boxed />
        </View>

        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 16, gap: 12, paddingBottom: insets.bottom + 24 }}>
          <Panel>
            <Text className="font-brand text-[14px] text-muted mb-3">
              Fotografe a nota: a IA lê loja, itens e total, você confere e ela vira gasto do mês. A foto não é guardada.
            </Text>
            <View className="flex-row gap-2">
              <View className="flex-1">
                <Button label="Fotografar" icon={Camera} full disabled={reading} onPress={() => read("camera")} />
              </View>
              <View className="flex-1">
                <Button label="Da galeria" icon={Images} variant="secondary" full disabled={reading} onPress={() => read("library")} />
              </View>
            </View>
            {reading ? (
              <View className="flex-row items-center gap-2 mt-3">
                <ActivityIndicator color={colors.positive} />
                <Text className="font-brand text-[14px] text-muted">Lendo a nota… leva alguns segundos.</Text>
              </View>
            ) : null}
            {readError ? <Text className="font-brand text-[13px] text-coral mt-3">{readError}</Text> : null}
          </Panel>

          {receipts === null ? (
            <ActivityIndicator color={colors.muted} />
          ) : loadError ? (
            <Text className="font-brand text-[14px] text-coral">{loadError}</Text>
          ) : receipts.length === 0 ? (
            <EmptyState icon={ReceiptText} title="Nenhuma nota neste mês" text="As notas salvas aparecem aqui, com os itens e o gasto lançado." />
          ) : (
            <Panel>
              <Text className="font-brand text-[13px] text-muted mb-1">
                {receipts.length} {receipts.length === 1 ? "nota" : "notas"} · {fmt(total)}
              </Text>
              {receipts.map((r, i) => (
                <View key={r.id} className={"flex-row items-center gap-3 py-3 " + (i > 0 ? "border-t border-line" : "")}>
                  <View className="flex-1 min-w-0">
                    <Text className="font-brand-semibold text-[15px] text-ink" numberOfLines={1}>{r.storeLabel || r.storeName}</Text>
                    <Text className="font-brand text-[13px] text-muted" numberOfLines={1}>
                      {formatDateBR(r.date)} · {r.items?.length || 0} itens{r.kind === "farmacia" ? " · farmácia" : ""}
                      {r.expenseId ? " · lançada como gasto" : ""}
                    </Text>
                  </View>
                  <Text className="font-display text-[16px] text-heading" style={NUM}>{fmt(r.total)}</Text>
                  <IconButton icon={Pencil} label={`Corrigir a nota de ${r.storeLabel || r.storeName}`} onPress={() => setFixing(r)} />
                  <IconButton icon={Trash2} label={`Apagar a nota de ${r.storeName}`} onPress={() => confirmDelete(r)} />
                </View>
              ))}
            </Panel>
          )}
        </ScrollView>
      </View>

      {proposal ? (
        <ReceiptReviewSheet
          proposal={proposal}
          shopItems={shopItems}
          paymentMethods={paymentMethods}
          onClose={() => setProposal(null)}
          onSave={async (body) => {
            const out = await onSave(body);
            setProposal(null);
            Alert.alert("Nota salva", savedMessage(body, out, month));
            await load();
          }}
        />
      ) : null}

      {fixing ? (
        <ReceiptFixSheet
          receipt={fixing}
          onClose={() => setFixing(null)}
          onLookup={api.cnpjLookup}
          onSuggest={() => api.receiptSuggestions(fixing.id)}
          onSave={async (patch) => {
            await api.updateReceipt(fixing.id, patch);
            setFixing(null);
            await load();
          }}
        />
      ) : null}
    </Modal>
  );
}
