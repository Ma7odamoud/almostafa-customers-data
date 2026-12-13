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
  /** رقم إصدار حالة المزامنة: رفعه بيعمل إعادة سحب مرة واحدة للعملاء عشان يرجّع المقاسات بعد إصلاح قراءة Clob. */
  const SYNC_STATE_VERSION = 2;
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
    if (typeof v === "number") return Number.isFinite(v) ? v : 0;
    let s = String(v == null ? "" : v)
      .trim()
      .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
      .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
      .replace(/٬/g, "");
    if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) s = s.replace(/,/g, "");
    else s = s.replace(/,/g, ".");
    const n = Number(s);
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
        sales: [],
        salesAt: null,
        pendingSales: {}, // msgId -> optimistic sale object while waiting for shop PC
        expenseCategories: [],
        expenses: [],
        expensesAt: null,
        pendingExpenses: {}, // msgId -> optimistic expense object while waiting for shop PC
        mark: EMPTY_MARK,
        delMark: EMPTY_MARK,
        syncVersion: SYNC_STATE_VERSION,
        initialPushDone: false,
        lastSyncAt: null,
        lastError: null,
        schema: null,
      };
    }

    async function load() {
      try {
        const saved = await adapter.loadState();
        if (saved && typeof saved === "object") {
          const prevVer = Number(saved.syncVersion || 1);
          st = Object.assign(blankState(), saved);
          if (prevVer < SYNC_STATE_VERSION) {
            st.mark = EMPTY_MARK;
            st.syncVersion = SYNC_STATE_VERSION;
          }
        }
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

    function queuePayment(visitId, amount, date, kind) {
      if (!visitId || !(num(amount) > 0)) return null;
      return queue("order.payment", { orderMsgId: visitId, amount: num(amount), date: date || todayIso(), kind: kind === "REFUND" ? "REFUND" : "PAYMENT" });
    }

    function queueSetPaid(visitId, paid, date, note, sysOrderId) {
      const orderMsgId = visitId ? String(visitId).toLowerCase() : null;
      const orderId = Number(sysOrderId) > 0 ? Number(sysOrderId) : null;
      if (!orderMsgId && !orderId) return null;
      const val = Math.max(0, num(paid));
      // لو فيه تعديل مدفوع قديم لنفس الطلب لسه ما اتبعتش، نبدله بالجديد
      st.outbox = st.outbox.filter(
        (x) =>
          !(
            x.kind === "order.setPaid" &&
            ((orderMsgId && x.payload.orderMsgId === orderMsgId) || (orderId && Number(x.payload.sysOrderId) === orderId))
          )
      );
      return queue("order.setPaid", { orderMsgId, sysOrderId: orderId, paid: val, date: date || todayIso(), note: note || "" });
    }

    function queueOrderUpdate({ visitId, sysOrderId, total, paid, dueDate, notes, items, date }) {
      const orderMsgId = visitId ? String(visitId).toLowerCase() : null;
      const orderId = Number(sysOrderId) > 0 ? Number(sysOrderId) : null;
      if (!orderMsgId && !orderId) return null;
      // نبدّل أي تعديل قديم لنفس الطلب لسه ما اتبعتش
      st.outbox = st.outbox.filter(
        (x) =>
          !(
            x.kind === "order.update" &&
            ((orderMsgId && x.payload.orderMsgId === orderMsgId) || (orderId && Number(x.payload.sysOrderId) === orderId))
          )
      );
      const payload = {
        orderMsgId,
        sysOrderId: orderId,
        date: date || todayIso(),
      };
      if (total !== undefined && total !== null) payload.total = Math.max(0, num(total));
      if (paid !== undefined && paid !== null) payload.paid = Math.max(0, num(paid));
      if (dueDate !== undefined) payload.dueDate = dueDate || null;
      if (notes !== undefined) payload.notes = String(notes || "").trim();
      if (Array.isArray(items) && items.length) {
        payload.items = items.map((it) => ({
          price: Math.max(0, num(it.price)),
          tailorFee: it.tailorFee !== undefined && it.tailorFee !== "" ? Math.max(0, num(it.tailorFee)) : undefined,
          notes: it.notes !== undefined ? String(it.notes || "").trim() : undefined,
        }));
      }
      return queue("order.update", payload);
    }

    function queueOrderDeliver({ visitId, sysOrderId, customer, deliverAll, date }) {
      const d = date || todayIso();
      const orderMsgId = visitId ? String(visitId).toLowerCase() : null;
      const orderId = Number(sysOrderId) > 0 ? Number(sysOrderId) : null;
      if (orderMsgId || orderId) {
        st.outbox = st.outbox.filter(
          (x) =>
            !(
              x.kind === "order.deliver" &&
              ((orderMsgId && x.payload.orderMsgId === orderMsgId) || (orderId && Number(x.payload.sysOrderId) === orderId))
            )
        );
        return queue("order.deliver", { orderMsgId, sysOrderId: orderId, date: d });
      }
      if (deliverAll && customer) {
        return queue("order.deliver", {
          deliverAll: true,
          customerSysId: customer.sysId || null,
          appId: customer.id || null,
          phone: toSystemPhone(customer.phone || "") || null,
          name: String(customer.name || "").trim() || null,
          date: d,
        });
      }
      return null;
    }

    /**
     * sale = { date, customerName, customerPhone, notes, lines: [{fabricId, fabricName, sku, typeName, meters, unitPrice, unitCost, revenue, cost, profit}] }
     */
    function queueSale(sale) {
      const msgId = uuid();
      const lines = (sale.lines || []).map((l) => ({
        fabricId: Number(l.fabricId),
        meters: num(l.meters),
        unitPrice: num(l.unitPrice),
      }));
      const payload = {
        date: sale.date || todayIso(),
        customerName: String(sale.customerName || "").trim() || null,
        customerPhone: toSystemPhone(sale.customerPhone || "") || null,
        notes: String(sale.notes || "").trim() || null,
        lines,
      };
      // نسخة محلية مؤقتة عشان تظهر فوراً في سجل المبيعات لحد ما كمبيوتر المحل يسجلها
      st.pendingSales = st.pendingSales || {};
      const totalQty = Math.round((sale.lines || []).reduce((a, l) => a + num(l.meters) * 100, 0));
      const revenue = Math.round((sale.lines || []).reduce((a, l) => a + num(l.revenue) * 100, 0));
      const cost = Math.round((sale.lines || []).reduce((a, l) => a + num(l.cost) * 100, 0));
      st.pendingSales[msgId] = {
        id: null,
        app_msg_id: msgId,
        invoice_no: "مستني السيستم",
        business_date: payload.date,
        created_at: new Date().toISOString().replace("T", " ").slice(0, 19),
        customer_name: payload.customerName,
        customer_phone: payload.customerPhone,
        total_qty: totalQty,
        revenue,
        cost,
        profit: revenue - cost,
        reversal_of_id: null,
        reversal_of_no: null,
        reversed_by_id: null,
        reversed_by_no: null,
        reversal_reason: null,
        notes: payload.notes,
        fabric_names: (sale.lines || []).map((l) => l.fabricName).filter(Boolean).join("، "),
        lines: (sale.lines || []).map((l, idx) => ({
          id: idx + 1,
          fabric_id: Number(l.fabricId),
          fabric_name: l.fabricName || "",
          sku: l.sku || "",
          type_name: l.typeName || "",
          qty: Math.round(num(l.meters) * 100),
          unit_price: Math.round(num(l.unitPrice) * 100),
          unit_cost: Math.round(num(l.unitCost) * 100),
          revenue: Math.round(num(l.revenue) * 100),
          cost: Math.round(num(l.cost) * 100),
          profit: Math.round(num(l.profit) * 100),
        })),
        _pending: true,
      };
      // تحديث محلي سريع للأمتار المتاحة لحد المزامنة الجاية
      for (const l of lines) {
        const f = (st.fabrics || []).find((x) => x.id === l.fabricId);
        if (f) f.available = Math.max(0, Math.round((f.available - l.meters) * 100) / 100);
      }
      queue("sale.create", payload, msgId);
      changed();
      return msgId;
    }

    function queueSaleReverse(saleId, saleMsgId, date, reason) {
      const msgId = queue("sale.reverse", {
        saleId: saleId || null,
        saleMsgId: saleMsgId || null,
        date: date || todayIso(),
        reason: String(reason || "").trim() || "إلغاء من تطبيق الموبايل",
      });
      changed();
      return msgId;
    }

    function saleInfo(msgId) {
      if (!msgId) return null;
      if (st.outbox.some((m) => m.msgId === msgId)) return { state: "outbox", label: "مستني النت عشان يتبعت للسيستم", tone: "wait" };
      const r = st.results[msgId];
      if (r && r.state === "REJECTED") return { state: "rejected", label: `السيستم رفض الفاتورة: ${r.error || ""}`, tone: "bad" };
      if (r && r.state === "DONE" && r.result) return { state: "done", label: `في السيستم: ${r.result.invoiceNo}`, tone: "good", invoiceNo: r.result.invoiceNo };
      if (st.watch[msgId]) return { state: "sent", label: "وصل السحابة، مستني كمبيوتر المحل يسجله", tone: "wait" };
      return null;
    }

    function sales() {
      const remote = st.sales || [];
      const syncedMsgIds = new Set(remote.map((s) => s.app_msg_id && String(s.app_msg_id).toLowerCase()).filter(Boolean));
      const pending = Object.values(st.pendingSales || {}).filter((p) => {
        const id = String(p.app_msg_id || "").toLowerCase();
        if (syncedMsgIds.has(id)) return false;
        const r = st.results[id];
        if (r && r.state === "REJECTED") return false;
        return true;
      });
      return [...pending, ...remote];
    }

    function queueExpense(exp) {
      const msgId = uuid();
      const amount = num(exp.amount);
      const payload = {
        categoryId: exp.categoryId ? Number(exp.categoryId) : null,
        categoryName: String(exp.categoryName || "").trim() || null,
        name: String(exp.name || "").trim() || String(exp.categoryName || "").trim() || "مصروف",
        amount,
        date: exp.date || todayIso(),
        notes: String(exp.notes || "").trim() || null,
      };
      st.pendingExpenses = st.pendingExpenses || {};
      st.pendingExpenses[msgId] = {
        id: null,
        app_msg_id: msgId,
        expense_no: "مستني السيستم",
        category_id: payload.categoryId,
        category_name: payload.categoryName || "مصروف",
        name: payload.name,
        amount: Math.round(amount * 100),
        business_date: payload.date,
        created_at: new Date().toISOString().replace("T", " ").slice(0, 19),
        reversal_of_id: null,
        reversed_by_id: null,
        reversal_reason: null,
        notes: payload.notes,
        _pending: true,
      };
      queue("expense.create", payload, msgId);
      changed();
      return msgId;
    }

    function queueExpenseReverse(expenseId, expenseMsgId, date, reason) {
      const msgId = queue("expense.reverse", {
        expenseId: expenseId || null,
        expenseMsgId: expenseMsgId || null,
        date: date || todayIso(),
        reason: String(reason || "").trim() || "إلغاء من تطبيق الموبايل",
      });
      changed();
      return msgId;
    }

    function queueExpenseCategory(name) {
      const clean = String(name || "").trim();
      if (!clean) return null;
      st.expenseCategories = st.expenseCategories || [];
      if (!st.expenseCategories.some((c) => c.name === clean)) {
        st.expenseCategories.push({ id: null, name: clean, is_system: 0 });
      }
      const msgId = queue("expense.category.save", { name: clean });
      changed();
      return msgId;
    }

    function expenseInfo(msgId) {
      if (!msgId) return null;
      if (st.outbox.some((m) => m.msgId === msgId)) return { state: "outbox", label: "مستني النت عشان يتبعت للسيستم", tone: "wait" };
      const r = st.results[msgId];
      if (r && r.state === "REJECTED") return { state: "rejected", label: `السيستم رفض المصروف: ${r.error || ""}`, tone: "bad" };
      if (r && r.state === "DONE" && r.result) return { state: "done", label: `في السيستم: ${r.result.expenseNo}`, tone: "good", expenseNo: r.result.expenseNo };
      if (st.watch[msgId]) return { state: "sent", label: "وصل السحابة، مستني كمبيوتر المحل يسجله", tone: "wait" };
      return null;
    }

    function expenseCategories() {
      return st.expenseCategories || [];
    }

    function expenses() {
      const remote = st.expenses || [];
      const syncedIds = new Set(remote.map((e) => e.app_msg_id && String(e.app_msg_id).toLowerCase()).filter(Boolean));
      const pending = Object.values(st.pendingExpenses || {}).filter((p) => {
        const id = String(p.app_msg_id || "").toLowerCase();
        if (syncedIds.has(id)) return false;
        const r = st.results[id];
        if (r && r.state === "REJECTED") return false;
        return true;
      });
      return [...pending, ...remote];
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
        return { state: "done", label: `في السيستم ${o.orderNo} — ${labels[o.status] || o.status}`, tone: o.status === "CANCELLED" ? "bad" : "good", orderNo: o.orderNo, status: o.status, paid: o.paid / 100, remaining: o.remaining / 100 };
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
        schema: st.schema,
        pending: st.outbox.length,
        waiting: Object.keys(st.watch).length,
        lastSyncAt: st.lastSyncAt,
        lastError: st.lastError,
        fabricsAt: st.fabricsAt,
        salesAt: st.salesAt,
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
      const localVisitIds = [];
      for (const c of adapter.getCustomers() || []) {
        for (const tx of c.transactions || []) {
          if (tx && tx.visitId) localVisitIds.push(String(tx.visitId).toLowerCase());
        }
      }
      const orderIds = Object.keys(st.orders)
        .concat(localVisitIds)
        .concat(
          Object.entries(st.results)
            .filter(([, r]) => r.kind === "order.create" && r.state === "DONE")
            .map(([id]) => id)
        );
      const watchIds = Object.keys(st.watch).concat(sending.map((m) => m.msgId));
      const useV2 = st.schema != null && st.schema >= 12;
      const useV3 = st.schema != null && st.schema >= 13;
      const reqs = [{ name: "ping" }];
      for (const m of sending) {
        reqs.push({ name: "send", params: { msgId: m.msgId, device: adapter.device || "", kind: m.kind, payload: JSON.stringify(m.payload) } });
      }
      reqs.push({ name: "results", params: { ids: JSON.stringify([...new Set(watchIds)]) } });
      reqs.push({ name: "orders", params: { ids: JSON.stringify([...new Set(orderIds)].slice(-1000)) } });
      reqs.push({ name: useV2 ? "fabrics_v2" : "fabrics" });
      if (useV2) reqs.push({ name: "sales" });
      if (useV3) {
        reqs.push({ name: "expense_categories" });
        reqs.push({ name: "expenses" });
      }
      reqs.push({ name: "customers", params: { mark: st.mark || EMPTY_MARK } });
      reqs.push({ name: "deleted", params: { mark: st.delMark || EMPTY_MARK } });
      reqs.push({ name: "customer_orders" });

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
      const prevSchema = st.schema;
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
        const p = m.payload || {};
        const appId = p.appId || (p.customer && p.customer.appId) || null;
        const sysId = p.sysId || p.customerSysId || (p.customer && p.customer.sysId) || null;
        const orderMsgId = p.orderMsgId ? String(p.orderMsgId).toLowerCase() : null;
        const sysOrderId = Number(p.sysOrderId) > 0 ? Number(p.sysOrderId) : null;
        st.watch[m.msgId] = {
          kind: m.kind,
          createdAt: m.createdAt,
          appId: appId ? Number(appId) : null,
          sysId: sysId ? Number(sysId) : null,
          orderMsgId,
          sysOrderId,
        };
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
          links.push({ appId: Number(w.appId), customerId: Number(result.customerId), uid: result.uid ? String(result.uid).toLowerCase() : null });
        }
        if (r.state === "DONE" && (r.kind === "customer.save" || r.kind === "customer.delete" || r.kind === "order.setPaid" || r.kind === "order.update" || r.kind === "order.deliver" || r.kind === "sale.reverse")) delete st.results[id]; // مش محتاجينها تاني
      }
      // 3) حالة الطلبات في السيستم
      for (const o of res[i++] || []) {
        st.orders[String(o.msg_id).toLowerCase()] = { id: Number(o.id), orderNo: o.order_no, status: o.status, paid: Number(o.paid || 0), remaining: Number(o.remaining || 0) };
      }
      // 4) الأقمشة
      const fab = res[i++] || [];
      st.fabrics = fab.map((f) => ({
        id: f.id,
        sku: f.sku,
        name: f.name,
        type: f.type_name || "",
        price: f.sell_price == null ? null : f.sell_price / 100,
        available: (f.available_cm || 0) / 100,
        stockQty: f.stock_cm != null ? Number(f.stock_cm) : Math.round((f.available_cm || 0)),
        stockValue: f.stock_value != null ? Number(f.stock_value) : 0,
        avgCost: f.avg_cost != null ? Number(f.avg_cost) : 0,
      }));
      st.fabricsAt = new Date().toISOString();
      // 4b) مبيعات القماش من السيستم (نسخة 12+)
      if (useV2) {
        const rawSales = res[i++] || [];
        st.sales = rawSales.map((s) => {
          let lines = [];
          try {
            lines = s.lines_json ? JSON.parse(s.lines_json) : [];
          } catch (_) {
            lines = [];
          }
          return {
            id: s.id,
            invoice_no: s.invoice_no,
            customer_id: s.customer_id,
            customer_name: s.customer_name,
            customer_phone: s.customer_phone,
            business_date: s.business_date,
            created_at: s.created_at,
            total_qty: Number(s.total_qty || 0),
            revenue: Number(s.revenue || 0),
            cost: Number(s.cost || 0),
            profit: Number(s.profit || 0),
            reversal_of_id: s.reversal_of_id,
            reversal_of_no: s.reversal_of_no,
            reversed_by_id: s.reversed_by_id,
            reversed_by_no: s.reversed_by_no,
            reversal_reason: s.reversal_reason,
            notes: s.notes,
            app_msg_id: s.app_msg_id ? String(s.app_msg_id).toLowerCase() : null,
            source: s.source || "SALE",
            fabric_names: s.fabric_names || "",
            lines,
          };
        });
        st.salesAt = new Date().toISOString();
        // الفواتير المؤقتة اللي اتسجلت فعلاً في السيستم نشيلها من pendingSales
        if (st.pendingSales) {
          const syncedIds = new Set(st.sales.map((s) => s.app_msg_id).filter(Boolean));
          for (const k of Object.keys(st.pendingSales)) {
            if (syncedIds.has(k.toLowerCase())) delete st.pendingSales[k];
          }
        }
      }
      // 4c) المصروفات وبنودها من السيستم (نسخة 13+)
      if (useV3) {
        const rawCats = res[i++] || [];
        st.expenseCategories = rawCats.map((c) => ({ id: c.id, name: c.name, is_system: c.is_system }));
        const rawExp = res[i++] || [];
        st.expenses = rawExp.map((e) => ({
          id: e.id,
          expense_no: e.expense_no,
          category_id: e.category_id,
          category_name: e.category_name,
          name: e.name,
          amount: Number(e.amount || 0),
          business_date: e.business_date,
          created_at: e.created_at,
          reversal_of_id: e.reversal_of_id,
          reversed_by_id: e.reversed_by_id,
          reversal_reason: e.reversal_reason,
          notes: e.notes,
          app_msg_id: e.app_msg_id ? String(e.app_msg_id).toLowerCase() : null,
        }));
        st.expensesAt = new Date().toISOString();
        if (st.pendingExpenses) {
          const syncedIds = new Set(st.expenses.map((e) => e.app_msg_id).filter(Boolean));
          for (const k of Object.keys(st.pendingExpenses)) {
            if (syncedIds.has(k.toLowerCase())) delete st.pendingExpenses[k];
          }
        }
      }
      // 5) العملاء من السيستم
      const rows = res[i++] || [];
      await mergeCustomers(rows, links);
      if (rows.length) st.mark = rows[rows.length - 1].rv;
      // 6) العملاء اللي اتمسحوا أو اتدمجوا في السيستم (بعد العملاء، عشان اللي اتدمج يكون اتربط بالعميل اللي فضل)
      const gone = res[i++] || [];
      await removeDeleted(gone);
      if (gone.length) st.delMark = gone[gone.length - 1].rv;
      // 6b) طلبات التفصيل من السيستم: تربط وتحدّث معاملات كل عميل في التطبيق عشان ما تضيعش بعد التثبيت أو المزامنة
      const customerOrders = res[i++] || [];
      await mergeOrders(customerOrders);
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
      if (more || st.outbox.length || (!useV2 && st.schema >= 12 && prevSchema !== st.schema) || (!useV3 && st.schema >= 13 && prevSchema !== st.schema)) kick();
      return { sent: sending.length, customers: rows.length };
    }

    /** دمج بيانات ومعاملات نسخة مكررة من نفس العميل داخل النسخة الأساسية من غير ما يضيع أي مقاس أو طلب. */
    function absorbDuplicate(primary, dup) {
      if (!primary || !dup || primary === dup) return;
      const mergedMeas = { ...parseMeasurements(null), ...(primary.measurements || {}) };
      for (const k of MEASUREMENT_KEYS) {
        if (!mergedMeas[k] && dup.measurements && dup.measurements[k]) mergedMeas[k] = String(dup.measurements[k]);
      }
      primary.measurements = mergedMeas;
      for (const fk of ["phone", "notes", "jacketNotes", "trouserNotes", "jacketTailor", "trouserTailor", "shirtTailor"]) {
        if (!primary[fk] && dup[fk]) primary[fk] = dup[fk];
      }
      primary.transactions = Array.isArray(primary.transactions) ? primary.transactions : [];
      for (const tx of dup.transactions || []) {
        const vId = tx.visitId ? String(tx.visitId).toLowerCase() : "";
        const sId = Number(tx.sysOrderId || 0) || null;
        const exists = primary.transactions.some(
          (t) =>
            t.id === tx.id ||
            (sId && Number(t.sysOrderId) === sId) ||
            (vId && t.visitId && String(t.visitId).toLowerCase() === vId)
        );
        if (!exists) primary.transactions.push({ ...tx });
      }
    }

    /** عملاء السيستم يدخلوا التطبيق، أو يتربطوا بعميل موجود بنفس الرقم. */
    async function mergeCustomers(rows, links) {
      const local = (adapter.getCustomers() || []).slice();
      const byId = new Map(local.map((c) => [Number(c.id), c]));
      const changedList = new Map();
      const pendingFor = (appId, sysId) => {
        const aid = Number(appId || 0);
        const sid = Number(sysId || 0);
        if (
          st.outbox.some((m) => {
            const p = m.payload || {};
            const pApp = Number(p.appId || (p.customer && p.customer.appId) || 0);
            const pSys = Number(p.sysId || (p.customer && p.customer.sysId) || 0);
            return (aid > 0 && pApp === aid) || (sid > 0 && pSys === sid);
          })
        ) {
          return true;
        }
        return Object.values(st.watch || {}).some(
          (w) =>
            w &&
            (w.kind === "customer.save" || w.kind === "order.create") &&
            ((aid > 0 && Number(w.appId || 0) === aid) || (sid > 0 && Number(w.sysId || 0) === sid))
        );
      };

      // نتايج الرسايل: عميل التطبيق اتسجل في السيستم برقم كذا
      for (const l of links) {
        const c = byId.get(Number(l.appId));
        if (!c) continue;
        if (Number(c.sysId) !== Number(l.customerId) || (l.uid && c.sysUid !== l.uid)) {
          c.sysId = Number(l.customerId);
          if (l.uid) c.sysUid = l.uid;
          changedList.set(c.id, c);
        }
      }

      const dropped = [];
      for (const r of rows) {
        const sysId = Number(r.id);
        const appId = r.app_id != null && Number(r.app_id) > 0 ? Number(r.app_id) : null;
        const uid = String(r.uid || "").toLowerCase();
        const byApp = appId ? byId.get(appId) || null : null;
        const byUid = local.find((x) => x.sysUid === uid && !dropped.includes(x.id)) || null;
        const bySys = local.find((x) => Number(x.sysId) === sysId && !dropped.includes(x.id)) || null;
        const bySynthetic = byId.get(SYS_ID_BASE + sysId) || null;
        // عميل التطبيق نفسه أولى (بعد الدمج في السيستم، العميل اللي فضل بياخد رقم التطبيق)
        let c = byApp || byUid || bySys || bySynthetic;
        // لو في نسخة مكررة تانية لنفس العميل، ندمج مقاساتها ومعاملاتها في النسخة الأساسية قبل ما نشيلها
        for (const dup of [byUid, bySys, bySynthetic]) {
          if (dup && dup !== c && !dropped.includes(dup.id)) {
            absorbDuplicate(c, dup);
            dropped.push(dup.id);
          }
        }
        let linkedByPhone = false;
        if (!c && phoneKey(r.phone)) {
          c = local.find((x) => !x.sysUid && !dropped.includes(x.id) && phoneKey(x.phone) === phoneKey(r.phone)) || null;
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
          c = Object.assign({ id: appId || SYS_ID_BASE + sysId, createdAt: todayIso(), deliveryDate: "", transactions: [] }, fields, { sysId, sysUid: uid });
          local.push(c);
          byId.set(Number(c.id), c);
          changedList.set(c.id, c);
          continue;
        }
        c.sysId = sysId;
        c.sysUid = uid;
        if (!pendingFor(c.id, sysId) && !linkedByPhone) {
          // التعديل اللي في السيستم هو الأحدث، لكن عمرنا ما نمسح مقاس أو ملاحظة موجودة على الموبايل بقيمة فاضية
          const mergedMeas = { ...parseMeasurements(null), ...(c.measurements || {}) };
          for (const k of MEASUREMENT_KEYS) {
            if (fields.measurements[k]) mergedMeas[k] = fields.measurements[k];
          }
          fields.measurements = mergedMeas;
          for (const fk of ["notes", "jacketNotes", "trouserNotes", "jacketTailor", "trouserTailor", "shirtTailor"]) {
            if (!fields[fk] && c[fk]) fields[fk] = c[fk];
          }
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

    /** تنظيف أي نسخة مكررة (مصطنعة من المزامنة) لطلب موجود أصلاً عند العميل، ونقل بيانات الربط للطلب الأصلي. */
    function deduplicateCustomerTransactions(c, now) {
      const txs = Array.isArray(c.transactions) ? c.transactions : [];
      if (txs.length < 2) return [];
      const isSynthetic = (t) =>
        Number(t.id) >= SYS_ID_BASE || String(t.note || "").startsWith("متزامن من السيستم");
      const reals = txs.filter((t) => !isSynthetic(t));
      const syns = txs.filter((t) => isSynthetic(t));
      const droppedIds = [];
      const usedRealIds = new Set();

      // 1) لو فيه طلب مصطنع بيطابق طلب محلي أصلي (بنفس sysOrderId أو visitId أو نفس السعر الكلي) ندمجه في الأصلي ونشيل المصطنع
      for (const syn of syns) {
        const sOrder = Number(syn.sysOrderId || 0) || (Number(syn.id) >= SYS_ID_BASE ? Number(syn.id) - SYS_ID_BASE : 0);
        const sVisit = syn.visitId ? String(syn.visitId).toLowerCase() : "";
        const sTotal = Number(syn.total || 0);
        const sPaid = Number(syn.paid || 0);
        let match =
          reals.find((r) => !usedRealIds.has(r.id) && sOrder > 0 && Number(r.sysOrderId) === sOrder) ||
          reals.find((r) => !usedRealIds.has(r.id) && sVisit && r.visitId && String(r.visitId).toLowerCase() === sVisit) ||
          reals.find(
            (r) =>
              !usedRealIds.has(r.id) &&
              (!r.sysOrderId || Number(r.sysOrderId) === sOrder) &&
              sTotal > 0 &&
              Math.abs(Number(r.total || 0) - sTotal) < 0.01 &&
              (r.date === syn.date || Math.abs(Number(r.paid || 0) - sPaid) < 0.01)
          ) ||
          reals.find(
            (r) =>
              !usedRealIds.has(r.id) &&
              (!r.sysOrderId || Number(r.sysOrderId) === sOrder) &&
              sTotal > 0 &&
              Math.abs(Number(r.total || 0) - sTotal) < 0.01
          );
        if (match) {
          usedRealIds.add(match.id);
          if (sOrder > 0 && !match.sysOrderId) match.sysOrderId = sOrder;
          if (syn.orderNo && !match.orderNo) match.orderNo = syn.orderNo;
          if (sVisit && !match.visitId) match.visitId = sVisit;
          if (syn.status && !match.status) match.status = syn.status;
          match.updatedAt = now;
          droppedIds.push(syn.id);
        }
      }

      // 2) لو فيه طلبين مصطنعين بنفس sysOrderId أو visitId نشيل الزيادة
      const seenSynOrder = new Set();
      const seenSynVisit = new Set();
      for (const syn of syns) {
        if (droppedIds.includes(syn.id)) continue;
        const sOrder = Number(syn.sysOrderId || 0);
        const sVisit = syn.visitId ? String(syn.visitId).toLowerCase() : "";
        if ((sOrder > 0 && seenSynOrder.has(sOrder)) || (sVisit && seenSynVisit.has(sVisit))) {
          droppedIds.push(syn.id);
          continue;
        }
        if (sOrder > 0) seenSynOrder.add(sOrder);
        if (sVisit) seenSynVisit.add(sVisit);
      }

      if (droppedIds.length) {
        const dropSet = new Set(droppedIds);
        c.transactions = txs.filter((t) => !dropSet.has(t.id));
        c._dropTxIds = Array.from(new Set([...(c._dropTxIds || []), ...droppedIds]));
      }
      return droppedIds;
    }

    /** طلبات التفصيل في السيستم تتطابق وتظهر في ملف العميل على الموبايل (حتى لو اتعملت من السيستم أو قبل إعادة تثبيت التطبيق). */
    async function mergeOrders(orderRows) {
      const local = (adapter.getCustomers() || []).slice();
      const changedList = new Map();
      const now = new Date().toISOString();

      // أولاً: تنظيف أي تكرارات حصلت قبل كده عند أي عميل
      for (const c of local) {
        const dropped = deduplicateCustomerTransactions(c, now);
        if (dropped.length) changedList.set(c.id, c);
      }

      if (!Array.isArray(orderRows) || !orderRows.length) {
        if (changedList.size) await adapter.upsertCustomers([...changedList.values()]);
        return;
      }

      const bySysId = new Map();
      for (const c of local) {
        if (c.sysId != null && Number(c.sysId) > 0) bySysId.set(Number(c.sysId), c);
        if (Number(c.id) >= SYS_ID_BASE) {
          const derived = Number(c.id) - SYS_ID_BASE;
          if (derived > 0 && !bySysId.has(derived)) bySysId.set(derived, c);
        }
      }
      const hasPendingOrderAction = (visitId, orderId, custSysId) => {
        const vid = visitId ? String(visitId).toLowerCase() : "";
        const oid = Number(orderId || 0);
        const csid = Number(custSysId || 0);
        if (
          st.outbox.some(
            (m) =>
              (m.kind === "order.setPaid" || m.kind === "order.payment" || m.kind === "order.deliver" || m.kind === "order.update") &&
              m.payload &&
              ((vid && String(m.payload.orderMsgId || "").toLowerCase() === vid) ||
                (oid > 0 && Number(m.payload.sysOrderId || 0) === oid) ||
                (m.kind === "order.deliver" && m.payload.deliverAll && (!csid || !m.payload.customerSysId || Number(m.payload.customerSysId) === csid)))
          )
        ) {
          return true;
        }
        return Object.values(st.watch || {}).some((w) => {
          if (!w) return false;
          if (w.kind !== "order.setPaid" && w.kind !== "order.payment" && w.kind !== "order.deliver" && w.kind !== "order.update") return false;
          if (vid && w.orderMsgId && String(w.orderMsgId).toLowerCase() === vid) return true;
          if (oid > 0 && Number(w.sysOrderId || 0) === oid) return true;
          // Legacy watch entries without orderMsgId/sysOrderId or deliverAll: protect conservatively
          return !w.orderMsgId && !w.sysOrderId;
        });
      };

      for (const o of orderRows) {
        const orderId = Number(o.id);
        const custSysId = Number(o.customer_id);
        if (!(orderId > 0) || !(custSysId > 0)) continue;
        const msgId = o.msg_id ? String(o.msg_id).toLowerCase() : "";
        const rawTotalEgp = Math.round(Number(o.suit_price || 0)) / 100;
        const paidEgp = Math.round(Number(o.paid || 0)) / 100;
        const remEgp = Math.round(Number(o.remaining || 0)) / 100;
        // للطلبات المكتملة/المسلّمة: paid + remaining يساوي الإيراد الفعلي بعد أي تسوية أو خصم
        const totalEgp =
          o.status === "COMPLETED" || o.status === "DELIVERED"
            ? Math.max(0, Math.round(Number(o.paid || 0) + Number(o.remaining || 0)) / 100)
            : rawTotalEgp;
        if (msgId) {
          st.orders[msgId] = {
            id: orderId,
            orderNo: o.order_no || "",
            status: o.status || "PENDING",
            paid: Number(o.paid || 0),
            remaining: Number(o.remaining || 0),
          };
        }
        const c = bySysId.get(custSysId);
        if (!c) continue;
        c.transactions = Array.isArray(c.transactions) ? c.transactions : [];
        // 1) مطابقة مباشرة برقم الطلب في السيستم أو رقم الزيارة
        let existing = c.transactions.find(
          (t) =>
            Number(t.sysOrderId) === orderId ||
            t.id === SYS_ID_BASE + orderId ||
            (msgId && t.visitId && String(t.visitId).toLowerCase() === msgId)
        );
        // 2) مطابقة طلب محلي قديم غير مربوط له نفس الإجمالي (بدلاً من إنشاء نسخة مكررة)
        if (!existing && totalEgp > 0) {
          const unlinked = c.transactions.filter(
            (t) => !t.sysOrderId && Number(t.id) < SYS_ID_BASE && (!msgId || !t.visitId) && Math.abs(Number(t.total || 0) - totalEgp) < 0.01
          );
          existing =
            unlinked.find((t) => t.date === o.order_date && Math.abs(Number(t.paid || 0) - paidEgp) < 0.01) ||
            unlinked.find((t) => t.date === o.order_date || Math.abs(Number(t.paid || 0) - paidEgp) < 0.01) ||
            unlinked[0] ||
            null;
        }
        if (existing) {
          let dirty = false;
          if (Number(existing.sysOrderId) !== orderId) {
            existing.sysOrderId = orderId;
            dirty = true;
          }
          if (o.order_no && existing.orderNo !== o.order_no) {
            existing.orderNo = o.order_no;
            dirty = true;
          }
          if (msgId && !existing.visitId) {
            existing.visitId = msgId;
            dirty = true;
          }
          if (!hasPendingOrderAction(existing.visitId, orderId, custSysId)) {
            const nextStatus = o.status || "PENDING";
            if (existing.status !== nextStatus) {
              existing.status = nextStatus;
              dirty = true;
            }
            if (nextStatus === "CANCELLED") {
              if (Number(existing.total || 0) !== 0 || Number(existing.paid || 0) !== 0) {
                existing.total = 0;
                existing.paid = 0;
                dirty = true;
              }
            } else {
              if (Math.abs(Number(existing.paid || 0) - paidEgp) > 0.001) {
                existing.paid = paidEgp;
                dirty = true;
              }
              if (totalEgp > 0 && Math.abs(Number(existing.total || 0) - totalEgp) > 0.001) {
                existing.total = totalEgp;
                if (Array.isArray(existing.items) && existing.items.length === 1) {
                  existing.items[0].price = totalEgp;
                }
                dirty = true;
              }
            }
          }
          if (dirty) {
            existing.updatedAt = now;
            changedList.set(c.id, c);
          }
        } else {
          if (o.status === "CANCELLED") continue;
          const newTx = {
            id: SYS_ID_BASE + orderId,
            date: o.order_date || todayIso(),
            item: o.order_no ? `طلب تفصيل ${o.order_no}` : "طلب تفصيل",
            fabric: "",
            meters: "",
            total: totalEgp,
            paid: paidEgp,
            note: o.order_no ? `متزامن من السيستم (${o.order_no})` : "متزامن من السيستم",
            sysOrderId: orderId,
            orderNo: o.order_no || "",
            status: o.status || "PENDING",
            updatedAt: now,
          };
          if (msgId) newTx.visitId = msgId;
          c.transactions.push(newTx);
          changedList.set(c.id, c);
        }
        void remEgp;
      }
      if (changedList.size) await adapter.upsertCustomers([...changedList.values()]);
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
      queueSetPaid,
      queueOrderUpdate,
      queueOrderDeliver,
      queueSale,
      queueSaleReverse,
      queueExpense,
      queueExpenseReverse,
      queueExpenseCategory,
      orderInfo,
      saleInfo,
      expenseInfo,
      fabrics,
      fabric,
      sales,
      expenseCategories,
      expenses,
      status,
      markRejectionsSeen,
      setConfigured,
      resetLink,
      newId: uuid,
    };
  }

  global.AlMostafaCloud = { create, SYS_ID_BASE, MEASUREMENT_KEYS, phoneKey, nameKey, toSystemPhone, toAppPhone, uuid };
})(typeof window !== "undefined" ? window : globalThis);
