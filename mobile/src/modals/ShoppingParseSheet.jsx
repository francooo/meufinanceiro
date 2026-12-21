/* "Adicionar por texto ou voz": a pessoa escreve ou fala ("2kg de picanha,
   carvão e 12 latas de cerveja"), a IA (POST /api/shopping/parse) devolve os
   itens e aqui aparece uma caixinha por item. Só os marcados são gravados.

   Os ids nascem quando a proposta chega e ficam nela: tocar em Adicionar de
   novo depois de uma falha reenvia os MESMOS ids, e o servidor ignora os que
   já tinham entrado (ON CONFLICT DO NOTHING). A voz reaproveita
   /api/assistant/transcribe e exige o development build (expo-audio). */
import { useEffect, useState } from "react";
import { ActivityIndicator, Text, View } from "react-native";
import { Mic, Sparkles, Square } from "lucide-react-native";
import { RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioRecorder, useAudioRecorderState } from "expo-audio";
import { Sheet } from "../ui/Sheet";
import { Touchable } from "../ui/Touchable";
import { Field, TextField } from "../ui/fields";
import { SelectCheckbox } from "../ui/SelectionBar";
import { Button } from "../ui/kit";
import { STROKE } from "../ui/icons";
import { useTheme } from "../ui/theme";
import { store } from "../api/store";
import { formatQty, formatSize } from "../core/shopping";
import { uid } from "../core/uid";

export default function ShoppingParseSheet({ visible, listName, onClose, onAdd }) {
  const { colors } = useTheme();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [proposal, setProposal] = useState(null); // [{ id, checked, ...item }]
  const [saving, setSaving] = useState(false);

  const recorder = useAudioRecorder(RecordingPresets.LOW_QUALITY);
  const recorderState = useAudioRecorderState(recorder);
  const recording = !!recorderState.isRecording;

  const stopRecording = async () => {
    if (!recorder.isRecording) return null;
    await recorder.stop();
    await setAudioModeAsync({ allowsRecording: false });
    return recorder.uri;
  };

  useEffect(() => {
    if (!visible && recorder.isRecording) stopRecording().catch((err) => setError(err?.message || String(err)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const close = () => {
    stopRecording().catch((err) => setError(err?.message || String(err)));
    onClose();
  };

  const parse = async (input) => {
    const t = String(input || "").trim();
    if (!t) return;
    setBusy(true);
    setError("");
    try {
      const { items } = await store.parseShoppingText(t);
      setProposal((Array.isArray(items) ? items : []).map((it) => ({ ...it, id: uid(), checked: true })));
    } catch (err) {
      if (err?.message !== "unauthorized") setError(err?.message || "Não foi possível ler o texto.");
    } finally {
      setBusy(false);
    }
  };

  const toggleMic = async () => {
    setError("");
    try {
      if (recording) {
        const uri = await stopRecording();
        if (!uri) throw new Error("A gravação não gerou arquivo. Tente de novo.");
        setBusy(true);
        let spoken = "";
        try {
          const res = await store.assistantTranscribe(uri);
          spoken = String(res?.text || "").trim();
        } finally {
          setBusy(false);
        }
        if (spoken) {
          setText(spoken);
          await parse(spoken);
        }
        return;
      }
      const perm = await requestRecordingPermissionsAsync();
      if (!perm.granted) throw new Error("Permissão de microfone negada. Libere nas configurações do celular.");
      await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: true });
      await recorder.prepareToRecordAsync();
      recorder.record();
    } catch (err) {
      if (err?.message !== "unauthorized") setError(err?.message || String(err));
    }
  };

  const chosen = (proposal || []).filter((p) => p.checked);

  const add = async () => {
    if (chosen.length === 0 || saving) return;
    setSaving(true);
    setError("");
    try {
      await onAdd(chosen.map(({ checked, ...it }) => it));
      onClose();
    } catch (err) {
      /* O Alert já saiu no useShopping; aqui fica a dica para tentar de novo
         (mesmos ids, sem duplicar). */
      setError("Alguns itens não foram gravados. Toque em Adicionar para tentar de novo.");
    } finally {
      setSaving(false);
    }
  };

  const reviewing = proposal && proposal.length > 0;

  return (
    <Sheet
      visible={visible}
      title="Adicionar por texto ou voz"
      subtitle={reviewing ? `Confira os itens antes de pôr em ${listName}.` : `Escreva ou fale o que precisa comprar.`}
      onClose={close}
      onSave={reviewing ? add : () => parse(text)}
      canSave={reviewing ? chosen.length > 0 && !saving : text.trim() !== "" && !busy && !recording}
      saveLabel={reviewing ? (saving ? "Adicionando…" : `Adicionar ${chosen.length} ${chosen.length === 1 ? "item" : "itens"}`) : busy ? "Lendo…" : "Ler itens"}
    >
      {reviewing ? (
        <View className="rounded-[14px] border border-line overflow-hidden">
          {proposal.map((p, idx) => {
            const extra = [formatQty(p.qty, p.unit), p.brand, formatSize(p.sizeValue, p.sizeUnit)].filter(Boolean).join(" · ");
            return (
              <Touchable
                key={p.id}
                variant="row"
                onPress={() => setProposal((prev) => prev.map((x) => (x.id === p.id ? { ...x, checked: !x.checked } : x)))}
                className={"flex-row items-center gap-3 px-3.5 py-3 " + (idx > 0 ? "border-t border-line" : "")}
              >
                <SelectCheckbox
                  selected={p.checked}
                  onToggle={() => setProposal((prev) => prev.map((x) => (x.id === p.id ? { ...x, checked: !x.checked } : x)))}
                  label={p.checked ? `Não adicionar ${p.title}` : `Adicionar ${p.title}`}
                />
                <View className="flex-1 min-w-0">
                  <Text className={"font-display text-[15px] " + (p.checked ? "text-heading" : "text-muted line-through")}>{p.title}</Text>
                  {extra ? <Text className="font-brand text-[12px] text-muted">{extra}</Text> : null}
                </View>
              </Touchable>
            );
          })}
        </View>
      ) : (
        <>
          <Field label="O que você precisa?" hint="Ex.: 2kg de picanha, carvão e 12 latas de cerveja">
            <TextField value={text} onChangeText={setText} placeholder="Escreva aqui" multiline autoFocus maxLength={1500} icon={Sparkles} />
          </Field>
          <Touchable
            onPress={toggleMic}
            disabled={busy}
            accessibilityLabel={recording ? "Parar e ler o áudio" : "Falar os itens"}
            className={"flex-row items-center justify-center gap-2 h-12 rounded-[13px] disabled:opacity-40 " + (recording ? "bg-coral" : "bg-forest-2")}
          >
            {recording ? <Square size={16} color="#ffffff" strokeWidth={STROKE} /> : <Mic size={18} color="#ffffff" strokeWidth={STROKE} />}
            <Text className="font-brand-semibold text-[14px] text-white">
              {recording ? `Parar (${Math.floor((recorderState.durationMillis || 0) / 1000)}s)` : "Falar os itens"}
            </Text>
          </Touchable>
          {busy ? <ActivityIndicator color={colors.positive} /> : null}
        </>
      )}
      {reviewing ? <Button label="Escrever de novo" variant="ghost" size="sm" onPress={() => setProposal(null)} /> : null}
      {error ? <Text className="font-brand text-[13px] text-coral">{error}</Text> : null}
    </Sheet>
  );
}
