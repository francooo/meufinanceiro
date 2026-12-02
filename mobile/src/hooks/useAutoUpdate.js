import { useEffect, useRef } from "react";
import { Alert, AppState } from "react-native";
import * as Updates from "expo-updates";

/* O expo-updates baixa a atualizacao numa abertura "a frio" e so a aplica na
   seguinte. Quem so manda o app para segundo plano e volta nunca abre a frio, e
   fica dias na versao velha (aconteceu: a correcao das listas ficou 0 instalacoes
   enquanto a pessoa usava o app). Aqui o app procura ao abrir e ao voltar para a
   frente; achando, baixa e pergunta se reinicia agora.

   `onBeforeReload` grava o que estiver pendente: o reload descarta a memoria e o
   autosave tem 1s de debounce. */
const MIN_INTERVAL_MS = 15 * 60 * 1000;

export function useAutoUpdate(onBeforeReload) {
  const beforeRef = useRef(onBeforeReload);
  beforeRef.current = onBeforeReload;
  const lastRef = useRef(0);
  const busyRef = useRef(false);

  useEffect(() => {
    if (!Updates.isEnabled) return undefined;

    const run = async () => {
      if (busyRef.current || Date.now() - lastRef.current < MIN_INTERVAL_MS) return;
      busyRef.current = true;
      lastRef.current = Date.now();
      try {
        const res = await Updates.checkForUpdateAsync();
        if (!res.isAvailable) return;
        const fetched = await Updates.fetchUpdateAsync();
        if (!fetched.isNew) return;
        Alert.alert("Atualização pronta", "Uma versão nova do app foi baixada. Reiniciar agora para usar?", [
          { text: "Depois", style: "cancel" },
          {
            text: "Reiniciar",
            onPress: async () => {
              try {
                await beforeRef.current?.();
                await Updates.reloadAsync();
              } catch (err) {
                Alert.alert("Não foi possível reiniciar", err?.message || "Feche e abra o app para aplicar a atualização.");
              }
            },
          },
        ]);
      } catch (err) {
        /* Sem rede ou servidor de updates fora: nao e dado do usuario, so tenta
           de novo na proxima volta. Fica no log para diagnostico. */
        console.warn("[updates] busca automatica falhou:", err?.message || err);
      } finally {
        busyRef.current = false;
      }
    };

    run();
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active") run();
    });
    return () => sub.remove();
  }, []);
}
