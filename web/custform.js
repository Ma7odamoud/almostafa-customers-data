/*
 * المصطفي — شاشة "إضافة عميل" و"طلب جديد" (نفس الملف بالظبط في web و android-addition/www).
 *
 * الشاشة مقسومة لأجزاء واضحة بالترتيب:
 *   ١. بيانات العميل (الاسم والموبايل)
 *   ٢. المقاسات: الجزء العلوي (الجاكيت) ثم الجزء السفلي (البنطلون)
 *   ٣. القطع المطلوبة: كل قطعة ليها نوعها وقماشها وأمتارها وسعرها وتكلفة الترزي وملاحظاتها،
 *      وزرار "إضافة قطعة أخرى"
 *   ٤. الترزية (اختياري، في الآخر)
 *
 * الشاشة نفسها مبتحفظش حاجة: بترجع البيانات للبرنامج (onSubmit) وهو اللي يحفظ ويبعت للسيستم.
 */
(function (global) {
  "use strict";

  const UPPER = [
    ["chest", "الصدر"],
    ["belly", "بطن"],
    ["shoulder", "كتف"],
    ["sleeve", "كم"],
    ["jacketLen", "طول الجاكيت"],
    ["neck", "ياقة"],
  ];
  const LOWER = [
    ["waist", "وسط"],
    ["seat", "هنش"],
    ["thigh", "فخد"],
    ["trouserLen", "طول البنطلون"],
    ["leg", "رجل"],
    ["fly", "بتلته"],
  ];
  const ITEM_TYPES = ["بدلة", "جلابية", "بنطلون", "جاكيت"];
  const OTHER = "أخرى";

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function money(n) {
    const v = Number(n || 0);
    return (Number.isInteger(v) ? String(v) : v.toFixed(2)) + " ج.م";
  }

  function num(v) {
    const s = String(v == null ? "" : v).trim().replace(/[٠-٩]/g, (d) => "٠١٢٣٤٥٦٧٨٩".indexOf(d)).replace(/,/g, ".");
    if (s === "") return null;
    const n = Number(s);
    return Number.isFinite(n) ? n : NaN;
  }

  function todayIso() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  function addDaysIso(iso, days) {
    const m = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    const d = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date();
    d.setDate(d.getDate() + Number(days || 0));
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  function splitPhone(phone) {
    const p = String(phone || "").trim();
    if (!p) return { code: "+20", num: "" };
    const m = p.match(/^(\+\d{1,4})\s*(.*)$/);
    if (m) return { code: m[1], num: m[2] };
    return { code: "+20", num: p };
  }

  function combinePhone(code, n) {
    const s = String(n || "").trim();
    if (!s) return "";
    let c = String(code || "+20").trim();
    if (c && !c.startsWith("+")) c = "+" + c;
    let clean = s.replace(/\s+/g, "");
    if (c === "+20" && clean.startsWith("0")) clean = clean.slice(1);
    return `${c}${clean}`;
  }

  // ------------------------------------------------------------------ ordered items (task 2)
  /** قائمة القطع المطلوبة. cloud = AlMostafaCloud (للأقمشة من السيستم). */
  function ItemsEditor(host, cloud, onTotals, tailoringProducts) {
    const products = Array.isArray(tailoringProducts) && tailoringProducts.length
      ? tailoringProducts
      : ITEM_TYPES.map((name) => ({ name, fee: 0 }));
    const productNames = products.map((p) => p.name);
    const feeFor = (name) => {
      const found = products.find((p) => p.name === name);
      return found && Number(found.fee) >= 0 ? Number(found.fee) : 0;
    };

    let seq = 0;
    const list = document.createElement("div");
    list.className = "cf-items";
    const addBtn = document.createElement("button");
    addBtn.type = "button";
    addBtn.className = "btn btn-gold cf-add-item";
    addBtn.textContent = "+ إضافة قطعة أخرى";
    host.appendChild(list);
    host.appendChild(addBtn);
    addBtn.addEventListener("click", () => {
      const card = add();
      const first = card.querySelector("select, input");
      if (first) first.focus();
    });

    function fabrics() {
      return (cloud && cloud.fabrics()) || [];
    }

    function add(data) {
      const d = data || {};
      const key = ++seq;
      const initialType = d.itemType || productNames[0] || "بدلة";
      const isOther = d.itemType && !productNames.includes(d.itemType);
      const source = d.fabricSource === "CUSTOMER" ? "CUSTOMER" : "STORE";
      const autoFee = !isOther ? feeFor(initialType) : 0;
      const initialFee = d.tailorFee != null ? d.tailorFee : (autoFee > 0 ? autoFee : "");
      const initialFabricId = d.fabricId || null;
      const card = document.createElement("div");
      card.className = "cf-item";
      card.dataset.key = String(key);
      card.dataset.feeManual = d.tailorFee != null ? "1" : "0";
      card.innerHTML = `
        <div class="cf-item-head">
          <strong class="cf-item-title">القطعة</strong>
          <button type="button" class="btn btn-danger-outline btn-sm cf-remove">حذف القطعة</button>
        </div>
        <div class="cf-grid cf-grid-2">
          <div class="cf-field">
            <label>نوع القطعة <span class="cf-req">*</span></label>
            <input type="hidden" class="cf-type" value="${esc(isOther ? OTHER : initialType)}" />
            <button type="button" class="lux-picker-btn cf-type-btn"></button>
            <input type="text" class="cf-type-other ${isOther ? "" : "hidden"}" maxlength="60" placeholder="اكتب نوع القطعة، مثلاً: قميص" value="${isOther ? esc(d.itemType) : ""}" />
            <div class="cf-err" data-err="type"></div>
          </div>
          <div class="cf-field">
            <label>القماش منين؟</label>
            <div class="cf-seg">
              <label><input type="radio" name="cf-src-${key}" value="STORE" ${source === "STORE" ? "checked" : ""} /> من المحل</label>
              <label><input type="radio" name="cf-src-${key}" value="CUSTOMER" ${source === "CUSTOMER" ? "checked" : ""} /> قماش العميل</label>
            </div>
          </div>
        </div>
        <div class="cf-field cf-store ${source === "STORE" ? "" : "hidden"}">
          <label>القماش من مخزن المحل <span class="cf-req">*</span></label>
          <input type="hidden" class="cf-fabric" value="${initialFabricId ? esc(initialFabricId) : ""}" />
          <button type="button" class="lux-picker-btn cf-fabric-btn"></button>
          <div class="cf-hint cf-fabric-info"></div>
          <div class="cf-err" data-err="fabric"></div>
        </div>
        <div class="cf-field cf-customer ${source === "CUSTOMER" ? "" : "hidden"}">
          <label>نوع قماش العميل</label>
          <input type="text" class="cf-fabric-name" maxlength="150" placeholder="مثلاً: صوف كحلي" value="${esc(source === "CUSTOMER" ? d.fabricName || "" : "")}" />
        </div>
        <div class="cf-grid cf-grid-3">
          <div class="cf-field">
            <label>عدد الأمتار <span class="cf-req cf-meters-req ${source === "STORE" ? "" : "hidden"}">*</span></label>
            <input type="text" inputmode="decimal" class="cf-meters" placeholder="مثلاً: 3.5" value="${esc(d.meters == null ? "" : d.meters)}" />
            <div class="cf-err" data-err="meters"></div>
          </div>
          <div class="cf-field">
            <label>سعر القطعة للعميل <span class="cf-req">*</span></label>
            <input type="text" inputmode="decimal" class="cf-price" placeholder="بالجنيه" value="${esc(d.price == null ? "" : d.price)}" />
            <div class="cf-err" data-err="price"></div>
          </div>
          <div class="cf-field">
            <label>تكلفة الترزي</label>
            <input type="text" inputmode="decimal" class="cf-fee" placeholder="تلقائي من الإعدادات" value="${esc(initialFee)}" />
            <div class="cf-hint cf-fee-hint">${autoFee > 0 && d.tailorFee == null ? "تلقائي من الإعدادات" : ""}</div>
            <div class="cf-err" data-err="fee"></div>
          </div>
        </div>
        <div class="cf-field">
          <label>ملاحظات القطعة</label>
          <input type="text" class="cf-notes" maxlength="500" placeholder="مثلاً: زرارين، جيب داخلي..." value="${esc(d.notes || "")}" />
        </div>
      `;
      list.appendChild(card);

      const $q = (sel) => card.querySelector(sel);
      const Picker = window.AlMostafaPicker;

      function syncTypeBtn() {
        const val = $q(".cf-type").value;
        const label = val === OTHER ? `${OTHER} (اكتبها)` : val;
        $q(".cf-type-btn").innerHTML = Picker
          ? Picker.renderOptionTriggerHtml(label, "اختار نوع القطعة")
          : esc(label);
      }

      function syncFabricBtn() {
        const fid = Number($q(".cf-fabric").value) || null;
        const f = fid && cloud ? cloud.fabric(fid) : null;
        $q(".cf-fabric-btn").innerHTML = Picker
          ? Picker.renderFabricTriggerHtml(f, "اختار القماش من المخزن")
          : esc(f ? f.name : "اختار القماش من المخزن");
      }

      $q(".cf-remove").addEventListener("click", () => {
        card.remove();
        if (!list.children.length) add();
        renumber();
        onTotals && onTotals();
      });

      $q(".cf-type-btn").addEventListener("click", () => {
        if (!Picker) return;
        const items = productNames.map((t) => {
          const fee = feeFor(t);
          return {
            value: t,
            label: t,
            badge: fee > 0 ? `أجر الترزي ${fee} ج.م` : "",
            badgeTone: "gold",
          };
        });
        items.push({ value: OTHER, label: `${OTHER} (اكتبها بنفسك)`, badge: "", badgeTone: "ok" });
        Picker.open({
          title: "اختار نوع القطعة",
          searchable: items.length > 7,
          placeholder: "ابحث عن نوع القطعة...",
          items,
          value: $q(".cf-type").value,
          onSelect: (val) => {
            $q(".cf-type").value = val;
            syncTypeBtn();
            $q(".cf-type-other").classList.toggle("hidden", val !== OTHER);
            if (val === OTHER) {
              $q(".cf-type-other").focus();
            } else if (card.dataset.feeManual !== "1") {
              const f = feeFor(val);
              $q(".cf-fee").value = f > 0 ? String(f) : "";
              $q(".cf-fee-hint").textContent = f > 0 ? "تلقائي من الإعدادات" : "";
            }
            onTotals && onTotals();
          },
        });
      });

      card.querySelectorAll(`input[name="cf-src-${key}"]`).forEach((r) =>
        r.addEventListener("change", () => {
          const store = card.querySelector(`input[name="cf-src-${key}"]:checked`).value === "STORE";
          $q(".cf-store").classList.toggle("hidden", !store);
          $q(".cf-customer").classList.toggle("hidden", store);
          $q(".cf-meters-req").classList.toggle("hidden", !store);
          info();
        })
      );

      $q(".cf-fabric-btn").addEventListener("click", () => {
        if (!Picker) return;
        Picker.openFabricPicker({
          fabrics: fabrics(),
          selectedId: Number($q(".cf-fabric").value) || null,
          title: "اختار القماش من المخزن",
          onSelect: (f) => {
            $q(".cf-fabric").value = f ? String(f.id) : "";
            syncFabricBtn();
            info();
          },
        });
      });

      $q(".cf-meters").addEventListener("input", info);
      $q(".cf-price").addEventListener("input", () => onTotals && onTotals());
      $q(".cf-fee").addEventListener("input", () => {
        card.dataset.feeManual = "1";
        $q(".cf-fee-hint").textContent = "";
        onTotals && onTotals();
      });

      function info() {
        syncFabricBtn();
        const f = cloud && cloud.fabric(Number($q(".cf-fabric").value));
        const el = $q(".cf-fabric-info");
        if (!fabrics().length) {
          el.textContent = "قايمة الأقمشة هتظهر بعد الاتصال بالسيستم. لو مفيش نت، اختار «قماش العميل» أو استنى النت.";
          return;
        }
        if (!f) {
          el.textContent = "";
          return;
        }
        const m = num($q(".cf-meters").value);
        const parts = [`متبقي في المخزن: ${f.available} متر`];
        if (f.price != null && m > 0) parts.push(`تقدير القماش: ${money(Math.round(f.price * m * 100) / 100)}`);
        el.textContent = parts.join(" • ");
      }
      syncTypeBtn();
      syncFabricBtn();
      info();
      renumber();
      onTotals && onTotals();
      card._refreshFabric = info;
      return card;
    }

    function renumber() {
      [...list.children].forEach((c, i) => {
        c.querySelector(".cf-item-title").textContent = `القطعة ${i + 1}`;
        c.querySelector(".cf-remove").classList.toggle("hidden", list.children.length === 1);
      });
    }

    function refreshFabrics() {
      list.querySelectorAll(".cf-item").forEach((card) => {
        if (card._refreshFabric) card._refreshFabric();
      });
    }

    function total() {
      let t = 0;
      list.querySelectorAll(".cf-price").forEach((i) => {
        const v = num(i.value);
        if (v > 0) t += v;
      });
      return Math.round(t * 100) / 100;
    }

    /** يرجع {items, errors}؛ القطعة الفاضية خالص بتتساب لو فيه غيرها. */
    function collect(required) {
      const items = [];
      let errors = 0;
      const cards = [...list.querySelectorAll(".cf-item")];
      cards.forEach((card, idx) => {
        const $q = (sel) => card.querySelector(sel);
        const setErr = (k, msg) => {
          const e = card.querySelector(`[data-err="${k}"]`);
          if (e) e.textContent = msg || "";
          if (msg) errors++;
        };
        ["type", "fabric", "meters", "price", "fee"].forEach((k) => setErr(k, ""));
        card.classList.remove("cf-invalid");
        const source = card.querySelector(`input[type=radio]:checked`).value;
        const typeSel = $q(".cf-type").value;
        const itemType = typeSel === OTHER ? $q(".cf-type-other").value.trim() : typeSel;
        const fabricId = Number($q(".cf-fabric").value) || null;
        const meters = num($q(".cf-meters").value);
        const price = num($q(".cf-price").value);
        const fee = num($q(".cf-fee").value);
        const notes = $q(".cf-notes").value.trim();
        const manualFee = card.dataset.feeManual === "1" && fee != null;
        const blank = !fabricId && meters == null && price == null && !manualFee && !notes && !$q(".cf-fabric-name").value.trim();
        if (blank && (!required || cards.length > 1) && typeSel !== OTHER) return;
        const before = errors;
        if (!itemType) setErr("type", "اكتب نوع القطعة");
        if (source === "STORE") {
          const f = cloud && cloud.fabric(fabricId);
          if (!fabricId) setErr("fabric", fabrics().length ? "اختار القماش من القايمة" : "مفيش قايمة أقمشة لسه. اختار «قماش العميل» أو استنى الاتصال بالسيستم");
          if (meters == null) setErr("meters", "اكتب عدد الأمتار");
          else if (!(meters > 0)) setErr("meters", "عدد الأمتار لازم يكون رقم أكبر من صفر");
          else if (f && meters > f.available) setErr("meters", `المتاح من القماش ده ${f.available} متر بس`);
        } else if (meters != null && !(meters > 0)) setErr("meters", "عدد الأمتار لازم يكون رقم أكبر من صفر");
        if (price == null) setErr("price", "اكتب سعر القطعة");
        else if (!(price > 0)) setErr("price", "السعر لازم يكون رقم أكبر من صفر");
        if (fee != null && !(fee >= 0)) setErr("fee", "تكلفة الترزي لازم تكون رقم");
        if (errors > before) {
          card.classList.add("cf-invalid");
          return;
        }
        const f = source === "STORE" ? cloud && cloud.fabric(fabricId) : null;
        items.push({
          itemType,
          fabricSource: source,
          fabricId: source === "STORE" ? fabricId : null,
          fabricName: source === "STORE" ? (f ? f.name : "") : $q(".cf-fabric-name").value.trim(),
          meters: meters == null ? "" : meters,
          price,
          tailorFee: fee || 0,
          notes,
          _index: idx,
        });
      });
      return { items, errors };
    }

    add();
    return { add, collect, total, refreshFabrics, clear: () => ((list.innerHTML = ""), add()) };
  }

  /** الجزء بتاع القطع والحساب (يتحط في شاشة العميل الجديد، وفي شاشة "طلب جديد"). */
  function orderSectionHtml(prefix, collapsible) {
    const open = collapsible ? `<details class="cf-section cf-order">` : `<section class="cf-section cf-order">`;
    const close = collapsible ? `</details>` : `</section>`;
    const title = collapsible
      ? `<summary class="cf-section-title"><span class="cf-step">٣</span> طلب جديد <span class="cf-optional">(اختياري)</span></summary>`
      : `<h4 class="cf-section-title"><span class="cf-step">٣</span> القطع المطلوبة</h4>`;
    return `
      ${open}
        ${title}
        <p class="cf-hint">ضيف كل قطعة لوحدها (مثلاً بدلتين بقماشين مختلفين = قطعتين). لو العميل مش طالب حاجة دلوقتي، سيب القطعة فاضية.</p>
        <div class="${prefix}-items"></div>
        <div class="cf-summary">
          <div class="cf-grid cf-grid-3">
            <div class="cf-field">
              <label>إجمالي الطلب</label>
              <output class="cf-total">0 ج.م</output>
            </div>
            <div class="cf-field">
              <label>المدفوع (عربون)</label>
              <input type="text" inputmode="decimal" class="cf-paid" placeholder="0" />
              <div class="cf-err" data-err="paid"></div>
            </div>
            <div class="cf-field">
              <label>الباقي</label>
              <output class="cf-remaining">0 ج.م</output>
            </div>
          </div>
          <div class="cf-grid cf-grid-2">
            <div class="cf-field">
              <label>معاد التسليم</label>
              <input type="date" class="cf-due" />
              <div class="cf-hint">لو اتساب فاضي بيتسجل تلقائياً بعد 3 أيام (أو بنفس معاد تسليم طلبات العميل في نفس اليوم).</div>
              <div class="cf-err" data-err="due"></div>
            </div>
            <div class="cf-field">
              <label>ملاحظات الطلب</label>
              <input type="text" class="cf-order-notes" maxlength="500" placeholder="اختياري" />
            </div>
          </div>
        </div>
      ${close}`;
  }

  function wireOrderSection(root, prefix, cloud, tailoringProducts) {
    const $q = (sel) => root.querySelector(sel);
    let editor = null;
    const update = () => {
      const t = editor ? editor.total() : 0;
      const paid = num($q(".cf-paid").value) || 0;
      $q(".cf-total").textContent = money(t);
      $q(".cf-remaining").textContent = money(Math.round((t - paid) * 100) / 100);
    };
    editor = ItemsEditor($q(`.${prefix}-items`), cloud, () => update(), tailoringProducts);
    $q(".cf-paid").addEventListener("input", update);
    update();

    function collect(required) {
      const r = editor.collect(required);
      const paidEl = root.querySelector('[data-err="paid"]');
      const dueEl = root.querySelector('[data-err="due"]');
      paidEl.textContent = "";
      dueEl.textContent = "";
      let errors = r.errors;
      const paid = num($q(".cf-paid").value);
      const total = r.items.reduce((a, i) => a + i.price, 0);
      if (paid != null && !(paid >= 0)) {
        paidEl.textContent = "المدفوع لازم يكون رقم";
        errors++;
      } else if (paid > total + 0.001) {
        paidEl.textContent = r.items.length ? "المدفوع أكبر من إجمالي الطلب" : "ضيف القطع الأول قبل المدفوع";
        errors++;
      }
      const due = $q(".cf-due").value;
      if (due && due < todayIso()) {
        dueEl.textContent = "معاد التسليم قبل النهارده";
        errors++;
      }
      if (required && !r.items.length && !r.errors) errors++;
      return {
        errors,
        order: r.items.length ? { orderDate: todayIso(), dueDate: due || null, deposit: paid || 0, notes: $q(".cf-order-notes").value.trim(), items: r.items } : null,
      };
    }
    return { editor, collect, update };
  }

  function errorSummary(root, count, extra) {
    const box = root.querySelector(".cf-error-summary");
    if (!count) {
      box.classList.add("hidden");
      box.textContent = "";
      return;
    }
    box.classList.remove("hidden");
    box.textContent = extra || `فيه ${count === 1 ? "خانة محتاجة" : count + " خانات محتاجة"} تتصلح، معلّمة بالأحمر تحت.`;
    const first = root.querySelector(".cf-err:not(:empty)");
    const closed = first && first.closest("details:not([open])");
    if (closed) closed.open = true;
    if (first && first.parentElement) first.parentElement.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  /**
   * زرار «التالي» في الكيبورد بيروح للخانة اللي بعدها بالترتيب
   * (الاسم ← الموبايل ← الملاحظات ← المقاسات ← ملاحظات الجاكيت ← البنطلون...).
   * Enter في خانة عادية مبيحفظش الفورم بالغلط.
   */
  function wireNextKey(form) {
    form.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" || e.isComposing) return;
      const el = e.target;
      if (!el || el.tagName !== "INPUT" || !el.hasAttribute("data-flow")) return;
      e.preventDefault();
      const flow = [...form.querySelectorAll("[data-flow]")];
      const next = flow[flow.indexOf(el) + 1];
      if (next) {
        next.focus();
        if (next.select && next.tagName === "INPUT") next.select();
        next.scrollIntoView({ block: "nearest", behavior: "smooth" });
      } else el.blur();
    });
  }

  // ------------------------------------------------------------------ the customer screen (task 3)
  /**
   * opts = { customer (للتعديل) , cloud, onSubmit({customer, order}), onCancel,
   *          nameTaken(name) → اسم عميل تاني بنفس الاسم أو null (مفيش عميلين بنفس الاسم) }
   * بيرسم الشاشة جوه host (عنصر فاضي جوه النافذة).
   */
  function mountCustomerForm(host, opts) {
    const c = opts.customer || null;
    const ph = splitPhone(c ? c.phone : "");
    const meas = (c && c.measurements) || {};
    const field = ([k, label]) => `
      <div class="cf-field cf-meas">
        <label for="cf-m-${k}">${label}</label>
        <input type="text" inputmode="decimal" enterkeyhint="next" autocomplete="off" id="cf-m-${k}" data-meas="${k}" data-flow value="${esc(meas[k] || "")}" />
      </div>`;
    host.innerHTML = `
      <form class="cf-form" novalidate>
        <div class="cf-error-summary hidden" role="alert"></div>
        <section class="cf-section">
          <h4 class="cf-section-title"><span class="cf-step">١</span> بيانات العميل <span class="cf-optional">(الاسم بس هو المطلوب)</span></h4>
          <div class="cf-grid cf-grid-2">
            <div class="cf-field">
              <label for="cf-name">اسم العميل <span class="cf-req">*</span></label>
              <input type="text" id="cf-name" maxlength="150" autocomplete="off" enterkeyhint="next" data-flow placeholder="مثلاً: أحمد محمود" value="${esc(c ? c.name : "")}" />
              <div class="cf-err" data-err="name"></div>
            </div>
            <div class="cf-field">
              <label for="cf-phone">رقم الموبايل</label>
              <div class="cf-phone" dir="ltr">
                <input type="text" id="cf-code" class="cf-code" value="${esc(ph.code)}" aria-label="كود الدولة" />
                <input type="tel" id="cf-phone" inputmode="tel" enterkeyhint="next" data-flow placeholder="1001234567" value="${esc(ph.num)}" />
              </div>
              <div class="cf-err" data-err="phone"></div>
            </div>
          </div>
          <div class="cf-field">
            <label for="cf-notes">ملاحظات عن العميل</label>
            <input type="text" id="cf-notes" maxlength="1000" enterkeyhint="next" data-flow placeholder="اختياري" value="${esc(c ? c.notes || "" : "")}" />
          </div>
        </section>

        <section class="cf-section">
          <h4 class="cf-section-title"><span class="cf-step">٢</span> المقاسات</h4>
          <div class="cf-meas-group">
            <h5 class="cf-group-title">الجزء العلوي (الجاكيت)</h5>
            <div class="cf-grid cf-grid-meas">${UPPER.map(field).join("")}</div>
            <div class="cf-field">
              <label for="cf-jacket-notes">ملاحظات الجاكيت</label>
              <textarea id="cf-jacket-notes" data-flow rows="2" maxlength="1000" placeholder="مثلاً: كتف مايل، بطن بارزة...">${esc(c ? c.jacketNotes || "" : "")}</textarea>
            </div>
          </div>
          <div class="cf-meas-group">
            <h5 class="cf-group-title">الجزء السفلي (البنطلون)</h5>
            <div class="cf-grid cf-grid-meas">${LOWER.map(field).join("")}</div>
            <div class="cf-field">
              <label for="cf-trouser-notes">ملاحظات البنطلون</label>
              <textarea id="cf-trouser-notes" data-flow rows="2" maxlength="1000" placeholder="مثلاً: من غير ثنية...">${esc(c ? c.trouserNotes || "" : "")}</textarea>
            </div>
          </div>
        </section>

        ${c ? "" : orderSectionHtml("cf-new", true)}

        <details class="cf-section cf-tailors" ${c && (c.jacketTailor || c.trouserTailor || c.shirtTailor) ? "open" : ""}>
          <summary class="cf-section-title"><span class="cf-step">${c ? "٣" : "٤"}</span> الترزية (اختياري)</summary>
          <div class="cf-grid cf-grid-3">
            <div class="cf-field"><label for="cf-jt">ترزي الجاكيت</label><input type="text" id="cf-jt" maxlength="150" value="${esc(c ? c.jacketTailor || "" : "")}" /></div>
            <div class="cf-field"><label for="cf-tt">ترزي البنطلون</label><input type="text" id="cf-tt" maxlength="150" value="${esc(c ? c.trouserTailor || "" : "")}" /></div>
            <div class="cf-field"><label for="cf-st">ترزي القميص</label><input type="text" id="cf-st" maxlength="150" value="${esc(c ? c.shirtTailor || "" : "")}" /></div>
          </div>
        </details>

        <div class="cf-actions">
          <button type="submit" class="btn btn-gold cf-save">✓ ${c ? "حفظ التعديلات" : "حفظ العميل"}</button>
          <button type="button" class="btn btn-navy-outline cf-cancel">إلغاء</button>
        </div>
      </form>`;
    const form = host.querySelector("form");
    const order = c ? null : wireOrderSection(form, "cf-new", opts.cloud, opts.tailoringProducts);
    if (c && c.deliveryDate && order) form.querySelector(".cf-due").value = c.deliveryDate;
    form.querySelector(".cf-cancel").addEventListener("click", () => opts.onCancel && opts.onCancel());
    wireNextKey(form);
    let saving = false;
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (saving) return;
      let errors = 0;
      const setErr = (k, msg) => {
        form.querySelector(`[data-err="${k}"]`).textContent = msg || "";
        if (msg) errors++;
      };
      const name = form.querySelector("#cf-name").value.trim();
      const phoneNum = form.querySelector("#cf-phone").value.trim();
      const taken = name && typeof opts.nameTaken === "function" ? opts.nameTaken(name) : null;
      setErr("name", !name ? "اكتب اسم العميل" : taken ? `فيه عميل متسجل بالاسم ده: «${taken}». افتحه من القائمة، أو فرّق الاسم (مثلاً زوّد اسم الأب).` : "");
      setErr("phone", phoneNum && !/^[\d\s-]{6,15}$/.test(phoneNum) ? "رقم الموبايل لازم يكون أرقام بس" : "");
      const measurements = {};
      form.querySelectorAll("[data-meas]").forEach((i) => (measurements[i.dataset.meas] = i.value.trim()));
      const o = order ? order.collect(false) : { errors: 0, order: null };
      errors += o.errors;
      errorSummary(form, errors);
      if (errors) return;
      const customer = {
        name,
        phone: combinePhone(form.querySelector("#cf-code").value, phoneNum),
        notes: form.querySelector("#cf-notes").value.trim(),
        measurements,
        jacketNotes: form.querySelector("#cf-jacket-notes").value,
        trouserNotes: form.querySelector("#cf-trouser-notes").value,
        jacketTailor: form.querySelector("#cf-jt").value.trim(),
        trouserTailor: form.querySelector("#cf-tt").value.trim(),
        shirtTailor: form.querySelector("#cf-st").value.trim(),
        deliveryDate: o.order && o.order.dueDate ? o.order.dueDate : c ? c.deliveryDate || "" : "",
      };
      saving = true;
      form.querySelector(".cf-save").disabled = true;
      try {
        await opts.onSubmit({ customer, order: o.order });
      } catch (err) {
        errorSummary(form, 1, (err && err.message) || "حصلت مشكلة في الحفظ");
      } finally {
        saving = false;
        form.querySelector(".cf-save").disabled = false;
      }
    });
    setTimeout(() => form.querySelector("#cf-name").focus(), 50);
    return { refreshFabrics: () => order && order.editor.refreshFabrics() };
  }

  /** "طلب جديد" لعميل موجود: نفس جزء القطع والحساب. */
  function mountOrderForm(host, opts) {
    host.innerHTML = `
      <form class="cf-form" novalidate>
        <div class="cf-error-summary hidden" role="alert"></div>
        <p class="cf-hint cf-legend">طلب جديد للعميل <strong>${esc(opts.customer.name)}</strong>. الخانات اللي عليها <span class="cf-req">*</span> لازم تتملي.</p>
        ${orderSectionHtml("cf-ord").replace('<span class="cf-step">٣</span> ', "")}
        <div class="cf-actions">
          <button type="submit" class="btn btn-gold cf-save">✓ حفظ الطلب</button>
          <button type="button" class="btn btn-navy-outline cf-cancel">إلغاء</button>
        </div>
      </form>`;
    const form = host.querySelector("form");
    const order = wireOrderSection(form, "cf-ord", opts.cloud, opts.tailoringProducts);
    const today = todayIso();
    const sameDayDue = ((opts.customer && opts.customer.transactions) || [])
      .filter((t) => t && t.date === today && t.dueDate && t.status !== "DELIVERED" && t.status !== "CANCELLED")
      .map((t) => t.dueDate)
      .pop();
    const prefillDue = sameDayDue || (opts.customer.deliveryDate && opts.customer.deliveryDate >= today ? opts.customer.deliveryDate : "");
    if (prefillDue) form.querySelector(".cf-due").value = prefillDue;
    form.querySelector(".cf-cancel").addEventListener("click", () => opts.onCancel && opts.onCancel());
    let saving = false;
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (saving) return;
      const o = order.collect(true);
      errorSummary(form, o.errors, !o.order && o.errors === 1 ? "ضيف قطعة واحدة على الأقل" : null);
      if (o.errors || !o.order) return;
      saving = true;
      form.querySelector(".cf-save").disabled = true;
      try {
        await opts.onSubmit({ order: o.order });
      } catch (err) {
        errorSummary(form, 1, (err && err.message) || "حصلت مشكلة في الحفظ");
      } finally {
        saving = false;
        form.querySelector(".cf-save").disabled = false;
      }
    });
    return { refreshFabrics: () => order.editor.refreshFabrics() };
  }

  /** ملخص نصي قصير لقطع العملية (مثلاً: «بدلة (×3) + بنطلون»). */
  function summarizeOrderItems(items) {
    const counts = new Map();
    for (const it of items || []) {
      const name = String(it.itemType || it.item || "أخرى").trim() || "أخرى";
      counts.set(name, (counts.get(name) || 0) + 1);
    }
    const parts = [];
    for (const [name, n] of counts.entries()) {
      parts.push(n > 1 ? `${name} (×${n})` : name);
    }
    return (parts.join(" + ") || "طلب تفصيل").slice(0, 60);
  }

  /**
   * العملية كلها → معاملة واحدة بس بتفاصيل القطع جواها.
   * العربون بيتسجل على إجمالي العملية كاملة، مش على قطعة واحدة.
   */
  function orderToTransaction(order, visitId) {
    const items = (order.items || []).map((it) => ({
      itemType: it.itemType || "أخرى",
      fabricSource: it.fabricSource === "CUSTOMER" ? "CUSTOMER" : "STORE",
      fabricId: it.fabricId || null,
      fabricName: it.fabricName || "",
      meters: it.meters === "" || it.meters == null ? "" : String(it.meters),
      price: Number(it.price || 0),
      tailorFee: Number(it.tailorFee || 0),
      notes: it.notes || "",
    }));
    const total = Math.round(items.reduce((a, it) => a + it.price, 0) * 100) / 100;
    const tailorFee = Math.round(items.reduce((a, it) => a + it.tailorFee, 0) * 100) / 100;
    const paid = Math.round(Number(order.deposit || 0) * 100) / 100;
    const fabricNames = [...new Set(items.map((it) => it.fabricName).filter(Boolean))].join("، ");
    let sumMeters = 0;
    let hasMeters = false;
    for (const it of items) {
      const m = num(it.meters);
      if (m > 0) {
        sumMeters += m;
        hasMeters = true;
      }
    }
    const first = items[0] || {};
    return {
      date: order.orderDate || todayIso(),
      dueDate: order.dueDate || "",
      item: summarizeOrderItems(items),
      fabric: fabricNames,
      meters: hasMeters ? String(Math.round(sumMeters * 100) / 100) : "",
      total,
      paid,
      note: order.notes || (items.length === 1 ? first.notes || "" : ""),
      visitId,
      fabricId: items.length === 1 ? first.fabricId || null : null,
      fabricSource: items.length === 1 ? first.fabricSource : undefined,
      tailorFee,
      items,
    };
  }

  /**
   * القطع → معاملات التطبيق (للتوافق مع الكود القديم فقط؛ الجديد يستخدم orderToTransaction).
   */
  function itemsToTransactions(order, visitId) {
    return [orderToTransaction(order, visitId)];
  }

  global.AlMostafaForms = {
    mountCustomerForm,
    mountOrderForm,
    orderToTransaction,
    itemsToTransactions,
    summarizeOrderItems,
    addDaysIso,
    splitPhone,
    combinePhone,
    ITEM_TYPES,
    UPPER,
    LOWER,
  };
})(typeof window !== "undefined" ? window : globalThis);
