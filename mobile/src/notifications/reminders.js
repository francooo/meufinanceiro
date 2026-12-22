/* Lembretes agendados no próprio celular (APK 1.6.0, expo-notifications).
   Não há servidor de push: o servidor diz QUANDO avisar (GET /api/reminders,
   regra em server/reminders-core.js) e o app deixa os avisos marcados no
   Android, que dispara mesmo com o app fechado e sem internet.

   A cada sincronização a lista é buscada primeiro e só então os avisos
   antigos são trocados pelos novos: sem rede, os já agendados continuam.
   Conta paga some do próximo agendamento (ao abrir o app ou ao voltar a ele).

   Exige o módulo nativo: este arquivo NÃO pode chegar por OTA a um APK 1.5.0
   (a versão 1.6.0 é outro runtime, então o OTA não cruza). */
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import { store } from "../api/store";
import { readCache, writeCache } from "../api/cache";

export const REMINDER_KINDS = [
  { key: "due", label: "Contas a vencer", hint: "Na véspera e no dia do vencimento, às 9h." },
  { key: "closing", label: "Fechamento do cartão", hint: "2 dias antes, às 9h. Cadastre o dia do fechamento em Formas de pagamento." },
  { key: "month", label: "Fim do mês", hint: "No último dia do mês, às 19h, para conferir e abrir o próximo." },
];
export const DEFAULT_REMINDER_PREFS = { due: false, closing: false, month: false };

const PREFS_KEY = "reminder-prefs";
const CHANNEL = "lembretes";

/* Com o app aberto o aviso também aparece (o padrão seria escondê-lo). */
Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
});

export async function loadReminderPrefs() {
  const c = await readCache(PREFS_KEY);
  return { ...DEFAULT_REMINDER_PREFS, ...(c && typeof c === "object" ? c : {}) };
}
export const saveReminderPrefs = (prefs) => writeCache(PREFS_KEY, prefs);

async function ensureChannel() {
  if (Platform.OS !== "android") return;
  await Notifications.setNotificationChannelAsync(CHANNEL, {
    name: "Lembretes",
    description: "Contas a vencer, fechamento do cartão e fim do mês",
    importance: Notifications.AndroidImportance.DEFAULT,
  });
}

export async function notificationsAllowed() {
  return (await Notifications.getPermissionsAsync()).granted;
}

/* Android 13+ pede a permissão; o canal precisa existir antes do pedido. */
export async function askNotificationPermission() {
  await ensureChannel();
  return (await Notifications.requestPermissionsAsync()).granted;
}

const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/* Troca os avisos agendados pelos da lista atual. Devolve quantos ficaram
   agendados (0 sem permissão ou com tudo desligado). Lança em falha. */
export async function syncReminders(prefs) {
  const on = REMINDER_KINDS.some((k) => prefs[k.key]);
  if (!on || !(await notificationsAllowed())) {
    await Notifications.cancelAllScheduledNotificationsAsync();
    return 0;
  }
  await ensureChannel();
  const reminders = await store.loadReminders(localToday());
  await Notifications.cancelAllScheduledNotificationsAsync();
  const soon = Date.now() + 60_000;
  let count = 0;
  for (const r of reminders) {
    if (!prefs[r.kind]) continue;
    const [y, m, d] = r.date.split("-").map(Number);
    const at = new Date(y, m - 1, d, r.hour, 0, 0);
    if (at.getTime() <= soon) continue;
    await Notifications.scheduleNotificationAsync({
      content: { title: r.title, body: r.body, data: { kind: r.kind } },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: at, channelId: CHANNEL },
    });
    count += 1;
  }
  return count;
}

/* Para a tela inicial: preferências salvas + sincronização. Lança em falha. */
export async function syncSavedReminders() {
  return syncReminders(await loadReminderPrefs());
}
