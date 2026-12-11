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
