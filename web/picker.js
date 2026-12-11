"use strict";

/**
 * قائمة اختيار فخمة وسلسة للموبايل والكمبيوتر (الأقمشة وبنود المصروفات والاختيارات).
 * بتعرض اسم القماش والمتبقي منه في المخزن بس، مرتّبين وببحث فوري من غير أي أكواد.
 */
(function () {
  let activeOverlay = null;
  let activeOnClose = null;

  function esc(v) {
    return String(v == null ? "" : v)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function normAr(s) {
    return String(s || "")
      .trim()
      .toLowerCase()
      .replace(/[أإآ]/g, "ا")
      .replace(/ة/g, "ه")
      .replace(/ى/g, "ي")
      .replace(/\s+/g, " ");
  }

  function fmtMeters(v) {
    const n = Number(v || 0);
    if (!Number.isFinite(n) || n <= 0) return "0";
    const r = Math.round(n * 100) / 100;
    return Number.isInteger(r) ? String(r) : String(r);
  }

  function fabricBadge(f) {
    const av = Number(f && f.available != null ? f.available : 0);
    if (av <= 0) return { text: "نفد", tone: "out" };
    if (av < 10) return { text: `متبقي ${fmtMeters(av)} متر`, tone: "low" };
    return { text: `متبقي ${fmtMeters(av)} متر`, tone: "ok" };
  }

  function close() {
    if (!activeOverlay) return false;
    const ov = activeOverlay;
    const cb = activeOnClose;
    activeOverlay = null;
    activeOnClose = null;
    ov.remove();
    if (cb) cb();
    return true;
  }

  function isOpen() {
    return !!activeOverlay;
  }

  if (typeof document !== "undefined" && document.addEventListener) {
    document.addEventListener("keydown", (e) => {
      if (e && e.key === "Escape" && activeOverlay) {
        if (e.preventDefault) e.preventDefault();
        close();
      }
    });
  }

  function open(opts) {
    close();
    const title = (opts && opts.title) || "اختار";
    const placeholder = (opts && opts.placeholder) || "ابحث هنا...";
    const emptyText = (opts && opts.emptyText) || "مفيش اختيارات متاحة حالياً";
    const showSearch = opts && opts.searchable !== false;
    const items = Array.isArray(opts && opts.items) ? opts.items : [];
    const current = opts && opts.value != null ? String(opts.value) : "";

    const ov = document.createElement("div");
    ov.className = "lux-sheet-backdrop";
    ov.setAttribute("role", "dialog");
    ov.setAttribute("aria-modal", "true");
    ov.innerHTML = `
      <div class="lux-sheet">
        <div class="lux-sheet-handle" aria-hidden="true"><span></span></div>
        <div class="lux-sheet-head">
          <h3>${esc(title)}</h3>
          <button type="button" class="lux-sheet-close" aria-label="إغلاق">×</button>
        </div>
        ${
          showSearch
            ? `<div class="lux-sheet-search">
                 <svg class="ic lux-search-ic" viewBox="0 0 24 24"><g fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></g></svg>
                 <input type="search" class="lux-search-input" placeholder="${esc(placeholder)}" autocomplete="off" />
               </div>`
            : ""
        }
        <div class="lux-sheet-list"></div>
      </div>
    `;

    const listEl = ov.querySelector(".lux-sheet-list");
    const searchInput = ov.querySelector(".lux-search-input");

    function render(query) {
      const q = normAr(query);
      const filtered = q
        ? items.filter((it) => normAr(it.searchText != null ? it.searchText : it.label).includes(q))
        : items;

      if (!filtered.length) {
        listEl.innerHTML = `<div class="lux-sheet-empty">${esc(q ? "مفيش نتائج مطابقة للبحث" : emptyText)}</div>`;
        return;
      }

      listEl.innerHTML = filtered
        .map((it) => {
          const val = String(it.value == null ? "" : it.value);
          const selected = val === current;
          const badgeHtml = it.badge
            ? `<span class="lux-opt-badge tone-${esc(it.badgeTone || "ok")}">${esc(it.badge)}</span>`
            : "";
          return `
            <button type="button" class="lux-opt ${selected ? "is-selected" : ""} ${it.dim ? "is-dim" : ""}" data-val="${esc(val)}">
              <span class="lux-opt-main">
                <span class="lux-opt-label">${esc(it.label)}</span>
              </span>
              <span class="lux-opt-end">
                ${badgeHtml}
                ${selected ? `<span class="lux-opt-check" aria-hidden="true">✓</span>` : ""}
              </span>
            </button>
          `;
        })
        .join("");

      listEl.querySelectorAll(".lux-opt").forEach((btn) => {
        btn.addEventListener("click", () => {
          const pickedVal = btn.dataset.val;
          const found = items.find((x) => String(x.value == null ? "" : x.value) === pickedVal);
          close();
          if (opts && opts.onSelect) opts.onSelect(pickedVal, found || null);
        });
      });
    }

    render("");

    ov.addEventListener("click", (e) => {
      if (e.target === ov) close();
    });
    ov.querySelector(".lux-sheet-close").addEventListener("click", close);
    if (searchInput) {
      searchInput.addEventListener("input", () => render(searchInput.value));
    }

    document.body.appendChild(ov);
    activeOverlay = ov;
    activeOnClose = (opts && opts.onClose) || null;
  }

  function sortFabrics(fabrics) {
    return [...(fabrics || [])].sort((a, b) => {
      const aAv = Number(a.available || 0) > 0 ? 0 : 1;
      const bAv = Number(b.available || 0) > 0 ? 0 : 1;
      if (aAv !== bAv) return aAv - bAv;
      return String(a.name || "").localeCompare(String(b.name || ""), "ar");
    });
  }

  function openFabricPicker({ fabrics, selectedId, title, onSelect }) {
    const sorted = sortFabrics(fabrics);
    const items = sorted.map((f) => {
      const b = fabricBadge(f);
      return {
        value: String(f.id),
        label: f.name || "قماش",
        badge: b.text,
        badgeTone: b.tone,
        dim: Number(f.available || 0) <= 0,
        searchText: `${f.name || ""} ${f.type || ""}`,
        raw: f,
      };
    });
    open({
      title: title || "اختار القماش من المخزن",
      placeholder: "ابحث باسم القماش...",
      emptyText: "مفيش أقمشة محمّلة من السيستم لسه. استنى المزامنة أو اتأكد من الاتصال.",
      items,
      value: selectedId ? String(selectedId) : "",
      onSelect: (_val, item) => {
        if (onSelect && item) onSelect(item.raw);
      },
    });
  }

  function renderFabricTriggerHtml(fabric, placeholder) {
    if (!fabric) {
      return `
        <span class="lux-trig-placeholder">${esc(placeholder || "اختار القماش من المخزن")}</span>
        <span class="lux-trig-chev" aria-hidden="true">▾</span>
      `;
    }
    const b = fabricBadge(fabric);
    return `
      <span class="lux-trig-name">${esc(fabric.name || "")}</span>
      <span class="lux-trig-end">
        <span class="lux-opt-badge tone-${esc(b.tone)}">${esc(b.text)}</span>
        <span class="lux-trig-chev" aria-hidden="true">▾</span>
      </span>
    `;
  }

  function renderOptionTriggerHtml(label, placeholder) {
    if (!label) {
      return `
        <span class="lux-trig-placeholder">${esc(placeholder || "اختار...")}</span>
        <span class="lux-trig-chev" aria-hidden="true">▾</span>
      `;
    }
    return `
      <span class="lux-trig-name">${esc(label)}</span>
      <span class="lux-trig-chev" aria-hidden="true">▾</span>
    `;
  }

  window.AlMostafaPicker = {
    open,
    close,
    isOpen,
    openFabricPicker,
    renderFabricTriggerHtml,
    renderOptionTriggerHtml,
    fabricBadge,
  };
})();
