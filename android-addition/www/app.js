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
};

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
  const id = state.db.seq || 1;
  state.db.seq = id + 1;
  return id;
}

function touchSyncMeta(ts) {
  if (!state.db.syncMeta) {
    state.db.syncMeta = { updatedAt: ts, deletedCustomers: {}, deletedTransactions: {} };
  }
  state.db.syncMeta.updatedAt = ts;
  state.db.syncMeta.deletedCustomers = state.db.syncMeta.deletedCustomers || {};
  state.db.syncMeta.deletedTransactions = state.db.syncMeta.deletedTransactions || {};
}

function showToast(msg) {
  const el = $("toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.add("hidden"), 3000);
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

function renderCustomersList() {
  const query = $("customer-search").value.trim().toLowerCase();
  const customers = state.db.customers || [];
  $("customers-count").textContent = String(customers.length);

  const filtered = customers.filter((c) => {
    if (!query) return true;
    return (
      (c.name || "").toLowerCase().includes(query) ||
      (c.phone || "").toLowerCase().includes(query)
    );
  });

  const container = $("customers-list");
  if (filtered.length === 0) {
    container.innerHTML = `<p class="muted-text" style="text-align:center;padding:20px;">لا يوجد عملاء مطابقون للبحث.</p>`;
    return;
  }

  container.innerHTML = filtered
    .map((c) => {
      const { balance } = getCustomerTotals(c);
      const waUrl = buildWhatsAppUrl(c.phone);
      const waBtn = waUrl
        ? `<button class="btn-wa-mini" data-wa-url="${escapeHtml(waUrl)}">واتساب</button>`
        : "";
      return `
        <div class="customer-item" data-id="${c.id}">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
            <div class="customer-item-name">${escapeHtml(c.name)}</div>
            ${waBtn}
          </div>
          <div class="customer-item-meta">
            <span dir="ltr">${escapeHtml(c.phone || "بدون هاتف")}</span>
            <span>المتبقي: ${formatMoney(balance)}</span>
          </div>
        </div>
      `;
    })
    .join("");

  container.querySelectorAll("[data-wa-url]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      window.open(btn.dataset.waUrl, "_blank");
    });
  });

  container.querySelectorAll(".customer-item").forEach((el) => {
    el.addEventListener("click", () => {
      state.selectedCustomerId = Number(el.dataset.id);
      renderSelectedCustomer();
      $("mobile-customers-list-view").classList.add("hidden");
      $("mobile-customer-detail-view").classList.remove("hidden");
    });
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
  $("detail-phone").textContent = customer.phone ? `الهاتف: ${customer.phone}` : "بدون هاتف";
  $("detail-created").textContent = `أضيف: ${customer.createdAt || "-"}`;

  const delivEl = $("detail-delivery");
  if (customer.deliveryDate) {
    delivEl.textContent = `معاد التسليم: ${customer.deliveryDate}`;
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
    tailorsEl.textContent = tailorParts.join(" | ");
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

  const renderMeasCards = (list) =>
    list
      .map(([key, label]) => {
        const val = (customer.measurements && customer.measurements[key]) || "-";
        return `
      <div class="meas-card">
        <div class="meas-label">${escapeHtml(label)}</div>
        <div class="meas-val">${escapeHtml(val)}</div>
      </div>
    `;
      })
      .join("");

  $("detail-measurements").innerHTML = `
    <div style="grid-column:1/-1;font-weight:700;color:var(--navy);margin-top:4px;">الجاكيت</div>
    ${renderMeasCards(JACKET_MEASUREMENTS)}
    <div style="grid-column:1/-1;font-weight:700;color:var(--navy);margin-top:10px;">البنطلون</div>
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

  const txs = [...(customer.transactions || [])].sort((a, b) =>
    (b.date || "").localeCompare(a.date || "")
  );

  const box = $("customer-tx-cards");
  if (txs.length === 0) {
    box.innerHTML = `<p class="muted-text" style="text-align:center;">لا توجد معاملات مسجلة.</p>`;
    return;
  }

  box.innerHTML = txs
    .map((tx) => {
      const bal = Number(tx.total || 0) - Number(tx.paid || 0);
      return `
        <div class="tx-card">
          <div class="tx-card-top">
            <span>${escapeHtml(tx.item)}</span>
            <span>${escapeHtml(tx.date)}</span>
          </div>
          <div class="tx-card-sub">
            القماش: ${escapeHtml(tx.fabric || "-")} | الأمتار: ${escapeHtml(tx.meters || "-")}
            ${tx.note ? `<br/>ملاحظة: ${escapeHtml(tx.note)}` : ""}
          </div>
          <div class="tx-card-money">
            <span>الإجمالي: <strong>${formatMoney(tx.total)}</strong></span>
            <span>المدفوع: <strong class="text-success">${formatMoney(tx.paid)}</strong></span>
            <span>المتبقي: <strong class="text-gold">${formatMoney(bal)}</strong></span>
          </div>
          <div class="tx-card-actions">
            <button class="btn btn-navy-outline btn-sm" data-edit-tx="${tx.id}">تعديل</button>
            <button class="btn btn-danger-outline btn-sm" data-del-tx="${tx.id}">حذف</button>
          </div>
        </div>
      `;
    })
    .join("");

  box.querySelectorAll("[data-edit-tx]").forEach((btn) => {
    btn.addEventListener("click", () => openTxModal(customer.id, Number(btn.dataset.editTx)));
  });
  box.querySelectorAll("[data-del-tx]").forEach((btn) => {
    btn.addEventListener("click", () => deleteTransaction(Number(btn.dataset.delTx)));
  });
}

function renderGlobalTransactions() {
  const query = $("global-tx-search").value.trim().toLowerCase();
  const typeFilter = $("global-tx-type").value;
  const unpaidOnly = $("global-tx-unpaid").checked;

  const rows = [];
  for (const c of state.db.customers || []) {
    for (const tx of c.transactions || []) {
      const balance = Number(tx.total || 0) - Number(tx.paid || 0);
      if (typeFilter && tx.item !== typeFilter) continue;
      if (unpaidOnly && balance <= 0) continue;
      if (query) {
        const hay = [c.name, c.phone, tx.date, tx.item, tx.fabric, tx.note]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(query)) continue;
      }
      rows.push({ customer: c, tx, balance });
    }
  }
  rows.sort((a, b) => (b.tx.date || "").localeCompare(a.tx.date || ""));

  let sumTotal = 0;
  let sumPaid = 0;
  for (const r of rows) {
    sumTotal += Number(r.tx.total || 0);
    sumPaid += Number(r.tx.paid || 0);
  }
  $("global-stat-count").textContent = String(rows.length);
  $("global-stat-total").textContent = formatMoney(sumTotal);
  $("global-stat-paid").textContent = formatMoney(sumPaid);
  $("global-stat-balance").textContent = formatMoney(sumTotal - sumPaid);

  const box = $("global-tx-cards");
  if (rows.length === 0) {
    box.innerHTML = `<p class="muted-text" style="text-align:center;">لا توجد معاملات مطابقة.</p>`;
    return;
  }

  box.innerHTML = rows
    .map(
      ({ customer, tx, balance }) => `
      <div class="tx-card">
        <div class="tx-card-top">
          <a href="#" data-jump-cust="${customer.id}">${escapeHtml(customer.name)}</a>
          <span>${escapeHtml(tx.date)}</span>
        </div>
        <div class="tx-card-sub">
          ${escapeHtml(tx.item)} | ${escapeHtml(tx.fabric || "-")} (${escapeHtml(tx.meters || "-")} م)
          ${customer.phone ? `| ${escapeHtml(customer.phone)}` : ""}
        </div>
        <div class="tx-card-money">
          <span>الإجمالي: <strong>${formatMoney(tx.total)}</strong></span>
          <span>المدفوع: <strong class="text-success">${formatMoney(tx.paid)}</strong></span>
          <span>المتبقي: <strong class="text-gold">${formatMoney(balance)}</strong></span>
        </div>
      </div>
    `
    )
    .join("");

  box.querySelectorAll("[data-jump-cust]").forEach((link) => {
    link.addEventListener("click", (e) => {
      e.preventDefault();
      state.selectedCustomerId = Number(link.dataset.jumpCust);
      switchTab("customers");
      renderSelectedCustomer();
      $("mobile-customers-list-view").classList.add("hidden");
      $("mobile-customer-detail-view").classList.remove("hidden");
    });
  });
}

function renderAll() {
  renderCustomersList();
  renderSelectedCustomer();
  renderGlobalTransactions();
}

function switchTab(tabName) {
  document.querySelectorAll(".bottom-nav .nav-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.tab === tabName);
  });
  document.querySelectorAll(".tab-panel").forEach((p) => {
    p.classList.toggle("active", p.id === `tab-${tabName}`);
  });
}

function updateCustomerBalancePreview() {
  const price = Number($("cust-price").value || 0);
  const paid = Number($("cust-paid").value || 0);
  $("cust-remaining").value = formatMoney(price - paid);
}

function openCustomerModal(customer = null) {
  $("modal-customer-title").textContent = customer ? "تعديل بيانات العميل" : "إضافة عميل جديد";
  $("cust-id").value = customer ? String(customer.id) : "";
  $("cust-name").value = customer ? customer.name : "";
  const { code, num } = splitPhone(customer ? customer.phone : "");
  $("cust-country-code").value = code;
  $("cust-phone").value = num;
  $("cust-jacket-notes").value = customer ? customer.jacketNotes || "" : "";
  $("cust-trouser-notes").value = customer ? customer.trouserNotes || "" : "";
  $("cust-jacket-tailor").value = customer ? customer.jacketTailor || "" : "";
  $("cust-trouser-tailor").value = customer ? customer.trouserTailor || "" : "";
  $("cust-shirt-tailor").value = customer ? customer.shirtTailor || "" : "";
  $("cust-delivery-date").value = customer ? customer.deliveryDate || "" : "";
  for (const [key] of MEASUREMENT_LABELS) {
    $(`m-${key}`).value =
      customer && customer.measurements ? customer.measurements[key] || "" : "";
  }
  const paySection = $("cust-initial-payment-section");
  if (customer) {
    paySection.classList.add("hidden");
  } else {
    paySection.classList.remove("hidden");
    $("cust-fabric").value = "";
    $("cust-meters").value = "";
    $("cust-price").value = "0";
    $("cust-paid").value = "0";
    updateCustomerBalancePreview();
  }
  openModal("modal-customer");
}

async function saveCustomerForm(e) {
  e.preventDefault();
  const idStr = $("cust-id").value;
  const name = $("cust-name").value.trim();
  if (!name) return;

  const measurements = {};
  for (const [key] of MEASUREMENT_LABELS) {
    measurements[key] = $(`m-${key}`).value.trim();
  }
  const ts = nowIso();
  touchSyncMeta(ts);
  const fullPhone = combinePhone($("cust-country-code").value, $("cust-phone").value);
  const jNotes = $("cust-jacket-notes").value;
  const tNotes = $("cust-trouser-notes").value;
  const jTailor = $("cust-jacket-tailor").value.trim();
  const tTailor = $("cust-trouser-tailor").value.trim();
  const sTailor = $("cust-shirt-tailor").value.trim();
  const dDate = $("cust-delivery-date").value;

  if (idStr) {
    const cid = Number(idStr);
    const cust = state.db.customers.find((c) => c.id === cid);
    if (cust) {
      cust.name = name;
      cust.phone = fullPhone;
      cust.jacketNotes = jNotes;
      cust.trouserNotes = tNotes;
      cust.jacketTailor = jTailor;
      cust.trouserTailor = tTailor;
      cust.shirtTailor = sTailor;
      cust.deliveryDate = dDate;
      cust.notes = "";
      cust.measurements = measurements;
      cust.updatedAt = ts;
    }
    showToast("تم تحديث بيانات العميل.");
  } else {
    const cid = nextId();
    const newCust = {
      id: cid,
      name,
      phone: fullPhone,
      jacketNotes: jNotes,
      trouserNotes: tNotes,
      jacketTailor: jTailor,
      trouserTailor: tTailor,
      shirtTailor: sTailor,
      deliveryDate: dDate,
      notes: "",
      createdAt: todayIso(),
      updatedAt: ts,
      measurements,
      transactions: [],
    };
    const fabric = $("cust-fabric").value.trim();
    const meters = $("cust-meters").value.trim();
    const price = Number($("cust-price").value || 0);
    const paid = Number($("cust-paid").value || 0);
    if (price > 0 || paid > 0 || fabric || meters) {
      newCust.transactions.push({
        id: nextId(),
        date: todayIso(),
        item: "بدلة",
        fabric,
        meters,
        total: price,
        paid,
        note: "",
        updatedAt: ts,
      });
    }
    state.db.customers.push(newCust);
    state.selectedCustomerId = cid;
    showToast("تمت إضافة العميل.");
  }

  await persistLocalAndSync();
  closeModal("modal-customer");
  renderAll();
  if (state.selectedCustomerId) {
    $("mobile-customers-list-view").classList.add("hidden");
    $("mobile-customer-detail-view").classList.remove("hidden");
  }
}

async function deleteSelectedCustomer() {
  const customer = state.db.customers.find((c) => c.id === state.selectedCustomerId);
  if (!customer) return;
  const ok = await confirmDialog(
    "تأكيد حذف العميل",
    `هل أنت متأكد من حذف العميل «${customer.name}» وجميع معاملاته؟`
  );
  if (!ok) return;

  const ts = nowIso();
  touchSyncMeta(ts);
  state.db.syncMeta.deletedCustomers[String(customer.id)] = ts;
  state.db.customers = state.db.customers.filter((c) => c.id !== customer.id);
  state.selectedCustomerId = null;

  await persistLocalAndSync();
  renderAll();
  showToast("تم حذف العميل.");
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
  const txData = {
    date: $("tx-date").value,
    item: $("tx-item").value,
    fabric: $("tx-fabric").value.trim(),
    meters: $("tx-meters").value.trim(),
    total: Number($("tx-total").value || 0),
    paid: Number($("tx-paid").value || 0),
    note: $("tx-note").value,
    updatedAt: ts,
  };

  if (txId) {
    const tid = Number(txId);
    const idx = cust.transactions.findIndex((t) => t.id === tid);
    if (idx !== -1) cust.transactions[idx] = { id: tid, ...txData };
    showToast("تم تعديل المعاملة.");
  } else {
    cust.transactions.push({ id: nextId(), ...txData });
    showToast("تمت إضافة المعاملة.");
  }
  cust.updatedAt = ts;

  await persistLocalAndSync();
  closeModal("modal-tx");
  renderAll();
}

async function deleteTransaction(txId) {
  const ok = await confirmDialog("تأكيد الحذف", "هل أنت متأكد من حذف هذه المعاملة؟");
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
  document.querySelectorAll(".bottom-nav .nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });
  document.querySelectorAll("[data-close]").forEach((btn) => {
    btn.addEventListener("click", () => closeModal(btn.dataset.close));
  });
  $("error-banner-close").addEventListener("click", hideErrorBanner);

  $("customer-search").addEventListener("input", renderCustomersList);
  $("global-tx-search").addEventListener("input", renderGlobalTransactions);
  $("global-tx-type").addEventListener("change", renderGlobalTransactions);
  $("global-tx-unpaid").addEventListener("change", renderGlobalTransactions);

  $("btn-back-to-list").addEventListener("click", () => {
    state.selectedCustomerId = null;
    $("mobile-customer-detail-view").classList.add("hidden");
    $("mobile-customers-list-view").classList.remove("hidden");
  });

  $("btn-add-customer").addEventListener("click", () => openCustomerModal(null));
  $("btn-edit-customer").addEventListener("click", () => {
    const c = state.db.customers.find((x) => x.id === state.selectedCustomerId);
    if (c) openCustomerModal(c);
  });
  $("btn-delete-customer").addEventListener("click", deleteSelectedCustomer);
  $("btn-print-slip").addEventListener("click", () => chooseSlipScope("print"));
  $("btn-export-slip-img").addEventListener("click", () => chooseSlipScope("image"));

  $("form-customer").addEventListener("submit", saveCustomerForm);
  $("cust-price").addEventListener("input", updateCustomerBalancePreview);
  $("cust-paid").addEventListener("input", updateCustomerBalancePreview);

  $("btn-add-tx").addEventListener("click", () => {
    if (state.selectedCustomerId) openTxModal(state.selectedCustomerId, null);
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
  try {
    state.db = await DB.loadDatabase();
    if (Drive.initTokenState) await Drive.initTokenState();
    renderDriveStatus();
    renderAll();
    syncWithCloud(true);
    setInterval(() => syncWithCloud(true), 30000);
  } catch (err) {
    showErrorBanner(err.message || "تعذر تحميل قاعدة البيانات المحلية.");
  }
});
