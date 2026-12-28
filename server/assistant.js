/* Assistente financeira: rotas /api/assistant/* (usadas pelo app do celular).
 *
 *   POST /api/assistant/chat        { messages, month, today } → { reply, proposal? }
 *   POST /api/assistant/transcribe  multipart "audio" (m4a)    → { text }
 *   POST /api/shopping/parse        { text }                   → { items }
 *   POST /api/receipts/read         multipart "photos" (até 3)  → { receipt }
 *   POST /api/prices/tag            multipart "photo"           → { tag }
 *
 * A chave da Groq (GROQ_API_KEY) vive só aqui, nas variáveis da Vercel. Ela
 * nunca vai para o app: tudo que o Expo embute no APK é legível.
 *
 * Nada aqui grava no banco. A IA propõe; o app mostra um cartão de confirmação
 * e grava pelas rotas normais. Detalhes da lógica em assistant-core.js.
 *
 * Variáveis:
 *   GROQ_API_KEY      obrigatória
 *   GROQ_CHAT_MODEL   opcional (modelo com tool calling; padrão abaixo)
 *   GROQ_STT_MODEL    opcional (padrão whisper-large-v3-turbo)
 *   GROQ_VISION_MODEL opcional (leitura da nota; padrão qwen/qwen3.8-27b, em
 *                     "Preview" na Groq — trocar aqui não exige atualizar o app)
 */
import multer from "multer";
import { getData, getMonths, getCategories, getPaymentMethods, hitRateLimit } from "./db.js";
import {
  MONTH_RE, buildTools, cleanHistory, mergeCategories, monthMentioned, monthSummary, rateLimitInfo,
  rateLimitMessage, runChat, systemPrompt,
} from "./assistant-core.js";
import { PARSE_SYSTEM, PARSE_TOOL, parsedItemsFromMessage } from "./shopping-core.js";
import { enrichProposal, todayBR } from "./receipt-enrich.js";
import { MAX_RECEIPT_IMAGES, RECEIPT_SYSTEM, TAG_SYSTEM, extractJson, sanitizeReceipt, sanitizeTag } from "./receipt-core.js";

const GROQ_URL = "https://api.groq.com/openai/v1";
/* llama-3.3-70b-versatile foi desligado para contas free/dev em 16/08/2026.
   gpt-oss-120b é modelo de produção da Groq com tool calling. */
const CHAT_MODEL = process.env.GROQ_CHAT_MODEL || "openai/gpt-oss-120b";
const STT_MODEL = process.env.GROQ_STT_MODEL || "whisper-large-v3-turbo";
const VISION_MODEL = process.env.GROQ_VISION_MODEL || "qwen/qwen3.8-27b";

/* Plano gratuito da Groq: 8 mil tokens por minuto POR MODELO. Quando o
   principal estoura, a mesma pergunta vai para o reserva, que tem cota própria. */
const FALLBACK_MODEL = process.env.GROQ_FALLBACK_MODEL ?? "openai/gpt-oss-20b";
const CHAT_MODELS = [...new Set([CHAT_MODEL, FALLBACK_MODEL].filter(Boolean))];
/* gpt-oss aceita low/medium/high. Low gasta poucos tokens de raciocínio — que
   também consomem a cota por minuto — e basta para ler dados já calculados. */
const REASONING = /gpt-oss/.test(CHAT_MODELS.join(" "));

class UpstreamError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

class RateLimitError extends UpstreamError {
  constructor(info) {
    super(rateLimitMessage(info), 429);
    this.info = info;
  }
}

async function groq(path, init) {
  const key = process.env.GROQ_API_KEY;
  if (!key) throw new UpstreamError("Assistente indisponível: o servidor está sem GROQ_API_KEY.", 503);

  let res;
  try {
    res = await fetch(`${GROQ_URL}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${key}`, ...(init.headers || {}) },
      signal: AbortSignal.timeout(25000),
    });
  } catch (err) {
    console.error(`Groq ${path} sem resposta:`, err?.name || err);
    throw new UpstreamError("Não foi possível falar com a IA agora. Tente de novo.", 502);
  }
  if (res.status === 429) {
    const info = rateLimitInfo((name) => res.headers.get(name), await res.text().catch(() => ""));
    /* Sem isso não dá para saber QUAL limite estourou (por minuto ou diário). */
    console.warn("groq 429", JSON.stringify({ path, ...info }));
    throw new RateLimitError(info);
  }
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    console.error(`Groq ${path} HTTP ${res.status}:`, detail.slice(0, 500));
    throw new UpstreamError("A IA respondeu com erro. Tente de novo.", 502);
  }
  return res.json();
}

/* Cada conta tem a própria cota: o app é aberto a qualquer conta Google, e
   a conta da Groq é uma só. Falha do banco no limitador não trava ninguém. */
async function overQuota(name, email, limit, windowSeconds) {
  try {
    return !(await hitRateLimit(`${name}:${email}`, limit, windowSeconds));
  } catch (err) {
    console.error(`rate limit ${name} failed:`, err);
    return false;
  }
}

const upload = multer({
  storage: multer.memoryStorage(),
  /* A Vercel corta corpos acima de ~4,5 MB antes de chegar aqui; o app grava
     em 64 kbps, o que dá vários minutos de fala dentro desse limite. */
  limits: { fileSize: 4 * 1024 * 1024, files: 1 },
});

/* Fotos da nota: o app/site comprime antes (alvo ~1 MB cada); a Vercel corta
   o corpo inteiro acima de ~4,5 MB. Ficam só na memória desta chamada. */
const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 4 * 1024 * 1024, files: MAX_RECEIPT_IMAGES },
});

/* O Whisper deduz o formato pela EXTENSÃO do nome. O celular manda m4a; o
   navegador grava webm (Chrome/Firefox), mp4 (Safari) ou ogg. */
const AUDIO_EXT = { "audio/webm": "webm", "audio/ogg": "ogg", "audio/mp4": "mp4", "audio/m4a": "m4a",
  "audio/x-m4a": "m4a", "audio/mpeg": "mp3", "audio/wav": "wav", "audio/x-wav": "wav" };
export function audioFile(file) {
  const type = String(file?.mimetype || "").split(";")[0].trim().toLowerCase();
  const fromName = /\.(webm|ogg|mp4|m4a|mp3|wav|flac)$/i.exec(file?.originalname || "")?.[1]?.toLowerCase();
  const ext = AUDIO_EXT[type] || fromName || "m4a";
  return { name: `audio.${ext}`, type: type || "audio/m4a" };
}

const send = (res, err, route) => {
  if (err instanceof UpstreamError) return res.status(err.status).json({ error: err.message });
  console.error(`${route} failed:`, err);
  return res.status(500).json({ error: "Falha ao processar o pedido da assistente." });
};

export function registerAssistantRoutes(app, { requireAuth }) {
  app.post("/api/assistant/chat", requireAuth, async (req, res) => {
    const { messages, month, today } = req.body || {};
    const history = cleanHistory(messages);
    if (history.length === 0) return res.status(400).json({ error: "Envie ao menos uma mensagem." });
    if (typeof month !== "string" || !MONTH_RE.test(month)) {
      return res.status(400).json({ error: "Mês inválido. Use o formato AAAA-MM." });
    }
    const todayMonth = typeof today === "string" && MONTH_RE.test(today) ? today : month;

    if (await overQuota("assistant-chat", req.userEmail, 20, 60)) {
      return res.status(429).json({ error: "Muitas mensagens seguidas. Aguarde um minuto." });
    }

    try {
      const months = await getMonths(req.userEmail);
      /* Pergunta que cita um mês ("outubro de 2026", "mês passado") já recebe
         os dados DESSE mês na primeira chamada: consultar pela ferramenta custaria
         uma segunda chamada e estouraria a cota por minuto da Groq. */
      const lastUser = [...history].reverse().find((m) => m.role === "user")?.content;
      const cited = monthMentioned(lastUser, todayMonth);
      const dataMonth = cited && months.includes(cited) ? cited : month;

      const [data, custom, methods] = await Promise.all([
        getData(req.userEmail, dataMonth),
        getCategories(req.userEmail),
        getPaymentMethods(req.userEmail),
      ]);
      // o cadastro da pessoa (ativas); vazio so se a leitura nao trouxe nada
      const categories = custom.length ? custom : mergeCategories([]);
      const paymentMethods = [...new Set(["Pix", ...methods])];
      const tools = buildTools(categories);
      const system = systemPrompt({
        month, today: todayMonth, months, categories, paymentMethods,
        summary: monthSummary(dataMonth, data),
      });

      /* O modelo reserva entra quando o principal bate no limite, e fica para o
         resto da pergunta (a leitura de outro mês não volta ao que estourou). */
      let modelIndex = 0;
      let calls = 0;
      const callModel = async (messages) => {
        for (;;) {
          const model = CHAT_MODELS[modelIndex];
          try {
            calls++;
            const completion = await groq("/chat/completions", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                model,
                temperature: 0.2,
                max_completion_tokens: 700,
                ...(REASONING ? { reasoning_effort: "low", include_reasoning: false } : null),
                tools,
                tool_choice: "auto",
                parallel_tool_calls: false,
                messages,
              }),
            });
            return completion?.choices?.[0]?.message;
          } catch (err) {
            const canFallBack = err instanceof RateLimitError && modelIndex < CHAT_MODELS.length - 1;
            if (!canFallBack) throw err;
            modelIndex++;
          }
        }
      };

      const { response, reads } = await runChat({
        months,
        messages: [{ role: "system", content: system }, ...history],
        callModel,
        loadMonth: (m) => getData(req.userEmail, m),
      });

      /* Só contagens, nunca conteúdo nem e-mail: é o que responde "a IA recebeu
         os dados?" e "por que estourou o limite?" quando algo parecer errado. */
      console.info("assistant chat", JSON.stringify({
        month, dataMonth, expenses: data.expenses.length, incomes: data.incomes.length, reads,
        model: CHAT_MODELS[modelIndex], calls, promptChars: system.length,
        action: response.proposal?.action || null,
      }));
      res.json(response);
    } catch (err) {
      send(res, err, "POST /api/assistant/chat");
    }
  });

  app.post("/api/assistant/transcribe", requireAuth, async (req, res) => {
    if (await overQuota("assistant-stt", req.userEmail, 10, 60)) {
      return res.status(429).json({ error: "Muitos áudios seguidos. Aguarde um minuto." });
    }

    upload.single("audio")(req, res, async (uploadErr) => {
      if (uploadErr) {
        const tooBig = uploadErr.code === "LIMIT_FILE_SIZE";
        return res.status(tooBig ? 413 : 400).json({
          error: tooBig ? "Áudio longo demais. Grave uma mensagem mais curta." : "Falha ao receber o áudio.",
        });
      }
      if (!req.file?.buffer?.length) return res.status(400).json({ error: "Nenhum áudio recebido." });

      try {
        const { name, type } = audioFile(req.file);
        const form = new FormData();
        form.append("file", new Blob([req.file.buffer], { type }), name);
        form.append("model", STT_MODEL);
        form.append("language", "pt");
        form.append("response_format", "json");

        const out = await groq("/audio/transcriptions", { method: "POST", body: form });
        const text = String(out?.text || "").trim();
        if (!text) return res.status(422).json({ error: "Não consegui entender o áudio. Tente falar de novo." });
        res.json({ text: text.slice(0, 2000) });
      } catch (err) {
        send(res, err, "POST /api/assistant/transcribe");
      }
    });
  });

  /* Foto(s) da nota → proposta para conferência. Não grava nada, e a foto não
     é guardada em lugar nenhum. Cota por dia e por mês: cada leitura custa. */
  app.post("/api/receipts/read", requireAuth, async (req, res) => {
    if (await overQuota("receipt-read-min", req.userEmail, 6, 60)) {
      return res.status(429).json({ error: "Muitas leituras seguidas. Aguarde um minuto." });
    }
    if (await overQuota("receipt-read-day", req.userEmail, 30, 86400)) {
      return res.status(429).json({ error: "Limite de leituras de nota de hoje atingido. Tente amanhã." });
    }
    if (await overQuota("receipt-read-month", req.userEmail, 300, 30 * 86400)) {
      return res.status(429).json({ error: "Limite de leituras de nota do mês atingido." });
    }

    imageUpload.array("photos", MAX_RECEIPT_IMAGES)(req, res, async (uploadErr) => {
      if (uploadErr) {
        const tooBig = uploadErr.code === "LIMIT_FILE_SIZE";
        const tooMany = uploadErr.code === "LIMIT_FILE_COUNT" || uploadErr.code === "LIMIT_UNEXPECTED_FILE";
        return res.status(tooBig ? 413 : 400).json({
          error: tooBig ? "Foto grande demais. Tente de novo." : tooMany ? `Envie no máximo ${MAX_RECEIPT_IMAGES} fotos da mesma nota.` : "Falha ao receber as fotos.",
        });
      }
      const files = (req.files || []).filter((f) => f?.buffer?.length);
      if (files.length === 0) return res.status(400).json({ error: "Nenhuma foto recebida." });
      const bad = files.find((f) => !IMAGE_TYPES.has(String(f.mimetype).toLowerCase()));
      if (bad) return res.status(400).json({ error: "Envie a foto em JPG, PNG ou WEBP." });

      try {
        const completion = await groq("/chat/completions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            model: VISION_MODEL,
            temperature: 0,
            max_completion_tokens: 8000,
            response_format: { type: "json_object" },
            messages: [
              { role: "system", content: RECEIPT_SYSTEM },
              {
                role: "user",
                content: [
                  { type: "text", text: files.length > 1 ? `Leia esta nota fiscal (${files.length} fotos da mesma nota, em ordem).` : "Leia esta nota fiscal." },
                  ...files.map((f) => ({
                    type: "image_url",
                    image_url: { url: `data:${String(f.mimetype).toLowerCase()};base64,${f.buffer.toString("base64")}` },
                  })),
                ],
              },
            ],
          }),
        });
        const raw = extractJson(completion?.choices?.[0]?.message?.content);
        const receipt = raw ? sanitizeReceipt(raw, todayBR()) : null;
        /* Só contagens: nem conteúdo da nota nem e-mail vão para o log. */
        console.info("receipt read", JSON.stringify({
          model: VISION_MODEL, photos: files.length, bytes: files.reduce((s, f) => s + f.buffer.length, 0),
          parsed: !!raw, items: receipt?.items.length ?? 0, matches: receipt?.check.matches ?? null,
          usage: completion?.usage ? { in: completion.usage.prompt_tokens, out: completion.usage.completion_tokens } : null,
        }));
        if (!receipt || receipt.items.length === 0) {
          return res.status(422).json({ error: "Não consegui ler os itens dessa foto. Tente com mais luz, a nota esticada e o texto inteiro no quadro." });
        }
        res.json({ receipt: await enrichProposal(req.userEmail, receipt) });
      } catch (err) {
        send(res, err, "POST /api/receipts/read");
      }
    });
  });

  /* Foto da etiqueta no Modo Mercado → preço proposto. Não grava: o app põe o
     valor no campo e a pessoa confirma. Cota própria, menor que a da nota. */
  app.post("/api/prices/tag", requireAuth, async (req, res) => {
    if (await overQuota("tag-read-min", req.userEmail, 10, 60)) {
      return res.status(429).json({ error: "Muitas leituras seguidas. Aguarde um minuto." });
    }
    if (await overQuota("tag-read-day", req.userEmail, 80, 86400)) {
      return res.status(429).json({ error: "Limite de leituras de etiqueta de hoje atingido." });
    }
    imageUpload.single("photo")(req, res, async (uploadErr) => {
      if (uploadErr) {
        const tooBig = uploadErr.code === "LIMIT_FILE_SIZE";
        return res.status(tooBig ? 413 : 400).json({ error: tooBig ? "Foto grande demais. Tente de novo." : "Falha ao receber a foto." });
      }
      const f = req.file;
      if (!f?.buffer?.length) return res.status(400).json({ error: "Nenhuma foto recebida." });
      if (!IMAGE_TYPES.has(String(f.mimetype).toLowerCase())) return res.status(400).json({ error: "Envie a foto em JPG, PNG ou WEBP." });
      try {
        const completion = await groq("/chat/completions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            model: VISION_MODEL,
            temperature: 0,
            max_completion_tokens: 600,
            response_format: { type: "json_object" },
            messages: [
              { role: "system", content: TAG_SYSTEM },
              {
                role: "user",
                content: [
                  { type: "text", text: "Leia esta etiqueta de preço." },
                  { type: "image_url", image_url: { url: `data:${String(f.mimetype).toLowerCase()};base64,${f.buffer.toString("base64")}` } },
                ],
              },
            ],
          }),
        });
        const raw = extractJson(completion?.choices?.[0]?.message?.content);
        const tag = raw ? sanitizeTag(raw) : null;
        console.info("tag read", JSON.stringify({ model: VISION_MODEL, bytes: f.buffer.length, ok: !!tag }));
        if (!tag) return res.status(422).json({ error: "Não consegui ler o preço. Aproxime a câmera da etiqueta." });
        res.json({ tag });
      } catch (err) {
        send(res, err, "POST /api/prices/tag");
      }
    });
  });

  /* "2kg de picanha, carvão e 12 latas de cerveja" → itens da lista. Também só
     propõe: o app mostra uma caixinha por item e grava os marcados. */
  app.post("/api/shopping/parse", requireAuth, async (req, res) => {
    const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
    if (!text) return res.status(400).json({ error: "Escreva o que quer comprar." });
    if (text.length > 1500) return res.status(400).json({ error: "Texto longo demais. Divida em partes." });
    if (await overQuota("shopping-parse", req.userEmail, 20, 60)) {
      return res.status(429).json({ error: "Muitos pedidos seguidos. Aguarde um minuto." });
    }
    try {
      let message = null;
      for (let i = 0; i < CHAT_MODELS.length; i++) {
        try {
          const completion = await groq("/chat/completions", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              model: CHAT_MODELS[i],
              temperature: 0,
              max_completion_tokens: 1500,
              ...(REASONING ? { reasoning_effort: "low", include_reasoning: false } : null),
              tools: [PARSE_TOOL],
              tool_choice: { type: "function", function: { name: "propose_list_items" } },
              messages: [{ role: "system", content: PARSE_SYSTEM }, { role: "user", content: text }],
            }),
          });
          message = completion?.choices?.[0]?.message;
          break;
        } catch (err) {
          if (!(err instanceof RateLimitError) || i === CHAT_MODELS.length - 1) throw err;
        }
      }
      const items = parsedItemsFromMessage(message);
      if (items.length === 0) return res.status(422).json({ error: "Não encontrei itens nesse texto. Tente de outro jeito." });
      res.json({ items });
    } catch (err) {
      send(res, err, "POST /api/shopping/parse");
    }
  });
}
