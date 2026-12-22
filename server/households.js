/* Rotas da casa (fase 3): criar, convidar por código, entrar, sair e tirar
   moradores. Só as listas que a pessoa escolhe compartilhar ficam com a casa;
   as finanças continuam de cada um. */
import {
  getHouseholds, createHousehold, renameHousehold, createHouseholdInvite, joinHousehold, removeHouseholdMember,
  NotFoundError, ConflictError, ForbiddenError, MAX_ID_LENGTH,
} from "./db.js";
import {
  generatePairingCode, formatPairingCode, normalizePairingCode, isPairingCodeShaped, hashInviteCode, INVITE_TTL_MINUTES,
} from "./auth.js";

const validId = (id) => typeof id === "string" && id.length > 0 && id.length <= MAX_ID_LENGTH;
const validName = (v) => typeof v === "string" && v.trim() !== "" && v.trim().length <= 60;

function fail(res, err, route, label) {
  if (err instanceof NotFoundError) return res.status(404).json({ error: err.message });
  if (err instanceof ConflictError) return res.status(409).json({ error: err.message });
  if (err instanceof ForbiddenError) return res.status(403).json({ error: err.message });
  console.error(`${route} failed:`, err);
  return res.status(500).json({ error: `Falha ao ${label}.` });
}

export function registerHouseholdRoutes(app, { requireAuth, rateLimit }) {
  app.get("/api/households", requireAuth, async (req, res) => {
    try {
      res.json({ households: await getHouseholds(req.userEmail), me: req.userEmail });
    } catch (err) {
      fail(res, err, "GET /api/households", "carregar as casas");
    }
  });

  app.post("/api/households", requireAuth, async (req, res) => {
    const b = req.body || {};
    if (!validId(b.id)) return res.status(400).json({ error: "Id inválido." });
    if (!validName(b.name)) return res.status(400).json({ error: "Dê um nome à casa (até 60 letras)." });
    try {
      const created = await createHousehold(req.userEmail, { id: b.id, name: b.name.trim() });
      res.status(created ? 201 : 200).json({ ok: true, id: b.id, created });
    } catch (err) {
      fail(res, err, "POST /api/households", "criar a casa");
    }
  });

  /* Entrar com o código. Uma resposta só para código errado, vencido e já
     usado: distinguir entregaria um oráculo a quem varre o endpoint. Antes de
     /:id para "join" não ser lido como id. */
  app.post("/api/households/join", requireAuth, rateLimit("casa-join", 10, 60), async (req, res) => {
    const code = normalizePairingCode(req.body?.code);
    const deny = () => res.status(400).json({ error: "Código inválido ou expirado." });
    if (!isPairingCodeShaped(code)) return deny();
    try {
      const householdId = await joinHousehold(req.userEmail, hashInviteCode(code));
      if (!householdId) return deny();
      res.json({ ok: true, householdId });
    } catch (err) {
      fail(res, err, "POST /api/households/join", "entrar na casa");
    }
  });

  app.patch("/api/households/:id", requireAuth, async (req, res) => {
    const b = req.body || {};
    if (!validName(b.name)) return res.status(400).json({ error: "Dê um nome à casa (até 60 letras)." });
    try {
      await renameHousehold(req.userEmail, req.params.id, b.name.trim());
      res.json({ ok: true });
    } catch (err) {
      fail(res, err, "PATCH /api/households/:id", "renomear a casa");
    }
  });

  /* O código em claro só existe nesta resposta e na tela de quem convidou. */
  app.post("/api/households/:id/invite", requireAuth, async (req, res) => {
    try {
      const code = generatePairingCode();
      const { expiresAt } = await createHouseholdInvite(req.userEmail, req.params.id, hashInviteCode(code), INVITE_TTL_MINUTES);
      res.json({ code: formatPairingCode(code), expiresAt });
    } catch (err) {
      fail(res, err, "POST /api/households/:id/invite", "gerar o convite");
    }
  });

  /* O próprio e-mail = sair da casa; outro e-mail = tirar o morador. */
  app.delete("/api/households/:id/members/:email", requireAuth, async (req, res) => {
    try {
      const out = await removeHouseholdMember(req.userEmail, req.params.id, req.params.email);
      res.json({ ok: true, ...out });
    } catch (err) {
      fail(res, err, "DELETE /api/households/:id/members/:email", "atualizar os moradores");
    }
  });
}
