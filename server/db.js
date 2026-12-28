import pg from "pg";
import { randomUUID } from "node:crypto";
import { CHECKOUT_CATEGORY as RECEIPT_CATEGORY } from "./shopping-core.js";
import { LIST_KINDS, DEFAULT_LIST_NAME, CHECKOUT_CATEGORY, defaultListId, parseQuantityText, sumItems } from "./shopping-core.js";
import { DEFAULT_CATEGORIES, CATEGORY_FALLBACK, CHECKOUT_CATEGORY_IDS, roleOf, activeNames } from "./categories-core.js";
import { DEFAULT_WALLETS, WALLET_FALLBACK, WALLET_IDS_SQL, resolveWalletIds, legacyFlags } from "./wallets-core.js";
import { LIST_TYPE_FALLBACK, ORPHAN_TYPE_NAME, isBuiltinKind } from "./list-types-core.js";
import { productMatchKey, linkMap, resolveKey, storeKeyOf, storeLabels, validCnpj, pairId, normalizeProductName as normName } from "./receipt-core.js";

const { Pool } = pg;

const DATABASE_URL = process.env.DATABASE_URL || "";

export const pool = new Pool({
  connectionString: DATABASE_URL,
  /* Neon exige TLS; o Postgres local dos testes (Docker) nao fala TLS. */
  ssl: /@(localhost|127\.0\.0\.1)[:/]/.test(DATABASE_URL) ? false : { rejectUnauthorized: false },
});

export function currentMonth() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/* E-mail e a identidade do dono de cada linha: sempre minusculo e sem espacos,
   senao "Fulano@gmail.com" e "fulano@gmail.com" virariam duas contas. */
export const normalizeEmail = (email) => String(email ?? "").trim().toLowerCase();

/* Data AAAA-MM-DD k meses depois, com o dia limitado ao fim do mes de destino
   (31/jan + 1 = 28/fev). Calculado sempre a partir do dia original, entao
   31/jan + 2 = 31/mar, e nao 28/mar como daria somar um mes de cada vez. */
export function addMonthsToDate(iso, k) {
  if (!iso) return null;
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return null;
  const target = new Date(y, m - 1 + k, 1);
  const days = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  return `${target.getFullYear()}-${String(target.getMonth() + 1).padStart(2, "0")}-${String(Math.min(d, days)).padStart(2, "0")}`;
}

/* Quantos meses de a ate b (AAAA-MM): monthDiff("2026-12", "2027-02") = 2. */
export function monthDiff(a, b) {
  const [ya, ma] = String(a).split("-").map(Number);
  const [yb, mb] = String(b).split("-").map(Number);
  return (yb - ya) * 12 + (mb - ma);
}

/* ---------- limites de tamanho (o app e publico) ---------- */
export const MAX_ITEMS = 3000;
export const MAX_ID_LENGTH = 64;
const cut = (v, max) => String(v ?? "").slice(0, max);
const T = { short: 60, title: 200, note: 500 };

/* Tabelas com dono e a coluna que, junto com o dono, forma a chave. */
const OWNED_TABLES = [
  ["months", "month"],
  ["expenses", "id"],
  ["incomes", "id"],
  ["wishlist_items", "id"],
  ["shopping_items", "id"],
  ["serasa_items", "id"],
  ["cards", "id"],
  ["card_closings", "id"],
];

/* Dono dos dados que ja existiam quando o app era de uma pessoa so. */
function legacyOwner() {
  const first = String(process.env.ALLOWED_EMAIL || process.env.ALLOWED_EMAILS || "").split(",")[0];
  return normalizeEmail(process.env.LEGACY_OWNER_EMAIL || first);
}

/* Chave arbitraria para o advisory lock da migracao. */
const MIGRATION_LOCK = 724_310_552;
/* Troque a cada mudança de esquema. Com ela gravada, o cold start não roda a
   migração: os ALTER TABLE ... IF NOT EXISTS pegam trava exclusiva da tabela
   mesmo sem ter o que fazer, e seguravam essa trava até o fim da transação
   enquanto outra instância já atendia pedidos — o "deadlock detected" do
   GET /api/data (24/12/2026). */
const SCHEMA_VERSION = "schema_2026_12_27_lojas_nomes";

async function schemaIsCurrent() {
  try {
    const { rowCount } = await pool.query("SELECT 1 FROM app_migrations WHERE id = $1", [SCHEMA_VERSION]);
    return rowCount > 0;
  } catch (err) {
    if (err.code === "42P01") return false; // banco novo: a tabela ainda não existe
    throw err;
  }
}

export async function migrate({ force = false } = {}) {
  if (!force && (await schemaIsCurrent())) return;
  const month = currentMonth();
  const client = await pool.connect();
  try {
    /* Tudo numa transacao com trava: dois cold starts ao mesmo tempo nao podem
       fazer o backfill e a troca de chave em paralelo. DDL no Postgres e
       transacional, e a trava de transacao funciona tambem atras do pooler do
       Neon (modo transacao), ao contrario da trava de sessao. */
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock($1)", [MIGRATION_LOCK]);

    await client.query(`CREATE TABLE IF NOT EXISTS months (month TEXT PRIMARY KEY)`);
    await client.query(`
      CREATE TABLE IF NOT EXISTS expenses (
        id TEXT PRIMARY KEY,
        description TEXT NOT NULL,
        category TEXT,
        value NUMERIC NOT NULL DEFAULT 0,
        note TEXT DEFAULT '',
        month TEXT NOT NULL DEFAULT '${month}',
        recurrent BOOLEAN NOT NULL DEFAULT false,
        paid_at TEXT DEFAULT NULL,
        due_date TEXT DEFAULT NULL,
        installment_total INTEGER DEFAULT NULL,
        installment_number INTEGER DEFAULT NULL,
        purchase_total NUMERIC DEFAULT NULL,
        paid_with_voucher BOOLEAN NOT NULL DEFAULT false,
        paid_with_clt_pj BOOLEAN NOT NULL DEFAULT false,
        payment_method TEXT DEFAULT NULL,
        created_at TIMESTAMPTZ DEFAULT NULL
      );
    `);
    await client.query(`
      CREATE TABLE IF NOT EXISTS incomes (
        id TEXT PRIMARY KEY,
        source TEXT NOT NULL,
        value NUMERIC NOT NULL DEFAULT 0,
        note TEXT DEFAULT '',
        month TEXT NOT NULL DEFAULT '${month}',
        recurrent BOOLEAN NOT NULL DEFAULT false,
        voucher_income BOOLEAN NOT NULL DEFAULT false,
        clt_pj_income BOOLEAN NOT NULL DEFAULT false,
        receipt_date TEXT DEFAULT NULL,
        created_at TIMESTAMPTZ DEFAULT NULL
      );
    `);
    await client.query(`
      CREATE TABLE IF NOT EXISTS wishlist_items (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        value NUMERIC NOT NULL DEFAULT 0,
        note TEXT DEFAULT '',
        done_at TEXT DEFAULT NULL,
        order_index INTEGER DEFAULT NULL
      );
    `);
    await client.query(`
      CREATE TABLE IF NOT EXISTS shopping_items (
        id TEXT PRIMARY KEY,
        list_type TEXT NOT NULL,
        title TEXT NOT NULL,
        value NUMERIC NOT NULL DEFAULT 0,
        note TEXT DEFAULT '',
        done_at TEXT DEFAULT NULL
      );
    `);
    await client.query(`
      CREATE TABLE IF NOT EXISTS serasa_items (
        id TEXT PRIMARY KEY,
        description TEXT NOT NULL,
        category TEXT,
        value NUMERIC NOT NULL DEFAULT 0,
        note TEXT DEFAULT '',
        recurrent BOOLEAN NOT NULL DEFAULT false,
        paid_at TEXT DEFAULT NULL,
        due_date TEXT DEFAULT NULL,
        installment_total INTEGER DEFAULT NULL,
        installment_number INTEGER DEFAULT NULL,
        order_index INTEGER DEFAULT NULL
      );
    `);
    await client.query(`
      CREATE TABLE IF NOT EXISTS cards (
        id TEXT PRIMARY KEY,
        payment_method TEXT NOT NULL,
        balance NUMERIC NOT NULL DEFAULT 0,
        reference_date TEXT NOT NULL,
        note TEXT DEFAULT ''
      );
    `);
    /* Fechamento de cartao do mes: nome livre + valor a pagar, preso ao mes (como
       expenses, nao global como cards). order_index para a reordenacao manual. */
    await client.query(`
      CREATE TABLE IF NOT EXISTS card_closings (
        id TEXT PRIMARY KEY,
        card_name TEXT NOT NULL,
        value NUMERIC NOT NULL DEFAULT 0,
        month TEXT NOT NULL DEFAULT '${month}',
        order_index INTEGER DEFAULT NULL,
        created_at TIMESTAMPTZ DEFAULT NULL
      );
    `);
    // Pareamento de celular. Guarda o HMAC do código, nunca o código: com 40 bits
    // de entropia um hash sem chave cai em segundos numa GPU, então só a chave
    // torna um vazamento do banco inútil. A validade é comparada com now() do
    // Postgres, nunca com Date.now() da lambda — zero desvio de relógio.
    await client.query(`
      CREATE TABLE IF NOT EXISTS pairing_codes (
        code_hash  TEXT PRIMARY KEY,
        email      TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        expires_at TIMESTAMPTZ NOT NULL
      );
    `);
    /* Contas. Existir aqui e o que mantem uma sessao valida: excluir a conta
       apaga a linha e derruba na hora os tokens ja emitidos (web e celular). */
    await client.query(`
      CREATE TABLE IF NOT EXISTS users (
        email         TEXT PRIMARY KEY,
        name          TEXT DEFAULT NULL,
        created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
        last_login_at TIMESTAMPTZ DEFAULT NULL
      );
    `);
    /* Janela fixa por chave (ex.: "redeem:<ip>"). No banco e nao em memoria: na
       Vercel cada requisicao pode cair numa instancia diferente. */
    await client.query(`
      CREATE TABLE IF NOT EXISTS rate_limits (
        key          TEXT NOT NULL,
        window_start TIMESTAMPTZ NOT NULL,
        count        INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (key, window_start)
      );
    `);

    // bancos criados antes das colunas month/recurrent existirem
    const alters = [
      `ALTER TABLE expenses ADD COLUMN IF NOT EXISTS month TEXT NOT NULL DEFAULT '${month}'`,
      `ALTER TABLE expenses ADD COLUMN IF NOT EXISTS recurrent BOOLEAN NOT NULL DEFAULT false`,
      `ALTER TABLE expenses ADD COLUMN IF NOT EXISTS paid_at TEXT DEFAULT NULL`,
      `ALTER TABLE expenses ADD COLUMN IF NOT EXISTS installment_total INTEGER DEFAULT NULL`,
      `ALTER TABLE expenses ADD COLUMN IF NOT EXISTS installment_number INTEGER DEFAULT NULL`,
      /* Valor cheio da compra parcelada. Nulo nos gastos ja gravados e em tudo que
         nao e parcelado — quem le trata a ausencia com parcela x total. */
      `ALTER TABLE expenses ADD COLUMN IF NOT EXISTS purchase_total NUMERIC DEFAULT NULL`,
      `ALTER TABLE expenses ADD COLUMN IF NOT EXISTS order_index INTEGER DEFAULT NULL`,
      `ALTER TABLE expenses ADD COLUMN IF NOT EXISTS due_date TEXT DEFAULT NULL`,
      `ALTER TABLE expenses ADD COLUMN IF NOT EXISTS paid_with_voucher BOOLEAN NOT NULL DEFAULT false`,
      `ALTER TABLE expenses ADD COLUMN IF NOT EXISTS paid_with_clt_pj BOOLEAN NOT NULL DEFAULT false`,
      `ALTER TABLE expenses ADD COLUMN IF NOT EXISTS payment_method TEXT DEFAULT NULL`,
      `ALTER TABLE expenses ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NULL`,
      `ALTER TABLE incomes ADD COLUMN IF NOT EXISTS month TEXT NOT NULL DEFAULT '${month}'`,
      `ALTER TABLE incomes ADD COLUMN IF NOT EXISTS recurrent BOOLEAN NOT NULL DEFAULT false`,
      `ALTER TABLE incomes ADD COLUMN IF NOT EXISTS receipt_date TEXT DEFAULT NULL`,
      `ALTER TABLE incomes ADD COLUMN IF NOT EXISTS voucher_income BOOLEAN NOT NULL DEFAULT false`,
      `ALTER TABLE incomes ADD COLUMN IF NOT EXISTS clt_pj_income BOOLEAN NOT NULL DEFAULT false`,
      `ALTER TABLE incomes ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NULL`,
      `ALTER TABLE incomes ADD COLUMN IF NOT EXISTS order_index INTEGER DEFAULT NULL`,
      `ALTER TABLE wishlist_items ADD COLUMN IF NOT EXISTS order_index INTEGER DEFAULT NULL`,
      `ALTER TABLE shopping_items ADD COLUMN IF NOT EXISTS order_index INTEGER DEFAULT NULL`,
      // Campos opcionais do UI kit: quantidade do item ("5 kg"), data desejada do
      // desejo e o final do cartão ("4821"). Nulos em tudo que já existe.
      `ALTER TABLE shopping_items ADD COLUMN IF NOT EXISTS quantity TEXT DEFAULT NULL`,
      `ALTER TABLE wishlist_items ADD COLUMN IF NOT EXISTS target_date TEXT DEFAULT NULL`,
      `ALTER TABLE cards ADD COLUMN IF NOT EXISTS last_digits TEXT DEFAULT NULL`,
      /* A compra parcelada: o mesmo id em todas as parcelas, de todos os meses.
         Nulo em gasto que nao e parcela. */
      `ALTER TABLE expenses ADD COLUMN IF NOT EXISTS installment_group TEXT DEFAULT NULL`,
      /* "Prioridade": vale so no mes; createMonth e as parcelas nao a copiam. */
      `ALTER TABLE expenses ADD COLUMN IF NOT EXISTS priority BOOLEAN NOT NULL DEFAULT false`,
      /* Fechamento de cartao pago: a data (AAAA-MM-DD) ou nulo. Vale so no mes
         do fechamento — fechamento nao passa para o mes seguinte. */
      `ALTER TABLE card_closings ADD COLUMN IF NOT EXISTS paid_at TEXT DEFAULT NULL`,
      /* Listas de compras ricas (Mercado e Farmacia, fase 1): a lista do item,
         quantidade numerica, marca, embalagem, carrinho, etiqueta e quem
         adicionou. Nulos em tudo que ja existe. */
      `ALTER TABLE shopping_items ADD COLUMN IF NOT EXISTS list_id TEXT DEFAULT NULL`,
      `ALTER TABLE shopping_items ADD COLUMN IF NOT EXISTS qty NUMERIC DEFAULT NULL`,
      `ALTER TABLE shopping_items ADD COLUMN IF NOT EXISTS unit TEXT DEFAULT NULL`,
      `ALTER TABLE shopping_items ADD COLUMN IF NOT EXISTS brand TEXT DEFAULT NULL`,
      `ALTER TABLE shopping_items ADD COLUMN IF NOT EXISTS size_value NUMERIC DEFAULT NULL`,
      `ALTER TABLE shopping_items ADD COLUMN IF NOT EXISTS size_unit TEXT DEFAULT NULL`,
      `ALTER TABLE shopping_items ADD COLUMN IF NOT EXISTS in_cart_at TEXT DEFAULT NULL`,
      `ALTER TABLE shopping_items ADD COLUMN IF NOT EXISTS shelf_price NUMERIC DEFAULT NULL`,
      `ALTER TABLE shopping_items ADD COLUMN IF NOT EXISTS added_by TEXT DEFAULT NULL`,
    ];
    for (const sql of alters) await client.query(sql);

    await migrateOwnership(client);

    await client.query("CREATE INDEX IF NOT EXISTS expenses_user_group_idx ON expenses (user_email, installment_group)");
    /* Parcelas que a pessoa apagou de proposito ("so esta" ou "esta e as
       proximas"): a sincronizacao nunca as recria. */
    await client.query(`
      CREATE TABLE IF NOT EXISTS installment_skips (
        user_email         TEXT NOT NULL,
        installment_group  TEXT NOT NULL,
        installment_number INTEGER NOT NULL,
        PRIMARY KEY (user_email, installment_group, installment_number)
      );
    `);
    /* Passos de dados que rodam uma vez so (o resto da migracao e idempotente
       por natureza e roda a cada cold start). */
    await client.query(`
      CREATE TABLE IF NOT EXISTS app_migrations (
        id      TEXT PRIMARY KEY,
        done_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
    `);
    await runOnce(client, "installment_groups_v1", backfillInstallmentGroups);

    /* Cadastro de formas de pagamento por conta. Antes elas existiam so como
       texto nos gastos, mais uma lista fixa no codigo com os cartoes de uma
       pessoa so. Arquivar nao apaga: some dos seletores, os gastos ficam. */
    await client.query(`
      CREATE TABLE IF NOT EXISTS payment_methods (
        user_email  TEXT NOT NULL,
        id          TEXT NOT NULL,
        name        TEXT NOT NULL,
        kind        TEXT NOT NULL DEFAULT 'other',
        last_digits TEXT DEFAULT NULL,
        archived_at TIMESTAMPTZ DEFAULT NULL,
        order_index INTEGER DEFAULT NULL,
        created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
        PRIMARY KEY (user_email, id)
      );
    `);
    await client.query("CREATE UNIQUE INDEX IF NOT EXISTS payment_methods_user_name_idx ON payment_methods (user_email, lower(name))");
    /* Dia de fechamento do cartao (1-31), para o lembrete do celular. */
    await client.query("ALTER TABLE payment_methods ADD COLUMN IF NOT EXISTS closing_day INTEGER DEFAULT NULL");
    await runOnce(client, "payment_methods_v1", seedPaymentMethods);
    await migrateShoppingLists(client);
    await migrateReceipts(client);
    await migrateHouseholds(client);
    await migratePantry(client);
    await migrateCategories(client);
    await migrateWallets(client);
    await migrateListTypes(client);
    await migrateStores(client);
    await runOnce(client, "shopping_qty_v1", backfillShoppingQty);
    await client.query("INSERT INTO app_migrations (id) VALUES ($1) ON CONFLICT DO NOTHING", [SCHEMA_VERSION]);

    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/* De app de uma pessoa so para varios usuarios: toda linha ganha dono, as
   linhas que ja existiam vao para o dono antigo, e a chave primaria passa a
   incluir o dono — um id repetido entre duas contas nao colide nem sobrescreve.
   Idempotente: roda a cada cold start e nao faz nada da segunda vez em diante. */
async function migrateOwnership(client) {
  for (const [table] of OWNED_TABLES) {
    await client.query(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS user_email TEXT`);
  }

  let orphans = 0;
  for (const [table] of OWNED_TABLES) {
    const { rows } = await client.query(`SELECT COUNT(*)::int AS n FROM ${table} WHERE user_email IS NULL`);
    orphans += rows[0].n;
  }
  if (orphans > 0) {
    const owner = legacyOwner();
    /* Sem dono definido, falha alto: deixar linhas sem dono seria deixa-las
       sem protecao nenhuma, ou fazer sumir os dados de quem ja usava o app. */
    if (!owner) {
      throw new Error(
        "Há dados sem dono no banco. Defina LEGACY_OWNER_EMAIL (ou ALLOWED_EMAIL) com o e-mail de quem já usava o app."
      );
    }
    for (const [table] of OWNED_TABLES) {
      await client.query(`UPDATE ${table} SET user_email = $1 WHERE user_email IS NULL`, [owner]);
    }
    await client.query("INSERT INTO users (email) VALUES ($1) ON CONFLICT DO NOTHING", [owner]);
  }

  for (const [table, key] of OWNED_TABLES) {
    await client.query(`ALTER TABLE ${table} ALTER COLUMN user_email SET NOT NULL`);
    const { rows: pkCols } = await client.query(
      `SELECT a.attname
         FROM pg_index i
         JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey)
        WHERE i.indrelid = $1::regclass AND i.indisprimary`,
      [table]
    );
    if (!pkCols.some((c) => c.attname === "user_email")) {
      const { rows: con } = await client.query(
        "SELECT conname FROM pg_constraint WHERE conrelid = $1::regclass AND contype = 'p'",
        [table]
      );
      const drop = con[0] ? `DROP CONSTRAINT ${con[0].conname}, ` : "";
      await client.query(`ALTER TABLE ${table} ${drop}ADD PRIMARY KEY (user_email, ${key})`);
    }
  }

  await client.query("CREATE INDEX IF NOT EXISTS expenses_user_month_idx ON expenses (user_email, month)");
  await client.query("CREATE INDEX IF NOT EXISTS incomes_user_month_idx ON incomes (user_email, month)");
  await client.query("CREATE INDEX IF NOT EXISTS card_closings_user_month_idx ON card_closings (user_email, month)");
  await client.query("CREATE INDEX IF NOT EXISTS shopping_items_user_list_idx ON shopping_items (user_email, list_type)");
}

/* Varias listas por tipo. Idempotente: os itens sem lista vao para a lista
   padrao do tipo, que e criada para quem ja tinha itens. */
async function migrateShoppingLists(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS shopping_lists (
      user_email  TEXT NOT NULL,
      id          TEXT NOT NULL,
      kind        TEXT NOT NULL,
      name        TEXT NOT NULL,
      budget      NUMERIC DEFAULT NULL,
      order_index INTEGER DEFAULT NULL,
      archived_at TEXT DEFAULT NULL,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (user_email, id)
    );
  `);
  for (const kind of LIST_KINDS) {
    await client.query(
      `INSERT INTO shopping_lists (user_email, id, kind, name, order_index)
       SELECT DISTINCT user_email, $1::text, $2::text, $3::text, $4::int FROM shopping_items WHERE list_type = $2::text
       ON CONFLICT (user_email, id) DO NOTHING`,
      [defaultListId(kind), kind, DEFAULT_LIST_NAME[kind], kind === "mercado" ? 0 : 1]
    );
  }
  await client.query("UPDATE shopping_items SET list_id = 'default-' || list_type WHERE list_id IS NULL");
  await client.query("CREATE INDEX IF NOT EXISTS shopping_items_user_listid_idx ON shopping_items (user_email, list_id)");
}

/* Casa (fase 3): moradores e listas compartilhadas. Uma lista da casa tem
   como dono a propria casa ("casa:<id>" em user_email), e nao quem a criou:
   quem sai perde o acesso e a lista continua com os outros moradores. As
   financas (gastos, ganhos, cartoes, notas) continuam individuais. */
async function migrateHouseholds(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS households (
      id         TEXT PRIMARY KEY,
      name       TEXT NOT NULL,
      created_by TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  `);
  await client.query(`
    CREATE TABLE IF NOT EXISTS household_members (
      household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
      user_email   TEXT NOT NULL,
      role         TEXT NOT NULL DEFAULT 'member',
      joined_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (household_id, user_email)
    );
  `);
  await client.query("CREATE INDEX IF NOT EXISTS household_members_user_idx ON household_members (user_email)");
  /* Convite: so o HMAC do codigo, uso unico, como no pareamento do celular. */
  await client.query(`
    CREATE TABLE IF NOT EXISTS household_invites (
      code_hash    TEXT PRIMARY KEY,
      household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
      created_by   TEXT NOT NULL,
      expires_at   TIMESTAMPTZ NOT NULL
    );
  `);
}

/* Despensa (fase 6): so as correcoes da pessoa ("acabou", "ainda tenho"),
   uma por produto e por dono (a pessoa ou "casa:<id>"). O resto e calculado
   das notas e das listas a cada leitura (pantry-core.js). */
/* Cadastro de categorias por conta (gastos e dívidas). Os gastos continuam
   guardando o nome; o cadastro dá cor, ícone, ordem e o "arquivar". */
async function migrateCategories(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS categories (
      user_email  TEXT NOT NULL,
      id          TEXT NOT NULL,
      scope       TEXT NOT NULL,
      name        TEXT NOT NULL,
      color       TEXT NOT NULL,
      icon        TEXT NOT NULL,
      archived_at TIMESTAMPTZ DEFAULT NULL,
      order_index INTEGER DEFAULT NULL,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (user_email, id)
    );
  `);
  await client.query("CREATE UNIQUE INDEX IF NOT EXISTS categories_user_scope_name_idx ON categories (user_email, scope, lower(name))");
}

/* Cadastro de carteiras por conta (wallets-core.js). wallet_ids nulo = linha
   anterior às carteiras: quem lê deriva as padrão das booleanas. */
async function migrateWallets(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS wallets (
      user_email  TEXT NOT NULL,
      id          TEXT NOT NULL,
      name        TEXT NOT NULL,
      color       TEXT NOT NULL,
      icon        TEXT NOT NULL,
      archived_at TIMESTAMPTZ DEFAULT NULL,
      order_index INTEGER DEFAULT NULL,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (user_email, id)
    );
  `);
  await client.query("CREATE UNIQUE INDEX IF NOT EXISTS wallets_user_name_idx ON wallets (user_email, lower(name))");
  await client.query("ALTER TABLE expenses ADD COLUMN IF NOT EXISTS wallet_ids TEXT[] DEFAULT NULL");
  await client.query("ALTER TABLE incomes ADD COLUMN IF NOT EXISTS wallet_ids TEXT[] DEFAULT NULL");
}

/* Tipos de lista cadastrados por conta (list-types-core.js). O id do tipo é o
   `kind` das listas dele; category_id é a categoria sugerida ao finalizar. */
async function migrateListTypes(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS list_types (
      user_email  TEXT NOT NULL,
      id          TEXT NOT NULL,
      name        TEXT NOT NULL,
      color       TEXT NOT NULL,
      icon        TEXT NOT NULL,
      category_id TEXT DEFAULT NULL,
      archived_at TIMESTAMPTZ DEFAULT NULL,
      order_index INTEGER DEFAULT NULL,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (user_email, id)
    );
  `);
  await client.query("CREATE UNIQUE INDEX IF NOT EXISTS list_types_user_name_idx ON list_types (user_email, lower(name))");
}

async function migratePantry(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS pantry_marks (
      owner       TEXT NOT NULL,
      product_key TEXT NOT NULL,
      kind        TEXT NOT NULL,
      marked_on   TEXT NOT NULL,
      marked_by   TEXT DEFAULT NULL,
      PRIMARY KEY (owner, product_key)
    );
  `);
}

/* "5 kg" no texto livre vira quantidade e unidade; o resto fica como esta. */
async function backfillShoppingQty(client) {
  const { rows } = await client.query("SELECT user_email, id, quantity FROM shopping_items WHERE quantity IS NOT NULL AND qty IS NULL");
  for (const r of rows) {
    const p = parseQuantityText(r.quantity);
    if (p) await client.query("UPDATE shopping_items SET qty = $3, unit = $4 WHERE user_email = $1 AND id = $2", [r.user_email, r.id, p.qty, p.unit]);
  }
}

/* Notas fiscais lidas por foto (fase 2). A foto não é guardada; só o que foi
   conferido pela pessoa. O vínculo com o gasto fica em receipts.expense_id
   (não numa coluna do gasto): o mês é regravado por substituição total pelos
   apps, e uma coluna que eles não conhecem se perderia. */
async function migrateReceipts(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS receipts (
      user_email     TEXT NOT NULL,
      id             TEXT NOT NULL,
      store_name     TEXT NOT NULL,
      cnpj           TEXT DEFAULT NULL,
      issued_on      TEXT NOT NULL,
      issued_time    TEXT DEFAULT NULL,
      access_key     TEXT DEFAULT NULL,
      discount       NUMERIC NOT NULL DEFAULT 0,
      total          NUMERIC NOT NULL,
      payment_method TEXT DEFAULT NULL,
      kind           TEXT NOT NULL DEFAULT 'mercado',
      expense_id     TEXT DEFAULT NULL,
      source         TEXT NOT NULL DEFAULT 'foto',
      created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (user_email, id)
    );
  `);
  await client.query(`
    CREATE TABLE IF NOT EXISTS receipt_items (
      user_email  TEXT NOT NULL,
      receipt_id  TEXT NOT NULL,
      idx         INTEGER NOT NULL,
      description TEXT NOT NULL,
      name        TEXT NOT NULL,
      norm_name   TEXT NOT NULL,
      qty         NUMERIC NOT NULL DEFAULT 1,
      unit        TEXT NOT NULL DEFAULT 'un',
      unit_price  NUMERIC NOT NULL,
      total       NUMERIC NOT NULL,
      PRIMARY KEY (user_email, receipt_id, idx)
    );
  `);
  await client.query("CREATE UNIQUE INDEX IF NOT EXISTS receipts_user_key_idx ON receipts (user_email, access_key) WHERE access_key IS NOT NULL");
  await client.query("CREATE INDEX IF NOT EXISTS receipts_user_date_idx ON receipts (user_email, issued_on)");
  await client.query("CREATE INDEX IF NOT EXISTS receipt_items_user_name_idx ON receipt_items (user_email, norm_name)");
  /* Preços: peças informadas à mão (a nota de item pesado não diz quantas
     eram) e junções de produtos feitas à mão (receipt-core productMatchKey). */
  await client.query("ALTER TABLE receipt_items ADD COLUMN IF NOT EXISTS pieces INTEGER DEFAULT NULL");
  await client.query(`
    CREATE TABLE IF NOT EXISTS product_links (
      user_email TEXT NOT NULL,
      alias_key  TEXT NOT NULL,
      target_key TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (user_email, alias_key)
    );
  `);
}

/* Lojas por filial (receipt-core storeKeyOf): a chave é o CNPJ válido ou
   "nome:<nome normalizado>". custom_name é o nome que a pessoa deu.
   cnpj_directory guarda só dado público de empresa (BrasilAPI), sem usuário.
   product_dismissals: pares que a pessoa disse que NÃO são o mesmo produto. */
async function migrateStores(client) {
  await client.query("ALTER TABLE receipts ADD COLUMN IF NOT EXISTS store_key TEXT DEFAULT NULL");
  await client.query(`
    CREATE TABLE IF NOT EXISTS stores (
      user_email  TEXT NOT NULL,
      key         TEXT NOT NULL,
      cnpj        TEXT DEFAULT NULL,
      custom_name TEXT DEFAULT NULL,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (user_email, key)
    );
  `);
  await client.query(`
    CREATE TABLE IF NOT EXISTS cnpj_directory (
      cnpj         TEXT PRIMARY KEY,
      nome_fantasia TEXT DEFAULT NULL,
      razao_social TEXT DEFAULT NULL,
      bairro       TEXT DEFAULT NULL,
      municipio    TEXT DEFAULT NULL,
      uf           TEXT DEFAULT NULL,
      found        BOOLEAN NOT NULL DEFAULT true,
      fetched_at   TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  `);
  await client.query(`
    CREATE TABLE IF NOT EXISTS product_dismissals (
      user_email TEXT NOT NULL,
      key_a      TEXT NOT NULL,
      key_b      TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (user_email, key_a, key_b)
    );
  `);
  /* Notas antigas: a chave sai do CNPJ (só se for válido) ou do nome lido. */
  const { rows } = await client.query("SELECT user_email, id, cnpj, store_name FROM receipts WHERE store_key IS NULL");
  for (const r of rows) {
    const key = storeKeyOf(r.cnpj, r.store_name);
    await client.query("UPDATE receipts SET store_key = $3 WHERE user_email = $1 AND id = $2", [r.user_email, r.id, key]);
    await client.query(
      "INSERT INTO stores (user_email, key, cnpj) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING",
      [r.user_email, key, key.startsWith("nome:") ? null : key]
    );
  }
}

async function runOnce(client, id, fn) {
  const { rowCount } = await client.query("SELECT 1 FROM app_migrations WHERE id = $1", [id]);
  if (rowCount > 0) return;
  await fn(client);
  await client.query("INSERT INTO app_migrations (id) VALUES ($1)", [id]);
}

/* ---------- formas de pagamento ---------- */

/* Os cartoes que vinham fixos no codigo quando o app era de uma pessoa so. */
const OLD_FIXED_CARDS = ["Cartão Nubank Fran", "Cartão Nubank Andrews", "Cartão Sams", "Cartão Renner"];
export const PAYMENT_KINDS = ["pix", "card", "cash", "debit", "other"];

export function guessPaymentKind(name) {
  const n = String(name || "").toLowerCase();
  if (/\bpix\b/.test(n)) return "pix";
  if (/cart[aã]o|cr[eé]dito|card/.test(n)) return "card";
  if (/dinheiro|esp[eé]cie/.test(n)) return "cash";
  if (/d[eé]bito|boleto|transfer/.test(n)) return "debit";
  return "other";
}

/* Cada conta recebe no cadastro as formas que ja usou (gastos, saldos de
   cartao e fechamentos). Quem usava os cartoes da antiga lista fixa recebe os
   quatro, para nada sumir do seletor. "Pix" nao entra: continua fixo no app. */
async function seedPaymentMethods(client) {
  const { rows } = await client.query(`
    SELECT user_email, payment_method AS name FROM expenses WHERE payment_method IS NOT NULL AND payment_method <> ''
    UNION SELECT user_email, payment_method FROM cards WHERE payment_method IS NOT NULL AND payment_method <> ''
    UNION SELECT user_email, card_name FROM card_closings WHERE card_name IS NOT NULL AND card_name <> ''`);
  const byUser = new Map();
  for (const r of rows) {
    if (!byUser.has(r.user_email)) byUser.set(r.user_email, new Set());
    byUser.get(r.user_email).add(r.name.trim());
  }
  for (const [u, names] of byUser) {
    if (OLD_FIXED_CARDS.some((c) => names.has(c))) for (const c of OLD_FIXED_CARDS) names.add(c);
    names.delete("Pix");
    const { rows: cards } = await client.query("SELECT payment_method, last_digits FROM cards WHERE user_email = $1", [u]);
    const digits = new Map(cards.map((c) => [c.payment_method, c.last_digits]));
    let order = 0;
    for (const name of [...names].sort((a, b) => a.localeCompare(b, "pt-BR"))) {
      await client.query(
        `INSERT INTO payment_methods (user_email, id, name, kind, last_digits, order_index)
         VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING`,
        [u, randomUUID(), cut(name, T.short), guessPaymentKind(name), digits.get(name) || null, order++]
      );
    }
  }
}

export class ConflictError extends Error {}

export async function getPaymentMethodRegistry(email) {
  const { rows } = await pool.query(
    `SELECT id, name, kind, last_digits AS "lastDigits", closing_day AS "closingDay", archived_at IS NOT NULL AS archived
       FROM payment_methods WHERE user_email = $1
      ORDER BY archived_at IS NOT NULL, order_index NULLS LAST, lower(name)`,
    [normalizeEmail(email)]
  );
  return rows;
}

/* Cria uma forma. O mesmo nome (sem diferenciar maiusculas) arquivado volta a
   valer; ativo e conflito. */
const closingDayOf = (v) => (Number.isInteger(v) && v >= 1 && v <= 31 ? v : null);

export async function createPaymentMethod(email, { id, name, kind, lastDigits, closingDay }) {
  const u = normalizeEmail(email);
  const clean = cut(String(name || "").trim(), T.short);
  return inTransaction(async (client) => {
    await lockUser(client, u);
    const { rows: same } = await client.query(
      "SELECT id, archived_at FROM payment_methods WHERE user_email = $1 AND lower(name) = lower($2)",
      [u, clean]
    );
    if (same[0] && !same[0].archived_at) throw new ConflictError("Já existe uma forma de pagamento com esse nome.");
    if (same[0]) {
      await client.query("UPDATE payment_methods SET archived_at = NULL WHERE user_email = $1 AND id = $2", [u, same[0].id]);
      return same[0].id;
    }
    const { rows: max } = await client.query("SELECT COALESCE(MAX(order_index), -1) + 1 AS n FROM payment_methods WHERE user_email = $1", [u]);
    const newId = id || randomUUID();
    await client.query(
      `INSERT INTO payment_methods (user_email, id, name, kind, last_digits, order_index, closing_day) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [u, newId, clean, PAYMENT_KINDS.includes(kind) ? kind : guessPaymentKind(clean), lastDigitsOf(lastDigits), max[0].n, closingDayOf(closingDay)]
    );
    return newId;
  });
}

/* Renomeia, troca o tipo, o final do cartao ou arquiva. Renomear leva o nome
   novo para os gastos, os saldos de cartao e os fechamentos que usavam o antigo. */
export async function updatePaymentMethod(email, id, { name, kind, lastDigits, archived, closingDay }) {
  const u = normalizeEmail(email);
  return inTransaction(async (client) => {
    await lockUser(client, u);
    const { rows } = await client.query("SELECT name FROM payment_methods WHERE user_email = $1 AND id = $2", [u, id]);
    if (rows.length === 0) throw new NotFoundError("Forma de pagamento não encontrada.");
    const oldName = rows[0].name;
    if (typeof name === "string" && name.trim() && name.trim() !== oldName) {
      const newName = cut(name.trim(), T.short);
      const { rowCount: clash } = await client.query(
        "SELECT 1 FROM payment_methods WHERE user_email = $1 AND lower(name) = lower($2) AND id <> $3",
        [u, newName, id]
      );
      if (clash > 0) throw new ConflictError("Já existe uma forma de pagamento com esse nome.");
      await client.query("UPDATE payment_methods SET name = $3 WHERE user_email = $1 AND id = $2", [u, id, newName]);
      await client.query("UPDATE expenses SET payment_method = $3 WHERE user_email = $1 AND payment_method = $2", [u, oldName, newName]);
      await client.query("UPDATE cards SET payment_method = $3 WHERE user_email = $1 AND payment_method = $2", [u, oldName, newName]);
      await client.query("UPDATE card_closings SET card_name = $3 WHERE user_email = $1 AND card_name = $2", [u, oldName, newName]);
    }
    if (PAYMENT_KINDS.includes(kind)) {
      await client.query("UPDATE payment_methods SET kind = $3 WHERE user_email = $1 AND id = $2", [u, id, kind]);
    }
    if (lastDigits !== undefined) {
      await client.query("UPDATE payment_methods SET last_digits = $3 WHERE user_email = $1 AND id = $2", [u, id, lastDigitsOf(lastDigits)]);
    }
    if (closingDay !== undefined) {
      await client.query("UPDATE payment_methods SET closing_day = $3 WHERE user_email = $1 AND id = $2", [u, id, closingDayOf(closingDay)]);
    }
    if (typeof archived === "boolean") {
      await client.query(
        `UPDATE payment_methods SET archived_at = ${archived ? "COALESCE(archived_at, now())" : "NULL"} WHERE user_email = $1 AND id = $2`,
        [u, id]
      );
    }
  });
}

/* ---------- parcelas ----------
   Cada compra parcelada tem um installment_group, o mesmo em todas as parcelas.
   Grupos de antes deste campo ganham o prefixo "lg-": como ninguem registrou as
   parcelas que a pessoa apagou antes disso, eles so sao sincronizados para o
   mes corrente em diante, para nao ressuscitar uma parcela quitada no passado. */
const LEGACY_GROUP = "lg-";

/* Encadeia as parcelas antigas: mesma descricao, total, forma de pagamento e
   valor, com o numero subindo junto com o mes. Depois completa, do mes corrente
   em diante, as parcelas que nunca chegaram a um mes ja criado. */
async function backfillInstallmentGroups(client) {
  const { rows } = await client.query(
    `SELECT user_email, id, month, description, value, payment_method, installment_total, installment_number
       FROM expenses
      WHERE installment_total IS NOT NULL AND installment_number IS NOT NULL AND installment_group IS NULL
      ORDER BY user_email, month, installment_number`
  );
  const chains = new Map(); // user|descricao|total|forma|valor -> [{ group, month, number }]
  const assign = [];
  for (const r of rows) {
    const key = [r.user_email, r.description, r.installment_total, r.payment_method || "", Number(r.value)].join("|");
    const open = chains.get(key) || [];
    const chain = open.find((c) => c.month < r.month && c.number + monthDiff(c.month, r.month) === r.installment_number);
    if (chain) {
      chain.month = r.month;
      chain.number = r.installment_number;
      assign.push([r.user_email, r.id, chain.group]);
    } else {
      const group = LEGACY_GROUP + r.id;
      open.push({ group, month: r.month, number: r.installment_number });
      chains.set(key, open);
      assign.push([r.user_email, r.id, group]);
    }
  }
  for (const [u, id, group] of assign) {
    await client.query("UPDATE expenses SET installment_group = $3 WHERE user_email = $1 AND id = $2", [u, id, group]);
  }

  const { rows: users } = await client.query("SELECT DISTINCT user_email FROM expenses WHERE installment_group IS NOT NULL");
  for (const { user_email: u } of users) {
    const { rows: months } = await client.query(
      "SELECT month FROM months WHERE user_email = $1 AND month >= $2 ORDER BY month",
      [u, currentMonth()]
    );
    for (const { month } of months) await syncGroupsInto(client, u, month);
  }
}

/* Garante, no mes target, a parcela de cada compra que ja tem parcela num mes
   anterior e ainda nao terminou. O numero segue o calendario: a parcela n de
   dezembro vira n+2 em fevereiro, mesmo sem janeiro criado. Nao recria parcela
   que ja existe em qualquer mes nem uma que a pessoa apagou. Devolve quantas criou. */
async function syncGroupsInto(client, u, target, onlyGroups = null) {
  const { rows } = await client.query(
    `SELECT DISTINCT ON (installment_group)
            installment_group AS "group", month, installment_number AS "number", installment_total AS "total",
            description, category, value, note, due_date AS "dueDate", purchase_total AS "purchaseTotal",
            paid_with_voucher AS "paidWithVoucher", paid_with_clt_pj AS "paidWithCltPj", payment_method AS "paymentMethod",
            ${WALLET_IDS_SQL.expense}
       FROM expenses
      WHERE user_email = $1 AND installment_group IS NOT NULL AND month < $2
        AND installment_total IS NOT NULL AND installment_number IS NOT NULL
        AND ($3::text[] IS NULL OR installment_group = ANY($3))
      ORDER BY installment_group, month DESC, installment_number DESC`,
    [u, target, onlyGroups]
  );
  const pastMonth = target < currentMonth();
  let created = 0;
  for (const e of rows) {
    if (pastMonth && e.group.startsWith(LEGACY_GROUP)) continue;
    const k = monthDiff(e.month, target);
    const number = e.number + k;
    if (k < 1 || number > e.total) continue;
    const { rowCount: taken } = await client.query(
      `SELECT 1 FROM expenses WHERE user_email = $1 AND installment_group = $2 AND installment_number = $3
       UNION ALL
       SELECT 1 FROM installment_skips WHERE user_email = $1 AND installment_group = $2 AND installment_number = $3`,
      [u, e.group, number]
    );
    if (taken > 0) continue;
    /* A mesma parcela ja esta no mes, mas em OUTRO grupo: mesma descricao,
       mesmo numero e mesmo valor. Acontece quando a compra se partiu em dois
       grupos (o encadeamento das parcelas antigas exige total, valor e
       descricao iguais; editar o total num mes ja basta para quebrar). Criar
       aqui duplicava o gasto (Emprestimo 3/22 e 3/36 lado a lado em 2026-12).
       O valor entra na comparacao de proposito: compras diferentes com o
       mesmo nome (dois emprestimos "Emprestimo atos") continuam sincronizando. */
    const { rowCount: twin } = await client.query(
      `SELECT 1 FROM expenses
        WHERE user_email = $1 AND month = $2 AND installment_number = $3
          AND description IS NOT DISTINCT FROM $4 AND value = $5::numeric
        LIMIT 1`,
      [u, target, number, e.description, e.value]
    );
    if (twin > 0) continue;
    await insertExpense(client, u, target, {
      id: randomUUID(),
      description: e.description,
      category: e.category,
      value: e.value,
      note: e.note,
      recurrent: false,
      dueDate: addMonthsToDate(e.dueDate, k),
      installmentTotal: e.total,
      installmentNumber: number,
      installmentGroup: e.group,
      purchaseTotal: e.purchaseTotal ?? null,
      walletIds: e.walletIds,
      paymentMethod: e.paymentMethod,
    });
    created++;
  }
  return created;
}

/* Depois de gravar o mes `from`: leva as parcelas em andamento dele para os
   meses posteriores que ja existem. Devolve os meses que ganharam parcela. */
async function syncForwardFrom(client, u, from) {
  const { rows: groups } = await client.query(
    `SELECT DISTINCT installment_group AS g FROM expenses
      WHERE user_email = $1 AND month = $2 AND installment_group IS NOT NULL
        AND installment_total IS NOT NULL AND installment_number < installment_total`,
    [u, from]
  );
  if (groups.length === 0) return [];
  const { rows: later } = await client.query(
    "SELECT month FROM months WHERE user_email = $1 AND month > $2 ORDER BY month",
    [u, from]
  );
  const touched = [];
  const only = groups.map((r) => r.g);
  for (const { month } of later) {
    if ((await syncGroupsInto(client, u, month, only)) > 0) touched.push(month);
  }
  return touched;
}

/* Um lock por conta: duas abas ou o celular salvando ao mesmo tempo nao criam
   a mesma parcela duas vezes. */
const lockUser = (client, u) => client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`mf:${u}`]);

async function inTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const out = await fn(client);
    await client.query("COMMIT");
    return out;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/* Ao abrir um mes: puxa as parcelas que faltam vindas dos meses anteriores
   (a compra lancada em dezembro depois de janeiro ja existir). */
export async function syncMonth(email, month) {
  const u = normalizeEmail(email);
  return inTransaction(async (client) => {
    const { rowCount } = await client.query("SELECT 1 FROM months WHERE user_email = $1 AND month = $2", [u, month]);
    if (rowCount === 0) return 0;
    await lockUser(client, u);
    return syncGroupsInto(client, u, month);
  });
}

const INSTALLMENT_FIELDS = { description: "description", value: "value", category: "category", paymentMethod: "payment_method", note: "note" };

/* "Esta e as proximas": aplica as mudancas na parcela fromNumber e nas
   seguintes da compra. Pagamento nunca e tocado. */
export async function updateInstallmentsFrom(email, group, fromNumber, changes) {
  const u = normalizeEmail(email);
  const sets = [];
  const vals = [u, group, fromNumber];
  for (const [key, col] of Object.entries(INSTALLMENT_FIELDS)) {
    if (!(key in changes)) continue;
    let v = changes[key];
    if (key === "value") v = Number(v) || 0;
    else if (key === "description") v = cut(v, T.title);
    else if (key === "note") v = cut(v, T.note);
    else v = v ? cut(v, T.short) : null;
    vals.push(v);
    sets.push(`${col} = $${vals.length}`);
  }
  if (sets.length === 0) return [];
  return inTransaction(async (client) => {
    await lockUser(client, u);
    const { rows } = await client.query(
      `UPDATE expenses SET ${sets.join(", ")}
        WHERE user_email = $1 AND installment_group = $2 AND installment_number >= $3
        RETURNING month`,
      vals
    );
    if (rows.length === 0) throw new NotFoundError("Compra parcelada não encontrada.");
    return [...new Set(rows.map((r) => r.month))].sort();
  });
}

/* "Esta e as proximas" na exclusao: apaga e registra para nao voltarem. */
export async function deleteInstallmentsFrom(email, group, fromNumber) {
  const u = normalizeEmail(email);
  return inTransaction(async (client) => {
    await lockUser(client, u);
    const { rows: meta } = await client.query(
      "SELECT MAX(installment_total) AS total FROM expenses WHERE user_email = $1 AND installment_group = $2",
      [u, group]
    );
    const total = meta[0]?.total;
    if (total == null) throw new NotFoundError("Compra parcelada não encontrada.");
    const { rows } = await client.query(
      `DELETE FROM expenses WHERE user_email = $1 AND installment_group = $2 AND installment_number >= $3 RETURNING month`,
      [u, group, fromNumber]
    );
    await client.query(
      `INSERT INTO installment_skips (user_email, installment_group, installment_number)
       SELECT $1, $2, n FROM generate_series($3::int, $4::int) AS n ON CONFLICT DO NOTHING`,
      [u, group, fromNumber, total]
    );
    return [...new Set(rows.map((r) => r.month))].sort();
  });
}

/* Todas as parcelas de todas as compras da pessoa, para a visao "Parcelados".
   O resumo (quanto falta, projecao) e calculado no cliente. */
export async function getInstallments(email) {
  const { rows } = await pool.query(
    `SELECT installment_group AS "group", id, month, description, category, value, payment_method AS "paymentMethod",
            installment_number AS "number", installment_total AS "total", purchase_total AS "purchaseTotal",
            paid_at AS "paidAt", due_date AS "dueDate"
       FROM expenses
      WHERE user_email = $1 AND installment_group IS NOT NULL AND installment_total IS NOT NULL
      ORDER BY installment_group, installment_number`,
    [normalizeEmail(email)]
  );
  const byGroup = new Map();
  for (const r of rows) {
    const p = { id: r.id, month: r.month, number: r.number, value: Number(r.value), paidAt: r.paidAt, dueDate: r.dueDate };
    const g = byGroup.get(r.group);
    if (g) {
      g.parcels.push(p);
      Object.assign(g, { description: r.description, category: r.category, paymentMethod: r.paymentMethod, total: r.total });
      if (r.purchaseTotal != null) g.purchaseTotal = Number(r.purchaseTotal);
    } else {
      byGroup.set(r.group, {
        group: r.group, description: r.description, category: r.category, paymentMethod: r.paymentMethod,
        total: r.total, purchaseTotal: r.purchaseTotal == null ? null : Number(r.purchaseTotal), parcels: [p],
      });
    }
  }
  return [...byGroup.values()];
}

/* ---------- contas ---------- */

/* Login: cria a conta na primeira vez e garante o mes corrente para quem ainda
   nao tem nenhum (conta nova abre direto no mes atual, vazio). */
export async function ensureUser(email, name) {
  const u = normalizeEmail(email);
  const { rows } = await pool.query(
    `INSERT INTO users (email, name, last_login_at) VALUES ($1, $2, now())
     ON CONFLICT (email) DO UPDATE SET last_login_at = now(), name = COALESCE(EXCLUDED.name, users.name)
     RETURNING (xmax = 0) AS inserted`,
    [u, name ? cut(name, T.title) : null]
  );
  await pool.query(
    `INSERT INTO months (user_email, month)
     SELECT $1, $2 WHERE NOT EXISTS (SELECT 1 FROM months WHERE user_email = $1)`,
    [u, currentMonth()]
  );
  return { isNew: !!rows[0]?.inserted };
}

export async function userExists(email) {
  const { rows } = await pool.query("SELECT 1 FROM users WHERE email = $1", [normalizeEmail(email)]);
  return rows.length > 0;
}

/* "Excluir minha conta": some tudo da pessoa, numa transacao so. */
export async function deleteUserData(email) {
  const u = normalizeEmail(email);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (const [table] of OWNED_TABLES) {
      await client.query(`DELETE FROM ${table} WHERE user_email = $1`, [u]);
    }
    await client.query("DELETE FROM installment_skips WHERE user_email = $1", [u]);
    await client.query("DELETE FROM payment_methods WHERE user_email = $1", [u]);
    await client.query("DELETE FROM shopping_lists WHERE user_email = $1", [u]);
    await client.query("DELETE FROM categories WHERE user_email = $1", [u]);
    await client.query("DELETE FROM wallets WHERE user_email = $1", [u]);
    await client.query("DELETE FROM list_types WHERE user_email = $1", [u]);
    /* Casas: sai de todas (a ultima pessoa a sair leva a casa junto) e o
       e-mail some do "quem adicionou" dos itens que ficam com os outros. */
    const { rows: houses } = await client.query("SELECT household_id FROM household_members WHERE user_email = $1", [u]);
    for (const h of houses) await leaveHouseholdIn(client, u, h.household_id, { keepLists: false });
    await client.query("UPDATE shopping_items SET added_by = NULL WHERE added_by = $1", [u]);
    await client.query("DELETE FROM pantry_marks WHERE owner = $1", [u]);
    await client.query("UPDATE pantry_marks SET marked_by = NULL WHERE marked_by = $1", [u]);
    await client.query("DELETE FROM household_invites WHERE created_by = $1", [u]);
    await client.query("DELETE FROM receipt_items WHERE user_email = $1", [u]);
    await client.query("DELETE FROM receipts WHERE user_email = $1", [u]);
    await client.query("DELETE FROM product_links WHERE user_email = $1", [u]);
    await client.query("DELETE FROM product_dismissals WHERE user_email = $1", [u]);
    await client.query("DELETE FROM stores WHERE user_email = $1", [u]);
    await client.query("DELETE FROM pairing_codes WHERE lower(email) = $1", [u]);
    await client.query("DELETE FROM users WHERE email = $1", [u]);
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

/* ---------- limite de tentativas ---------- */

/* Conta uma tentativa na janela atual e devolve se ainda esta dentro do limite. */
export async function hitRateLimit(key, limit, windowSeconds) {
  const { rows } = await pool.query(
    `INSERT INTO rate_limits (key, window_start, count)
     VALUES ($1, to_timestamp(floor(extract(epoch FROM now()) / $2) * $2), 1)
     ON CONFLICT (key, window_start) DO UPDATE SET count = rate_limits.count + 1
     RETURNING count, window_start`,
    [key, windowSeconds]
  );
  // limpeza das janelas antigas desta chave: a tabela nao cresce sem fim
  await pool.query("DELETE FROM rate_limits WHERE key = $1 AND window_start < $2", [key, rows[0].window_start]);
  return rows[0].count <= limit;
}

/* ---------- meses, gastos e ganhos ---------- */

export async function getMonths(email) {
  const { rows } = await pool.query("SELECT month FROM months WHERE user_email = $1 ORDER BY month", [normalizeEmail(email)]);
  return rows.map((r) => r.month);
}

export async function getData(email, month) {
  const u = normalizeEmail(email);
  const { rows: expenses } = await pool.query(
    `SELECT id, description, category, value, note, recurrent, paid_at AS "paidAt", due_date AS "dueDate",
            installment_total AS "installmentTotal", installment_number AS "installmentNumber",
            purchase_total AS "purchaseTotal", installment_group AS "installmentGroup", priority,
            order_index AS "order", paid_with_voucher AS "paidWithVoucher", paid_with_clt_pj AS "paidWithCltPj",
            payment_method AS "paymentMethod", created_at AS "createdAt", ${WALLET_IDS_SQL.expense}
     FROM expenses WHERE user_email = $1 AND month = $2 ORDER BY category, order_index NULLS LAST, description`,
    [u, month]
  );
  const { rows: incomes } = await pool.query(
    `SELECT id, source, value, note, recurrent, receipt_date AS "receiptDate",
            voucher_income AS "voucherIncome", clt_pj_income AS "cltPjIncome",
            order_index AS "order", created_at AS "createdAt", ${WALLET_IDS_SQL.income}
     FROM incomes WHERE user_email = $1 AND month = $2 ORDER BY order_index NULLS LAST, source`,
    [u, month]
  );
  return {
    /* NUMERIC volta string do pg. purchaseTotal continua nulo quando nulo: 0
       ali faria cardChargeOf cair no fallback sem necessidade. */
    expenses: expenses.map((e) => ({
      ...e,
      value: Number(e.value),
      purchaseTotal: e.purchaseTotal == null ? null : Number(e.purchaseTotal),
    })),
    incomes: incomes.map((i) => ({ ...i, value: Number(i.value) })),
  };
}

/* `previousWallets`: as carteiras que a linha tinha antes de o mês ser
   regravado (resolveWalletIds). */
async function insertExpense(client, u, month, e, previousWallets = null) {
  const walletIds = resolveWalletIds(e, "expense", previousWallets);
  const flags = legacyFlags(walletIds, "expense");
  await client.query(
    `INSERT INTO expenses (user_email, id, description, category, value, note, month, recurrent, paid_at, due_date, installment_total, installment_number, purchase_total, order_index, paid_with_voucher, paid_with_clt_pj, payment_method, created_at, installment_group, priority, wallet_ids)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21)`,
    [
      u,
      e.id,
      cut(e.description, T.title),
      e.category == null ? null : cut(e.category, T.short),
      Number(e.value) || 0,
      cut(e.note, T.note),
      month,
      !!e.recurrent,
      e.paidAt || null,
      e.dueDate || null,
      e.installmentTotal ?? null,
      e.installmentNumber ?? null,
      e.purchaseTotal ?? null,
      e.order ?? null,
      flags.paidWithVoucher,
      flags.paidWithCltPj,
      e.paymentMethod ? cut(e.paymentMethod, T.short) : null,
      e.createdAt || new Date().toISOString(),
      e.installmentTotal != null && e.installmentGroup ? cut(e.installmentGroup, MAX_ID_LENGTH) : null,
      !!e.priority,
      walletIds,
    ]
  );
}

async function insertIncome(client, u, month, i, previousWallets = null) {
  const walletIds = resolveWalletIds(i, "income", previousWallets);
  const flags = legacyFlags(walletIds, "income");
  await client.query(
    `INSERT INTO incomes (user_email, id, source, value, note, month, recurrent, receipt_date, voucher_income, clt_pj_income, order_index, created_at, wallet_ids)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
    [u, i.id, cut(i.source, T.title), Number(i.value) || 0, cut(i.note, T.note), month, !!i.recurrent, i.receiptDate || null, flags.voucherIncome, flags.cltPjIncome, i.order ?? null, i.createdAt || new Date().toISOString(), walletIds]
  );
}

/* Gastos e ganhos do mes numa transacao so: antes eram duas, e uma falha na
   segunda deixava o mes meio gravado. */
/* O grupo da parcela: o que o cliente mandou; senao o que a linha ja tinha (o
   app antigo do celular regrava o mes sem conhecer o campo); senao, numa compra
   nova (parcela 1), o proprio id. */
function groupOf(e, previous) {
  if (e.installmentTotal == null) return null;
  if (e.installmentGroup) return e.installmentGroup;
  if (previous.has(e.id)) return previous.get(e.id);
  return e.installmentNumber == null || e.installmentNumber === 1 ? e.id : null;
}

/* Gastos e ganhos do mes numa transacao so. Depois de gravar, leva as parcelas
   em andamento para os meses seguintes que ja existem e devolve quais mudaram. */
export async function replaceMonthData(email, month, expenses, incomes) {
  const u = normalizeEmail(email);
  return inTransaction(async (client) => {
    await lockUser(client, u);
    await client.query("INSERT INTO months (user_email, month) VALUES ($1, $2) ON CONFLICT DO NOTHING", [u, month]);
    const { rows: existing } = await client.query(
      `SELECT id, installment_group AS g, installment_number AS n, priority, wallet_ids AS w FROM expenses
        WHERE user_email = $1 AND month = $2`,
      [u, month]
    );
    const { rows: existingIncomes } = await client.query(
      "SELECT id, wallet_ids AS w FROM incomes WHERE user_email = $1 AND month = $2",
      [u, month]
    );
    const walletsBefore = new Map(existing.map((r) => [r.id, r.w]));
    const incomeWalletsBefore = new Map(existingIncomes.map((r) => [r.id, r.w]));
    const before = existing.filter((r) => r.g != null);
    const previous = new Map(before.map((r) => [r.id, r.g]));
    const priorityBefore = new Map(existing.map((r) => [r.id, r.priority]));
    await client.query("DELETE FROM expenses WHERE user_email = $1 AND month = $2", [u, month]);
    await client.query("DELETE FROM incomes WHERE user_email = $1 AND month = $2", [u, month]);
    const kept = new Set();
    for (const e of expenses) {
      const installmentGroup = groupOf(e, previous);
      const priority = typeof e.priority === "boolean" ? e.priority : !!priorityBefore.get(e.id);
      await insertExpense(client, u, month, { ...e, installmentGroup, priority }, walletsBefore.get(e.id));
      if (installmentGroup) kept.add(`${installmentGroup}|${e.installmentNumber}`);
    }
    for (const i of incomes) await insertIncome(client, u, month, i, incomeWalletsBefore.get(i.id));
    /* parcela que saiu do mes sem ir para outro = apagada de proposito ("so
       esta"): a sincronizacao nao a traz de volta */
    for (const r of before) {
      if (r.n == null || kept.has(`${r.g}|${r.n}`)) continue;
      const { rowCount: elsewhere } = await client.query(
        "SELECT 1 FROM expenses WHERE user_email = $1 AND installment_group = $2 AND installment_number = $3",
        [u, r.g, r.n]
      );
      if (elsewhere === 0) {
        await client.query(
          "INSERT INTO installment_skips (user_email, installment_group, installment_number) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING",
          [u, r.g, r.n]
        );
      }
    }
    return syncForwardFrom(client, u, month);
  });
}

/* ---------- cadastro de carteiras ----------
   Cada conta recebe as duas padrão (CLT/PJ e Vale-alimentação, id fixo) no
   primeiro acesso. Os lançamentos guardam o id, não o nome: renomear não mexe
   em gasto nenhum. Arquivar tira dos seletores e da Sobra; o histórico fica. */
async function ensureWallets(q, u) {
  const d = DEFAULT_WALLETS;
  await q.query(
    `INSERT INTO wallets (user_email, id, name, color, icon, order_index)
     SELECT $1, d.id, d.name, d.color, d.icon, d.ord
       FROM unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::int[]) AS d(id, name, color, icon, ord)
     ON CONFLICT DO NOTHING`,
    [u, d.map((w) => w.id), d.map((w) => w.name), d.map((w) => w.color), d.map((w) => w.icon), d.map((_, i) => i)]
  );
}

export async function getWallets(email) {
  const u = normalizeEmail(email);
  await ensureWallets(pool, u);
  const { rows } = await pool.query(
    `SELECT id, name, color, icon, archived_at IS NOT NULL AS archived
       FROM wallets WHERE user_email = $1
      ORDER BY archived_at IS NOT NULL, order_index NULLS LAST, lower(name)`,
    [u]
  );
  return rows;
}

/* Cria uma carteira. Id repetido (o mesmo envio de novo) devolve o mesmo id;
   o mesmo nome arquivado volta a valer; ativo é conflito. */
export async function createWallet(email, { id, name, color, icon }) {
  const u = normalizeEmail(email);
  const clean = String(name || "").trim().slice(0, 40);
  return inTransaction(async (client) => {
    await lockUser(client, u);
    await ensureWallets(client, u);
    if (id) {
      const { rowCount } = await client.query("SELECT 1 FROM wallets WHERE user_email = $1 AND id = $2", [u, id]);
      if (rowCount > 0) return id;
    }
    const { rows: same } = await client.query(
      "SELECT id, archived_at FROM wallets WHERE user_email = $1 AND lower(name) = lower($2)",
      [u, clean]
    );
    if (same[0] && !same[0].archived_at) throw new ConflictError("Já existe uma carteira com esse nome.");
    if (same[0]) {
      await client.query(
        "UPDATE wallets SET archived_at = NULL, color = COALESCE($3, color), icon = COALESCE($4, icon) WHERE user_email = $1 AND id = $2",
        [u, same[0].id, color || null, icon || null]
      );
      return same[0].id;
    }
    const { rows: max } = await client.query("SELECT COALESCE(MAX(order_index), -1) + 1 AS n FROM wallets WHERE user_email = $1", [u]);
    const newId = id || randomUUID();
    await client.query(
      "INSERT INTO wallets (user_email, id, name, color, icon, order_index) VALUES ($1, $2, $3, $4, $5, $6)",
      [u, newId, clean, color || WALLET_FALLBACK.color, icon || WALLET_FALLBACK.icon, max[0].n]
    );
    return newId;
  });
}

export async function updateWallet(email, id, { name, color, icon, archived }) {
  const u = normalizeEmail(email);
  return inTransaction(async (client) => {
    await lockUser(client, u);
    await ensureWallets(client, u);
    const { rowCount } = await client.query("SELECT 1 FROM wallets WHERE user_email = $1 AND id = $2", [u, id]);
    if (rowCount === 0) throw new NotFoundError("Carteira não encontrada.");
    if (typeof name === "string" && name.trim()) {
      const clean = name.trim().slice(0, 40);
      const { rowCount: clash } = await client.query(
        "SELECT 1 FROM wallets WHERE user_email = $1 AND lower(name) = lower($2) AND id <> $3",
        [u, clean, id]
      );
      if (clash > 0) throw new ConflictError("Já existe uma carteira com esse nome.");
      await client.query("UPDATE wallets SET name = $3 WHERE user_email = $1 AND id = $2", [u, id, clean]);
    }
    if (color) await client.query("UPDATE wallets SET color = $3 WHERE user_email = $1 AND id = $2", [u, id, color]);
    if (icon) await client.query("UPDATE wallets SET icon = $3 WHERE user_email = $1 AND id = $2", [u, id, icon]);
    if (typeof archived === "boolean") {
      await client.query(
        `UPDATE wallets SET archived_at = ${archived ? "COALESCE(archived_at, now())" : "NULL"} WHERE user_email = $1 AND id = $2`,
        [u, id]
      );
    }
  });
}

/* ---------- cadastro de categorias ----------
   Cada conta recebe as padrão (com id fixo) no primeiro acesso, e os nomes que
   já usou em gastos e dívidas entram como categorias dela. Rodar de novo não
   duplica nada (ON CONFLICT DO NOTHING também cobre o nome repetido). Um nome
   que só existe num gasto antigo entra no próximo acesso. */
const DEFAULT_ORDER = new Map();
for (const c of DEFAULT_CATEGORIES) {
  const n = [...DEFAULT_ORDER.values()].filter((v) => v.scope === c.scope).length;
  DEFAULT_ORDER.set(c.id, { scope: c.scope, order: n });
}

async function ensureCategories(q, u) {
  const d = DEFAULT_CATEGORIES;
  /* Categoria padrão nova (Alimentação) que a pessoa já tinha criado com o
     mesmo nome: a dela passa a ter o id fixo, sem duplicar e sem mexer nos
     gastos (eles guardam o nome). Os tipos de lista que apontavam para ela
     seguem apontando. */
  const { rows: adopt } = await q.query(
    `SELECT c.id AS old_id, d.id AS new_id
       FROM categories c
       JOIN unnest($2::text[], $3::text[], $4::text[]) AS d(id, scope, name)
         ON c.scope = d.scope AND lower(c.name) = lower(d.name) AND c.id <> d.id
      WHERE c.user_email = $1
        AND NOT EXISTS (SELECT 1 FROM categories x WHERE x.user_email = $1 AND x.id = d.id)`,
    [u, d.map((c) => c.id), d.map((c) => c.scope), d.map((c) => c.name)]
  );
  for (const a of adopt) {
    await q.query("UPDATE categories SET id = $3 WHERE user_email = $1 AND id = $2", [u, a.old_id, a.new_id]);
    await q.query("UPDATE list_types SET category_id = $3 WHERE user_email = $1 AND category_id = $2", [u, a.old_id, a.new_id]);
  }
  await q.query(
    `INSERT INTO categories (user_email, id, scope, name, color, icon, order_index)
     SELECT $1, d.id, d.scope, d.name, d.color, d.icon, d.ord
       FROM unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::int[]) AS d(id, scope, name, color, icon, ord)
     ON CONFLICT DO NOTHING`,
    [u, d.map((c) => c.id), d.map((c) => c.scope), d.map((c) => c.name), d.map((c) => c.color), d.map((c) => c.icon),
      d.map((c) => DEFAULT_ORDER.get(c.id).order)]
  );
  for (const [scope, table] of [["expense", "expenses"], ["debt", "serasa_items"]]) {
    await q.query(
      `INSERT INTO categories (user_email, id, scope, name, color, icon)
       SELECT $1, gen_random_uuid()::text, $2, t.category, $3, $4
         FROM (SELECT DISTINCT ON (lower(category)) category FROM ${table}
                WHERE user_email = $1 AND category IS NOT NULL AND btrim(category) <> '' AND length(category) <= 60) t
        WHERE NOT EXISTS (SELECT 1 FROM categories c WHERE c.user_email = $1 AND c.scope = $2 AND lower(c.name) = lower(t.category))
       ON CONFLICT DO NOTHING`,
      [u, scope, CATEGORY_FALLBACK.color, CATEGORY_FALLBACK.icon]
    );
  }
}

/* Nome da categoria sugerida para o gasto da nota ou do "Finalizar compra"
   de Mercado/Farmácia (CHECKOUT_CATEGORY_IDS), ou null para tipo cadastrado. */
async function checkoutCategoryName(u, kind) {
  const ids = CHECKOUT_CATEGORY_IDS[kind];
  if (!ids) return null;
  await ensureCategories(pool, u);
  const { rows } = await pool.query(
    "SELECT id, name FROM categories WHERE user_email = $1 AND id = ANY($2::text[]) AND archived_at IS NULL",
    [u, ids]
  );
  for (const id of ids) {
    const r = rows.find((x) => x.id === id);
    if (r) return r.name;
  }
  return null;
}

/* O cadastro inteiro da pessoa (ativas primeiro). `role: "cards"` marca a
   categoria cujos gastos a tela agrupa por forma de pagamento. */
export async function getCategoryRegistry(email) {
  const u = normalizeEmail(email);
  await ensureCategories(pool, u);
  const { rows } = await pool.query(
    `SELECT id, scope, name, color, icon, archived_at IS NOT NULL AS archived
       FROM categories WHERE user_email = $1
      ORDER BY scope, archived_at IS NOT NULL, order_index NULLS LAST, lower(name)`,
    [u]
  );
  return rows.map((r) => ({ ...r, role: roleOf(r.id) }));
}

/* Os nomes ativos de gastos: o que o app antigo lê (ele soma às fixas dele) e
   o que a assistente oferece. */
export async function getCategories(email) {
  return activeNames(await getCategoryRegistry(email), "expense");
}

/* Cria uma categoria. O mesmo nome (sem diferenciar maiúsculas) arquivado
   volta a valer; ativo é conflito. */
export async function createCategory(email, { id, scope, name, color, icon }) {
  const u = normalizeEmail(email);
  const clean = cut(String(name || "").trim(), T.short);
  return inTransaction(async (client) => {
    await lockUser(client, u);
    await ensureCategories(client, u);
    /* Id repetido (o mesmo envio de novo): nada muda, devolve o mesmo id. */
    if (id) {
      const { rowCount } = await client.query("SELECT 1 FROM categories WHERE user_email = $1 AND id = $2", [u, id]);
      if (rowCount > 0) return id;
    }
    const { rows: same } = await client.query(
      "SELECT id, archived_at FROM categories WHERE user_email = $1 AND scope = $2 AND lower(name) = lower($3)",
      [u, scope, clean]
    );
    if (same[0] && !same[0].archived_at) throw new ConflictError("Já existe uma categoria com esse nome.");
    if (same[0]) {
      await client.query(
        `UPDATE categories SET archived_at = NULL, color = COALESCE($3, color), icon = COALESCE($4, icon)
          WHERE user_email = $1 AND id = $2`,
        [u, same[0].id, color || null, icon || null]
      );
      return same[0].id;
    }
    const { rows: max } = await client.query(
      "SELECT COALESCE(MAX(order_index), -1) + 1 AS n FROM categories WHERE user_email = $1 AND scope = $2",
      [u, scope]
    );
    const newId = id || randomUUID();
    await client.query(
      `INSERT INTO categories (user_email, id, scope, name, color, icon, order_index) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [u, newId, scope, clean, color || CATEGORY_FALLBACK.color, icon || CATEGORY_FALLBACK.icon, max[0].n]
    );
    return newId;
  });
}

/* Renomeia, troca cor e ícone ou arquiva. Renomear leva o nome novo para os
   gastos (ou dívidas) desta conta que usavam o antigo. */
export async function updateCategory(email, id, { name, color, icon, archived }) {
  const u = normalizeEmail(email);
  return inTransaction(async (client) => {
    await lockUser(client, u);
    const { rows } = await client.query("SELECT name, scope FROM categories WHERE user_email = $1 AND id = $2", [u, id]);
    if (rows.length === 0) throw new NotFoundError("Categoria não encontrada.");
    const { name: oldName, scope } = rows[0];
    if (typeof name === "string" && name.trim() && name.trim() !== oldName) {
      const newName = cut(name.trim(), T.short);
      const { rowCount: clash } = await client.query(
        "SELECT 1 FROM categories WHERE user_email = $1 AND scope = $2 AND lower(name) = lower($3) AND id <> $4",
        [u, scope, newName, id]
      );
      if (clash > 0) throw new ConflictError("Já existe uma categoria com esse nome.");
      await client.query("UPDATE categories SET name = $3 WHERE user_email = $1 AND id = $2", [u, id, newName]);
      const table = scope === "debt" ? "serasa_items" : "expenses";
      await client.query(`UPDATE ${table} SET category = $3 WHERE user_email = $1 AND category = $2`, [u, oldName, newName]);
    }
    if (color) await client.query("UPDATE categories SET color = $3 WHERE user_email = $1 AND id = $2", [u, id, color]);
    if (icon) await client.query("UPDATE categories SET icon = $3 WHERE user_email = $1 AND id = $2", [u, id, icon]);
    if (typeof archived === "boolean") {
      await client.query(
        `UPDATE categories SET archived_at = ${archived ? "COALESCE(archived_at, now())" : "NULL"} WHERE user_email = $1 AND id = $2`,
        [u, id]
      );
    }
  });
}

/* Os nomes que os seletores mostram: o cadastro ativo, na ordem dele, e depois
   os nomes usados em gastos que nunca foram cadastrados. Os arquivados ficam de
   fora (o gasto antigo continua com o nome). Lista de textos: o app antigo do
   celular le exatamente isto. */
export async function getPaymentMethods(email) {
  const u = normalizeEmail(email);
  const registry = await getPaymentMethodRegistry(u);
  const known = new Set(registry.map((r) => r.name.toLowerCase()));
  const { rows } = await pool.query(
    `SELECT DISTINCT payment_method FROM expenses
     WHERE user_email = $1 AND payment_method IS NOT NULL AND payment_method <> ''
     ORDER BY payment_method`,
    [u]
  );
  return [
    ...registry.filter((r) => !r.archived).map((r) => r.name),
    ...rows.map((r) => r.payment_method).filter((n) => !known.has(n.toLowerCase())),
  ];
}

export class NotFoundError extends Error {}

/* Fontes dos lembretes: contas nao pagas com vencimento na janela e os
   cartoes ativos com dia de fechamento. A regra fica em reminders-core.js. */
export async function getReminderSources(email, from, to) {
  const u = normalizeEmail(email);
  const [{ rows: bills }, { rows: cards }] = await Promise.all([
    pool.query(
      `SELECT description, value, due_date AS "dueDate" FROM expenses
       WHERE user_email = $1 AND paid_at IS NULL AND due_date >= $2 AND due_date <= $3`,
      [u, from, to]
    ),
    pool.query(
      `SELECT name, closing_day AS "closingDay" FROM payment_methods
       WHERE user_email = $1 AND archived_at IS NULL AND kind = 'card' AND closing_day IS NOT NULL`,
      [u]
    ),
  ]);
  return { bills: bills.map((b) => ({ ...b, value: Number(b.value) })), cards };
}

export async function moveExpenseToMonth(email, id, targetMonth) {
  const u = normalizeEmail(email);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("INSERT INTO months (user_email, month) VALUES ($1, $2) ON CONFLICT DO NOTHING", [u, targetMonth]);
    // So o gasto da propria pessoa: o id de outra conta simplesmente nao existe aqui.
    const { rows } = await client.query(
      "UPDATE expenses SET month = $1, order_index = NULL WHERE user_email = $2 AND id = $3 RETURNING id",
      [targetMonth, u, id]
    );
    if (rows.length === 0) {
      throw new NotFoundError("Gasto não encontrado.");
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function createMonth(email, newMonth) {
  const u = normalizeEmail(email);
  const { rows: exists } = await pool.query("SELECT 1 FROM months WHERE user_email = $1 AND month = $2", [u, newMonth]);
  if (exists.length > 0) {
    throw new Error(`O mês ${newMonth} já existe.`);
  }

  const { rows: sourceRows } = await pool.query(
    "SELECT month FROM months WHERE user_email = $1 AND month < $2 ORDER BY month DESC LIMIT 1",
    [u, newMonth]
  );
  const sourceMonth = sourceRows[0]?.month;

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("INSERT INTO months (user_email, month) VALUES ($1, $2)", [u, newMonth]);

    if (sourceMonth) {
      const { rows: carryForwardExpenses } = await client.query(
        `SELECT description, category, value, note, recurrent, due_date AS "dueDate",
                installment_total AS "installmentTotal", installment_number AS "installmentNumber",
                purchase_total AS "purchaseTotal",
                order_index AS "order", paid_with_voucher AS "paidWithVoucher", paid_with_clt_pj AS "paidWithCltPj",
                payment_method AS "paymentMethod", ${WALLET_IDS_SQL.expense}
         FROM expenses
         WHERE user_email = $1 AND month = $2
           AND (recurrent = true OR (installment_total IS NOT NULL AND installment_group IS NULL))`,
        [u, sourceMonth]
      );
      /* Meses entre a origem e o mes novo que nao existem contam: dezembro para
         fevereiro avanca duas parcelas. */
      const gap = monthDiff(sourceMonth, newMonth);
      for (const e of carryForwardExpenses) {
        const isInstallment = e.installmentTotal != null;
        if (isInstallment && (e.installmentNumber == null || e.installmentNumber + gap > e.installmentTotal)) continue;
        await insertExpense(client, u, newMonth, {
          id: randomUUID(),
          description: e.description,
          category: e.category,
          value: e.value,
          note: e.note,
          recurrent: e.recurrent,
          dueDate: addMonthsToDate(e.dueDate, gap),
          installmentTotal: isInstallment ? e.installmentTotal : null,
          installmentNumber: isInstallment ? e.installmentNumber + gap : null,
          /* Viaja junto com as parcelas seguintes: elas nao cobram o total do
             cartao, mas a edicao precisa reabrir com o valor certo. */
          purchaseTotal: isInstallment ? e.purchaseTotal ?? null : null,
          order: e.order ?? null,
          walletIds: e.walletIds,
          paymentMethod: e.paymentMethod,
        });
      }

      const { rows: recurIncomes } = await client.query(
        `SELECT source, value, note, receipt_date AS "receiptDate", ${WALLET_IDS_SQL.income}
         FROM incomes WHERE user_email = $1 AND month = $2 AND recurrent = true`,
        [u, sourceMonth]
      );
      for (const i of recurIncomes) {
        await insertIncome(client, u, newMonth, {
          id: randomUUID(),
          source: i.source,
          value: i.value,
          note: i.note,
          recurrent: true,
          receiptDate: addMonthsToDate(i.receiptDate, gap),
          walletIds: i.walletIds,
        });
      }
    }

    // compras parceladas: a parcela certa de cada uma, venha de que mes vier
    await lockUser(client, u);
    await syncGroupsInto(client, u, newMonth);

    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }

  return getData(u, newMonth);
}

// Texto opcional: vazio vira nulo (o banco não guarda "" como "sem valor").
export const optionalText = (v) => {
  const t = typeof v === "string" ? v.trim() : "";
  return t ? t.slice(0, 60) : null;
};
// Data opcional AAAA-MM-DD; qualquer outra coisa vira nulo.
export const optionalDate = (v) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
// Final do cartão: exatamente 4 dígitos, ou nulo.
export const lastDigitsOf = (v) => {
  const d = String(v ?? "").replace(/\D/g, "");
  return d.length === 4 ? d : null;
};

/* ---------- colecoes sem mes ---------- */

export async function getWishlist(email) {
  const { rows } = await pool.query(
    `SELECT id, title, value, note, done_at AS "doneAt", order_index AS "order", target_date AS "targetDate"
     FROM wishlist_items
     WHERE user_email = $1
     ORDER BY (done_at IS NULL) DESC, order_index NULLS LAST, title`,
    [normalizeEmail(email)]
  );
  return rows.map((r) => ({ ...r, value: Number(r.value) }));
}

/* Substitui a colecao inteira DA PESSOA. Antes o DELETE nao tinha WHERE: com
   mais de uma conta, salvar a lista de um apagaria a de todos. */
async function replaceOwned(email, deleteSql, deleteParams, insertRows) {
  const u = normalizeEmail(email);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(deleteSql, [u, ...deleteParams]);
    await insertRows(client, u);
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export function replaceWishlist(email, items) {
  return replaceOwned(email, "DELETE FROM wishlist_items WHERE user_email = $1", [], async (client, u) => {
    for (const it of items) {
      await client.query(
        "INSERT INTO wishlist_items (user_email, id, title, value, note, done_at, order_index, target_date) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
        [u, it.id, cut(it.title, T.title), Number(it.value) || 0, cut(it.note, T.note), it.doneAt || null, it.order ?? null, optionalDate(it.targetDate)]
      );
    }
  });
}

/* ---------- listas de compras ---------- */

const SHOP_ITEM_COLUMNS = `id, list_id AS "listId", list_type AS "kind", title, value, note, done_at AS "doneAt",
            order_index AS "order", quantity, qty, unit, brand, size_value AS "sizeValue", size_unit AS "sizeUnit",
            in_cart_at AS "inCartAt", shelf_price AS "shelfPrice", added_by AS "addedBy"`;

const numOrNull = (v) => (v == null ? null : Number(v));
const shopRow = (r) => ({
  ...r,
  value: Number(r.value),
  qty: numOrNull(r.qty),
  sizeValue: numOrNull(r.sizeValue),
  shelfPrice: numOrNull(r.shelfPrice),
});

/* As duas listas padrao existem sempre: a rota antiga e o app antigo gravam
   nelas, e a tela nova mostra "Mercado" e "Farmacia" desde o primeiro uso. */
async function ensureDefaultLists(q, u) {
  for (const kind of LIST_KINDS) {
    await q.query(
      `INSERT INTO shopping_lists (user_email, id, kind, name, order_index)
       VALUES ($1, $2, $3, $4, $5) ON CONFLICT (user_email, id) DO NOTHING`,
      [u, defaultListId(kind), kind, DEFAULT_LIST_NAME[kind], kind === "mercado" ? 0 : 1]
    );
  }
}

/* App antigo: le so a lista padrao do tipo. */
export async function getShoppingList(email, listType) {
  const { rows } = await pool.query(
    `SELECT id, title, value, note, done_at AS "doneAt", order_index AS "order", quantity
     FROM shopping_items
     WHERE user_email = $1 AND list_type = $2 AND (list_id IS NULL OR list_id = $3)
     ORDER BY (done_at IS NULL) DESC, order_index NULLS LAST, title`,
    [normalizeEmail(email), listType, defaultListId(listType)]
  );
  return rows.map((r) => ({ ...r, value: Number(r.value) }));
}

/* App antigo: substitui SO a lista padrao do tipo — sem o filtro de list_id,
   salvar "Mercado" num celular desatualizado apagaria a lista "Churrasco".
   Os campos que o app antigo nao conhece (quantidade numerica, marca, carrinho,
   etiqueta) sao preservados pelo id. */
export function replaceShoppingList(email, listType, items) {
  const listId = defaultListId(listType);
  return inTransaction(async (client) => {
    const u = normalizeEmail(email);
    await ensureDefaultLists(client, u);
    const { rows: before } = await client.query(
      `SELECT id, qty, unit, brand, size_value, size_unit, in_cart_at, shelf_price, added_by
       FROM shopping_items WHERE user_email = $1 AND list_type = $2 AND (list_id IS NULL OR list_id = $3)`,
      [u, listType, listId]
    );
    const kept = new Map(before.map((r) => [r.id, r]));
    await client.query(
      "DELETE FROM shopping_items WHERE user_email = $1 AND list_type = $2 AND (list_id IS NULL OR list_id = $3)",
      [u, listType, listId]
    );
    for (const it of items) {
      const k = kept.get(it.id) || {};
      const quantity = optionalText(it.quantity);
      const parsed = k.qty == null && quantity ? parseQuantityText(quantity) : null;
      await client.query(
        `INSERT INTO shopping_items (user_email, id, list_type, list_id, title, value, note, done_at, order_index, quantity,
                                     qty, unit, brand, size_value, size_unit, in_cart_at, shelf_price, added_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)
         ON CONFLICT (user_email, id) DO NOTHING`,
        [u, it.id, listType, listId, cut(it.title, T.title), Number(it.value) || 0, cut(it.note, T.note), it.doneAt || null,
          it.order ?? null, quantity, parsed ? parsed.qty : k.qty ?? null, parsed ? parsed.unit : k.unit ?? null,
          k.brand ?? null, k.size_value ?? null, k.size_unit ?? null, k.in_cart_at ?? null, k.shelf_price ?? null,
          k.added_by ?? u]
      );
    }
  });
}

/* ---------- donos das listas: a pessoa e as casas dela ---------- */

export const housePrincipal = (householdId) => `casa:${householdId}`;
const householdOfOwner = (owner) => (String(owner).startsWith("casa:") ? String(owner).slice(5) : null);

/* Todos os donos cujas listas a pessoa enxerga: ela mesma e cada casa em que
   mora. Toda leitura e escrita de lista passa por aqui. */
async function principalsOf(q, u) {
  const { rows } = await q.query("SELECT household_id FROM household_members WHERE user_email = $1", [u]);
  return [u, ...rows.map((r) => housePrincipal(r.household_id))];
}

/* A lista pelo id, entre os donos que a pessoa enxerga. O id vem do cliente,
   entao um id repetido entre a pessoa e uma casa e possivel (as listas padrao,
   por exemplo, so existem como pessoais): a pessoa vence. */
async function listOf(q, u, id) {
  const owners = await principalsOf(q, u);
  const { rows } = await q.query(
    `SELECT user_email AS owner, id, kind, name, archived_at FROM shopping_lists
     WHERE user_email = ANY($1::text[]) AND id = $2
     ORDER BY (user_email = $3) DESC LIMIT 1`,
    [owners, id, u]
  );
  return rows[0] || null;
}

async function itemOwner(q, u, id) {
  const owners = await principalsOf(q, u);
  const { rows } = await q.query(
    `SELECT user_email AS owner FROM shopping_items WHERE user_email = ANY($1::text[]) AND id = $2
     ORDER BY (user_email = $3) DESC LIMIT 1`,
    [owners, id, u]
  );
  return rows[0]?.owner || null;
}

async function requireMember(q, u, householdId) {
  const { rows } = await q.query(
    "SELECT role FROM household_members WHERE household_id = $1 AND user_email = $2",
    [householdId, u]
  );
  if (!rows[0]) throw new NotFoundError("Casa não encontrada.");
  return rows[0].role;
}

export async function getShoppingLists(email) {
  const u = normalizeEmail(email);
  await ensureDefaultLists(pool, u);
  const owners = await principalsOf(pool, u);
  const { rows } = await pool.query(
    `SELECT l.id, l.kind, l.name, l.budget, l.order_index AS "order", l.archived_at AS "archivedAt",
            h.id AS "householdId", h.name AS "householdName"
     FROM shopping_lists l
     LEFT JOIN households h ON l.user_email = 'casa:' || h.id
     WHERE l.user_email = ANY($1::text[])
     ORDER BY l.kind, (h.id IS NOT NULL), l.order_index NULLS LAST, l.created_at, l.name`,
    [owners]
  );
  return rows.map((r) => ({ ...r, budget: numOrNull(r.budget) }));
}

/* "Quem adicionou" so interessa nas listas da casa; o nome vem da conta. */
export async function getShoppingItems(email) {
  const u = normalizeEmail(email);
  const owners = await principalsOf(pool, u);
  const { rows } = await pool.query(
    `SELECT ${SHOP_ITEM_COLUMNS}, (SELECT name FROM users WHERE users.email = shopping_items.added_by) AS "addedByName"
     FROM shopping_items WHERE user_email = ANY($1::text[])
     ORDER BY (done_at IS NULL) DESC, order_index NULLS LAST, title`,
    [owners]
  );
  return rows.map(shopRow);
}

/* Com householdId a lista ja nasce da casa (a pessoa precisa morar nela). */
export async function createShoppingList(email, l) {
  const u = normalizeEmail(email);
  if (!isBuiltinKind(l.kind) && !(await listTypeUsable(pool, u, l.kind))) {
    throw new NotFoundError("Tipo de lista não encontrado.");
  }
  let owner = u;
  if (l.householdId) {
    await requireMember(pool, u, l.householdId);
    owner = housePrincipal(l.householdId);
  }
  const { rowCount } = await pool.query(
    `INSERT INTO shopping_lists (user_email, id, kind, name, budget, order_index)
     VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (user_email, id) DO NOTHING`,
    [owner, l.id, l.kind, cut(l.name, T.short), l.budget ?? null, l.order ?? null]
  );
  return rowCount > 0;
}

/* PATCH de lista: so os campos enviados mudam. */
export async function updateShoppingList(email, id, patch) {
  const u = normalizeEmail(email);
  const list = await listOf(pool, u, id);
  if (!list) throw new NotFoundError("Lista não encontrada.");
  const sets = [];
  const vals = [list.owner, id];
  const add = (col, v) => { vals.push(v); sets.push(`${col} = $${vals.length}`); };
  if ("name" in patch) add("name", cut(patch.name, T.short));
  if ("budget" in patch) add("budget", patch.budget);
  if ("order" in patch) add("order_index", patch.order);
  if ("archived" in patch) add("archived_at", patch.archived ? new Date().toISOString().slice(0, 10) : null);
  if (sets.length === 0) return;
  const { rowCount } = await pool.query(`UPDATE shopping_lists SET ${sets.join(", ")} WHERE user_email = $1 AND id = $2`, vals);
  if (rowCount === 0) throw new NotFoundError("Lista não encontrada.");
}

/* Compartilhar (householdId) ou tornar pessoal (null): a lista e os itens
   trocam de dono numa transacao. As listas padrao continuam pessoais: o app
   antigo grava nelas pela rota da colecao inteira. Desfazer = chamar de novo
   com o householdId devolvido. */
export async function shareShoppingList(email, id, householdId) {
  const u = normalizeEmail(email);
  if (String(id).startsWith("default-")) {
    throw new ConflictError("As listas padrão continuam pessoais. Crie uma lista para a casa e mova os itens para ela.");
  }
  return inTransaction(async (client) => {
    const list = await listOf(client, u, id);
    if (!list) throw new NotFoundError("Lista não encontrada.");
    if (householdId) await requireMember(client, u, householdId);
    const target = householdId ? housePrincipal(householdId) : u;
    const fromHouseholdId = householdOfOwner(list.owner);
    if (target === list.owner) return { changed: false, fromHouseholdId };
    const { rowCount: taken } = await client.query("SELECT 1 FROM shopping_lists WHERE user_email = $1 AND id = $2", [target, id]);
    if (taken) throw new ConflictError("Já existe uma lista com esse id no destino.");
    await client.query("UPDATE shopping_lists SET user_email = $3 WHERE user_email = $1 AND id = $2", [list.owner, id, target]);
    await client.query("UPDATE shopping_items SET user_email = $3 WHERE user_email = $1 AND list_id = $2", [list.owner, id, target]);
    return { changed: true, fromHouseholdId };
  });
}

/* Item novo numa lista nomeada. Mesmo idioma das outras criacoes: id do
   cliente e ON CONFLICT DO NOTHING (reenviar nao duplica). O item fica com o
   dono da lista (a casa, se for compartilhada) e added_by guarda quem foi. */
export async function createListItem(email, it) {
  const u = normalizeEmail(email);
  const list = await listOf(pool, u, it.listId);
  if (!list) throw new NotFoundError("Lista não encontrada.");
  const { rowCount } = await pool.query(
    `INSERT INTO shopping_items (user_email, id, list_type, list_id, title, value, note, qty, unit, brand, size_value, size_unit,
                                 shelf_price, order_index, added_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
     ON CONFLICT (user_email, id) DO NOTHING`,
    [list.owner, it.id, list.kind, list.id, cut(it.title, T.title), it.value ?? 0, cut(it.note, T.note), it.qty ?? null,
      it.qty != null ? it.unit || "un" : null, it.brand ?? null, it.sizeValue ?? null, it.sizeValue != null ? it.sizeUnit : null,
      it.shelfPrice ?? null, it.order ?? null, u]
  );
  return rowCount > 0;
}

const ITEM_PATCH_COLUMNS = {
  title: "title", value: "value", note: "note", qty: "qty", unit: "unit", brand: "brand",
  sizeValue: "size_value", sizeUnit: "size_unit", shelfPrice: "shelf_price", order: "order_index",
};

/* PATCH de item. `inCart` e `done` sao booleanos: a data e do servidor (ou a
   enviada em `date`, para marcar comprado num mes passado). */
export async function updateListItem(email, id, patch) {
  const u = normalizeEmail(email);
  const owner = await itemOwner(pool, u, id);
  if (!owner) throw new NotFoundError("Item não encontrado.");
  const sets = [];
  const vals = [owner, id];
  const add = (col, v) => { vals.push(v); sets.push(`${col} = $${vals.length}`); };
  for (const [k, col] of Object.entries(ITEM_PATCH_COLUMNS)) {
    if (!(k in patch)) continue;
    let v = patch[k];
    if (k === "title") v = cut(v, T.title);
    if (k === "note") v = cut(v, T.note);
    if (k === "value") v = v ?? 0;
    add(col, v);
  }
  const day = optionalDate(patch.date) || new Date().toISOString().slice(0, 10);
  if ("inCart" in patch) add("in_cart_at", patch.inCart ? day : null);
  if ("done" in patch) {
    add("done_at", patch.done ? day : null);
    if (patch.done) sets.push("in_cart_at = NULL");
  }
  if (sets.length === 0) return;
  const { rowCount } = await pool.query(`UPDATE shopping_items SET ${sets.join(", ")} WHERE user_email = $1 AND id = $2`, vals);
  if (rowCount === 0) throw new NotFoundError("Item não encontrado.");
}

export async function deleteListItem(email, id) {
  const u = normalizeEmail(email);
  const owner = await itemOwner(pool, u, id);
  if (!owner) return false;
  const { rowCount } = await pool.query("DELETE FROM shopping_items WHERE user_email = $1 AND id = $2", [owner, id]);
  return rowCount > 0;
}

/* Move itens para outra lista, inclusive entre a lista pessoal e a da casa
   (o item troca de dono junto). Devolve de onde cada um saiu: e com isso que
   o "Desfazer" do app manda cada item de volta. */
async function moveItemsIn(client, u, ids, toListId) {
  const target = await listOf(client, u, toListId);
  if (!target) throw new NotFoundError("Lista não encontrada.");
  const owners = await principalsOf(client, u);
  const { rows } = await client.query(
    `SELECT user_email AS owner, id, list_id FROM shopping_items WHERE user_email = ANY($1::text[]) AND id = ANY($2::text[])`,
    [owners, ids]
  );
  const moving = rows.filter((r) => r.list_id !== toListId || r.owner !== target.owner);
  for (const r of moving) {
    await client.query(
      "UPDATE shopping_items SET user_email = $3, list_id = $4, list_type = $5 WHERE user_email = $1 AND id = $2",
      [r.owner, r.id, target.owner, toListId, target.kind]
    );
  }
  return moving.map((r) => ({ id: r.id, fromListId: r.list_id }));
}

export async function moveListItems(email, ids, toListId) {
  const u = normalizeEmail(email);
  return inTransaction((client) => moveItemsIn(client, u, ids, toListId));
}

/* Juntar: todos os itens de `fromId` vao para `intoId`, e a origem e
   arquivada. A lista padrao nunca e arquivada (o app antigo grava nela). */
export async function mergeShoppingLists(email, fromId, intoId) {
  const u = normalizeEmail(email);
  if (fromId === intoId) throw new ConflictError("Escolha outra lista para juntar.");
  return inTransaction(async (client) => {
    const from = await listOf(client, u, fromId);
    if (!from) throw new NotFoundError("Lista não encontrada.");
    const { rows } = await client.query("SELECT id FROM shopping_items WHERE user_email = $1 AND list_id = $2", [from.owner, fromId]);
    const moved = await moveItemsIn(client, u, rows.map((r) => r.id), intoId);
    const archived = !fromId.startsWith("default-");
    if (archived) {
      await client.query("UPDATE shopping_lists SET archived_at = $3 WHERE user_email = $1 AND id = $2", [from.owner, fromId, new Date().toISOString().slice(0, 10)]);
    }
    return { moved, archived };
  });
}

/* Finalizar compra: os itens no carrinho viram comprados na data dada, e (se
   pedido) o total vira UM gasto do mes. O total e calculado aqui (regra de
   negocio), pela mesma conta que o app mostra. Reenviar com o mesmo expenseId
   nao duplica o gasto; os itens ja marcados nao contam de novo. Numa lista da
   casa, o gasto vai para quem finalizou: as financas sao de cada um. */
export async function checkoutShoppingList(email, listId, opts) {
  const u = normalizeEmail(email);
  const list = await listOf(pool, u, listId);
  if (!list) throw new NotFoundError("Lista não encontrada.");
  const { rows } = await pool.query(
    `SELECT ${SHOP_ITEM_COLUMNS} FROM shopping_items
     WHERE user_email = $1 AND list_id = $2 AND in_cart_at IS NOT NULL AND done_at IS NULL`,
    [list.owner, listId]
  );
  const items = rows.map(shopRow);
  const total = sumItems(items);

  let expenseCreated = false;
  if (opts.createExpense && items.length > 0) {
    const fallback = list.id.startsWith("default-") ? DEFAULT_LIST_NAME[list.kind] : null;
    const label = opts.store || list.name || fallback || "Compras";
    expenseCreated = await createExpenseItem(u, opts.month, {
      id: opts.expenseId,
      description: label,
      category:
        opts.category ||
        (await checkoutCategoryName(u, list.kind)) ||
        CHECKOUT_CATEGORY[list.kind] ||
        (await listTypeCategory(u, list.kind)) ||
        (await checkoutCategoryName(u, "mercado")) ||
        CHECKOUT_CATEGORY.mercado,
      value: total,
      paymentMethod: opts.paymentMethod || null,
      note: `${items.length} ${items.length === 1 ? "item" : "itens"} da lista`,
    });
  }

  if (items.length > 0) {
    await pool.query(
      `UPDATE shopping_items SET done_at = $3, in_cart_at = NULL
       WHERE user_email = $1 AND id = ANY($2::text[])`,
      [list.owner, items.map((i) => i.id), opts.date]
    );
  }
  return { count: items.length, total, expenseCreated };
}

/* ---------- tipos de lista (list-types-core.js) ----------
   Cada conta cadastra os seus; Mercado e Farmácia são embutidos e não entram
   aqui. Arquivar tira a aba; as listas e os itens ficam. */

const LIST_TYPE_COLUMNS = `id, name, color, icon, category_id AS "categoryId", archived_at IS NOT NULL AS archived`;

/* Os tipos que a pessoa enxerga: os dela (inclusive arquivados, para o
   cadastro) e os das listas da casa criadas por outro morador, com mine=false.
   Lista de casa cujo tipo sumiu ganha um tipo de nome genérico: a lista não
   pode desaparecer da tela. */
export async function getListTypes(email) {
  const u = normalizeEmail(email);
  const owners = await principalsOf(pool, u);
  const [{ rows: own }, { rows: used }] = await Promise.all([
    pool.query(
      `SELECT ${LIST_TYPE_COLUMNS} FROM list_types WHERE user_email = $1
        ORDER BY archived_at IS NOT NULL, order_index NULLS LAST, lower(name)`,
      [u]
    ),
    pool.query("SELECT DISTINCT kind FROM shopping_lists WHERE user_email = ANY($1::text[]) AND archived_at IS NULL", [owners]),
  ]);
  const mine = new Set(own.map((t) => t.id));
  const missing = used.map((r) => r.kind).filter((k) => !isBuiltinKind(k) && !mine.has(k));
  const out = own.map((t) => ({ ...t, mine: true }));
  if (missing.length === 0) return out;
  const { rows: foreign } = await pool.query(
    `SELECT DISTINCT ON (t.id) t.id, t.name, t.color, t.icon
       FROM list_types t
      WHERE t.id = ANY($1::text[])
        AND t.user_email IN (SELECT m.user_email FROM household_members m
                              WHERE m.household_id IN (SELECT household_id FROM household_members WHERE user_email = $2))
      ORDER BY t.id, t.created_at`,
    [missing, u]
  );
  const found = new Map(foreign.map((t) => [t.id, t]));
  for (const id of missing) {
    const t = found.get(id);
    out.push(
      t
        ? { ...t, categoryId: null, archived: false, mine: false }
        : { id, name: ORPHAN_TYPE_NAME, color: LIST_TYPE_FALLBACK.color, icon: LIST_TYPE_FALLBACK.icon, categoryId: null, archived: false, mine: false }
    );
  }
  return out;
}

/* Pode criar lista desse tipo: é dela e está ativo, ou é de outro morador e
   ela já enxerga uma lista dele (lista da casa). */
async function listTypeUsable(q, u, kind) {
  const { rows } = await q.query("SELECT archived_at FROM list_types WHERE user_email = $1 AND id = $2", [u, kind]);
  if (rows[0]) return !rows[0].archived_at;
  const owners = await principalsOf(q, u);
  const { rowCount: seen } = await q.query(
    "SELECT 1 FROM shopping_lists WHERE user_email = ANY($1::text[]) AND kind = $2 LIMIT 1",
    [owners, kind]
  );
  return seen > 0;
}

/* Categoria sugerida do tipo, se ainda ativa no cadastro da pessoa. */
async function listTypeCategory(u, kind) {
  const { rows } = await pool.query(
    `SELECT c.name FROM list_types t
       JOIN categories c ON c.user_email = t.user_email AND c.id = t.category_id AND c.archived_at IS NULL
      WHERE t.user_email = $1 AND t.id = $2`,
    [u, kind]
  );
  return rows[0]?.name || null;
}

/* Id repetido (o mesmo envio de novo) devolve o mesmo id; o mesmo nome
   arquivado volta a valer; ativo é conflito. */
export async function createListType(email, { id, name, color, icon, categoryId }) {
  const u = normalizeEmail(email);
  const clean = String(name || "").trim().slice(0, 40);
  return inTransaction(async (client) => {
    await lockUser(client, u);
    const { rowCount } = await client.query("SELECT 1 FROM list_types WHERE user_email = $1 AND id = $2", [u, id]);
    if (rowCount > 0) return id;
    const { rows: same } = await client.query(
      "SELECT id, archived_at FROM list_types WHERE user_email = $1 AND lower(name) = lower($2)",
      [u, clean]
    );
    if (same[0] && !same[0].archived_at) throw new ConflictError("Já existe um tipo de lista com esse nome.");
    if (same[0]) {
      await client.query(
        `UPDATE list_types SET archived_at = NULL, color = COALESCE($3, color), icon = COALESCE($4, icon),
                category_id = COALESCE($5, category_id) WHERE user_email = $1 AND id = $2`,
        [u, same[0].id, color || null, icon || null, categoryId || null]
      );
      return same[0].id;
    }
    const { rows: max } = await client.query("SELECT COALESCE(MAX(order_index), -1) + 1 AS n FROM list_types WHERE user_email = $1", [u]);
    await client.query(
      "INSERT INTO list_types (user_email, id, name, color, icon, category_id, order_index) VALUES ($1, $2, $3, $4, $5, $6, $7)",
      [u, id, clean, color || LIST_TYPE_FALLBACK.color, icon || LIST_TYPE_FALLBACK.icon, categoryId || null, max[0].n]
    );
    return id;
  });
}

/* categoryId: undefined não mexe; null tira a sugestão. */
export async function updateListType(email, id, { name, color, icon, categoryId, archived }) {
  const u = normalizeEmail(email);
  return inTransaction(async (client) => {
    await lockUser(client, u);
    const { rowCount } = await client.query("SELECT 1 FROM list_types WHERE user_email = $1 AND id = $2", [u, id]);
    if (rowCount === 0) throw new NotFoundError("Tipo de lista não encontrado.");
    if (typeof name === "string" && name.trim()) {
      const clean = name.trim().slice(0, 40);
      const { rowCount: clash } = await client.query(
        "SELECT 1 FROM list_types WHERE user_email = $1 AND lower(name) = lower($2) AND id <> $3",
        [u, clean, id]
      );
      if (clash > 0) throw new ConflictError("Já existe um tipo de lista com esse nome.");
      await client.query("UPDATE list_types SET name = $3 WHERE user_email = $1 AND id = $2", [u, id, clean]);
    }
    if (color) await client.query("UPDATE list_types SET color = $3 WHERE user_email = $1 AND id = $2", [u, id, color]);
    if (icon) await client.query("UPDATE list_types SET icon = $3 WHERE user_email = $1 AND id = $2", [u, id, icon]);
    if (categoryId !== undefined) {
      await client.query("UPDATE list_types SET category_id = $3 WHERE user_email = $1 AND id = $2", [u, id, categoryId || null]);
    }
    if (typeof archived === "boolean") {
      await client.query(
        `UPDATE list_types SET archived_at = ${archived ? "COALESCE(archived_at, now())" : "NULL"} WHERE user_email = $1 AND id = $2`,
        [u, id]
      );
    }
  });
}

/* ---------- despensa (fase 6) ---------- */

/* Fontes de cada despensa que a pessoa enxerga: a pessoal (notas dela + itens
   comprados nas listas pessoais) e uma por casa (itens comprados nas listas da
   casa, por qualquer morador). As notas ficam so na pessoal: sao financas de
   cada um. */
export async function getPantrySources(email) {
  const u = normalizeEmail(email);
  const owners = await principalsOf(pool, u);
  const [{ rows: receiptRows }, { rows: listRows }, { rows: markRows }, { rows: houseRows }] = await Promise.all([
    pool.query(
      `SELECT ri.name, r.issued_on AS date FROM receipt_items ri
       JOIN receipts r ON r.user_email = ri.user_email AND r.id = ri.receipt_id
       WHERE ri.user_email = $1 AND r.issued_on >= to_char(now() - interval '400 days', 'YYYY-MM-DD')`,
      [u]
    ),
    pool.query(
      `SELECT user_email AS owner, title, done_at AS "doneAt" FROM shopping_items
       WHERE user_email = ANY($1::text[])`,
      [owners]
    ),
    pool.query(`SELECT owner, product_key AS key, kind, marked_on AS date FROM pantry_marks WHERE owner = ANY($1::text[])`, [owners]),
    pool.query(
      `SELECT h.id, h.name FROM household_members m JOIN households h ON h.id = m.household_id
       WHERE m.user_email = $1 ORDER BY h.created_at, h.id`,
      [u]
    ),
  ]);
  const pantries = [{ householdId: null, name: "Minha despensa", owner: u }, ...houseRows.map((h) => ({ householdId: h.id, name: h.name, owner: housePrincipal(h.id) }))];
  return pantries.map((p) => ({
    householdId: p.householdId,
    name: p.name,
    purchases: [
      ...(p.householdId ? [] : receiptRows.map((r) => ({ name: r.name, date: r.date, source: "receipt" }))),
      ...listRows.filter((r) => r.owner === p.owner && r.doneAt).map((r) => ({ name: r.title, date: r.doneAt, source: "list" })),
    ],
    pending: listRows.filter((r) => r.owner === p.owner && !r.doneAt).map((r) => r.title),
    marks: markRows.filter((m) => m.owner === p.owner),
  }));
}

/* Marca "acabou" / "ainda tenho" (kind null apaga). Na casa, so morador. */
export async function setPantryMark(email, householdId, key, kind, date) {
  const u = normalizeEmail(email);
  if (householdId) await requireMember(pool, u, householdId);
  const owner = householdId ? housePrincipal(householdId) : u;
  if (!kind) {
    await pool.query("DELETE FROM pantry_marks WHERE owner = $1 AND product_key = $2", [owner, key]);
    return;
  }
  await pool.query(
    `INSERT INTO pantry_marks (owner, product_key, kind, marked_on, marked_by) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (owner, product_key) DO UPDATE SET kind = EXCLUDED.kind, marked_on = EXCLUDED.marked_on, marked_by = EXCLUDED.marked_by`,
    [owner, key, kind, date, u]
  );
}

/* ---------- casas ---------- */

export class ForbiddenError extends Error {}

const MAX_HOUSEHOLDS_PER_USER = 10;
const MAX_MEMBERS = 20;

/* As casas da pessoa, com os moradores. Nome e e-mail de cada morador so
   aparecem para quem mora na mesma casa. */
export async function getHouseholds(email) {
  const u = normalizeEmail(email);
  const { rows } = await pool.query(
    `SELECT h.id, h.name, me.role AS "myRole", m.user_email AS email, m.role, users.name AS "memberName"
     FROM household_members me
     JOIN households h ON h.id = me.household_id
     JOIN household_members m ON m.household_id = h.id
     LEFT JOIN users ON users.email = m.user_email
     WHERE me.user_email = $1
     ORDER BY h.created_at, h.id, (m.role = 'owner') DESC, m.joined_at`,
    [u]
  );
  const byId = new Map();
  for (const r of rows) {
    if (!byId.has(r.id)) byId.set(r.id, { id: r.id, name: r.name, myRole: r.myRole, members: [] });
    byId.get(r.id).members.push({ email: r.email, name: r.memberName, role: r.role });
  }
  return [...byId.values()];
}

/* Id do cliente. Repetir o pedido nao cria outra casa; um id que ja e de
   outra pessoa e conflito (nunca vira entrada na casa alheia). */
export async function createHousehold(email, { id, name }) {
  const u = normalizeEmail(email);
  return inTransaction(async (client) => {
    await lockUser(client, u);
    const { rows: mine } = await client.query("SELECT COUNT(*)::int AS n FROM household_members WHERE user_email = $1", [u]);
    const { rowCount } = await client.query(
      "INSERT INTO households (id, name, created_by) VALUES ($1, $2, $3) ON CONFLICT (id) DO NOTHING",
      [id, cut(name, T.short), u]
    );
    if (rowCount === 0) {
      const { rows } = await client.query("SELECT created_by FROM households WHERE id = $1", [id]);
      if (rows[0]?.created_by !== u) throw new ConflictError("Não foi possível criar a casa. Tente de novo.");
      return false;
    }
    if (mine[0].n >= MAX_HOUSEHOLDS_PER_USER) throw new ConflictError(`Limite de ${MAX_HOUSEHOLDS_PER_USER} casas por pessoa.`);
    await client.query("INSERT INTO household_members (household_id, user_email, role) VALUES ($1, $2, 'owner')", [id, u]);
    return true;
  });
}

export async function renameHousehold(email, id, name) {
  const u = normalizeEmail(email);
  const role = await requireMember(pool, u, id);
  if (role !== "owner") throw new ForbiddenError("Só quem administra a casa pode renomeá-la.");
  await pool.query("UPDATE households SET name = $2 WHERE id = $1", [id, cut(name, T.short)]);
}

/* Um convite vivo por casa e por quem convidou; os vencidos sao varridos
   aqui mesmo, como no pareamento. */
export async function createHouseholdInvite(email, householdId, codeHash, ttlMinutes) {
  const u = normalizeEmail(email);
  const role = await requireMember(pool, u, householdId);
  if (role !== "owner") throw new ForbiddenError("Só quem administra a casa pode convidar.");
  return inTransaction(async (client) => {
    await client.query(
      "DELETE FROM household_invites WHERE expires_at <= now() OR (household_id = $1 AND created_by = $2)",
      [householdId, u]
    );
    const { rows } = await client.query(
      `INSERT INTO household_invites (code_hash, household_id, created_by, expires_at)
       VALUES ($1, $2, $3, now() + ($4::int * interval '1 minute')) RETURNING expires_at`,
      [codeHash, householdId, u, ttlMinutes]
    );
    return { expiresAt: rows[0].expires_at.getTime() };
  });
}

/* DELETE ... RETURNING: uso unico sem corrida entre instancias. Devolve o id
   da casa, ou null para codigo errado, vencido ou ja usado (uma resposta so). */
export async function joinHousehold(email, codeHash) {
  const u = normalizeEmail(email);
  return inTransaction(async (client) => {
    const { rows } = await client.query(
      "DELETE FROM household_invites WHERE code_hash = $1 AND expires_at > now() RETURNING household_id",
      [codeHash]
    );
    const householdId = rows[0]?.household_id;
    if (!householdId) return null;
    const { rowCount: already } = await client.query(
      "SELECT 1 FROM household_members WHERE household_id = $1 AND user_email = $2", [householdId, u]
    );
    if (already) return householdId;
    const { rows: mine } = await client.query("SELECT COUNT(*)::int AS n FROM household_members WHERE user_email = $1", [u]);
    if (mine[0].n >= MAX_HOUSEHOLDS_PER_USER) throw new ConflictError(`Limite de ${MAX_HOUSEHOLDS_PER_USER} casas por pessoa.`);
    const { rows: members } = await client.query("SELECT COUNT(*)::int AS n FROM household_members WHERE household_id = $1", [householdId]);
    if (members[0].n >= MAX_MEMBERS) throw new ConflictError(`A casa já tem ${MAX_MEMBERS} moradores.`);
    await client.query("INSERT INTO household_members (household_id, user_email, role) VALUES ($1, $2, 'member')", [householdId, u]);
    return householdId;
  });
}

/* Sair da casa. Se quem administra sai, o morador mais antigo assume. A
   ultima pessoa a sair leva as listas da casa de volta para as pessoais
   (keepLists), ou elas somem junto (exclusao da conta). */
async function leaveHouseholdIn(client, u, householdId, { keepLists }) {
  const { rows: gone } = await client.query(
    "DELETE FROM household_members WHERE household_id = $1 AND user_email = $2 RETURNING role",
    [householdId, u]
  );
  if (!gone[0]) throw new NotFoundError("Casa não encontrada.");
  const { rows: left } = await client.query(
    "SELECT user_email, role FROM household_members WHERE household_id = $1 ORDER BY joined_at, user_email",
    [householdId]
  );
  const principal = housePrincipal(householdId);
  if (left.length === 0) {
    if (keepLists) {
      const { rows: clash } = await client.query(
        "SELECT id FROM shopping_lists WHERE user_email = $1 AND id IN (SELECT id FROM shopping_lists WHERE user_email = $2)",
        [principal, u]
      );
      if (clash.length) throw new ConflictError("Não foi possível trazer as listas da casa de volta. Tente de novo.");
      await client.query("UPDATE shopping_lists SET user_email = $2 WHERE user_email = $1", [principal, u]);
      await client.query("UPDATE shopping_items SET user_email = $2 WHERE user_email = $1", [principal, u]);
    } else {
      await client.query("DELETE FROM shopping_items WHERE user_email = $1", [principal]);
      await client.query("DELETE FROM shopping_lists WHERE user_email = $1", [principal]);
      await client.query("DELETE FROM pantry_marks WHERE owner = $1", [principal]);
    }
    await client.query("DELETE FROM households WHERE id = $1", [householdId]);
    return { dissolved: true };
  }
  if (gone[0].role === "owner" && !left.some((m) => m.role === "owner")) {
    await client.query(
      "UPDATE household_members SET role = 'owner' WHERE household_id = $1 AND user_email = $2",
      [householdId, left[0].user_email]
    );
  }
  return { dissolved: false };
}

/* Sair (o proprio e-mail) ou tirar alguem (so quem administra). */
export async function removeHouseholdMember(email, householdId, memberEmail) {
  const u = normalizeEmail(email);
  const target = normalizeEmail(memberEmail);
  return inTransaction(async (client) => {
    const role = await requireMember(client, u, householdId);
    if (target === u) return leaveHouseholdIn(client, u, householdId, { keepLists: true });
    if (role !== "owner") throw new ForbiddenError("Só quem administra a casa pode tirar moradores.");
    const { rowCount } = await client.query(
      "DELETE FROM household_members WHERE household_id = $1 AND user_email = $2",
      [householdId, target]
    );
    if (rowCount === 0) throw new NotFoundError("Morador não encontrado.");
    return { dissolved: false };
  });
}

export async function getSerasaItems(email) {
  const { rows } = await pool.query(
    `SELECT id, description, category, value, note, recurrent, paid_at AS "paidAt", due_date AS "dueDate",
            installment_total AS "installmentTotal", installment_number AS "installmentNumber",
            order_index AS "order"
     FROM serasa_items WHERE user_email = $1 ORDER BY category, order_index NULLS LAST, description`,
    [normalizeEmail(email)]
  );
  return rows.map((r) => ({ ...r, value: Number(r.value) }));
}

export function replaceSerasaItems(email, items) {
  return replaceOwned(email, "DELETE FROM serasa_items WHERE user_email = $1", [], async (client, u) => {
    for (const it of items) {
      await client.query(
        `INSERT INTO serasa_items (user_email, id, description, category, value, note, recurrent, paid_at, due_date, installment_total, installment_number, order_index)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [
          u,
          it.id,
          cut(it.description, T.title),
          it.category == null ? null : cut(it.category, T.short),
          Number(it.value) || 0,
          cut(it.note, T.note),
          !!it.recurrent,
          it.paidAt || null,
          it.dueDate || null,
          it.installmentTotal ?? null,
          it.installmentNumber ?? null,
          it.order ?? null,
        ]
      );
    }
  });
}

export async function getCards(email) {
  const { rows } = await pool.query(
    `SELECT id, payment_method AS "paymentMethod", balance, reference_date AS "referenceDate", note,
            last_digits AS "lastDigits"
     FROM cards WHERE user_email = $1 ORDER BY payment_method`,
    [normalizeEmail(email)]
  );
  return rows.map((r) => ({ ...r, balance: Number(r.balance) }));
}

export function replaceCards(email, items) {
  return replaceOwned(email, "DELETE FROM cards WHERE user_email = $1", [], async (client, u) => {
    // uma forma de pagamento = um saldo: duas linhas descontariam o mesmo gasto duas vezes
    const seen = new Set();
    for (const it of items) {
      const method = cut(it.paymentMethod, T.short).trim();
      if (!method || !it.referenceDate || seen.has(method)) continue;
      seen.add(method);
      await client.query(
        `INSERT INTO cards (user_email, id, payment_method, balance, reference_date, note, last_digits)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [u, it.id, method, Number(it.balance) || 0, it.referenceDate, cut(it.note, T.note), lastDigitsOf(it.lastDigits)]
      );
    }
  });
}

export async function getCardClosings(email, month) {
  const { rows } = await pool.query(
    `SELECT id, card_name AS "cardName", value, order_index AS "order", created_at AS "createdAt", paid_at AS "paidAt"
     FROM card_closings WHERE user_email = $1 AND month = $2 ORDER BY order_index NULLS LAST, card_name`,
    [normalizeEmail(email), month]
  );
  return rows.map((r) => ({ ...r, value: Number(r.value) }));
}

/* O "pago" viaja no mesmo PUT da colecao. Um app ou site ainda sem o recurso
   regrava a lista SEM a chave `paidAt` — e o DELETE + INSERT apagaria a marcacao.
   Por isso: chave presente manda (null = desmarcado de proposito); chave ausente
   mantem o que ja estava gravado para aquele id. */
export async function replaceCardClosings(email, month, items) {
  const { rows: before } = await pool.query(
    "SELECT id, paid_at FROM card_closings WHERE user_email = $1 AND month = $2 AND paid_at IS NOT NULL",
    [normalizeEmail(email), month]
  );
  const paidBefore = new Map(before.map((r) => [r.id, r.paid_at]));
  return replaceOwned(email, "DELETE FROM card_closings WHERE user_email = $1 AND month = $2", [month], async (client, u) => {
    await client.query("INSERT INTO months (user_email, month) VALUES ($1, $2) ON CONFLICT DO NOTHING", [u, month]);
    for (const it of items) {
      const name = cut(it.cardName, T.short).trim();
      if (!name) continue;
      const paidAt = Object.prototype.hasOwnProperty.call(it, "paidAt") ? optionalDate(it.paidAt) : paidBefore.get(it.id) ?? null;
      await client.query(
        `INSERT INTO card_closings (user_email, id, card_name, value, month, order_index, created_at, paid_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [u, it.id, name, Number(it.value) || 0, month, it.order ?? null, it.createdAt || new Date().toISOString(), paidAt]
      );
    }
  });
}

/* ---------- pareamento de celular ---------- */

export async function createPairingCode(email, codeHash, ttlMinutes) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    /* Um código vivo por pessoa + varredura dos expirados: a tabela nunca
       acumula backlog, então nenhum cron precisa existir. */
    await client.query(
      "DELETE FROM pairing_codes WHERE email = $1 OR expires_at <= now()",
      [normalizeEmail(email)]
    );
    const { rows } = await client.query(
      `INSERT INTO pairing_codes (code_hash, email, expires_at)
       VALUES ($1, $2, now() + ($3::int * interval '1 minute'))
       RETURNING expires_at`,
      [codeHash, normalizeEmail(email), ttlMinutes]
    );
    await client.query("COMMIT");
    return { expiresAt: rows[0].expires_at.getTime() };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

/* DELETE ... RETURNING é a troca atômica. Um SELECT seguido de UPDATE teria
   corrida entre lambdas: duas instâncias leriam a mesma linha viva e emitiriam
   dois tokens. Aqui só uma recebe linha de volta — uso único sai de graça, e a
   limpeza da linha consumida vem junto. */
export async function consumePairingCode(codeHash) {
  const { rows } = await pool.query(
    "DELETE FROM pairing_codes WHERE code_hash = $1 AND expires_at > now() RETURNING email",
    [codeHash]
  );
  return rows[0]?.email || null;
}

/* ---------- criação de UM item (app do celular e assistente) ----------
   O id vem do cliente e o INSERT é ON CONFLICT DO NOTHING: reenviar o mesmo
   pedido depois de "a resposta se perdeu" devolve created=false em vez de
   duplicar a linha. Gasto e ganho exigem que o mês já exista — criá-lo aqui
   pularia a propagação de recorrentes e parcelas que createMonth faz. */
async function monthExists(u, month) {
  const { rowCount } = await pool.query("SELECT 1 FROM months WHERE user_email = $1 AND month = $2", [u, month]);
  return rowCount > 0;
}

export async function createExpenseItem(email, month, e) {
  const u = normalizeEmail(email);
  if (!(await monthExists(u, month))) throw new NotFoundError("Mês não encontrado.");
  const installmentTotal = Number.isInteger(e.installmentTotal) ? e.installmentTotal : null;
  const installmentNumber = Number.isInteger(e.installmentNumber) ? e.installmentNumber : null;
  const group = installmentTotal == null ? null
    : typeof e.installmentGroup === "string" && e.installmentGroup ? e.installmentGroup
    : installmentNumber == null || installmentNumber === 1 ? e.id : null;
  const walletIds = resolveWalletIds(e, "expense");
  const flags = legacyFlags(walletIds, "expense");
  return inTransaction(async (client) => {
    await lockUser(client, u);
    const { rowCount } = await client.query(
      `INSERT INTO expenses (user_email, id, description, category, value, note, month, recurrent, due_date, installment_total, installment_number, purchase_total, paid_with_voucher, paid_with_clt_pj, payment_method, created_at, installment_group, priority, wallet_ids)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)
       ON CONFLICT (user_email, id) DO NOTHING`,
      [
        u, e.id, cut(e.description, T.title), e.category == null ? null : cut(e.category, T.short),
        Number(e.value) || 0, cut(e.note, T.note), month, !!e.recurrent, optionalDate(e.dueDate),
        installmentTotal, installmentNumber,
        Number.isFinite(e.purchaseTotal) ? e.purchaseTotal : null,
        flags.paidWithVoucher, flags.paidWithCltPj, e.paymentMethod ? cut(e.paymentMethod, T.short) : null,
        new Date().toISOString(), group ? cut(group, MAX_ID_LENGTH) : null, e.priority === true, walletIds,
      ]
    );
    if (rowCount === 0) return false;
    await syncForwardFrom(client, u, month);
    return true;
  });
}

export async function createIncomeItem(email, month, i) {
  const u = normalizeEmail(email);
  if (!(await monthExists(u, month))) throw new NotFoundError("Mês não encontrado.");
  const walletIds = resolveWalletIds(i, "income");
  const flags = legacyFlags(walletIds, "income");
  const { rowCount } = await pool.query(
    `INSERT INTO incomes (user_email, id, source, value, note, month, recurrent, receipt_date, voucher_income, clt_pj_income, created_at, wallet_ids)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
     ON CONFLICT (user_email, id) DO NOTHING`,
    [u, i.id, cut(i.source, T.title), Number(i.value) || 0, cut(i.note, T.note), month, !!i.recurrent,
      optionalDate(i.receiptDate), flags.voucherIncome, flags.cltPjIncome, new Date().toISOString(), walletIds]
  );
  return rowCount > 0;
}

export async function createWishItem(email, it) {
  const { rowCount } = await pool.query(
    `INSERT INTO wishlist_items (user_email, id, title, value, note, target_date)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (user_email, id) DO NOTHING`,
    [normalizeEmail(email), it.id, cut(it.title, T.title), Number(it.value) || 0, cut(it.note, T.note), optionalDate(it.targetDate)]
  );
  return rowCount > 0;
}

/* Criacao antiga (assistente e app antigo): o item cai na lista padrao. */
export async function createShoppingItem(email, listType, it) {
  const u = normalizeEmail(email);
  await ensureDefaultLists(pool, u);
  const quantity = optionalText(it.quantity);
  const parsed = quantity ? parseQuantityText(quantity) : null;
  const { rowCount } = await pool.query(
    `INSERT INTO shopping_items (user_email, id, list_type, list_id, title, value, note, quantity, qty, unit, added_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $1)
     ON CONFLICT (user_email, id) DO NOTHING`,
    [u, it.id, listType, defaultListId(listType), cut(it.title, T.title), Number(it.value) || 0, cut(it.note, T.note), quantity,
      parsed ? parsed.qty : null, parsed ? parsed.unit : null]
  );
  return rowCount > 0;
}

/* ---------- notas fiscais (fase 2) ---------- */

/* Nota repetida: a mesma chave de acesso, ou (sem chave legível) a mesma loja,
   data, hora e total. Leva o id da nota que já existe. */
export class DuplicateReceiptError extends ConflictError {
  constructor(receiptId) {
    super("Esta nota já foi lançada.");
    this.receiptId = receiptId;
  }
}

/* `r` vem de receiptRows (já validado). Grava a nota e os itens numa
   transação, marca como comprados os itens da lista escolhidos e, se pedido,
   lança UM gasto no mês da compra. Repetir com o mesmo id não duplica nada:
   a nota já existe e o gasto (id do cliente) também. */
export async function createReceipt(email, id, r, opts) {
  const u = normalizeEmail(email);
  const month = r.date.slice(0, 7);
  if (opts.createExpense && !(await monthExists(u, month))) {
    throw new NotFoundError(`O mês ${month.slice(5)}/${month.slice(0, 4)} ainda não existe no app. Crie o mês ou corrija a data da nota.`);
  }
  const created = await inTransaction(async (client) => {
    await lockUser(client, u);
    const { rowCount: exists } = await client.query("SELECT 1 FROM receipts WHERE user_email = $1 AND id = $2", [u, id]);
    if (exists) return false;
    const { rows: dup } = await client.query(
      `SELECT id FROM receipts
       WHERE user_email = $1 AND (
         ($2::text IS NOT NULL AND access_key = $2)
         OR ($2::text IS NULL AND issued_on = $3 AND total = $4
             AND issued_time IS NOT DISTINCT FROM $5
             AND (cnpj = $6 OR ($6::text IS NULL AND lower(store_name) = lower($7))))
       ) LIMIT 1`,
      [u, r.accessKey, r.date, r.total, r.time, r.cnpj, r.storeName]
    );
    if (dup[0]) throw new DuplicateReceiptError(dup[0].id);
    await client.query(
      `INSERT INTO receipts (user_email, id, store_name, cnpj, issued_on, issued_time, access_key, discount, total, payment_method, kind, expense_id, store_key)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [u, id, r.storeName, r.cnpj, r.date, r.time, r.accessKey, r.discount, r.total, r.paymentMethod, r.kind,
        opts.createExpense ? opts.expenseId : null, r.storeKey]
    );
    await client.query("INSERT INTO stores (user_email, key, cnpj) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING", [u, r.storeKey, r.cnpj]);
    for (const it of r.items) {
      await client.query(
        `INSERT INTO receipt_items (user_email, receipt_id, idx, description, name, norm_name, qty, unit, unit_price, total)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [u, id, it.idx, it.description, it.name, it.normName, it.qty, it.unit, it.unitPrice, it.total]
      );
    }
    if (opts.markDoneIds?.length) {
      await client.query(
        `UPDATE shopping_items SET done_at = $3, in_cart_at = NULL
         WHERE user_email = ANY($1::text[]) AND id = ANY($2::text[]) AND done_at IS NULL`,
        [await principalsOf(client, u), opts.markDoneIds, r.date]
      );
    }
    return true;
  });

  let expenseCreated = false;
  if (opts.createExpense) {
    expenseCreated = await createExpenseItem(u, month, {
      id: opts.expenseId,
      description: r.storeName,
      category: opts.category || (await checkoutCategoryName(u, r.kind)) || RECEIPT_CATEGORY[r.kind] || RECEIPT_CATEGORY.mercado,
      value: r.total,
      paymentMethod: opts.paymentMethod || null,
      note: `Nota fiscal · ${r.items.length} ${r.items.length === 1 ? "item" : "itens"}`,
    });
  }
  return { created, expenseCreated, month };
}

export async function getReceipts(email, month) {
  const u = normalizeEmail(email);
  const { rows } = await pool.query(
    `SELECT id, store_name AS "storeName", store_key AS "storeKey", cnpj, issued_on AS "date", issued_time AS "time", access_key AS "accessKey",
            discount, total, payment_method AS "paymentMethod", kind, expense_id AS "expenseId"
     FROM receipts WHERE user_email = $1 AND issued_on LIKE $2
     ORDER BY issued_on DESC, issued_time DESC NULLS LAST, created_at DESC`,
    [u, `${month}-%`]
  );
  if (!rows.length) return [];
  const labels = await getStoreLabels(u);
  for (const r of rows) r.storeLabel = labels.get(r.storeKey) || r.storeName;
  const { rows: items } = await pool.query(
    `SELECT receipt_id AS "receiptId", idx, description, name, qty, unit, unit_price AS "unitPrice", total
     FROM receipt_items WHERE user_email = $1 AND receipt_id = ANY($2::text[]) ORDER BY receipt_id, idx`,
    [u, rows.map((r) => r.id)]
  );
  const byReceipt = new Map();
  for (const it of items) {
    if (!byReceipt.has(it.receiptId)) byReceipt.set(it.receiptId, []);
    byReceipt.get(it.receiptId).push({ ...it, qty: Number(it.qty), unitPrice: Number(it.unitPrice), total: Number(it.total) });
  }
  return rows.map((r) => ({ ...r, discount: Number(r.discount), total: Number(r.total), items: byReceipt.get(r.id) || [] }));
}

/* Desfazer: some a nota, os itens dela e o gasto que ela lançou. Os itens da
   lista marcados como comprados continuam marcados. */
export async function deleteReceipt(email, id) {
  const u = normalizeEmail(email);
  return inTransaction(async (client) => {
    await lockUser(client, u);
    const { rows } = await client.query("SELECT expense_id, issued_on FROM receipts WHERE user_email = $1 AND id = $2", [u, id]);
    if (!rows[0]) throw new NotFoundError("Nota não encontrada.");
    await client.query("DELETE FROM receipt_items WHERE user_email = $1 AND receipt_id = $2", [u, id]);
    await client.query("DELETE FROM receipts WHERE user_email = $1 AND id = $2", [u, id]);
    let expenseDeleted = false;
    if (rows[0].expense_id) {
      const { rowCount } = await client.query("DELETE FROM expenses WHERE user_email = $1 AND id = $2", [u, rows[0].expense_id]);
      expenseDeleted = rowCount > 0;
    }
    return { expenseDeleted, month: rows[0].issued_on.slice(0, 7) };
  });
}

/* Linhas para o histórico de preços (agrupadas em receipt-core). A busca por
   nome é feita depois de agrupar, para um produto juntado à mão não se
   partir. `kind`: mercado/farmacia ou vazio; `since`: AAAA-MM-DD ou vazio. */
export async function getPriceRows(email, { kind = "", since = "" } = {}) {
  const { rows } = await pool.query(
    `SELECT ri.norm_name AS "normName", ri.name, ri.qty, ri.unit, ri.unit_price AS "unitPrice", ri.total, ri.pieces,
            ri.receipt_id AS "receiptId", ri.idx, r.kind, r.store_name AS store, r.store_key AS "storeKey", r.issued_on AS date
     FROM receipt_items ri
     JOIN receipts r ON r.user_email = ri.user_email AND r.id = ri.receipt_id
     WHERE ri.user_email = $1 AND ($2 = '' OR r.kind = $2) AND ($3 = '' OR r.issued_on >= $3)
     ORDER BY r.issued_on DESC
     LIMIT 5000`,
    [normalizeEmail(email), kind, since]
  );
  return rows;
}

/* ---------- lojas ---------- */

/* Lojas com nota da pessoa: chave, CNPJ, nome dado por ela, dados oficiais
   (cache da BrasilAPI) e o último nome lido numa nota. */
export async function getStores(email) {
  const u = normalizeEmail(email);
  const { rows } = await pool.query(
    `SELECT s.key, s.cnpj, s.custom_name AS "customName", d.nome_fantasia AS fantasia, d.razao_social AS razao, d.bairro,
            (SELECT r.store_name FROM receipts r WHERE r.user_email = s.user_email AND r.store_key = s.key
              ORDER BY r.issued_on DESC, r.created_at DESC LIMIT 1) AS "readName"
       FROM stores s
       LEFT JOIN cnpj_directory d ON d.cnpj = s.cnpj AND d.found
      WHERE s.user_email = $1
        AND EXISTS (SELECT 1 FROM receipts r WHERE r.user_email = s.user_email AND r.store_key = s.key)`,
    [u]
  );
  const labels = storeLabels(rows);
  return rows.map((r) => ({ ...r, label: labels.get(r.key) }));
}

export async function getStoreLabels(email) {
  return new Map((await getStores(email)).map((s) => [s.key, s.label]));
}

/* Nome dado pela pessoa (vazio = volta ao oficial/lido). */
export async function renameStore(email, key, name) {
  const { rowCount } = await pool.query(
    "UPDATE stores SET custom_name = $3 WHERE user_email = $1 AND key = $2",
    [normalizeEmail(email), key, name || null]
  );
  if (rowCount === 0) throw new NotFoundError("Loja não encontrada.");
  return { key, name: name || null };
}

/* Cache público da BrasilAPI (cnpj-lookup.js). */
export async function getCnpjCache(cnpj) {
  const { rows } = await pool.query(
    `SELECT cnpj, nome_fantasia AS fantasia, razao_social AS razao, bairro, municipio, uf, found, fetched_at AS "fetchedAt"
       FROM cnpj_directory WHERE cnpj = $1`,
    [cnpj]
  );
  return rows[0] || null;
}
export async function saveCnpjCache(c) {
  await pool.query(
    `INSERT INTO cnpj_directory (cnpj, nome_fantasia, razao_social, bairro, municipio, uf, found, fetched_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, now())
     ON CONFLICT (cnpj) DO UPDATE SET nome_fantasia = EXCLUDED.nome_fantasia, razao_social = EXCLUDED.razao_social,
       bairro = EXCLUDED.bairro, municipio = EXCLUDED.municipio, uf = EXCLUDED.uf, found = EXCLUDED.found, fetched_at = now()`,
    [c.cnpj, c.fantasia || null, c.razao || null, c.bairro || null, c.municipio || null, c.uf || null, c.found !== false]
  );
}

/* Nomes já gravados, um por loja e descrição da nota (o mais recente), para
   sugerir o nome na conferência. `excludeReceiptId`: ao corrigir uma nota, os
   itens dela mesma não contam (senão ela sugeriria o próprio nome). */
export async function getNameHistory(email, { excludeReceiptId = null } = {}) {
  const { rows } = await pool.query(
    `SELECT DISTINCT ON (r.store_key, i.description) r.store_key AS "storeKey", i.description, i.name
       FROM receipt_items i JOIN receipts r ON r.user_email = i.user_email AND r.id = i.receipt_id
      WHERE i.user_email = $1 AND ($2::text IS NULL OR i.receipt_id <> $2)
      ORDER BY r.store_key, i.description, r.issued_on DESC
      LIMIT 4000`,
    [normalizeEmail(email), excludeReceiptId]
  );
  return rows;
}

/* Loja e itens de uma nota salva, para as sugestões do "Corrigir". */
export async function getReceiptForSuggestions(email, id) {
  const u = normalizeEmail(email);
  const { rows } = await pool.query("SELECT store_key FROM receipts WHERE user_email = $1 AND id = $2", [u, id]);
  if (!rows[0]) throw new NotFoundError("Nota não encontrada.");
  const items = await pool.query(
    "SELECT idx, description, name FROM receipt_items WHERE user_email = $1 AND receipt_id = $2 ORDER BY idx",
    [u, id]
  );
  return { storeKey: rows[0].store_key, items: items.rows };
}

/* Corrigir nota salva: loja (nome e CNPJ) e nomes dos itens. Valores, data e
   o gasto lançado não mudam. `cnpj` já validado (ou null para tirar). */
export async function updateReceipt(email, id, { storeName, cnpj, items }) {
  const u = normalizeEmail(email);
  return inTransaction(async (client) => {
    await lockUser(client, u);
    const { rows } = await client.query("SELECT store_name, cnpj FROM receipts WHERE user_email = $1 AND id = $2", [u, id]);
    if (!rows[0]) throw new NotFoundError("Nota não encontrada.");
    if (storeName !== undefined || cnpj !== undefined) {
      const name = storeName ?? rows[0].store_name;
      const c = cnpj === undefined ? validCnpj(rows[0].cnpj) : cnpj;
      const key = storeKeyOf(c, name);
      await client.query(
        "UPDATE receipts SET store_name = $3, cnpj = $4, store_key = $5 WHERE user_email = $1 AND id = $2",
        [u, id, name, c, key]
      );
      await client.query("INSERT INTO stores (user_email, key, cnpj) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING", [u, key, c]);
    }
    for (const it of items || []) {
      const { rowCount } = await client.query(
        "UPDATE receipt_items SET name = $4, norm_name = $5 WHERE user_email = $1 AND receipt_id = $2 AND idx = $3",
        [u, id, it.idx, it.name, normName(it.name)]
      );
      if (rowCount === 0) throw new NotFoundError("Item da nota não encontrado.");
    }
    return { id };
  });
}

/* "Não são o mesmo produto": o par some do "Possíveis repetidos". */
export async function getDismissedPairs(email) {
  const { rows } = await pool.query("SELECT key_a, key_b FROM product_dismissals WHERE user_email = $1", [normalizeEmail(email)]);
  return new Set(rows.map((r) => pairId(r.key_a, r.key_b)));
}
export async function dismissPair(email, a, b) {
  const [x, y] = a < b ? [a, b] : [b, a];
  await pool.query(
    "INSERT INTO product_dismissals (user_email, key_a, key_b) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING",
    [normalizeEmail(email), x, y]
  );
  return { a: x, b: y };
}

export async function getProductLinks(email) {
  const { rows } = await pool.query(
    `SELECT alias_key AS "aliasKey", target_key AS "targetKey" FROM product_links WHERE user_email = $1`,
    [normalizeEmail(email)]
  );
  return rows;
}

/* Peças de um item de nota (1 a 999, ou null para limpar). */
export async function setReceiptItemPieces(email, receiptId, idx, pieces) {
  const { rowCount } = await pool.query(
    "UPDATE receipt_items SET pieces = $4 WHERE user_email = $1 AND receipt_id = $2 AND idx = $3",
    [normalizeEmail(email), receiptId, idx, pieces]
  );
  if (rowCount === 0) throw new NotFoundError("Item da nota não encontrado.");
  return { pieces };
}

/* Junta o produto `aliasKey` em `targetKey`. As duas chaves precisam sair
   de nomes das notas da pessoa. Laço (o alvo já cai no alias) e produtos já
   juntos são recusados. Desfazer = apagar o link do alias. */
export async function linkProducts(email, aliasKey, targetKey) {
  const u = normalizeEmail(email);
  return inTransaction(async (client) => {
    await lockUser(client, u);
    const { rows: names } = await client.query("SELECT DISTINCT name FROM receipt_items WHERE user_email = $1", [u]);
    const keys = new Set(names.map((r) => productMatchKey(r.name)));
    if (!keys.has(aliasKey) || !keys.has(targetKey)) throw new NotFoundError("Produto não encontrado.");
    const { rows: links } = await client.query(
      `SELECT alias_key AS "aliasKey", target_key AS "targetKey" FROM product_links WHERE user_email = $1`,
      [u]
    );
    const map = linkMap(links);
    if (resolveKey(aliasKey, map) === resolveKey(targetKey, map)) throw new ConflictError("Esses produtos já estão juntos.");
    map.delete(aliasKey);
    if (resolveKey(targetKey, map) === aliasKey) throw new ConflictError("Esses produtos já estão juntos.");
    await client.query(
      `INSERT INTO product_links (user_email, alias_key, target_key) VALUES ($1, $2, $3)
       ON CONFLICT (user_email, alias_key) DO UPDATE SET target_key = EXCLUDED.target_key, created_at = now()`,
      [u, aliasKey, targetKey]
    );
    return { aliasKey, targetKey };
  });
}

export async function unlinkProduct(email, aliasKey) {
  const { rowCount } = await pool.query("DELETE FROM product_links WHERE user_email = $1 AND alias_key = $2", [normalizeEmail(email), aliasKey]);
  if (rowCount === 0) throw new NotFoundError("Esse produto não está juntado.");
  return { aliasKey };
}

/* Inflação da cesta: todas as linhas de nota da conta (o cálculo agrupa por
   mês e produto em receipt-core). */
export async function getInflationRows(email) {
  const { rows } = await pool.query(
    `SELECT ri.norm_name AS "normName", ri.name, ri.unit_price AS "unitPrice", ri.total, r.issued_on AS date
     FROM receipt_items ri
     JOIN receipts r ON r.user_email = ri.user_email AND r.id = ri.receipt_id
     WHERE ri.user_email = $1
     ORDER BY r.issued_on
     LIMIT 20000`,
    [normalizeEmail(email)]
  );
  return rows;
}

/* Raio-X: só cabeçalho das notas (loja, tipo, total, data) dos meses pedidos. */
export async function getReceiptTotals(email, months) {
  const { rows } = await pool.query(
    `SELECT store_name AS "storeName", store_key AS "storeKey", kind, total, issued_on AS date
     FROM receipts WHERE user_email = $1 AND substr(issued_on, 1, 7) = ANY($2::text[])`,
    [normalizeEmail(email), months]
  );
  const labels = await getStoreLabels(email);
  for (const r of rows) r.storeName = labels.get(r.storeKey) || r.storeName;
  return rows;
}
