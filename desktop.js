let cart = [];
const form = $("cashierForm");
form.insertAdjacentHTML("afterend", '<div id="cartBox"></div>');
document.querySelector("#tab-dashboard .cards").insertAdjacentHTML("beforeend",
  '<article class="card ok"><span>ربح البيع النهارده</span><strong id="profitDay"></strong></article><article class="card ok"><span>ربح البيع الشهر ده (قبل المصاريف)</span><strong id="profitMonth"></strong></article>');

function drawProfit() {
  const now = new Date();
  const sum = (match) => state.movements
    .filter((m) => m.profit !== undefined && match(new Date(m.date)))
    .reduce((s, m) => s + m.profit, 0);
  $("profitDay").textContent = money(sum((d) => d.toDateString() === now.toDateString()));
  $("profitMonth").textContent = money(sum((d) => d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear()));
}
const baseRender = render;
render = function () { baseRender(); drawProfit(); };
drawProfit();

const cartTotal = () => cart.reduce((s, l) => s + Number(l.product.sell || 0) * l.qty, 0);
function drawCart() {
  $("cartBox").innerHTML = !cart.length ? '<p class="muted">الفاتورة فاضية. اضرب أول باركود.</p>' :
    '<table class="bill"><tr><th>المنتج</th><th>العدد</th><th>السعر</th><th>الإجمالي</th><th></th></tr>' +
    cart.map((l, i) => `<tr><td>${esc(l.product.name)}</td><td>${l.qty}</td><td>${money(l.product.sell)}</td><td>${money(l.product.sell * l.qty)}</td><td><button type="button" class="btn" data-del="${i}">حذف</button></td></tr>`).join("") +
    `</table><h2>الإجمالي: ${money(cartTotal())}</h2><button type="button" class="btn primary" id="payBtn">خلّص الفاتورة (Enter)</button>`;
}

function pay() {
  if (!cart.length) return;
  const short = cart.filter((l) => l.qty > Number(l.product.qty || 0));
  if (short.length && !confirm(`الكمية في المخزون أقل من المطلوب: ${short.map((l) => l.product.name).join("، ")}. تكمل؟`)) return;
  const total = cartTotal();
  for (const { product, qty } of cart) {
    product.qty = Number(product.qty || 0) - qty;
    state.movements.unshift({ id: uid(), productId: product.id, productName: product.name, type: "out", qty,
      profit: (Number(product.sell || 0) - Number(product.buy || 0)) * qty, note: "بيع من الكاشير", date: nowIso() });
  }
  if (total > 0) addCash("in", total, `فاتورة بيع (${cart.length} صنف)`);
  cart = [];
  save();
  render();
  drawCart();
  $("cashierResult").textContent = `اتسجلت الفاتورة: ${money(total)}`;
  $("cashierQuery").focus();
}

// البيع يتجمع في فاتورة، والاستلام يفضل زي ما هو
document.addEventListener("submit", (event) => {
  if (event.target !== form || $("cashierAction").value !== "sell") return;
  event.preventDefault();
  event.stopPropagation();
  const query = $("cashierQuery").value.trim();
  const qty = Math.max(1, Math.round(Number($("cashierQty").value || 1)));
  const product = findProduct(query);
  if (!product) {
    $("cashierResult").textContent = `"${query}" مش متسجل. ضيفه من صفحة المنتجات الأول.`;
    $("cashierQuery").select();
    return;
  }
  const line = cart.find((l) => l.product.id === product.id);
  if (line) line.qty += qty; else cart.push({ product, qty });
  $("cashierQuery").value = "";
  $("cashierQty").value = 1;
  $("cashierResult").textContent = "";
  drawCart();
}, true);

$("cashierQuery").required = false;
$("cashierQuery").addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || e.target.value.trim()) return;
  e.preventDefault();
  if ($("cashierAction").value === "sell") pay();
});
$("cartBox").addEventListener("click", (e) => {
  if (e.target.id === "payBtn") pay();
  if (e.target.dataset.del !== undefined) { cart.splice(Number(e.target.dataset.del), 1); drawCart(); }
});
// صفحة المنتجات: إضافة سريعة بالقارئ
$("productForm").insertAdjacentHTML("beforeend", '<p id="productHint" class="result" role="status"></p>');
let autoFilled = false;
function lookupBarcode() {
  const code = $("productBarcode").value.trim();
  const p = code && state.products.find((x) => x.barcode === code);
  if (p) {
    $("productId").value = p.id;
    $("productName").value = p.name;
    $("productBuy").value = p.buy;
    $("productSell").value = p.sell;
    $("productQty").value = p.qty;
    autoFilled = true;
    $("productHint").textContent = `المنتج متسجل: ${p.name}. عدّل ودوس حفظ.`;
  } else if (autoFilled) {
    $("productForm").reset();
    $("productId").value = "";
    $("productBarcode").value = code;
    autoFilled = false;
    $("productHint").textContent = "";
  }
}
$("productBarcode").addEventListener("change", lookupBarcode);
$("productBarcode").addEventListener("keydown", (e) => {
  if (e.key !== "Enter") return;
  e.preventDefault();
  lookupBarcode();
  $("productName").focus();
});
$("productForm").addEventListener("submit", () => setTimeout(() => {
  autoFilled = false;
  $("productHint").textContent = `اتحفظ. عندك ${state.products.length} منتج.`;
  $("productBarcode").focus();
}, 0));
document.querySelector('[data-tab="cashier"]').addEventListener("click", () => setTimeout(() => $("cashierQuery").focus(), 50));
drawCart();
