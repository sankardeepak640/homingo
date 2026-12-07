const express = require("express");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const app = express();
const PORT = process.env.PORT || 3000;
const DATA_DIR = path.join(__dirname, "data");
const DB_FILE = path.join(DATA_DIR, "db.json");

app.use(express.json({ limit: "2mb" }));
app.use(express.static(path.join(__dirname, "public")));

const defaultDb = {
  consumers: [],
  readings: [],
  bills: [],
  audit: [],
  tariff: {
    currency: "INR",
    slabs: [
      { upTo: 100, rate: 1.5 },
      { upTo: 200, rate: 2.5 },
      { upTo: 400, rate: 4.0 },
      { upTo: null, rate: 6.0 }
    ],
    fixedCharge: 40,
    note: "Illustrative demo rates only — not official government tariff data."
  }
};

function ensureDb() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(DB_FILE)) {
    fs.writeFileSync(DB_FILE, JSON.stringify(defaultDb, null, 2));
  }
}
function readDb() {
  ensureDb();
  try {
    return { ...structuredClone(defaultDb), ...JSON.parse(fs.readFileSync(DB_FILE, "utf8")) };
  } catch {
    throw new Error("Database file could not be read. Check data/db.json.");
  }
}
function writeDb(db) {
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
}
function audit(db, action, details) {
  db.audit.unshift({
    id: crypto.randomUUID(),
    action,
    details,
    timestamp: new Date().toISOString()
  });
  db.audit = db.audit.slice(0, 500);
}
function cleanText(value, max = 120) {
  return String(value ?? "").trim().slice(0, max);
}
function validDate(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(value || ""));
}
function calculateEnergyCharge(units, slabs) {
  let remaining = units;
  let lower = 0;
  let total = 0;
  for (const slab of slabs) {
    if (remaining <= 0) break;
    const upper = slab.upTo == null ? Infinity : Number(slab.upTo);
    const capacity = upper === Infinity ? remaining : Math.max(0, upper - lower);
    const used = Math.min(remaining, capacity);
    total += used * Number(slab.rate);
    remaining -= used;
    lower = upper;
  }
  if (remaining > 0) throw new Error("Tariff slabs do not cover the entered consumption.");
  return Number(total.toFixed(2));
}
function parseCsvLine(line) {
  const result = [];
  let value = "", quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"' && line[i + 1] === '"' && quoted) { value += '"'; i++; }
    else if (ch === '"') quoted = !quoted;
    else if (ch === "," && !quoted) { result.push(value.trim()); value = ""; }
    else value += ch;
  }
  result.push(value.trim());
  return result;
}
function parseCsv(text) {
  const lines = String(text || "").replace(/^\uFEFF/, "").split(/\r?\n/).filter(l => l.trim());
  if (lines.length < 2) throw new Error("CSV must contain a header and at least one data row.");
  const headers = parseCsvLine(lines[0]).map(h => h.trim());
  return lines.slice(1).map(line => {
    const values = parseCsvLine(line);
    return Object.fromEntries(headers.map((h, i) => [h, values[i] ?? ""]));
  });
}
function routeError(res, error, status = 400) {
  res.status(status).json({ success: false, message: error.message || "Request failed." });
}

app.get("/api/health", (_req, res) => res.json({ success: true, app: "ShareEnergy.Co", mode: "prototype" }));

app.get("/api/dashboard", (_req, res) => {
  const db = readDb();
  const paid = db.bills.filter(b => b.status === "PAID").reduce((s, b) => s + b.total, 0);
  const pending = db.bills.filter(b => b.status === "PENDING").reduce((s, b) => s + b.total, 0);
  res.json({
    success: true,
    stats: {
      consumers: db.consumers.length,
      readings: db.readings.length,
      bills: db.bills.length,
      pendingBills: db.bills.filter(b => b.status === "PENDING").length,
      paidAmount: Number(paid.toFixed(2)),
      pendingAmount: Number(pending.toFixed(2))
    },
    recentBills: db.bills.slice(0, 6)
  });
});

app.get("/api/consumers", (req, res) => {
  const db = readDb();
  const q = cleanText(req.query.q, 100).toLowerCase();
  const items = db.consumers.filter(c =>
    !q || [c.consumerId, c.name, c.address, c.category].some(v => String(v).toLowerCase().includes(q))
  );
  res.json({ success: true, consumers: items });
});

app.post("/api/consumers", (req, res) => {
  try {
    const db = readDb();
    const consumerId = cleanText(req.body.consumerId, 30).toUpperCase();
    const name = cleanText(req.body.name, 100);
    const address = cleanText(req.body.address, 180);
    const category = cleanText(req.body.category || "DOMESTIC", 30).toUpperCase();
    const mobile = cleanText(req.body.mobile, 20);
    if (!consumerId || !name || !address) throw new Error("Consumer ID, name and address are required.");
    if (db.consumers.some(c => c.consumerId === consumerId)) throw new Error("That consumer ID already exists.");
    const consumer = { consumerId, name, address, category, mobile, createdAt: new Date().toISOString() };
    db.consumers.unshift(consumer);
    audit(db, "CONSUMER_ADDED", `Consumer ${consumerId} added`);
    writeDb(db);
    res.json({ success: true, consumer });
  } catch (e) { routeError(res, e); }
});

app.post("/api/import/consumers", (req, res) => {
  try {
    const db = readDb();
    const rows = parseCsv(req.body.csv);
    let added = 0, skipped = 0;
    for (const row of rows) {
      const consumerId = cleanText(row.consumerId, 30).toUpperCase();
      const name = cleanText(row.name, 100);
      const address = cleanText(row.address, 180);
      if (!consumerId || !name || !address || db.consumers.some(c => c.consumerId === consumerId)) { skipped++; continue; }
      db.consumers.unshift({
        consumerId, name, address,
        category: cleanText(row.category || "DOMESTIC", 30).toUpperCase(),
        mobile: cleanText(row.mobile, 20),
        createdAt: new Date().toISOString()
      });
      added++;
    }
    audit(db, "CONSUMER_CSV_IMPORTED", `${added} consumers imported; ${skipped} skipped`);
    writeDb(db);
    res.json({ success: true, added, skipped });
  } catch (e) { routeError(res, e); }
});

app.get("/api/readings", (_req, res) => {
  const db = readDb();
  res.json({ success: true, readings: db.readings });
});

app.post("/api/readings", (req, res) => {
  try {
    const db = readDb();
    const consumerId = cleanText(req.body.consumerId, 30).toUpperCase();
    const readingDate = cleanText(req.body.readingDate, 10);
    const previousReading = Number(req.body.previousReading);
    const currentReading = Number(req.body.currentReading);
    if (!db.consumers.some(c => c.consumerId === consumerId)) throw new Error("Consumer ID not found. Add the consumer first.");
    if (!validDate(readingDate)) throw new Error("Reading date must use YYYY-MM-DD.");
    if (!Number.isFinite(previousReading) || !Number.isFinite(currentReading) || previousReading < 0 || currentReading < previousReading) {
      throw new Error("Readings must be valid non-negative numbers, and current reading cannot be lower than previous reading.");
    }
    if (db.readings.some(r => r.consumerId === consumerId && r.readingDate === readingDate)) {
      throw new Error("A reading for this consumer and date already exists.");
    }
    const reading = {
      id: crypto.randomUUID(), consumerId, readingDate,
      previousReading, currentReading,
      units: Number((currentReading - previousReading).toFixed(2)),
      createdAt: new Date().toISOString()
    };
    db.readings.unshift(reading);
    audit(db, "METER_READING_ADDED", `${consumerId}: ${reading.units} units on ${readingDate}`);
    writeDb(db);
    res.json({ success: true, reading });
  } catch (e) { routeError(res, e); }
});

app.post("/api/import/readings", (req, res) => {
  try {
    const db = readDb();
    const rows = parseCsv(req.body.csv);
    let added = 0, skipped = 0;
    for (const row of rows) {
      const consumerId = cleanText(row.consumerId, 30).toUpperCase();
      const readingDate = cleanText(row.readingDate, 10);
      const previousReading = Number(row.previousReading);
      const currentReading = Number(row.currentReading);
      const valid = db.consumers.some(c => c.consumerId === consumerId) &&
        validDate(readingDate) && Number.isFinite(previousReading) &&
        Number.isFinite(currentReading) && previousReading >= 0 && currentReading >= previousReading &&
        !db.readings.some(r => r.consumerId === consumerId && r.readingDate === readingDate);
      if (!valid) { skipped++; continue; }
      db.readings.unshift({
        id: crypto.randomUUID(), consumerId, readingDate, previousReading, currentReading,
        units: Number((currentReading - previousReading).toFixed(2)),
        createdAt: new Date().toISOString()
      });
      added++;
    }
    audit(db, "READING_CSV_IMPORTED", `${added} readings imported; ${skipped} skipped`);
    writeDb(db);
    res.json({ success: true, added, skipped });
  } catch (e) { routeError(res, e); }
});

app.get("/api/tariff", (_req, res) => res.json({ success: true, tariff: readDb().tariff }));

app.put("/api/tariff", (req, res) => {
  try {
    const db = readDb();
    const slabs = req.body.slabs;
    const fixedCharge = Number(req.body.fixedCharge);
    if (!Array.isArray(slabs) || !slabs.length || !Number.isFinite(fixedCharge) || fixedCharge < 0) {
      throw new Error("Provide valid tariff slabs and a non-negative fixed charge.");
    }
    let previous = 0;
    for (let i = 0; i < slabs.length; i++) {
      const upTo = slabs[i].upTo == null || slabs[i].upTo === "" ? null : Number(slabs[i].upTo);
      const rate = Number(slabs[i].rate);
      if (!Number.isFinite(rate) || rate < 0 || (upTo !== null && (!Number.isFinite(upTo) || upTo <= previous))) {
        throw new Error("Tariff slab limits must increase and rates must be non-negative.");
      }
      slabs[i] = { upTo, rate };
      if (upTo !== null) previous = upTo;
      if (upTo === null && i !== slabs.length - 1) throw new Error("The unlimited slab must be last.");
    }
    if (slabs[slabs.length - 1].upTo !== null) throw new Error("The final slab must have an empty limit (unlimited).");
    db.tariff = { currency: "INR", slabs, fixedCharge, note: "User-configured prototype tariff. Verify official rules before use." };
    audit(db, "TARIFF_UPDATED", "Prototype tariff settings updated");
    writeDb(db);
    res.json({ success: true, tariff: db.tariff });
  } catch (e) { routeError(res, e); }
});

app.post("/api/bills/generate", (req, res) => {
  try {
    const db = readDb();
    const readingId = cleanText(req.body.readingId, 80);
    const reading = db.readings.find(r => r.id === readingId);
    if (!reading) throw new Error("Meter reading not found.");
    if (db.bills.some(b => b.readingId === readingId)) throw new Error("A bill has already been generated for this reading.");
    const consumer = db.consumers.find(c => c.consumerId === reading.consumerId);
    const energyCharge = calculateEnergyCharge(reading.units, db.tariff.slabs);
    const total = Number((energyCharge + Number(db.tariff.fixedCharge)).toFixed(2));
    const bill = {
      billId: "SE-" + Date.now().toString().slice(-8) + "-" + crypto.randomBytes(2).toString("hex").toUpperCase(),
      readingId, consumerId: consumer.consumerId, consumerName: consumer.name,
      address: consumer.address, category: consumer.category,
      readingDate: reading.readingDate, previousReading: reading.previousReading,
      currentReading: reading.currentReading, units: reading.units,
      energyCharge, fixedCharge: Number(db.tariff.fixedCharge), total,
      status: "PENDING", generatedAt: new Date().toISOString()
    };
    db.bills.unshift(bill);
    audit(db, "BILL_GENERATED", `${bill.billId} generated for ${consumer.consumerId}`);
    writeDb(db);
    res.json({ success: true, bill });
  } catch (e) { routeError(res, e); }
});

app.get("/api/bills", (_req, res) => {
  const db = readDb();
  res.json({ success: true, bills: db.bills });
});

app.patch("/api/bills/:billId/pay", (req, res) => {
  try {
    const db = readDb();
    const bill = db.bills.find(b => b.billId === req.params.billId);
    if (!bill) throw new Error("Bill not found.", 404);
    if (bill.status === "PAID") throw new Error("This bill is already marked as paid.");
    bill.status = "PAID";
    bill.paidAt = new Date().toISOString();
    bill.paymentNote = "Demo status only — no money was collected.";
    audit(db, "DEMO_PAYMENT_MARKED", `${bill.billId} marked paid in prototype`);
    writeDb(db);
    res.json({ success: true, bill });
  } catch (e) { routeError(res, e, e.status || 400); }
});

app.get("/api/audit", (_req, res) => res.json({ success: true, audit: readDb().audit }));

app.get("/api/export/:kind", (req, res) => {
  const db = readDb();
  const kind = req.params.kind;
  const rows = kind === "consumers" ? db.consumers : kind === "bills" ? db.bills : null;
  if (!rows) return res.status(404).send("Unknown export type.");
  if (!rows.length) return res.status(404).send("No records to export.");
  const headers = Object.keys(rows[0]);
  const quote = v => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const csv = [headers.map(quote).join(","), ...rows.map(r => headers.map(h => quote(r[h])).join(","))].join("\n");
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${kind}.csv"`);
  res.send("\uFEFF" + csv);
});

app.get("/api/integration/status", (_req, res) => {
  res.json({
    success: true,
    connected: false,
    provider: "Not configured",
    message: "No government system is connected. Add an authorised API adapter after obtaining official documentation and credentials."
  });
});

app.get("*", (_req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));

app.listen(PORT, () => {
  ensureDb();
  console.log(`ShareEnergy.Co running at http://localhost:${PORT}`);
});
