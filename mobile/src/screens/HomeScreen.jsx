import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, AppState, BackHandler, RefreshControl, ScrollView, Text, View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { StatusBar } from "expo-status-bar";
import { CalendarCheck, CreditCard, Heart, Layers, ListPlus, Pill, ReceiptText, ShoppingCart, Wallet, WifiOff } from "lucide-react-native";
import { addMonths, monthKey, monthLabel, setHideValues, todayISO } from "../core/format";
import { totalOf } from "../core/group";
import { PAYMENT_METHODS, allPaymentMethods, knownCategoryNames, setCategoryRegistry } from "../core/catalog";
import { setWalletRegistry, walletPrefId, walletTotals } from "../core/wallets";
import { buildCardsWithUsage, canAddCard, spentByPaymentMethod, unregisteredMethodSpend, upfrontByPaymentMethod } from "../core/cards";
import { applyOrder, orderFromSequence, reorderWithin } from "../core/reorder";
import { doneDateForMonth } from "../core/checklist";
import { selKey, selectionStats, toggleKey } from "../core/selection";
import { uid } from "../core/uid";
import { installmentChanges } from "../core/installments";
import { buildNewEntry, hasNextParcels } from "../core/entry";
import { store } from "../api/store";
import { dropCache, monthKeyFor, readCache, writeCache } from "../api/cache";
import { useDebouncedSave } from "../hooks/useDebouncedSave";
import { useSaveStatus } from "../hooks/useSaveStatus";
import { SelectionBar, SelectionFab } from "../ui/SelectionBar";
import { AppHeader, TabBar, sectionOfTab } from "../ui/shell";
import { MonthAlerts } from "../ui/MonthAlerts";
import { FilterChip, Panel, Segmented, Skeleton, Toast } from "../ui/kit";
import { iconFor } from "../ui/icons";
import { customTabs, isBuiltinKind, isListTab, kindOfTab, tabOfKind } from "../core/listTypes";
import { useTheme } from "../ui/theme";
import OverviewTab from "./OverviewTab";
import GastosTab from "./GastosTab";
import GanhosTab from "./GanhosTab";
import SerasaTab from "./SerasaTab";
import CartoesTab from "./CartoesTab";
import FechamentoTab from "./FechamentoTab";
import ChecklistTab from "./ChecklistTab";
import ShoppingTab from "./ShoppingTab";
import ReceiptsScreen from "./ReceiptsScreen";
import PricesScreen from "./PricesScreen";
import PantryScreen from "./PantryScreen";
import ParceladosTab from "./ParceladosTab";
import SettingsTab from "./SettingsTab";
import CardModal, { BalanceModal } from "../modals/CardModal";
import CardClosingModal from "../modals/CardClosingModal";
import ChecklistModal from "../modals/ChecklistModal";
import EntryModal from "../modals/EntryModal";
import ConfirmModal from "../modals/ConfirmModal";
import ScopeModal from "../modals/ScopeModal";
import AssistantSheet from "../modals/AssistantSheet";
import { AssistantFab, ASSISTANT_FAB_SPACE } from "../ui/AssistantFab";
import { useAssistantChat } from "../hooks/useAssistantChat";
import { useAutoUpdate } from "../hooks/useAutoUpdate";
import { useShopping } from "../hooks/useShopping";
import { useHouseholds } from "../hooks/useHouseholds";
import { syncSavedReminders } from "../notifications/reminders";
import { defaultListId, itemTotal } from "../core/shopping";

export default function HomeScreen({ email, onSignOut }) {
  const [months, setMonths] = useState([]);
  const [month, setMonth] = useState(() => monthKey(new Date()));
  const [expenses, setExpenses] = useState([]);
  const [incomes, setIncomes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  /* Mesma abordagem da web: um useState de aba, sem router. */
  const [tab, setTab] = useState("overview");
  const [modal, setModal] = useState(null);        // {mode, item} | null
  const [confirming, setConfirming] = useState(null);
  const [savedMethods, setSavedMethods] = useState([]);
  const [savedCategories, setSavedCategories] = useState([]);
  /* O cadastro de categorias: vai para o catalogo (cor e icone em toda parte) e
     fica aqui para o painel e para a tela redesenhar quando muda. */
  const [categoryRegistry, setCategoryRegistryState] = useState(null);
  const [categoryError, setCategoryError] = useState("");
  const applyCategories = useCallback(({ names, registry: reg }) => {
    setCategoryRegistry(reg);
    setCategoryRegistryState(reg);
    setSavedCategories(names);
  }, []);
  /* Carteiras da Sobra: o catalogo (core/wallets.js) e o painel. */
  const [walletRegistry, setWalletRegistryState] = useState(null);
  const [walletError, setWalletError] = useState("");
  const applyWallets = useCallback((list) => {
    setWalletRegistry(list);
    setWalletRegistryState(list);
  }, []);
  const [serasa, setSerasa] = useState([]);
  const [cards, setCards] = useState([]);
  const [cardModal, setCardModal] = useState(null);   // {item, presetMethod} | null
  /* Fechamento de cartao e preso ao mes (como expenses), nao global. */
  const [cardClosings, setCardClosings] = useState([]);
  const [closingModal, setClosingModal] = useState(null);   // {item} | null
  const [wishlist, setWishlist] = useState([]);
  const [listModal, setListModal] = useState(null);   // {kind, item} | null
  /* Selecao e estado de UI puro: nunca entra nos objetos de dado, senao cada
     toque de caixinha faria um PUT da colecao inteira. */
  const [selecting, setSelecting] = useState(false);
  /* Map chave -> retrato { kind, id, month, value }: a calculadora acompanha a
     troca de aba e de mes (core/selection.js). */
  const [selectedKeys, setSelectedKeys] = useState(() => new Map());
  /* A barra de selecao cresce uma linha quando entra e sai se misturam, entao
     ela e MEDIDA em vez de estimada; o FAB tem tamanho fixo. Sem isto, os
     botoes da ultima linha ficam por baixo e nao dao para tocar. */
  const [barHeight, setBarHeight] = useState(0);
  /* Enquanto uma linha esta sendo arrastada, o scroll da tela e desligado:
     senao o gesto de arraste e o de rolagem brigariam pelo mesmo movimento. */
  const [dragging, setDragging] = useState(false);
  /* Cache local: o que esta na tela pode ter vindo do aparelho (ultimo estado
     conhecido) ou da rede. `syncedMonth` diz qual mes ja veio da rede e
     `globalsSynced` o mesmo para serasa/cartoes/desejos/compras. Enquanto nao
     sincronizado, o dado e SO exibicao: os autosaves ficam desligados, senao
     mandariam o snapshot antigo e apagariam o que foi editado na web. */
  const [syncedMonth, setSyncedMonth] = useState(null);
  const [globalsSynced, setGlobalsSynced] = useState(false);
  /* Ultima tentativa de rede falhou: mostra a faixa "sem conexao". Separado do
     "nao sincronizado" para a faixa nao piscar no segundo entre o cache e a rede. */
  const [offline, setOffline] = useState(false);
  const [creatingMonth, setCreatingMonth] = useState(false);
  /* Compras parceladas: `scope` e a pergunta "so esta / esta e as proximas"
     ({kind: "edit"|"delete", item, data?, changes?}); `installments` alimenta a
     aba Parcelados (null = carregando). */
  const [scope, setScope] = useState(null);
  const [installments, setInstallments] = useState(null);
  const [installmentsError, setInstallmentsError] = useState("");
  /* Chamada ao servidor que precisa do autosave do mes JA gravado antes dela
     (ver o efeito logo depois de flushSave). */
  const [serverOp, setServerOp] = useState(null);
  /* Cadastro de formas de pagamento (Configuracoes): null = carregando. */
  const [registry, setRegistry] = useState(null);
  const [registryError, setRegistryError] = useState("");
  /* Assistente: a conversa vive aqui para sobreviver a fechar o painel. */
  const [assistantOpen, setAssistantOpen] = useState(false);
  const assistantChat = useAssistantChat(month);

  /* O mes corrente vive tambem num ref porque o listener de AppState e o
     carregamento assincrono precisam saber qual mes esta na tela sem virarem
     dependencia do efeito — e para descartar resposta de um mes ja trocado. */
  const { status: saveStatus, track } = useSaveStatus();
  /* Mercado e Farmácia: várias listas, escrita por item (sem autosave de
     coleção). O estado vive no hook; a aba e a calculadora leem daqui. */
  const shopping = useShopping({ track });
  const shoppingLoad = shopping.load;
  const shoppingRefresh = shopping.refresh;
  const houses = useHouseholds({ onListsChanged: shopping.load });
  const housesLoad = houses.load;

  const monthRef = useRef(month);
  monthRef.current = month;

  /* Refs espelham os flags para listeners e callbacks assincronos, que nao
     podem depender do estado sem reassinar. */
  const syncedMonthRef = useRef(null);
  const globalsSyncedRef = useRef(false);

  /* Rede -> estado do mes. Lanca em falha (sem rede): quem chama decide. Os
     fechamentos nao tem mais `.catch` isolado: com [] por falha, o autosave
     apagaria os fechamentos do servidor. Agora ou o mes inteiro sincroniza, ou
     nada sincroniza e fica so exibicao. */
  const loadMonth = useCallback(async (key) => {
    const [data, closings] = await Promise.all([store.load(key), store.loadCardClosings(key)]);
    /* Descarta a resposta se o mes ja mudou — mesma guarda de antes. */
    if (monthRef.current !== key || !data) return;
    const exp = data.expenses;
    const inc = Array.isArray(data.incomes) ? data.incomes : [];
    const clo = Array.isArray(closings) ? closings : [];
    setExpenses(exp);
    setIncomes(inc);
    setCardClosings(clo);
    writeCache(monthKeyFor(key), { expenses: exp, incomes: inc, cardClosings: clo });
    syncedMonthRef.current = key;
    setSyncedMonth(key);
    setOffline(false);
  }, []);

  /* Mostra o mes guardado no aparelho, se houver e se a rede ainda nao trouxe
     a versao fresca. Devolve se havia cache. */
  const hydrateMonth = useCallback(async (key) => {
    const cm = await readCache(monthKeyFor(key));
    if (!cm || monthRef.current !== key || syncedMonthRef.current === key) return !!cm;
    setExpenses(Array.isArray(cm.expenses) ? cm.expenses : []);
    setIncomes(Array.isArray(cm.incomes) ? cm.incomes : []);
    setCardClosings(Array.isArray(cm.cardClosings) ? cm.cardClosings : []);
    return true;
  }, []);

  /* Colecoes globais, tudo-ou-nada. Antes cada uma tinha `.catch(() => [])`:
     uma falha isolada virava [] e o autosave apagava a colecao no servidor. */
  const loadGlobals = useCallback(async () => {
    const [methods, cats, ser, crd, w, wal] = await Promise.all([
      store.loadPaymentMethods(),
      store.loadCategories(),
      store.loadSerasa(),
      store.loadCards(),
      store.loadWishlist(),
      store.loadWallets(),
      shoppingLoad(),
    ]);
    setSavedMethods(methods);
    applyCategories(cats);
    applyWallets(wal);
    setWalletError("");
    setCategoryError("");
    setSerasa(ser);
    setCards(crd);
    setWishlist(w);
    globalsSyncedRef.current = true;
    setGlobalsSynced(true);
    setOffline(false);
  }, [shoppingLoad, applyCategories, applyWallets]);

  useEffect(() => {
    (async () => {
      /* 1) Cache: se o aparelho ja tem dados, a tela aparece na hora. */
      const [cMonths, cMethods, cCats, cCatReg, cSer, cCards, cWish, cWal] = await Promise.all([
        readCache("months"),
        readCache("paymentMethods"),
        readCache("categories"),
        readCache("categoryRegistry"),
        readCache("serasa"),
        readCache("cards"),
        readCache("wishlist"),
        readCache("wallets"),
      ]);
      const cachedInitial = Array.isArray(cMonths) && cMonths.length > 0 ? cMonths[cMonths.length - 1] : null;
      if (cachedInitial) {
        setMonths(cMonths);
        setMonth(cachedInitial);
        monthRef.current = cachedInitial;
        await hydrateMonth(cachedInitial);
        if (!globalsSyncedRef.current) {
          if (Array.isArray(cMethods)) setSavedMethods(cMethods);
          if (Array.isArray(cCats)) applyCategories({ names: cCats, registry: Array.isArray(cCatReg) ? cCatReg : [] });
          if (Array.isArray(cSer)) setSerasa(cSer);
          if (Array.isArray(cCards)) setCards(cCards);
          if (Array.isArray(cWish)) setWishlist(cWish);
          if (Array.isArray(cWal)) applyWallets(cWal);
          await shopping.hydrateFromCache();
        }
        setLoading(false);
      }

      /* 2) Rede, tudo em paralelo (antes era uma fila de awaits). */
      try {
        const list = await store.loadMonths();
        const initial = list.length > 0 ? list[list.length - 1] : monthKey(new Date());
        setMonths(list.length > 0 ? list : [initial]);
        /* So pula para o mes mais recente se a pessoa ainda nao navegou para
           outro enquanto a rede respondia. */
        if (!cachedInitial || monthRef.current === cachedInitial) {
          if (initial !== monthRef.current) {
            setMonth(initial);
            monthRef.current = initial;
            await hydrateMonth(initial);
          }
        }
        await Promise.all([loadMonth(monthRef.current), loadGlobals()]);
      } catch (err) {
        /* 401 ja foi tratado globalmente pelo client (volta ao pareamento) */
        if (err.message !== "unauthorized") {
          if (cachedInitial) setOffline(true);
          else setError("Nao foi possivel carregar seus dados.");
        }
      } finally {
        setLoading(false);
      }
    })();
  }, [loadMonth, loadGlobals, hydrateMonth]);

  /* Recarrega ao voltar do segundo plano. Toda escrita neste backend substitui a
     colecao inteira, entao a web pode ter sobrescrito o mes enquanto o app
     estava fechado — partir de dado fresco estreita bastante essa janela. Se as
     colecoes globais ainda nao sincronizaram (abriu offline), tenta de novo. */
  /* Lembretes: reagendados ao abrir o app e ao voltar a ele, com os dados do
     servidor (conta paga sai da lista). Falha não trava nada: os avisos já
     agendados continuam e o painel Lembretes mostra o erro ao ser aberto. */
  useEffect(() => {
    const resync = () => syncSavedReminders().catch((err) => console.warn("lembretes:", err?.message));
    resync();
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active") resync();
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => {
      if (s !== "active") return;
      Promise.all([
        loadMonth(monthRef.current),
        /* listas da casa: outra pessoa pode ter mexido enquanto o app dormia */
        globalsSyncedRef.current ? shoppingRefresh() : loadGlobals(),
      ]).catch((err) => {
        if (err?.message !== "unauthorized") setOffline(true);
      });
    });
    return () => sub.remove();
  }, [loadMonth, loadGlobals, shoppingRefresh]);

  /* Reforco defensivo: trocar de aba ou de mes nunca pode deixar o scroll preso
     por um arraste que foi interrompido antes de terminar. O cleanup do
     DraggableList ja cobre a desmontagem; isto garante o caso geral. */
  useEffect(() => {
    setDragging(false);
  }, [tab, month]);

  const switchMonth = async (key) => {
    if (key === month) return;
    /* Grava o pendente ANTES de trocar: o snapshot do debounce carrega o mes
       antigo, mas esperar o timer perderia a ultima edicao. Vale tambem para os
       fechamentos, que sao presos ao mes. */
    flushSave();
    flushClosings();
    setMonth(key);
    monthRef.current = key;
    /* Mes ja visitado aparece do cache na hora; sem cache, esvazia (senao a
       tela mostraria o mes anterior com o rotulo do novo) e mostra o spinner. */
    const hadCache = await hydrateMonth(key);
    if (!hadCache && monthRef.current === key) {
      setExpenses([]);
      setIncomes([]);
      setCardClosings([]);
      setLoading(true);
    }
    try {
      await loadMonth(key);
    } catch (err) {
      if (err?.message !== "unauthorized") setOffline(true);
    } finally {
      setLoading(false);
    }
  };

  /* Mesmo calculo da web (meu-caixa.jsx nextMonthKey): o mes seguinte ao ultimo
     que existe, nao ao que esta na tela. */
  const nextMonthKey = useMemo(
    () => addMonths(months.length > 0 ? months[months.length - 1] : month, 1),
    [months, month]
  );

  /* Espelha handleAddNextMonth da web. O servidor copia do mes anterior os
     recorrentes e as parcelas em andamento; o mes chega pronto na resposta,
     entao ja nasce sincronizado (veio da rede) e entra no cache. */
  const createNextMonth = async () => {
    if (creatingMonth) return;
    const target = nextMonthKey;
    setCreatingMonth(true);
    /* O pendente do mes atual grava antes de a tela trocar de mes. */
    flushSave();
    flushClosings();
    try {
      const data = await store.createMonth(target);
      const exp = Array.isArray(data?.expenses) ? data.expenses : [];
      const inc = Array.isArray(data?.incomes) ? data.incomes : [];
      const nextMonths = months.includes(target) ? months : [...months, target];
      setMonths(nextMonths);
      writeCache("months", nextMonths);
      monthRef.current = target;
      syncedMonthRef.current = target;
      setMonth(target);
      setExpenses(exp);
      setIncomes(inc);
      /* Mes novo comeca sem fechamentos — createMonth nao os leva adiante. */
      setCardClosings([]);
      setSyncedMonth(target);
      writeCache(monthKeyFor(target), { expenses: exp, incomes: inc, cardClosings: [] });
    } catch (err) {
      if (err?.message !== "unauthorized") {
        Alert.alert("Não foi possível criar o mês", err?.message || "Tente novamente.");
      }
    } finally {
      setCreatingMonth(false);
    }
  };

  /* Confirmacao: no app nao ha como apagar um mes criado. */
  const confirmCreateMonth = () =>
    Alert.alert(
      `Criar ${monthLabel(nextMonthKey)}?`,
      "Os gastos recorrentes e as parcelas em andamento do mês anterior serão copiados para ele.",
      [
        { text: "Cancelar", style: "cancel" },
        { text: "Criar", onPress: createNextMonth },
      ]
    );

  /* Recarrega tudo, nao so o mes: desejos, listas, serasa e cartoes sao
     colecoes globais e ficariam paradas num puxao de atualizar. E tambem o
     jeito de sair do modo offline depois que a conexao volta. */
  const refresh = async () => {
    setRefreshing(true);
    try {
      await Promise.all([loadGlobals(), loadMonth(monthRef.current)]);
    } catch (err) {
      if (err?.message !== "unauthorized") setOffline(true);
    } finally {
      setRefreshing(false);
    }
  };

  /* Memoizado porque entra no array de dependencias do debounce: um objeto novo
     a cada render reagendaria a gravacao para sempre. */
  const payload = useMemo(() => ({ month, expenses, incomes }), [month, expenses, incomes]);
  /* So grava o que veio da rede: dado de cache nunca chega ao servidor. Ao
     trocar de mes, `syncedMonth` ainda aponta o anterior, entao o novo mes fica
     desligado ate a rede responder — e o pendente do anterior ja foi flushado. */
  const monthSynced = !loading && !error && syncedMonth === month;
  const globalsReady = !loading && !error && globalsSynced;
  /* O servidor mudou estes meses por conta propria (parcela criada, "esta e as
     proximas"): o cache deles ficou velho e nao pode aparecer na proxima troca. */
  const dropMonths = useCallback((list) => {
    if (!Array.isArray(list)) return;
    for (const m of list) dropCache(monthKeyFor(m));
  }, []);

  const flushSave = useDebouncedSave(
    payload,
    (snap) =>
      track(
        store.save(snap.month, { expenses: snap.expenses, incomes: snap.incomes }).then((res) => {
          dropMonths(res?.syncedMonths);
          return res;
        })
      ),
    { enabled: monthSynced }
  );

  /* Rotas que mudam o servidor por conta propria (parcelas de outros meses).
     O efeito fica DEPOIS do autosave de proposito: efeitos rodam na ordem em que
     sao declarados, entao quando a mudanca local e o pedido nascem no mesmo
     render, o autosave ja congelou o estado novo e o flush abaixo grava ESSE
     estado antes da chamada. Chamar flushSave() direto no handler gravaria o
     estado de antes da mudanca. Depois, o mes e recarregado do servidor. */
  useEffect(() => {
    if (!serverOp) return;
    setServerOp(null);
    (async () => {
      try {
        await flushSave();
        const changed = await serverOp.run();
        dropMonths(changed);
        await loadMonth(monthRef.current);
      } catch (err) {
        if (err?.message !== "unauthorized") Alert.alert(serverOp.failTitle, err?.message || "Tente novamente.");
      }
    })();
  }, [serverOp, flushSave, dropMonths, loadMonth]);

  /* Serasa e colecao GLOBAL (sem mes) e tem endpoint proprio, entao seu
     autosave e separado do payload mensal. */
  const flushSerasa = useDebouncedSave(
    serasa,
    (snap) => track(store.saveSerasa(snap)),
    { enabled: globalsReady }
  );

  const setterFor = (mode) =>
    ({
      expense: setExpenses,
      income: setIncomes,
      serasa: setSerasa,
      card: setCards,
      closing: setCardClosings,
      wish: setWishlist,
    })[mode];

  /* Cartoes tambem e colecao GLOBAL, com endpoint proprio. */
  const flushCards = useDebouncedSave(
    cards,
    (snap) => track(store.saveCards(snap)),
    { enabled: globalsReady }
  );

  /* Fechamentos sao do mes: o payload carrega o mes junto para o endpoint saber
     onde gravar, igual ao payload mensal de gastos/ganhos. */
  const closingsPayload = useMemo(
    () => ({ month, cardClosings }),
    [month, cardClosings]
  );
  const flushClosings = useDebouncedSave(
    closingsPayload,
    (snap) => track(store.saveCardClosings(snap.month, snap.cardClosings)),
    { enabled: monthSynced }
  );

  const flushWishlist = useDebouncedSave(
    wishlist,
    (snap) => track(store.saveWishlist(snap)),
    { enabled: globalsReady }
  );
  /* Mercado e Farmácia nao tem autosave: cada toque ja e uma chamada por item
     (hooks/useShopping.js). */

  /* O cache acompanha o estado ja sincronizado, para refletir as edicoes feitas
     online na proxima abertura. Gravado so depois da rede: nunca um cache
     reescrevendo outro. */
  useEffect(() => {
    if (!monthSynced) return;
    writeCache(monthKeyFor(month), { expenses, incomes, cardClosings });
  }, [monthSynced, month, expenses, incomes, cardClosings]);

  useEffect(() => {
    if (!globalsReady) return;
    writeCache("serasa", serasa);
    writeCache("cards", cards);
    writeCache("wishlist", wishlist);
  }, [globalsReady, serasa, cards, wishlist]);

  /* Editar so com tudo sincronizado. Offline (ou no segundo entre o cache e a
     rede), o toque avisa em vez de abrir o modal: a edicao nao teria como ser
     gravada e seria apagada quando a rede trouxesse a versao do servidor. */
  const editable = monthSynced && globalsReady;

  /* Antes de reiniciar o app para aplicar uma atualizacao: grava e ESPERA tudo
     o que estiver pendente (o reload descarta a memoria). */
  const flushAll = () =>
    Promise.allSettled([
      flushSave(),
      flushClosings(),
      flushSerasa(),
      flushCards(),
      flushWishlist(),
    ]);
  useAutoUpdate(flushAll);
  const guard = (fn) => (...args) => {
    if (!editable) {
      Alert.alert(
        offline ? "Sem conexão" : "Atualizando",
        offline
          ? "Você está vendo os dados salvos no aparelho. Conecte-se à internet e puxe a tela para baixo para editar."
          : "Seus dados estão sendo atualizados. Tente de novo em instantes."
      );
      return undefined;
    }
    return fn(...args);
  };

  /* So Desejos passa por aqui; Mercado e Farmacia sao o ShoppingTab. */
  const listSetter = () => setWishlist;
  const listItems = () => wishlist;

  const saveListItem = (data, id) => {
    listSetter(listModal.kind)((prev) =>
      id ? prev.map((i) => (i.id === id ? { ...i, ...data } : i)) : [...prev, { id: uid(), ...data, doneAt: null }]
    );
    setListModal(null);
  };

  /* Item marcado (desejo realizado, item de Mercado ou Farmacia comprado) ganha
     uma data DENTRO do mes aberto (hoje no corrente, ultimo dia num passado,
     dia 1 num futuro): aparece no mes em que foi marcado e nao se repete no
     seguinte. */
  const toggleListDone = (kind, id) => {
    const doneAt = doneDateForMonth(month);
    listSetter(kind)((prev) => prev.map((i) => (i.id === id ? { ...i, doneAt: i.doneAt ? null : doneAt } : i)));
  };


  const saveCard = (data, id) => {
    setCards((prev) =>
      id ? prev.map((c) => (c.id === id ? { ...c, ...data } : c)) : [...prev, { id: uid(), ...data }]
    );
    setCardModal(null);
  };

  const saveClosing = (data, id) => {
    setCardClosings((prev) =>
      id
        ? prev.map((c) => (c.id === id ? { ...c, ...data } : c))
        : [...prev, { id: uid(), createdAt: new Date().toISOString(), ...data }]
    );
    setClosingModal(null);
  };

  /* `scopeChoice` ("only" | "next") vem do ScopeModal; `modeArg` tambem, porque
     o modal do formulario ja foi fechado quando a pergunta e respondida.
     Espelho de saveEntry em meu-caixa.jsx. */
  const saveEntry = (data, id, scopeChoice, modeArg) => {
    const mode = modeArg || modal.mode;
    const set = setterFor(mode);

    if (id && mode === "expense") {
      const current = expenses.find((e) => e.id === id);
      const changes = current ? installmentChanges(current, data) : null;
      if (changes && !scopeChoice) {
        setModal(null);
        setScope({ kind: "edit", item: current, data, changes });
        return;
      }
      if (changes && scopeChoice === "next") {
        const { installmentGroup, installmentNumber } = current;
        setServerOp({
          failTitle: "Não foi possível alterar as próximas parcelas",
          run: () => store.updateInstallmentsFrom(installmentGroup, installmentNumber, changes),
        });
      }
    }

    if (id) set((prev) => prev.map((e) => (e.id === id ? { ...e, ...data } : e)));
    else set((prev) => [...prev, buildNewEntry(mode, data, uid())]);
    setModal(null);

    if (mode === "expense") registerTypedMethod(data.paymentMethod);
  };

  /* Forma de pagamento nova (digitada no formulario ou dita a assistente) entra
     no cadastro da conta (web: saveEntry em meu-caixa.jsx). 409 = ja
     cadastrada: ignorado, como pede a regra; qualquer outra falha avisa. */
  const registerTypedMethod = (name) => {
    const typed = String(name || "").trim();
    const known = allPaymentMethods(extraPaymentMethods).some((p) => p.toLowerCase() === typed.toLowerCase());
    if (!typed || known) return;
    store
      .createPaymentMethod({ name: typed })
      .then(reloadPaymentMethods)
      .catch((err) => {
        if (err?.status === 409 || err?.message === "unauthorized") return;
        Alert.alert("Forma de pagamento não cadastrada", `O gasto foi salvo, mas “${typed}” não entrou no cadastro: ${err?.message || "tente de novo."}`);
      });
  };

  /* Confirmar da assistente: o mesmo caminho do formulario (o autosave grava).
     Devolve se aplicou — offline ou sincronizando, avisa e nao marca o cartao. */
  const confirmAssistantEntry = (kind, data) => {
    if (!editable) {
      Alert.alert(
        offline ? "Sem conexão" : "Atualizando",
        offline ? "Conecte-se à internet e puxe a tela para baixo antes de confirmar." : "Seus dados estão sendo atualizados. Tente de novo em instantes."
      );
      return false;
    }
    if (kind === "expense" || kind === "income") {
      setterFor(kind)((prev) => [...prev, buildNewEntry(kind, data, uid())]);
      if (kind === "expense") registerTypedMethod(data.paymentMethod);
    } else if (kind === "wish") {
      setWishlist((prev) => [...prev, { id: uid(), ...data, doneAt: null }]);
    } else {
      /* Mercado/Farmacia: vai para a lista padrao do tipo, por item. A falha
         vira Alert e recarga no useShopping. */
      const { quantity, ...rest } = data;
      shopping
        .createItem(defaultListId(kind), { id: uid(), ...rest })
        .catch((err) => console.warn("assistente/compras:", err?.message));
    }
    return true;
  };

  const removeEntry = (target = confirming, scopeChoice) => {
    const { mode, item } = target;
    if (mode === "expense" && hasNextParcels(item) && !scopeChoice) {
      setConfirming(null);
      setScope({ kind: "delete", item });
      return;
    }
    setterFor(mode)((prev) => prev.filter((e) => e.id !== item.id));
    if (scopeChoice === "next") {
      const { installmentGroup, installmentNumber } = item;
      setServerOp({
        failTitle: "Não foi possível excluir as próximas parcelas",
        run: () => store.deleteInstallmentsFrom(installmentGroup, installmentNumber),
      });
    }
    setConfirming(null);
  };

  const answerScope = (choice) => {
    const s = scope;
    setScope(null);
    if (!s || !choice) return;
    if (s.kind === "edit") saveEntry(s.data, s.item.id, choice, "expense");
    else removeEntry({ mode: "expense", item: s.item }, choice);
  };

  /* Aba Parcelados: sempre da rede ao entrar (e a visao de todos os meses). */
  const loadInstallmentsView = useCallback(async () => {
    setInstallmentsError("");
    try {
      setInstallments(await store.loadInstallments());
    } catch (err) {
      if (err?.message !== "unauthorized") setInstallmentsError(err?.message || "Não foi possível carregar as compras parceladas.");
    }
  }, []);

  useEffect(() => {
    if (tab !== "parcelados") return;
    setInstallments(null);
    loadInstallmentsView();
  }, [tab, loadInstallmentsView]);

  /* ---------- formas de pagamento (cadastro) ---------- */
  const loadRegistry = useCallback(async () => {
    setRegistryError("");
    try {
      setRegistry(await store.loadPaymentRegistry());
    } catch (err) {
      if (err?.message !== "unauthorized") setRegistryError(err?.message || "Não foi possível carregar as formas de pagamento.");
    }
  }, []);

  useEffect(() => {
    if (tab === "config") loadRegistry();
  }, [tab, loadRegistry]);

  /* Casas: carregadas ao abrir Ajustes ou as listas (o menu da lista oferece
     "Compartilhar com a casa"). A falha fica em houses.error, mostrada no
     painel Casa com "Tentar novamente". */
  useEffect(() => {
    if (tab === "config" || isListTab(tab)) {
      housesLoad().catch((err) => console.warn("casas:", err?.message));
    }
  }, [tab, housesLoad]);

  /* Nomes dos seletores + cadastro, depois de qualquer mudanca. */
  const reloadPaymentMethods = useCallback(async () => {
    const [methods] = await Promise.all([store.loadPaymentMethods(), loadRegistry()]);
    setSavedMethods(methods);
  }, [loadRegistry]);

  /* Erros sobem para o painel, que mostra a mensagem do servidor (409 incluso). */
  const createPaymentMethod = async (body) => {
    await store.createPaymentMethod(body);
    await reloadPaymentMethods();
  };

  /* Renomear troca o nome em gastos, saldos e fechamentos NO SERVIDOR. Antes,
     grava tudo o que esta pendente; depois, recarrega o mes e as colecoes —
     senao o autosave mandaria de volta o nome antigo. */
  const updatePaymentMethod = async (id, changes) => {
    const current = (registry || []).find((r) => r.id === id);
    const renaming = typeof changes.name === "string" && current && changes.name !== current.name;
    if (renaming) await flushAll();
    await store.updatePaymentMethod(id, changes);
    if (renaming) {
      await Promise.all([loadGlobals(), loadMonth(monthRef.current), loadRegistry()]);
    } else {
      await reloadPaymentMethods();
    }
  };

  /* ---------- categorias (cadastro) ----------
     Mesmo roteiro das formas de pagamento: renomear troca o nome nos gastos NO
     SERVIDOR, entao grava o pendente antes e recarrega o mes depois. */
  const reloadCategories = useCallback(async () => {
    setCategoryError("");
    try {
      applyCategories(await store.loadCategories());
    } catch (err) {
      if (err?.message !== "unauthorized") setCategoryError(err?.message || "Não foi possível carregar as categorias.");
    }
  }, [applyCategories]);

  /* Carteiras: o lancamento guarda o id, entao renomear nao mexe em gasto
     nenhum — basta recarregar o cadastro. */
  const reloadWallets = useCallback(async () => {
    setWalletError("");
    try {
      applyWallets(await store.loadWallets());
    } catch (err) {
      if (err?.message !== "unauthorized") setWalletError(err?.message || "Não foi possível carregar as carteiras.");
    }
  }, [applyWallets]);
  const createWallet = async (body) => {
    await store.createWallet(body);
    applyWallets(await store.loadWallets());
  };
  const updateWallet = async (id, changes) => {
    await store.updateWallet(id, changes);
    applyWallets(await store.loadWallets());
  };

  /* Tipos de lista: vêm com as listas (GET /api/shopping/lists). Em
     Configurações recarregam junto, para o painel mostrar o erro, se houver. */
  const [listTypesError, setListTypesError] = useState("");
  const reloadListTypes = useCallback(async () => {
    setListTypesError("");
    try {
      await shoppingLoad();
    } catch (err) {
      if (err?.message !== "unauthorized") setListTypesError(err?.message || "Não foi possível carregar os tipos de lista.");
    }
  }, [shoppingLoad]);

  useEffect(() => {
    if (tab === "config") {
      reloadCategories();
      reloadWallets();
      reloadListTypes();
    }
  }, [tab, reloadCategories, reloadWallets, reloadListTypes]);

  const createCategory = async (body) => {
    await store.createCategory(body);
    applyCategories(await store.loadCategories());
  };

  const updateCategory = async (id, changes) => {
    const current = (categoryRegistry || []).find((r) => r.id === id);
    const renaming = typeof changes.name === "string" && current && changes.name !== current.name;
    if (renaming) await flushAll();
    await store.updateCategory(id, changes);
    if (renaming) {
      await Promise.all([loadGlobals(), loadMonth(monthRef.current)]);
    } else {
      applyCategories(await store.loadCategories());
    }
  };

  /* Toque numa compra: vai para o mes da proxima parcela em aberto, na aba Gastos. */
  const openPurchaseMonth = (m) => {
    if (m && months.includes(m)) switchMonth(m);
    setTab("gastos");
  };

  /* Recebe a lista JA agrupada e ordenada pela aba, nao a colecao inteira: e o
     grupo visivel que define a nova ordem. */
  const moveExpense = (groupItems, id, direction) => {
    const orderById = reorderWithin(groupItems, id, direction);
    if (!orderById) return;  // ja estava na ponta
    setExpenses((prev) => applyOrder(prev, orderById));
  };

  /* A ordem aqui importa e o web nao precisa dela: la nao ha debounce, entao a
     gravacao do mes ja aconteceu. Aqui, um PUT pendente carrega o array do mes
     ANTIGO com o gasto ainda dentro — se disparasse depois do move, o servidor
     apagaria o mes e reinseriria o gasto, desfazendo tudo. Por isso: grava o
     pendente, move, e so entao tira do estado local. */
  /* Arraste devolve a sequencia completa de ids do grupo; vira o mesmo mapa
     denso que as setas (orderFromSequence) e aplica so nesses ids. */
  const reorderExpenses = (orderedIds) =>
    setExpenses((prev) => applyOrder(prev, orderFromSequence(orderedIds)));

  /* Fechamento pago: a data cai DENTRO do mes do fechamento (hoje no corrente,
     ultimo dia num passado, dia 1 num futuro). O autosave dos fechamentos grava. */
  const toggleClosingPaid = (id) => {
    const paidAt = doneDateForMonth(month);
    setCardClosings((prev) => prev.map((c) => (c.id === id ? { ...c, paidAt: c.paidAt ? null : paidAt } : c)));
  };

  const reorderClosings = (orderedIds) =>
    setCardClosings((prev) => applyOrder(prev, orderFromSequence(orderedIds)));

  /* Mesma ideia para as demais listas: a aba manda a sequencia nova do grupo/
     secao visivel e aqui vira `order` denso. Serasa reordena dentro da categoria;
     ganhos e a lista plana inteira; wish/mercado/farmacia reordenam os pendentes. */
  const reorderSerasa = (orderedIds) =>
    setSerasa((prev) => applyOrder(prev, orderFromSequence(orderedIds)));

  const reorderIncomes = (orderedIds) =>
    setIncomes((prev) => applyOrder(prev, orderFromSequence(orderedIds)));

  const reorderList = (kind, orderedIds) =>
    listSetter(kind)((prev) => applyOrder(prev, orderFromSequence(orderedIds)));

  const moveToMonth = async (item, targetMonth) => {
    flushSave();
    await store.moveExpenseToMonth(item.id, targetMonth);
    setExpenses((prev) => prev.filter((e) => e.id !== item.id));
    setModal(null);
  };

  /* Prioridade e decisao do mes: troca no estado e o autosave grava (web:
     togglePriority em meu-caixa.jsx). */
  const togglePriority = (item) =>
    setExpenses((prev) => prev.map((e) => (e.id === item.id ? { ...e, priority: !e.priority } : e)));

  const togglePaid = (mode, id) =>
    setterFor(mode)((prev) =>
      prev.map((e) => (e.id === id ? { ...e, paidAt: e.paidAt ? null : todayISO() } : e))
    );

  /* As ja gravadas no banco (de QUALQUER mes) somadas as do mes carregado, para
     que uma categoria criada uma vez continue na lista depois — e para que uma
     criada agora apareca antes mesmo do proximo boot. Mesmo tratamento que
     extraMethods logo abaixo. */
  const extraCategories = useMemo(() => {
    const known = knownCategoryNames("expense");
    const all = [...savedCategories, ...expenses.map((e) => e.category)];
    return [...new Set(all.filter((c) => c && !known.has(c)))].sort();
  }, [savedCategories, expenses, categoryRegistry]);

  const extraSerasaCategories = useMemo(() => {
    const known = knownCategoryNames("debt");
    return [...new Set(serasa.map((s) => s.category).filter((c) => c && !known.has(c)))].sort();
  }, [serasa, categoryRegistry]);

  const extraPaymentMethods = useMemo(() => {
    const known = new Set(PAYMENT_METHODS);
    const all = [...savedMethods, ...expenses.map((e) => e.paymentMethod)];
    return [...new Set(all.filter((p) => p && !known.has(p)))].sort();
  }, [savedMethods, expenses]);

  const spent = useMemo(() => spentByPaymentMethod(expenses), [expenses]);
  const upfront = useMemo(() => upfrontByPaymentMethod(expenses), [expenses]);
  const cardsWithUsage = useMemo(
    () => buildCardsWithUsage(cards, spent, month, upfront),
    [cards, spent, month, upfront]
  );
  const unregistered = useMemo(() => unregisteredMethodSpend(cards, spent), [cards, spent]);

  /* Item de compra entra na calculadora pelo total (preco x quantidade). */
  const shopItemsOf = (kind) =>
    shopping.shop.items.filter((i) => i.kind === kind).map((i) => ({ id: i.id, value: itemTotal(i) }));

  /* Colecoes que a calculadora le. Cartao soma o gasto dele no mes aberto;
     parcela de Parcelados e a propria linha de gasto (bucket "expense"). */
  const selBuckets = useMemo(
    () => ({
      expense: expenses,
      income: incomes,
      closing: cardClosings,
      card: cardsWithUsage.map((c) => ({ id: c.id, value: c.spent })),
      wish: wishlist,
      mercado: shopItemsOf("mercado"),
      farmacia: shopItemsOf("farmacia"),
      lista: shopping.shop.items.filter((i) => !isBuiltinKind(i.kind)).map((i) => ({ id: i.id, value: itemTotal(i) })),
      serasa,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [expenses, incomes, cardClosings, cardsWithUsage, wishlist, shopping.shop.items, serasa]
  );

  const stats = useMemo(
    () => selectionStats(selectedKeys, Object.entries(selBuckets), month),
    [selectedKeys, selBuckets, month]
  );

  /* Toda aba com itens soma; so Inicio e Configuracoes ficam sem o botao. A
     barra, uma vez aberta, segue visivel em qualquer aba e mes. */
  const fabVisible = !selecting && tab !== "overview" && tab !== "config";
  /* A barra de abas e irma do scroll (nao fica por cima), entao o espaco extra
     e so o do FAB ou da barra de soma, que flutuam acima dela. */
  /* A assistente fica em todas as abas, menos durante a soma e o arraste. */
  const assistantFabVisible = !selecting && !dragging;
  const bottomGap = (selecting ? barHeight + 10 : fabVisible ? 56 + 14 : 0) + (assistantFabVisible ? ASSISTANT_FAB_SPACE : 0);

  /* O retrato guarda o valor visto ao marcar: e ele que conta depois que a
     pessoa troca de mes. `fallback` cobre quem nao esta na colecao (nunca
     deveria acontecer, mas a soma nao pode virar NaN). */
  const selProps = (kind) => ({
    selecting,
    isSelected: (id) => selectedKeys.has(selKey(kind, id, month)),
    onToggleSelect: (id, fallback = 0) => {
      const it = (selBuckets[kind] || []).find((x) => x.id === id);
      setSelectedKeys((prev) => toggleKey(prev, kind, id, month, it ? it.value : fallback));
    },
  });


  /* Recebido e gasto de cada carteira ativa (core/wallets.js). */
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const wallets = useMemo(() => walletTotals(incomes, expenses), [incomes, expenses, walletRegistry]);



  /* ---------- estrutura (kit mobile): 5 abas embaixo + sub-abas ---------- */
  const section = sectionOfTab(tab).id;
  /* Ultima sub-aba visitada em cada secao: voltar para "Mais" reabre Mercado,
     se foi la que a pessoa estava. */
  const lastTabBySection = useRef({});
  useEffect(() => {
    lastTabBySection.current[sectionOfTab(tab).id] = tab;
  }, [tab]);
  const goSection = (s) => setTab(lastTabBySection.current[s.id] || s.tabs[0]);

  /* Voltar do Android: fora do Inicio, volta para ele em vez de fechar o app.
     As folhas (Modal) tratam o proprio voltar com onRequestClose. */
  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (selecting) {
        setSelecting(false);
        setSelectedKeys(new Map());
        return true;
      }
      if (tab !== "overview") {
        setTab("overview");
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [tab, selecting]);

  /* Preferencias do aparelho (ui/theme.js): olho e carteira da Sobra. O fmt le
     a flag durante este render (ver setHideValues em core/format.js). */
  const { prefs, setPref, colors, dark } = useTheme();
  setHideValues(prefs.hideValues);

  /* Aviso "Gasto marcado como pago · Desfazer" + destaque da linha por ~5s. */
  const [toast, setToast] = useState(null); // {message, undo}
  const [highlightId, setHighlightId] = useState(null);
  const toastTimer = useRef(null);
  const dismissToast = useCallback(() => {
    clearTimeout(toastTimer.current);
    setToast(null);
    setHighlightId(null);
  }, []);
  useEffect(() => () => clearTimeout(toastTimer.current), []);
  useEffect(() => dismissToast(), [tab, month, dismissToast]);

  const markPaid = (mode, item) => {
    togglePaid(mode, item.id);
    if (item.paidAt) return dismissToast(); // desmarcar nao precisa de aviso
    clearTimeout(toastTimer.current);
    setHighlightId(item.id);
    setToast({
      message: mode === "serasa" ? "Dívida marcada como paga" : "Gasto marcado como pago",
      undo: () => setterFor(mode)((prev) => prev.map((e) => (e.id === item.id ? { ...e, paidAt: null } : e))),
    });
    toastTimer.current = setTimeout(() => {
      setToast(null);
      setHighlightId(null);
    }, 5000);
  };

  /* "Finalizar compra" com gasto cria o gasto NO SERVIDOR. O mes na tela e
     gravado por substituicao total (autosave), entao: grava o pendente antes,
     e recarrega o mes depois — senao o proximo autosave apagaria o gasto novo.
     Se a recarga falhar, o mes fica so leitura (nao sincronizado) ate a pessoa
     puxar a tela: editar sobre o retrato antigo perderia o gasto. */
  const checkoutShopping = async (listId, body) => {
    if (body.createExpense) await flushSave();
    const out = await shopping.checkout(listId, body);
    if (body.createExpense) {
      dropMonths([body.month]);
      try {
        await loadMonth(monthRef.current);
      } catch (err) {
        syncedMonthRef.current = null;
        setSyncedMonth(null);
        setOffline(true);
        Alert.alert("Compra finalizada", "O gasto foi lançado, mas o mês não recarregou. Puxe a tela para baixo para atualizar.");
      }
    }
    return out;
  };

  /* Notas fiscais: com "lançar como gasto", o gasto nasce (ou some, ao apagar a
     nota) NO SERVIDOR — o mesmo cuidado do checkout: grava o pendente do mês
     aberto antes e recarrega depois; se a recarga falhar, o mês fica só leitura.
     `receiptsVersion` recarrega o raio-X da visão geral. */
  const [receiptsOpen, setReceiptsOpen] = useState(false);
  const [pricesOpen, setPricesOpen] = useState(false);
  const [pantryOpen, setPantryOpen] = useState(false);
  const [receiptsVersion, setReceiptsVersion] = useState(0);
  const afterReceiptChange = async (changedMonth, expenseTouched, title) => {
    setReceiptsVersion((v) => v + 1);
    if (expenseTouched) {
      dropMonths([changedMonth]);
      if (changedMonth === monthRef.current) {
        try {
          await loadMonth(monthRef.current);
        } catch (err) {
          syncedMonthRef.current = null;
          setSyncedMonth(null);
          setOffline(true);
          Alert.alert(title, "O gasto foi atualizado, mas o mês não recarregou. Puxe a tela para baixo para atualizar.");
        }
      }
    }
    await shopping.load().catch((err) => Alert.alert(title, `A lista não recarregou: ${err.message}`));
  };
  const saveReceipt = async (body) => {
    if (body.createExpense) await flushSave();
    const out = await store.saveReceipt(body);
    await afterReceiptChange(out.month, !!out.expenseCreated, "Nota salva");
    return out;
  };
  const deleteReceipt = async (r) => {
    if (r.expenseId) await flushSave();
    const out = await store.deleteReceipt(r.id);
    await afterReceiptChange(out.month, !!out.expenseDeleted, "Nota apagada");
    return out;
  };

  /* Aviso com "Desfazer" para mover/juntar/arquivar listas; undo nulo = so o aviso. */
  const showUndo = (message, undo) => {
    clearTimeout(toastTimer.current);
    setHighlightId(null);
    setToast({ message, undo });
    toastTimer.current = setTimeout(() => setToast(null), 6000);
  };

  const closingSuggestions = useMemo(
    () => [
      ...new Set(
        [
          ...(registry || []).filter((r) => !r.archived && r.kind === "card").map((r) => r.name),
          ...cards.map((c) => c.paymentMethod),
          ...cardClosings.map((c) => c.cardName),
        ].filter(Boolean)
      ),
    ],
    [registry, cards, cardClosings]
  );

  const signOutNow = () => {
    flushSave();
    flushSerasa();
    flushCards();
    flushClosings();
    flushWishlist();
    onSignOut();
  };

  const kindOf = (t) => (t === "desejos" ? "wish" : t);
  /* Abas dos tipos de lista cadastrados (Configurações › Tipos de lista). */
  const typeTabs = useMemo(() => customTabs(shopping.shop.types, shopping.shop.lists), [shopping.shop.types, shopping.shop.lists]);
  /* A aba de um tipo que foi arquivado (ou de uma casa de onde a pessoa saiu)
     volta para Mercado. Só depois de as listas chegarem: no boot, types vem vazio. */
  const typesLoaded = shopping.shop.lists.length > 0;
  useEffect(() => {
    if (typesLoaded && tab.startsWith("lista:") && !typeTabs.some((t) => tabOfKind(t.id) === tab)) setTab("mercado");
  }, [typesLoaded, tab, typeTabs]);
  const subTabs =
    section === "lancamentos" ? (
      <Segmented
        value={tab}
        onChange={setTab}
        options={[
          { value: "gastos", label: "Gastos", icon: ReceiptText },
          { value: "ganhos", label: "Ganhos", icon: Wallet },
          { value: "parcelados", label: "Parcelados", icon: Layers },
        ]}
      />
    ) : section === "cartoes" ? (
      <Segmented value={tab} onChange={setTab} options={[{ value: "cartoes", label: "Saldos", icon: CreditCard }, { value: "fechamento", label: "Fechamentos", icon: CalendarCheck }]} />
    ) : section === "mais" && tab !== "config" ? (
      <Segmented
        value={tab}
        onChange={setTab}
        options={[
          { value: "desejos", label: "Desejos", icon: Heart },
          { value: "mercado", label: "Mercado", icon: ShoppingCart },
          { value: "farmacia", label: "Farmácia", icon: Pill },
        ]}
      />
    ) : null;
  const typeChips =
    section === "mais" && tab !== "config" ? (
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }} className="-mt-2 mb-4">
        {typeTabs.map((t) => (
          <FilterChip
            key={t.id}
            icon={iconFor(t.icon)}
            label={t.name}
            active={tab === tabOfKind(t.id)}
            chevron={false}
            onPress={() => setTab(tabOfKind(t.id))}
          />
        ))}
        <FilterChip icon={ListPlus} label={typeTabs.length ? "Novo tipo" : "Novo tipo de lista"} chevron={false} onPress={() => setTab("config")} />
      </ScrollView>
    ) : null;

  const content = loading ? (
    <LoadingSkeleton />
  ) : tab === "overview" ? (
    <OverviewTab
      expenses={expenses}
      incomes={incomes}
      wallet={walletPrefId(prefs.wallet)}
      onWalletChange={(w) => setPref("wallet", w)}
      wallets={wallets}
      onEditItem={guard((kind, item) => setModal({ mode: kind, item }))}
      onGo={setTab}
      /* conta comecando: nenhum lancamento e um mes so */
      welcome={!offline && expenses.length === 0 && incomes.length === 0 && months.length <= 1}
      onNewIncome={guard(() => setModal({ mode: "income", item: null }))}
      onNewExpense={guard(() => setModal({ mode: "expense", item: null }))}
      month={month}
      receiptsVersion={receiptsVersion}
      onOpenReceipts={guard(() => setReceiptsOpen(true))}
      onOpenPrices={() => setPricesOpen(true)}
      onOpenPantry={() => setPantryOpen(true)}
    />
  ) : tab === "gastos" ? (
    <GastosTab
      {...selProps("expense")}
      expenses={expenses}
      total={totalOf(expenses)}
      onAdd={guard(() => setModal({ mode: "expense", item: null }))}
      onEdit={guard((e) => setModal({ mode: "expense", item: e }))}
      onDelete={guard((e) => setConfirming({ mode: "expense", item: e }))}
      onTogglePaid={guard((e) => markPaid("expense", e))}
      onTogglePriority={guard(togglePriority)}
      onMove={editable ? moveExpense : undefined}
      onReorder={editable ? reorderExpenses : undefined}
      onDragChange={setDragging}
      extraPaymentMethods={extraPaymentMethods}
      highlightId={highlightId}
    />
  ) : tab === "ganhos" ? (
    <GanhosTab
      {...selProps("income")}
      incomes={incomes}
      onAdd={guard(() => setModal({ mode: "income", item: null }))}
      onEdit={guard((i) => setModal({ mode: "income", item: i }))}
      onDelete={guard((i) => setConfirming({ mode: "income", item: i }))}
      onReorder={editable ? reorderIncomes : undefined}
      onDragChange={setDragging}
    />
  ) : tab === "parcelados" ? (
    /* Ramo proprio ANTES do ChecklistTab, que e o ramo padrao do ternario. */
    <ParceladosTab {...selProps("expense")} purchases={installments} month={month} error={installmentsError} onRetry={loadInstallmentsView} onOpenMonth={openPurchaseMonth} />
  ) : tab === "serasa" ? (
    <SerasaTab
      {...selProps("serasa")}
      serasa={serasa}
      onAdd={guard(() => setModal({ mode: "serasa", item: null }))}
      onEdit={guard((x) => setModal({ mode: "serasa", item: x }))}
      onDelete={guard((x) => setConfirming({ mode: "serasa", item: x }))}
      onTogglePaid={guard((x) => markPaid("serasa", x))}
      onReorder={editable ? reorderSerasa : undefined}
      onDragChange={setDragging}
      highlightId={highlightId}
    />
  ) : tab === "cartoes" ? (
    <CartoesTab
      {...selProps("card")}
      cards={cardsWithUsage}
      unregistered={unregistered}
      month={month}
      canAdd={canAddCard(cards, extraPaymentMethods)}
      /* onAdd() sem argumento: a forma nua passaria o evento como presetMethod */
      onAdd={guard((preset) => setCardModal({ item: null, presetMethod: typeof preset === "string" ? preset : undefined }))}
      onEdit={guard((c) => setCardModal({ item: c }))}
      onUpdateBalance={guard((c) => setCardModal({ item: c, balance: true }))}
      onDelete={guard((c) => setConfirming({ mode: "card", item: c }))}
    />
  ) : tab === "fechamento" ? (
    <FechamentoTab
      {...selProps("closing")}
      items={cardClosings}
      month={month}
      onAdd={guard(() => setClosingModal({ item: null }))}
      onEdit={guard((it) => setClosingModal({ item: it }))}
      onDelete={guard((it) => setConfirming({ mode: "closing", item: it }))}
      onTogglePaid={guard((it) => toggleClosingPaid(it.id))}
      onReorder={editable ? reorderClosings : undefined}
      onDragChange={setDragging}
    />
  ) : tab === "config" ? (
    <SettingsTab
      email={email}
      onSignOut={signOutNow}
      onAccountDeleted={onSignOut}
      onBeforeReload={flushAll}
      registry={registry}
      registryError={registryError}
      onRetryRegistry={loadRegistry}
      onCreateMethod={createPaymentMethod}
      onUpdateMethod={updatePaymentMethod}
      categoryRegistry={categoryRegistry}
      categoryError={categoryError}
      onRetryCategories={reloadCategories}
      onCreateCategory={createCategory}
      onUpdateCategory={updateCategory}
      wallets={walletRegistry}
      walletError={walletError}
      onRetryWallets={reloadWallets}
      onCreateWallet={createWallet}
      onUpdateWallet={updateWallet}
      listTypes={shopping.shop.lists.length > 0 ? shopping.shop.types.filter((t) => t.mine !== false) : null}
      listTypesError={listTypesError}
      onRetryListTypes={reloadListTypes}
      onCreateListType={shopping.createType}
      onUpdateListType={shopping.updateType}
      houses={houses}
    />
  ) : isListTab(tab) ? (
    <ShoppingTab
      key={tab}
      kind={kindOfTab(tab)}
      {...selProps(isBuiltinKind(tab) ? tab : "lista")}
      shop={shopping.shop}
      actions={shopping}
      month={month}
      paymentMethods={allPaymentMethods(extraPaymentMethods)}
      guard={guard}
      editable={editable}
      showUndo={showUndo}
      onCheckout={checkoutShopping}
      onOpenReceipts={() => setReceiptsOpen(true)}
      onOpenPrices={() => setPricesOpen(true)}
      onOpenPantry={() => setPantryOpen(true)}
      households={houses.households}
      me={houses.me || email}
    />
  ) : (
    <ChecklistTab
      key={tab}
      kind={kindOf(tab)}
      {...selProps(kindOf(tab))}
      items={listItems(kindOf(tab))}
      month={month}
      onAdd={guard(() => setListModal({ kind: kindOf(tab), item: null }))}
      onEdit={guard((i) => setListModal({ kind: kindOf(tab), item: i }))}
      onDelete={guard((i) => setConfirming({ mode: kindOf(tab), item: i }))}
      onToggleDone={guard((i) => toggleListDone(kindOf(tab), i.id))}
      /* Só Mercado tem "Limpar", como na web — Farmácia não recebe o handler. */
      onReorder={editable ? (ids) => reorderList(kindOf(tab), ids) : undefined}
      onDragChange={setDragging}
    />
  );

  const overlayBottom = 10;

  return (
    <View className="flex-1 bg-canvas">
      <AppHeader
        months={months}
        month={month}
        nextMonthKey={nextMonthKey}
        onChangeMonth={switchMonth}
        onAddNextMonth={guard(confirmCreateMonth)}
        creatingMonth={creatingMonth}
        monthDisabled={loading && months.length === 0}
        hideValues={prefs.hideValues}
        onToggleHide={() => setPref("hideValues", (v) => !v)}
        email={email}
        onOpenSettings={() => setTab("config")}
        saveStatus={saveStatus}
      />

      <View className="flex-1">
        {/* KeyboardAwareScrollView, nao ScrollView: rola sozinho ate o campo
            focado (busca). No Android edge-to-edge o adjustResize da janela nao
            encolhe nada, entao sem isto um campo no meio da tela fica embaixo do
            teclado. style em vez de className: componente de fora do RN, o
            NativeWind nao o registra. */}
        <KeyboardAwareScrollView
          style={{ flex: 1 }}
          scrollEnabled={!dragging}
          bottomOffset={16}
          /* Sem isto, com o teclado da busca aberto o PRIMEIRO toque em qualquer
             botao e consumido dispensando o teclado — o classico "tem que tocar
             duas vezes". */
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 6, paddingBottom: 24 + bottomGap }}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.positive} colors={[colors.forest2]} progressBackgroundColor={colors.surface} />}
        >
          {error ? <Text className="font-brand text-[14px] text-coral text-center py-8">{error}</Text> : null}

          {offline && !loading && !error ? (
            <View className="flex-row items-center gap-2.5 rounded-[14px] border border-champagne/50 bg-tint-gold px-4 py-3 mb-3">
              <WifiOff size={17} color={colors.gold} />
              <Text className="font-brand text-[12px] text-gold flex-1 leading-[17px]">
                Sem conexão — mostrando os dados salvos no aparelho. Puxe a tela para baixo para atualizar.
              </Text>
            </View>
          ) : null}

          {/* Avisos de proximo recebimento/pagamento em todas as abas, como na
              1.2.0. Fora de Configuracoes, onde nao tem relacao com o mes. */}
          {!loading && !error && tab !== "config" ? <MonthAlerts expenses={expenses} incomes={incomes} /> : null}
          {subTabs}
          {typeChips}
          {content}
        </KeyboardAwareScrollView>

        {fabVisible ? <SelectionFab onPress={() => setSelecting(true)} bottom={overlayBottom + 4} /> : null}

        {assistantFabVisible ? (
          <AssistantFab onPress={() => setAssistantOpen(true)} bottom={overlayBottom + 4 + (fabVisible ? ASSISTANT_FAB_SPACE : 0)} />
        ) : null}

        {selecting ? (
          <SelectionBar
            onLayout={(e) => setBarHeight(e.nativeEvent.layout.height)}
            bottom={overlayBottom}
            stats={stats}
            onClear={() => setSelectedKeys(new Map())}
            onClose={() => {
              setSelecting(false);
              setSelectedKeys(new Map());
            }}
          />
        ) : null}

        {toast ? (
          <Toast
            message={toast.message}
            actionLabel={toast.undo ? "Desfazer" : undefined}
            onAction={() => {
              toast.undo();
              dismissToast();
            }}
            onClose={dismissToast}
            bottom={overlayBottom + (selecting ? barHeight + 8 : fabVisible ? 70 : 0) + (assistantFabVisible ? ASSISTANT_FAB_SPACE : 0)}
          />
        ) : null}
      </View>

      <TabBar section={section} onSelect={goSection} />

      {listModal ? (
        <ChecklistModal visible key={listModal.kind + (listModal.item?.id || "novo")} kind={listModal.kind} item={listModal.item} onClose={() => setListModal(null)} onSave={saveListItem} />
      ) : null}

      {cardModal && cardModal.balance ? (
        <BalanceModal visible key={"saldo" + cardModal.item.id} card={cardModal.item} onClose={() => setCardModal(null)} onSave={saveCard} />
      ) : cardModal ? (
        <CardModal
          visible
          key={cardModal.item?.id || cardModal.presetMethod || "novo"}
          item={cardModal.item}
          presetMethod={cardModal.presetMethod}
          cards={cards}
          extraPaymentMethods={extraPaymentMethods}
          onClose={() => setCardModal(null)}
          onSave={saveCard}
        />
      ) : null}

      {closingModal ? (
        <CardClosingModal visible key={closingModal.item?.id || "novo"} item={closingModal.item} suggestions={closingSuggestions} onClose={() => setClosingModal(null)} onSave={saveClosing} onCreateCard={createPaymentMethod} />
      ) : null}

      {modal ? (
        <EntryModal
          visible
          /* key remonta o modal por item: sem isso os useState iniciais
             ficariam presos no primeiro gasto aberto. */
          key={(modal.mode || "") + (modal.item?.id || "novo")}
          mode={modal.mode}
          item={modal.item}
          extraCategories={modal.mode === "serasa" ? extraSerasaCategories : extraCategories}
          months={months}
          currentMonth={month}
          onMoveMonth={moveToMonth}
          extraPaymentMethods={extraPaymentMethods}
          onClose={() => setModal(null)}
          onSave={saveEntry}
        />
      ) : null}

      <ReceiptsScreen
        visible={receiptsOpen}
        month={month}
        shopItems={shopping.shop.items}
        paymentMethods={allPaymentMethods(extraPaymentMethods)}
        onClose={() => setReceiptsOpen(false)}
        onSave={saveReceipt}
        onDelete={deleteReceipt}
      />
      <PricesScreen visible={pricesOpen} onClose={() => setPricesOpen(false)} />
      <PantryScreen
        visible={pantryOpen}
        onClose={() => setPantryOpen(false)}
        lists={shopping.shop.lists}
        onAddToList={guard((listId, item) => shopping.createItem(listId, item))}
      />

      <ConfirmModal visible={!!confirming} item={confirming?.item} onCancel={() => setConfirming(null)} onConfirm={() => removeEntry()} />

      <AssistantSheet
        visible={assistantOpen}
        chat={assistantChat}
        month={month}
        months={months}
        onClose={() => setAssistantOpen(false)}
        onConfirm={confirmAssistantEntry}
        onGoToMonth={switchMonth}
      />

      <ScopeModal
        scope={scope}
        onOnlyThis={() => answerScope("only")}
        onThisAndNext={() => answerScope("next")}
        onCancel={() => answerScope(null)}
      />

      <StatusBar style={dark ? "light" : "dark"} />
    </View>
  );
}

/* Carregamento em esqueleto (home-carregamento.jpg): so na primeira abertura
   sem cache; com cache o app abre direto nos dados guardados. */
function LoadingSkeleton() {
  return (
    <View className="gap-3.5" accessibilityLabel="Carregando seus dados">
      <Skeleton width={180} height={30} />
      <Skeleton width={230} height={16} />
      <View className="rounded-[20px] p-[18px] gap-3 bg-forest">
        <Skeleton width={120} height={16} color="rgba(255,255,255,0.14)" />
        <Skeleton width={200} height={34} color="rgba(255,255,255,0.14)" />
        <Skeleton height={10} color="rgba(255,255,255,0.14)" />
      </View>
      {[0, 1].map((i) => (
        <Panel key={i} className="gap-3">
          <Skeleton width={150} height={18} />
          <Skeleton height={12} />
          <Skeleton width="80%" height={12} />
          <Skeleton width="60%" height={12} />
        </Panel>
      ))}
      <Text className="font-brand text-[13px] text-muted text-center">Carregando seus dados…</Text>
    </View>
  );
}
