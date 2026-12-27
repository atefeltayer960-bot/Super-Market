"use strict";

const STORAGE_KEY = "supermarket-system-v1";
const $ = (id) => document.getElementById(id);
const money = (n) => `${Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: 2 })} ج.م`;
const uid = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
const nowIso = () => new Date().toISOString();
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmtDate = (iso) => new Date(iso).toLocaleString("ar-EG-u-nu-latn", { dateStyle: "medium", timeStyle: "short" });
const isToday = (iso) => new Date(iso).toDateString() === new Date().toDateString();

function emptyState() {
  return { version: 1, suppliers: [], customers: [], cashEntries: [], ledger: [], products: [], movements: [] };
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return emptyState();
    const parsed = JSON.parse(raw);
    return { ...emptyState(), ...parsed };
  } catch {
    return emptyState();
  }
}

let state = loadState();
let amountAction = null;
let scanStream = null;
let scanTimer = null;

function save() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  render();
}

function toast(message) {
  const el = $("toast");
  el.textContent = message;
  el.classList.add("show");
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => el.classList.remove("show"), 2800);
}

function addCash(type, amount, note) {
  state.cashEntries.unshift({ id: uid(), type, amount: Number(amount), note: note || "", date: nowIso() });
}

function addLedger(entityType, entity, type, amount, note) {
  state.ledger.unshift({
    id: uid(), entityType, entityId: entity.id, entityName: entity.name,
    type, amount: Number(amount), balanceAfter: Number(entity.balance || 0),
    note: note || "", date: nowIso()
  });
}

function cashBalance() {
  return state.cashEntries.reduce((sum, e) => sum + (e.type === "in" ? Number(e.amount) : -Number(e.amount)), 0);
}

function render() {
  const supplierTotal = state.suppliers.reduce((s, x) => s + Number(x.balance || 0), 0);
  const customerTotal = state.customers.reduce((s, x) => s + Number(x.balance || 0), 0);
  const todayIn = state.cashEntries.filter((e) => e.type === "in" && isToday(e.date)).reduce((s, e) => s + Number(e.amount), 0);
  const todayOut = state.cashEntries.filter((e) => e.type === "out" && isToday(e.date)).reduce((s, e) => s + Number(e.amount), 0);
  const stockValue = state.products.reduce((s, p) => s + Number(p.buy || 0) * Number(p.qty || 0), 0);

  $("dashSuppliers").textContent = money(supplierTotal);
  $("dashCustomers").textContent = money(customerTotal);
  $("dashCash").textContent = money(cashBalance());
  $("dashTodayIn").textContent = money(todayIn);
  $("dashTodayOut").textContent = money(todayOut);
  $("dashStock").textContent = money(stockValue);
  const net = cashBalance() + Number(customerTotal) - Number(supplierTotal);
  $("dashNet").textContent = money(net);
  $("dashNetStock").textContent = `ولو حسبنا البضاعة اللي في المحل: ${money(net + Number(stockValue))}`;

  renderRecent();
  renderSuppliers();
  renderCustomers();
  renderCash();
  renderProducts();
  renderMovements();
  updateNetStatus();
}

function renderRecent() {
  const items = [
    ...state.ledger.slice(0, 8).map((e) => ({ date: e.date, text: `${e.entityName}: ${ledgerLabel(e.type)} ${money(e.amount)}` })),
    ...state.cashEntries.slice(0, 8).map((e) => ({ date: e.date, text: `الخزنة ${e.type === "in" ? "داخل" : "طالع"}: ${money(e.amount)}${e.note ? ` — ${e.note}` : ""}` }))
  ].sort((a, b) => new Date(b.date) - new Date(a.date)).slice(0, 10);

  $("recentActivity").className = items.length ? "list" : "list empty";
  $("recentActivity").innerHTML = items.length
    ? items.map((i) => `<div class="row"><div>${esc(i.text)}</div><div class="meta">${fmtDate(i.date)}</div></div>`).join("")
    : "لسه مفيش حركات. ابدأ بإضافة مورد أو عميل.";
}

function ledgerLabel(type) {
  return {
    opening: "رصيد افتتاحي",
    supplier_increase: "مستحق جديد للمورد",
    supplier_payment: "دفع للمورد",
    customer_debt: "مديونية جديدة",
    customer_repayment: "سداد مديونية"
  }[type] || type;
}

function entityRow(entity, kind) {
  const isSupplier = kind === "supplier";
  const balanceText = isSupplier ? `علينا له: ${money(entity.balance)}` : `عليه: ${money(entity.balance)}`;
  return `<article class="row">
    <div class="row-head"><h3>${esc(entity.name)}</h3><span class="amount">${esc(balanceText)}</span></div>
    <div class="meta">${entity.phone ? `التليفون: ${esc(entity.phone)}` : "مفيش رقم تليفون"}</div>
    <div class="actions">
      ${isSupplier
        ? `<button class="btn small primary" data-action="supplier-payment" data-id="${entity.id}">دفع للمورد</button>
           <button class="btn small" data-action="supplier-increase" data-id="${entity.id}">إضافة مستحق</button>`
        : `<button class="btn small primary" data-action="customer-repayment" data-id="${entity.id}">سداد</button>
           <button class="btn small" data-action="customer-debt" data-id="${entity.id}">مديونية جديدة</button>`}
      <button class="btn small" data-action="${kind}-statement" data-id="${entity.id}">كشف حساب</button>
      <button class="btn small ghost" data-action="${kind}-edit" data-id="${entity.id}">تعديل</button>
      <button class="btn small danger-btn" data-action="${kind}-delete" data-id="${entity.id}">حذف</button>
    </div>
  </article>`;
}

function renderSuppliers() {
  const q = $("supplierSearch").value.trim().toLowerCase();
  const rows = state.suppliers.filter((s) => `${s.name} ${s.phone}`.toLowerCase().includes(q));
  $("supplierList").innerHTML = rows.length ? rows.map((s) => entityRow(s, "supplier")).join("") : `<div class="muted">مفيش موردين لسه.</div>`;
}

function renderCustomers() {
  const q = $("customerSearch").value.trim().toLowerCase();
  const rows = state.customers.filter((c) => `${c.name} ${c.phone}`.toLowerCase().includes(q));
  $("customerList").innerHTML = rows.length ? rows.map((c) => entityRow(c, "customer")).join("") : `<div class="muted">مفيش عملاء لسه.</div>`;
}

function renderCash() {
  $("cashList").innerHTML = state.cashEntries.length
    ? state.cashEntries.slice(0, 100).map((e) => `<article class="row">
        <div class="row-head"><h3>${e.type === "in" ? "داخل" : "طالع"}</h3>
        <span class="amount ${e.type === "in" ? "pos" : "neg"}">${e.type === "in" ? "+" : "-"} ${money(e.amount)}</span></div>
        <div class="meta">${esc(e.note || "من غير ملحوظة")}<br>${fmtDate(e.date)}</div>
        <div class="actions"><button class="btn small danger-btn" data-action="cash-delete" data-id="${e.id}">حذف الحركة</button></div>
      </article>`).join("")
    : `<div class="muted">مفيش حركات خزنة لسه.</div>`;
}

function renderProducts() {
  const q = $("productSearch").value.trim().toLowerCase();
  const rows = state.products.filter((p) => `${p.name} ${p.barcode}`.toLowerCase().includes(q));
  $("productList").innerHTML = rows.length ? rows.map((p) => `<article class="row">
    <div class="row-head"><h3>${esc(p.name)}</h3><span class="amount">${Number(p.qty || 0)} قطعة</span></div>
    <div class="meta">الباركود: ${esc(p.barcode || "—")}<br>شراء: ${money(p.buy)} — بيع: ${money(p.sell)}</div>
    <div class="actions">
      <button class="btn small" data-action="stock-in" data-id="${p.id}">دخول مخزون</button>
      <button class="btn small" data-action="stock-out" data-id="${p.id}">خروج مخزون</button>
      <button class="btn small ghost" data-action="product-edit" data-id="${p.id}">تعديل</button>
      <button class="btn small danger-btn" data-action="product-delete" data-id="${p.id}">حذف</button>
    </div>
  </article>`).join("") : `<div class="muted">مفيش منتجات لسه. القسم ده اختياري لحد ما تبدأ تدخّل منتجات.</div>`;
}

function renderMovements() {
  $("movementList").innerHTML = state.movements.length
    ? state.movements.slice(0, 100).map((m) => `<article class="row">
        <div class="row-head"><h3>${esc(m.productName)}</h3><span class="amount ${m.type === "in" ? "pos" : "neg"}">${m.type === "in" ? "+" : "-"} ${Number(m.qty)} قطعة</span></div>
        <div class="meta">${m.type === "in" ? "داخل مخزون" : "طالع من المخزون"}${m.note ? ` — ${esc(m.note)}` : ""}<br>${fmtDate(m.date)}</div>
      </article>`).join("")
    : `<div class="muted">مفيش حركات مخزون لسه.</div>`;
}

function showStatement(kind, id) {
  const entity = (kind === "supplier" ? state.suppliers : state.customers).find((x) => x.id === id);
  if (!entity) return;
  const panel = $(kind === "supplier" ? "supplierStatementPanel" : "customerStatementPanel");
  const title = $(kind === "supplier" ? "supplierStatementTitle" : "customerStatementTitle");
  const box = $(kind === "supplier" ? "supplierStatement" : "customerStatement");
  const rows = state.ledger.filter((e) => e.entityType === kind && e.entityId === id);
  title.textContent = `كشف حساب: ${entity.name} — الرصيد الحالي ${money(entity.balance)}`;
  box.innerHTML = rows.length ? rows.map((e) => `<article class="row">
      <div class="row-head"><h3>${esc(ledgerLabel(e.type))}</h3><span class="amount">${money(e.amount)}</span></div>
      <div class="meta">الرصيد بعد الحركة: ${money(e.balanceAfter)}${e.note ? `<br>${esc(e.note)}` : ""}<br>${fmtDate(e.date)}</div>
    </article>`).join("") : `<div class="muted">مفيش حركات مسجلة لسه.</div>`;
  panel.hidden = false;
  panel.scrollIntoView({ behavior: "smooth", block: "start" });
}

function openAmountDialog(title, action, cashDefault = true) {
  amountAction = action;
  $("amountTitle").textContent = title;
  $("amountValue").value = "";
  $("amountNote").value = "";
  $("amountCash").checked = cashDefault;
  $("amountCash").closest("label").style.display = cashDefault === null ? "none" : "";
  $("amountDialog").showModal();
  setTimeout(() => $("amountValue").focus(), 50);
}

function handleEntityAmount(kind, id, mode) {
  const entity = (kind === "supplier" ? state.suppliers : state.customers).find((x) => x.id === id);
  if (!entity) return;
  const titles = {
    "supplier-payment": `دفع للمورد: ${entity.name}`,
    "supplier-increase": `إضافة مستحق للمورد: ${entity.name}`,
    "customer-repayment": `سداد من العميل: ${entity.name}`,
    "customer-debt": `مديونية جديدة على: ${entity.name}`
  };
  const cashDefault = mode === "supplier-payment" || mode === "customer-repayment" ? true : null;
  openAmountDialog(titles[mode], (amount, note, withCash) => {
    if (mode === "supplier-payment") {
      entity.balance = Number(entity.balance || 0) - amount;
      addLedger("supplier", entity, "supplier_payment", amount, note);
      if (withCash) addCash("out", amount, `دفع للمورد ${entity.name}${note ? ` — ${note}` : ""}`);
    } else if (mode === "supplier-increase") {
      entity.balance = Number(entity.balance || 0) + amount;
      addLedger("supplier", entity, "supplier_increase", amount, note);
    } else if (mode === "customer-repayment") {
      entity.balance = Number(entity.balance || 0) - amount;
      addLedger("customer", entity, "customer_repayment", amount, note);
      if (withCash) addCash("in", amount, `سداد مديونية ${entity.name}${note ? ` — ${note}` : ""}`);
    } else {
      entity.balance = Number(entity.balance || 0) + amount;
      addLedger("customer", entity, "customer_debt", amount, note);
    }
    save();
    toast("اتسجلت الحركة");
  }, cashDefault);
}

function resetSupplierForm() {
  $("supplierForm").reset(); $("supplierId").value = ""; $("supplierBalance").value = 0;
  $("supplierFormTitle").textContent = "إضافة مورد";
}
function resetCustomerForm() {
  $("customerForm").reset(); $("customerId").value = ""; $("customerBalance").value = 0;
  $("customerFormTitle").textContent = "إضافة عميل";
}
function resetProductForm() {
  $("productForm").reset(); $("productId").value = "";
  $("productBuy").value = 0; $("productSell").value = 0; $("productQty").value = 0;
  $("productFormTitle").textContent = "إضافة منتج";
}

$("supplierForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const id = $("supplierId").value;
  const data = { name: $("supplierName").value.trim(), phone: $("supplierPhone").value.trim(), balance: Number($("supplierBalance").value || 0) };
  if (!data.name) return;
  if (id) {
    const supplier = state.suppliers.find((s) => s.id === id);
    if (supplier) {
      const oldBalance = Number(supplier.balance || 0);
      Object.assign(supplier, data);
      if (oldBalance !== data.balance) addLedger("supplier", supplier, "opening", Math.abs(data.balance - oldBalance), "تعديل رصيد يدوي");
    }
    toast("اتعدّل المورد");
  } else {
    const supplier = { id: uid(), ...data, createdAt: nowIso() };
    state.suppliers.unshift(supplier);
    if (supplier.balance) addLedger("supplier", supplier, "opening", supplier.balance, "رصيد عند الإضافة");
    toast("اتضاف المورد");
  }
  resetSupplierForm(); save();
});

$("customerForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const id = $("customerId").value;
  const data = { name: $("customerName").value.trim(), phone: $("customerPhone").value.trim(), balance: Number($("customerBalance").value || 0) };
  if (!data.name) return;
  if (id) {
    const customer = state.customers.find((c) => c.id === id);
    if (customer) {
      const oldBalance = Number(customer.balance || 0);
      Object.assign(customer, data);
      if (oldBalance !== data.balance) addLedger("customer", customer, "opening", Math.abs(data.balance - oldBalance), "تعديل رصيد يدوي");
    }
    toast("اتعدّل العميل");
  } else {
    const customer = { id: uid(), ...data, createdAt: nowIso() };
    state.customers.unshift(customer);
    if (customer.balance) addLedger("customer", customer, "opening", customer.balance, "مديونية عند الإضافة");
    toast("اتضاف العميل");
  }
  resetCustomerForm(); save();
});

$("productForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const id = $("productId").value;
  const data = {
    name: $("productName").value.trim(), barcode: $("productBarcode").value.trim(),
    buy: Number($("productBuy").value || 0), sell: Number($("productSell").value || 0),
    qty: Number($("productQty").value || 0)
  };
  if (!data.name) return;
  if (id) {
    const product = state.products.find((p) => p.id === id);
    if (product) Object.assign(product, data);
    toast("اتعدّل المنتج");
  } else {
    state.products.unshift({ id: uid(), ...data, createdAt: nowIso() });
    toast("اتضاف المنتج");
  }
  resetProductForm(); save();
});

$("cashForm").addEventListener("submit", (event) => {
  event.preventDefault();
  addCash($("cashType").value, Number($("cashAmount").value), $("cashNote").value.trim());
  event.target.reset();
  save(); toast("اتسجلت حركة الخزنة");
});

$("amountForm").addEventListener("submit", (event) => {
  const submitter = event.submitter;
  if (!submitter || submitter.value !== "ok") return;
  const amount = Number($("amountValue").value);
  if (!(amount > 0) || !amountAction) return;
  const action = amountAction;
  amountAction = null;
  action(amount, $("amountNote").value.trim(), $("amountCash").checked);
});

document.addEventListener("click", (event) => {
  const button = event.target.closest("[data-action]");
  if (!button) return;
  const { action, id } = button.dataset;

  if (["supplier-payment", "supplier-increase"].includes(action)) handleEntityAmount("supplier", id, action);
  else if (["customer-repayment", "customer-debt"].includes(action)) handleEntityAmount("customer", id, action);
  else if (action === "supplier-statement") showStatement("supplier", id);
  else if (action === "customer-statement") showStatement("customer", id);
  else if (action === "supplier-edit") {
    const s = state.suppliers.find((x) => x.id === id); if (!s) return;
    $("supplierId").value = s.id; $("supplierName").value = s.name; $("supplierPhone").value = s.phone || "";
    $("supplierBalance").value = s.balance || 0; $("supplierFormTitle").textContent = `تعديل مورد: ${s.name}`;
    window.scrollTo({ top: 0, behavior: "smooth" });
  } else if (action === "customer-edit") {
    const c = state.customers.find((x) => x.id === id); if (!c) return;
    $("customerId").value = c.id; $("customerName").value = c.name; $("customerPhone").value = c.phone || "";
    $("customerBalance").value = c.balance || 0; $("customerFormTitle").textContent = `تعديل عميل: ${c.name}`;
    window.scrollTo({ top: 0, behavior: "smooth" });
  } else if (action === "product-edit") {
    const p = state.products.find((x) => x.id === id); if (!p) return;
    $("productId").value = p.id; $("productName").value = p.name; $("productBarcode").value = p.barcode || "";
    $("productBuy").value = p.buy || 0; $("productSell").value = p.sell || 0; $("productQty").value = p.qty || 0;
    $("productFormTitle").textContent = `تعديل منتج: ${p.name}`;
    window.scrollTo({ top: 0, behavior: "smooth" });
  } else if (action === "supplier-delete" || action === "customer-delete" || action === "product-delete") {
    if (!confirm("متأكد إنك عايز تحذف؟ الحركات القديمة هتفضل في السجلات.")) return;
    if (action === "supplier-delete") state.suppliers = state.suppliers.filter((x) => x.id !== id);
    if (action === "customer-delete") state.customers = state.customers.filter((x) => x.id !== id);
    if (action === "product-delete") state.products = state.products.filter((x) => x.id !== id);
    save(); toast("اتحذف");
  } else if (action === "cash-delete") {
    if (!confirm("متأكد إنك عايز تحذف حركة الخزنة دي؟")) return;
    state.cashEntries = state.cashEntries.filter((x) => x.id !== id);
    save(); toast("اتحذفت الحركة");
  } else if (action === "stock-in" || action === "stock-out") {
    const product = state.products.find((p) => p.id === id); if (!product) return;
    openAmountDialog(`${action === "stock-in" ? "دخول" : "خروج"} مخزون: ${product.name} (الكمية)`, (qty, note) => {
      const wholeQty = Math.round(qty);
      if (action === "stock-out" && wholeQty > Number(product.qty || 0) && !confirm("الكمية أكبر من الموجود. تكمل برضه؟")) return;
      product.qty = Number(product.qty || 0) + (action === "stock-in" ? wholeQty : -wholeQty);
      state.movements.unshift({ id: uid(), productId: product.id, productName: product.name, type: action === "stock-in" ? "in" : "out", qty: wholeQty, note, date: nowIso() });
      save(); toast("اتسجلت حركة المخزون");
    }, null);
  }
});

$("supplierCancel").addEventListener("click", resetSupplierForm);
$("customerCancel").addEventListener("click", resetCustomerForm);
$("productCancel").addEventListener("click", resetProductForm);
$("supplierSearch").addEventListener("input", renderSuppliers);
$("customerSearch").addEventListener("input", renderCustomers);
$("productSearch").addEventListener("input", renderProducts);

document.querySelectorAll(".bottom-nav button").forEach((button) => {
  button.addEventListener("click", () => {
    document.querySelectorAll(".bottom-nav button").forEach((b) => b.classList.toggle("active", b === button));
    document.querySelectorAll(".tab").forEach((tab) => tab.classList.toggle("active", tab.id === `tab-${button.dataset.tab}`));
    window.scrollTo({ top: 0, behavior: "smooth" });
  });
});

function findProduct(query) {
  const q = query.trim().toLowerCase();
  return state.products.find((p) => String(p.barcode || "").toLowerCase() === q)
    || state.products.find((p) => p.name.toLowerCase() === q)
    || state.products.find((p) => p.name.toLowerCase().includes(q) || String(p.barcode || "").includes(q));
}

$("cashierForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const query = $("cashierQuery").value.trim();
  const qty = Math.max(1, Math.round(Number($("cashierQty").value || 1)));
  const action = $("cashierAction").value;
  let product = findProduct(query);

  if (!product) {
    const looksLikeBarcode = /^\d{6,}$/.test(query);
    const name = prompt(looksLikeBarcode ? "المنتج ده مش متسجل. اكتب اسم المنتج:" : "المنتج ده مش متسجل. تأكد من الاسم أو اكتبه صح:", looksLikeBarcode ? "" : query);
    if (!name) return;
    const sell = Number(prompt("سعر البيع كام؟", "0") || 0);
    const buy = Number(prompt("سعر الشراء كام؟", "0") || 0);
    product = { id: uid(), name: name.trim(), barcode: looksLikeBarcode ? query : "", buy, sell, qty: 0, createdAt: nowIso() };
    state.products.unshift(product);
  }

  if (action === "sell" && qty > Number(product.qty || 0) && !confirm("الكمية أكبر من الموجود في المخزون. تكمل البيع برضه؟")) return;

  product.qty = Number(product.qty || 0) + (action === "receive" ? qty : -qty);
  state.movements.unshift({
    id: uid(), productId: product.id, productName: product.name,
    type: action === "receive" ? "in" : "out", qty,
    note: action === "receive" ? "استلام من الكاشير" : "بيع من الكاشير", date: nowIso()
  });

  let total = 0;
  if (action === "sell") {
    total = Number(product.sell || 0) * qty;
    if (total > 0) addCash("in", total, `بيع ${product.name} × ${qty}`);
  }

  save();
  $("cashierResult").textContent = action === "sell"
    ? `اتسجل بيع ${product.name} × ${qty} = ${money(total)}. المخزون دلوقتي ${product.qty} قطعة.`
    : `اتسجل استلام ${product.name} × ${qty}. المخزون دلوقتي ${product.qty} قطعة.`;
  $("cashierQuery").value = "";
  $("cashierQty").value = 1;
  $("cashierQuery").focus();
});

async function startScan() {
  const status = $("scanStatus");
  if (!("BarcodeDetector" in window)) {
    status.textContent = "مسح الباركود بالكاميرا مش متاح في المتصفح ده. اكتب الباركود أو اسم المنتج يدوي تحت.";
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    status.textContent = "الكاميرا مش متاحة هنا. جرّب من Safari على الآيفون وعلى رابط HTTPS، أو اكتب يدوي.";
    return;
  }
  try {
    const detector = new BarcodeDetector({ formats: ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "code_39", "qr_code"] });
    scanStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
    const video = $("scanVideo");
    video.srcObject = scanStream;
    video.hidden = false;
    await video.play();
    $("startScanBtn").disabled = true;
    $("stopScanBtn").disabled = false;
    status.textContent = "وجّه الكاميرا على الباركود…";

    const scanOnce = async () => {
      if (!scanStream) return;
      try {
        const codes = await detector.detect(video);
        if (codes.length) {
          const code = codes[0].rawValue || "";
          if (code) {
            $("cashierQuery").value = code;
            status.textContent = `اتمسح الباركود: ${code}. راجع الكمية ودوس تنفيذ العملية.`;
            if (navigator.vibrate) navigator.vibrate(80);
            stopScan();
            $("cashierQty").focus();
            return;
          }
        }
      } catch {
        // Keep trying while the camera is open.
      }
      scanTimer = setTimeout(scanOnce, 350);
    };
    scanOnce();
  } catch (error) {
    status.textContent = "معرفناش نشغّل الكاميرا. اسمح بإذن الكاميرا للمتصفح، أو اكتب الباركود يدوي.";
  }
}

function stopScan() {
  clearTimeout(scanTimer);
  scanTimer = null;
  if (scanStream) scanStream.getTracks().forEach((track) => track.stop());
  scanStream = null;
  $("scanVideo").hidden = true;
  $("scanVideo").srcObject = null;
  $("startScanBtn").disabled = false;
  $("stopScanBtn").disabled = true;
}

$("startScanBtn").addEventListener("click", startScan);
$("stopScanBtn").addEventListener("click", () => { stopScan(); $("scanStatus").textContent = "الكاميرا وقفت."; });

$("exportBtn").addEventListener("click", async () => {
  const json = JSON.stringify({ exportedAt: nowIso(), app: "supermarket-system", data: state }, null, 2);
  const name = `supermarket-backup-${new Date().toISOString().slice(0, 10)}.json`;
  const file = new File([json], name, { type: "application/json" });
  // على الآيفون: نافذة المشاركة تسمح بالحفظ في "الملفات" أو الإرسال
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      toast("النسخة الاحتياطية جاهزة");
      return;
    } catch (error) {
      if (error.name === "AbortError") return;
    }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  toast("نزلت النسخة الاحتياطية");
});

$("importFile").addEventListener("change", async (event) => {
  const file = event.target.files[0];
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text());
    const data = parsed.data || parsed;
    if (!data || !Array.isArray(data.suppliers) || !Array.isArray(data.customers)) throw new Error("bad backup");
    if (!confirm("الاستيراد هيستبدل البيانات الحالية على الجهاز ده. تكمل؟")) return;
    state = { ...emptyState(), ...data };
    save();
    toast("اتستوردت النسخة الاحتياطية");
  } catch {
    alert("الملف ده مش نسخة احتياطية صحيحة من السيستم.");
  } finally {
    event.target.value = "";
  }
});

$("clearBtn").addEventListener("click", () => {
  if (!confirm("متأكد؟ ده هيمسح كل الموردين والعملاء والخزنة والمنتجات من الجهاز ده.")) return;
  if (!confirm("تأكيد أخير: المسح نهائي لو معندكش نسخة احتياطية.")) return;
  state = emptyState();
  save();
  toast("اتمسحت كل البيانات");
});

$("demoBtn").addEventListener("click", () => {
  if ((state.suppliers.length || state.customers.length || state.products.length) && !confirm("فيه بيانات موجودة. تحميل التجريبي هيضيف فوقها. تكمل؟")) return;
  const supplier = { id: uid(), name: "مورد تجريبي", phone: "01000000000", balance: 5000, createdAt: nowIso() };
  const customer = { id: uid(), name: "عميل تجريبي", phone: "01100000000", balance: 350, createdAt: nowIso() };
  state.suppliers.unshift(supplier);
  state.customers.unshift(customer);
  addLedger("supplier", supplier, "opening", 5000, "بيانات تجريبية");
  addLedger("customer", customer, "opening", 350, "بيانات تجريبية");
  state.products.unshift({ id: uid(), name: "سكر 1 كيلو (تجريبي)", barcode: "6221001000017", buy: 32, sell: 38, qty: 24, createdAt: nowIso() });
  addCash("in", 1000, "رصيد خزنة تجريبي");
  save();
  toast("اتحملت بيانات تجريبية");
});

function updateNetStatus() {
  $("netStatus").textContent = navigator.onLine ? "متصل" : "أوفلاين";
}
window.addEventListener("online", updateNetStatus);
window.addEventListener("offline", updateNetStatus);

if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("service-worker.js").catch(() => {
      // Offline caching is best-effort; the app still works online without it.
    });
  });
}

render();

// اطلب من المتصفح يحتفظ بالبيانات ومايمسحهاش لتوفير المساحة
navigator.storage?.persist?.().catch(() => {});

// يقبل الأرقام العربي والإنجليزي ويحوّلها لأرقام إنجليزي
document.addEventListener("input", (event) => {
  const el = event.target;
  if (!el.matches?.("input[data-num]")) return;
  const clean = el.value
    .replace(/[٠-٩]/g, (d) => "٠١٢٣٤٥٦٧٨٩".indexOf(d))
    .replace(/[۰-۹]/g, (d) => "۰۱۲۳۴۵۶۷۸۹".indexOf(d))
    .replace(/[٫,،]/g, ".")
    .replace(/[^0-9.]/g, "")
    .replace(/(\..*)\./g, "$1");
  if (clean !== el.value) el.value = clean;
}, true);
