"use strict";

/**
 * مراجعة شاملة آلية لكل مميزات تطبيق العملاء والموبايل:
 * ١. تحميل كل ملفات الجافاسكريبت معاً في نفس البيئة بدون أي تعارض متغيرات.
 * ٢. حساب العربون على العملية كلها (مثال ٧ بدل بـ ١٨ ألف وعربون ٨ آلاف -> المتبقي ١٠ آلاف بدون سالب) وتسجيلها كعملية واحدة.
 * ٣. تجميع العمليات القديمة في عملية واحدة وعرض تفاصيل القطع.
 * ٤. قائمة الأقمشة الفخمة (الاسم + المتبقي بالمتر فقط بدون أي أكواد).
 * ٥. مزامنة الرسائل مع السيستم: تعديل المدفوع، تم التسليم، بيع القماش وإلغاؤه، المصروفات وإلغاؤها.
 * ٦. حفظ تفاصيل الترزية والمنتجات المخصصة ودمجها عبر جوجل درايف بدون فقدان حالة التسليم.
 */

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const WWW_DIR = path.join(__dirname, "..", "www");

function makeDomStub() {
  const makeEl = (tag = "div") => {
    const classes = new Set();
    const attrs = new Map();
    const el = {
      tagName: String(tag).toUpperCase(),
      id: "",
      value: "",
      checked: false,
      disabled: false,
      innerHTML: "",
      textContent: "",
      style: {},
      dataset: {},
      children: [],
      classList: {
        add: (...xs) => xs.forEach((x) => classes.add(x)),
        remove: (...xs) => xs.forEach((x) => classes.delete(x)),
        toggle: (x, force) => {
          const on = force === undefined ? !classes.has(x) : !!force;
          if (on) classes.add(x);
          else classes.delete(x);
          return on;
        },
        contains: (x) => classes.has(x),
      },
      setAttribute: (k, v) => attrs.set(k, String(v)),
      getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
      removeAttribute: (k) => attrs.delete(k),
      addEventListener: () => {},
      removeEventListener: () => {},
      appendChild: (child) => {
        el.children.push(child);
        return child;
      },
      remove: () => {},
      focus: () => {},
      blur: () => {},
      select: () => {},
      closest: () => null,
      querySelector: () => makeEl(),
      querySelectorAll: () => [],
    };
    return el;
  };

  const byId = new Map();
  const document = {
    activeElement: null,
    body: makeEl("body"),
    documentElement: makeEl("html"),
    createElement: (tag) => makeEl(tag),
    getElementById: (id) => {
      if (!byId.has(id)) {
        const el = makeEl("div");
        el.id = id;
        byId.set(id, el);
      }
      return byId.get(id);
    },
    querySelector: () => makeEl(),
    querySelectorAll: () => [],
    addEventListener: () => {},
  };
  return { document, makeEl };
}

function loadAllAndroidScripts() {
  const html = fs.readFileSync(path.join(WWW_DIR, "index.html"), "utf8");
  const scripts = [...html.matchAll(/<script\s+src="([^"]+)"/g)]
    .map((m) => m[1].replace(/^\.\//, ""))
    .filter((src) => !/^https?:/i.test(src) && src !== "config.js" && src !== "capacitor.js");

  const { document } = makeDomStub();
  const storage = new Map();
  const localStorage = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: (k) => storage.delete(k),
  };

  const sandbox = {
    console,
    crypto: globalThis.crypto,
    Uint32Array,
    Date,
    Math,
    JSON,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Map,
    Set,
    RegExp,
    Error,
    Promise,
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
    requestAnimationFrame: (fn) => fn(),
    localStorage,
    navigator: { onLine: true },
    location: { reload: () => {} },
    document,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);

  for (const rel of scripts) {
    const code = fs.readFileSync(path.join(WWW_DIR, rel), "utf8");
    vm.runInContext(code, sandbox, { filename: rel });
  }
  return { sandbox, scripts };
}

test("1. all Android scripts load together in one shared context with zero syntax or const collisions", () => {
  const { sandbox, scripts } = loadAllAndroidScripts();
  assert.ok(scripts.length >= 8, "expected all core scripts from index.html");
  assert.ok(sandbox.AlMostafaDB);
  assert.ok(sandbox.AlMostafaPicker);
  assert.ok(sandbox.AlMostafaForms);
  assert.ok(sandbox.AlMostafaSales);
  assert.ok(sandbox.AlMostafaExpenses);
  assert.ok(sandbox.AlMostafaCloud);
  assert.equal(typeof sandbox.__almostafaHandleBack, "function");
});

test("2. 7-suit order for 18,000 EGP with 8,000 EGP deposit becomes ONE operation with 10,000 balance (never negative)", () => {
  const { sandbox } = loadAllAndroidScripts();
  const items = [
    { itemType: "بدلة", fabricSource: "STORE", fabricId: 1, fabricName: "صوف إنجليزي", meters: "3.5", price: 2600, tailorFee: 650, notes: "" },
    { itemType: "بدلة", fabricSource: "STORE", fabricId: 1, fabricName: "صوف إنجليزي", meters: "3.5", price: 2600, tailorFee: 650, notes: "" },
    { itemType: "بدلة", fabricSource: "STORE", fabricId: 1, fabricName: "صوف إنجليزي", meters: "3.5", price: 2600, tailorFee: 650, notes: "" },
    { itemType: "بدلة", fabricSource: "STORE", fabricId: 1, fabricName: "صوف إنجليزي", meters: "3.5", price: 2600, tailorFee: 650, notes: "" },
    { itemType: "بدلة", fabricSource: "STORE", fabricId: 1, fabricName: "صوف إنجليزي", meters: "3.5", price: 2600, tailorFee: 650, notes: "" },
    { itemType: "بدلة", fabricSource: "STORE", fabricId: 1, fabricName: "صوف إنجليزي", meters: "3.5", price: 2500, tailorFee: 650, notes: "" },
    { itemType: "بدلة", fabricSource: "STORE", fabricId: 1, fabricName: "صوف إنجليزي", meters: "3.5", price: 2500, tailorFee: 650, notes: "" },
  ];
  const tx = sandbox.AlMostafaForms.orderToTransaction(
    { orderDate: "2026-12-10", dueDate: "2026-12-20", deposit: 8000, notes: "طلب 7 بدل", items },
    "11111111-2222-3333-4444-555555555555"
  );
  assert.equal(tx.total, 18000);
  assert.equal(tx.paid, 8000);
  assert.equal(tx.items.length, 7);
  const groupedNew = vm.runInContext(`groupCustomerOperations(${JSON.stringify([{ id: 1, ...tx }])})`, sandbox);
  assert.equal(groupedNew.length, 1);
  assert.equal(groupedNew[0].balance, 10000);

  // Legacy data where 8,000 deposit had been put on the last 2,500 suit (old negative bug) is healed automatically when grouped!
  const legacyCustomer = {
    id: 1,
    name: "عميل قديم",
    transactions: [
      { id: 101, visitId: "v-old-7", date: "2026-11-15", item: "بدلة", total: 15500, paid: 0 },
      { id: 102, visitId: "v-old-7", date: "2026-11-15", item: "بدلة", total: 2500, paid: 8000 },
    ],
  };
  const ops = vm.runInContext(`groupCustomerOperations(${JSON.stringify(legacyCustomer.transactions)})`, sandbox);
  assert.equal(ops.length, 1);
  assert.equal(ops[0].total, 18000);
  assert.equal(ops[0].paid, 8000);
  assert.equal(ops[0].balance, 10000);
  assert.equal(ops[0].items.length, 2);
});

test("3. luxury fabric picker displays ONLY fabric name + remaining meters with ZERO SKU codes", () => {
  const { sandbox } = loadAllAndroidScripts();
  const P = sandbox.AlMostafaPicker;
  const plain = (x) => JSON.parse(JSON.stringify(x));
  assert.deepEqual(plain(P.fabricBadge({ available: 24.5 })), { text: "متبقي 24.5 متر", tone: "ok" });
  assert.deepEqual(plain(P.fabricBadge({ available: 4 })), { text: "متبقي 4 متر", tone: "low" });
  assert.deepEqual(plain(P.fabricBadge({ available: 0 })), { text: "نفد", tone: "out" });

  const trigHtml = P.renderFabricTriggerHtml({ id: 9, sku: "SEC-SKU-999", name: "كشمير إيطالي", available: 12.5 });
  assert.ok(trigHtml.includes("كشمير إيطالي"));
  assert.ok(trigHtml.includes("متبقي 12.5 متر"));
  assert.ok(!trigHtml.includes("SEC-SKU-999"), "SKU code must never appear in picker trigger");
});

test("4. cloudsync queues order.create, order.setPaid, order.deliver, sale.create/reverse, and expense.create/reverse accurately", async () => {
  const { sandbox } = loadAllAndroidScripts();
  let savedState = {};
  const cloud = sandbox.AlMostafaCloud.create({
    kind: "android",
    loadState: () => savedState,
    saveState: (s) => {
      savedState = JSON.parse(JSON.stringify(s));
    },
    getCustomers: () => [],
    mergeSystemCustomers: async () => {},
    runSql: async () => [],
  });
  await cloud.start(false);

  const cust = { id: 501, name: "أحمد محمود", phone: "01099887766", measurements: { chest: "108" } };
  const visitId = cloud.newId();
  cloud.queueOrder(
    cust,
    {
      orderDate: "2026-12-10",
      dueDate: "2026-12-18",
      deposit: 1500,
      notes: "تجربة",
      items: [{ itemType: "بدلة", fabricSource: "STORE", fabricId: 3, fabricName: "صوف", meters: 3.5, price: 4500, tailorFee: 650 }],
    },
    visitId
  );
  cloud.queueSetPaid(visitId, 2500, "2026-12-10");
  cloud.queueOrderDeliver({ visitId, customer: cust, date: "2026-12-11" });
  const saleMsgId = cloud.queueSale({
    date: "2026-12-10",
    customerName: "عميل قماش",
    lines: [{ fabricId: 3, meters: 2.5, unitPrice: 350 }],
  });
  cloud.queueSaleReverse({ saleId: 12, saleMsgId, date: "2026-12-10", reason: "مرتجع" });
  cloud.queueExpenseCategory("إكراميات");
  const expMsgId = cloud.queueExpense({ categoryName: "إكراميات", name: "شحن", amount: 120, date: "2026-12-10" });
  cloud.queueExpenseReverse({ expenseId: 8, expenseMsgId: expMsgId, date: "2026-12-10", reason: "تصحيح" });

  const kinds = savedState.outbox.map((m) => m.kind);
  assert.deepEqual(kinds, [
    "order.create",
    "order.setPaid",
    "order.deliver",
    "sale.create",
    "sale.reverse",
    "expense.category.save",
    "expense.create",
    "expense.reverse",
  ]);
  assert.equal(savedState.outbox[2].payload.orderMsgId, visitId);
  assert.equal(savedState.outbox[1].payload.paid, 2500);
});

test("5. Google Drive two-way merge preserves tailoring fee settings and delivered/paid timestamps", () => {
  const { sandbox } = loadAllAndroidScripts();
  const DB = sandbox.AlMostafaDB;

  const phoneA = DB.validateAndNormalizeData({
    seq: 21,
    customers: [
      {
        id: 10,
        name: "محمود جلال",
        phone: "01011112222",
        createdAt: "2026-12-01",
        updatedAt: "2026-12-10T10:00:00Z",
        measurements: { chest: "102" },
        transactions: [{ id: 20, visitId: "v-20", date: "2026-12-01", item: "بدلة", total: 5000, paid: 2000, updatedAt: "2026-12-01T10:00:00Z" }],
      },
    ],
    settings: {
      updatedAt: "2026-12-10T12:00:00Z",
      tailoringProducts: [
        { name: "بدلة", fee: 700 },
        { name: "بنطلون", fee: 150 },
        { name: "صديري", fee: 250 },
      ],
    },
    syncMeta: { updatedAt: "2026-12-10T12:00:00Z", deletedCustomers: {}, deletedTransactions: {} },
  });

  const phoneB = JSON.parse(JSON.stringify(phoneA));
  phoneB.settings.updatedAt = "2026-12-09T08:00:00Z";
  phoneB.settings.tailoringProducts = [{ name: "بدلة", fee: 650 }];

  // Phone B marks customer 10 delivered at 14:00Z (paid = 5000, updatedAt bumped)
  phoneB.customers[0].transactions[0].paid = 5000;
  phoneB.customers[0].transactions[0].updatedAt = "2026-12-10T14:00:00Z";
  phoneB.customers[0].updatedAt = "2026-12-10T14:00:00Z";

  const merged = DB.mergeDatabases(phoneA, phoneB);
  assert.equal(merged.customers[0].transactions[0].paid, 5000, "delivered payment wins across Drive merge");
  assert.equal(merged.settings.tailoringProducts.length, 3, "newer tailor fee settings win across Drive merge");
  assert.equal(merged.settings.tailoringProducts[0].fee, 700);
});

test("6. mobile-created customer + measurements + order T-000039 stays intact after bidirectional push/pull sync (no duplicates)", async () => {
  const { sandbox } = loadAllAndroidScripts();
  const Cloud = sandbox.AlMostafaCloud;
  const Forms = sandbox.AlMostafaForms;
  const DB = sandbox.AlMostafaDB;

  let savedState = null;
  const localAppId = 1765497600000123;
  const visitId = "11111111-2222-4333-8444-555555555555";
  const order = {
    orderDate: "2026-12-12",
    dueDate: "2026-12-12",
    notes: "",
    deposit: 525,
    items: [{ itemType: "بدلة", fabricSource: "CUSTOMER", fabricId: null, fabricName: "", meters: "3", price: 525, tailorFee: 525, notes: "" }],
  };
  const tx = { id: 1765497600000124, ...Forms.orderToTransaction(order, visitId) };
  const customers = [
    {
      id: localAppId,
      name: "محمود تجربة",
      phone: "",
      notes: "",
      measurements: { chest: "104", waist: "92" },
      transactions: [tx],
    },
    // Simulate a stray duplicate customer previously pulled with synthetic ID and empty transactions
    {
      id: Cloud.SYS_ID_BASE + 99,
      sysId: 99,
      sysUid: "aaaa-bbbb-cccc",
      name: "محمود تجربة",
      phone: "",
      notes: "",
      measurements: {},
      transactions: [],
    },
  ];

  const cloud = Cloud.create({
    device: "الموبايل",
    isConfigured: async () => true,
    loadState: async () => savedState,
    saveState: async (st) => {
      savedState = JSON.parse(JSON.stringify(st));
    },
    getCustomers: () => customers,
    upsertCustomers: async (list) => {
      for (const raw of list) {
        let target = customers.find((c) => c.id === raw.id);
        if (!target) {
          target = { id: raw.id, transactions: [], measurements: {} };
          customers.push(target);
        }
        Object.assign(target, raw);
      }
    },
    removeCustomers: async (ids) => {
      const gone = new Set(ids);
      for (let i = customers.length - 1; i >= 0; i--) {
        if (gone.has(customers[i].id)) customers.splice(i, 1);
      }
    },
    run: async (reqs) =>
      reqs.map((r) => {
        if (r.name === "ping") return [{ ok: 1, schema_version: 13 }];
        if (r.name === "send") return [{ msg_id: r.params.msgId, state: "NEW" }];
        if (r.name === "results") return [];
        if (r.name === "orders") return [];
        if (r.name === "customers") {
          // Server returns app_id as a string (testing type coercion) and empty measurements
          return [
            {
              id: 99,
              uid: "AAAA-BBBB-CCCC",
              app_id: String(localAppId),
              name: "محمود تجربة",
              phone: "",
              notes: "",
              measurements: null,
              rv: "0x0000000000000010",
            },
          ];
        }
        if (r.name === "customer_orders") {
          return [
            {
              id: 39,
              order_no: "T-000039",
              msg_id: visitId,
              customer_id: 99,
              status: "PENDING",
              suit_price: 52500,
              paid: 52500,
              remaining: 0,
              order_date: "2026-12-12",
            },
          ];
        }
        return [];
      }),
    onChange: () => {},
  });

  await cloud.syncNow();
  assert.equal(customers.length, 1, "duplicate synthetic customer must be absorbed with zero duplicates");
  assert.equal(customers[0].id, localAppId);
  assert.equal(customers[0].sysId, 99);
  assert.equal(customers[0].measurements.chest, "104", "local measurements preserved");
  assert.equal(customers[0].measurements.waist, "92", "local measurements preserved");
  assert.equal(customers[0].transactions.length, 1, "order T-000039 not duplicated");
  assert.equal(customers[0].transactions[0].total, 525);
  assert.equal(customers[0].transactions[0].paid, 525);
  assert.equal(customers[0].transactions[0].sysOrderId, 39);
  assert.equal(customers[0].transactions[0].orderNo, "T-000039");

  // Validate DB normalization keeps sysOrderId, orderNo, and doesn't inflate seq
  const normalized = DB.validateAndNormalizeData({ seq: 100, customers });
  assert.equal(normalized.customers[0].transactions[0].sysOrderId, 39);
  assert.equal(normalized.customers[0].transactions[0].orderNo, "T-000039");
});

test("7. fresh mobile install reconciles already-synced customer محمود تجربة and order T-000039 from SQL Server", async () => {
  const { sandbox } = loadAllAndroidScripts();
  const Cloud = sandbox.AlMostafaCloud;
  const DB = sandbox.AlMostafaDB;

  let savedState = null;
  const customers = [];
  const visitId = "11111111-2222-4333-8444-555555555555";

  const cloud = Cloud.create({
    device: "الموبايل",
    isConfigured: async () => true,
    loadState: async () => savedState,
    saveState: async (st) => {
      savedState = JSON.parse(JSON.stringify(st));
    },
    getCustomers: () => customers,
    upsertCustomers: async (list) => {
      for (const raw of list) {
        let target = customers.find((c) => c.id === raw.id);
        if (!target) {
          target = { id: raw.id, transactions: [], measurements: {} };
          customers.push(target);
        }
        Object.assign(target, raw);
      }
    },
    removeCustomers: async () => {},
    run: async (reqs) =>
      reqs.map((r) => {
        if (r.name === "ping") return [{ ok: 1, schema_version: 13 }];
        if (r.name === "customers") {
          return [
            {
              id: 99,
              uid: "aaaa-bbbb-cccc",
              app_id: null,
              name: "محمود تجربة",
              phone: "",
              notes: "",
              measurements: JSON.stringify({ chest: "104", waist: "92" }),
              rv: "0x0000000000000010",
            },
          ];
        }
        if (r.name === "customer_orders") {
          return [
            {
              id: 39,
              order_no: "T-000039",
              msg_id: visitId,
              customer_id: 99,
              status: "PENDING",
              suit_price: 52500,
              paid: 52500,
              remaining: 0,
              order_date: "2026-12-12",
            },
          ];
        }
        return [];
      }),
    onChange: () => {},
  });

  await cloud.syncNow();
  assert.equal(customers.length, 1);
  assert.equal(customers[0].name, "محمود تجربة");
  assert.equal(customers[0].measurements.chest, "104");
  assert.equal(customers[0].transactions.length, 1, "already-synced order T-000039 must appear in customer profile");
  assert.equal(customers[0].transactions[0].total, 525);
  assert.equal(customers[0].transactions[0].paid, 525);
  assert.equal(customers[0].transactions[0].orderNo, "T-000039");

  // Running sync a second time must be idempotent (no duplicate orders)
  await cloud.syncNow();
  assert.equal(customers[0].transactions.length, 1, "repeated sync must not duplicate reconciled orders");

  // seq must stay below SYSTEM_ID_BASE even with deterministic system order tx IDs
  const normalized = DB.validateAndNormalizeData({ seq: 5, customers });
  assert.ok(normalized.seq < Cloud.SYS_ID_BASE, "seq must not be inflated by system order transaction IDs");
});

test("8. delivery button visibility across all 4 order states and balance === 0 delivery sync", async () => {
  const { sandbox } = loadAllAndroidScripts();
  const Cloud = sandbox.AlMostafaCloud;
  const DB = sandbox.AlMostafaDB;

  let savedState = null;
  const customers = [
    { id: 1, sysId: 10, name: "شريف عادل", phone: "", measurements: {}, transactions: [] },
    { id: 2, sysId: 20, name: "محمود2000", phone: "", measurements: {}, transactions: [] },
    {
      id: 3,
      sysId: 30,
      name: "محمود تجربة",
      phone: "",
      measurements: {},
      transactions: [{ id: 301, visitId: "v-39", date: "2026-12-12", item: "بدلة", total: 525, paid: 525, status: "PENDING" }],
    },
    { id: 4, sysId: 40, name: "عميل مستلم", phone: "", measurements: {}, transactions: [] },
  ];

  const cloud = Cloud.create({
    device: "الموبايل",
    isConfigured: async () => true,
    loadState: async () => savedState,
    saveState: async (st) => {
      savedState = JSON.parse(JSON.stringify(st));
    },
    getCustomers: () => customers,
    upsertCustomers: async (list) => {
      for (const raw of list) {
        const target = customers.find((c) => c.id === raw.id);
        if (target) Object.assign(target, raw);
      }
    },
    removeCustomers: async () => {},
    run: async (reqs) =>
      reqs.map((r) => {
        if (r.name === "ping") return [{ ok: 1, schema_version: 13 }];
        if (r.name === "customer_orders") {
          return [
            { id: 37, order_no: "T-000037", msg_id: "v-37", customer_id: 10, status: "PENDING", suit_price: 380000, paid: 200000, remaining: 180000, order_date: "2026-12-11" },
            { id: 40, order_no: "T-000040", msg_id: "v-40", customer_id: 20, status: "PENDING", suit_price: 52500, paid: 52500, remaining: 0, order_date: "2026-12-12" },
            { id: 39, order_no: "T-000039", msg_id: "v-39", customer_id: 30, status: "CANCELLED", suit_price: 52500, paid: 0, remaining: 0, order_date: "2026-12-12" },
            { id: 41, order_no: "T-000041", msg_id: "v-41", customer_id: 40, status: "DELIVERED", suit_price: 100000, paid: 100000, remaining: 0, order_date: "2026-12-10" },
          ];
        }
        return [];
      }),
    onChange: () => {},
  });

  await cloud.syncNow();

  // Verify DB preserves status field on all transactions
  const normalized = DB.validateAndNormalizeData({ seq: 500, customers });
  const tx37 = normalized.customers[0].transactions[0];
  const tx40 = normalized.customers[1].transactions[0];
  const tx39 = normalized.customers[2].transactions[0];
  const tx41 = normalized.customers[3].transactions[0];

  assert.equal(tx37.status, "PENDING");
  assert.equal(tx40.status, "PENDING");
  assert.equal(tx40.total - tx40.paid, 0, "T-000040 has remaining === 0");
  assert.equal(tx39.status, "CANCELLED");
  assert.equal(tx41.status, "DELIVERED");

  // Replicate app.js canDeliverOperation logic across all 4 states
  const canDeliver = (tx) => {
    const localSt = tx.status ? String(tx.status).toUpperCase() : "";
    if (localSt === "DELIVERED" || localSt === "CANCELLED") return false;
    const info = tx.visitId ? cloud.orderInfo(tx.visitId) : null;
    const st = (info && info.status ? String(info.status).toUpperCase() : localSt) || null;
    if (st === "DELIVERED" || st === "CANCELLED") return false;
    if (st === "PENDING" || st === "IN_PROGRESS" || st === "COMPLETED") return true;
    return Number(tx.total || 0) - Number(tx.paid || 0) > 0 || Boolean(tx.visitId || tx.sysOrderId);
  };

  assert.equal(canDeliver(tx37), true, "Pending order with remaining > 0 (T-000037) shows تم التسليم");
  assert.equal(canDeliver(tx40), true, "Pending order with remaining === 0 (T-000040) shows تم التسليم");
  assert.equal(canDeliver(tx39), false, "Cancelled order (T-000039) hides تم التسليم");
  assert.equal(canDeliver(tx41), false, "Delivered order (T-000041) hides تم التسليم");

  // Clicking تم التسليم on T-000040 (remaining === 0) queues ONLY order.deliver (zero payment msgs) and hides button immediately
  tx40.status = "DELIVERED";
  cloud.queueOrderDeliver({ visitId: tx40.visitId, customer: normalized.customers[1], date: "2026-12-12" });
  assert.equal(canDeliver(tx40), false, "Button hides immediately after marking delivered");
  const orderMsgs = savedState.outbox.filter((m) => m.kind.startsWith("order."));
  assert.deepEqual(
    orderMsgs.map((m) => m.kind),
    ["order.deliver"],
    "Only order.deliver is queued for paid-in-full order (no duplicate/zero payment)"
  );
  assert.equal(orderMsgs[0].payload.orderMsgId, "v-40");
});

test("9. upgrading to syncVersion 2 automatically re-pulls all customers once to restore measurements after Clob fix", async () => {
  const { sandbox } = loadAllAndroidScripts();
  const Cloud = sandbox.AlMostafaCloud;

  let savedState = {
    mark: "0x0000000000009999", // already advanced from old buggy sync
    delMark: "0x0000000000000000",
    initialPushDone: true,
    outbox: [],
    watch: {},
    results: {},
    orders: {},
  };
  const customers = [
    {
      id: Cloud.SYS_ID_BASE + 8,
      sysId: 8,
      sysUid: "mikha-uid-8",
      name: "ميخا",
      phone: "",
      measurements: { chest: "", belly: "", shoulder: "", sleeve: "", jacketLen: "", neck: "", waist: "", seat: "", thigh: "", trouserLen: "", leg: "", fly: "" },
      transactions: [{ id: Cloud.SYS_ID_BASE + 8, sysOrderId: 8, orderNo: "T-000008", date: "2026-12-03", item: "طلب تفصيل T-000008", total: 450, paid: 450, status: "COMPLETED" }],
    },
  ];
  const seenMarks = [];

  const cloud = Cloud.create({
    device: "الموبايل",
    isConfigured: async () => true,
    loadState: async () => savedState,
    saveState: async (st) => {
      savedState = JSON.parse(JSON.stringify(st));
    },
    getCustomers: () => customers,
    upsertCustomers: async (list) => {
      for (const raw of list) {
        const target = customers.find((c) => c.id === raw.id);
        if (target) Object.assign(target, raw);
      }
    },
    removeCustomers: async () => {},
    run: async (reqs) =>
      reqs.map((r) => {
        if (r.name === "ping") return [{ ok: 1, schema_version: 13 }];
        if (r.name === "customers") {
          seenMarks.push(r.params.mark);
          if (r.params.mark === "0x0000000000000000") {
            return [
              {
                id: 8,
                uid: "mikha-uid-8",
                app_id: null,
                name: "ميخا",
                phone: "",
                notes: "",
                measurements: JSON.stringify({ waist: "40", seat: "50", thigh: "32", trouserLen: "97", leg: "16", fly: "23" }),
                trouser_tailor: "فايز",
                rv: "0x0000000000009999",
              },
            ];
          }
          return [];
        }
        return [];
      }),
    onChange: () => {},
  });

  await cloud.start();
  await cloud.syncNow();

  assert.equal(seenMarks[0], "0x0000000000000000", "upgrade must reset mark once to re-pull all customers");
  assert.equal(savedState.syncVersion, 2);
  assert.equal(savedState.mark, "0x0000000000009999");
  assert.equal(customers[0].measurements.waist, "40");
  assert.equal(customers[0].measurements.seat, "50");
  assert.equal(customers[0].measurements.thigh, "32");
  assert.equal(customers[0].measurements.trouserLen, "97");
  assert.equal(customers[0].measurements.leg, "16");
  assert.equal(customers[0].measurements.fly, "23");
  assert.equal(customers[0].trouserTailor, "فايز");
  assert.equal(customers[0].transactions.length, 1, "existing order T-000008 stays intact");
});

test("10. cleans up already-doubled mobile orders (5600 -> 2800) and links unlinked local orders without duplicating", async () => {
  const { sandbox } = loadAllAndroidScripts();
  const Cloud = sandbox.AlMostafaCloud;

  let savedState = null;
  const customers = [
    // Customer A: already doubled by previous sync (local بدلة + synthetic طلب تفصيل T-000037 = 5600 remaining instead of 2800)
    {
      id: 101,
      sysId: 50,
      sysUid: "cust-50-uid",
      name: "عميل متكرر",
      phone: "",
      measurements: {},
      transactions: [
        { id: 5001, date: "2026-12-10", item: "بدلة", fabric: "صوف", meters: "3", total: 3800, paid: 1000 },
        { id: Cloud.SYS_ID_BASE + 37, sysOrderId: 37, orderNo: "T-000037", date: "2026-12-10", item: "طلب تفصيل T-000037", total: 3800, paid: 1000, note: "متزامن من السيستم (T-000037)", status: "PENDING" },
      ],
    },
    // Customer B: unlinked local order (no visitId, no sysOrderId) matching a desktop order with msg_id = null
    {
      id: 102,
      sysId: 51,
      sysUid: "cust-51-uid",
      name: "عميل قديم",
      phone: "",
      measurements: {},
      transactions: [
        { id: 5002, date: "2026-12-11", item: "بدلة", fabric: "كشمير", meters: "3.5", total: 2800, paid: 0 },
      ],
    },
  ];

  const cloud = Cloud.create({
    device: "الموبايل",
    isConfigured: async () => true,
    loadState: async () => savedState,
    saveState: async (st) => {
      savedState = JSON.parse(JSON.stringify(st));
    },
    getCustomers: () => customers,
    upsertCustomers: async (list) => {
      for (const raw of list) {
        const target = customers.find((c) => c.id === raw.id);
        if (!target) continue;
        if (Array.isArray(raw._dropTxIds) && raw._dropTxIds.length) {
          const drop = new Set(raw._dropTxIds);
          target.transactions = target.transactions.filter((t) => !drop.has(t.id));
          delete raw._dropTxIds;
        }
        Object.assign(target, raw);
      }
    },
    removeCustomers: async () => {},
    run: async (reqs) =>
      reqs.map((r) => {
        if (r.name === "ping") return [{ ok: 1, schema_version: 13 }];
        if (r.name === "customer_orders") {
          return [
            { id: 37, order_no: "T-000037", msg_id: null, customer_id: 50, status: "PENDING", suit_price: 380000, paid: 100000, remaining: 280000, order_date: "2026-12-10" },
            { id: 38, order_no: "T-000038", msg_id: null, customer_id: 51, status: "PENDING", suit_price: 280000, paid: 0, remaining: 280000, order_date: "2026-12-11" },
          ];
        }
        return [];
      }),
    onChange: () => {},
  });

  await cloud.syncNow();

  // Customer A: cleaned back down from 2 transactions (5600 remaining) to 1 transaction (2800 remaining)
  assert.equal(customers[0].transactions.length, 1, "duplicate synthetic order must be removed");
  assert.equal(customers[0].transactions[0].id, 5001, "original local transaction kept");
  assert.equal(customers[0].transactions[0].item, "بدلة");
  assert.equal(customers[0].transactions[0].sysOrderId, 37);
  assert.equal(customers[0].transactions[0].total - customers[0].transactions[0].paid, 2800, "remaining back to 2800 (not 5600)");

  // Customer B: linked in place without creating a second copy
  assert.equal(customers[1].transactions.length, 1, "unlinked local order must not be duplicated");
  assert.equal(customers[1].transactions[0].id, 5002);
  assert.equal(customers[1].transactions[0].sysOrderId, 38);
  assert.equal(customers[1].transactions[0].total - customers[1].transactions[0].paid, 2800);

  // Syncing a second time keeps both at 1 transaction
  await cloud.syncNow();
  assert.equal(customers[0].transactions.length, 1);
  assert.equal(customers[1].transactions.length, 1);
});

test("11. desktop price edits (3800 -> 3600) sync to mobile for شريف عادل T-000037 & T-000035 and queueOrderUpdate sends per-suit edits", async () => {
  const { sandbox } = loadAllAndroidScripts();
  const Cloud = sandbox.AlMostafaCloud;

  let savedState = null;
  const customers = [
    {
      id: 201,
      sysId: 77,
      sysUid: "sharif-uid-77",
      name: "شريف عادل",
      phone: "01122834970",
      measurements: {},
      transactions: [
        {
          id: 7001,
          visitId: "v-37",
          sysOrderId: 37,
          orderNo: "T-000037",
          date: "2026-12-11",
          item: "بدلة",
          total: 3800,
          paid: 2000,
          status: "PENDING",
          items: [{ itemType: "بدلة", price: 3800, tailorFee: 650 }],
        },
        {
          id: 7002,
          visitId: "v-35",
          sysOrderId: 35,
          orderNo: "T-000035",
          date: "2026-12-10",
          item: "بدلة",
          total: 3800,
          paid: 3600,
          status: "DELIVERED",
          items: [{ itemType: "بدلة", price: 3800, tailorFee: 650 }],
        },
      ],
    },
  ];

  const cloud = Cloud.create({
    device: "الموبايل",
    isConfigured: async () => true,
    loadState: async () => savedState,
    saveState: async (st) => {
      savedState = JSON.parse(JSON.stringify(st));
    },
    getCustomers: () => customers,
    upsertCustomers: async (list) => {
      for (const raw of list) {
        const target = customers.find((c) => c.id === raw.id);
        if (target) Object.assign(target, raw);
      }
    },
    removeCustomers: async () => {},
    run: async (reqs) =>
      reqs.map((r) => {
        if (r.name === "ping") return [{ ok: 1, schema_version: 13 }];
        if (r.name === "customer_orders") {
          return [
            // T-000037 edited on desktop from 3800 -> 3600, paid 2000, remaining 1600
            { id: 37, order_no: "T-000037", msg_id: "v-37", customer_id: 77, status: "PENDING", suit_price: 360000, paid: 200000, remaining: 160000, order_date: "2026-12-11" },
            // T-000035 delivered with effective price 3600 (even if suit_price was 3800 before adjustment!), paid 3600, remaining 0
            { id: 35, order_no: "T-000035", msg_id: "v-35", customer_id: 77, status: "DELIVERED", suit_price: 380000, paid: 360000, remaining: 0, order_date: "2026-12-10" },
          ];
        }
        return [];
      }),
    onChange: () => {},
  });

  await cloud.syncNow();

  const tx37 = customers[0].transactions.find((t) => t.sysOrderId === 37);
  const tx35 = customers[0].transactions.find((t) => t.sysOrderId === 35);
  assert.equal(tx37.total, 3600, "T-000037 total updated from 3800 to 3600");
  assert.equal(tx37.items[0].price, 3600, "T-000037 single item price also updated to 3600");
  assert.equal(tx37.total - tx37.paid, 1600, "T-000037 remaining becomes 1600 (not 1800)");
  assert.equal(tx35.total, 3600, "T-000035 effective total synced to 3600");
  assert.equal(tx35.total - tx35.paid, 0, "T-000035 delivered order remaining becomes 0 (not 200)");

  // Queueing a mobile per-suit price + paid + dueDate edit creates an order.update inbox message
  cloud.queueOrderUpdate({
    visitId: "v-37",
    sysOrderId: 37,
    total: 3500,
    paid: 1600,
    dueDate: "2026-12-16",
    notes: "تعديل من الموبايل",
    items: [{ price: 3500, tailorFee: 650 }],
    date: "2026-12-13",
  });
  const updMsg = savedState.outbox.find((m) => m.kind === "order.update");
  assert.ok(updMsg, "order.update message queued in outbox");
  assert.equal(updMsg.payload.total, 3500);
  assert.equal(updMsg.payload.paid, 1600);
  assert.equal(updMsg.payload.dueDate, "2026-12-16");
  assert.equal(updMsg.payload.items[0].price, 3500);
});

test("12. addDaysIso computes +3 day default delivery dates cleanly across month/year boundaries", () => {
  const { sandbox } = loadAllAndroidScripts();
  const Forms = sandbox.AlMostafaForms;

  assert.equal(Forms.addDaysIso("2026-12-13", 3), "2026-12-16");
  assert.equal(Forms.addDaysIso("2026-12-30", 3), "2027-01-02");
  assert.equal(Forms.addDaysIso("2026-02-27", 3), "2026-03-02");
});





