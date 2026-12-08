require("dotenv").config();

const express = require("express");
const cors = require("cors");
const jwt = require("jsonwebtoken");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const Database = require("better-sqlite3");

const app = express();
const PORT = Number(process.env.PORT || 3000);

if (!process.env.MOLLIE_API_KEY || !process.env.JWT_SECRET ||
    !process.env.BASE_URL || !process.env.FRONTEND_URL) {
  throw new Error("Missing required environment variables. Check .env.");
}

// Create the database directory if needed.
const dbPath = process.env.DATABASE_PATH || "./data/onelife.sqlite";
fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
const db = new Database(dbPath);
db.pragma("journal_mode = WAL");

db.exec(`
  CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    floor_number INTEGER,
    amount_cents INTEGER NOT NULL,
    mollie_id TEXT UNIQUE,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS balances (
    account_id TEXT NOT NULL,
    currency TEXT NOT NULL,
    amount INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (account_id, currency)
  );

  CREATE TABLE IF NOT EXISTS inventory (
    account_id TEXT NOT NULL,
    item_type TEXT NOT NULL,
    item_id TEXT NOT NULL,
    quantity INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (account_id, item_type, item_id)
  );

  CREATE TABLE IF NOT EXISTS purchases (
    order_id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    delivered_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS player_saves (
    username TEXT PRIMARY KEY COLLATE NOCASE,
    save_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
`);

app.use(cors({
  origin: process.env.FRONTEND_URL,
  credentials: true
}));

// Mollie sends its webhook as form-urlencoded.
// This route is parsed separately below; JSON parser is for normal API calls.
app.use(express.json({ limit: "600kb" }));

// Verify a JWT created by YOUR existing ONE LIFE login system.
// The token's "sub" claim must be the authenticated account ID.
function requireAuth(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;

  if (!token) {
    return res.status(401).json({ error: "Log eerst in." });
  }

  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    if (!payload.sub || typeof payload.sub !== "string") {
      return res.status(401).json({ error: "Ongeldige accountsessie." });
    }
    req.accountId = payload.sub;
    next();
  } catch {
    return res.status(401).json({ error: "Je sessie is ongeldig of verlopen." });
  }
}

const PRODUCTS = {
  coins_25k: {
    name: "25.000 Coins", priceCents: 199,
    kind: "balance", item: "coins", quantity: 25000
  },
  gems_500: {
    name: "500 Gems", priceCents: 299,
    kind: "balance", item: "gems", quantity: 500
  },
  premium_skin: {
    name: "Premium Skin", priceCents: 399,
    kind: "inventory", item: "skin", quantity: 1
  },
  vip: {
    name: "VIP", priceCents: 599,
    kind: "inventory", item: "vip", quantity: 1
  }
};

// All prices are calculated on the server, never trusted from the browser.
function getCheckpointPriceCents(floor) {
  // €0.50 per requested floor. Floor 10 costs €5.00.
  return floor * 50;
}

async function createMolliePayment({ orderId, description, amountCents }) {
  const response = await fetch("https://api.mollie.com/v2/payments", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.MOLLIE_API_KEY}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      amount: {
        currency: "EUR",
        value: (amountCents / 100).toFixed(2)
      },
      description,
      redirectUrl: `${process.env.FRONTEND_URL}/payment-result.html`,
      webhookUrl: `${process.env.BASE_URL}/api/mollie-webhook`,
      metadata: { orderId }
      // Mollie Checkout displays the payment methods enabled
      // for your Mollie account and available to that customer.
    })
  });

  const payment = await response.json();
  if (!response.ok || !payment._links?.checkout?.href) {
    throw new Error(`Mollie payment creation failed: ${JSON.stringify(payment)}`);
  }
  return payment;
}

async function startOrder({ accountId, productId, floorNumber, amountCents, description }) {
  const orderId = crypto.randomUUID();

  db.prepare(`
    INSERT INTO orders
      (id, account_id, product_id, floor_number, amount_cents, status, created_at)
    VALUES (?, ?, ?, ?, ?, 'pending', ?)
  `).run(
    orderId, accountId, productId, floorNumber ?? null,
    amountCents, new Date().toISOString()
  );

  try {
    const payment = await createMolliePayment({
      orderId, description, amountCents
    });

    db.prepare("UPDATE orders SET mollie_id = ? WHERE id = ?")
      .run(payment.id, orderId);

    return { checkoutUrl: payment._links.checkout.href, orderId };
  } catch (error) {
    db.prepare("UPDATE orders SET status = 'creation_failed' WHERE id = ?")
      .run(orderId);
    throw error;
  }
}

// Buy one of the fixed shop products.
app.post("/api/checkout/product", requireAuth, async (req, res) => {
  try {
    const product = PRODUCTS[req.body?.productId];
    if (!product) {
      return res.status(400).json({ error: "Onbekend product." });
    }

    const result = await startOrder({
      accountId: req.accountId,
      productId: req.body.productId,
      amountCents: product.priceCents,
      description: `ONE LIFE - ${product.name}`
    });
    res.json(result);
  } catch (error) {
    console.error(error);
    res.status(502).json({ error: "Betaling kon niet worden gestart." });
  }
});

// Buy a checkpoint for a specific floor.
// Formula: €0.50 × floor. Example: floor 20 = €10.00.
app.post("/api/checkout/checkpoint", requireAuth, async (req, res) => {
  try {
    const floor = Number(req.body?.floor);

    if (!Number.isSafeInteger(floor) || floor < 1 || floor > 10000) {
      return res.status(400).json({
        error: "Kies een geldig floorcheckpoint tussen 1 en 10000."
      });
    }

    const alreadyOwned = db.prepare(`
      SELECT 1 FROM inventory
      WHERE account_id = ? AND item_type = 'checkpoint' AND item_id = ?
    `).get(req.accountId, String(floor));

    if (alreadyOwned) {
      return res.status(409).json({
        error: `Je bezit het checkpoint van floor ${floor} al.`
      });
    }

    const priceCents = getCheckpointPriceCents(floor);
    const result = await startOrder({
      accountId: req.accountId,
      productId: "floor_checkpoint",
      floorNumber: floor,
      amountCents: priceCents,
      description: `ONE LIFE - Floor ${floor} checkpoint`
    });

    res.json({
      ...result,
      floor,
      price: `€${(priceCents / 100).toFixed(2)}`
    });
  } catch (error) {
    console.error(error);
    res.status(502).json({ error: "Checkpointbetaling kon niet worden gestart." });
  }
});

// Mollie webhook. The webhook is only a notification; we fetch the payment
// directly from Mollie and verify status, amount, currency and order metadata.
app.post("/api/mollie-webhook", express.urlencoded({ extended: false }), async (req, res) => {
  try {
    const paymentId = req.body.id;
    if (!paymentId) return res.sendStatus(400);

    const response = await fetch(
      `https://api.mollie.com/v2/payments/${encodeURIComponent(paymentId)}`,
      { headers: { Authorization: `Bearer ${process.env.MOLLIE_API_KEY}` } }
    );
    const payment = await response.json();
    if (!response.ok) throw new Error("Could not verify payment with Mollie.");

    const orderId = payment.metadata?.orderId;
    const order = db.prepare("SELECT * FROM orders WHERE id = ?").get(orderId);

    if (!order || order.mollie_id !== payment.id) {
      return res.sendStatus(404);
    }

    if (payment.status === "paid") {
      const paidCents = Math.round(Number(payment.amount?.value) * 100);
      if (payment.amount?.currency !== "EUR" ||
          paidCents !== order.amount_cents ||
          payment.metadata?.orderId !== order.id) {
        console.error("Payment mismatch for order", order.id);
        return res.sendStatus(400);
      }
      deliverOrder(order);
    } else if (["canceled", "expired", "failed"].includes(payment.status)) {
      db.prepare(`
        UPDATE orders SET status = ?
        WHERE id = ? AND status = 'pending'
      `).run(payment.status, order.id);
    }

    res.sendStatus(200);
  } catch (error) {
    console.error(error);
    res.sendStatus(500);
  }
});

function deliverOrder(order) {
  const deliver = db.transaction(() => {
    // The unique order_id prevents a duplicate webhook from delivering twice.
    const exists = db.prepare(
      "SELECT order_id FROM purchases WHERE order_id = ?"
    ).get(order.id);
    if (exists) return;

    if (order.product_id === "floor_checkpoint") {
      db.prepare(`
        INSERT INTO inventory (account_id, item_type, item_id, quantity)
        VALUES (?, 'checkpoint', ?, 1)
        ON CONFLICT(account_id, item_type, item_id)
        DO UPDATE SET quantity = 1
      `).run(order.account_id, String(order.floor_number));
    } else {
      const product = PRODUCTS[order.product_id];
      if (!product) throw new Error("Unknown product in paid order.");

      if (product.kind === "balance") {
        db.prepare(`
          INSERT INTO balances (account_id, currency, amount)
          VALUES (?, ?, ?)
          ON CONFLICT(account_id, currency)
          DO UPDATE SET amount = amount + excluded.amount
        `).run(order.account_id, product.item, product.quantity);
      } else {
        db.prepare(`
          INSERT INTO inventory (account_id, item_type, item_id, quantity)
          VALUES (?, ?, ?, ?)
          ON CONFLICT(account_id, item_type, item_id)
          DO UPDATE SET quantity = quantity + excluded.quantity
        `).run(order.account_id, product.item, product.item, product.quantity);
      }
    }

    db.prepare(`
      INSERT INTO purchases (order_id, account_id, product_id, delivered_at)
      VALUES (?, ?, ?, ?)
    `).run(order.id, order.account_id, order.product_id, new Date().toISOString());

    db.prepare("UPDATE orders SET status = 'paid' WHERE id = ?")
      .run(order.id);
  });

  deliver();
}

// Authenticated endpoint for your game to check purchased checkpoints.
// Connect this result to your existing level/floor save system.
app.get("/api/my-checkpoints", requireAuth, (req, res) => {
  const rows = db.prepare(`
    SELECT item_id AS floor
    FROM inventory
    WHERE account_id = ? AND item_type = 'checkpoint'
    ORDER BY CAST(item_id AS INTEGER)
  `).all(req.accountId);

  res.json({ checkpoints: rows.map(row => Number(row.floor)) });
});


// PLAYER SAVES. Usernames are identifiers, not secure accounts; add real login
// before using this for valuable or paid player inventories.
function cleanUsername(value) {
  const name = String(value || '').trim();
  if (!/^[A-Za-z0-9_ -]{3,20}$/.test(name)) return null;
  return name;
}

app.get('/api/saves/:username', (req, res) => {
  const username = cleanUsername(req.params.username);
  if (!username) return res.status(400).json({ error: 'Ongeldige gebruikersnaam.' });
  const row = db.prepare('SELECT save_json, updated_at FROM player_saves WHERE username = ? COLLATE NOCASE').get(username);
  if (!row) return res.json({ save: null });
  try { return res.json({ save: JSON.parse(row.save_json), updatedAt: row.updated_at }); }
  catch { return res.status(500).json({ error: 'Savebestand is beschadigd.' }); }
});

app.put('/api/saves/:username', (req, res) => {
  const username = cleanUsername(req.params.username);
  const save = req.body?.save;
  if (!username) return res.status(400).json({ error: 'Ongeldige gebruikersnaam.' });
  if (!save || typeof save !== 'object' || Array.isArray(save)) return res.status(400).json({ error: 'Ongeldig savebestand.' });
  const json = JSON.stringify({ ...save, globalPlayerName: username });
  if (json.length > 500000) return res.status(413).json({ error: 'Savebestand is te groot.' });
  const now = new Date().toISOString();
  db.prepare(`INSERT INTO player_saves (username, save_json, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(username) DO UPDATE SET save_json = excluded.save_json, updated_at = excluded.updated_at`).run(username, json, now);
  res.json({ ok: true, updatedAt: now });
});

function requireAdmin(req, res, next) {
  const configuredKey = process.env.ADMIN_KEY;
  if (!configuredKey) return res.status(503).json({ error: 'ADMIN_KEY is niet ingesteld op de backend.' });
  if (!req.headers['x-admin-key'] || req.headers['x-admin-key'] !== configuredKey) return res.status(401).json({ error: 'Geen toegang.' });
  next();
}

app.get('/api/admin/saves', requireAdmin, (req, res) => {
  const players = db.prepare('SELECT username, updated_at FROM player_saves ORDER BY username COLLATE NOCASE').all();
  res.json({ players });
});

app.get('/api/admin/saves/:username', requireAdmin, (req, res) => {
  const username = cleanUsername(req.params.username);
  if (!username) return res.status(400).json({ error: 'Ongeldige gebruikersnaam.' });
  const row = db.prepare('SELECT save_json, updated_at FROM player_saves WHERE username = ? COLLATE NOCASE').get(username);
  if (!row) return res.status(404).json({ error: 'Speler niet gevonden.' });
  res.json({ username, save: JSON.parse(row.save_json), updatedAt: row.updated_at });
});

app.put('/api/admin/saves/:username', requireAdmin, (req, res) => {
  const username = cleanUsername(req.params.username);
  const save = req.body?.save;
  if (!username || !save || typeof save !== 'object' || Array.isArray(save)) return res.status(400).json({ error: 'Ongeldige gebruikersnaam of save.' });
  const json = JSON.stringify({ ...save, globalPlayerName: username });
  if (json.length > 500000) return res.status(413).json({ error: 'Savebestand is te groot.' });
  const now = new Date().toISOString();
  db.prepare(`INSERT INTO player_saves (username, save_json, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(username) DO UPDATE SET save_json = excluded.save_json, updated_at = excluded.updated_at`).run(username, json, now);
  res.json({ ok: true, updatedAt: now });
});

// Simple status endpoint for deployment checks.
app.get("/health", (_req, res) => res.json({ ok: true }));

app.listen(PORT, () => {
  console.log(`ONE LIFE payment backend listening on port ${PORT}`);
});
