"use strict";

const JACKET_MEASUREMENTS = [
  ["chest", "الصدر"],
  ["belly", "بطن"],
  ["shoulder", "كتف"],
  ["sleeve", "كم"],
  ["jacketLen", "طول"],
  ["neck", "ياقة"],
];

const TROUSER_MEASUREMENTS = [
  ["waist", "وسط"],
  ["seat", "هنش"],
  ["thigh", "فخد"],
  ["trouserLen", "طول"],
  ["leg", "رجل"],
  ["fly", "بتلته"],
];

const MEASUREMENT_LABELS = [...JACKET_MEASUREMENTS, ...TROUSER_MEASUREMENTS];

const DB = window.AlMostafaDB;
const Drive = window.AlMostafaDrive;

const state = {
  db: DB.emptyDatabase(),
  selectedCustomerId: null,
  selectMode: false, // تحديد أكتر من عميل للمسح
  picked: new Set(),
  section: "tailoring", // "tailoring" | "fabrics"
  editingPaid: null, // { customerId, op }
};

let salesView = null;
let expensesView = null;

const FALLBACK_TAILORING_PRODUCTS = [
  { name: "بدلة", fee: 0 },
  { name: "جلابية", fee: 0 },
  { name: "بنطلون", fee: 0 },
  { name: "جاكيت", fee: 0 },
  { name: "قميص", fee: 0 },
  { name: "بليزر", fee: 0 },
];

function getTailoringProducts() {
  const list = state.db && state.db.settings && state.db.settings.tailoringProducts;
  return Array.isArray(list) && list.length ? list : FALLBACK_TAILORING_PRODUCTS;
}

/** تجميع معاملات العميل بحيث أي طلب فيه أكتر من قطعة (أو معاملات قديمة في نفس اليوم) يظهر كعملية واحدة. */
function groupCustomerOperations(transactions) {
  const ops = [];
  const byKey = new Map();
  for (const tx of transactions || []) {
    if (Array.isArray(tx.items) && tx.items.length) {
      ops.push({ visitId: tx.visitId || null, txs: [tx] });
      continue;
    }
    // المعاملات القديمة اللي اتسجلت قطعة قطعة في نفس اليوم تتجمع في عملية واحدة
    const grpKey = tx.date ? `d:${tx.date}` : tx.visitId ? `v:${tx.visitId}` : `t:${tx.id}`;
    let grp = byKey.get(grpKey);
    if (!grp) {
      grp = { visitId: tx.visitId || null, txs: [] };
      byKey.set(grpKey, grp);
      ops.push(grp);
    }
    if (!grp.visitId && tx.visitId) grp.visitId = tx.visitId;
    grp.txs.push(tx);
  }
  return ops
    .map((g) => {
      const first = g.txs[0];
      let items = [];
      for (const tx of g.txs) {
        if (Array.isArray(tx.items) && tx.items.length) {
          items.push(...tx.items);
        } else {
          items.push({
            itemType: tx.item || "أخرى",
            fabricSource: tx.fabricSource || "STORE",
            fabricId: tx.fabricId || null,
            fabricName: tx.fabric || "",
            meters: tx.meters || "",
            price: Number(tx.total || 0),
            tailorFee: Number(tx.tailorFee || 0),
            notes: tx.note || "",
            visitId: tx.visitId || null,
          });
        }
      }
      const total = Math.round(g.txs.reduce((a, t) => a + Number(t.total || 0), 0) * 100) / 100;
      const paid = Math.round(g.txs.reduce((a, t) => a + Number(t.paid || 0), 0) * 100) / 100;
      const balance = Math.round((total - paid) * 100) / 100;
      const title =
        items.length > 1 && window.AlMostafaForms && window.AlMostafaForms.summarizeOrderItems
          ? window.AlMostafaForms.summarizeOrderItems(items)
          : first.item || "طلب تفصيل";
      const fabrics = [...new Set(items.map((it) => it.fabricName).filter(Boolean))].join("، ");
      let sumMeters = 0;
      let hasMeters = false;
      for (const it of items) {
        const m = Number(String(it.meters || "").replace(/,/g, "."));
        if (Number.isFinite(m) && m > 0) {
          sumMeters += m;
          hasMeters = true;
        }
      }
      const notes = [...new Set(g.txs.map((t) => (t.note || "").trim()).filter(Boolean))].join(" • ");
      return {
        key: g.visitId ? `v:${g.visitId}` : `t:${first.id}`,
        primaryTx: first,
        txs: g.txs,
        visitId: g.visitId,
        date: first.date || "",
        dueDate: first.dueDate || "",
        title,
        fabric: fabrics,
        meters: hasMeters ? String(Math.round(sumMeters * 100) / 100) : first.meters || "",
        total,
        paid,
        balance,
        note: notes,
        items,
      };
    })
    .sort((a, b) => (b.date || "").localeCompare(a.date || "") || b.primaryTx.id - a.primaryTx.id);
}

const $ = (id) => document.getElementById(id);

function escapeHtml(str) {
  return String(str ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function formatMoney(num) {
  const n = Number(num || 0);
  return Number.isInteger(n) ? String(n) : n.toFixed(2);
}

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

function buildWhatsAppUrl(phone) {
  let digits = String(phone || "").replace(/[^\d]/g, "");
  if (!digits) return "";
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.startsWith("0") && digits.length === 11) {
    digits = "20" + digits.slice(1);
  }
  return `https://wa.me/${digits}`;
}

function splitPhone(phone) {
  const p = String(phone || "").trim();
  if (!p) return { code: "+20", num: "" };
  const m = p.match(/^(\+\d{1,4})\s*(.*)$/);
  if (m) return { code: m[1], num: m[2] };
  return { code: "+20", num: p };
}

function combinePhone(code, num) {
  const n = String(num || "").trim();
  if (!n) return "";
  let c = String(code || "+20").trim();
  if (c && !c.startsWith("+")) c = "+" + c;
  let cleanNum = n.replace(/\s+/g, "");
  if (c === "+20" && cleanNum.startsWith("0")) {
    cleanNum = cleanNum.slice(1);
  }
  return `${c}${cleanNum}`;
}

function nowIso() {
  return new Date().toISOString();
}

function nextId() {
  return DB.newRecordId(state.db);
}

function touchSyncMeta(ts) {
  if (!state.db.syncMeta) {
    state.db.syncMeta = { updatedAt: ts, deletedCustomers: {}, deletedTransactions: {} };
  }
  state.db.syncMeta.updatedAt = ts;
  state.db.syncMeta.deletedCustomers = state.db.syncMeta.deletedCustomers || {};
  state.db.syncMeta.deletedTransactions = state.db.syncMeta.deletedTransactions || {};
}

const icon = (name) => `<svg class="ic"><use href="#i-${name}" /></svg>`;

function showToast(msg, kind) {
  const el = $("toast");
  const isError = kind === "error";
  el.innerHTML = `<span class="toast-ic">${isError ? "!" : "✓"}</span><span>${escapeHtml(msg)}</span>`;
  el.classList.toggle("toast-error", isError);
  el.classList.remove("hidden");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.add("hidden"), 3200);
}

function showErrorBanner(msg) {
  $("error-banner-text").textContent = msg;
  $("error-banner").classList.remove("hidden");
}

function hideErrorBanner() {
  $("error-banner").classList.add("hidden");
}

function openModal(id) {
  $(id).classList.remove("hidden");
}

function closeModal(id) {
  $(id).classList.add("hidden");
}

function confirmDialog(title, message) {
  return new Promise((resolve) => {
    $("confirm-title").textContent = title;
    $("confirm-message").textContent = message;
    openModal("modal-confirm");

    const cleanup = (val) => {
      closeModal("modal-confirm");
      $("confirm-ok").onclick = null;
      $("confirm-cancel").onclick = null;
      resolve(val);
    };
    $("confirm-ok").onclick = () => cleanup(true);
    $("confirm-cancel").onclick = () => cleanup(false);
  });
}

async function persistLocalAndSync() {
  await DB.saveDatabase(state.db);
  if (Drive.isConfigured() && Drive.isSignedIn()) {
    syncWithCloud(true);
  }
}

function renderDriveStatus() {
  const configured = Drive.isConfigured();
  const signedIn = Drive.isSignedIn();

  $("gdrive-unconfigured-note").classList.toggle("hidden", configured);
  $("btn-gdrive-connect-sync").disabled = !configured;
  $("btn-gdrive-upload").disabled = !configured;
  $("btn-gdrive-restore").disabled = !configured;
  $("btn-sync-now").classList.toggle("hidden", !configured);

  const badge = $("gdrive-status-badge");
  const statusLine = $("sync-status-line");
  if (!configured) {
    badge.textContent = "غير مفعّل";
    badge.classList.remove("connected");
    $("btn-gdrive-logout").classList.add("hidden");
    statusLine.textContent = "محفوظ محلياً على الهاتف";
  } else if (signedIn) {
    badge.textContent = "متصل بحساب Google (مزامنة تلقائية)";
    badge.classList.add("connected");
    $("btn-gdrive-logout").classList.remove("hidden");
    statusLine.textContent = "متصل بالمزامنة السحابية";
  } else {
    badge.textContent = "غير متصل — اضغط للربط";
    badge.classList.remove("connected");
    $("btn-gdrive-logout").classList.add("hidden");
    statusLine.textContent = "محفوظ محلياً (اضغط مزامنة للربط)";
  }
}

let _syncBusy = false;
async function syncWithCloud(silent = true) {
  if (_syncBusy || !Drive.isConfigured()) return;
  if (silent && !Drive.isSignedIn()) return;
  _syncBusy = true;
  $("sync-status-line").textContent = "جاري المزامنة...";
  try {
    const merged = await Drive.syncWithDrive(state.db, !silent);
    state.db = merged;
    await DB.saveDatabase(state.db);
    renderDriveStatus();
    renderAll();
    if (!silent) showToast("تمت المزامنة مع الكمبيوتر بنجاح.");
  } catch (err) {
    if (!silent) showErrorBanner(err.message || "تعذرت المزامنة مع Google Drive.");
  } finally {
    _syncBusy = false;
    renderDriveStatus();
  }
}

function getCustomerTotals(customer) {
  let total = 0;
  let paid = 0;
  for (const tx of customer.transactions || []) {
    total += Number(tx.total || 0);
    paid += Number(tx.paid || 0);
  }
  return { total, paid, balance: total - paid };
}

function filterCustomers(customers, query) {
  return customers.filter((c) => {
    if (!query) return true;
    return (
      (c.name || "").toLowerCase().includes(query) ||
      (c.phone || "").toLowerCase().includes(query)
    );
  });
}

function visibleCustomers() {
  return filterCustomers(state.db.customers || [], $("customer-search").value.trim().toLowerCase());
}

function renderSelectBar(filtered) {
  // اللي اتمسح أو اختفى من القائمة ما يفضلش متحدد
  const ids = new Set((state.db.customers || []).map((c) => c.id));
  for (const id of [...state.picked]) if (!ids.has(id)) state.picked.delete(id);
  $("select-actions").classList.toggle("hidden", !state.selectMode);
  document.body.classList.toggle("selecting", state.selectMode);
  const n = state.picked.size;
  $("select-count").textContent = `${n} محدد`;
  $("btn-delete-selected").disabled = n === 0;
  $("btn-delete-selected").innerHTML = `${icon("trash")}<span>مسح</span>`;
  const here = filtered.filter((c) => state.picked.has(c.id)).length;
  const all = $("select-all");
  all.checked = filtered.length > 0 && here === filtered.length;
  all.indeterminate = here > 0 && here < filtered.length;
}

function setSelectMode(on) {
  state.selectMode = on;
  if (!on) state.picked.clear();
  renderCustomersList();
}

function renderCustomersList() {
  const query = $("customer-search").value.trim().toLowerCase();
  const customers = state.db.customers || [];
  $("customers-count").textContent = String(customers.length);

  const filtered = filterCustomers(customers, query);
  renderSelectBar(filtered);

  const container = $("customers-list");
  if (filtered.length === 0) {
    container.innerHTML = customers.length
      ? `<div class="empty-state"><p>مفيش عميل بالاسم أو الرقم ده.</p></div>`
      : `<div class="empty-state"><p>لسه مفيش عملاء.</p><button class="btn btn-gold btn-lg" type="button" data-empty-add>${icon("plus")}<span>ضيف أول عميل</span></button></div>`;
    return;
  }

  container.innerHTML = filtered
    .map((c) => {
      const { balance } = getCustomerTotals(c);
      const waUrl = buildWhatsAppUrl(c.phone);
      const picked = state.picked.has(c.id);
      const initial = escapeHtml(String(c.name || "؟").trim().charAt(0) || "؟");
      const money = balance > 0
        ? `<span class="bal-chip due">المتبقي ${formatMoney(balance)}</span>`
        : `<span class="bal-chip clear">خالص</span>`;
      const waBtn = waUrl && !state.selectMode
        ? `<button class="wa-round" type="button" data-wa-url="${escapeHtml(waUrl)}" aria-label="واتساب ${escapeHtml(c.name)}">${icon("wa")}</button>`
        : "";
      return `
        <div class="customer-item ${picked ? "picked" : ""}" data-id="${c.id}" role="button" tabindex="0">
          <div class="cust-avatar">${picked ? "✓" : initial}</div>
          <div class="cust-main">
            <div class="customer-item-name">${escapeHtml(c.name)}</div>
            <div class="customer-item-meta">
              ${c.phone ? `<span dir="ltr" class="cust-phone">${escapeHtml(c.phone)}</span>` : `<span>من غير تليفون</span>`}
              ${money}
            </div>
          </div>
          ${waBtn}
        </div>
      `;
    })
    .join("");
}

function openCustomerDetail(id) {
  state.selectedCustomerId = id;
  renderSelectedCustomer();
  $("mobile-customers-list-view").classList.add("hidden");
  $("mobile-customer-detail-view").classList.remove("hidden");
  window.scrollTo(0, 0);
}

function togglePicked(id) {
  if (state.picked.has(id)) state.picked.delete(id);
  else state.picked.add(id);
  if (state.picked.size === 0) setSelectMode(false);
  else renderCustomersList();
}

/** الضغط على العميل يفتحه، والضغط المطوّل يبدأ التحديد (زي واتساب). */
function bindCustomerListGestures() {
  const container = $("customers-list");
  let timer = null;
  let startX = 0;
  let startY = 0;
  let suppressClickUntil = 0;
  const release = () => {
    clearTimeout(timer);
    timer = null;
    container.querySelectorAll(".pressing").forEach((el) => el.classList.remove("pressing"));
  };
  container.addEventListener("pointerdown", (e) => {
    const item = e.target.closest(".customer-item");
    if (!item || e.target.closest("[data-wa-url]")) return;
    release();
    startX = e.clientX;
    startY = e.clientY;
    item.classList.add("pressing");
    timer = setTimeout(() => {
      timer = null;
      item.classList.remove("pressing");
      suppressClickUntil = Date.now() + 700;
      if (navigator.vibrate) navigator.vibrate(30);
      if (!state.selectMode) {
        state.selectMode = true;
        state.picked.clear();
      }
      state.picked.add(Number(item.dataset.id));
      renderCustomersList();
    }, 550);
  });
  container.addEventListener("pointermove", (e) => {
    if (timer && (Math.abs(e.clientX - startX) > 10 || Math.abs(e.clientY - startY) > 10)) release();
  });
  container.addEventListener("pointerup", release);
  container.addEventListener("pointercancel", release);
  container.addEventListener("pointerleave", release);
  container.addEventListener("contextmenu", (e) => {
    if (e.target.closest(".customer-item")) e.preventDefault();
  });
  container.addEventListener("click", (e) => {
    if (Date.now() < suppressClickUntil) return;
    if (e.target.closest("[data-empty-add]")) {
      openCustomerModal(null);
      return;
    }
    const wa = e.target.closest("[data-wa-url]");
    if (wa) {
      e.stopPropagation();
      window.open(wa.dataset.waUrl, "_blank");
      return;
    }
    const item = e.target.closest(".customer-item");
    if (!item) return;
    const id = Number(item.dataset.id);
    if (state.selectMode) togglePicked(id);
    else openCustomerDetail(id);
  });
  container.addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    const item = e.target.closest(".customer-item");
    if (item && !state.selectMode) openCustomerDetail(Number(item.dataset.id));
  });
}

function renderSelectedCustomer() {
  const customer = (state.db.customers || []).find(
    (c) => c.id === state.selectedCustomerId
  );
  if (!customer) {
    $("mobile-customer-detail-view").classList.add("hidden");
    $("mobile-customers-list-view").classList.remove("hidden");
    return;
  }

  $("detail-name").textContent = customer.name;
  $("detail-phone").textContent = customer.phone ? customer.phone : "من غير تليفون";
  $("detail-created").textContent = `اتضاف: ${customer.createdAt || "-"}`;

  const delivEl = $("detail-delivery");
  if (customer.deliveryDate) {
    delivEl.textContent = `التسليم: ${customer.deliveryDate}`;
    delivEl.classList.remove("hidden");
  } else {
    delivEl.classList.add("hidden");
  }

  const tailorParts = [];
  if (customer.jacketTailor) tailorParts.push(`ترزي الجاكيت: ${customer.jacketTailor}`);
  if (customer.trouserTailor) tailorParts.push(`ترزي البنطلون: ${customer.trouserTailor}`);
  if (customer.shirtTailor) tailorParts.push(`ترزي القميص: ${customer.shirtTailor}`);
  const tailorsEl = $("detail-tailors");
  if (tailorParts.length > 0) {
    tailorsEl.textContent = tailorParts.join(" • ");
    tailorsEl.classList.remove("hidden");
  } else {
    tailorsEl.classList.add("hidden");
  }

  const waDetailBtn = $("btn-whatsapp-detail");
  const waUrl = buildWhatsAppUrl(customer.phone);
  waDetailBtn.classList.toggle("hidden", !waUrl);
  waDetailBtn.onclick = waUrl ? () => window.open(waUrl, "_blank") : null;

  const totals = getCustomerTotals(customer);
  $("cust-stat-total").textContent = formatMoney(totals.total);
  $("cust-stat-paid").textContent = formatMoney(totals.paid);
  $("cust-stat-balance").textContent = formatMoney(totals.balance);
  $("cust-stat-balance").classList.toggle("is-clear", totals.balance <= 0);

  const ops = groupCustomerOperations(customer.transactions || []);
  const deliverableOps = ops.filter((op) => canDeliverOperation(op));
  const deliverCustBtn = $("btn-deliver-customer");
  if (deliverCustBtn) {
    const canDeliverAny = totals.balance > 0 || deliverableOps.length > 0;
    deliverCustBtn.classList.toggle("hidden", !canDeliverAny);
    deliverCustBtn.textContent =
      totals.balance > 0
        ? `✓ تم التسليم — سداد المتبقي (${formatMoney(totals.balance)} ج.م)`
        : "✓ تم التسليم";
    deliverCustBtn.onclick = canDeliverAny ? () => deliverCustomer(customer) : null;
  }

  const renderMeasCards = (list) =>
    list
      .map(([key, label]) => {
        const raw = customer.measurements && customer.measurements[key];
        const val = raw ? escapeHtml(raw) : `<span class="meas-empty">—</span>`;
        return `
      <div class="meas-card">
        <div class="meas-label">${escapeHtml(label)}</div>
        <div class="meas-val">${val}</div>
      </div>
    `;
      })
      .join("");

  $("detail-measurements").innerHTML = `
    <div class="meas-group-title">الجاكيت</div>
    ${renderMeasCards(JACKET_MEASUREMENTS)}
    <div class="meas-group-title">البنطلون</div>
    ${renderMeasCards(TROUSER_MEASUREMENTS)}
  `;

  const jNotes = (customer.jacketNotes || "").trim();
  const tNotes = (customer.trouserNotes || "").trim();
  const gNotes = (customer.notes || "").trim();
  const notesParts = [];
  if (jNotes) notesParts.push(`ملاحظات الجاكيت: ${jNotes}`);
  if (tNotes) notesParts.push(`ملاحظات البنطلون: ${tNotes}`);
  if (gNotes) notesParts.push(`ملاحظات عامة: ${gNotes}`);
  const combinedNotes = notesParts.join("\n");
  $("detail-notes-wrap").classList.toggle("hidden", !combinedNotes);
  $("detail-notes").textContent = combinedNotes;

  const box = $("customer-tx-cards");
  if (ops.length === 0) {
    box.innerHTML = `<p class="empty-line">لسه مفيش طلبات للعميل ده.</p>`;
    return;
  }

  box.innerHTML = ops
    .map((op, idx) => {
      const countBadge = op.items.length > 1 ? `<span class="op-items-count">${op.items.length} قطع</span>` : "";
      return `
        <div class="tx-card op-clickable" data-op-idx="${idx}">
          <div class="tx-card-top">
            <span class="tx-item">${escapeHtml(op.title)} ${countBadge}</span>
            <span class="tx-date">${escapeHtml(op.date)}</span>
          </div>
          <div class="tx-card-sub">
            ${op.fabric ? `<span>القماش: ${escapeHtml(op.fabric)}</span>` : ""}
            ${op.meters ? `<span>${escapeHtml(op.meters)} متر</span>` : ""}
            ${op.note ? `<span>ملاحظة: ${escapeHtml(op.note)}</span>` : ""}
            ${systemBadge(op.primaryTx)}
          </div>
          <div class="tx-card-money">
            <span>الإجمالي<strong>${formatMoney(op.total)}</strong></span>
            <span>المدفوع<strong class="text-success">${formatMoney(op.paid)}</strong></span>
            <span>المتبقي<strong class="${op.balance > 0 ? "text-gold" : ""}">${formatMoney(op.balance)}</strong></span>
          </div>
          <div class="tx-card-actions">
            ${canDeliverOperation(op) ? `<button class="btn btn-deliver btn-sm" data-deliver-op="${idx}">✓ تم التسليم</button>` : ""}
            <button class="btn btn-gold btn-sm" data-edit-paid="${idx}">${icon("edit")}<span>تعديل المدفوع</span></button>
            <button class="btn btn-navy-outline btn-sm" data-open-op="${idx}"><span>التفاصيل</span></button>
            ${op.txs.length === 1 && (!op.primaryTx.items || op.primaryTx.items.length <= 1) ? `<button class="btn btn-navy-outline btn-sm" data-edit-tx="${op.primaryTx.id}">${icon("edit")}<span>تعديل</span></button>` : ""}
            <button class="btn btn-danger-outline btn-sm" data-del-op="${idx}">${icon("trash")}<span>حذف</span></button>
          </div>
        </div>
      `;
    })
    .join("");

  box.querySelectorAll("[data-deliver-op]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      deliverOperation(customer, ops[Number(btn.dataset.deliverOp)]);
    });
  });
  box.querySelectorAll("[data-open-op]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      openOperationDetailModal(customer, ops[Number(btn.dataset.openOp)]);
    });
  });
  box.querySelectorAll("[data-op-idx]").forEach((card) => {
    card.addEventListener("click", (e) => {
      if (e.target.closest("button")) return;
      openOperationDetailModal(customer, ops[Number(card.dataset.opIdx)]);
    });
  });
  box.querySelectorAll("[data-edit-paid]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      openEditPaidModal(customer.id, ops[Number(btn.dataset.editPaid)]);
    });
  });
  box.querySelectorAll("[data-edit-tx]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      openTxModal(customer.id, Number(btn.dataset.editTx));
    });
  });
  box.querySelectorAll("[data-del-op]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      deleteOperation(ops[Number(btn.dataset.delOp)]);
    });
  });
}

function renderGlobalTransactions() {
  const query = $("global-tx-search").value.trim().toLowerCase();
  const typeFilter = $("global-tx-type").value;
  const unpaidOnly = $("global-tx-unpaid").checked;

  const rows = [];
  for (const c of state.db.customers || []) {
    for (const op of groupCustomerOperations(c.transactions || [])) {
      if (typeFilter) {
        const hasType = op.items.some((it) => it.itemType === typeFilter) || op.title === typeFilter;
        if (!hasType) continue;
      }
      if (unpaidOnly && op.balance <= 0) continue;
      if (query) {
        const hay = [c.name, c.phone, op.date, op.title, op.fabric, op.note, ...op.items.map((it) => `${it.itemType} ${it.fabricName}`)]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(query)) continue;
      }
      rows.push({ customer: c, op });
    }
  }
  rows.sort((a, b) => (b.op.date || "").localeCompare(a.op.date || ""));

  let sumTotal = 0;
  let sumPaid = 0;
  for (const r of rows) {
    sumTotal += Number(r.op.total || 0);
    sumPaid += Number(r.op.paid || 0);
  }
  $("global-stat-count").textContent = String(rows.length);
  $("global-stat-total").textContent = formatMoney(sumTotal);
  $("global-stat-paid").textContent = formatMoney(sumPaid);
  $("global-stat-balance").textContent = formatMoney(sumTotal - sumPaid);

  const box = $("global-tx-cards");
  if (rows.length === 0) {
    box.innerHTML = `<p class="empty-line">مفيش معاملات.</p>`;
    return;
  }

  box.innerHTML = rows
    .map(
      ({ customer, op }, idx) => `
      <div class="tx-card op-clickable" data-global-op="${idx}">
        <div class="tx-card-top">
          <a href="#" class="tx-cust-link" data-jump-cust="${customer.id}">${escapeHtml(customer.name)} ${icon("back")}</a>
          <span class="tx-date">${escapeHtml(op.date)}</span>
        </div>
        <div class="tx-card-sub">
          <span class="tx-item">${escapeHtml(op.title)}</span>
          ${op.items.length > 1 ? `<span class="op-items-count">${op.items.length} قطع</span>` : ""}
          ${op.fabric ? `<span>${escapeHtml(op.fabric)}</span>` : ""}
          ${op.meters ? `<span>${escapeHtml(op.meters)} متر</span>` : ""}
          ${systemBadge(op.primaryTx)}
        </div>
        <div class="tx-card-money">
          <span>الإجمالي<strong>${formatMoney(op.total)}</strong></span>
          <span>المدفوع<strong class="text-success">${formatMoney(op.paid)}</strong></span>
          <span>المتبقي<strong class="${op.balance > 0 ? "text-gold" : ""}">${formatMoney(op.balance)}</strong></span>
        </div>
        ${
          canDeliverOperation(op)
            ? `<div class="tx-card-actions">
                 <button class="btn btn-deliver btn-sm" data-global-deliver="${idx}">✓ تم التسليم</button>
               </div>`
            : ""
        }
      </div>
    `
    )
    .join("");

  box.querySelectorAll("[data-global-deliver]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const row = rows[Number(btn.dataset.globalDeliver)];
      if (row) deliverOperation(row.customer, row.op);
    });
  });

  box.querySelectorAll("[data-jump-cust]").forEach((link) => {
    link.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      switchSection("tailoring");
      switchTab("customers");
      openCustomerDetail(Number(link.dataset.jumpCust));
    });
  });
  box.querySelectorAll("[data-global-op]").forEach((card) => {
    card.addEventListener("click", (e) => {
      if (e.target.closest("a")) return;
      const r = rows[Number(card.dataset.globalOp)];
      if (r) openOperationDetailModal(r.customer, r.op);
    });
  });
}

function syncProductTypeSelectors() {
  const prods = getTailoringProducts();
  const sel = $("global-tx-type");
  const btn = $("global-tx-type-btn");
  if (sel && sel.tagName === "SELECT") {
    const cur = sel.value;
    sel.innerHTML =
      `<option value="">كل الأنواع</option>` +
      prods.map((p) => `<option value="${escapeHtml(p.name)}">${escapeHtml(p.name)}</option>`).join("") +
      `<option value="أخرى">أخرى</option>`;
    sel.value = cur;
  } else if (sel && btn && window.AlMostafaPicker) {
    const cur = sel.value;
    const valid = !cur || cur === "أخرى" || prods.some((p) => p.name === cur);
    if (!valid) sel.value = "";
    btn.innerHTML = window.AlMostafaPicker.renderOptionTriggerHtml(sel.value || "كل الأنواع", "كل الأنواع");
  }
  const dl = $("tx-item-types");
  if (dl) {
    dl.innerHTML = prods.map((p) => `<option value="${escapeHtml(p.name)}"></option>`).join("");
  }
}

function renderTailoringSettings() {
  const host = $("tailor-products-list");
  if (!host) return;
  const prods = getTailoringProducts();
  host.innerHTML = prods
    .map(
      (p, idx) => `
      <div class="tailor-prod-row" data-tp-idx="${idx}">
        <span class="tailor-prod-name">${escapeHtml(p.name)}</span>
        <input type="number" class="tailor-prod-fee" data-tp-fee="${idx}" min="0" step="0.01" inputmode="decimal" value="${escapeHtml(p.fee)}" placeholder="0" aria-label="أجر الترزي لـ ${escapeHtml(p.name)}" />
        ${prods.length > 1 ? `<button type="button" class="btn btn-danger-outline btn-sm" data-tp-del="${idx}" aria-label="حذف">${icon("trash")}</button>` : `<span></span>`}
      </div>
    `
    )
    .join("");
  host.querySelectorAll("[data-tp-del]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const list = collectTailoringSettingsFromDom();
      list.splice(Number(btn.dataset.tpDel), 1);
      if (!list.length) return;
      state.db.settings = { tailoringProducts: list, updatedAt: nowIso() };
      renderTailoringSettings();
    });
  });
}

function collectTailoringSettingsFromDom() {
  const rows = [...document.querySelectorAll("#tailor-products-list .tailor-prod-row")];
  const out = [];
  for (const row of rows) {
    const name = row.querySelector(".tailor-prod-name").textContent.trim();
    const fee = Math.max(0, Number(row.querySelector(".tailor-prod-fee").value || 0));
    if (name) out.push({ name, fee: Math.round(fee * 100) / 100 });
  }
  return out.length ? out : FALLBACK_TAILORING_PRODUCTS.map((p) => ({ ...p }));
}

async function saveTailoringSettings() {
  const ts = nowIso();
  touchSyncMeta(ts);
  const list = collectTailoringSettingsFromDom();
  state.db.settings = { tailoringProducts: list, updatedAt: ts };
  await persistLocalAndSync();
  syncProductTypeSelectors();
  showToast("تم حفظ تفاصيل الترزية.");
}

function addTailoringProduct() {
  const nameInp = $("new-tailor-prod-name");
  const feeInp = $("new-tailor-prod-fee");
  const name = nameInp.value.trim();
  if (!name) {
    showToast("اكتب اسم المنتج الأول.", "error");
    nameInp.focus();
    return;
  }
  const list = collectTailoringSettingsFromDom();
  if (list.some((p) => p.name === name)) {
    showToast("المنتج ده موجود بالفعل.", "error");
    return;
  }
  const fee = Math.max(0, Number(feeInp.value || 0));
  list.push({ name, fee: Math.round(fee * 100) / 100 });
  state.db.settings = { tailoringProducts: list, updatedAt: nowIso() };
  nameInp.value = "";
  feeInp.value = "";
  renderTailoringSettings();
  saveTailoringSettings();
}

function renderAll() {
  syncProductTypeSelectors();
  renderCustomersList();
  renderSelectedCustomer();
  renderGlobalTransactions();
  renderTailoringSettings();
  if (salesView) salesView.refresh();
  if (expensesView) expensesView.refresh();
}

function switchSection(sec) {
  state.section = sec === "fabrics" || sec === "expenses" ? sec : "tailoring";
  document.querySelectorAll(".section-switcher .sec-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.section === state.section);
  });
  if (state.section === "fabrics") {
    document.querySelectorAll(".bottom-nav .nav-btn").forEach((b) => b.classList.remove("active"));
    document.querySelectorAll(".tab-panel").forEach((p) => p.classList.toggle("active", p.id === "tab-sales"));
    if (salesView) salesView.refresh();
    window.scrollTo(0, 0);
  } else if (state.section === "expenses") {
    document.querySelectorAll(".bottom-nav .nav-btn").forEach((b) => b.classList.remove("active"));
    document.querySelectorAll(".tab-panel").forEach((p) => p.classList.toggle("active", p.id === "tab-expenses"));
    if (expensesView) expensesView.refresh();
    window.scrollTo(0, 0);
  } else {
    switchTab("customers");
  }
}

function switchTab(tabName) {
  if (tabName !== "backup") {
    state.section = "tailoring";
    document.querySelectorAll(".section-switcher .sec-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.section === "tailoring");
    });
  }
  document.querySelectorAll(".bottom-nav .nav-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.tab === tabName);
  });
  document.querySelectorAll(".tab-panel").forEach((p) => {
    p.classList.toggle("active", p.id === `tab-${tabName}`);
  });
  if (tabName !== "customers" && state.selectMode) setSelectMode(false);
  window.scrollTo(0, 0);
}

// ------------------------------------------------------------------ الربط مع السيستم (اتصال مباشر بالقاعدة)
const CloudSql = window.Capacitor && window.Capacitor.Plugins ? window.Capacitor.Plugins.CloudSql : null;

function cleanCustomerFields(c) {
  return {
    name: String(c.name || "").trim() || String(c.phone || "").trim() || "عميل",
    phone: String(c.phone || "").trim(),
    notes: String(c.notes || ""),
    jacketNotes: String(c.jacketNotes || ""),
    trouserNotes: String(c.trouserNotes || ""),
    jacketTailor: String(c.jacketTailor || "").trim(),
    trouserTailor: String(c.trouserTailor || "").trim(),
    shirtTailor: String(c.shirtTailor || "").trim(),
    measurements: Object.fromEntries(MEASUREMENT_LABELS.map(([k]) => [k, String((c.measurements || {})[k] || "").trim()])),
  };
}

const cloud = AlMostafaCloud.create({
  device: "الموبايل",
  run: async (requests) => {
    if (!CloudSql) throw new Error("الاتصال بالسيستم شغال في تطبيق الموبايل بس.");
    return (await CloudSql.run({ requests })).results;
  },
  isConfigured: async () => {
    if (!CloudSql) return false;
    state.cloudConfig = await CloudSql.getConfig();
    return state.cloudConfig.configured;
  },
  loadState: () => DB.loadCloudState(),
  saveState: (st) => DB.saveCloudState(st),
  getCustomers: () => state.db.customers || [],
  upsertCustomers: async (list) => {
    const ts = nowIso();
    touchSyncMeta(ts);
    for (const raw of list) {
      let target = state.db.customers.find((c) => c.id === raw.id);
      if (!target) {
        target = { id: raw.id, createdAt: raw.createdAt || todayIso(), deliveryDate: "", transactions: [] };
        state.db.customers.push(target);
      }
      const cleaned = cleanCustomerFields(raw);
      // عمرنا ما نمسح مقاس أو ملاحظة موجودة بقيمة فاضية
      if (target.measurements) {
        for (const [k] of MEASUREMENT_LABELS) {
          if (!cleaned.measurements[k] && target.measurements[k]) {
            cleaned.measurements[k] = target.measurements[k];
          }
        }
      }
      for (const fk of ["notes", "jacketNotes", "trouserNotes", "jacketTailor", "trouserTailor", "shirtTailor"]) {
        if (!cleaned[fk] && target[fk]) cleaned[fk] = target[fk];
      }
      Object.assign(target, cleaned);
      if (Array.isArray(raw._dropTxIds) && raw._dropTxIds.length && Array.isArray(target.transactions)) {
        const dropSet = new Set(raw._dropTxIds);
        target.transactions = target.transactions.filter((t) => !dropSet.has(t.id));
        for (const did of dropSet) state.db.syncMeta.deletedTransactions[String(did)] = ts;
        delete raw._dropTxIds;
      }
      if (Array.isArray(raw.transactions)) {
        target.transactions = Array.isArray(target.transactions) ? target.transactions : [];
        for (const rtx of raw.transactions) {
          if (!rtx || !Number.isInteger(rtx.id) || rtx.id <= 0) continue;
          const rVisit = rtx.visitId ? String(rtx.visitId).toLowerCase() : "";
          const rSys = Number.isInteger(rtx.sysOrderId) && rtx.sysOrderId > 0 ? rtx.sysOrderId : null;
          const existing = target.transactions.find(
            (t) =>
              t.id === rtx.id ||
              (rSys && Number(t.sysOrderId) === rSys) ||
              (rVisit && t.visitId && String(t.visitId).toLowerCase() === rVisit)
          );
          if (!existing) {
            target.transactions.push({ ...rtx });
          } else {
            const keepId = existing.id;
            Object.assign(existing, rtx, { id: keepId });
          }
        }
      }
      if (raw.sysId) target.sysId = raw.sysId;
      if (raw.sysUid) target.sysUid = raw.sysUid;
      if (raw.sysId === null) target.sysId = null;
      if (raw.sysUid === null) target.sysUid = null;
      target.updatedAt = ts;
    }
    await DB.saveDatabase(state.db);
  },
  removeCustomers: async (ids) => {
    const ts = nowIso();
    touchSyncMeta(ts);
    const gone = new Set(ids);
    for (const id of gone) state.db.syncMeta.deletedCustomers[String(id)] = ts;
    state.db.customers = state.db.customers.filter((c) => !gone.has(c.id));
    if (gone.has(state.selectedCustomerId)) state.selectedCustomerId = null;
    await DB.saveDatabase(state.db);
  },
  onChange: () => {
    renderSystemStatus();
    renderAll();
  },
});

function systemBadge(tx) {
  const info = cloud.orderInfo(tx.visitId);
  if (!info) return "";
  return `<span class="cf-badge ${info.tone}">${escapeHtml(info.label)}</span>`;
}

function operationStatus(op) {
  if (!op) return null;
  for (const tx of op.txs || []) {
    const localSt = tx && tx.status ? String(tx.status).toUpperCase() : "";
    if (localSt === "DELIVERED" || localSt === "CANCELLED") return localSt;
  }
  const primary = op.primaryTx || (op.txs && op.txs[0]) || null;
  const info = primary && primary.visitId ? cloud.orderInfo(primary.visitId) : null;
  if (info && info.status) return String(info.status).toUpperCase();
  for (const tx of op.txs || []) {
    if (tx && tx.status) return String(tx.status).toUpperCase();
  }
  return null;
}

function canDeliverOperation(op) {
  if (!op) return false;
  const status = operationStatus(op);
  if (status === "DELIVERED" || status === "CANCELLED") return false;
  if (status === "PENDING" || status === "IN_PROGRESS" || status === "COMPLETED") return true;
  if (Number(op.balance || 0) > 0) return true;
  return (op.txs || []).some((t) => Boolean(t && (t.visitId || t.sysOrderId)));
}

function renderSystemStatus() {
  const st = cloud.status();
  const line = $("system-status-line");
  if (line) {
    line.classList.toggle("hidden", !st.configured);
    let label = "السيستم: متصل";
    if (st.busy) label = "السيستم: بيزامن...";
    else if (st.lastError) label = "السيستم: مفيش اتصال";
    if (st.pending) label += ` — ${st.pending} مستني`;
    line.textContent = label;
  }
  const box = $("sys-status");
  if (!box) return;
  const cfg = state.cloudConfig || {};
  if (!document.activeElement || !document.activeElement.closest || !document.activeElement.closest("#form-system")) {
    $("sys-server").value = cfg.server || "";
    $("sys-database").value = cfg.database || "";
    $("sys-user").value = cfg.user || "";
    $("sys-device").value = cfg.device || "";
  }
  $("sys-password-hint").classList.toggle("hidden", !cfg.hasPassword);
  const lines = [];
  if (!CloudSql) lines.push("الاتصال بالسيستم شغال في تطبيق الموبايل المتثبت بس.");
  else if (!st.configured) lines.push("الاتصال لسه متظبطش. اكتب البيانات واضغط «حفظ واختبار الاتصال».");
  else {
    lines.push(st.lastError ? `آخر محاولة فشلت: ${st.lastError}` : "الاتصال شغال.");
    lines.push(`آخر مزامنة: ${st.lastSyncAt ? new Date(st.lastSyncAt).toLocaleString("ar-EG") : "لسه"}`);
    lines.push(`مستني النت عشان يتبعت: ${st.pending}`);
    lines.push(`اتبعت ومستني كمبيوتر المحل يسجله: ${st.waiting}`);
    lines.push(`الأقمشة من السيستم: ${cloud.fabrics().length} صنف`);
  }
  box.innerHTML = lines.map((l) => `<p>${escapeHtml(l)}</p>`).join("");
  const rej = $("sys-rejected");
  rej.innerHTML = st.rejected.length
    ? `<h3>طلبات السيستم رفضها</h3>${st.rejected.map((r) => `<p class="cf-badge bad">${escapeHtml(r.error || "")}</p>`).join("")}<button class="btn btn-ghost btn-sm" id="btn-sys-seen">تمام، شفتهم</button>`
    : "";
  const seen = $("btn-sys-seen");
  if (seen) seen.onclick = () => (cloud.markRejectionsSeen(), renderSystemStatus());
  if (st.rejected.length) {
    renderSystemStatus._shownRej = renderSystemStatus._shownRej || new Set();
    const fresh = st.rejected.filter((r) => !renderSystemStatus._shownRej.has(r.msgId));
    if (fresh.length) {
      for (const r of fresh) renderSystemStatus._shownRej.add(r.msgId);
      showErrorBanner(`السيستم رفض تعديل: ${fresh[0].error || "راجع شاشة الإعدادات"}`);
    }
  }
}

async function saveSystemForm(e) {
  e.preventDefault();
  const err = $("sys-error");
  err.classList.add("hidden");
  if (!CloudSql) {
    err.textContent = "الاتصال بالسيستم شغال في تطبيق الموبايل المتثبت بس.";
    err.classList.remove("hidden");
    return;
  }
  const btn = $("btn-sys-save");
  btn.disabled = true;
  try {
    const cfg = await CloudSql.setConfig({
      server: $("sys-server").value.trim(),
      database: $("sys-database").value.trim(),
      user: $("sys-user").value.trim(),
      password: $("sys-password").value,
      device: $("sys-device").value.trim(),
    });
    $("sys-password").value = "";
    state.cloudConfig = cfg;
    await cloud.setConfigured(cfg.configured);
    await cloud.syncNow();
    showToast("تم الاتصال بالسيستم بنجاح.");
  } catch (ex) {
    err.textContent = ex.message || "تعذر الاتصال بالسيستم";
    err.classList.remove("hidden");
  } finally {
    btn.disabled = false;
    renderSystemStatus();
  }
}

// ------------------------------------------------------------------ إضافة / تعديل عميل (الشاشة الجديدة)
function openCustomerModal(customer = null) {
  $("modal-customer-title").textContent = customer ? "تعديل بيانات العميل" : "إضافة عميل جديد";
  AlMostafaForms.mountCustomerForm($("customer-form-host"), {
    customer,
    cloud,
    tailoringProducts: getTailoringProducts(),
    onCancel: () => closeModal("modal-customer"),
    onSubmit: (data) => saveCustomerForm(customer, data),
    // تعديل عميل من غير ما اسمه يتغير مسموح حتى لو فيه نسخة قديمة مكررة
    nameTaken: (name) => (customer && nameKey(customer.name) === nameKey(name) ? null : sameNameCustomer(name, customer ? customer.id : null)),
  });
  openModal("modal-customer");
}

function resolveSmartDueDate(customer, orderDate, chosenDueDate) {
  const baseDate = orderDate || todayIso();
  const explicit = String(chosenDueDate || "").trim();
  if (explicit) return explicit;
  const sameDaySibling = ((customer && customer.transactions) || [])
    .filter((t) => t && t.date === baseDate && t.dueDate && t.status !== "DELIVERED" && t.status !== "CANCELLED")
    .map((t) => String(t.dueDate).trim())
    .pop();
  return sameDaySibling || AlMostafaForms.addDaysIso(baseDate, 3);
}

function propagateDueDateToSiblings(customer, orderDate, dueDate, ts, exceptTxId) {
  if (!customer || !dueDate) return;
  for (const t of customer.transactions || []) {
    if (!t || t.id === exceptTxId) continue;
    if (t.date === orderDate && !t.dueDate && t.status !== "DELIVERED" && t.status !== "CANCELLED") {
      t.dueDate = dueDate;
      t.updatedAt = ts;
    }
  }
}

function addOrderTransactions(customer, order, ts) {
  const orderDate = order.orderDate || todayIso();
  order.dueDate = resolveSmartDueDate(customer, orderDate, order.dueDate);
  const visitId = cloud.newId();
  const tx = AlMostafaForms.orderToTransaction(order, visitId);
  const newTx = { id: nextId(), ...tx, status: "PENDING", updatedAt: ts };
  customer.transactions.push(newTx);
  propagateDueDateToSiblings(customer, orderDate, order.dueDate, ts, newTx.id);
  if (order.dueDate) customer.deliveryDate = order.dueDate;
  customer.updatedAt = ts;
  return visitId;
}

/** مفيش عميلين بنفس الاسم (المسافات مش بتفرق): يرجع اسم العميل التاني لو موجود. */
function nameKey(name) {
  return String(name || "").replace(/[\s\u00a0]+/g, "");
}

function sameNameCustomer(name, exceptId) {
  const key = nameKey(name);
  if (!key) return null;
  const other = (state.db.customers || []).find((c) => c.id !== exceptId && nameKey(c.name) === key);
  return other ? other.name : null;
}

async function saveCustomerForm(existing, data) {
  const ts = nowIso();
  touchSyncMeta(ts);
  let customer;
  let visitId = null;
  if (existing) {
    customer = state.db.customers.find((c) => c.id === existing.id);
    if (!customer) return;
    Object.assign(customer, data.customer, { updatedAt: ts });
  } else {
    customer = {
      id: nextId(),
      deliveryDate: "",
      createdAt: todayIso(),
      transactions: [],
      ...data.customer,
      updatedAt: ts,
    };
    state.db.customers.push(customer);
    state.selectedCustomerId = customer.id;
    if (data.order) visitId = addOrderTransactions(customer, data.order, ts);
  }
  await persistLocalAndSync();
  if (visitId) cloud.queueOrder(customer, data.order, visitId);
  else cloud.queueCustomer(customer);
  showToast(existing ? "تم حفظ التعديلات" : data.order ? "تم حفظ العميل وطلبه" : "تم حفظ العميل");
  closeModal("modal-customer");
  renderAll();
  if (state.selectedCustomerId) openCustomerDetail(state.selectedCustomerId);
}

function openOrderModal(customerId) {
  const customer = state.db.customers.find((c) => c.id === customerId);
  if (!customer) return;
  AlMostafaForms.mountOrderForm($("order-form-host"), {
    customer,
    cloud,
    tailoringProducts: getTailoringProducts(),
    onCancel: () => closeModal("modal-order"),
    onSubmit: async ({ order }) => {
      const ts = nowIso();
      touchSyncMeta(ts);
      const visitId = addOrderTransactions(customer, order, ts);
      await persistLocalAndSync();
      cloud.queueOrder(customer, order, visitId);
      closeModal("modal-order");
      renderAll();
      showToast("تم حفظ الطلب");
    },
  });
  openModal("modal-order");
}

function openOperationDetailModal(customer, op) {
  if (!customer || !op) return;
  const status = operationStatus(op);
  const isCancelled = status === "CANCELLED";
  $("op-detail-title").textContent = `${op.title} — ${customer.name}`;
  const piecesHtml = (op.items || [])
    .map(
      (it, i) => `
      <div class="op-item-row">
        <div class="op-item-head">
          <span>${i + 1}. ${escapeHtml(it.itemType || "قطعة")}</span>
          <strong>${formatMoney(it.price)} ج.م</strong>
        </div>
        <div class="op-item-meta">
          ${it.fabricName ? `<span>القماش: ${escapeHtml(it.fabricName)}</span>` : ""}
          ${it.meters ? `<span>${escapeHtml(it.meters)} متر</span>` : ""}
          ${it.tailorFee ? `<span>أجر الترزي: ${formatMoney(it.tailorFee)} ج.م</span>` : ""}
          ${it.notes ? `<span>ملاحظة: ${escapeHtml(it.notes)}</span>` : ""}
          ${it.visitId && op.txs.length > 1 ? systemBadge(it) : ""}
        </div>
      </div>
    `
    )
    .join("");

  const hasPerSuitItems = op.txs.length === 1 && Array.isArray(op.primaryTx.items) && op.primaryTx.items.length > 1;
  const editItemsHtml = hasPerSuitItems
    ? op.primaryTx.items
        .map(
          (it, i) => `
        <div class="op-item-row" style="margin-bottom:8px">
          <div class="op-item-head" style="margin-bottom:6px">
            <span>${i + 1}. ${escapeHtml(it.itemType || "قطعة")} ${it.fabricName ? `— ${escapeHtml(it.fabricName)}` : ""}</span>
          </div>
          <div class="form-grid-2">
            <div class="form-group" style="margin-bottom:0">
              <label>سعر القطعة (ج.م)</label>
              <input type="number" step="any" min="0" class="op-edit-item-price" data-idx="${i}" value="${Number(it.price || 0)}" />
            </div>
            <div class="form-group" style="margin-bottom:0">
              <label>أجر الترزي (ج.م)</label>
              <input type="number" step="any" min="0" class="op-edit-item-fee" data-idx="${i}" value="${Number(it.tailorFee || 0)}" />
            </div>
          </div>
        </div>
      `
        )
        .join("")
    : "";

  $("op-detail-body").innerHTML = `
    <div class="detail-meta" style="margin-bottom:10px">
      <span class="meta-chip">العميل: ${escapeHtml(customer.name)}</span>
      <span class="meta-chip">التاريخ: ${escapeHtml(op.date)}</span>
      ${op.dueDate ? `<span class="meta-chip chip-gold">التسليم: ${escapeHtml(op.dueDate)}</span>` : ""}
      ${systemBadge(op.primaryTx)}
    </div>
    <div class="money-hero" style="margin-bottom:12px">
      <div class="money-main">
        <span class="money-label">المتبقي</span>
        <strong class="money-value ${op.balance <= 0 ? "is-clear" : ""}">${formatMoney(op.balance)}</strong>
      </div>
      <div class="money-side">
        <div><span>الإجمالي</span><strong>${formatMoney(op.total)}</strong></div>
        <div><span>المدفوع</span><strong class="text-success">${formatMoney(op.paid)}</strong></div>
      </div>
    </div>
    <div id="op-view-mode">
      <h4 class="section-title">تفاصيل القطع (${op.items.length})</h4>
      <div class="op-items-list">${piecesHtml}</div>
      ${op.note ? `<p class="muted-text" style="margin-top:10px">ملاحظات العملية: ${escapeHtml(op.note)}</p>` : ""}
      <div class="cf-actions" style="margin-top:14px;flex-wrap:wrap">
        ${
          canDeliverOperation(op)
            ? `<button type="button" id="btn-op-detail-deliver" class="btn btn-deliver" style="flex:1 1 100%">${
                op.balance > 0 ? `✓ تم التسليم — سداد المتبقي (${formatMoney(op.balance)} ج.م)` : "✓ تم التسليم"
              }</button>`
            : ""
        }
        ${!isCancelled ? `<button type="button" id="btn-op-detail-edit-all" class="btn btn-gold" style="flex:1 1 100%">${icon("edit")}<span>تعديل الأسعار والمدفوع والتسليم</span></button>` : ""}
        <button type="button" id="btn-op-detail-paid" class="btn btn-navy-outline" style="flex:1">${icon("edit")}<span>تعديل المدفوع</span></button>
        <button type="button" class="btn btn-ghost" data-close="modal-op-detail">إغلاق</button>
      </div>
    </div>
    <form id="op-edit-form" class="hidden" style="margin-top:8px">
      <h4 class="section-title">تعديل تفاصيل الطلب</h4>
      ${hasPerSuitItems ? `<div>${editItemsHtml}</div>` : ""}
      <div class="form-grid-2">
        <div class="form-group">
          <label>إجمالي السعر (ج.م)</label>
          <input type="number" step="any" min="0" id="op-edit-total" value="${Number(op.total || 0)}" ${hasPerSuitItems ? "readonly" : ""} />
        </div>
        <div class="form-group">
          <label>إجمالي المدفوع (ج.م)</label>
          <input type="number" step="any" min="0" id="op-edit-paid" value="${Number(op.paid || 0)}" />
        </div>
      </div>
      <div class="balance-preview">
        <span>المتبقي بعد التعديل</span>
        <strong id="op-edit-remaining">${formatMoney(op.balance)}</strong>
      </div>
      <div class="form-grid-2">
        <div class="form-group">
          <label>معاد التسليم</label>
          <input type="date" id="op-edit-due" value="${escapeHtml(op.dueDate || "")}" />
        </div>
        <div class="form-group">
          <label>ملاحظات</label>
          <input type="text" id="op-edit-note" value="${escapeHtml(op.note || "")}" />
        </div>
      </div>
      <div class="cf-actions" style="margin-top:12px">
        <button type="submit" class="btn btn-gold cf-save">✓ حفظ التعديلات وإرسالها للسيستم</button>
        <button type="button" id="btn-op-edit-cancel" class="btn btn-ghost">رجوع</button>
      </div>
    </form>
  `;

  $("op-detail-body").querySelector("[data-close='modal-op-detail']").addEventListener("click", () => closeModal("modal-op-detail"));
  const delBtn = $("btn-op-detail-deliver");
  if (delBtn) {
    delBtn.addEventListener("click", () => {
      closeModal("modal-op-detail");
      deliverOperation(customer, op);
    });
  }
  $("btn-op-detail-paid").addEventListener("click", () => {
    closeModal("modal-op-detail");
    openEditPaidModal(customer.id, op);
  });

  const editToggle = $("btn-op-detail-edit-all");
  const editForm = $("op-edit-form");
  const viewMode = $("op-view-mode");
  if (editToggle && editForm && viewMode) {
    const syncPreview = () => {
      let tot = Number($("op-edit-total").value || 0);
      if (hasPerSuitItems) {
        tot = 0;
        editForm.querySelectorAll(".op-edit-item-price").forEach((inp) => {
          tot += Number(inp.value || 0);
        });
        tot = Math.round(tot * 100) / 100;
        $("op-edit-total").value = String(tot);
      }
      const pd = Number($("op-edit-paid").value || 0);
      $("op-edit-remaining").textContent = pd > tot && tot > 0 ? "المدفوع أكبر من الإجمالي!" : formatMoney(Math.round((tot - pd) * 100) / 100);
    };
    editToggle.addEventListener("click", () => {
      viewMode.classList.add("hidden");
      editForm.classList.remove("hidden");
      syncPreview();
    });
    $("btn-op-edit-cancel").addEventListener("click", () => {
      editForm.classList.add("hidden");
      viewMode.classList.remove("hidden");
    });
    editForm.querySelectorAll("input[type='number']").forEach((inp) => inp.addEventListener("input", syncPreview));
    editForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      syncPreview();
      const newTotal = Math.round(Number($("op-edit-total").value || 0) * 100) / 100;
      const newPaid = Math.round(Number($("op-edit-paid").value || 0) * 100) / 100;
      const newDue = String($("op-edit-due").value || "").trim();
      const newNote = String($("op-edit-note").value || "").trim();
      if (!Number.isFinite(newTotal) || newTotal < 0 || !Number.isFinite(newPaid) || newPaid < 0) {
        showToast("اكتب أرقام صحيحة.", "error");
        return;
      }
      if (newTotal > 0 && newPaid > newTotal) {
        showToast(`المدفوع أكبر من إجمالي السعر (${formatMoney(newTotal)} ج.م).`, "error");
        return;
      }
      const cust = state.db.customers.find((c) => c.id === customer.id);
      if (!cust) return;
      const ts = nowIso();
      touchSyncMeta(ts);
      const ids = new Set(op.txs.map((t) => t.id));
      const targets = (cust.transactions || []).filter((t) => ids.has(t.id));
      let updatedItems = null;
      if (targets.length === 1) {
        const t = targets[0];
        t.total = newTotal;
        t.paid = newPaid;
        t.dueDate = newDue;
        t.note = newNote;
        if (hasPerSuitItems && Array.isArray(t.items)) {
          const priceInputs = editForm.querySelectorAll(".op-edit-item-price");
          const feeInputs = editForm.querySelectorAll(".op-edit-item-fee");
          t.items.forEach((it, idx) => {
            it.price = Math.round(Number(priceInputs[idx]?.value || 0) * 100) / 100;
            it.tailorFee = Math.round(Number(feeInputs[idx]?.value || 0) * 100) / 100;
          });
          t.tailorFee = Math.round(t.items.reduce((a, x) => a + Number(x.tailorFee || 0), 0) * 100) / 100;
          updatedItems = t.items;
        } else if (Array.isArray(t.items) && t.items.length === 1) {
          t.items[0].price = newTotal;
          updatedItems = t.items;
        }
        t.updatedAt = ts;
        if (newDue) {
          propagateDueDateToSiblings(cust, t.date, newDue, ts, t.id);
          cust.deliveryDate = newDue;
        }
      } else if (targets.length > 1) {
        let left = newPaid;
        targets.forEach((t, idx) => {
          const share = idx === targets.length - 1 ? left : Math.min(left, Number(t.total || 0));
          t.paid = Math.round(share * 100) / 100;
          left = Math.round((left - t.paid) * 100) / 100;
          if (newDue) t.dueDate = newDue;
          t.updatedAt = ts;
        });
      }
      cust.updatedAt = ts;
      await persistLocalAndSync();
      if (targets.length === 1) {
        const primary = targets[0];
        if (primary && (primary.visitId || primary.sysOrderId)) {
          cloud.queueOrderUpdate({
            visitId: primary.visitId || null,
            sysOrderId: primary.sysOrderId || null,
            total: newTotal,
            paid: newPaid,
            dueDate: newDue || null,
            notes: newNote,
            items: updatedItems,
            date: todayIso(),
          });
        }
      } else {
        for (const t of targets) {
          if (t && (t.visitId || t.sysOrderId)) {
            cloud.queueOrderUpdate({
              visitId: t.visitId || null,
              sysOrderId: t.sysOrderId || null,
              paid: t.paid,
              dueDate: newDue || t.dueDate || null,
              notes: newNote || t.note || "",
              date: todayIso(),
            });
          }
        }
      }
      closeModal("modal-op-detail");
      renderAll();
      showToast("تم حفظ التعديلات وإرسالها للسيستم.");
    });
  }
  openModal("modal-op-detail");
}

async function deliverOperation(customer, op) {
  if (!customer || !op || !canDeliverOperation(op)) return;
  const cust = state.db.customers.find((c) => c.id === customer.id) || customer;
  const hasBalance = Number(op.balance || 0) > 0;
  const ok = await confirmDialog(
    hasBalance ? "تأكيد التسليم والسداد" : "تأكيد التسليم",
    hasBalance
      ? `تأكيد تسليم «${op.title}» للعميل «${cust.name}» وسداد المتبقي (${formatMoney(op.balance)} ج.م) بالكامل؟ هيتسجل في السيستم إنه اتسلّم وخلص حسابه.`
      : `تأكيد تسليم «${op.title}» للعميل «${cust.name}»؟ الحساب مدفوع بالكامل وهيتسجل في السيستم إنه تم التسليم.`
  );
  if (!ok) return;
  const ts = nowIso();
  touchSyncMeta(ts);
  const today = todayIso();
  const ids = new Set(op.txs.map((t) => t.id));
  const targets = (cust.transactions || []).filter((t) => ids.has(t.id));
  const visited = new Set();
  const visitedSys = new Set();
  let hadUnlinked = false;
  for (const tx of targets) {
    const total = Number(tx.total || 0);
    const paid = Number(tx.paid || 0);
    if (total > paid) {
      tx.paid = total;
      tx.balance = 0;
    }
    tx.status = "DELIVERED";
    tx.updatedAt = ts;
    if (tx.visitId) {
      if (!visited.has(tx.visitId)) {
        visited.add(tx.visitId);
        cloud.queueOrderDeliver({ visitId: tx.visitId, sysOrderId: tx.sysOrderId || null, customer: cust, date: today });
      }
    } else if (tx.sysOrderId) {
      if (!visitedSys.has(Number(tx.sysOrderId))) {
        visitedSys.add(Number(tx.sysOrderId));
        cloud.queueOrderDeliver({ sysOrderId: Number(tx.sysOrderId), customer: cust, date: today });
      }
    } else {
      hadUnlinked = true;
    }
  }
  cust.updatedAt = ts;
  if (hadUnlinked) {
    cloud.queueOrderDeliver({ customer: cust, deliverAll: true, date: today });
  }
  await persistLocalAndSync();
  renderAll();
  showToast(hasBalance ? "تم التسليم وسداد الحساب بالكامل وإرساله للسيستم." : "تم التسليم وإرساله للسيستم.");
}

async function deliverCustomer(customer) {
  if (!customer) return;
  const cust = state.db.customers.find((c) => c.id === customer.id) || customer;
  const totals = getCustomerTotals(cust);
  const ops = groupCustomerOperations(cust.transactions || []).filter((op) => canDeliverOperation(op));
  if (!(totals.balance > 0) && ops.length === 0) return;
  const hasBalance = totals.balance > 0;
  const ok = await confirmDialog(
    hasBalance ? "تأكيد التسليم والسداد" : "تأكيد التسليم",
    hasBalance
      ? `تأكيد تسليم كل طلبات «${cust.name}» وسداد المتبقي (${formatMoney(totals.balance)} ج.م) بالكامل؟ هيتسجل في السيستم إنه اتسلّم وخلص حسابه.`
      : `تأكيد تسليم كل طلبات «${cust.name}»؟ الحساب مدفوع بالكامل وهيتسجل في السيستم إنه تم التسليم.`
  );
  if (!ok) return;
  const ts = nowIso();
  touchSyncMeta(ts);
  const today = todayIso();
  const visited = new Set();
  let hadUnlinked = false;
  const targetIds = new Set(ops.flatMap((op) => op.txs.map((t) => t.id)));
  for (const tx of cust.transactions || []) {
    if (!targetIds.has(tx.id) && !(Number(tx.total || 0) > Number(tx.paid || 0))) continue;
    const t = Number(tx.total || 0);
    const p = Number(tx.paid || 0);
    if (t > p) {
      tx.paid = t;
      tx.balance = 0;
    }
    tx.status = "DELIVERED";
    tx.updatedAt = ts;
    if (tx.visitId) {
      if (!visited.has(tx.visitId)) {
        visited.add(tx.visitId);
        cloud.queueOrderDeliver({ visitId: tx.visitId, customer: cust, date: today });
      }
    } else {
      hadUnlinked = true;
    }
  }
  cust.updatedAt = ts;
  if (hadUnlinked || visited.size === 0) {
    cloud.queueOrderDeliver({ customer: cust, deliverAll: true, date: today });
  }
  await persistLocalAndSync();
  renderAll();
  showToast(hasBalance ? "تم التسليم وسداد حساب العميل بالكامل وإرساله للسيستم." : "تم تسليم طلبات العميل وإرساله للسيستم.");
}

function updateEditPaidPreview() {
  if (!state.editingPaid) return;
  const total = Number(state.editingPaid.op.total || 0);
  const paid = Number($("ep-paid").value || 0);
  if (total > 0 && paid > total) {
    $("ep-remaining").textContent = "أكبر من الإجمالي!";
    return;
  }
  $("ep-remaining").textContent = formatMoney(Math.round((total - paid) * 100) / 100);
}

function openEditPaidModal(customerId, op) {
  if (!op) return;
  state.editingPaid = { customerId, op };
  $("ep-summary").textContent = `${op.title} — الإجمالي: ${formatMoney(op.total)} ج.م — المدفوع حالياً: ${formatMoney(op.paid)} ج.م`;
  $("ep-paid").value = String(op.paid);
  if (Number(op.total || 0) > 0) $("ep-paid").max = String(op.total);
  else $("ep-paid").removeAttribute("max");
  updateEditPaidPreview();
  openModal("modal-edit-paid");
  setTimeout(() => {
    $("ep-paid").focus();
    $("ep-paid").select();
  }, 50);
}

async function saveEditPaidForm(e) {
  e.preventDefault();
  if (!state.editingPaid) return;
  const { customerId, op } = state.editingPaid;
  const cust = state.db.customers.find((c) => c.id === customerId);
  if (!cust) return;
  const newPaid = Math.round(Number($("ep-paid").value || 0) * 100) / 100;
  if (!Number.isFinite(newPaid) || newPaid < 0) {
    showToast("اكتب مبلغ مدفوع صحيح.", "error");
    return;
  }
  const maxTotal = Math.round(Number(op.total || 0) * 100) / 100;
  if (maxTotal > 0 && newPaid > maxTotal) {
    showToast(`المبلغ المدفوع أكبر من إجمالي الطلب (${formatMoney(maxTotal)} ج.م).`, "error");
    return;
  }
  const ts = nowIso();
  touchSyncMeta(ts);
  const ids = new Set(op.txs.map((t) => t.id));
  const targets = cust.transactions.filter((t) => ids.has(t.id));
  if (targets.length === 1) {
    targets[0].paid = newPaid;
    targets[0].updatedAt = ts;
  } else if (targets.length > 1) {
    // توزيع المدفوع على القطع القديمة اللي بنفس رقم الزيارة عشان مفيش قطعة تطلع بالسالب
    let left = newPaid;
    targets.forEach((t, i) => {
      const share = i === targets.length - 1 ? left : Math.min(left, Number(t.total || 0));
      t.paid = Math.round(share * 100) / 100;
      left = Math.round((left - t.paid) * 100) / 100;
      t.updatedAt = ts;
    });
  }
  cust.updatedAt = ts;
  await persistLocalAndSync();
  const byVisitPaid = new Map();
  const bySysPaid = new Map();
  for (const t of targets) {
    if (t.visitId) {
      byVisitPaid.set(t.visitId, Math.round(((byVisitPaid.get(t.visitId) || 0) + Number(t.paid || 0)) * 100) / 100);
    } else if (t.sysOrderId) {
      const sid = Number(t.sysOrderId);
      bySysPaid.set(sid, Math.round(((bySysPaid.get(sid) || 0) + Number(t.paid || 0)) * 100) / 100);
    }
  }
  for (const [vId, vPaid] of byVisitPaid.entries()) {
    cloud.queueSetPaid(vId, vPaid, todayIso());
  }
  for (const [sId, sPaid] of bySysPaid.entries()) {
    cloud.queueOrderUpdate({ sysOrderId: sId, paid: sPaid, date: todayIso() });
  }
  state.editingPaid = null;
  closeModal("modal-edit-paid");
  renderAll();
  showToast("تم تعديل المبلغ المدفوع.");
}

async function deleteOperation(op) {
  if (!op || !op.txs || !op.txs.length) return;
  const ok = await confirmDialog("حذف العملية", `متأكد إنك عايز تمسح «${op.title}»؟`);
  if (!ok) return;
  const ts = nowIso();
  touchSyncMeta(ts);
  const ids = new Set(op.txs.map((t) => t.id));
  for (const id of ids) state.db.syncMeta.deletedTransactions[String(id)] = ts;
  for (const c of state.db.customers) {
    const before = (c.transactions || []).length;
    c.transactions = (c.transactions || []).filter((t) => !ids.has(t.id));
    if (c.transactions.length < before) c.updatedAt = ts;
  }
  await persistLocalAndSync();
  renderAll();
  showToast("تم حذف العملية.");
}

async function deletePickedCustomers() {
  const list = (state.db.customers || []).filter((c) => state.picked.has(c.id));
  if (!list.length) return;
  const names = list.slice(0, 6).map((c) => `«${c.name}»`).join("، ") + (list.length > 6 ? ` و${list.length - 6} غيرهم` : "");
  const linked = list.filter((c) => c.sysId || c.sysUid).length;
  const ok = await confirmDialog(
    list.length === 1 ? "مسح عميل" : `مسح ${list.length} عملاء`,
    `هتمسح ${names} وكل معاملاتهم. ${linked ? "اللي متسجل منهم في السيستم هيتمسح من هناك كمان، إلا لو عليه طلبات. " : ""}المسح مينفعش يترجع.`
  );
  if (!ok) return;
  try {
    await removeCustomersNow(list);
    showToast(list.length === 1 ? "تم حذف العميل." : `تم حذف ${list.length} عميل.`);
    setSelectMode(false);
  } catch (e) {
    showToast((e && e.message) || "حصلت مشكلة في المسح", "error");
  }
}

async function deleteSelectedCustomer() {
  const customer = state.db.customers.find((c) => c.id === state.selectedCustomerId);
  if (!customer) return;
  const ok = await confirmDialog(
    "حذف العميل",
    `متأكد إنك عايز تمسح «${customer.name}» وكل معاملاته؟ المسح مينفعش يترجع.`
  );
  if (!ok) return;

  await removeCustomersNow([customer]);
  showToast("تم حذف العميل");
  showCustomersList();
}

/** يمسح العملاء من الموبايل، ومن السيستم كمان لو كانوا متسجلين فيه. */
async function removeCustomersNow(list) {
  const ts = nowIso();
  touchSyncMeta(ts);
  const ids = new Set(list.map((c) => c.id));
  for (const c of list) {
    state.db.syncMeta.deletedCustomers[String(c.id)] = ts;
    cloud.queueDelete(c);
  }
  state.db.customers = state.db.customers.filter((c) => !ids.has(c.id));
  if (ids.has(state.selectedCustomerId)) state.selectedCustomerId = null;
  for (const id of ids) state.picked.delete(id);
  await persistLocalAndSync();
  renderAll();
}

function updateTxBalancePreview() {
  const total = Number($("tx-total").value || 0);
  const paid = Number($("tx-paid").value || 0);
  $("tx-balance-preview").textContent = formatMoney(total - paid);
}

function openTxModal(customerId, txId = null) {
  const customer = state.db.customers.find((c) => c.id === customerId);
  if (!customer) return;
  const tx = txId ? (customer.transactions || []).find((t) => t.id === txId) : null;

  $("modal-tx-title").textContent = tx ? "تعديل معاملة" : "إضافة معاملة جديدة";
  $("tx-id").value = tx ? String(tx.id) : "";
  $("tx-customer-id").value = String(customerId);
  $("tx-date").value = tx ? tx.date : todayIso();
  $("tx-item").value = tx ? tx.item : "بدلة";
  $("tx-fee").value = tx && tx.tailorFee ? String(tx.tailorFee) : "0";
  const info = tx ? cloud.orderInfo(tx.visitId) : null;
  const note = $("tx-system-note");
  note.classList.toggle("hidden", !info);
  note.textContent = info
    ? `${info.label}. أي تعديل في السعر أو المدفوع أو الملاحظات بيتبعت تلقائي للسيستم.`
    : "";
  $("tx-fabric").value = tx ? tx.fabric || "" : "";
  $("tx-meters").value = tx ? tx.meters || "" : "";
  $("tx-total").value = tx ? String(tx.total) : "0";
  $("tx-paid").value = tx ? String(tx.paid) : "0";
  $("tx-note").value = tx ? tx.note || "" : "";
  updateTxBalancePreview();
  openModal("modal-tx");
}

async function saveTxForm(e) {
  e.preventDefault();
  const txId = $("tx-id").value;
  const customerId = Number($("tx-customer-id").value);
  const cust = state.db.customers.find((c) => c.id === customerId);
  if (!cust) return;

  const ts = nowIso();
  touchSyncMeta(ts);
  const before = txId ? cust.transactions.find((t) => t.id === Number(txId)) : null;
  const nextTotal = Math.round(Number($("tx-total").value || 0) * 100) / 100;
  const nextPaid = Math.round(Number($("tx-paid").value || 0) * 100) / 100;
  const nextFee = Math.round(Number($("tx-fee").value || 0) * 100) / 100;
  const nextItems =
    before && Array.isArray(before.items)
      ? before.items.length === 1
        ? [{ ...before.items[0], price: nextTotal, tailorFee: nextFee }]
        : before.items
      : undefined;
  const txData = {
    ...(before
      ? {
          visitId: before.visitId,
          sysOrderId: before.sysOrderId,
          orderNo: before.orderNo,
          status: before.status,
          fabricId: before.fabricId,
          fabricSource: before.fabricSource,
          dueDate: before.dueDate,
          items: nextItems,
        }
      : {}),
    tailorFee: nextFee,
    date: $("tx-date").value,
    item: $("tx-item").value.trim() || "بدلة",
    fabric: $("tx-fabric").value.trim(),
    meters: $("tx-meters").value.trim(),
    total: nextTotal,
    paid: nextPaid,
    note: $("tx-note").value,
    updatedAt: ts,
  };

  if (txId) {
    const tid = Number(txId);
    const idx = cust.transactions.findIndex((t) => t.id === tid);
    if (idx !== -1) cust.transactions[idx] = { id: tid, ...txData };
    showToast("تم تعديل المعاملة وإرسالها للسيستم.");
  } else {
    cust.transactions.push({ id: nextId(), ...txData });
    showToast("تمت إضافة المعاملة.");
  }
  cust.updatedAt = ts;

  await persistLocalAndSync();
  if (before && (before.visitId || before.sysOrderId)) {
    cloud.queueOrderUpdate({
      visitId: before.visitId || null,
      sysOrderId: before.sysOrderId || null,
      total: txData.total,
      paid: txData.paid,
      dueDate: txData.dueDate || null,
      notes: txData.note,
      items: Array.isArray(nextItems) && nextItems.length === 1 ? nextItems : null,
      date: todayIso(),
    });
  }
  closeModal("modal-tx");
  renderAll();
}

async function deleteTransaction(txId) {
  const ok = await confirmDialog("حذف المعاملة", "متأكد إنك عايز تمسح المعاملة دي؟");
  if (!ok) return;

  const ts = nowIso();
  touchSyncMeta(ts);
  state.db.syncMeta.deletedTransactions[String(txId)] = ts;
  for (const c of state.db.customers) {
    const before = (c.transactions || []).length;
    c.transactions = (c.transactions || []).filter((t) => t.id !== txId);
    if (c.transactions.length < before) c.updatedAt = ts;
  }

  await persistLocalAndSync();
  renderAll();
  showToast("تم حذف المعاملة.");
}

function collectSlipNotes(customer, scope) {
  const parts = [];
  if (customer.deliveryDate) parts.push(`معاد تسليم البدلة: ${customer.deliveryDate}`);
  if ((scope === "jacket" || scope === "both") && customer.jacketTailor) {
    parts.push(`ترزي الجاكيت: ${customer.jacketTailor}`);
  }
  if ((scope === "trouser" || scope === "both") && customer.trouserTailor) {
    parts.push(`ترزي البنطلون: ${customer.trouserTailor}`);
  }
  if (scope === "both" && customer.shirtTailor) {
    parts.push(`ترزي القميص: ${customer.shirtTailor}`);
  }
  const jn = (customer.jacketNotes || "").trim();
  const tn = (customer.trouserNotes || "").trim();
  const gn = (customer.notes || "").trim();
  if ((scope === "jacket" || scope === "both") && jn) {
    parts.push(`ملاحظات الجاكيت: ${jn}`);
  }
  if ((scope === "trouser" || scope === "both") && tn) {
    parts.push(`ملاحظات البنطلون: ${tn}`);
  }
  if (gn) parts.push(gn);
  return parts.join("\n");
}

function chooseSlipScope(actionMode) {
  $("slip-choice-title").textContent =
    actionMode === "print" ? "اختر ورقة الطباعة" : "اختر ورقة الصورة";
  openModal("modal-slip-choice");
  document.querySelectorAll("[data-slip-scope]").forEach((btn) => {
    btn.onclick = () => {
      const scope = btn.dataset.slipScope;
      closeModal("modal-slip-choice");
      if (actionMode === "print") {
        printMeasurementsSlip(scope);
      } else {
        exportMeasurementsSlipAsImage(scope);
      }
    };
  });
}

function printMeasurementsSlip(scope = "both") {
  const customer = state.db.customers.find((c) => c.id === state.selectedCustomerId);
  if (!customer) return;

  $("slip-customer-name").textContent = customer.name;
  const makeRows = (title, list) =>
    `<tr class="slip-section-row"><th colspan="2">${escapeHtml(title)}</th></tr>` +
    list
      .map(([key, label]) => {
        const val = (customer.measurements && customer.measurements[key]) || "—";
        return `<tr><th>${escapeHtml(label)}</th><td>${escapeHtml(val)}</td></tr>`;
      })
      .join("");

  let html = "";
  if (scope === "jacket" || scope === "both") html += makeRows("الجاكيت", JACKET_MEASUREMENTS);
  if (scope === "trouser" || scope === "both") html += makeRows("البنطلون", TROUSER_MEASUREMENTS);
  $("slip-measurements-body").innerHTML = html;

  const notes = collectSlipNotes(customer, scope);
  $("slip-notes-box").classList.toggle("hidden", !notes);
  $("slip-notes-text").textContent = notes;

  window.print();
}

function exportMeasurementsSlipAsImage(scope = "both") {
  const customer = state.db.customers.find((c) => c.id === state.selectedCustomerId);
  if (!customer) return;

  const notes = collectSlipNotes(customer, scope);
  const width = 900;
  const rowHeight = 50;
  const sectionHeaderH = 44;
  const headerHeight = 240;
  const customerBoxHeight = 68;
  const padding = 48;
  const sectionsCount = scope === "both" ? 2 : 1;
  const rowsCount =
    (scope === "jacket" || scope === "both" ? JACKET_MEASUREMENTS.length : 0) +
    (scope === "trouser" || scope === "both" ? TROUSER_MEASUREMENTS.length : 0);
  const notesHeight = notes ? 115 : 0;
  const height =
    padding * 2 +
    headerHeight +
    customerBoxHeight +
    sectionHeaderH * sectionsCount +
    rowsCount * rowHeight +
    notesHeight +
    24;

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = "#0e1a2b";
  ctx.lineWidth = 4;
  ctx.strokeRect(20, 20, width - 40, height - 40);

  const drawRest = (logoImg) => {
    let y = padding;
    if (logoImg) {
      const targetH = 150;
      const targetW = targetH * (logoImg.width / logoImg.height);
      ctx.drawImage(logoImg, (width - targetW) / 2, y, targetW, targetH);
    }
    y += 165;

    ctx.direction = "rtl";
    ctx.textAlign = "center";
    ctx.fillStyle = "#444444";
    ctx.font = '600 22px "Tajawal", Tahoma, sans-serif';
    ctx.fillText("ورقة مقاسات العميل", width / 2, y + 16);
    y += 34;

    ctx.strokeStyle = "#c9a227";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(padding, y);
    ctx.lineTo(width - padding, y);
    ctx.stroke();
    y += 22;

    const boxW = width - padding * 2;
    ctx.fillStyle = "#f5f5f5";
    ctx.fillRect(padding, y, boxW, 52);
    ctx.textAlign = "right";
    ctx.fillStyle = "#0e1a2b";
    ctx.font = '700 24px "Tajawal", Tahoma, sans-serif';
    ctx.fillText(`اسم العميل: ${customer.name}`, width - padding - 18, y + 35);
    y += customerBoxHeight;

    const labelColW = Math.round(boxW * 0.45);
    const valColW = boxW - labelColW;
    const labelX = width - padding - labelColW;
    const valX = padding;

    const drawGroup = (title, list) => {
      ctx.fillStyle = "#0e1a2b";
      ctx.fillRect(padding, y, boxW, sectionHeaderH);
      ctx.fillStyle = "#c9a227";
      ctx.textAlign = "center";
      ctx.font = '700 21px "Tajawal", Tahoma, sans-serif';
      ctx.fillText(title, width / 2, y + 30);
      y += sectionHeaderH;

      list.forEach(([key, label]) => {
        const val = (customer.measurements && customer.measurements[key]) || "—";
        ctx.fillStyle = "#f0f0f0";
        ctx.fillRect(labelX, y, labelColW, rowHeight);
        ctx.strokeStyle = "#999999";
        ctx.lineWidth = 1.5;
        ctx.strokeRect(labelX, y, labelColW, rowHeight);
        ctx.strokeRect(valX, y, valColW, rowHeight);

        ctx.fillStyle = "#0e1a2b";
        ctx.textAlign = "right";
        ctx.font = '700 21px "Tajawal", Tahoma, sans-serif';
        ctx.fillText(label, width - padding - 18, y + 33);

        ctx.fillStyle = "#1b2430";
        ctx.font = '600 21px "Tajawal", Tahoma, sans-serif';
        ctx.fillText(String(val), labelX - 18, y + 33);
        y += rowHeight;
      });
    };

    if (scope === "jacket" || scope === "both") drawGroup("الجاكيت", JACKET_MEASUREMENTS);
    if (scope === "trouser" || scope === "both") drawGroup("البنطلون", TROUSER_MEASUREMENTS);

    if (notes) {
      y += 16;
      ctx.fillStyle = "#faf8f2";
      ctx.fillRect(padding, y, boxW, notesHeight - 16);
      ctx.strokeStyle = "#999999";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(padding, y, boxW, notesHeight - 16);
      ctx.fillStyle = "#0e1a2b";
      ctx.textAlign = "right";
      ctx.font = '700 19px "Tajawal", Tahoma, sans-serif';
      notes.split("\n").forEach((line, i) => {
        ctx.fillText(line, width - padding - 16, y + 32 + i * 26, boxW - 32);
      });
    }

    canvas.toBlob(async (blob) => {
      if (!blob) return;
      const safeName = (customer.name || "عميل").replace(/[\\/:*?"<>|]/g, "_");
      const fileName = `مقاسات-${safeName}.png`;

      const capFs = window.Capacitor?.Plugins?.Filesystem;
      const capShare = window.Capacitor?.Plugins?.Share;
      if (capFs && capShare) {
        try {
          const dataUrl = canvas.toDataURL("image/png");
          const b64 = dataUrl.split(",", 1)[1] ? dataUrl.split(",")[1] : dataUrl;
          const saved = await capFs.writeFile({
            path: fileName,
            data: b64,
            directory: "CACHE",
          });
          await capShare.share({
            title: `مقاسات ${customer.name}`,
            url: saved.uri,
          });
          return;
        } catch (_) {}
      }

      const file = new File([blob], fileName, { type: "image/png" });

      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        try {
          await navigator.share({
            files: [file],
            title: `مقاسات ${customer.name}`,
          });
          return;
        } catch (err) {
          if (err && err.name === "AbortError") return;
        }
      }

      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showToast("تم حفظ ورقة المقاسات كصورة.");
    }, "image/png");
  };

  const img = new Image();
  img.onload = () => drawRest(img);
  img.onerror = () => drawRest(null);
  img.src = "./logo.png";
}

function handleLocalExport() {
  const stamp = new Date().toISOString().replace(/[:T]/g, "-").slice(0, 19);
  const blob = new Blob([JSON.stringify(state.db, null, 2)], {
    type: "application/json;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `almostafa-backup-${stamp}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

async function handleLocalImport(file) {
  if (!file) return;
  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    const validated = DB.validateAndNormalizeData(parsed);
    const ok = await confirmDialog(
      "تأكيد الاستيراد",
      "سيتم استبدال البيانات الحالية بمحتوى الملف المستورد. هل تريد المتابعة؟"
    );
    if (!ok) return;
    state.db = validated;
    state.selectedCustomerId = null;
    await persistLocalAndSync();
    renderAll();
    showToast("تم استيراد النسخة الاحتياطية بنجاح.");
  } catch (err) {
    showErrorBanner(err.message || "ملف غير صالح. لم يتم تعديل البيانات.");
  } finally {
    $("input-import-local").value = "";
  }
}

async function handleGdriveUpload() {
  try {
    const stamp = new Date().toISOString().replace(/[:T]/g, "-").slice(0, 19);
    const filename = `almostafa-backup-${stamp}.json`;
    const res = await Drive.uploadBackup(filename, JSON.stringify(state.db, null, 2));
    renderDriveStatus();
    showToast(`تم رفع النسخة: ${res.name || filename}`);
  } catch (err) {
    showErrorBanner(err.message || "فشل الرفع إلى Google Drive.");
  }
}

async function handleGdriveRestoreList() {
  try {
    const files = await Drive.listBackups();
    renderDriveStatus();
    const listEl = $("gdrive-files-list");
    if (files.length === 0) {
      listEl.innerHTML = `<p class="muted-text">لا توجد نسخ احتياطية في مجلد «المصطفي».</p>`;
    } else {
      listEl.innerHTML = files
        .map(
          (f) => `
          <div class="gdrive-file-row">
            <div>
              <strong>${escapeHtml(f.name)}</strong>
              <div class="muted-text">${escapeHtml((f.modifiedTime || "").replace("T", " ").slice(0, 19))}</div>
            </div>
            <button class="btn btn-gold btn-sm" data-restore-id="${escapeHtml(f.id)}">استرجاع</button>
          </div>`
        )
        .join("");

      listEl.querySelectorAll("[data-restore-id]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const ok = await confirmDialog(
            "تأكيد الاسترجاع",
            "سيتم استبدال البيانات الحالية بالنسخة المختارة. هل تريد المتابعة؟"
          );
          if (!ok) return;
          const raw = await Drive.downloadFileJson(btn.dataset.restoreId, true);
          state.db = DB.validateAndNormalizeData(raw);
          state.selectedCustomerId = null;
          await DB.saveDatabase(state.db);
          closeModal("modal-gdrive-list");
          renderAll();
          showToast("تم استرجاع النسخة بنجاح.");
        });
      });
    }
    openModal("modal-gdrive-list");
  } catch (err) {
    showErrorBanner(err.message || "تعذر جلب النسخ من Google Drive.");
  }
}

function bindEvents() {
  document.querySelectorAll(".section-switcher .sec-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchSection(btn.dataset.section));
  });
  document.querySelectorAll(".bottom-nav .nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      switchTab(btn.dataset.tab);
      if (btn.dataset.tab === "customers") showCustomersList();
    });
  });
  document.querySelectorAll("[data-close]").forEach((btn) => {
    btn.addEventListener("click", () => closeModal(btn.dataset.close));
  });
  $("error-banner-close").addEventListener("click", hideErrorBanner);

  $("form-edit-paid").addEventListener("submit", saveEditPaidForm);
  $("ep-paid").addEventListener("input", updateEditPaidPreview);
  $("btn-ep-full").addEventListener("click", () => {
    if (!state.editingPaid) return;
    $("ep-paid").value = String(state.editingPaid.op.total);
    updateEditPaidPreview();
  });
  $("btn-add-tailor-prod").addEventListener("click", addTailoringProduct);
  $("btn-save-tailor-products").addEventListener("click", saveTailoringSettings);

  $("customer-search").addEventListener("input", renderCustomersList);
  bindCustomerListGestures();
  $("global-tx-search").addEventListener("input", renderGlobalTransactions);
  $("global-tx-type").addEventListener("change", renderGlobalTransactions);
  const gTypeBtn = $("global-tx-type-btn");
  if (gTypeBtn) {
    gTypeBtn.addEventListener("click", () => {
      if (!window.AlMostafaPicker) return;
      const prods = getTailoringProducts();
      const items = [
        { value: "", label: "كل الأنواع" },
        ...prods.map((p) => ({ value: p.name, label: p.name })),
        { value: "أخرى", label: "أخرى" },
      ];
      window.AlMostafaPicker.open({
        title: "فلترة حسب نوع الطلب",
        searchable: items.length > 8,
        placeholder: "ابحث عن نوع القطعة...",
        items,
        value: $("global-tx-type").value,
        onSelect: (val, item) => {
          $("global-tx-type").value = val;
          gTypeBtn.innerHTML = window.AlMostafaPicker.renderOptionTriggerHtml((item && item.label) || "كل الأنواع", "كل الأنواع");
          renderGlobalTransactions();
        },
      });
    });
  }
  $("global-tx-unpaid").addEventListener("change", renderGlobalTransactions);

  $("btn-back-to-list").addEventListener("click", showCustomersList);

  $("btn-add-customer").addEventListener("click", () => openCustomerModal(null));
  $("btn-edit-customer").addEventListener("click", () => {
    const c = state.db.customers.find((x) => x.id === state.selectedCustomerId);
    if (c) openCustomerModal(c);
  });
  $("btn-delete-customer").addEventListener("click", deleteSelectedCustomer);
  $("btn-select-cancel").addEventListener("click", () => setSelectMode(false));
  $("btn-delete-selected").addEventListener("click", deletePickedCustomers);
  $("select-all").addEventListener("change", (e) => {
    const list = visibleCustomers();
    if (e.target.checked) list.forEach((c) => state.picked.add(c.id));
    else list.forEach((c) => state.picked.delete(c.id));
    renderCustomersList();
  });
  $("btn-print-slip").addEventListener("click", () => chooseSlipScope("print"));
  $("btn-export-slip-img").addEventListener("click", () => chooseSlipScope("image"));

  $("btn-add-tx").addEventListener("click", () => {
    if (state.selectedCustomerId) openOrderModal(state.selectedCustomerId);
  });
  $("form-system").addEventListener("submit", saveSystemForm);
  $("btn-sys-sync").addEventListener("click", () =>
    cloud
      .syncNow()
      .then(() => showToast("تمت المزامنة مع السيستم."))
      .catch((e) => showErrorBanner(e.message || "تعذر الاتصال بالسيستم."))
  );
  $("btn-sys-forget").addEventListener("click", async () => {
    const ok = await confirmDialog("مسح بيانات الاتصال", "التطبيق هيبطل يتصل بالسيستم لحد ما تكتب البيانات تاني. البيانات اللي على الموبايل مش هتتمسح.");
    if (!ok || !CloudSql) return;
    state.cloudConfig = await CloudSql.forget();
    await cloud.setConfigured(false);
    renderSystemStatus();
  });
  $("form-tx").addEventListener("submit", saveTxForm);
  $("tx-total").addEventListener("input", updateTxBalancePreview);
  $("tx-paid").addEventListener("input", updateTxBalancePreview);

  $("btn-export-local").addEventListener("click", handleLocalExport);
  $("input-import-local").addEventListener("change", (e) => handleLocalImport(e.target.files[0]));

  $("btn-sync-now").addEventListener("click", () => syncWithCloud(false));
  $("btn-gdrive-connect-sync").addEventListener("click", () => syncWithCloud(false));
  $("btn-gdrive-upload").addEventListener("click", handleGdriveUpload);
  $("btn-gdrive-restore").addEventListener("click", handleGdriveRestoreList);
  $("btn-gdrive-logout").addEventListener("click", () => {
    Drive.logout();
    renderDriveStatus();
    showToast("تم تسجيل الخروج من Google.");
  });
}

function showCustomersList() {
  state.selectedCustomerId = null;
  $("mobile-customer-detail-view").classList.add("hidden");
  $("mobile-customers-list-view").classList.remove("hidden");
}

document.addEventListener("DOMContentLoaded", async () => {
  if ("serviceWorker" in navigator) {
    if (window.Capacitor?.isNativePlatform?.()) {
      // داخل تطبيق الأندرويد الملفات موجودة أصلاً في الـ APK؛ الكاش القديم كان يمنع
      // وصول التحديثات (يظل يعرض app.js و gdrive.js القديمة حتى بعد تثبيت نسخة جديدة).
      navigator.serviceWorker
        .getRegistrations()
        .then((regs) => Promise.all(regs.map((r) => r.unregister())))
        .catch(() => {});
      if (window.caches) {
        caches.keys().then((keys) => Promise.all(keys.map((k) => caches.delete(k)))).catch(() => {});
      }
    } else {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    }
  }
  bindEvents();
  if (window.AlMostafaSales && $("sales-section-host")) {
    salesView = window.AlMostafaSales.mount($("sales-section-host"), { cloud, showToast, confirmDialog });
  }
  if (window.AlMostafaExpenses && $("expenses-section-host")) {
    expensesView = window.AlMostafaExpenses.mount($("expenses-section-host"), { cloud, showToast, confirmDialog });
  }
  try {
    state.db = await DB.loadDatabase();
    if (Drive.initTokenState) await Drive.initTokenState();
    renderDriveStatus();
    renderAll();
    syncWithCloud(true);
    setInterval(() => syncWithCloud(true), 30000);
    cloud.start().catch(() => undefined);
  } catch (err) {
    showErrorBanner(err.message || "تعذر تحميل قاعدة البيانات المحلية.");
  }
});

let _lastBackAt = 0;
window.__almostafaHandleBack = function handleAndroidBack() {
  const active = document.activeElement;
  if (active && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName)) {
    active.blur();
    return "handled";
  }
  if (window.AlMostafaPicker && window.AlMostafaPicker.isOpen()) {
    window.AlMostafaPicker.close();
    return "handled";
  }
  const openModals = [...document.querySelectorAll(".modal-backdrop:not(.hidden)")];
  if (openModals.length) {
    const top = openModals[openModals.length - 1];
    if (top.id === "modal-confirm" && $("confirm-cancel")) {
      $("confirm-cancel").click();
    } else if (top.id === "modal-sale-detail" && $("btn-close-sale-detail")) {
      $("btn-close-sale-detail").click();
    } else if (top.id) {
      closeModal(top.id);
    } else {
      top.classList.add("hidden");
    }
    return "handled";
  }
  if (state.selectMode) {
    setSelectMode(false);
    return "handled";
  }
  if ($("mobile-customer-detail-view") && !$("mobile-customer-detail-view").classList.contains("hidden")) {
    showCustomersList();
    return "handled";
  }
  if (state.section !== "tailoring" || ($("tab-customers") && !$("tab-customers").classList.contains("active"))) {
    switchSection("tailoring");
    return "handled";
  }
  const now = Date.now();
  if (now - _lastBackAt < 2000) {
    return "exit";
  }
  _lastBackAt = now;
  showToast("اضغط رجوع مرة تانية للخروج");
  return "handled";
};

