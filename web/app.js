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
  db: { customers: [], seq: 1 },
  selectedCustomerId: null,
  selectMode: false, // تحديد أكتر من عميل للمسح
  picked: new Set(),
  status: null,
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
  renderCustomersList();
  renderSelectedCustomer();
  renderGlobalTransactions();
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

  const txs = [...(customer.transactions || [])].sort((a, b) =>
    (b.date || "").localeCompare(a.date || "")
  );

  const tbody = $("customer-tx-tbody");
  if (txs.length === 0) {
    tbody.innerHTML = `<tr><td colspan="10" style="text-align:center;color:#627084;">لا توجد معاملات مسجلة لهذا العميل.</td></tr>`;
    return;
  }

  tbody.innerHTML = txs
    .map((tx) => {
      const balance = Number(tx.total || 0) - Number(tx.paid || 0);
      return `
        <tr>
          <td>${escapeHtml(tx.date)}</td>
          <td>${escapeHtml(tx.item)}</td>
          <td>${escapeHtml(tx.fabric || "-")}</td>
          <td>${escapeHtml(tx.meters || "-")}</td>
          <td>${formatMoney(tx.total)}</td>
          <td>${formatMoney(tx.paid)}</td>
          <td><strong>${formatMoney(balance)}</strong></td>
          <td>${escapeHtml(tx.note || "-")}</td>
          <td>${systemBadge(tx)}</td>
          <td>
            <button class="btn btn-navy-outline btn-sm" data-edit-tx="${tx.id}">تعديل</button>
            <button class="btn btn-danger-outline btn-sm" data-del-tx="${tx.id}">حذف</button>
          </td>
        </tr>
      `;
    })
    .join("");

  tbody.querySelectorAll("[data-edit-tx]").forEach((btn) => {
    btn.addEventListener("click", () => openTxModal(customer.id, Number(btn.dataset.editTx)));
  });

  tbody.querySelectorAll("[data-del-tx]").forEach((btn) => {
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
        const hay = [
          c.name,
          c.phone,
          tx.date,
          tx.item,
          tx.fabric,
          tx.note,
        ]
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

  const tbody = $("global-tx-tbody");
  if (rows.length === 0) {
    tbody.innerHTML = `<tr><td colspan="10" style="text-align:center;color:#627084;">لا توجد معاملات مطابقة.</td></tr>`;
    return;
  }

  tbody.innerHTML = rows
    .map(
      ({ customer, tx, balance }) => `
      <tr>
        <td>${escapeHtml(tx.date)}</td>
        <td><a href="#" data-jump-cust="${customer.id}">${escapeHtml(customer.name)}</a></td>
        <td>${escapeHtml(customer.phone || "-")}</td>
        <td>${escapeHtml(tx.item)}</td>
        <td>${escapeHtml(tx.fabric || "-")}</td>
        <td>${escapeHtml(tx.meters || "-")}</td>
        <td>${formatMoney(tx.total)}</td>
        <td>${formatMoney(tx.paid)}</td>
        <td><strong>${formatMoney(balance)}</strong></td>
        <td>${escapeHtml(tx.note || "-")}</td>
      </tr>
    `
    )
    .join("");

  tbody.querySelectorAll("[data-jump-cust]").forEach((link) => {
    link.addEventListener("click", (e) => {
      e.preventDefault();
      state.selectedCustomerId = Number(link.dataset.jumpCust);
      switchTab("customers");
      renderCustomersList();
      renderSelectedCustomer();
    });
  });
}

function switchTab(tabName) {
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
    onCancel: () => closeModal("modal-customer"),
    onSubmit: (data) => saveCustomerForm(customer, data),
    // تعديل عميل من غير ما اسمه يتغير مسموح حتى لو فيه نسخة قديمة مكررة
    nameTaken: (name) => (customer && nameKey(customer.name) === nameKey(name) ? null : sameNameCustomer(name, customer ? customer.id : null)),
  });
  openModal("modal-customer");
}

async function addOrderTransactions(customer, order) {
  const visitId = cloud.newId();
  for (const tx of AlMostafaForms.itemsToTransactions(order, visitId)) {
    const created = await api(`/api/customers/${customer.id}/transactions`, {
      method: "POST",
      body: JSON.stringify(tx),
    });
    customer.transactions.push(created);
  }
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
  const payload = {
    ...(before ? { visitId: before.visitId, fabricId: before.fabricId, fabricSource: before.fabricSource } : {}),
    tailorFee: Number($("tx-fee").value || 0),
    date: $("tx-date").value,
    item: $("tx-item").value.trim(),
    fabric: $("tx-fabric").value.trim(),
    meters: $("tx-meters").value.trim(),
    total: Number($("tx-total").value || 0),
    paid: Number($("tx-paid").value || 0),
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
    if (before && before.visitId && updated.paid > before.paid) {
      cloud.queuePayment(before.visitId, Math.round((updated.paid - before.paid) * 100) / 100, updated.date);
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
  document.querySelectorAll(".nav-btn").forEach((btn) => {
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
