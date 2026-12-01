"use strict";

/**
 * اختبار نسخة الأندرويد: موبايلين أوفلاين بيضيفوا عملاء في نفس الوقت، وبعدين بيزامنوا
 * بنفس دالة الدمج اللي بيستخدمها التطبيق مع جوجل درايف.
 *
 * التشغيل:
 *   node --test android-addition/tests
 */

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function loadDb(cryptoImpl = globalThis.crypto) {
  const code = fs.readFileSync(path.join(__dirname, "..", "www", "db.js"), "utf8");
  const sandbox = { window: {}, crypto: cryptoImpl, Uint32Array, console };
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox);
  return sandbox.window.AlMostafaDB;
}

const DB = loadDb();

function syncedStart() {
  return {
    customers: [
      {
        id: 1, name: "عميل قديم", phone: "01000000001", notes: "", createdAt: "2026-11-01",
        updatedAt: "2026-11-01T10:00:00Z", measurements: { chest: "104" },
        transactions: [{ id: 2, date: "2026-11-01", item: "بدلة", fabric: "صوف", meters: "3.2", total: 6000, paid: 2000, note: "" }],
      },
    ],
    seq: 3,
    syncMeta: { updatedAt: "2026-11-01T10:00:00Z", deletedCustomers: {}, deletedTransactions: {} },
  };
}

/** نفس اللي بيعمله التطبيق لما تضيف عميل ومعاملة. */
function addCustomerWithOrder(db, name, total, lane) {
  const ts = new Date().toISOString();
  const cid = DB.newRecordId(db, Date.now(), lane);
  db.customers.push({
    id: cid, name, phone: "", notes: "", createdAt: ts.slice(0, 10), updatedAt: ts,
    measurements: {}, transactions: [{ id: DB.newRecordId(db, Date.now(), lane), date: ts.slice(0, 10), item: "بدلة", fabric: "", meters: "3", total, paid: 0, note: "", updatedAt: ts }],
  });
}

function driveSync(drive, local) {
  if (!drive.file) {
    drive.file = JSON.parse(JSON.stringify(local));
    return local;
  }
  const merged = DB.mergeDatabases(local, DB.validateAndNormalizeData(drive.file));
  drive.file = JSON.parse(JSON.stringify(merged));
  return merged;
}

test("two offline phones add customers at the same time, then sync", () => {
  let a = DB.validateAndNormalizeData(syncedStart());
  let b = DB.validateAndNormalizeData(syncedStart());
  const drive = { file: null };
  a = driveSync(drive, a);
  b = driveSync(drive, b);

  for (let i = 0; i < 50; i++) {
    addCustomerWithOrder(a, `موبايل أ ${i}`, 1000 + i, 123);
    addCustomerWithOrder(b, `موبايل ب ${i}`, 2000 + i, 456);
  }

  a = driveSync(drive, a);
  b = driveSync(drive, b);
  a = driveSync(drive, a);

  assert.equal(a.customers.length, 101);
  assert.equal(b.customers.length, 101);
  const names = (d) => JSON.parse(JSON.stringify(d.customers.map((c) => c.name).sort()));
  assert.deepEqual(names(a), names(b));
  const ids = a.customers.flatMap((c) => [c.id, ...c.transactions.map((t) => t.id)]);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.every((id) => Number.isSafeInteger(id) && id > 0));
  assert.ok(ids.includes(1));
});

test("same millisecond on both phones still gives different numbers, even in a burst", () => {
  const now = Date.UTC(2026, 11, 1, 12, 0, 0);
  const a = { seq: 3 };
  const b = { seq: 3 };
  const ids = [];
  for (let i = 0; i < 50; i++) {
    ids.push(DB.newRecordId(a, now, 111));
    ids.push(DB.newRecordId(b, now, 222));
  }
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(ids[0], now * 1000 + 111);
  assert.equal(ids[1], now * 1000 + 222);
});

test("each app start picks its own lane", () => {
  const fakeCrypto = (n) => ({ getRandomValues: (buf) => { buf[0] = n; return buf; } });
  const now = Date.UTC(2026, 11, 1, 12, 0, 0);
  assert.equal(loadDb(fakeCrypto(111)).newRecordId({ seq: 3 }, now), now * 1000 + 111);
  assert.equal(loadDb(fakeCrypto(2222)).newRecordId({ seq: 3 }, now), now * 1000 + 222);
});

test("numbers keep increasing on one phone and stay safe for JavaScript", () => {
  const db = { seq: 3 };
  const ids = Array.from({ length: 500 }, () => DB.newRecordId(db, Date.UTC(2026, 11, 1), 5));
  assert.deepEqual(ids, [...ids].sort((x, y) => x - y));
  assert.ok(ids.every((id) => id % 1000 === 5));
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(Number.isSafeInteger(DB.newRecordId(db, Date.UTC(2250, 0, 1))));
});

test("a phone and the Windows app merge without losing anyone", () => {
  const phone = DB.validateAndNormalizeData(syncedStart());
  addCustomerWithOrder(phone, "عميل من الموبايل", 3000, 321);
  const windows = syncedStart();
  // number made by the Windows app (same formula, its own clock and random part)
  const winId = Date.now() * 1000 + 777;
  windows.customers.push({
    id: winId, name: "عميل من الويندوز", phone: "", notes: "", createdAt: "2026-12-01",
    updatedAt: new Date().toISOString(), measurements: {}, transactions: [],
  });
  windows.seq = winId + 1;
  const merged = DB.mergeDatabases(phone, DB.validateAndNormalizeData(windows));
  assert.deepEqual(JSON.parse(JSON.stringify(merged.customers.map((c) => c.name).sort())), ["عميل قديم", "عميل من الموبايل", "عميل من الويندوز"].sort());
});
