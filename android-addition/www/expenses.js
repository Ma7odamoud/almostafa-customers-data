/*
 * المصطفي — قسم المصروفات (نفس الملف بالظبط في web و android-addition/www).
 *
 * مربوط بسيستم المحل مباشرة:
 *   - تسجيل مصروف جديد (البند، البيان، المبلغ، التاريخ، الملاحظات) وإضافة بند مصروف جديد
 *   - ملخص سريع لمصروفات اليوم والأسبوع والشهر
 *   - سجل المصروفات بفلترة بالتاريخ والبند والبحث، مع إمكانية إلغاء مصروف (قيد عكسي)
 *   - شغال حتى من غير نت: المصروف بيستنى ويتبعت تلقائي للسيستم أول ما النت يرجع
 */
(function (global) {
  "use strict";

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function todayIso() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  function startOfMonthIso() {
    const t = todayIso();
    return `${t.slice(0, 7)}-01`;
  }

  function addDaysIso(iso, delta) {
    const d = new Date(`${iso}T00:00:00`);
    d.setDate(d.getDate() + delta);
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  function parseNum(v) {
    const s = String(v == null ? "" : v)
      .trim()
      .replace(/[٠-٩]/g, (d) => "٠١٢٣٤٥٦٧٨٩".indexOf(d))
      .replace(/[۰-۹]/g, (d) => "۰۱۲۳۴۵۶۷۸۹".indexOf(d))
      .replace(/٬/g, "")
      .replace(/,/g, ".");
    if (s === "") return NaN;
    const n = Number(s);
    return Number.isFinite(n) ? n : NaN;
  }

  function egp(piasters) {
    const n = Number(piasters || 0) / 100;
    return (Number.isInteger(n) ? String(n) : n.toFixed(2)) + " ج.م";
  }

  function mount(host, opts) {
    const cloud = opts.cloud;
    const showToast = opts.showToast || (() => {});
    const confirmDialog = opts.confirmDialog || (async (_, m) => window.confirm(m));

    let subTab = "new"; // "new" | "list"
    let filterFrom = startOfMonthIso();
    let filterTo = todayIso();
    let filterCat = "";
    let filterSearch = "";

    host.innerHTML = `
      <div class="expenses-wrap">
        <div id="exp-notice" class="notice-box hidden"></div>

        <div class="stats-row" style="margin-bottom:12px">
          <div class="stat-box"><span class="stat-label">اليوم</span><strong id="exp-stat-day" class="stat-value text-danger">0 ج.م</strong></div>
          <div class="stat-box"><span class="stat-label">آخر 7 أيام</span><strong id="exp-stat-week" class="stat-value">0 ج.م</strong></div>
          <div class="stat-box stat-gold"><span class="stat-label">الشهر الحالي</span><strong id="exp-stat-month" class="stat-value">0 ج.م</strong></div>
        </div>

        <div class="sales-subtabs" role="tablist">
          <button type="button" class="sales-subtab active" data-esub="new">تسجيل مصروف</button>
          <button type="button" class="sales-subtab" data-esub="list">سجل المصروفات <span id="exp-count-chip" class="count-badge">0</span></button>
        </div>

        <div id="exp-pane-new" class="sales-pane">
          <div class="card">
            <h3 class="section-title">تسجيل مصروف جديد</h3>
            <p class="muted-text">المصروفات التشغيلية بس (إيجار، كهرباء، مواصلات، شاي...). مشتريات القماش بتتسجل في المخزن وأجر الترزي على الطلب.</p>

            <div class="cf-field">
              <label>بند المصروف <span class="cf-req">*</span></label>
              <input type="hidden" id="exp-cat" value="" />
              <button type="button" id="exp-cat-btn" class="lux-picker-btn"></button>
            </div>
            <div class="tailor-add-row" style="margin-bottom:10px;grid-template-columns:minmax(0,1fr) auto">
              <input type="text" id="exp-new-cat-name" maxlength="100" placeholder="أو اكتب اسم بند مصروف جديد..." />
              <button type="button" id="btn-exp-add-cat" class="btn btn-navy-outline btn-sm">+ بند جديد</button>
            </div>

            <div class="cf-grid cf-grid-2">
              <div class="cf-field">
                <label for="exp-amount">المبلغ (ج.م) <span class="cf-req">*</span></label>
                <input type="text" inputmode="decimal" id="exp-amount" placeholder="مثلاً: 150" />
              </div>
              <div class="cf-field">
                <label for="exp-date">التاريخ</label>
                <input type="date" id="exp-date" />
              </div>
            </div>

            <div class="cf-grid cf-grid-2">
              <div class="cf-field">
                <label for="exp-name">البيان</label>
                <input type="text" id="exp-name" maxlength="150" placeholder="مثلاً: فاتورة كهرباء" />
              </div>
              <div class="cf-field">
                <label for="exp-notes">ملاحظات</label>
                <input type="text" id="exp-notes" maxlength="500" placeholder="اختياري" />
              </div>
            </div>

            <div id="exp-form-error" class="cf-error-summary hidden" role="alert"></div>

            <div class="cf-actions" style="margin-top:12px">
              <button type="button" id="btn-exp-save" class="btn btn-gold btn-lg">✓ حفظ المصروف</button>
              <button type="button" id="btn-exp-reset" class="btn btn-ghost">مسح</button>
            </div>
          </div>
        </div>

        <div id="exp-pane-list" class="sales-pane hidden">
          <div class="card">
            <div class="cf-grid cf-grid-2">
              <div class="cf-field">
                <label for="exp-filter-from">من تاريخ</label>
                <input type="date" id="exp-filter-from" />
              </div>
              <div class="cf-field">
                <label for="exp-filter-to">إلى تاريخ</label>
                <input type="date" id="exp-filter-to" />
              </div>
            </div>
            <div class="cf-grid cf-grid-2" style="margin-top:8px">
              <div class="cf-field">
                <button type="button" id="exp-filter-cat" class="lux-picker-btn" aria-label="بند المصروف"></button>
              </div>
              <button type="button" id="btn-exp-all-dates" class="btn btn-ghost btn-sm">كل الفترات</button>
            </div>
            <div class="search-box" style="margin-top:8px;margin-bottom:0">
              <svg class="ic search-ic"><use href="#i-search" /></svg>
              <input type="search" id="exp-filter-search" placeholder="دور في المصروفات..." autocomplete="off" />
            </div>
          </div>

          <div class="stats-row">
            <div class="stat-box"><span class="stat-label">العدد</span><strong id="exp-list-count" class="stat-value">0</strong></div>
            <div class="stat-box stat-gold"><span class="stat-label">إجمالي الفترة</span><strong id="exp-list-total" class="stat-value text-danger">0 ج.م</strong></div>
          </div>

          <div id="exp-list-cards" class="tx-cards-list"></div>
        </div>
      </div>
    `;

    const $q = (sel) => host.querySelector(sel);

    function categories() {
      return (cloud && cloud.expenseCategories()) || [];
    }

    function renderNotice() {
      const st = cloud ? cloud.status() : { configured: false, schema: null };
      const box = $q("#exp-notice");
      if (!st.configured) {
        box.textContent = "عشان المصروفات تتربط بالسيستم، ظبّط «الاتصال بسيستم المحل» من الإعدادات الأول.";
        box.classList.remove("hidden");
      } else if (st.schema && st.schema < 13) {
        box.textContent = "حدّث السيستم على كمبيوتر المحل لآخر نسخة عشان بنود المصروفات وسجل المصروفات يظهروا هنا وتتبعت للسيستم.";
        box.classList.remove("hidden");
      } else {
        box.classList.add("hidden");
      }
    }

    function catLabelForValue(val) {
      if (!val) return "";
      if (String(val).startsWith("name:")) return String(val).slice(5);
      const found = categories().find((c) => String(c.id) === String(val));
      return found ? found.name : "";
    }

    function renderCategorySelects() {
      const Picker = window.AlMostafaPicker;
      const curLabel = catLabelForValue($q("#exp-cat").value);
      $q("#exp-cat-btn").innerHTML = Picker
        ? Picker.renderOptionTriggerHtml(curLabel, "اختار بند المصروف")
        : esc(curLabel || "اختار بند المصروف");

      const fLabel = filterCat || "كل البنود";
      $q("#exp-filter-cat").innerHTML = Picker
        ? Picker.renderOptionTriggerHtml(fLabel, "كل البنود")
        : esc(fLabel);
    }

    function renderQuickTotals() {
      const all = (cloud && cloud.expenses()) || [];
      const today = todayIso();
      const weekFrom = addDaysIso(today, -6);
      const monthFrom = startOfMonthIso();
      let dSum = 0, wSum = 0, mSum = 0;
      for (const e of all) {
        const amt = Number(e.amount || 0);
        if (e.business_date === today) dSum += amt;
        if (e.business_date >= weekFrom && e.business_date <= today) wSum += amt;
        if (e.business_date >= monthFrom && e.business_date <= today) mSum += amt;
      }
      $q("#exp-stat-day").textContent = egp(dSum);
      $q("#exp-stat-week").textContent = egp(wSum);
      $q("#exp-stat-month").textContent = egp(mSum);
    }

    function renderList() {
      const all = (cloud && cloud.expenses()) || [];
      $q("#exp-count-chip").textContent = String(all.length);
      const q = filterSearch.trim().toLowerCase();
      const list = all.filter((e) => {
        if (filterFrom && e.business_date < filterFrom) return false;
        if (filterTo && e.business_date > filterTo) return false;
        if (filterCat && e.category_name !== filterCat) return false;
        if (q) {
          const hay = [e.expense_no, e.category_name, e.name, e.notes, e.reversal_reason].join(" ").toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
      const total = list.reduce((a, e) => a + Number(e.amount || 0), 0);
      $q("#exp-list-count").textContent = String(list.length);
      $q("#exp-list-total").textContent = egp(total);

      const box = $q("#exp-list-cards");
      if (!list.length) {
        box.innerHTML = `<p class="empty-line">مفيش مصروفات في الفترة دي.</p>`;
        return;
      }
      box.innerHTML = list
        .map((e, idx) => {
          const info = e._pending && e.app_msg_id ? cloud.expenseInfo(e.app_msg_id) : null;
          let badge = "";
          if (e.reversal_of_id) badge = `<span class="cf-badge wait">قيد إلغاء</span>`;
          else if (e.reversed_by_id) badge = `<span class="cf-badge bad">ملغي</span>`;
          else if (info) badge = `<span class="cf-badge ${info.tone}">${esc(info.label)}</span>`;
          const canRev = !e.reversal_of_id && !e.reversed_by_id;
          return `
            <div class="tx-card">
              <div class="tx-card-top">
                <span class="tx-item">${esc(e.name)} <small>(${esc(e.category_name || "")})</small></span>
                <span class="tx-date">${esc(e.business_date)}</span>
              </div>
              <div class="tx-card-sub">
                <span>${esc(e.expense_no || "")}</span>
                ${e.reversal_reason ? `<span>سبب الإلغاء: ${esc(e.reversal_reason)}</span>` : e.notes ? `<span>${esc(e.notes)}</span>` : ""}
                ${badge}
              </div>
              <div class="tx-card-money">
                <span>المبلغ<strong class="${e.amount < 0 ? "text-success" : "text-danger"}">${egp(e.amount)}</strong></span>
              </div>
              ${canRev ? `<div class="tx-card-actions"><button type="button" class="btn btn-danger-outline btn-sm" data-rev-exp="${idx}">إلغاء المصروف</button></div>` : ""}
            </div>
          `;
        })
        .join("");

      box.querySelectorAll("[data-rev-exp]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const e = list[Number(btn.dataset.revExp)];
          if (!e) return;
          const ok = await confirmDialog("إلغاء المصروف", `هيتسجل قيد عكسي للمصروف «${e.name}» بقيمة ${egp(-e.amount)}. متأكد؟`);
          if (!ok) return;
          cloud.queueExpenseReverse(e.id, e.app_msg_id, todayIso(), "إلغاء من تطبيق الموبايل");
          showToast("تم إرسال إلغاء المصروف للسيستم.");
          refresh();
        });
      });
    }

    function resetForm() {
      $q("#exp-amount").value = "";
      $q("#exp-name").value = "";
      $q("#exp-notes").value = "";
      $q("#exp-date").value = todayIso();
      $q("#exp-form-error").classList.add("hidden");
    }

    function saveExpense() {
      const errBox = $q("#exp-form-error");
      errBox.classList.add("hidden");
      const rawCat = $q("#exp-cat").value;
      if (!rawCat) {
        errBox.textContent = "اختار بند المصروف الأول (أو ضيف بند جديد).";
        errBox.classList.remove("hidden");
        return;
      }
      const amt = parseNum($q("#exp-amount").value);
      if (!(amt > 0)) {
        errBox.textContent = "اكتب مبلغ صحيح أكبر من صفر.";
        errBox.classList.remove("hidden");
        return;
      }
      let categoryId = null;
      let categoryName = "";
      if (rawCat.startsWith("name:")) {
        categoryName = rawCat.slice(5);
      } else {
        categoryId = Number(rawCat);
        const found = categories().find((c) => c.id === categoryId);
        categoryName = found ? found.name : "";
      }
      const name = $q("#exp-name").value.trim() || categoryName || "مصروف";
      cloud.queueExpense({
        categoryId,
        categoryName,
        name,
        amount: amt,
        date: $q("#exp-date").value || todayIso(),
        notes: $q("#exp-notes").value.trim(),
      });
      showToast("تم تسجيل المصروف وإرساله للسيستم.");
      resetForm();
      switchSub("list");
      refresh();
    }

    function addCategory() {
      const inp = $q("#exp-new-cat-name");
      const name = inp.value.trim();
      if (!name) {
        showToast("اكتب اسم البند الجديد الأول.", "error");
        inp.focus();
        return;
      }
      if (/شراء\s*قماش|مشتريات\s*قماش/.test(name)) {
        showToast("مشتريات القماش بتتسجل في المخزن مش في المصروفات.", "error");
        return;
      }
      cloud.queueExpenseCategory(name);
      inp.value = "";
      $q("#exp-cat").value = `name:${name}`;
      renderCategorySelects();
      showToast("تمت إضافة البند الجديد.");
    }

    function switchSub(next) {
      subTab = next;
      host.querySelectorAll("[data-esub]").forEach((b) => b.classList.toggle("active", b.dataset.esub === subTab));
      $q("#exp-pane-new").classList.toggle("hidden", subTab !== "new");
      $q("#exp-pane-list").classList.toggle("hidden", subTab !== "list");
      if (subTab === "list") renderList();
    }

    host.querySelectorAll("[data-esub]").forEach((b) => b.addEventListener("click", () => switchSub(b.dataset.esub)));
    $q("#btn-exp-save").addEventListener("click", saveExpense);
    $q("#btn-exp-reset").addEventListener("click", resetForm);
    $q("#btn-exp-add-cat").addEventListener("click", addCategory);
    $q("#exp-cat-btn").addEventListener("click", () => {
      if (!window.AlMostafaPicker) return;
      const cats = [...categories()].sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""), "ar"));
      window.AlMostafaPicker.open({
        title: "اختار بند المصروف",
        searchable: cats.length > 7,
        placeholder: "ابحث عن البند...",
        emptyText: "مفيش بنود مصروفات لسه — اكتب اسم بند جديد واضغط + بند جديد.",
        items: cats.map((c) => ({ value: c.id != null ? String(c.id) : `name:${c.name}`, label: c.name })),
        value: $q("#exp-cat").value,
        onSelect: (val) => {
          $q("#exp-cat").value = val || "";
          renderCategorySelects();
        },
      });
    });
    $q("#exp-date").value = todayIso();
    $q("#exp-filter-from").value = filterFrom;
    $q("#exp-filter-to").value = filterTo;
    $q("#exp-filter-from").addEventListener("change", (e) => {
      filterFrom = e.target.value;
      renderList();
    });
    $q("#exp-filter-to").addEventListener("change", (e) => {
      filterTo = e.target.value;
      renderList();
    });
    $q("#exp-filter-cat").addEventListener("click", () => {
      if (!window.AlMostafaPicker) return;
      const cats = [...categories()].sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""), "ar"));
      window.AlMostafaPicker.open({
        title: "فلترة ببند المصروف",
        searchable: cats.length > 7,
        placeholder: "ابحث عن البند...",
        items: [{ value: "", label: "كل البنود" }, ...cats.map((c) => ({ value: c.name, label: c.name }))],
        value: filterCat,
        onSelect: (val) => {
          filterCat = val || "";
          renderCategorySelects();
          renderList();
        },
      });
    });
    $q("#exp-filter-search").addEventListener("input", (e) => {
      filterSearch = e.target.value;
      renderList();
    });
    $q("#btn-exp-all-dates").addEventListener("click", () => {
      filterFrom = "";
      filterTo = "";
      $q("#exp-filter-from").value = "";
      $q("#exp-filter-to").value = "";
      renderList();
    });

    function refresh() {
      renderNotice();
      renderCategorySelects();
      renderQuickTotals();
      renderList();
    }

    refresh();
    return { refresh };
  }

  global.AlMostafaExpenses = { mount };
})(typeof window !== "undefined" ? window : globalThis);
