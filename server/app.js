import "dotenv/config";
import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import {
  getData, getMonths, replaceMonthData, moveExpenseToMonth, getPaymentMethods, createMonth,
  currentMonth, getWishlist, replaceWishlist, getShoppingList, replaceShoppingList, getSerasaItems,
  replaceSerasaItems, getCards, replaceCards, getCardClosings, replaceCardClosings, createPairingCode,
  consumePairingCode, ensureUser, deleteUserData, hitRateLimit, normalizeEmail, NotFoundError,
  MAX_ITEMS, MAX_ID_LENGTH, createExpenseItem, createIncomeItem, createWishItem, createShoppingItem,
  syncMonth, getInstallments, updateInstallmentsFrom, deleteInstallmentsFrom,
  getPaymentMethodRegistry, createPaymentMethod, updatePaymentMethod, ConflictError, PAYMENT_KINDS, getReminderSources,
  getCategoryRegistry, createCategory, updateCategory,
  getWallets, createWallet, updateWallet,
} from "./db.js";
import { validWalletName, validWalletColor, validWalletIcon } from "./wallets-core.js";
import { CATEGORY_SCOPES, validCategoryName, validColor, validIcon, activeNames } from "./categories-core.js";
import {
  verifyGoogleCredential, signSession, setSessionCookie, clearSessionCookie, getSessionEmail, requireAuth,
  isAllowedEmail, generatePairingCode, formatPairingCode, normalizePairingCode, isPairingCodeShaped,
  hashPairingCode, PAIR_TTL_MINUTES,
} from "./auth.js";
import { registerAssistantRoutes } from "./assistant.js";
import { registerShoppingRoutes } from "./shopping.js";
import { registerHouseholdRoutes } from "./households.js";
import { registerPantryRoutes } from "./pantry.js";
import { buildReminders, addDays, REMINDER_WINDOW_DAYS } from "./reminders-core.js";
import { registerReceiptRoutes } from "./receipts.js";

const MONTH_RE = /^\d{4}-\d{2}$/;

/* CORS so para o proprio site (APP_ORIGIN, separado por virgula) e localhost no
   dev. O app do celular nao manda Origin e usa Bearer, entao passa direto. */
const ORIGINS = String(process.env.APP_ORIGIN || "")
  .split(",")
  .map((o) => o.trim().replace(/\/$/, ""))
  .filter(Boolean);
const corsOrigin = (origin, cb) => {
  if (!origin || ORIGINS.includes(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return cb(null, true);
  cb(null, false);
};

export const app = express();
app.disable("x-powered-by");
app.set("trust proxy", true);
app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("X-Frame-Options", "DENY");
  next();
});
app.use(cors({ origin: corsOrigin }));
app.use(express.json({ limit: "1mb" }));
app.use(cookieParser());

/* Corpo acima de 1 MB ou JSON invalido: resposta curta, sem stack. */
app.use((err, _req, res, next) => {
  if (err?.type === "entity.too.large") return res.status(413).json({ error: "Conteúdo grande demais." });
  if (err?.type === "entity.parse.failed") return res.status(400).json({ error: "JSON inválido." });
  next(err);
});

/* Limite de tentativas por IP nas rotas publicas de entrada. Falha do banco
   aqui nao trava ninguem do lado de fora: deixa passar e registra. */
// Na Vercel, x-real-ip e o IP do cliente posto pela propria plataforma.
const clientIp = (req) =>
  String(req.headers["x-real-ip"] || req.headers["x-forwarded-for"] || req.ip || "").split(",")[0].trim() || "desconhecido";
const rateLimit = (name, limit, windowSeconds) => async (req, res, next) => {
  try {
    if (!(await hitRateLimit(`${name}:${clientIp(req)}`, limit, windowSeconds))) {
      return res.status(429).json({ error: "Muitas tentativas. Aguarde um minuto e tente de novo." });
    }
  } catch (err) {
    console.error(`rate limit ${name} failed:`, err);
  }
  next();
};

/* Listas enviadas nos PUT: tamanho maximo e id valido em cada item. */
function badItems(list) {
  if (!Array.isArray(list)) return "deve ser um array";
  if (list.length > MAX_ITEMS) return `no máximo ${MAX_ITEMS} itens`;
  for (const it of list) {
    if (!it || typeof it !== "object" || typeof it.id !== "string" || !it.id || it.id.length > MAX_ID_LENGTH) {
      return "cada item precisa de um id válido";
    }
  }
  return null;
}

app.post("/api/auth/google", rateLimit("login", 20, 60), async (req, res) => {
  const { credential, client } = req.body || {};
  if (typeof credential !== "string" || !credential) {
    return res.status(400).json({ error: "Credencial ausente." });
  }
  let identity;
  try {
    identity = await verifyGoogleCredential(credential);
  } catch (err) {
    return res.status(401).json({ error: err.message || "Falha na autenticação." });
  }
  try {
    const { isNew } = await ensureUser(identity.email, identity.name);
    const { token, expiresAt } = signSession(identity.email);

    // O cookie continua sendo emitido sempre — é o que o front web usa.
    setSessionCookie(res, token);

    // O token no CORPO só vai para cliente não-browser. Devolvê-lo a uma
    // página anularia o httpOnly: um XSS poderia exfiltrar a sessão.
    const isMobile = client === "mobile";
    res.json({ ok: true, email: identity.email, isNew, ...(isMobile ? { token, expiresAt } : null) });
  } catch (err) {
    console.error("POST /api/auth/google failed:", err);
    res.status(500).json({ error: "Falha ao entrar. Tente de novo." });
  }
});

app.get("/api/auth/me", async (req, res) => {
  try {
    const email = await getSessionEmail(req);
    if (!email) return res.status(401).json({ error: "Não autenticado." });
    res.json({ email });
  } catch (err) {
    console.error("GET /api/auth/me failed:", err);
    res.status(500).json({ error: "Falha ao validar a sessão." });
  }
});

app.post("/api/auth/logout", (_req, res) => {
  clearSessionCookie(res);
  res.json({ ok: true });
});

/* "Excluir minha conta": o e-mail digitado no corpo precisa bater com o da
   sessão — confirmação explícita de que é isso mesmo, nunca o alvo da exclusão. */
app.delete("/api/account", requireAuth, async (req, res) => {
  if (normalizeEmail(req.body?.confirm) !== req.userEmail) {
    return res.status(400).json({ error: "Digite o e-mail da conta para confirmar." });
  }
  try {
    await deleteUserData(req.userEmail);
    clearSessionCookie(res);
    res.json({ ok: true });
  } catch (err) {
    console.error("DELETE /api/account failed:", err);
    res.status(500).json({ error: "Falha ao excluir a conta." });
  }
});

app.get("/api/card-closings", requireAuth, async (req, res) => {
  const month = typeof req.query.month === "string" && MONTH_RE.test(req.query.month)
    ? req.query.month
    : currentMonth();
  try {
    const items = await getCardClosings(req.userEmail, month);
    res.json({ month, items });
  } catch (err) {
    console.error("GET /api/card-closings failed:", err);
    res.status(500).json({ error: "Falha ao carregar os fechamentos de cartão." });
  }
});

app.put("/api/card-closings", requireAuth, async (req, res) => {
  const month = req.query.month;
  const { items } = req.body || {};
  if (typeof month !== "string" || !MONTH_RE.test(month)) {
    return res.status(400).json({ error: "Mês inválido. Use o formato AAAA-MM." });
  }
  const bad = badItems(items);
  if (bad) return res.status(400).json({ error: `Payload inválido: items ${bad}.` });
  try {
    await replaceCardClosings(req.userEmail, month, items);
    res.json({ ok: true });
  } catch (err) {
    console.error("PUT /api/card-closings failed:", err);
    res.status(500).json({ error: "Falha ao salvar os fechamentos de cartão." });
  }
});

// Pareia um celular sem OAuth: a web — já autenticada — emite um código de uso
// único que o celular troca por um token Bearer da mesma conta.
app.post("/api/auth/pair", requireAuth, async (req, res) => {
  try {
    const code = generatePairingCode();
    const { expiresAt } = await createPairingCode(req.userEmail, hashPairingCode(code), PAIR_TTL_MINUTES);
    // O código em claro só existe aqui e na tela: o banco guarda o HMAC.
    res.json({ code: formatPairingCode(code), expiresAt });
  } catch (err) {
    console.error("POST /api/auth/pair failed:", err);
    res.status(500).json({ error: "Falha ao gerar o código de pareamento." });
  }
});

app.post("/api/auth/pair/redeem", rateLimit("redeem", 10, 60), async (req, res) => {
  const code = normalizePairingCode(req.body?.code);
  // Uma resposta só para formato inválido, código errado, expirado e já usado:
  // distinguir qualquer um deles entrega um oráculo a quem varre o endpoint.
  const deny = () => res.status(400).json({ error: "Código inválido ou expirado." });
  if (!isPairingCodeShaped(code)) return deny();
  try {
    const email = await consumePairingCode(hashPairingCode(code));
    // Reconferido aqui e não só na emissão: código gerado antes de a lista de
    // contas fechar não pode virar sessão de 30 dias.
    if (!email || !isAllowedEmail(email)) return deny();
    // Sem setSessionCookie: esta resposta vai para um cliente nativo, nunca para
    // uma página — dois mecanismos de sessão sobrepostos só criariam confusão.
    const { token, expiresAt } = signSession(email);
    res.json({ token, expiresAt, email: normalizeEmail(email) });
  } catch (err) {
    console.error("POST /api/auth/pair/redeem failed:", err);
    res.status(500).json({ error: "Falha ao parear o dispositivo." });
  }
});

app.get("/api/months", requireAuth, async (req, res) => {
  try {
    const months = await getMonths(req.userEmail);
    res.json({ months });
  } catch (err) {
    console.error("GET /api/months failed:", err);
    res.status(500).json({ error: "Falha ao carregar os meses disponíveis." });
  }
});

app.post("/api/months", requireAuth, async (req, res) => {
  const { month } = req.body || {};
  if (typeof month !== "string" || !MONTH_RE.test(month)) {
    return res.status(400).json({ error: "Mês inválido. Use o formato AAAA-MM." });
  }
  try {
    const data = await createMonth(req.userEmail, month);
    res.json({ month, ...data });
  } catch (err) {
    console.error("POST /api/months failed:", err);
    res.status(400).json({ error: err.message || "Falha ao criar o mês." });
  }
});

app.get("/api/data", requireAuth, async (req, res) => {
  const month = typeof req.query.month === "string" && MONTH_RE.test(req.query.month)
    ? req.query.month
    : currentMonth();
  try {
    // a compra parcelada lancada num mes anterior depois deste ja existir
    await syncMonth(req.userEmail, month);
    const data = await getData(req.userEmail, month);
    res.json({ month, ...data });
  } catch (err) {
    console.error("GET /api/data failed:", err);
    res.status(500).json({ error: "Falha ao carregar dados do banco." });
  }
});

app.put("/api/data", requireAuth, async (req, res) => {
  const { month, expenses, incomes } = req.body || {};
  if (typeof month !== "string" || !MONTH_RE.test(month)) {
    return res.status(400).json({ error: "Mês inválido. Use o formato AAAA-MM." });
  }
  const bad = badItems(expenses) || badItems(incomes);
  if (bad) return res.status(400).json({ error: `Payload inválido: expenses/incomes ${bad}.` });
  try {
    const syncedMonths = await replaceMonthData(req.userEmail, month, expenses, incomes);
    res.json({ ok: true, syncedMonths });
  } catch (err) {
    console.error("PUT /api/data failed:", err);
    res.status(500).json({ error: "Falha ao salvar dados no banco." });
  }
});

app.get("/api/payment-methods", requireAuth, async (req, res) => {
  try {
    // methods: os nomes (o que o app antigo le); registry: o cadastro, para a tela de Configurações
    const [methods, registry] = await Promise.all([getPaymentMethods(req.userEmail), getPaymentMethodRegistry(req.userEmail)]);
    res.json({ methods, registry });
  } catch (err) {
    console.error("GET /api/payment-methods failed:", err);
    res.status(500).json({ error: "Falha ao carregar as formas de pagamento." });
  }
});

const paymentName = (v) => typeof v === "string" && v.trim().length > 0 && v.trim().length <= 60;
const validClosingDay = (v) => v === undefined || v === null || (Number.isInteger(v) && v >= 1 && v <= 31);

app.post("/api/payment-methods", requireAuth, async (req, res) => {
  const { id, name, kind, lastDigits, closingDay } = req.body || {};
  if (!paymentName(name) || (id != null && (typeof id !== "string" || id.length > MAX_ID_LENGTH))) {
    return res.status(400).json({ error: "Dê um nome à forma de pagamento (até 60 caracteres)." });
  }
  if (kind != null && !PAYMENT_KINDS.includes(kind)) return res.status(400).json({ error: "Tipo inválido." });
  if (!validClosingDay(closingDay)) return res.status(400).json({ error: "Dia de fechamento inválido (1 a 31)." });
  try {
    const newId = await createPaymentMethod(req.userEmail, { id, name, kind, lastDigits, closingDay });
    res.status(201).json({ ok: true, id: newId });
  } catch (err) {
    if (err instanceof ConflictError) return res.status(409).json({ error: err.message });
    console.error("POST /api/payment-methods failed:", err);
    res.status(500).json({ error: "Falha ao criar a forma de pagamento." });
  }
});

app.put("/api/payment-methods/:id", requireAuth, async (req, res) => {
  const { name, kind, lastDigits, archived, closingDay } = req.body || {};
  if (name !== undefined && !paymentName(name)) return res.status(400).json({ error: "Nome inválido (até 60 caracteres)." });
  if (!validClosingDay(closingDay)) return res.status(400).json({ error: "Dia de fechamento inválido (1 a 31)." });
  if (kind !== undefined && !PAYMENT_KINDS.includes(kind)) return res.status(400).json({ error: "Tipo inválido." });
  if (archived !== undefined && typeof archived !== "boolean") return res.status(400).json({ error: "Pedido inválido." });
  try {
    await updatePaymentMethod(req.userEmail, req.params.id, { name, kind, lastDigits, archived, closingDay });
    res.json({ ok: true });
  } catch (err) {
    if (err instanceof NotFoundError) return res.status(404).json({ error: err.message });
    if (err instanceof ConflictError) return res.status(409).json({ error: err.message });
    console.error("PUT /api/payment-methods failed:", err);
    res.status(500).json({ error: "Falha ao atualizar a forma de pagamento." });
  }
});

/* Lembretes do celular. `from` é o "hoje" do aparelho (o fuso é o da pessoa). */
app.get("/api/reminders", requireAuth, async (req, res) => {
  const from = String(req.query.from || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from)) return res.status(400).json({ error: "Data inválida. Use AAAA-MM-DD." });
  try {
    const { bills, cards } = await getReminderSources(req.userEmail, from, addDays(from, REMINDER_WINDOW_DAYS));
    res.json({ reminders: buildReminders({ from, bills, cards }) });
  } catch (err) {
    console.error("GET /api/reminders failed:", err);
    res.status(500).json({ error: "Falha ao carregar os lembretes." });
  }
});

app.get("/api/categories", requireAuth, async (req, res) => {
  try {
    // categories: os nomes (o que o app antigo le); registry: o cadastro completo
    const registry = await getCategoryRegistry(req.userEmail);
    res.json({ categories: activeNames(registry, "expense"), registry });
  } catch (err) {
    console.error("GET /api/categories failed:", err);
    res.status(500).json({ error: "Falha ao carregar as categorias." });
  }
});

app.post("/api/categories", requireAuth, async (req, res) => {
  const { id, scope = "expense", name, color, icon } = req.body || {};
  if (!validCategoryName(name)) return res.status(400).json({ error: "Dê um nome à categoria (até 60 caracteres)." });
  if (id != null && (typeof id !== "string" || !id || id.length > MAX_ID_LENGTH)) return res.status(400).json({ error: "Id inválido." });
  if (!CATEGORY_SCOPES.includes(scope)) return res.status(400).json({ error: "Tipo de categoria inválido." });
  if (color != null && !validColor(color)) return res.status(400).json({ error: "Cor inválida." });
  if (icon != null && !validIcon(icon)) return res.status(400).json({ error: "Ícone inválido." });
  try {
    const newId = await createCategory(req.userEmail, { id, scope, name, color, icon });
    res.status(201).json({ ok: true, id: newId });
  } catch (err) {
    if (err instanceof ConflictError) return res.status(409).json({ error: err.message });
    console.error("POST /api/categories failed:", err);
    res.status(500).json({ error: "Falha ao criar a categoria." });
  }
});

app.put("/api/categories/:id", requireAuth, async (req, res) => {
  const { name, color, icon, archived } = req.body || {};
  if (name !== undefined && !validCategoryName(name)) return res.status(400).json({ error: "Nome inválido (até 60 caracteres)." });
  if (color !== undefined && !validColor(color)) return res.status(400).json({ error: "Cor inválida." });
  if (icon !== undefined && !validIcon(icon)) return res.status(400).json({ error: "Ícone inválido." });
  if (archived !== undefined && typeof archived !== "boolean") return res.status(400).json({ error: "Pedido inválido." });
  try {
    await updateCategory(req.userEmail, req.params.id, { name, color, icon, archived });
    res.json({ ok: true });
  } catch (err) {
    if (err instanceof NotFoundError) return res.status(404).json({ error: err.message });
    if (err instanceof ConflictError) return res.status(409).json({ error: err.message });
    console.error("PUT /api/categories failed:", err);
    res.status(500).json({ error: "Falha ao atualizar a categoria." });
  }
});

/* ---------- carteiras (wallets-core.js) ---------- */
app.get("/api/wallets", requireAuth, async (req, res) => {
  try {
    res.json({ wallets: await getWallets(req.userEmail) });
  } catch (err) {
    console.error("GET /api/wallets failed:", err);
    res.status(500).json({ error: "Falha ao carregar as carteiras." });
  }
});

app.post("/api/wallets", requireAuth, async (req, res) => {
  const { id, name, color, icon } = req.body || {};
  if (!validWalletName(name)) return res.status(400).json({ error: "Dê um nome à carteira (até 40 caracteres)." });
  if (id != null && (typeof id !== "string" || !id || id.length > MAX_ID_LENGTH)) return res.status(400).json({ error: "Id inválido." });
  if (color != null && !validWalletColor(color)) return res.status(400).json({ error: "Cor inválida." });
  if (icon != null && !validWalletIcon(icon)) return res.status(400).json({ error: "Ícone inválido." });
  try {
    const newId = await createWallet(req.userEmail, { id, name, color, icon });
    res.status(201).json({ ok: true, id: newId });
  } catch (err) {
    if (err instanceof ConflictError) return res.status(409).json({ error: err.message });
    console.error("POST /api/wallets failed:", err);
    res.status(500).json({ error: "Falha ao criar a carteira." });
  }
});

app.put("/api/wallets/:id", requireAuth, async (req, res) => {
  const { name, color, icon, archived } = req.body || {};
  if (name !== undefined && !validWalletName(name)) return res.status(400).json({ error: "Nome inválido (até 40 caracteres)." });
  if (color !== undefined && !validWalletColor(color)) return res.status(400).json({ error: "Cor inválida." });
  if (icon !== undefined && !validWalletIcon(icon)) return res.status(400).json({ error: "Ícone inválido." });
  if (archived !== undefined && typeof archived !== "boolean") return res.status(400).json({ error: "Pedido inválido." });
  try {
    await updateWallet(req.userEmail, req.params.id, { name, color, icon, archived });
    res.json({ ok: true });
  } catch (err) {
    if (err instanceof NotFoundError) return res.status(404).json({ error: err.message });
    if (err instanceof ConflictError) return res.status(409).json({ error: err.message });
    console.error("PUT /api/wallets failed:", err);
    res.status(500).json({ error: "Falha ao atualizar a carteira." });
  }
});

app.put("/api/expenses/:id/month", requireAuth, async (req, res) => {
  const { id } = req.params;
  const { month } = req.body || {};
  if (typeof month !== "string" || !MONTH_RE.test(month)) {
    return res.status(400).json({ error: "Mês inválido. Use o formato AAAA-MM." });
  }
  try {
    await moveExpenseToMonth(req.userEmail, id, month);
    res.json({ ok: true });
  } catch (err) {
    if (err instanceof NotFoundError) return res.status(404).json({ error: "Gasto não encontrado." });
    console.error("PUT /api/expenses/:id/month failed:", err);
    res.status(500).json({ error: "Falha ao mover o gasto para o mês selecionado." });
  }
});

/* ---------- compras parceladas ---------- */

app.get("/api/installments", requireAuth, async (req, res) => {
  try {
    const purchases = await getInstallments(req.userEmail);
    res.json({ purchases });
  } catch (err) {
    console.error("GET /api/installments failed:", err);
    res.status(500).json({ error: "Falha ao carregar as compras parceladas." });
  }
});

const groupOk = (g) => typeof g === "string" && g.length > 0 && g.length <= MAX_ID_LENGTH;
const fromNumberOf = (v) => {
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n <= 999 ? n : null;
};

/* "Esta e as proximas": corpo { fromNumber, changes: { description, value, category, paymentMethod, note } } */
app.put("/api/installments/:group", requireAuth, async (req, res) => {
  const { group } = req.params;
  const { fromNumber, changes } = req.body || {};
  const from = fromNumberOf(fromNumber);
  if (!groupOk(group) || from == null || !changes || typeof changes !== "object") {
    return res.status(400).json({ error: "Pedido inválido." });
  }
  try {
    const months = await updateInstallmentsFrom(req.userEmail, group, from, changes);
    res.json({ ok: true, months });
  } catch (err) {
    if (err instanceof NotFoundError) return res.status(404).json({ error: err.message });
    console.error("PUT /api/installments failed:", err);
    res.status(500).json({ error: "Falha ao atualizar as parcelas." });
  }
});

app.delete("/api/installments/:group", requireAuth, async (req, res) => {
  const { group } = req.params;
  const from = fromNumberOf(req.query.fromNumber);
  if (!groupOk(group) || from == null) return res.status(400).json({ error: "Pedido inválido." });
  try {
    const months = await deleteInstallmentsFrom(req.userEmail, group, from);
    res.json({ ok: true, months });
  } catch (err) {
    if (err instanceof NotFoundError) return res.status(404).json({ error: err.message });
    console.error("DELETE /api/installments failed:", err);
    res.status(500).json({ error: "Falha ao excluir as parcelas." });
  }
});

app.get("/api/wishlist", requireAuth, async (req, res) => {
  try {
    const items = await getWishlist(req.userEmail);
    res.json({ items });
  } catch (err) {
    console.error("GET /api/wishlist failed:", err);
    res.status(500).json({ error: "Falha ao carregar a lista de desejos." });
  }
});

app.put("/api/wishlist", requireAuth, async (req, res) => {
  const { items } = req.body || {};
  const bad = badItems(items);
  if (bad) return res.status(400).json({ error: `Payload inválido: items ${bad}.` });
  try {
    await replaceWishlist(req.userEmail, items);
    res.json({ ok: true });
  } catch (err) {
    console.error("PUT /api/wishlist failed:", err);
    res.status(500).json({ error: "Falha ao salvar a lista de desejos." });
  }
});

const SHOPPING_LIST_TYPES = new Set(["mercado", "farmacia"]);

app.get("/api/shopping", requireAuth, async (req, res) => {
  const listType = req.query.list;
  if (!SHOPPING_LIST_TYPES.has(listType)) {
    return res.status(400).json({ error: "Lista inválida." });
  }
  try {
    const items = await getShoppingList(req.userEmail, listType);
    res.json({ items });
  } catch (err) {
    console.error("GET /api/shopping failed:", err);
    res.status(500).json({ error: "Falha ao carregar a lista." });
  }
});

app.put("/api/shopping", requireAuth, async (req, res) => {
  const listType = req.query.list;
  const { items } = req.body || {};
  if (!SHOPPING_LIST_TYPES.has(listType)) {
    return res.status(400).json({ error: "Lista inválida." });
  }
  const bad = badItems(items);
  if (bad) return res.status(400).json({ error: `Payload inválido: items ${bad}.` });
  try {
    await replaceShoppingList(req.userEmail, listType, items);
    res.json({ ok: true });
  } catch (err) {
    console.error("PUT /api/shopping failed:", err);
    res.status(500).json({ error: "Falha ao salvar a lista." });
  }
});

app.get("/api/serasa", requireAuth, async (req, res) => {
  try {
    const items = await getSerasaItems(req.userEmail);
    res.json({ items });
  } catch (err) {
    console.error("GET /api/serasa failed:", err);
    res.status(500).json({ error: "Falha ao carregar as dívidas do Serasa." });
  }
});

app.put("/api/serasa", requireAuth, async (req, res) => {
  const { items } = req.body || {};
  const bad = badItems(items);
  if (bad) return res.status(400).json({ error: `Payload inválido: items ${bad}.` });
  try {
    await replaceSerasaItems(req.userEmail, items);
    res.json({ ok: true });
  } catch (err) {
    console.error("PUT /api/serasa failed:", err);
    res.status(500).json({ error: "Falha ao salvar as dívidas do Serasa." });
  }
});

app.get("/api/cards", requireAuth, async (req, res) => {
  try {
    const items = await getCards(req.userEmail);
    res.json({ items });
  } catch (err) {
    console.error("GET /api/cards failed:", err);
    res.status(500).json({ error: "Falha ao carregar os saldos dos cartões." });
  }
});

app.put("/api/cards", requireAuth, async (req, res) => {
  const { items } = req.body || {};
  const bad = badItems(items);
  if (bad) return res.status(400).json({ error: `Payload inválido: items ${bad}.` });
  try {
    await replaceCards(req.userEmail, items);
    res.json({ ok: true });
  } catch (err) {
    console.error("PUT /api/cards failed:", err);
    res.status(500).json({ error: "Falha ao salvar os saldos dos cartões." });
  }
});

/* ---------- criação de UM item ----------
   Usadas pelo app do celular (inclusive pelo Confirmar da assistente lá). O id
   vem do cliente; reenviar o mesmo id não duplica (created=false). As regras de
   obrigatório são as mesmas dos formulários da web. */
const validId = (id) => typeof id === "string" && id.length > 0 && id.length <= MAX_ID_LENGTH;
const filled = (v) => typeof v === "string" && v.trim() !== "";
const validValue = (v) => typeof v === "number" && Number.isFinite(v) && v >= 0;
const badMonth = (m) => (typeof m !== "string" || !MONTH_RE.test(m) ? "Mês inválido. Use o formato AAAA-MM." : null);

function createRoute(path, { validate, create, label }) {
  app.post(path, requireAuth, async (req, res) => {
    const body = req.body || {};
    if (!validId(body.id)) return res.status(400).json({ error: "Id inválido." });
    const problem = validate(body, req);
    if (problem) return res.status(400).json({ error: problem });
    try {
      const created = await create(req.userEmail, body, req);
      res.status(created ? 201 : 200).json({ ok: true, id: body.id, created });
    } catch (err) {
      if (err instanceof NotFoundError) return res.status(404).json({ error: err.message });
      console.error(`POST ${path} failed:`, err);
      res.status(500).json({ error: `Falha ao salvar ${label}.` });
    }
  });
}

createRoute("/api/expenses", {
  label: "o gasto",
  validate: (b) =>
    badMonth(b.month) ||
    (!filled(b.description) ? "Descrição obrigatória."
      : !validValue(b.value) ? "Valor inválido."
      : !filled(b.category) ? "Categoria obrigatória."
      : b.installmentTotal != null && !(Number.isInteger(b.installmentTotal) && b.installmentTotal >= 2) ? "Parcelas inválidas."
      : null),
  create: (email, b) => createExpenseItem(email, b.month, { ...b, description: b.description.trim(), category: b.category.trim() }),
});

createRoute("/api/incomes", {
  label: "o ganho",
  validate: (b) =>
    badMonth(b.month) || (!filled(b.source) ? "Fonte obrigatória." : !validValue(b.value) ? "Valor inválido." : null),
  create: (email, b) => createIncomeItem(email, b.month, { ...b, source: b.source.trim() }),
});

createRoute("/api/wishlist", {
  label: "o desejo",
  validate: (b) => (!filled(b.title) ? "Nome obrigatório." : b.value != null && !validValue(b.value) ? "Valor inválido." : null),
  create: (email, b) => createWishItem(email, { ...b, title: b.title.trim() }),
});

createRoute("/api/shopping", {
  label: "o item",
  validate: (b, req) =>
    !SHOPPING_LIST_TYPES.has(req.query.list) ? "Lista inválida."
      : !filled(b.title) ? "Nome obrigatório."
      : b.value != null && !validValue(b.value) ? "Valor inválido."
      : null,
  create: (email, b, req) => createShoppingItem(email, req.query.list, { ...b, title: b.title.trim() }),
});

/* Listas de compras: escrita por item, mover, juntar e finalizar compra. */
registerShoppingRoutes(app, { requireAuth });
registerHouseholdRoutes(app, { requireAuth, rateLimit });
registerPantryRoutes(app, { requireAuth });

/* Notas fiscais por foto e histórico de preços. */
registerReceiptRoutes(app, { requireAuth });

/* Assistente financeira do app (Groq). Só propõe; não grava nada. */
registerAssistantRoutes(app, { requireAuth });
