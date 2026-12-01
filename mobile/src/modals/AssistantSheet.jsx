/* Assistente financeira: chat com texto e voz em tela cheia.
 *
 * A IA so propoe (POST /api/assistant/chat). O cartao de confirmacao chama
 * `onConfirm(kind, data)`, que o HomeScreen liga aos mesmos setters do
 * formulario; nada e gravado sem o toque em Confirmar. Voz: grava em m4a com
 * expo-audio (LOW_QUALITY, 64 kbps, bem abaixo do limite de 4,5 MB da Vercel),
 * a API transcreve com o Whisper da Groq e o texto segue como mensagem. */
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Modal, ScrollView, Text, TextInput, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioRecorder, useAudioRecorderState } from "expo-audio";
import { AlertTriangle, Check, Mic, Send, Sparkles, Square, Trash2, X } from "lucide-react-native";
import { Touchable } from "../ui/Touchable";
import { IconButton } from "../ui/kit";
import { iconFor, STROKE } from "../ui/icons";
import { NUM, useTheme } from "../ui/theme";
import { catMeta } from "../core/catalog";
import { fmt, formatDateBR, monthLabel } from "../core/format";
import { store } from "../api/store";
import { ACTION_LABELS, LIST_LABELS, toEntry } from "../core/proposal";

const SUGGESTIONS = [
  "Crie um gasto de R$ 50 no mercado, descontar do CLT",
  "Recebi R$ 300 de freela",
  "Adiciona leite na lista do mercado",
  "Quanto sobrou do CLT este mês?",
];

export default function AssistantSheet({ visible, chat, month, months, onClose, onConfirm, onGoToMonth }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [draft, setDraft] = useState("");
  const [voiceError, setVoiceError] = useState(null);
  const [transcribing, setTranscribing] = useState(false);
  const scrollRef = useRef(null);

  const recorder = useAudioRecorder(RecordingPresets.LOW_QUALITY);
  const recorderState = useAudioRecorderState(recorder);
  const recording = !!recorderState.isRecording;
  const busy = chat.thinking || transcribing;
  const seconds = Math.floor((recorderState.durationMillis || 0) / 1000);

  /* Fechar no meio de uma gravacao nao pode deixar o microfone aberto. */
  const stopRecording = async () => {
    if (!recorder.isRecording) return null;
    await recorder.stop();
    /* Sem desligar, o iOS manda o som seguinte para o alto-falante de ligacao. */
    await setAudioModeAsync({ allowsRecording: false });
    return recorder.uri;
  };

  const close = () => {
    stopRecording().catch((err) => setVoiceError(err));
    onClose();
  };

  useEffect(() => {
    if (!visible && recorder.isRecording) stopRecording().catch((err) => setVoiceError(err));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const submit = () => {
    if (!draft.trim() || busy) return;
    chat.send(draft);
    setDraft("");
  };

  const toggleMic = async () => {
    setVoiceError(null);
    try {
      if (recording) {
        const uri = await stopRecording();
        if (!uri) throw new Error("A gravação não gerou arquivo. Tente de novo.");
        setTranscribing(true);
        try {
          const res = await store.assistantTranscribe(uri);
          const text = String(res?.text || "").trim();
          if (text) chat.send(text);
        } finally {
          setTranscribing(false);
        }
        return;
      }
      const perm = await requestRecordingPermissionsAsync();
      if (!perm.granted) throw new Error("Permissão de microfone negada. Libere nas configurações do celular.");
      await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: true });
      await recorder.prepareToRecordAsync();
      recorder.record();
    } catch (err) {
      /* Visivel no painel, nunca engolido. */
      if (err?.message !== "unauthorized") setVoiceError(err instanceof Error ? err : new Error(String(err)));
    }
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={close}>
      <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.canvas }} behavior="padding">
        <View style={{ flex: 1, paddingTop: insets.top }}>
          {/* cabecalho */}
          <View className="flex-row items-center gap-2 px-4 py-3 bg-surface border-b border-line">
            <View className="h-8 w-8 rounded-full items-center justify-center bg-forest-2">
              <Sparkles size={16} color="#ffffff" strokeWidth={STROKE} />
            </View>
            <View className="flex-1 min-w-0">
              <Text className="font-display text-[18px] text-heading">Assistente</Text>
              <Text className="font-brand text-[12px] text-muted">{monthLabel(month)}</Text>
            </View>
            {chat.messages.length > 0 ? <IconButton icon={Trash2} label="Limpar conversa" onPress={chat.clear} /> : null}
            <IconButton icon={X} label="Fechar assistente" onPress={close} tone="ink" boxed />
          </View>

          {/* conversa */}
          <ScrollView
            ref={scrollRef}
            style={{ flex: 1 }}
            contentContainerStyle={{ padding: 16, gap: 10 }}
            keyboardShouldPersistTaps="handled"
            onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: true })}
          >
            {chat.messages.length === 0 ? (
              <View className="gap-2">
                <Text className="font-brand text-[14px] text-muted leading-5">
                  Peça por texto ou pelo microfone. Se faltar alguma informação, eu pergunto. Nada é salvo sem a sua confirmação.
                </Text>
                {SUGGESTIONS.map((s) => (
                  <Touchable key={s} onPress={() => chat.send(s)} className="rounded-[12px] border border-line bg-surface px-3.5 py-3">
                    <Text className="font-brand text-[14px] text-ink">{s}</Text>
                  </Touchable>
                ))}
              </View>
            ) : null}

            {chat.messages.map((m) => (
              <View key={m.id} className={"flex-row " + (m.role === "user" ? "justify-end" : "justify-start")}>
                <View
                  className={"rounded-[16px] px-3.5 py-2.5 " + (m.role === "user" ? "bg-forest-2" : "bg-surface border border-line")}
                  style={{ maxWidth: "88%" }}
                >
                  <Text className={"font-brand text-[15px] leading-[21px] " + (m.role === "user" ? "text-white" : "text-ink")}>{m.content}</Text>
                  {m.proposal ? (
                    <ProposalCard
                      proposal={m.proposal}
                      month={month}
                      months={months}
                      onGoToMonth={onGoToMonth}
                      onConfirm={() => {
                        const entry = toEntry(m.proposal);
                        if (onConfirm(entry.kind, entry.data)) chat.settle(m.id, "saved", `${ACTION_LABELS[m.proposal.action].done} ✓`);
                      }}
                      onCancel={() => chat.settle(m.id, "cancelled", "Tudo bem, descartei.")}
                    />
                  ) : null}
                </View>
              </View>
            ))}

            {busy ? (
              <View className="flex-row items-center gap-2 self-start rounded-[16px] bg-surface border border-line px-3.5 py-2.5">
                <ActivityIndicator size="small" color={colors.positive} />
                <Text className="font-brand text-[14px] text-muted">{transcribing ? "Transcrevendo áudio…" : "Pensando…"}</Text>
              </View>
            ) : null}

            <ErrorNote error={chat.error} actionLabel="Tentar novamente" onAction={chat.retry} />
            <ErrorNote error={voiceError} actionLabel="Ok" onAction={() => setVoiceError(null)} />
          </ScrollView>

          {/* entrada */}
          <View className="flex-row items-end gap-2 px-3 pt-3 bg-surface border-t border-line" style={{ paddingBottom: insets.bottom + 10 }}>
            {recording ? (
              <View className="flex-1 h-11 flex-row items-center gap-2 px-3">
                <View className="h-2.5 w-2.5 rounded-full bg-coral" />
                <Text className="font-brand text-[15px] text-ink" style={NUM}>
                  Gravando… {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
                </Text>
              </View>
            ) : (
              <TextInput
                value={draft}
                onChangeText={setDraft}
                placeholder="Peça algo à assistente"
                placeholderTextColor={colors.muted}
                editable={!busy}
                multiline
                onSubmitEditing={submit}
                submitBehavior="submit"
                returnKeyType="send"
                className="flex-1 min-h-[44px] max-h-32 rounded-[12px] border border-line bg-surface-2 px-3.5 py-2.5 font-brand text-[15px] text-ink"
              />
            )}
            {draft.trim() && !recording ? (
              <Touchable onDark onPress={submit} disabled={busy} accessibilityLabel="Enviar mensagem" className="h-11 w-11 rounded-full items-center justify-center bg-forest-2 disabled:opacity-40">
                <Send size={18} color="#ffffff" strokeWidth={STROKE} />
              </Touchable>
            ) : (
              <Touchable
                onDark
                onPress={toggleMic}
                disabled={busy}
                accessibilityLabel={recording ? "Parar e enviar áudio" : "Falar com a assistente"}
                className={"h-11 w-11 rounded-full items-center justify-center disabled:opacity-40 " + (recording ? "bg-coral" : "bg-forest-2")}
              >
                {recording ? <Square size={16} color="#ffffff" strokeWidth={STROKE} /> : <Mic size={18} color="#ffffff" strokeWidth={STROKE} />}
              </Touchable>
            )}
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/* ---------- cartao de confirmacao ---------- */

function ProposalCard({ proposal, month, months, onGoToMonth, onConfirm, onCancel }) {
  const { colors } = useTheme();
  const entry = toEntry(proposal);
  const isMonthly = entry.kind === "expense" || entry.kind === "income";
  const target = entry.month || month;
  /* O app edita o mes que esta na tela (o autosave regrava esse mes). Proposta
     de outro mes: primeiro abre o mes, depois confirma. */
  const otherMonth = isMonthly && target !== month;
  const d = entry.data;

  return (
    <View className="mt-2.5 rounded-[12px] border border-line bg-canvas p-3 gap-2">
      <Text className="font-brand-semibold text-[11px] text-muted uppercase">
        {ACTION_LABELS[proposal.action].title}
        {isMonthly ? ` · ${monthLabel(target)}` : ""}
      </Text>

      <View className="flex-row items-center justify-between gap-3">
        <Text className="font-display text-[15px] text-heading flex-1" numberOfLines={2}>
          {d.description || d.source || d.title}
        </Text>
        {entry.kind === "wish" || entry.kind === "mercado" || entry.kind === "farmacia" ? (
          d.value ? <Text className="font-display text-[15px] text-heading" style={NUM}>{fmt(d.value)}</Text> : null
        ) : (
          <Text className="font-display text-[16px]" style={{ color: entry.kind === "income" ? colors.positive : colors.coral, ...NUM }}>
            {fmt(d.value)}
          </Text>
        )}
      </View>

      {entry.kind === "expense" ? <ExpenseLines d={d} /> : null}
      {entry.kind === "income" ? (
        <>
          {d.receiptDate ? <Line label="Recebimento" value={formatDateBR(d.receiptDate)} /> : null}
          <Tags items={[d.cltPjIncome && "CLT-PJ", d.voucherIncome && "Vale", d.recurrent && "Recorrente"]} />
        </>
      ) : null}
      {!isMonthly ? <Line label="Lista" value={LIST_LABELS[proposal.data?.list] || "Mercado"} /> : null}
      {d.note ? <Line label="Obs." value={d.note} /> : null}

      {proposal.status === "saved" ? (
        <View className="flex-row items-center gap-1.5">
          <Check size={15} color={colors.positive} strokeWidth={2.4} />
          <Text className="font-brand-semibold text-[13px] text-positive">Lançado</Text>
        </View>
      ) : proposal.status === "cancelled" ? (
        <Text className="font-brand-semibold text-[13px] text-muted">Descartado</Text>
      ) : otherMonth ? (
        <View className="gap-2 pt-1">
          <Text className="font-brand text-[13px] text-muted">Para lançar em {monthLabel(target)}, abra esse mês primeiro.</Text>
          <View className="flex-row gap-2">
            <Touchable onPress={onCancel} className="h-10 px-4 rounded-[11px] border border-line items-center justify-center">
              <Text className="font-brand-medium text-[14px] text-muted">Cancelar</Text>
            </Touchable>
            <Touchable
              onDark
              disabled={!months.includes(target)}
              onPress={() => onGoToMonth(target)}
              className="flex-1 h-10 rounded-[11px] items-center justify-center bg-forest-2 disabled:opacity-40"
            >
              <Text className="font-brand-semibold text-[14px] text-white">Ir para {monthLabel(target)}</Text>
            </Touchable>
          </View>
        </View>
      ) : (
        <View className="flex-row gap-2 pt-1">
          <Touchable onPress={onCancel} className="h-10 px-4 rounded-[11px] border border-line items-center justify-center">
            <Text className="font-brand-medium text-[14px] text-muted">Cancelar</Text>
          </Touchable>
          <Touchable onDark onPress={onConfirm} className="flex-1 h-10 rounded-[11px] flex-row items-center justify-center gap-1.5 bg-forest-2">
            <Check size={16} color="#ffffff" strokeWidth={2.4} />
            <Text className="font-brand-semibold text-[14px] text-white">Confirmar</Text>
          </Touchable>
        </View>
      )}
    </View>
  );
}

function ExpenseLines({ d }) {
  const { colors } = useTheme();
  const meta = catMeta(d.category);
  const Icon = iconFor(meta.icon);
  return (
    <>
      <View className="flex-row items-center gap-2">
        <Icon size={14} color={meta.color || colors.muted} strokeWidth={STROKE} />
        <Text className="font-brand text-[13px] text-muted w-[82px]">Categoria</Text>
        <Text className="font-brand text-[13px] text-ink flex-1" numberOfLines={1}>
          {d.category}
        </Text>
      </View>
      {d.paymentMethod ? <Line label="Pagamento" value={d.paymentMethod} /> : null}
      {d.dueDate ? <Line label="Vencimento" value={formatDateBR(d.dueDate)} /> : null}
      <Tags
        items={[
          d.paidWithCltPj && "Desconta do CLT-PJ",
          d.paidWithVoucher && "Vale",
          d.recurrent && "Recorrente",
          d.installmentTotal && `${d.installmentTotal}x parcelado`,
        ]}
      />
    </>
  );
}

function Line({ label, value }) {
  return (
    <View className="flex-row items-center gap-2 pl-[22px]">
      <Text className="font-brand text-[13px] text-muted w-[82px]">{label}</Text>
      <Text className="font-brand text-[13px] text-ink flex-1" numberOfLines={2}>
        {value}
      </Text>
    </View>
  );
}

function Tags({ items }) {
  const list = items.filter(Boolean);
  if (list.length === 0) return null;
  return (
    <View className="flex-row flex-wrap gap-1.5">
      {list.map((t) => (
        <View key={t} className="rounded-full px-2 py-0.5 bg-tint-green">
          <Text className="font-brand-medium text-[11px] text-positive">{t}</Text>
        </View>
      ))}
    </View>
  );
}

function ErrorNote({ error, actionLabel, onAction }) {
  const { colors } = useTheme();
  if (!error) return null;
  return (
    <View className="rounded-[12px] border border-coral/40 bg-tint-coral px-3.5 py-3 gap-2">
      <View className="flex-row items-center gap-1.5">
        <AlertTriangle size={15} color={colors.coral} strokeWidth={STROKE} />
        <Text className="font-brand-semibold text-[13px] text-coral">Não foi possível concluir</Text>
      </View>
      <Text className="font-brand text-[13px] text-ink">{error.message}</Text>
      <Touchable onPress={onAction} className="self-start h-9 px-3 rounded-[10px] border border-line bg-surface items-center justify-center">
        <Text className="font-brand-medium text-[13px] text-ink">{actionLabel}</Text>
      </Touchable>
    </View>
  );
}
