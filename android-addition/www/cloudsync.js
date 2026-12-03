/*
 * المصطفي — ربط تطبيق العملاء بالسيستم (نفس الملف بالظبط في web و android-addition/www).
 *
 * التطبيق بيتصل بقاعدة بيانات السيستم في السحابة مباشرة:
 *  - بيقرأ الأقمشة (الاسم والكود والسعر والأمتار المتاحة) والعملاء من شاشات عرض مخصوصة ليه.
 *  - بيكتب في "صندوق الوارد" بس (app_inbox): عميل جديد أو متعدل، طلب تفصيل، دفعة.
 *    كمبيوتر المحل بيسجل الرسايل دي بنفس كود السيستم (نفس حجز القماش) وبيكتب النتيجة.
 *  - من غير نت: كل حاجة بتستنى في "صندوق الصادر" على الجهاز وتتبعت أول ما النت يرجع.
 *    كل رسالة ليها رقم ثابت، فلو اتبعتت مرتين بتتسجل مرة واحدة.
 *
 * الجزء الخاص بكل نسخة (الكمبيوتر أو الموبايل) بيتبعت في adapter:
 *   run(requests)          يشغّل جمل بالاسم من cloud_sql.json ويرجع النتايج
 *   isConfigured()         هل بيانات الاتصال متسجلة
 *   loadState() / saveState(state)
 *   getCustomers()         عملاء التطبيق
 *   upsertCustomers(list)  يحفظ عملاء (جداد أو متعدلين) بنفس الرقم، من غير ما يمسح معاملاتهم
 *   removeCustomers(ids)   يمسح عملاء من التطبيق (اتمسحوا أو اتدمجوا في السيستم)
 *   device                 اسم الجهاز (يظهر في السيستم)
 *   onChange()             يعيد رسم الشاشة
 */
(function (global) {
  "use strict";

  const SCHEMA_NEEDED = 11;
  /** رقم ثابت لعميل جاي من السيستم، نفسه على الموبايل والكمبيوتر (مفيش تكرار بعد مزامنة درايف). */
  const SYS_ID_BASE = 8000000000000000;
  const MEASUREMENT_KEYS = ["chest", "belly", "shoulder", "sleeve", "jacketLen", "neck", "waist", "seat", "thigh", "trouserLen", "leg", "fly"];
  const EMPTY_MARK = "0x0000000000000000";
  const SYNC_EVERY_MS = 60 * 1000;

  function uuid() {
    if (global.crypto && typeof global.crypto.randomUUID === "function") return global.crypto.randomUUID();
    const b = new Uint8Array(16);
    (global.crypto || {}).getRandomValues ? global.crypto.getRandomValues(b) : b.forEach((_, i) => (b[i] = Math.floor(Math.random() * 256)));
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  }

  function todayIso() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  /** آخر ١٠ أرقام (رقم الموبايل المصري من غير الصفر ومن غير +20). */
  function phoneKey(phone) {
    const d = String(phone || "").replace(/[^\d]/g, "");
    return d.length >= 10 ? d.slice(-10) : d;
  }

  /** التطبيق بيكتب +201001234567، والسيستم بيكتب 01001234567. */
  /** الاسم من غير مسافات: «سيف علي خان» و«سيف علي  خان» نفس الاسم. */
  function nameKey(name) {
    return String(name || "").replace(/[\s\u00a0]+/g, "");
  }

  function toSystemPhone(phone) {
    const p = String(phone || "").replace(/\s+/g, "");
    if (p.startsWith("+20")) return "0" + p.slice(3).replace(/^0/, "");
    return p;
  }

  function toAppPhone(phone) {
    const p = String(phone || "").replace(/\s+/g, "");
    if (/^0\d{10}$/.test(p)) return "+20" + p.slice(1);
    return p;
  }

  function parseMeasurements(json) {
    let m = {};
    try {
      m = json ? JSON.parse(json) : {};
    } catch (_) {
      m = {};
    }
    const out = {};
    for (const k of MEASUREMENT_KEYS) out[k] = m && m[k] != null ? String(m[k]) : "";
    return out;
  }

  function num(v) {
    const n = Number(String(v == null ? "" : v).replace(/,/g, "."));
    return Number.isFinite(n) ? n : 0;
  }

  function create(adapter) {
    let st = blankState();
    let busy = null;
    let again = false;
    let timer = null;
    let configured = false;

    function blankState() {
      return {
        outbox: [], // [{msgId, kind, payload, createdAt}]
        watch: {}, // msgId -> {kind, createdAt}: اتبعتت ومستنية نتيجة من كمبيوتر المحل
        results: {}, // msgId -> {state, kind, result, error, at}
        orders: {}, // msgId (طلب) -> {id, orderNo, status, paid, remaining}
        fabrics: [],
        fabricsAt: null,
        mark: EMPTY_MARK,
        delMark: EMPTY_MARK,
        initialPushDone: false,
        lastSyncAt: null,
        lastError: null,
        schema: null,
      };
    }

    async function load() {
      try {
        const saved = await adapter.loadState();
        if (saved && typeof saved === "object") st = Object.assign(blankState(), saved);
      } catch (_) {
        st = blankState();
      }
      try {
        configured = !!(await adapter.isConfigured());
      } catch (_) {
        configured = false;
      }
    }

    async function persist() {
      try {
        await adapter.saveState(st);
      } catch (_) {
        /* المرة الجاية */
      }
    }

    function changed() {
      try {
        adapter.onChange && adapter.onChange();
      } catch (_) {
        /* الرسم مش لازم يوقف المزامنة */
      }
    }

    // ------------------------------------------------------------ building messages
    function customerPayload(c) {
      const meas = {};
      for (const k of MEASUREMENT_KEYS) meas[k] = String((c.measurements && c.measurements[k]) || "").trim();
      return {
        appId: c.id,
        sysId: c.sysId || null,
        name: String(c.name || "").trim(),
        phone: toSystemPhone(c.phone),
        notes: c.notes || "",
        measurements: meas,
        jacketNotes: c.jacketNotes || "",
        trouserNotes: c.trouserNotes || "",
        jacketTailor: c.jacketTailor || "",
        trouserTailor: c.trouserTailor || "",
        shirtTailor: c.shirtTailor || "",
      };
    }

    function queue(kind, payload, msgId) {
      const m = { msgId: msgId || uuid(), kind, payload, createdAt: new Date().toISOString() };
      if (kind === "customer.save") {
        // تعديلين ورا بعض على نفس العميل وهو لسه ما اتبعتش: يتبعت آخر واحد بس
        st.outbox = st.outbox.filter((x) => !(x.kind === "customer.save" && x.payload.appId === payload.appId));
      }
      st.outbox.push(m);
      persist();
      kick();
      return m.msgId;
    }

    function queueCustomer(c) {
      if (!c || !c.id) return null;
      return queue("customer.save", customerPayload(c));
    }

    /**
     * order = {orderDate, dueDate, notes, deposit, items: [{itemType, fabricSource, fabricId, fabricName, meters, price, tailorFee, notes}]}
     * يرجع رقم الرسالة، وهو نفسه رقم الزيارة (visitId) على المعاملات.
     */
    function queueOrder(c, order, msgId) {
      const payload = {
        customer: customerPayload(c),
        orderDate: order.orderDate || todayIso(),
        dueDate: order.dueDate || null,
        notes: order.notes || "",
        deposit: num(order.deposit),
        items: (order.items || []).map((it) => ({
          itemType: it.itemType,
          fabricSource: it.fabricSource === "CUSTOMER" ? "CUSTOMER" : "STORE",
          fabricId: it.fabricSource === "CUSTOMER" ? null : it.fabricId || null,
          fabricName: it.fabricName || "",
          meters: it.meters === "" || it.meters == null ? null : num(it.meters),
          price: num(it.price),
          tailorFee: num(it.tailorFee),
          notes: it.notes || "",
        })),
      };
      return queue("order.create", payload, msgId);
    }

    /**
     * العميل اتمسح من التطبيق: لو كان متسجل في السيستم يتمسح من هناك كمان
     * (السيستم بيرفض لو عليه طلبات أو فواتير، والسبب بيظهر في شاشة الاتصال).
     */
    function queueDelete(c) {
      if (!c || !c.id) return null;
      // أي تعديل لسه ما اتبعتش على نفس العميل ملوش لازمة
      st.outbox = st.outbox.filter((x) => !(x.kind === "customer.save" && x.payload.appId === c.id));
      if (!c.sysId && !c.sysUid) {
        persist();
        return null;
      }
      return queue("customer.delete", { appId: c.id, sysId: c.sysId || null });
    }

    function queuePayment(visitId, amount, date) {
      if (!visitId || !(num(amount) > 0)) return null;
      return queue("order.payment", { orderMsgId: visitId, amount: num(amount), date: date || todayIso() });
    }

    // ------------------------------------------------------------ what the screens show
    function orderInfo(visitId) {
      if (!visitId) return null;
      if (st.outbox.some((m) => m.msgId === visitId)) return { state: "outbox", label: "مستني النت عشان يتبعت للسيستم", tone: "wait" };
      const r = st.results[visitId];
      if (r && r.state === "REJECTED") return { state: "rejected", label: `السيستم رفض الطلب: ${r.error || ""}`, tone: "bad" };
      const o = st.orders[visitId];
      if (o) {
        const labels = { PENDING: "قيد الانتظار", IN_PROGRESS: "جاري التنفيذ", COMPLETED: "مكتمل", DELIVERED: "تم التسليم", CANCELLED: "ملغي" };
        return { state: "done", label: `في السيستم ${o.orderNo} — ${labels[o.status] || o.status}`, tone: o.status === "CANCELLED" ? "bad" : "good", orderNo: o.orderNo, status: o.status, remaining: o.remaining / 100 };
      }
      if (r && r.state === "DONE" && r.result) return { state: "done", label: `في السيستم ${r.result.orderNo}`, tone: "good", orderNo: r.result.orderNo };
      if (st.watch[visitId]) return { state: "sent", label: "وصل السحابة، مستني كمبيوتر المحل يسجله", tone: "wait" };
      return null;
    }

    function fabrics() {
      return st.fabrics || [];
    }

    function fabric(id) {
      return (st.fabrics || []).find((f) => f.id === Number(id)) || null;
    }

    function status() {
      return {
        configured,
        pending: st.outbox.length,
        waiting: Object.keys(st.watch).length,
        lastSyncAt: st.lastSyncAt,
        lastError: st.lastError,
        fabricsAt: st.fabricsAt,
        busy: !!busy,
        rejected: Object.entries(st.results)
          .filter(([, r]) => r.state === "REJECTED" && !r.seen)
          .map(([id, r]) => ({ msgId: id, kind: r.kind, error: r.error })),
      };
    }

    function markRejectionsSeen() {
      for (const r of Object.values(st.results)) if (r.state === "REJECTED") r.seen = true;
      persist();
    }

    // ------------------------------------------------------------ one sync pass
    function kick() {
      if (!configured) return;
      setTimeout(() => syncNow().catch(() => undefined), 300);
    }

    async function syncNow() {
      if (busy) {
        again = true;
        return busy;
      }
      busy = pass().finally(() => {
        busy = null;
        changed();
      });
      const r = await busy;
      if (again) {
        again = false;
        return syncNow();
      }
      return r;
    }

    async function pass() {
      configured = !!(await adapter.isConfigured());
      if (!configured) return { skipped: true };
      changed();
      const sending = st.outbox.slice(0, 50);
      const orderIds = Object.keys(st.orders).concat(
        Object.entries(st.results)
          .filter(([, r]) => r.kind === "order.create" && r.state === "DONE")
          .map(([id]) => id)
      );
      const watchIds = Object.keys(st.watch).concat(sending.map((m) => m.msgId));
      const reqs = [{ name: "ping" }];
      for (const m of sending) {
        reqs.push({ name: "send", params: { msgId: m.msgId, device: adapter.device || "", kind: m.kind, payload: JSON.stringify(m.payload) } });
      }
      reqs.push({ name: "results", params: { ids: JSON.stringify([...new Set(watchIds)]) } });
      reqs.push({ name: "orders", params: { ids: JSON.stringify([...new Set(orderIds)].slice(-1000)) } });
      reqs.push({ name: "fabrics" });
      reqs.push({ name: "customers", params: { mark: st.mark || EMPTY_MARK } });
      reqs.push({ name: "deleted", params: { mark: st.delMark || EMPTY_MARK } });

      let res;
      try {
        res = await adapter.run(reqs);
      } catch (e) {
        st.lastError = (e && e.message) || "تعذر الاتصال بالسيستم";
        await persist();
        throw e;
      }
      let i = 0;
      const ping = (res[i++] || [])[0] || {};
      st.schema = ping.schema_version || null;
      if (!st.schema || st.schema < SCHEMA_NEEDED) {
        st.lastError = "السيستم على كمبيوتر المحل محتاج يتحدث الأول (نسخة الربط مع تطبيق العملاء).";
        await persist();
        throw new Error(st.lastError);
      }
      // 1) اللي اتبعت: يتشال من الصادر ويستنى نتيجته
      for (const m of sending) {
        i++;
        st.outbox = st.outbox.filter((x) => x.msgId !== m.msgId);
        const appId = m.payload && (m.payload.appId || (m.payload.customer && m.payload.customer.appId));
        st.watch[m.msgId] = { kind: m.kind, createdAt: m.createdAt, appId: appId || null };
      }
      // 2) النتايج من كمبيوتر المحل
      const links = [];
      for (const r of res[i++] || []) {
        const id = String(r.msg_id).toLowerCase();
        if (r.state === "NEW") continue;
        let result = null;
        try {
          result = r.result ? JSON.parse(r.result) : null;
        } catch (_) {
          result = null;
        }
        const w = st.watch[id];
        st.results[id] = { state: r.state, kind: r.kind, result, error: r.error || null, at: new Date().toISOString() };
        delete st.watch[id];
        if (r.state === "DONE" && r.kind !== "customer.delete" && result && result.customerId && w && w.appId) {
          links.push({ appId: w.appId, customerId: result.customerId, uid: result.uid || null });
        }
        if (r.state === "DONE" && (r.kind === "customer.save" || r.kind === "customer.delete")) delete st.results[id]; // مش محتاجينها تاني
      }
      // 3) حالة الطلبات في السيستم
      for (const o of res[i++] || []) {
        st.orders[String(o.msg_id).toLowerCase()] = { id: o.id, orderNo: o.order_no, status: o.status, paid: o.paid, remaining: o.remaining };
      }
      // 4) الأقمشة
      const fab = res[i++] || [];
      st.fabrics = fab.map((f) => ({ id: f.id, sku: f.sku, name: f.name, type: f.type_name || "", price: f.sell_price == null ? null : f.sell_price / 100, available: (f.available_cm || 0) / 100 }));
      st.fabricsAt = new Date().toISOString();
      // 5) العملاء من السيستم
      const rows = res[i++] || [];
      await mergeCustomers(rows, links);
      if (rows.length) st.mark = rows[rows.length - 1].rv;
      // 6) العملاء اللي اتمسحوا أو اتدمجوا في السيستم (بعد العملاء، عشان اللي اتدمج يكون اتربط بالعميل اللي فضل)
      const gone = res[i++] || [];
      await removeDeleted(gone);
      if (gone.length) st.delMark = gone[gone.length - 1].rv;
      const more = rows.length >= 500 || gone.length >= 500;
      // 7) أول مرة: كل عملاء التطبيق يتبعتوا للسيستم
      if (!st.initialPushDone && !more) {
        for (const c of adapter.getCustomers() || []) {
          if (!c.sysUid && !st.outbox.some((m) => m.payload && (m.payload.appId === c.id || (m.payload.customer && m.payload.customer.appId === c.id)))) {
            st.outbox.push({ msgId: uuid(), kind: "customer.save", payload: customerPayload(c), createdAt: new Date().toISOString() });
          }
        }
        st.initialPushDone = true;
      }
      st.lastSyncAt = new Date().toISOString();
      st.lastError = null;
      await persist();
      if (more || st.outbox.length) kick();
      return { sent: sending.length, customers: rows.length };
    }

    /** عملاء السيستم يدخلوا التطبيق، أو يتربطوا بعميل موجود بنفس الرقم. */
    async function mergeCustomers(rows, links) {
      const local = (adapter.getCustomers() || []).slice();
      const byId = new Map(local.map((c) => [c.id, c]));
      const changedList = new Map();
      const pendingFor = (appId) =>
        st.outbox.some((m) => m.payload && (m.payload.appId === appId || (m.payload.customer && m.payload.customer.appId === appId)));

      // نتايج الرسايل: عميل التطبيق اتسجل في السيستم برقم كذا
      for (const l of links) {
        const c = byId.get(l.appId);
        if (!c) continue;
        if (c.sysId !== l.customerId || (l.uid && c.sysUid !== l.uid)) {
          c.sysId = l.customerId;
          if (l.uid) c.sysUid = l.uid;
          changedList.set(c.id, c);
        }
      }

      const dropped = [];
      for (const r of rows) {
        const uid = String(r.uid || "").toLowerCase();
        const byUid = local.find((x) => x.sysUid === uid && !dropped.includes(x.id)) || null;
        // عميل التطبيق نفسه أولى (بعد الدمج في السيستم، العميل اللي فضل بياخد رقم التطبيق)
        let c = (r.app_id && byId.get(r.app_id)) || byUid;
        if (byUid && c !== byUid) {
          // نسخة تانية من نفس العميل كانت جاية من السيستم: تتشال لو مفيهاش معاملات، أو تتفك من السيستم
          if (!(byUid.transactions || []).length) dropped.push(byUid.id);
          else {
            byUid.sysId = null;
            byUid.sysUid = null;
            changedList.set(byUid.id, byUid);
          }
        }
        if (!c) c = byId.get(SYS_ID_BASE + r.id) || null;
        let linkedByPhone = false;
        if (!c && phoneKey(r.phone)) {
          c = local.find((x) => !x.sysUid && phoneKey(x.phone) === phoneKey(r.phone)) || null;
          linkedByPhone = !!c;
        }
        if (!c && nameKey(r.name)) {
          // نفس الاسم بالظبط (المسافات مش بتفرق) = نفس العميل، مش نسخة تانية
          c = local.find((x) => !x.sysUid && !dropped.includes(x.id) && nameKey(x.name) === nameKey(r.name)) || null;
          linkedByPhone = !!c;
        }
        const fields = {
          name: r.name || "",
          phone: toAppPhone(r.phone || ""),
          notes: r.notes || "",
          measurements: parseMeasurements(r.measurements),
          jacketNotes: r.jacket_notes || "",
          trouserNotes: r.trouser_notes || "",
          jacketTailor: r.jacket_tailor || "",
          trouserTailor: r.trouser_tailor || "",
          shirtTailor: r.shirt_tailor || "",
        };
        if (!c) {
          // عميل اتعمل على جهاز تاني بالتطبيق بياخد نفس رقمه هناك، فمزامنة درايف مش هتكرره
          c = Object.assign({ id: r.app_id || SYS_ID_BASE + r.id, createdAt: todayIso(), deliveryDate: "", transactions: [] }, fields, { sysId: r.id, sysUid: uid });
          local.push(c);
          byId.set(c.id, c);
          changedList.set(c.id, c);
          continue;
        }
        c.sysId = r.id;
        c.sysUid = uid;
        if (!pendingFor(c.id) && !linkedByPhone) {
          // التعديل اللي في السيستم هو الأحدث (تعديلات التطبيق اللي لسه ما اتبعتتش بتكسب)
          if (!r.measurements) fields.measurements = c.measurements || parseMeasurements(null);
          Object.assign(c, fields);
        }
        changedList.set(c.id, c);
        if (linkedByPhone) {
          // نفس العميل في الاتنين: نربطهم في السيستم برقم التطبيق
          st.outbox.push({ msgId: uuid(), kind: "customer.save", payload: customerPayload(c), createdAt: new Date().toISOString() });
        }
      }
      for (const id of dropped) changedList.delete(id);
      if (changedList.size) await adapter.upsertCustomers([...changedList.values()]);
      if (dropped.length) await adapter.removeCustomers(dropped);
    }

    /** عميل اتمسح من السيستم (أو اتدمج في عميل تاني): يتمسح من التطبيق، إلا لو عليه معاملات في التطبيق فيتفك من السيستم بس. */
    async function removeDeleted(rows) {
      if (!rows.length) return;
      const ids = new Set(rows.map((r) => Number(r.id)));
      const remove = [];
      const unlink = [];
      for (const c of adapter.getCustomers() || []) {
        if (!c.sysId || !ids.has(Number(c.sysId))) continue;
        if ((c.transactions || []).length) {
          c.sysId = null;
          c.sysUid = null;
          unlink.push(c);
        } else remove.push(c.id);
      }
      if (unlink.length) await adapter.upsertCustomers(unlink);
      if (remove.length) await adapter.removeCustomers(remove);
    }

    async function start() {
      await load();
      changed();
      if (timer) clearInterval(timer);
      timer = setInterval(() => syncNow().catch(() => undefined), SYNC_EVERY_MS);
      if (global.addEventListener) global.addEventListener("online", () => syncNow().catch(() => undefined));
      setTimeout(() => syncNow().catch(() => undefined), 1500);
    }

    async function setConfigured(v) {
      configured = !!v;
      if (configured) kick();
      changed();
    }

    function resetLink() {
      // بعد تغيير القاعدة: يبدأ من الأول (الصادر يفضل زي ما هو)
      st.mark = EMPTY_MARK;
      st.delMark = EMPTY_MARK;
      st.initialPushDone = false;
      st.fabrics = [];
      persist();
    }

    return {
      start,
      syncNow,
      queueCustomer,
      queueDelete,
      queueOrder,
      queuePayment,
      orderInfo,
      fabrics,
      fabric,
      status,
      markRejectionsSeen,
      setConfigured,
      resetLink,
      newId: uuid,
    };
  }

  global.AlMostafaCloud = { create, SYS_ID_BASE, MEASUREMENT_KEYS, phoneKey, nameKey, toSystemPhone, toAppPhone, uuid };
})(typeof window !== "undefined" ? window : globalThis);
