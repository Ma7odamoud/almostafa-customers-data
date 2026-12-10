/*
 * المصطفي — قسم مبيعات القماش (نفس الملف بالظبط في web و android-addition/www).
 *
 * بيوفر كل خدمات صفحة «مبيعات القماش» اللي في سيستم المحل:
 *   - فاتورة بيع جديدة بسطور متعددة، وحساب تلقائي للتكلفة (متوسط التكلفة المرجح) ومجمل الربح والهامش
 *   - سجل المبيعات بفلترة بالتاريخ والنوع والبحث وإجماليات الفترة
 *   - تفاصيل الفاتورة مع تحديد سطور معينة، طباعة، مشاركة كصورة، وإلغاء الفاتورة (مرتجع)
 *   - كل عملية بتتبعت تلقائي للسيستم عبر صندوق الوارد (وحتى أوفلاين بتستنى وتتبعت أول ما النت يرجع)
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

  function parseNum(v) {
    const s = String(v == null ? "" : v)
      .trim()
      .replace(/[٠-٩]/g, (d) => "٠١٢٣٤٥٦٧٨٩".indexOf(d))
      .replace(/,/g, ".");
    if (s === "") return NaN;
    const n = Number(s);
    return Number.isFinite(n) ? n : NaN;
  }

  function egp(piasters) {
    const n = Number(piasters || 0) / 100;
    return (Number.isInteger(n) ? String(n) : n.toFixed(2)) + " ج.م";
  }

  function metersText(cm) {
    const n = Number(cm || 0) / 100;
    return (Number.isInteger(n) ? String(n) : n.toFixed(2)) + " م";
  }

  function pctText(part, whole) {
    if (!whole) return "0%";
    return Math.round((part / whole) * 1000) / 10 + "%";
  }

  /** نفس معادلة متوسط التكلفة المرجح اللي في السيستم (بالقرش والسنتيمتر). */
  function wacIssueCost(stockQtyCm, stockValuePiasters, issueQtyCm, fallbackAvgCost) {
    if (issueQtyCm <= 0) return 0;
    if (stockQtyCm <= 0 || stockValuePiasters <= 0) {
      return Math.round((issueQtyCm * (fallbackAvgCost || 0)) / 100);
    }
    if (issueQtyCm >= stockQtyCm) return stockValuePiasters;
    return Math.round((stockValuePiasters * issueQtyCm) / stockQtyCm);
  }

  function lineRevenuePiasters(qtyCm, unitPricePiasters) {
    return Math.round((qtyCm * unitPricePiasters) / 100);
  }

  function mount(host, opts) {
    const cloud = opts.cloud;
    const showToast = opts.showToast || (() => {});
    const confirmDialog = opts.confirmDialog || (async (_, m) => window.confirm(m));

    let subTab = "new"; // "new" | "list"
    let seq = 0;
    const newLine = () => ({ key: ++seq, fabricId: null, filter: "", qty: "", price: "" });
    let lines = [newLine()];
    let formDate = todayIso();
    let customerName = "";
    let customerPhone = "";
    let notes = "";

    let filterFrom = todayIso();
    let filterTo = todayIso();
    let filterType = "";
    let filterSearch = "";

    let openSaleKey = null; // id or app_msg_id
    let pickedLines = new Set();

    host.innerHTML = `
      <div class="sales-wrap">
        <div id="sales-notice" class="notice-box hidden"></div>

        <div class="sales-subtabs" role="tablist">
          <button type="button" class="sales-subtab active" data-subtab="new">فاتورة بيع جديدة</button>
          <button type="button" class="sales-subtab" data-subtab="list">سجل المبيعات <span id="sales-count-chip" class="count-badge">0</span></button>
        </div>

        <div id="sales-pane-new" class="sales-pane">
          <div class="card">
            <h3 class="section-title">فاتورة بيع قماش جديدة</h3>
            <p class="muted-text">التكلفة ومجمل الربح بيتحسبوا تلقائي بمتوسط تكلفة المخزون، والفاتورة بتتبعت للسيستم على طول.</p>
            <div id="sales-lines-host" class="sales-lines"></div>
            <button type="button" id="btn-sale-add-line" class="btn btn-navy-outline btn-sm">+ سطر قماش تاني</button>

            <div class="sales-totals-box" id="sales-form-totals"></div>

            <div class="cf-grid cf-grid-2" style="margin-top:12px">
              <div class="cf-field">
                <label for="sale-date">التاريخ</label>
                <input type="date" id="sale-date" />
              </div>
              <div class="cf-field">
                <label for="sale-cust-name">اسم العميل (اختياري)</label>
                <input type="text" id="sale-cust-name" maxlength="150" placeholder="مثلاً: أ. محمود" />
              </div>
              <div class="cf-field">
                <label for="sale-cust-phone">الموبايل (اختياري)</label>
                <input type="tel" id="sale-cust-phone" dir="ltr" placeholder="01001234567" />
              </div>
              <div class="cf-field">
                <label for="sale-notes">ملاحظات</label>
                <input type="text" id="sale-notes" maxlength="500" placeholder="اختياري" />
              </div>
            </div>
            <p id="sale-date-warn" class="cf-hint hidden" style="color:#a16207"></p>
            <div id="sale-form-error" class="cf-error-summary hidden" role="alert"></div>

            <div class="cf-actions" style="margin-top:12px">
              <button type="button" id="btn-sale-save" class="btn btn-gold btn-lg">✓ حفظ الفاتورة</button>
              <button type="button" id="btn-sale-reset" class="btn btn-ghost">مسح</button>
            </div>
          </div>
        </div>

        <div id="sales-pane-list" class="sales-pane hidden">
          <div class="card">
            <div class="sales-filters">
              <div class="cf-grid cf-grid-2">
                <div class="cf-field">
                  <label for="sales-filter-from">من تاريخ</label>
                  <input type="date" id="sales-filter-from" />
                </div>
                <div class="cf-field">
                  <label for="sales-filter-to">إلى تاريخ</label>
                  <input type="date" id="sales-filter-to" />
                </div>
              </div>
              <div class="cf-grid cf-grid-2" style="margin-top:8px">
                <div class="cf-field">
                  <select id="sales-filter-type" aria-label="نوع القماش"></select>
                </div>
                <button type="button" id="btn-sales-all-dates" class="btn btn-ghost btn-sm">كل الفترات</button>
              </div>
              <div class="search-box" style="margin-top:8px;margin-bottom:0">
                <svg class="ic search-ic"><use href="#i-search" /></svg>
                <input type="search" id="sales-filter-search" placeholder="دور برقم الفاتورة أو العميل أو القماش" autocomplete="off" />
              </div>
            </div>
          </div>

          <div class="stats-row" id="sales-list-stats">
            <div class="stat-box"><span class="stat-label">الفواتير</span><strong id="sales-stat-count" class="stat-value">0</strong></div>
            <div class="stat-box"><span class="stat-label">الأمتار</span><strong id="sales-stat-qty" class="stat-value">0</strong></div>
            <div class="stat-box"><span class="stat-label">الإيراد</span><strong id="sales-stat-rev" class="stat-value">0</strong></div>
            <div class="stat-box"><span class="stat-label">التكلفة</span><strong id="sales-stat-cost" class="stat-value">0</strong></div>
            <div class="stat-box stat-gold"><span class="stat-label">الربح</span><strong id="sales-stat-profit" class="stat-value">0</strong></div>
          </div>

          <div id="sales-list-cards" class="tx-cards-list"></div>
        </div>
      </div>

      <div id="modal-sale-detail" class="modal-backdrop modal-full hidden" role="dialog" aria-modal="true">
        <div class="modal-card">
          <div class="modal-header">
            <h3 id="sale-detail-title">تفاصيل الفاتورة</h3>
            <button type="button" class="modal-close" id="btn-close-sale-detail" aria-label="إغلاق"><svg class="ic"><use href="#i-close" /></svg></button>
          </div>
          <div id="sale-detail-body" class="modal-body"></div>
        </div>
      </div>
    `;

    const $q = (sel) => host.querySelector(sel);

    function fabrics() {
      return (cloud && cloud.fabrics()) || [];
    }

    function fabricById(id) {
      return fabrics().find((f) => f.id === Number(id)) || null;
    }

    function computePreview() {
      const pools = new Map();
      return lines.map((l) => {
        const f = fabricById(l.fabricId);
        if (!f) return null;
        const qm = parseNum(l.qty);
        const up = parseNum(l.price);
        if (!(qm > 0) || !(up >= 0)) return null;
        const qtyCm = Math.round(qm * 100);
        const unitPriceP = Math.round(up * 100);
        const availCm = Math.round((f.available || 0) * 100);
        const p = pools.get(f.id) || { qty: f.stockQty || availCm, value: f.stockValue || 0, avail: availCm };
        pools.set(f.id, p);
        const over = qtyCm > p.avail;
        const revenue = lineRevenuePiasters(qtyCm, unitPriceP);
        const cost = wacIssueCost(p.qty, p.value, qtyCm, f.avgCost || 0);
        p.avail -= qtyCm;
        p.qty = Math.max(0, p.qty - qtyCm);
        p.value = Math.max(0, p.value - cost);
        return { qtyCm, unitPriceP, revenue, cost, profit: revenue - cost, over, unitCostP: qtyCm > 0 ? Math.round((cost * 100) / qtyCm) : 0 };
      });
    }

    function renderNotice() {
      const st = cloud ? cloud.status() : { configured: false, schema: null };
      const box = $q("#sales-notice");
      if (!st.configured) {
        box.textContent = "عشان تبيع قماش والعمليات تتنقل للسيستم، ظبّط «الاتصال بسيستم المحل» من شاشة الإعدادات الأول.";
        box.classList.remove("hidden");
      } else if (st.schema && st.schema < 12) {
        box.textContent = "حدّث السيستم على كمبيوتر المحل لآخر نسخة عشان سجل مبيعات القماش والتكلفة يظهروا هنا وتتبعت الفواتير للسيستم.";
        box.classList.remove("hidden");
      } else {
        box.classList.add("hidden");
      }
    }

    function fabricOptionsHtml(filter, selectedId) {
      const q = String(filter || "").trim().toLowerCase();
      const opts = fabrics()
        .filter((f) => !q || f.id === selectedId || `${f.sku} ${f.name} ${f.type}`.toLowerCase().includes(q))
        .map((f) => {
          const priceStr = f.price == null ? "" : ` — ${f.price} ج.م/م`;
          return `<option value="${f.id}" ${f.id === selectedId ? "selected" : ""}>${esc(f.sku)} — ${esc(f.name)} — متاح ${f.available} م${esc(priceStr)}</option>`;
        });
      return `<option value="">اختار القماش...</option>${opts.join("")}`;
    }

    function renderLines() {
      const container = $q("#sales-lines-host");
      const preview = computePreview();
      container.innerHTML = lines
        .map((l, idx) => {
          const f = fabricById(l.fabricId);
          const p = preview[idx];
          const avgHint = f
            ? `متاح ${f.available} م${f.avgCost ? ` · متوسط التكلفة ${egp(f.avgCost)}/م` : ""}`
            : "";
          return `
            <div class="cf-item sale-line-card" data-key="${l.key}">
              <div class="cf-item-head">
                <strong class="cf-item-title">سطر ${idx + 1}</strong>
                ${lines.length > 1 ? `<button type="button" class="btn btn-danger-outline btn-sm" data-del-line="${l.key}">حذف</button>` : ""}
              </div>
              <div class="cf-field">
                <label>القماش <span class="cf-req">*</span></label>
                <input type="search" class="sl-filter" data-key="${l.key}" value="${esc(l.filter)}" placeholder="دور بالاسم أو الكود..." />
                <select class="sl-fabric" data-key="${l.key}">${fabricOptionsHtml(l.filter, l.fabricId)}</select>
                ${avgHint ? `<div class="cf-hint">${esc(avgHint)}</div>` : ""}
              </div>
              <div class="cf-grid cf-grid-2">
                <div class="cf-field">
                  <label>الكمية (متر) <span class="cf-req">*</span></label>
                  <input type="text" inputmode="decimal" class="sl-qty ${p && p.over ? "input-err" : ""}" data-key="${l.key}" value="${esc(l.qty)}" placeholder="مثلاً: 3.5" />
                  ${p && p.over ? `<div class="cf-err">أكبر من المتاح</div>` : ""}
                </div>
                <div class="cf-field">
                  <label>سعر بيع المتر (ج.م) <span class="cf-req">*</span></label>
                  <input type="text" inputmode="decimal" class="sl-price" data-key="${l.key}" value="${esc(l.price)}" placeholder="بالجنيه" />
                </div>
              </div>
              ${
                p
                  ? `<div class="tx-card-money sale-line-preview">
                      <span>الإجمالي<strong>${egp(p.revenue)}</strong></span>
                      <span>التكلفة<strong>${egp(p.cost)}</strong></span>
                      <span>الربح<strong class="${p.profit < 0 ? "text-danger" : "text-success"}">${egp(p.profit)}</strong></span>
                    </div>
                    ${p.profit < 0 ? `<div class="cf-err">تنبيه: بيع أقل من التكلفة</div>` : ""}`
                  : ""
              }
            </div>
          `;
        })
        .join("");

      container.querySelectorAll("[data-del-line]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const k = Number(btn.dataset.delLine);
          lines = lines.filter((x) => x.key !== k);
          if (!lines.length) lines = [newLine()];
          renderLines();
        });
      });
      container.querySelectorAll(".sl-filter").forEach((inp) => {
        inp.addEventListener("input", () => {
          const line = lines.find((x) => x.key === Number(inp.dataset.key));
          if (!line) return;
          line.filter = inp.value;
          const sel = inp.parentElement.querySelector(".sl-fabric");
          sel.innerHTML = fabricOptionsHtml(line.filter, line.fabricId);
        });
      });
      container.querySelectorAll(".sl-fabric").forEach((sel) => {
        sel.addEventListener("change", () => {
          const line = lines.find((x) => x.key === Number(sel.dataset.key));
          if (!line) return;
          line.fabricId = Number(sel.value) || null;
          const f = fabricById(line.fabricId);
          if (f && f.price != null && !line.price) line.price = String(f.price);
          renderLines();
        });
      });
      container.querySelectorAll(".sl-qty").forEach((inp) => {
        inp.addEventListener("input", () => {
          const line = lines.find((x) => x.key === Number(inp.dataset.key));
          if (!line) return;
          line.qty = inp.value;
          updatePreviewOnly();
        });
      });
      container.querySelectorAll(".sl-price").forEach((inp) => {
        inp.addEventListener("input", () => {
          const line = lines.find((x) => x.key === Number(inp.dataset.key));
          if (!line) return;
          line.price = inp.value;
          updatePreviewOnly();
        });
      });

      renderFormTotals(preview);
    }

    function updatePreviewOnly() {
      const preview = computePreview();
      lines.forEach((l, idx) => {
        const card = $q(`.sale-line-card[data-key="${l.key}"]`);
        if (!card) return;
        const p = preview[idx];
        const qtyInp = card.querySelector(".sl-qty");
        if (qtyInp) qtyInp.classList.toggle("input-err", !!(p && p.over));
        let prevEl = card.querySelector(".sale-line-preview");
        if (p) {
          const html = `<span>الإجمالي<strong>${egp(p.revenue)}</strong></span><span>التكلفة<strong>${egp(p.cost)}</strong></span><span>الربح<strong class="${p.profit < 0 ? "text-danger" : "text-success"}">${egp(p.profit)}</strong></span>`;
          if (!prevEl) {
            prevEl = document.createElement("div");
            prevEl.className = "tx-card-money sale-line-preview";
            card.appendChild(prevEl);
          }
          prevEl.innerHTML = html;
        } else if (prevEl) {
          prevEl.remove();
        }
      });
      renderFormTotals(preview);
    }

    function renderFormTotals(preview) {
      const tot = (preview || computePreview()).reduce(
        (a, p) => (p ? { q: a.q + p.qtyCm, r: a.r + p.revenue, c: a.c + p.cost } : a),
        { q: 0, r: 0, c: 0 }
      );
      const profit = tot.r - tot.c;
      $q("#sales-form-totals").innerHTML = `
        <div class="stats-row" style="margin-top:12px">
          <div class="stat-box"><span class="stat-label">الأمتار</span><strong class="stat-value">${metersText(tot.q)}</strong></div>
          <div class="stat-box"><span class="stat-label">الإجمالي</span><strong class="stat-value">${egp(tot.r)}</strong></div>
          <div class="stat-box"><span class="stat-label">التكلفة</span><strong class="stat-value">${egp(tot.c)}</strong></div>
          <div class="stat-box stat-gold"><span class="stat-label">الربح (${pctText(profit, tot.r)})</span><strong class="stat-value ${profit < 0 ? "text-danger" : "text-success"}">${egp(profit)}</strong></div>
        </div>
      `;
    }

    function resetForm() {
      lines = [newLine()];
      formDate = todayIso();
      customerName = "";
      customerPhone = "";
      notes = "";
      $q("#sale-date").value = formDate;
      $q("#sale-cust-name").value = "";
      $q("#sale-cust-phone").value = "";
      $q("#sale-notes").value = "";
      $q("#sale-date-warn").classList.add("hidden");
      $q("#sale-form-error").classList.add("hidden");
      renderLines();
    }

    function saveSale() {
      const errBox = $q("#sale-form-error");
      errBox.classList.add("hidden");
      const active = lines.filter((l) => l.fabricId || String(l.qty || "").trim());
      if (!active.length) {
        errBox.textContent = "أضف صنف قماش واحد على الأقل.";
        errBox.classList.remove("hidden");
        return;
      }
      const preview = computePreview();
      const ready = [];
      for (let i = 0; i < lines.length; i++) {
        const l = lines[i];
        if (!l.fabricId && !String(l.qty || "").trim()) continue;
        const f = fabricById(l.fabricId);
        if (!f) {
          errBox.textContent = `اختر القماش في السطر ${i + 1}.`;
          errBox.classList.remove("hidden");
          return;
        }
        const m = parseNum(l.qty);
        const up = parseNum(l.price);
        if (!(m > 0)) {
          errBox.textContent = `اكتب الكمية بالأمتار في السطر ${i + 1}.`;
          errBox.classList.remove("hidden");
          return;
        }
        if (!(up >= 0)) {
          errBox.textContent = `اكتب سعر المتر في السطر ${i + 1}.`;
          errBox.classList.remove("hidden");
          return;
        }
        const p = preview[i];
        if (p && p.over) {
          errBox.textContent = `الكمية المطلوبة من «${f.name}» أكبر من المتاح (${f.available} م).`;
          errBox.classList.remove("hidden");
          return;
        }
        ready.push({
          fabricId: f.id,
          fabricName: f.name,
          sku: f.sku,
          typeName: f.type,
          meters: m,
          unitPrice: up,
          unitCost: p ? p.unitCostP / 100 : 0,
          revenue: p ? p.revenue / 100 : m * up,
          cost: p ? p.cost / 100 : 0,
          profit: p ? p.profit / 100 : m * up,
        });
      }
      const msgId = cloud.queueSale({
        date: formDate || todayIso(),
        customerName: $q("#sale-cust-name").value.trim(),
        customerPhone: $q("#sale-cust-phone").value.trim(),
        notes: $q("#sale-notes").value.trim(),
        lines: ready,
      });
      showToast("تم تسجيل فاتورة البيع وإرسالها للسيستم.");
      resetForm();
      switchSubTab("list");
      renderSalesList();
      openSaleDetail(msgId);
    }

    function renderTypeFilter() {
      const sel = $q("#sales-filter-type");
      const types = [...new Set(fabrics().map((f) => f.type).filter(Boolean))].sort();
      const cur = filterType;
      sel.innerHTML = `<option value="">كل الأنواع</option>${types.map((t) => `<option value="${esc(t)}" ${t === cur ? "selected" : ""}>${esc(t)}</option>`).join("")}`;
    }

    function filteredSales() {
      const all = (cloud && cloud.sales()) || [];
      const q = filterSearch.trim().toLowerCase();
      return all.filter((s) => {
        if (filterFrom && s.business_date < filterFrom) return false;
        if (filterTo && s.business_date > filterTo) return false;
        if (filterType) {
          const hasType = (s.lines || []).some((l) => l.type_name === filterType);
          if (!hasType) return false;
        }
        if (q) {
          const hay = [s.invoice_no, s.customer_name, s.customer_phone, s.fabric_names, s.notes].join(" ").toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
    }

    function renderSalesList() {
      const all = (cloud && cloud.sales()) || [];
      $q("#sales-count-chip").textContent = String(all.length);
      renderTypeFilter();
      const list = filteredSales();
      let qty = 0, rev = 0, cost = 0, profit = 0;
      for (const s of list) {
        qty += Number(s.total_qty || 0);
        rev += Number(s.revenue || 0);
        cost += Number(s.cost || 0);
        profit += Number(s.profit || 0);
      }
      $q("#sales-stat-count").textContent = String(list.length);
      $q("#sales-stat-qty").textContent = metersText(qty);
      $q("#sales-stat-rev").textContent = egp(rev);
      $q("#sales-stat-cost").textContent = egp(cost);
      const profEl = $q("#sales-stat-profit");
      profEl.textContent = egp(profit);
      profEl.classList.toggle("text-danger", profit < 0);
      profEl.classList.toggle("text-success", profit >= 0);

      const box = $q("#sales-list-cards");
      if (!list.length) {
        box.innerHTML = `<p class="empty-line">مفيش مبيعات في الفترة دي.</p>`;
        return;
      }
      box.innerHTML = list
        .map((s) => {
          const key = s.id != null ? `id:${s.id}` : `msg:${s.app_msg_id}`;
          const info = s._pending && s.app_msg_id ? cloud.saleInfo(s.app_msg_id) : null;
          let badge = "";
          if (s.source === "TAILORING") badge = `<span class="cf-badge good">تفصيل</span>`;
          else if (s.reversal_of_id) badge = `<span class="cf-badge wait">إلغاء ${esc(s.reversal_of_no || "")}</span>`;
          else if (s.reversed_by_id) badge = `<span class="cf-badge bad">ملغاة</span>`;
          else if (info) badge = `<span class="cf-badge ${info.tone}">${esc(info.label)}</span>`;
          return `
            <div class="tx-card sale-card" data-sale-key="${esc(key)}" role="button" tabindex="0">
              <div class="tx-card-top">
                <span class="tx-item">${esc(s.invoice_no || "فاتورة")}</span>
                <span class="tx-date">${esc(s.business_date)}</span>
              </div>
              <div class="tx-card-sub">
                ${s.fabric_names ? `<span>${esc(s.fabric_names)}</span>` : ""}
                ${s.customer_name ? `<span>العميل: ${esc(s.customer_name)}</span>` : ""}
                <span>${metersText(s.total_qty)}</span>
                ${badge}
              </div>
              <div class="tx-card-money">
                <span>الإيراد<strong>${egp(s.revenue)}</strong></span>
                <span>التكلفة<strong>${egp(s.cost)}</strong></span>
                <span>الربح<strong class="${s.profit < 0 ? "text-danger" : "text-success"}">${egp(s.profit)}</strong></span>
              </div>
            </div>
          `;
        })
        .join("");

      box.querySelectorAll("[data-sale-key]").forEach((card) => {
        card.addEventListener("click", () => openSaleDetail(card.dataset.saleKey));
      });
    }

    function findSale(key) {
      const all = (cloud && cloud.sales()) || [];
      if (!key) return null;
      if (String(key).startsWith("id:")) {
        const id = Number(String(key).slice(3));
        return all.find((s) => s.id === id) || null;
      }
      const msg = String(key).startsWith("msg:") ? String(key).slice(4) : String(key);
      return all.find((s) => s.app_msg_id && s.app_msg_id.toLowerCase() === msg.toLowerCase()) || null;
    }

    function openSaleDetail(key) {
      openSaleKey = key;
      pickedLines = new Set();
      renderSaleDetail();
      $q("#modal-sale-detail").classList.remove("hidden");
    }

    function closeSaleDetail() {
      openSaleKey = null;
      $q("#modal-sale-detail").classList.add("hidden");
    }

    function renderSaleDetail() {
      const s = findSale(openSaleKey);
      if (!s) {
        closeSaleDetail();
        return;
      }
      const isTailoring = s.source === "TAILORING";
      $q("#sale-detail-title").textContent = isTailoring ? `قماش من طلب التفصيل ${s.invoice_no || ""}` : `فاتورة بيع ${s.invoice_no || ""}`;
      const sLines = s.lines || [];
      const some = pickedLines.size > 0 && pickedLines.size < sLines.length;
      const counted = some ? sLines.filter((l) => pickedLines.has(l.id)) : sLines;
      const sum = (k) => counted.reduce((a, l) => a + Number(l[k] || 0), 0);
      const allTicked = sLines.length > 0 && pickedLines.size === sLines.length;
      const canReverse = !isTailoring && !s.reversal_of_id && !s.reversed_by_id;

      const body = $q("#sale-detail-body");
      body.innerHTML = `
        <div class="detail-meta" style="margin-bottom:12px">
          <span class="meta-chip">التاريخ: ${esc(s.business_date)}</span>
          ${s.created_at ? `<span class="meta-chip">الوقت: ${esc(s.created_at)}</span>` : ""}
          ${s.customer_name ? `<span class="meta-chip">العميل: ${esc(s.customer_name)}</span>` : ""}
          ${s.customer_phone ? `<span class="meta-chip" dir="ltr">${esc(s.customer_phone)}</span>` : ""}
        </div>
        ${isTailoring ? `<div class="notice-box">القماش ده جاي من طلب التفصيل ${esc(s.invoice_no || "")} — ظاهر هنا بسعره للمتابعة، ومش متسجل كفاتورة بيع منفصلة (الحسبة تبع التفصيل).</div>` : ""}
        ${s.reversal_of_id ? `<div class="notice-box">هذه فاتورة إلغاء للفاتورة ${esc(s.reversal_of_no || "")}. السبب: ${esc(s.reversal_reason || "")}</div>` : ""}
        ${s.reversed_by_id ? `<div class="notice-box">تم إلغاء هذه الفاتورة بالقيد ${esc(s.reversed_by_no || "")}.</div>` : ""}

        <div class="sale-detail-lines">
          <label class="toggle-chip" style="margin-bottom:8px">
            <input type="checkbox" id="sd-pick-all" ${allTicked ? "checked" : ""} />
            <span>تحديد الكل (${sLines.length} سطر)</span>
          </label>
          ${sLines
            .map((l) => {
              const checked = pickedLines.has(l.id);
              return `
                <div class="tx-card ${checked ? "picked" : ""}" data-sd-line="${l.id}">
                  <div class="tx-card-top">
                    <label style="display:flex;align-items:center;gap:8px;cursor:pointer">
                      <input type="checkbox" data-sd-chk="${l.id}" ${checked ? "checked" : ""} />
                      <span class="tx-item">${esc(l.fabric_name)} ${l.sku ? `<small>(${esc(l.sku)})</small>` : ""}</span>
                    </label>
                    <span class="tx-date">${metersText(l.qty)}</span>
                  </div>
                  <div class="tx-card-sub">
                    <span>سعر المتر: ${egp(l.unit_price)}</span>
                    ${l.unit_cost ? `<span>تكلفة المتر: ${egp(l.unit_cost)}</span>` : ""}
                  </div>
                  <div class="tx-card-money">
                    <span>الإيراد<strong>${egp(l.revenue)}</strong></span>
                    <span>التكلفة<strong>${egp(l.cost)}</strong></span>
                    <span>الربح<strong class="${l.profit < 0 ? "text-danger" : "text-success"}">${egp(l.profit)}</strong></span>
                  </div>
                </div>
              `;
            })
            .join("")}
        </div>

        <div class="card" style="margin-top:12px">
          <div style="font-weight:700;margin-bottom:6px">${some ? `إجمالي المحدد (${counted.length} من ${sLines.length})` : "الإجمالي (كل السطور)"}</div>
          <div class="tx-card-money">
            <span>الأمتار<strong>${metersText(sum("qty"))}</strong></span>
            <span>الإيراد<strong>${egp(sum("revenue"))}</strong></span>
            <span>التكلفة<strong>${egp(sum("cost"))}</strong></span>
            <span>الربح<strong class="${sum("profit") < 0 ? "text-danger" : "text-success"}">${egp(sum("profit"))}</strong></span>
          </div>
        </div>

        ${s.notes ? `<p class="muted-text" style="margin-top:8px">ملاحظات: ${esc(s.notes)}</p>` : ""}

        <div class="cf-actions" style="margin-top:12px">
          <button type="button" id="btn-sd-share" class="btn btn-gold">مشاركة الفاتورة كصورة</button>
          <button type="button" id="btn-sd-close" class="btn btn-ghost">إغلاق</button>
        </div>

        ${
          canReverse
            ? `<div class="card" style="margin-top:14px;border-color:#fca5a5">
                <h4 style="margin:0 0 8px;color:#b91c1c">إلغاء الفاتورة (مرتجع)</h4>
                <div class="cf-grid cf-grid-2">
                  <div class="cf-field">
                    <label for="sd-rev-date">تاريخ الإلغاء</label>
                    <input type="date" id="sd-rev-date" value="${todayIso()}" />
                  </div>
                  <div class="cf-field">
                    <label for="sd-rev-reason">السبب <span class="cf-req">*</span></label>
                    <input type="text" id="sd-rev-reason" placeholder="مرتجع من العميل / خطأ في الإدخال" />
                  </div>
                </div>
                <button type="button" id="btn-sd-reverse" class="btn btn-danger btn-sm" style="margin-top:8px">إلغاء الفاتورة</button>
              </div>`
            : ""
        }
      `;

      const pickAll = body.querySelector("#sd-pick-all");
      if (pickAll) {
        pickAll.indeterminate = some;
        pickAll.addEventListener("change", () => {
          pickedLines = allTicked ? new Set() : new Set(sLines.map((l) => l.id));
          renderSaleDetail();
        });
      }
      body.querySelectorAll("[data-sd-chk]").forEach((chk) => {
        chk.addEventListener("change", () => {
          const id = Number(chk.dataset.sdChk);
          if (pickedLines.has(id)) pickedLines.delete(id);
          else pickedLines.add(id);
          renderSaleDetail();
        });
      });
      body.querySelector("#btn-sd-close").addEventListener("click", closeSaleDetail);
      body.querySelector("#btn-sd-share").addEventListener("click", () => shareSaleImage(s));
      const revBtn = body.querySelector("#btn-sd-reverse");
      if (revBtn) {
        revBtn.addEventListener("click", async () => {
          const rDate = body.querySelector("#sd-rev-date").value || todayIso();
          const reason = body.querySelector("#sd-rev-reason").value.trim();
          if (!reason) {
            showToast("اكتب سبب الإلغاء الأول.", "error");
            return;
          }
          const ok = await confirmDialog(
            "إلغاء فاتورة البيع",
            `هيتسجل قيد إلغاء بتاريخ ${rDate} يرجّع ${metersText(s.total_qty)} للمخزون ويعكس الإيراد والربح. متأكد؟`
          );
          if (!ok) return;
          cloud.queueSaleReverse(s.id, s.app_msg_id, rDate, reason);
          showToast("تم إرسال طلب إلغاء الفاتورة للسيستم.");
          closeSaleDetail();
          renderSalesList();
        });
      }
    }

    function shareSaleImage(s) {
      const sLines = s.lines || [];
      const width = 820;
      const padding = 40;
      const rowH = 46;
      const height = 340 + sLines.length * rowH + (s.notes ? 60 : 0);
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, width, height);
      ctx.strokeStyle = "#0e1a2b";
      ctx.lineWidth = 4;
      ctx.strokeRect(16, 16, width - 32, height - 32);
      ctx.direction = "rtl";
      ctx.textAlign = "center";
      ctx.fillStyle = "#0e1a2b";
      ctx.font = '800 32px "Tajawal", Tahoma, sans-serif';
      ctx.fillText("المصطفى للأقمشة والتفصيل", width / 2, 72);
      ctx.fillStyle = "#555";
      ctx.font = '600 22px "Tajawal", Tahoma, sans-serif';
      ctx.fillText(`فاتورة بيع قماش ${s.invoice_no || ""}`, width / 2, 110);
      ctx.strokeStyle = "#c9a227";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(padding, 130);
      ctx.lineTo(width - padding, 130);
      ctx.stroke();

      ctx.textAlign = "right";
      ctx.fillStyle = "#0e1a2b";
      ctx.font = '600 20px "Tajawal", Tahoma, sans-serif';
      let y = 168;
      ctx.fillText(`التاريخ: ${s.business_date}${s.customer_name ? `   •   العميل: ${s.customer_name}` : ""}`, width - padding, y);
      y += 38;

      ctx.fillStyle = "#0e1a2b";
      ctx.fillRect(padding, y, width - padding * 2, 42);
      ctx.fillStyle = "#c9a227";
      ctx.font = '700 19px "Tajawal", Tahoma, sans-serif';
      ctx.fillText("القماش", width - padding - 14, y + 28);
      ctx.textAlign = "center";
      ctx.fillText("الكمية", width / 2, y + 28);
      ctx.textAlign = "left";
      ctx.fillText("الإجمالي", padding + 14, y + 28);
      y += 42;

      sLines.forEach((l, i) => {
        ctx.fillStyle = i % 2 === 0 ? "#f8fafc" : "#ffffff";
        ctx.fillRect(padding, y, width - padding * 2, rowH);
        ctx.strokeStyle = "#e2e8f0";
        ctx.lineWidth = 1;
        ctx.strokeRect(padding, y, width - padding * 2, rowH);
        ctx.fillStyle = "#0e1a2b";
        ctx.font = '600 19px "Tajawal", Tahoma, sans-serif';
        ctx.textAlign = "right";
        ctx.fillText(l.fabric_name || "", width - padding - 14, y + 30);
        ctx.textAlign = "center";
        ctx.fillText(metersText(l.qty), width / 2, y + 30);
        ctx.textAlign = "left";
        ctx.fillText(egp(l.revenue), padding + 14, y + 30);
        y += rowH;
      });

      y += 18;
      ctx.fillStyle = "#0e1a2b";
      ctx.font = '800 24px "Tajawal", Tahoma, sans-serif';
      ctx.textAlign = "right";
      ctx.fillText(`إجمالي الفاتورة: ${egp(s.revenue)} (${metersText(s.total_qty)})`, width - padding, y + 20);

      canvas.toBlob(async (blob) => {
        if (!blob) return;
        const fileName = `فاتورة-${(s.invoice_no || "قماش").replace(/[\\/:*?"<>|]/g, "_")}.png`;
        const capFs = global.Capacitor?.Plugins?.Filesystem;
        const capShare = global.Capacitor?.Plugins?.Share;
        if (capFs && capShare) {
          try {
            const b64 = canvas.toDataURL("image/png").split(",")[1];
            const saved = await capFs.writeFile({ path: fileName, data: b64, directory: "CACHE" });
            await capShare.share({ title: `فاتورة ${s.invoice_no || ""}`, url: saved.uri });
            return;
          } catch (_) {}
        }
        const file = new File([blob], fileName, { type: "image/png" });
        if (navigator.canShare && navigator.canShare({ files: [file] })) {
          try {
            await navigator.share({ files: [file], title: `فاتورة ${s.invoice_no || ""}` });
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
        showToast("تم حفظ الفاتورة كصورة.");
      }, "image/png");
    }

    function switchSubTab(next) {
      subTab = next;
      host.querySelectorAll(".sales-subtab").forEach((b) => b.classList.toggle("active", b.dataset.subtab === subTab));
      $q("#sales-pane-new").classList.toggle("hidden", subTab !== "new");
      $q("#sales-pane-list").classList.toggle("hidden", subTab !== "list");
      if (subTab === "list") renderSalesList();
    }

    // wire events
    host.querySelectorAll(".sales-subtab").forEach((b) => {
      b.addEventListener("click", () => switchSubTab(b.dataset.subtab));
    });
    $q("#btn-sale-add-line").addEventListener("click", () => {
      lines.push(newLine());
      renderLines();
    });
    $q("#btn-sale-reset").addEventListener("click", resetForm);
    $q("#btn-sale-save").addEventListener("click", saveSale);
    $q("#sale-date").value = formDate;
    $q("#sale-date").addEventListener("change", (e) => {
      formDate = e.target.value || todayIso();
      const w = $q("#sale-date-warn");
      if (formDate !== todayIso()) {
        w.textContent = `تنبيه: الفاتورة هتتسجل بتاريخ ${formDate} مش النهارده.`;
        w.classList.remove("hidden");
      } else {
        w.classList.add("hidden");
      }
    });
    $q("#sales-filter-from").value = filterFrom;
    $q("#sales-filter-to").value = filterTo;
    $q("#sales-filter-from").addEventListener("change", (e) => {
      filterFrom = e.target.value;
      renderSalesList();
    });
    $q("#sales-filter-to").addEventListener("change", (e) => {
      filterTo = e.target.value;
      renderSalesList();
    });
    $q("#sales-filter-type").addEventListener("change", (e) => {
      filterType = e.target.value;
      renderSalesList();
    });
    $q("#sales-filter-search").addEventListener("input", (e) => {
      filterSearch = e.target.value;
      renderSalesList();
    });
    $q("#btn-sales-all-dates").addEventListener("click", () => {
      filterFrom = "";
      filterTo = "";
      $q("#sales-filter-from").value = "";
      $q("#sales-filter-to").value = "";
      renderSalesList();
    });
    $q("#btn-close-sale-detail").addEventListener("click", closeSaleDetail);

    function refresh() {
      renderNotice();
      renderLines();
      renderSalesList();
      if (openSaleKey) renderSaleDetail();
    }

    refresh();
    return { refresh, switchSubTab };
  }

  global.AlMostafaSales = { mount, wacIssueCost, lineRevenuePiasters };
})(typeof window !== "undefined" ? window : globalThis);
