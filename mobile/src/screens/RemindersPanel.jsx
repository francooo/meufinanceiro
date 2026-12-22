/* Configuracoes › Lembretes (APK 1.6.0): liga e desliga cada tipo, pede a
   permissao do Android e mostra quantos avisos ficaram agendados. */
import { useEffect, useState } from "react";
import { Linking, Text, View } from "react-native";
import { BellRing } from "lucide-react-native";
import { Button, Panel, SectionTitle } from "../ui/kit";
import { SwitchRow } from "../ui/fields";
import {
  REMINDER_KINDS, askNotificationPermission, loadReminderPrefs, notificationsAllowed, saveReminderPrefs, syncReminders,
} from "../notifications/reminders";

export default function RemindersPanel() {
  const [prefs, setPrefs] = useState(null);
  const [allowed, setAllowed] = useState(null);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");

  const sync = async (p) => {
    setError("");
    try {
      const n = await syncReminders(p);
      setStatus(n > 0 ? `${n} ${n === 1 ? "aviso agendado" : "avisos agendados"} para os próximos 45 dias.` : "Nenhum aviso agendado por enquanto.");
    } catch (err) {
      setError(err?.message === "unauthorized" ? "Sua sessão expirou." : `Não foi possível agendar os lembretes: ${err?.message || "tente de novo"}.`);
    }
  };

  useEffect(() => {
    let alive = true;
    (async () => {
      const [p, ok] = await Promise.all([loadReminderPrefs(), notificationsAllowed()]);
      if (!alive) return;
      setPrefs(p);
      setAllowed(ok);
      if (ok) sync(p);
    })().catch((err) => setError(`Não foi possível ler os lembretes: ${err?.message}`));
    return () => {
      alive = false;
    };
  }, []);

  const toggle = async (key) => {
    const next = { ...prefs, [key]: !prefs[key] };
    setPrefs(next);
    saveReminderPrefs(next);
    let ok = allowed;
    if (next[key] && !ok) {
      ok = await askNotificationPermission().catch((err) => {
        setError(`Não foi possível pedir a permissão: ${err?.message}`);
        return false;
      });
      setAllowed(ok);
    }
    if (ok) await sync(next);
  };

  return (
    <Panel>
      <SectionTitle>Lembretes</SectionTitle>
      <Text className="font-brand text-[13px] text-muted leading-5 mb-2">
        Avisos no celular, mesmo com o app fechado. Eles se atualizam sempre que você abre o app.
      </Text>
      {prefs
        ? REMINDER_KINDS.map((k) => (
            <View key={k.key} className="mb-1">
              <SwitchRow label={k.label} value={!!prefs[k.key]} onToggle={() => toggle(k.key)} />
              <Text className="font-brand text-[12px] text-muted leading-4 pl-8 -mt-1">{k.hint}</Text>
            </View>
          ))
        : null}
      {allowed === false && prefs && Object.values(prefs).some(Boolean) ? (
        <View className="mt-2 gap-2">
          <Text className="font-brand text-[13px] text-coral leading-5">
            As notificações do app estão bloqueadas no Android. Libere em Configurações do celular › Apps › Meu financeiro › Notificações.
          </Text>
          <Button label="Abrir configurações do celular" icon={BellRing} variant="secondary" size="sm" onPress={() => Linking.openSettings()} />
        </View>
      ) : null}
      {status && !error ? <Text className="font-brand text-[12px] text-muted mt-2">{status}</Text> : null}
      {error ? <Text className="font-brand text-[13px] text-coral mt-2">{error}</Text> : null}
    </Panel>
  );
}
