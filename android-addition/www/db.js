"use strict";

/**
 * مخزن البيانات المحلي لنسخة الأندرويد باستخدام IndexedDB (بدون localStorage أو cookies).
 * متوافق تماماً مع بنية JSON الخاصة بنسخة الويندوز ومع خوارزمية الدمج ثنائي الاتجاه.
 */

const DB_NAME = "AlMostafaDB";
const DB_VERSION = 1;
const STORE_NAME = "appState";
const STATE_KEY = "main";

const MEASUREMENT_KEYS = [
  "chest",
  "belly",
  "shoulder",
  "sleeve",
  "jacketLen",
  "neck",
  "waist",
  "seat",
  "thigh",
  "trouserLen",
  "leg",
  "fly",
];

const ALLOWED_ORDER_TYPES = ["بدلة", "جلابية", "قميص", "بنطلون", "جاكيت", "بليزر", "أخرى"];

const DEFAULT_TAILORING_PRODUCTS = [
  { name: "بدلة", fee: 0 },
  { name: "جلابية", fee: 0 },
  { name: "بنطلون", fee: 0 },
  { name: "جاكيت", fee: 0 },
  { name: "قميص", fee: 0 },
  { name: "بليزر", fee: 0 },
];

/** أرقام العملاء اللي جايين من السيستم بتبدأ من هنا (نفس الرقم على كل الأجهزة)، ومبتدخلش في حساب seq. */
const SYSTEM_ID_BASE = 8000000000000000;

/** ربط العميل بعميل السيستم، لو موجود. */
function systemLinkFields(c) {
  const out = {};
  if (Number.isInteger(c.sysId) && c.sysId > 0) out.sysId = c.sysId;
  const uid = toStr(c.sysUid || "").trim().toLowerCase();
  if (uid && uid.length <= 40) out.sysUid = uid;
  return out;
}

function normalizeItems(rawItems) {
  if (!Array.isArray(rawItems) || !rawItems.length) return null;
  const out = [];
  for (const it of rawItems) {
    if (!it || typeof it !== "object") continue;
    const itemType = toStr(it.itemType || it.item || "أخرى").trim().slice(0, 60) || "أخرى";
    const src = toStr(it.fabricSource || "").trim().toUpperCase();
    const row = {
      itemType,
      fabricSource: src === "CUSTOMER" ? "CUSTOMER" : "STORE",
      fabricId: Number.isInteger(it.fabricId) && it.fabricId > 0 ? it.fabricId : null,
      fabricName: toStr(it.fabricName || it.fabric || "").trim().slice(0, 150),
      meters: toStr(it.meters ?? "").trim(),
      price: toNum(Number(it.price ?? it.total ?? 0), "سعر القطعة"),
      tailorFee: toNum(Number(it.tailorFee ?? 0), "تكلفة الترزي"),
      notes: toStr(it.notes || it.note || "").trim().slice(0, 500),
    };
    out.push(row);
  }
  return out.length ? out : null;
}

function normalizeSettings(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  let list = [];
  if (Array.isArray(src.tailoringProducts) && src.tailoringProducts.length) {
    const seen = new Set();
    for (const p of src.tailoringProducts) {
      if (!p || typeof p !== "object") continue;
      const name = toStr(p.name || "").trim().slice(0, 60);
      if (!name || seen.has(name)) continue;
      seen.add(name);
      const feeNum = Number(p.fee ?? 0);
      list.push({ name, fee: Number.isFinite(feeNum) && feeNum >= 0 ? Math.round(feeNum * 100) / 100 : 0 });
    }
  }
  if (!list.length) list = DEFAULT_TAILORING_PRODUCTS.map((p) => ({ ...p }));
  const out = { tailoringProducts: list };
  if (src.updatedAt) out.updatedAt = toStr(src.updatedAt);
  return out;
}

/** بيانات القطعة/العملية اللي بتربطها بطلب السيستم: رقم الزيارة، القماش من المخزن، تكلفة الترزي، والقطع. */
function orderLinkFields(tx) {
  const out = {};
  const visit = toStr(tx.visitId || "").trim().toLowerCase();
  if (visit && visit.length <= 40) out.visitId = visit;
  if (Number.isInteger(tx.sysOrderId) && tx.sysOrderId > 0) out.sysOrderId = tx.sysOrderId;
  const orderNo = toStr(tx.orderNo || "").trim().slice(0, 40);
  if (orderNo) out.orderNo = orderNo;
  const st = toStr(tx.status || "").trim().toUpperCase();
  if (st === "PENDING" || st === "IN_PROGRESS" || st === "COMPLETED" || st === "DELIVERED" || st === "CANCELLED") out.status = st;
  if (Number.isInteger(tx.fabricId) && tx.fabricId > 0) out.fabricId = tx.fabricId;
  const src = toStr(tx.fabricSource || "").trim().toUpperCase();
  if (src === "STORE" || src === "CUSTOMER") out.fabricSource = src;
  if (tx.tailorFee !== undefined && tx.tailorFee !== null && tx.tailorFee !== "") out.tailorFee = toNum(Number(tx.tailorFee), "تكلفة الترزي");
  const due = toStr(tx.dueDate || "").trim();
  if (due) out.dueDate = due;
  const items = normalizeItems(tx.items);
  if (items) out.items = items;
  return out;
}

/**
 * رقم جديد لعميل أو معاملة، فريد على كل الأجهزة حتى لو اتعمل والجهاز أوفلاين (نفس طريقة نسخة الويندوز).
 * الرقم = الوقت بالمللي ثانية × ١٠٠٠ + "حارة" الجهاز (رقم عشوائي من ٠ لـ ٩٩٩ بيتختار مرة كل ما التطبيق يفتح).
 * كل أرقام الجهاز بتنتهي بنفس الحارة، فجهازين بحارتين مختلفتين عمرهم ما يدوا نفس الرقم.
 * على نفس الجهاز الرقم دايماً أكبر من اللي قبله، والأرقام القديمة الصغيرة بتفضل زي ما هي.
 * بيفضل أقل من Number.MAX_SAFE_INTEGER لحد سنة ٢٢٥٠ تقريباً.
 */
function randomBelow1000() {
  if (typeof crypto !== "undefined" && crypto.getRandomValues) {
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    return buf[0] % 1000;
  }
  return Math.floor(Math.random() * 1000);
}

const SESSION_ID_LANE = randomBelow1000();

function newRecordId(db, nowMs = Date.now(), lane = SESSION_ID_LANE) {
  const seq = Number(db.seq) || 1;
  let id = Math.floor(nowMs) * 1000 + lane;
  if (id < seq) {
    // أول رقم أكبر من أو يساوي seq وبينتهي بحارة الجهاز
    id = seq + ((((lane - seq) % 1000) + 1000) % 1000);
  }
  db.seq = id + 1;
  return id;
}

function emptyDatabase() {
  return {
    customers: [],
    seq: 1,
    settings: normalizeSettings(null),
    syncMeta: {
      updatedAt: new Date().toISOString(),
      deletedCustomers: {},
      deletedTransactions: {},
    },
  };
}

function toStr(val) {
  if (val === null || val === undefined) return "";
  if (typeof val === "string" || typeof val === "number") return String(val);
  throw new Error("قيمة نصية غير صالحة في الملف.");
}

function toNum(val, fieldName) {
  if (typeof val !== "number" || Number.isNaN(val)) {
    throw new Error(`الحقل «${fieldName}» يجب أن يكون رقماً.`);
  }
  if (val < 0) {
    throw new Error(`الحقل «${fieldName}» لا يمكن أن يكون سالباً.`);
  }
  return Math.round(val * 100) / 100;
}

function validateAndNormalizeData(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("الملف غير صالح: يجب أن يحتوي على كائن JSON رئيسي.");
  }
  if (!Array.isArray(raw.customers)) {
    throw new Error("الملف غير صالح: قائمة العملاء (customers) مفقودة.");
  }
  if (typeof raw.seq !== "number" || !Number.isInteger(raw.seq)) {
    throw new Error("الملف غير صالح: رقم التسلسل (seq) مفقود أو غير صحيح.");
  }

  let maxId = 0;
  const seenCust = new Set();
  const customers = [];

  for (let i = 0; i < raw.customers.length; i++) {
    const c = raw.customers[i];
    if (!c || typeof c !== "object") {
      throw new Error(`بيانات العميل رقم ${i + 1} غير صالحة.`);
    }
    if (typeof c.id !== "number" || !Number.isInteger(c.id) || c.id <= 0) {
      throw new Error(`معرّف العميل رقم ${i + 1} غير صالح.`);
    }
    if (seenCust.has(c.id)) {
      throw new Error(`يوجد تكرار في معرّف العميل (${c.id}).`);
    }
    seenCust.add(c.id);
    if (c.id < SYSTEM_ID_BASE) maxId = Math.max(maxId, c.id);

    const name = toStr(c.name).trim();
    if (!name) {
      throw new Error(`اسم العميل رقم ${i + 1} مطلوب.`);
    }
    if (!c.measurements || typeof c.measurements !== "object") {
      throw new Error(`مقاسات العميل «${name}» غير صالحة.`);
    }
    const measurements = {};
    for (const k of MEASUREMENT_KEYS) {
      measurements[k] = toStr(c.measurements[k] ?? "").trim();
    }
    if (!Array.isArray(c.transactions)) {
      throw new Error(`سجل معاملات العميل «${name}» غير صالح.`);
    }

    const seenTx = new Set();
    const txs = [];
    for (let j = 0; j < c.transactions.length; j++) {
      const tx = c.transactions[j];
      if (!tx || typeof tx !== "object") {
        throw new Error(`المعاملة رقم ${j + 1} للعميل «${name}» غير صالحة.`);
      }
      if (typeof tx.id !== "number" || !Number.isInteger(tx.id) || tx.id <= 0) {
        throw new Error(`معرّف المعاملة رقم ${j + 1} غير صالح.`);
      }
      if (seenTx.has(tx.id)) {
        throw new Error(`تكرار في معرّف المعاملة (${tx.id}).`);
      }
      seenTx.add(tx.id);
      if (tx.id < SYSTEM_ID_BASE) maxId = Math.max(maxId, tx.id);

      const txObj = {
        id: tx.id,
        date: toStr(tx.date || new Date().toISOString().slice(0, 10)).trim(),
        item: toStr(tx.item || "أخرى").trim().slice(0, 60) || "أخرى",
        fabric: toStr(tx.fabric || "").trim(),
        meters: toStr(tx.meters || "").trim(),
        total: toNum(tx.total ?? 0, "الإجمالي"),
        paid: toNum(tx.paid ?? 0, "المدفوع"),
        note: toStr(tx.note || ""),
        ...orderLinkFields(tx),
      };
      if (tx.updatedAt) txObj.updatedAt = toStr(tx.updatedAt);
      txs.push(txObj);
    }

    const custObj = {
      id: c.id,
      name,
      phone: toStr(c.phone || "").trim(),
      notes: toStr(c.notes || ""),
      jacketNotes: toStr(c.jacketNotes || ""),
      trouserNotes: toStr(c.trouserNotes || ""),
      jacketTailor: toStr(c.jacketTailor || "").trim(),
      trouserTailor: toStr(c.trouserTailor || "").trim(),
      shirtTailor: toStr(c.shirtTailor || "").trim(),
      deliveryDate: toStr(c.deliveryDate || "").trim(),
      createdAt: toStr(c.createdAt || new Date().toISOString().slice(0, 10)).trim(),
      measurements,
      transactions: txs,
      ...systemLinkFields(c),
    };
    if (c.updatedAt) custObj.updatedAt = toStr(c.updatedAt);
    customers.push(custObj);
  }

  const out = {
    customers,
    seq: Math.max(raw.seq, maxId + 1),
    settings: normalizeSettings(raw.settings),
  };
  if (raw.syncMeta && typeof raw.syncMeta === "object") {
    out.syncMeta = {
      updatedAt: toStr(raw.syncMeta.updatedAt || ""),
      deletedCustomers:
        raw.syncMeta.deletedCustomers && typeof raw.syncMeta.deletedCustomers === "object"
          ? { ...raw.syncMeta.deletedCustomers }
          : {},
      deletedTransactions:
        raw.syncMeta.deletedTransactions && typeof raw.syncMeta.deletedTransactions === "object"
          ? { ...raw.syncMeta.deletedTransactions }
          : {},
    };
  }
  return out;
}

function recTs(rec, fallbackKey) {
  return String((rec && (rec.updatedAt || rec[fallbackKey])) || "");
}

function mergeDatabases(local, remote) {
  const lMeta = local.syncMeta || {};
  const rMeta = remote.syncMeta || {};

  const delCusts = {};
  for (const src of [lMeta.deletedCustomers || {}, rMeta.deletedCustomers || {}]) {
    for (const [k, ts] of Object.entries(src)) {
      if (!delCusts[k] || String(ts) > delCusts[k]) delCusts[k] = String(ts);
    }
  }

  const delTxs = {};
  for (const src of [lMeta.deletedTransactions || {}, rMeta.deletedTransactions || {}]) {
    for (const [k, ts] of Object.entries(src)) {
      if (!delTxs[k] || String(ts) > delTxs[k]) delTxs[k] = String(ts);
    }
  }

  const localMap = new Map((local.customers || []).map((c) => [c.id, c]));
  const remoteMap = new Map((remote.customers || []).map((c) => [c.id, c]));
  const allIds = Array.from(new Set([...localMap.keys(), ...remoteMap.keys()])).sort(
    (a, b) => a - b
  );

  const mergedCustomers = [];
  let maxId = 0;

  for (const cid of allIds) {
    if (cid < SYSTEM_ID_BASE) maxId = Math.max(maxId, cid);
    const lc = localMap.get(cid);
    const rc = remoteMap.get(cid);
    const delTs = delCusts[String(cid)] || "";

    const candidates = [lc, rc].filter(Boolean);
    let newest = candidates[0];
    for (const cand of candidates) {
      if (recTs(cand, "createdAt") > recTs(newest, "createdAt")) newest = cand;
    }
    if (delTs && delTs >= recTs(newest, "createdAt")) continue;

    const txMap = new Map();
    for (const cand of candidates) {
      for (const tx of cand.transactions || []) {
        maxId = Math.max(maxId, tx.id);
        const prev = txMap.get(tx.id);
        if (!prev || recTs(tx, "date") > recTs(prev, "date")) {
          txMap.set(tx.id, JSON.parse(JSON.stringify(tx)));
        }
      }
    }

    const mergedTxs = [];
    for (const tid of Array.from(txMap.keys()).sort((a, b) => a - b)) {
      const tx = txMap.get(tid);
      const txDel = delTxs[String(tid)] || "";
      if (txDel && txDel >= recTs(tx, "date")) continue;
      mergedTxs.push(tx);
    }

    const mergedC = JSON.parse(JSON.stringify(newest));
    mergedC.transactions = mergedTxs;
    mergedCustomers.push(mergedC);
  }

  const seq = Math.max(local.seq || 1, remote.seq || 1, maxId + 1);
  const updatedAt = [lMeta.updatedAt || "", rMeta.updatedAt || "", new Date().toISOString()]
    .sort()
    .pop();
  const lSet = normalizeSettings(local.settings);
  const rSet = normalizeSettings(remote.settings);
  const mergedSettings = String(rSet.updatedAt || "") > String(lSet.updatedAt || "") ? rSet : lSet;

  return {
    customers: mergedCustomers,
    seq,
    settings: mergedSettings,
    syncMeta: {
      updatedAt,
      deletedCustomers: delCusts,
      deletedTransactions: delTxs,
    },
  };
}

function openIdb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(new Error("تعذر فتح قاعدة البيانات المحلية على الهاتف."));
  });
}

function getCapFs() {
  return window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Filesystem
    ? window.Capacitor.Plugins.Filesystem
    : null;
}

const CAP_DIR = "DATA";
const CAP_PATH = "المصطفي/customers_data.json";

async function loadDatabase() {
  const fs = getCapFs();
  if (fs) {
    try {
      await fs.mkdir({ path: "المصطفي", directory: CAP_DIR, recursive: true }).catch(() => {});
      const res = await fs.readFile({
        path: CAP_PATH,
        directory: CAP_DIR,
        encoding: "utf8",
      });
      if (res && res.data) {
        return validateAndNormalizeData(JSON.parse(res.data));
      }
    } catch (_) {
      // ملف غير موجود بعد - سيتم إنشاؤه عند أول حفظ
    }
    const fresh = emptyDatabase();
    await saveDatabase(fresh);
    return fresh;
  }

  const db = await openIdb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const store = tx.objectStore(STORE_NAME);
    const req = store.get(STATE_KEY);
    req.onsuccess = () => {
      if (!req.result) {
        resolve(emptyDatabase());
      } else {
        try {
          resolve(validateAndNormalizeData(req.result));
        } catch (err) {
          reject(err);
        }
      }
    };
    req.onerror = () => reject(new Error("تعذر قراءة البيانات من ذاكرة الهاتف."));
  });
}

async function saveDatabase(data) {
  const fs = getCapFs();
  if (fs) {
    await fs.mkdir({ path: "المصطفي", directory: CAP_DIR, recursive: true }).catch(() => {});
    await fs.writeFile({
      path: CAP_PATH,
      data: JSON.stringify(data, null, 2),
      directory: CAP_DIR,
      encoding: "utf8",
    });
    return;
  }

  const db = await openIdb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    const req = store.put(data, STATE_KEY);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(new Error("فشل حفظ البيانات في ذاكرة الهاتف."));
  });
}

const CLOUD_STATE_PATH = "المصطفي/cloud_state.json";
const CLOUD_STATE_KEY = "cloud";

/** حالة الربط مع السيستم (الصادر اللي مستني النت، الأقمشة، آخر مزامنة). */
async function loadCloudState() {
  const fs = getCapFs();
  if (fs) {
    try {
      const res = await fs.readFile({ path: CLOUD_STATE_PATH, directory: CAP_DIR, encoding: "utf8" });
      return res && res.data ? JSON.parse(res.data) : null;
    } catch (_) {
      return null;
    }
  }
  const db = await openIdb();
  return new Promise((resolve) => {
    const req = db.transaction(STORE_NAME, "readonly").objectStore(STORE_NAME).get(CLOUD_STATE_KEY);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => resolve(null);
  });
}

async function saveCloudState(state) {
  const fs = getCapFs();
  if (fs) {
    await fs.mkdir({ path: "المصطفي", directory: CAP_DIR, recursive: true }).catch(() => {});
    await fs.writeFile({ path: CLOUD_STATE_PATH, data: JSON.stringify(state), directory: CAP_DIR, encoding: "utf8" });
    return;
  }
  const db = await openIdb();
  return new Promise((resolve, reject) => {
    const req = db.transaction(STORE_NAME, "readwrite").objectStore(STORE_NAME).put(state, CLOUD_STATE_KEY);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(new Error("فشل حفظ حالة الربط مع السيستم."));
  });
}

window.AlMostafaDB = {
  SYSTEM_ID_BASE,
  loadCloudState,
  saveCloudState,
  MEASUREMENT_KEYS,
  ALLOWED_ORDER_TYPES,
  emptyDatabase,
  newRecordId,
  validateAndNormalizeData,
  mergeDatabases,
  loadDatabase,
  saveDatabase,
};
