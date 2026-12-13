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

const state = {
  db: { customers: [], seq: 1, settings: { tailoringProducts: [] } },
  selectedCustomerId: null,
  selectMode: false, // تحديد أكتر من عميل للمسح
  picked: new Set(),
  status: null,
  section: "tailoring",
  editingPaid: null,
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

function groupCustomerOperations(transactions) {
  const ops = [];
  const byKey = new Map();
  for (const tx of transactions || []) {
    if (Array.isArray(tx.items) && tx.items.length) {
      ops.push({ visitId: tx.visitId || null, txs: [tx] });
      continue;
    }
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

function showToast(msg, kind) {
  const el = $("toast");
  const isError = kind === "error";
  el.innerHTML = `<span class="toast-ic">${isError ? "!" : "✓"}</span><span>${escapeHtml(msg)}</span>`;
  el.classList.toggle("toast-error", isError);
  el.classList.remove("hidden");
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => el.classList.add("hidden"), 3200);
}

function showErrorBanner(msg) {
  $("error-banner-text").textContent = msg;
  $("error-banner").classList.remove("hidden");
}

function hideErrorBanner() {
  $("error-banner").classList.add("hidden");
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { "Content-Type": "application/json; charset=utf-8" },
    ...options,
  });
  let data = null;
  const ct = res.headers.get("content-type") || "";
  if (ct.includes("application/json")) {
    data = await res.json();
  }
  if (!res.ok) {
    const errMsg = (data && data.error) || `فشل الطلب (${res.status})`;
    showErrorBanner(errMsg);
    throw new Error(errMsg);
  }
  hideErrorBanner();
  return data;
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

async function loadInitialData() {
  const [status, db] = await Promise.all([api("/api/status"), api("/api/data")]);
  state.status = status;
  state.db = db;
  renderStatus();
  renderAll();
}

function renderStatus() {
  const st = state.status;
  if (!st) return;
  $("local-data-path").textContent = st.dataFile || st.dataDir || "";

  const configured = Boolean(st.gdriveConfigured);
  const signedIn = Boolean(st.gdriveSignedIn);

  $("gdrive-unconfigured-note").classList.toggle("hidden", configured);
  $("btn-gdrive-upload").disabled = !configured;
  $("btn-gdrive-restore").disabled = !configured;

  const badge = $("gdrive-status-badge");
  const syncBtn = $("btn-sync-now");
  if (!configured) {
    badge.textContent = "غير مفعّل";
    badge.classList.remove("connected");
    $("btn-gdrive-logout").classList.add("hidden");
    if (syncBtn) syncBtn.classList.add("hidden");
  } else if (signedIn) {
    badge.textContent = "متصل بحساب Google (مزامنة تلقائية)";
    badge.classList.add("connected");
    $("btn-gdrive-logout").classList.remove("hidden");
    if (syncBtn) syncBtn.classList.remove("hidden");
  } else {
    badge.textContent = "جاهز لتسجيل الدخول";
    badge.classList.remove("connected");
    $("btn-gdrive-logout").classList.add("hidden");
    if (syncBtn) syncBtn.classList.remove("hidden");
  }
}

let _syncInFlight = false;
async function syncWithCloud(silent = true) {
  if (_syncInFlight || !state.status || !state.status.gdriveConfigured) return;
  if (silent && !state.status.gdriveSignedIn) return;
  _syncInFlight = true;
  const pillText = $("autosave-text");
  if (pillText) pillText.textContent = "جاري المزامنة...";
  try {
    const res = await fetch("/api/gdrive/sync", {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: "{}",
    });
    if (!res.ok) {
      if (!silent) {
        const err = await res.json().catch(() => ({}));
        showErrorBanner(err.error || "تعذرت المزامنة مع Google Drive.");
      }
      return;
    }
    const payload = await res.json();
    state.status.gdriveSignedIn = true;
    state.db = payload.data;
    renderStatus();
    renderAll();
    if (!silent) showToast("تمت المزامنة مع Google Drive بنجاح.");
  } catch (_) {
    if (!silent) showErrorBanner("تعذر الاتصال بالإنترنت للمزامنة.");
  } finally {
    _syncInFlight = false;
    if (pillText) pillText.textContent = "محفوظ تلقائياً";
  }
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
  $("btn-select-mode").classList.toggle("hidden", state.selectMode);
  $("select-actions").classList.toggle("hidden", !state.selectMode);
  const n = state.picked.size;
  $("select-count").textContent = `${n} محدد`;
  $("btn-delete-selected").disabled = n === 0;
  $("btn-delete-selected").textContent = n ? `مسح المحدد (${n})` : "مسح المحدد";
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
    container.innerHTML = `<div class="muted-text" style="text-align:center;padding:24px;">${customers.length ? "مفيش عميل بالاسم أو الرقم ده." : "لسه مفيش عملاء. دوس «عميل جديد»."}</div>`;
    return;
  }

  container.innerHTML = filtered
    .map((c) => {
      const { balance } = getCustomerTotals(c);
      const isActive = c.id === state.selectedCustomerId ? "active" : "";
      const waUrl = buildWhatsAppUrl(c.phone);
      const picked = state.picked.has(c.id);
      const waBtn = waUrl && !state.selectMode
        ? `<button class="wa-round" data-wa-url="${escapeHtml(waUrl)}" title="واتساب" aria-label="واتساب"><svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="currentColor" d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm0 18.2a8.2 8.2 0 0 1-4.2-1.1l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.3-.4.7-1.4.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.7 11.8 11.8 0 0 0 4.5 4c1.7.7 2.3.8 3.2.6.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.1-1.2l-.5-.3z"/></svg></button>`
        : "";
      const initial = escapeHtml(String(c.name || "؟").trim().charAt(0) || "؟");
      const money = balance > 0
        ? `<span class="bal-chip due">المتبقي ${formatMoney(balance)}</span>`
        : `<span class="bal-chip clear">خالص</span>`;
      return `
        <div class="customer-item ${isActive} ${picked ? "picked" : ""}" data-id="${c.id}">
          <div class="cust-avatar">${picked ? "✓" : initial}</div>
          <div class="cust-main">
            <div class="customer-item-name">${escapeHtml(c.name)}</div>
            <div class="customer-item-meta">
              ${c.phone ? `<span dir="ltr">${escapeHtml(c.phone)}</span>` : `<span>من غير تليفون</span>`}
              ${money}
            </div>
          </div>
          ${waBtn}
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
      if (state.selectMode) {
        const id = Number(el.dataset.id);
        if (state.picked.has(id)) state.picked.delete(id);
        else state.picked.add(id);
        renderCustomersList();
        return;
      }
      state.selectedCustomerId = Number(el.dataset.id);
      renderCustomersList();
      renderSelectedCustomer();
    });
  });
}

function renderSelectedCustomer() {
  const customer = (state.db.customers || []).find(
    (c) => c.id === state.selectedCustomerId
  );

  if (!customer) {
    $("customer-empty-state").classList.remove("hidden");
    $("customer-detail-content").classList.add("hidden");
    return;
  }

  $("customer-empty-state").classList.add("hidden");
  $("customer-detail-content").classList.remove("hidden");

  $("detail-name").textContent = customer.name;
  $("detail-phone").textContent = customer.phone ? `الهاتف: ${customer.phone}` : "بدون رقم هاتف";
  $("detail-created").textContent = `تاريخ الإضافة: ${customer.createdAt || "-"}`;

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

  const deliverCustBtn = $("btn-deliver-customer");
  if (deliverCustBtn) {
    deliverCustBtn.classList.toggle("hidden", !(totals.balance > 0));
    deliverCustBtn.textContent = `✓ تم التسليم — سداد المتبقي (${formatMoney(totals.balance)} ج.م)`;
    deliverCustBtn.onclick = totals.balance > 0 ? () => deliverCustomer(customer) : null;
  }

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

  const ops = groupCustomerOperations(customer.transactions || []);

  const tbody = $("customer-tx-tbody");
  if (ops.length === 0) {
    tbody.innerHTML = `<tr><td colspan="10" style="text-align:center;color:#627084;">لا توجد معاملات مسجلة لهذا العميل.</td></tr>`;
    return;
  }

  tbody.innerHTML = ops
    .map((op, idx) => {
      const countBadge = op.items.length > 1 ? ` <span class="op-items-count">${op.items.length} قطع</span>` : "";
      return `
        <tr class="op-clickable" data-op-idx="${idx}">
          <td>${escapeHtml(op.date)}</td>
          <td>${escapeHtml(op.title)}${countBadge}</td>
          <td>${escapeHtml(op.fabric || "-")}</td>
          <td>${escapeHtml(op.meters || "-")}</td>
          <td>${formatMoney(op.total)}</td>
          <td>${formatMoney(op.paid)}</td>
          <td><strong>${formatMoney(op.balance)}</strong></td>
          <td>${escapeHtml(op.note || "-")}</td>
          <td>${systemBadge(op.primaryTx)}</td>
          <td>
            ${op.balance > 0 ? `<button class="btn btn-deliver btn-sm" data-deliver-op="${idx}">✓ تم التسليم</button>` : ""}
            <button class="btn btn-gold btn-sm" data-edit-paid="${idx}">تعديل المدفوع</button>
            <button class="btn btn-navy-outline btn-sm" data-open-op="${idx}">التفاصيل</button>
            ${op.txs.length === 1 && (!op.primaryTx.items || op.primaryTx.items.length <= 1) ? `<button class="btn btn-navy-outline btn-sm" data-edit-tx="${op.primaryTx.id}">تعديل</button>` : ""}
            <button class="btn btn-danger-outline btn-sm" data-del-op="${idx}">حذف</button>
          </td>
        </tr>
      `;
    })
    .join("");

  tbody.querySelectorAll("[data-deliver-op]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      deliverOperation(customer, ops[Number(btn.dataset.deliverOp)]);
    });
  });
  tbody.querySelectorAll("[data-open-op]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      openOperationDetailModal(customer, ops[Number(btn.dataset.openOp)]);
    });
  });
  tbody.querySelectorAll("[data-op-idx]").forEach((tr) => {
    tr.addEventListener("click", (e) => {
      if (e.target.closest("button")) return;
      openOperationDetailModal(customer, ops[Number(tr.dataset.opIdx)]);
    });
  });
  tbody.querySelectorAll("[data-edit-paid]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      openEditPaidModal(customer.id, ops[Number(btn.dataset.editPaid)]);
    });
  });
  tbody.querySelectorAll("[data-edit-tx]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      openTxModal(customer.id, Number(btn.dataset.editTx));
    });
  });
  tbody.querySelectorAll("[data-del-op]").forEach((btn) => {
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
        const hay = [
          c.name,
          c.phone,
          op.date,
          op.title,
          op.fabric,
          op.note,
          ...op.items.map((it) => `${it.itemType} ${it.fabricName}`),
        ]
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

  const tbody = $("global-tx-tbody");
  if (rows.length === 0) {
    tbody.innerHTML = `<tr><td colspan="11" style="text-align:center;color:#627084;">لا توجد معاملات مطابقة.</td></tr>`;
    return;
  }

  tbody.innerHTML = rows
    .map(
      ({ customer, op }, idx) => `
      <tr class="op-clickable" data-global-op="${idx}">
        <td>${escapeHtml(op.date)}</td>
        <td><a href="#" data-jump-cust="${customer.id}">${escapeHtml(customer.name)}</a></td>
        <td>${escapeHtml(customer.phone || "-")}</td>
        <td>${escapeHtml(op.title)}${op.items.length > 1 ? ` <span class="op-items-count">${op.items.length} قطع</span>` : ""}</td>
        <td>${escapeHtml(op.fabric || "-")}</td>
        <td>${escapeHtml(op.meters || "-")}</td>
        <td>${formatMoney(op.total)}</td>
        <td>${formatMoney(op.paid)}</td>
        <td><strong>${formatMoney(op.balance)}</strong></td>
        <td>${escapeHtml(op.note || "-")}</td>
        <td>${op.balance > 0 ? `<button class="btn btn-deliver btn-sm" data-global-deliver="${idx}">✓ تم التسليم</button>` : `<span class="text-success">✓ خالص</span>`}</td>
      </tr>
    `
    )
    .join("");

  tbody.querySelectorAll("[data-global-deliver]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const row = rows[Number(btn.dataset.globalDeliver)];
      if (row) deliverOperation(row.customer, row.op);
    });
  });

  tbody.querySelectorAll("[data-jump-cust]").forEach((link) => {
    link.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      state.selectedCustomerId = Number(link.dataset.jumpCust);
      switchSection("tailoring");
      switchTab("customers");
      renderCustomersList();
      renderSelectedCustomer();
    });
  });
  tbody.querySelectorAll("[data-global-op]").forEach((tr) => {
    tr.addEventListener("click", (e) => {
      if (e.target.closest("a")) return;
      const r = rows[Number(tr.dataset.globalOp)];
      if (r) openOperationDetailModal(r.customer, r.op);
    });
  });
}

function syncProductTypeSelectors() {
  const prods = getTailoringProducts();
  const sel = $("global-tx-type");
  if (sel) {
    const cur = sel.value;
    sel.innerHTML =
      `<option value="">كل الأنواع</option>` +
      prods.map((p) => `<option value="${escapeHtml(p.name)}">${escapeHtml(p.name)}</option>`).join("") +
      `<option value="أخرى">أخرى</option>`;
    sel.value = cur;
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
        <input type="number" class="tailor-prod-fee" data-tp-fee="${idx}" min="0" step="0.01" inputmode="decimal" value="${escapeHtml(p.fee)}" placeholder="0" />
        ${prods.length > 1 ? `<button type="button" class="btn btn-danger-outline btn-sm" data-tp-del="${idx}">حذف</button>` : `<span></span>`}
      </div>
    `
    )
    .join("");
  host.querySelectorAll("[data-tp-del]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const list = collectTailoringSettingsFromDom();
      list.splice(Number(btn.dataset.tpDel), 1);
      if (!list.length) return;
      state.db.settings = { tailoringProducts: list };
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
  const list = collectTailoringSettingsFromDom();
  const saved = await api("/api/settings", {
    method: "PUT",
    body: JSON.stringify({ tailoringProducts: list }),
  });
  state.db.settings = saved;
  syncProductTypeSelectors();
  showToast("تم حفظ تفاصيل الترزية.");
  syncWithCloud(true);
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
  state.db.settings = { tailoringProducts: list };
  nameInp.value = "";
  feeInp.value = "";
  renderTailoringSettings();
  saveTailoringSettings();
}

function switchSection(sec) {
  state.section = sec === "fabrics" || sec === "expenses" ? sec : "tailoring";
  document.querySelectorAll(".section-switcher .sec-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.section === state.section);
  });
  if (state.section === "fabrics") {
    document.querySelectorAll(".nav-btn").forEach((b) => b.classList.remove("active"));
    document.querySelectorAll(".tab-panel").forEach((p) => p.classList.toggle("active", p.id === "tab-sales"));
    if (salesView) salesView.refresh();
  } else if (state.section === "expenses") {
    document.querySelectorAll(".nav-btn").forEach((b) => b.classList.remove("active"));
    document.querySelectorAll(".tab-panel").forEach((p) => p.classList.toggle("active", p.id === "tab-expenses"));
    if (expensesView) expensesView.refresh();
  } else {
    switchTab("customers");
  }
}

function switchTab(tabName) {
  if (tabName !== "backup" && tabName !== "system") {
    state.section = "tailoring";
    document.querySelectorAll(".section-switcher .sec-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.section === "tailoring");
    });
  }
  document.querySelectorAll(".nav-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.tab === tabName);
  });
  document.querySelectorAll(".tab-panel").forEach((p) => {
    p.classList.toggle("active", p.id === `tab-${tabName}`);
  });
}

// ------------------------------------------------------------------ الربط مع السيستم
function cloudApi(path, options = {}) {
  return fetch(path, {
    ...options,
    headers: { "Content-Type": "application/json; charset=utf-8", "X-Almostafa": "1", ...(options.headers || {}) },
  }).then(async (res) => {
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error((data && data.error) || `فشل الطلب (${res.status})`);
    return data;
  });
}

const cloud = AlMostafaCloud.create({
  device: "الكمبيوتر",
  run: async (requests) => (await cloudApi("/api/cloud/run", { method: "POST", body: JSON.stringify({ requests }) })).results,
  isConfigured: async () => {
    const c = await cloudApi("/api/cloud/config");
    state.cloudConfig = c;
    return c.configured;
  },
  loadState: async () => (await cloudApi("/api/cloud/state")).state,
  saveState: (st) => cloudApi("/api/cloud/state", { method: "PUT", body: JSON.stringify({ state: st }) }),
  getCustomers: () => state.db.customers || [],
  upsertCustomers: async (list) => {
    const res = await cloudApi("/api/cloud/customers", { method: "POST", body: JSON.stringify({ customers: list }) });
    for (const saved of res.customers || []) {
      const idx = state.db.customers.findIndex((c) => c.id === saved.id);
      if (idx === -1) state.db.customers.push(saved);
      else state.db.customers[idx] = saved;
    }
  },
  removeCustomers: async (ids) => {
    const done = new Set();
    for (const id of ids) {
      await api(`/api/customers/${id}`, { method: "DELETE" }).catch(() => undefined);
      done.add(id);
    }
    state.db.customers = state.db.customers.filter((c) => !done.has(c.id));
    if (done.has(state.selectedCustomerId)) state.selectedCustomerId = null;
  },
  onChange: () => {
    renderSystemStatus();
    if (state.db && state.db.customers) renderAll();
  },
});

function systemBadge(tx) {
  const info = cloud.orderInfo(tx.visitId);
  if (!info) return `<span class="muted-text">—</span>`;
  return `<span class="cf-badge ${info.tone}" title="${escapeHtml(info.label)}">${escapeHtml(info.orderNo || (info.tone === "bad" ? "مرفوض" : "مستني"))}</span>`;
}

function renderSystemStatus() {
  const st = cloud.status();
  const pill = $("system-pill");
  const text = $("system-pill-text");
  if (pill) {
    pill.classList.toggle("hidden", !st.configured);
    let label = "السيستم: متصل";
    if (st.busy) label = "السيستم: بيزامن...";
    else if (st.lastError) label = "السيستم: مفيش اتصال";
    if (st.pending) label += ` — ${st.pending} مستني`;
    text.textContent = label;
    pill.classList.toggle("pill-warn", !!st.lastError || st.pending > 0);
  }
  const box = $("sys-status");
  if (!box) return;
  const cfg = state.cloudConfig || {};
  if (document.activeElement && document.activeElement.closest && !document.activeElement.closest("#form-system")) {
    $("sys-server").value = cfg.server || "";
    $("sys-database").value = cfg.database || "";
    $("sys-user").value = cfg.user || "";
    $("sys-device").value = cfg.device || "";
  }
  $("sys-password-hint").classList.toggle("hidden", !cfg.hasPassword);
  const lines = [];
  if (!st.configured) lines.push("الاتصال لسه متظبطش. اكتب البيانات واضغط «حفظ واختبار الاتصال».");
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
}

async function saveSystemForm(e) {
  e.preventDefault();
  const err = $("sys-error");
  err.classList.add("hidden");
  const btn = $("btn-sys-save");
  btn.disabled = true;
  try {
    const cfg = await cloudApi("/api/cloud/config", {
      method: "POST",
      body: JSON.stringify({
        server: $("sys-server").value.trim(),
        database: $("sys-database").value.trim(),
        user: $("sys-user").value.trim(),
        password: $("sys-password").value,
        device: $("sys-device").value.trim(),
      }),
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
  state.openForm = AlMostafaForms.mountCustomerForm($("customer-form-host"), {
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

async function addOrderTransactions(customer, order) {
  const visitId = cloud.newId();
  const tx = AlMostafaForms.orderToTransaction(order, visitId);
  const created = await api(`/api/customers/${customer.id}/transactions`, {
    method: "POST",
    body: JSON.stringify(tx),
  });
  customer.transactions.push(created);
  cloud.queueOrder(customer, order, visitId);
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
  const payload = { ...data.customer };
  if (existing) {
    const updated = await api(`/api/customers/${existing.id}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    });
    const idx = state.db.customers.findIndex((c) => c.id === updated.id);
    if (idx !== -1) state.db.customers[idx] = updated;
    cloud.queueCustomer(updated);
    showToast("تم تحديث بيانات العميل وحفظها.");
  } else {
    const created = await api("/api/customers", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    state.db.customers.push(created);
    state.selectedCustomerId = created.id;
    if (data.order) await addOrderTransactions(created, data.order);
    else cloud.queueCustomer(created);
    showToast(data.order ? "تمت إضافة العميل وطلبه، وهيتبعت للسيستم." : "تمت إضافة العميل وحفظه.");
  }

  closeModal("modal-customer");
  renderAll();
  syncWithCloud(true);
}

function openOrderModal(customerId) {
  const customer = (state.db.customers || []).find((c) => c.id === customerId);
  if (!customer) return;
  state.openForm = AlMostafaForms.mountOrderForm($("order-form-host"), {
    customer,
    cloud,
    tailoringProducts: getTailoringProducts(),
    onCancel: () => closeModal("modal-order"),
    onSubmit: async ({ order }) => {
      await addOrderTransactions(customer, order);
      if (order.dueDate) {
        const updated = await api(`/api/customers/${customer.id}`, { method: "PUT", body: JSON.stringify({ ...customer, deliveryDate: order.dueDate }) });
        Object.assign(customer, updated, { transactions: customer.transactions });
      }
      closeModal("modal-order");
      renderAll();
      showToast("تم حفظ الطلب، وهيتبعت للسيستم.");
      syncWithCloud(true);
    },
  });
  openModal("modal-order");
}

function openOperationDetailModal(customer, op) {
  if (!customer || !op) return;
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

  $("op-detail-body").innerHTML = `
    <div class="detail-meta" style="margin-bottom:10px">
      <span class="meta-chip">العميل: ${escapeHtml(customer.name)}</span>
      <span class="meta-chip">التاريخ: ${escapeHtml(op.date)}</span>
      ${op.dueDate ? `<span class="meta-chip">التسليم: ${escapeHtml(op.dueDate)}</span>` : ""}
      ${systemBadge(op.primaryTx)}
    </div>
    <div class="stats-row" style="margin-bottom:12px">
      <div class="stat-box"><span class="stat-label">الإجمالي</span><strong class="stat-value">${formatMoney(op.total)}</strong></div>
      <div class="stat-box"><span class="stat-label">المدفوع</span><strong class="stat-value text-success">${formatMoney(op.paid)}</strong></div>
      <div class="stat-box"><span class="stat-label">المتبقي</span><strong class="stat-value text-gold">${formatMoney(op.balance)}</strong></div>
    </div>
    <h4 style="margin:8px 0">تفاصيل القطع (${op.items.length})</h4>
    <div class="op-items-list">${piecesHtml}</div>
    ${op.note ? `<p class="muted-text" style="margin-top:10px">ملاحظات العملية: ${escapeHtml(op.note)}</p>` : ""}
    <div class="modal-footer" style="margin-top:14px">
      ${op.balance > 0 ? `<button type="button" id="btn-op-detail-deliver" class="btn btn-deliver">✓ تم التسليم — سداد المتبقي (${formatMoney(op.balance)} ج.م)</button>` : ""}
      <button type="button" id="btn-op-detail-paid" class="btn btn-gold">تعديل المدفوع</button>
      <button type="button" class="btn btn-ghost" data-close="modal-op-detail">إغلاق</button>
    </div>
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
  openModal("modal-op-detail");
}

async function deliverOperation(customer, op) {
  if (!customer || !op || !(op.balance > 0)) return;
  const ok = await confirmDialog(
    "تأكيد التسليم والسداد",
    `تأكيد تسليم «${op.title}» للعميل «${customer.name}» وسداد المتبقي (${formatMoney(op.balance)} ج.م) بالكامل؟ هيتسجل في السيستم إنه اتسلّم وخلص حسابه.`
  );
  if (!ok) return;
  const today = todayIso();
  const visited = new Set();
  let hadUnlinked = false;
  for (const t of op.txs) {
    const updated = await api(`/api/transactions/${t.id}`, {
      method: "PUT",
      body: JSON.stringify({ ...t, paid: Number(t.total || 0) }),
    });
    const idx = customer.transactions.findIndex((x) => x.id === updated.id);
    if (idx !== -1) customer.transactions[idx] = updated;
    if (updated.visitId) {
      if (!visited.has(updated.visitId)) {
        visited.add(updated.visitId);
        cloud.queueOrderDeliver({ visitId: updated.visitId, customer, date: today });
      }
    } else {
      hadUnlinked = true;
    }
  }
  if (hadUnlinked) {
    cloud.queueOrderDeliver({ customer, deliverAll: true, date: today });
  }
  renderAll();
  showToast("تم التسليم وسداد الحساب بالكامل وإرساله للسيستم.");
  syncWithCloud(true);
}

async function deliverCustomer(customer) {
  if (!customer) return;
  const totals = getCustomerTotals(customer);
  if (!(totals.balance > 0)) return;
  const ok = await confirmDialog(
    "تأكيد التسليم والسداد",
    `تأكيد تسليم كل طلبات «${customer.name}» وسداد المتبقي (${formatMoney(totals.balance)} ج.م) بالكامل؟ هيتسجل في السيستم إنه اتسلّم وخلص حسابه.`
  );
  if (!ok) return;
  const today = todayIso();
  const visited = new Set();
  let hadUnlinked = false;
  for (const t of customer.transactions || []) {
    const tot = Number(t.total || 0);
    const paid = Number(t.paid || 0);
    if (tot > paid) {
      const updated = await api(`/api/transactions/${t.id}`, {
        method: "PUT",
        body: JSON.stringify({ ...t, paid: tot }),
      });
      const idx = customer.transactions.findIndex((x) => x.id === updated.id);
      if (idx !== -1) customer.transactions[idx] = updated;
    }
    if (t.visitId) {
      if (!visited.has(t.visitId)) {
        visited.add(t.visitId);
        cloud.queueOrderDeliver({ visitId: t.visitId, customer, date: today });
      }
    } else {
      hadUnlinked = true;
    }
  }
  if (hadUnlinked || visited.size === 0) {
    cloud.queueOrderDeliver({ customer, deliverAll: true, date: today });
  }
  renderAll();
  showToast("تم التسليم وسداد حساب العميل بالكامل وإرساله للسيستم.");
  syncWithCloud(true);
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
  const ids = new Set(op.txs.map((t) => t.id));
  const targets = cust.transactions.filter((t) => ids.has(t.id));
  let left = newPaid;
  const byVisitPaid = new Map();
  const bySysPaid = new Map();
  for (let i = 0; i < targets.length; i++) {
    const t = targets[i];
    const share = targets.length === 1 || i === targets.length - 1 ? left : Math.min(left, Number(t.total || 0));
    const rounded = Math.round(share * 100) / 100;
    left = Math.round((left - rounded) * 100) / 100;
    const updated = await api(`/api/transactions/${t.id}`, {
      method: "PUT",
      body: JSON.stringify({ ...t, paid: rounded }),
    });
    const idx = cust.transactions.findIndex((x) => x.id === updated.id);
    if (idx !== -1) cust.transactions[idx] = updated;
    if (updated.visitId) {
      byVisitPaid.set(updated.visitId, Math.round(((byVisitPaid.get(updated.visitId) || 0) + rounded) * 100) / 100);
    } else if (updated.sysOrderId) {
      const sid = Number(updated.sysOrderId);
      bySysPaid.set(sid, Math.round(((bySysPaid.get(sid) || 0) + rounded) * 100) / 100);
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
  syncWithCloud(true);
}

async function deleteOperation(op) {
  if (!op || !op.txs || !op.txs.length) return;
  const ok = await confirmDialog("تأكيد حذف العملية", `هل أنت متأكد من حذف «${op.title}»؟`);
  if (!ok) return;
  for (const t of op.txs) {
    await api(`/api/transactions/${t.id}`, { method: "DELETE" });
  }
  const ids = new Set(op.txs.map((t) => t.id));
  for (const c of state.db.customers) {
    c.transactions = (c.transactions || []).filter((t) => !ids.has(t.id));
  }
  renderAll();
  showToast("تم حذف العملية.");
  syncWithCloud(true);
}

async function deletePickedCustomers() {
  const list = (state.db.customers || []).filter((c) => state.picked.has(c.id));
  if (!list.length) return;
  const names = list.slice(0, 6).map((c) => `«${c.name}»`).join("، ") + (list.length > 6 ? ` و${list.length - 6} غيرهم` : "");
  const linked = list.filter((c) => c.sysId || c.sysUid).length;
  const ok = await confirmDialog(
    `مسح ${list.length} عميل`,
    `هتمسح ${names} وكل معاملاتهم. ${linked ? "اللي متسجل منهم في السيستم هيتمسح من هناك كمان، إلا لو عليه طلبات. " : ""}لا يمكن التراجع عن هذا الإجراء.`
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
  const customer = (state.db.customers || []).find(
    (c) => c.id === state.selectedCustomerId
  );
  if (!customer) return;

  const ok = await confirmDialog(
    "تأكيد حذف العميل",
    `هل أنت متأكد من حذف العميل «${customer.name}» وجميع معاملاته؟ لا يمكن التراجع عن هذا الإجراء.`
  );
  if (!ok) return;

  await removeCustomersNow([customer]);
  showToast("تم حذف العميل.");
}

/** يمسح العملاء من الكمبيوتر، ومن السيستم كمان لو كانوا متسجلين فيه. */
async function removeCustomersNow(list) {
  const done = new Set();
  try {
    for (const c of list) {
      await api(`/api/customers/${c.id}`, { method: "DELETE" });
      cloud.queueDelete(c);
      done.add(c.id);
    }
  } finally {
    state.db.customers = state.db.customers.filter((c) => !done.has(c.id));
    if (done.has(state.selectedCustomerId)) state.selectedCustomerId = null;
    for (const id of done) state.picked.delete(id);
    renderAll();
    syncWithCloud(true);
  }
}

function updateTxBalancePreview() {
  const total = Number($("tx-total").value || 0);
  const paid = Number($("tx-paid").value || 0);
  $("tx-balance-preview").textContent = formatMoney(total - paid);
}

function openTxModal(customerId, txId = null) {
  const customer = (state.db.customers || []).find((c) => c.id === customerId);
  if (!customer) return;

  const tx = txId
    ? (customer.transactions || []).find((t) => t.id === txId)
    : null;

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
    ? `${info.label}. أي دفعة زيادة هنا بتتبعت للسيستم. باقي التعديلات (القماش والسعر) بتتعمل من السيستم نفسه.`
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

  const cust0 = state.db.customers.find((c) => c.id === customerId);
  const before = txId && cust0 ? (cust0.transactions || []).find((t) => t.id === Number(txId)) : null;
  const nextTotal = Math.round(Number($("tx-total").value || 0) * 100) / 100;
  const nextPaid = Math.round(Number($("tx-paid").value || 0) * 100) / 100;
  const nextFee = Math.round(Number($("tx-fee").value || 0) * 100) / 100;
  const nextItems =
    before && Array.isArray(before.items)
      ? before.items.length === 1
        ? [{ ...before.items[0], price: nextTotal, tailorFee: nextFee }]
        : before.items
      : undefined;
  const payload = {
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
    item: $("tx-item").value.trim(),
    fabric: $("tx-fabric").value.trim(),
    meters: $("tx-meters").value.trim(),
    total: nextTotal,
    paid: nextPaid,
    note: $("tx-note").value,
  };

  if (txId) {
    const updated = await api(`/api/transactions/${txId}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    });
    const cust = state.db.customers.find((c) => c.id === customerId);
    if (cust) {
      const idx = cust.transactions.findIndex((t) => t.id === updated.id);
      if (idx !== -1) cust.transactions[idx] = updated;
    }
    if (before && (before.visitId || before.sysOrderId)) {
      cloud.queueOrderUpdate({
        visitId: before.visitId || null,
        sysOrderId: before.sysOrderId || null,
        total: updated.total,
        paid: updated.paid,
        dueDate: updated.dueDate || null,
        notes: updated.note,
        items: Array.isArray(nextItems) && nextItems.length === 1 ? nextItems : null,
        date: todayIso(),
      });
    }
    showToast("تم تعديل المعاملة وحفظها.");
  } else {
    const created = await api(`/api/customers/${customerId}/transactions`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
    const cust = state.db.customers.find((c) => c.id === customerId);
    if (cust) cust.transactions.push(created);
    showToast("تمت إضافة المعاملة وحفظها.");
  }

  closeModal("modal-tx");
  renderAll();
  syncWithCloud(true);
}

async function deleteTransaction(txId) {
  const ok = await confirmDialog(
    "تأكيد حذف المعاملة",
    "هل أنت متأكد من حذف هذه المعاملة؟"
  );
  if (!ok) return;

  await api(`/api/transactions/${txId}`, { method: "DELETE" });
  for (const c of state.db.customers) {
    c.transactions = (c.transactions || []).filter((t) => t.id !== txId);
  }
  renderAll();
  showToast("تم حذف المعاملة.");
  syncWithCloud(true);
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
  const customer = (state.db.customers || []).find(
    (c) => c.id === state.selectedCustomerId
  );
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
  const customer = (state.db.customers || []).find(
    (c) => c.id === state.selectedCustomerId
  );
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

  const drawRest = async (logoImg) => {
    let y = padding;

    if (logoImg) {
      const targetH = 150;
      const ratio = logoImg.width / logoImg.height;
      const targetW = targetH * ratio;
      ctx.drawImage(logoImg, (width - targetW) / 2, y, targetW, targetH);
    }
    y += 165;

    ctx.direction = "rtl";
    ctx.textAlign = "center";
    ctx.fillStyle = "#444444";
    ctx.font = '600 22px "Tajawal", "Segoe UI", Tahoma, sans-serif';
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
    ctx.font = '700 24px "Tajawal", "Segoe UI", Tahoma, sans-serif';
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
      ctx.font = '700 21px "Tajawal", "Segoe UI", Tahoma, sans-serif';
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
        ctx.font = '700 21px "Tajawal", "Segoe UI", Tahoma, sans-serif';
        ctx.fillText(label, width - padding - 18, y + 33);

        ctx.fillStyle = "#1b2430";
        ctx.font = '600 21px "Tajawal", "Segoe UI", Tahoma, sans-serif';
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
      ctx.font = '700 19px "Tajawal", "Segoe UI", Tahoma, sans-serif';
      const lines = notes.split("\n");
      lines.forEach((line, i) => {
        ctx.fillText(line, width - padding - 16, y + 32 + i * 26, boxW - 32);
      });
    }

    const safeName = (customer.name || "عميل").replace(/[\\/:*?"<>|]/g, "_");
    const suggestedName = `مقاسات-${safeName}.png`;

    canvas.toBlob(async (blob) => {
      if (!blob) {
        showErrorBanner("تعذر إنشاء صورة المقاسات.");
        return;
      }

      if (window.showSaveFilePicker) {
        try {
          const handle = await window.showSaveFilePicker({
            suggestedName,
            types: [
              {
                description: "صورة PNG",
                accept: { "image/png": [".png"] },
              },
            ],
          });
          const writable = await handle.createWritable();
          await writable.write(blob);
          await writable.close();
          showToast("تم حفظ ورقة المقاسات كصورة بنجاح.");
          return;
        } catch (err) {
          if (err && err.name === "AbortError") {
            return;
          }
        }
      }

      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = suggestedName;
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
  img.src = "/logo.png";
}

async function handleLocalImport(file) {
  if (!file) return;
  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    const ok = await confirmDialog(
      "تأكيد استيراد النسخة الاحتياطية",
      "سيتم استبدال البيانات الحالية بمحتوى الملف المستورد بعد التحقق من صحته. هل تريد المتابعة؟"
    );
    if (!ok) return;

    const restored = await api("/api/backup/import", {
      method: "POST",
      body: JSON.stringify(parsed),
    });
    state.db = restored;
    state.selectedCustomerId = null;
    renderAll();
    showToast("تم استيراد النسخة الاحتياطية بنجاح.");
  } catch (err) {
    showErrorBanner(
      err.message || "ملف النسخة الاحتياطية غير صالح. لم يتم تعديل البيانات الحالية."
    );
  } finally {
    $("input-import-local").value = "";
  }
}

async function handleGdriveUpload() {
  const btn = $("btn-gdrive-upload");
  btn.disabled = true;
  btn.textContent = "جاري الرفع إلى Google Drive...";
  try {
    const res = await api("/api/gdrive/upload", { method: "POST", body: "{}" });
    state.status.gdriveSignedIn = true;
    renderStatus();
    showToast(`تم رفع النسخة بنجاح: ${res.uploaded?.name || ""}`);
  } finally {
    btn.disabled = false;
    btn.textContent = "رفع نسخة احتياطية على Google Drive";
  }
}

async function handleGdriveList() {
  const btn = $("btn-gdrive-restore");
  btn.disabled = true;
  btn.textContent = "جاري جلب النسخ...";
  try {
    const res = await api("/api/gdrive/list");
    state.status.gdriveSignedIn = true;
    renderStatus();

    const files = res.files || [];
    const listEl = $("gdrive-files-list");
    if (files.length === 0) {
      listEl.innerHTML = `<p class="muted-text">لا توجد نسخ احتياطية في مجلد «المصطفي» على Google Drive.</p>`;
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
          </div>
        `
        )
        .join("");

      listEl.querySelectorAll("[data-restore-id]").forEach((b) => {
        b.addEventListener("click", async () => {
          const ok = await confirmDialog(
            "تأكيد الاسترجاع من Google Drive",
            "سيتم استبدال البيانات الحالية بالنسخة المختارة من Google Drive. هل تريد المتابعة؟"
          );
          if (!ok) return;
          const restored = await api("/api/gdrive/restore", {
            method: "POST",
            body: JSON.stringify({ fileId: b.dataset.restoreId }),
          });
          state.db = restored;
          state.selectedCustomerId = null;
          closeModal("modal-gdrive-list");
          renderAll();
          showToast("تم استرجاع النسخة الاحتياطية من Google Drive بنجاح.");
        });
      });
    }
    openModal("modal-gdrive-list");
  } finally {
    btn.disabled = false;
    btn.textContent = "استرجاع من Google Drive";
  }
}

async function handleGdriveLogout() {
  await api("/api/gdrive/logout", { method: "POST", body: "{}" });
  state.status.gdriveSignedIn = false;
  renderStatus();
  showToast("تم تسجيل الخروج من Google Drive.");
}

function bindEvents() {
  document.querySelectorAll(".section-switcher .sec-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchSection(btn.dataset.section));
  });
  document.querySelectorAll(".nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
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
  $("global-tx-search").addEventListener("input", renderGlobalTransactions);
  $("global-tx-type").addEventListener("change", renderGlobalTransactions);
  $("global-tx-unpaid").addEventListener("change", renderGlobalTransactions);

  $("btn-add-customer").addEventListener("click", () => openCustomerModal(null));
  $("btn-edit-customer").addEventListener("click", () => {
    const cust = state.db.customers.find((c) => c.id === state.selectedCustomerId);
    if (cust) openCustomerModal(cust);
  });
  $("btn-delete-customer").addEventListener("click", deleteSelectedCustomer);
  $("btn-select-mode").addEventListener("click", () => setSelectMode(true));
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
  $("system-pill").addEventListener("click", () => switchTab("system"));
  $("form-system").addEventListener("submit", saveSystemForm);
  $("btn-sys-sync").addEventListener("click", () =>
    cloud
      .syncNow()
      .then(() => showToast("تمت المزامنة مع السيستم."))
      .catch((e) => showErrorBanner(e.message || "تعذر الاتصال بالسيستم."))
  );
  $("btn-sys-forget").addEventListener("click", async () => {
    const ok = await confirmDialog("مسح بيانات الاتصال", "البرنامج هيبطل يتصل بالسيستم لحد ما تكتب البيانات تاني. البيانات اللي على الجهاز مش هتتمسح.");
    if (!ok) return;
    state.cloudConfig = await cloudApi("/api/cloud/forget", { method: "POST", body: "{}" });
    await cloud.setConfigured(false);
    renderSystemStatus();
  });
  $("form-tx").addEventListener("submit", saveTxForm);
  $("tx-total").addEventListener("input", updateTxBalancePreview);
  $("tx-paid").addEventListener("input", updateTxBalancePreview);

  $("btn-export-local").addEventListener("click", () => {
    window.location.href = "/api/backup/export";
  });
  $("input-import-local").addEventListener("change", (e) => {
    handleLocalImport(e.target.files[0]);
  });

  $("btn-gdrive-upload").addEventListener("click", handleGdriveUpload);
  $("btn-gdrive-restore").addEventListener("click", handleGdriveList);
  $("btn-gdrive-logout").addEventListener("click", handleGdriveLogout);
  $("btn-sync-now").addEventListener("click", () => syncWithCloud(false));

  $("btn-exit-app").addEventListener("click", async () => {
    const ok = await confirmDialog("إغلاق البرنامج", "هل تريد إغلاق برنامج المصطفي؟");
    if (!ok) return;
    if (window.pywebview && window.pywebview.api && window.pywebview.api.close_app) {
      try {
        await window.pywebview.api.close_app();
        return;
      } catch (_) {}
    }
    try {
      await fetch("/api/shutdown", { method: "POST" });
    } catch (_) {}
    window.close();
  });
}

document.addEventListener("DOMContentLoaded", () => {
  bindEvents();
  if (window.AlMostafaSales && $("sales-section-host")) {
    salesView = window.AlMostafaSales.mount($("sales-section-host"), { cloud, showToast, confirmDialog });
  }
  if (window.AlMostafaExpenses && $("expenses-section-host")) {
    expensesView = window.AlMostafaExpenses.mount($("expenses-section-host"), { cloud, showToast, confirmDialog });
  }
  loadInitialData()
    .then(() => {
      syncWithCloud(true);
      setInterval(() => syncWithCloud(true), 30000);
      cloud.start().catch(() => undefined);
    })
    .catch((err) => {
      showErrorBanner(err.message || "تعذر تحميل البيانات من الخادم المحلي.");
    });
});
