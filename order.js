// モバイルオーダー（お客様側）。QRカードから開いたとき（?c=...）だけ index.html が読み込む。
(function () {
  var MENU = window.KOFUNE_MENU, h = MENU.h, CARD = MENU.card, MAX_QTY = 20, MAX_ITEMS = 30;
  var KEY = "kofune-order-" + CARD;
  var TXT = {
    ja: { add: "追加", guest: "お客様番号", list: "注文リスト", hist: "注文履歴", empty: "まだ何も入っていません。メニューの「追加」から選んでください。", none: "まだ注文はありません。",
      total: "合計", send: "この内容で注文する", sending: "送信しています…", resend: "もう一度送信する", done: "ご注文を受け付けました", pending: "準備中", served: "提供済", cancelled: "キャンセル",
      cancelNote: "変更・キャンセルはスタッフにお声がけください。", close: "閉じる", less: "減らす", more: "増やす", conn: "接続しています…",
      net: "送信を確認できませんでした。「もう一度送信する」を押してください。二重に注文されることはありません。", offline: "通信できません。電波の良い場所でお試しください。",
      changed: "価格または在庫が変わったため、注文リストを更新しました。内容を確かめて、もう一度注文してください。", limit: "これ以上はこの画面から注文できません。スタッフにお声がけください。", bad: "注文できませんでした。スタッフにお声がけください。",
      closedT: "お会計が済みました", closedB: "ご来店ありがとうございました。続けて注文する場合は、スタッフにお声がけのうえ、QRコードをもう一度読み取ってください。",
      cardT: "このQRコードは使えません", cardB: "スタッフにお声がけください。", setupT: "モバイルオーダーは準備中です", setupB: "ご注文はスタッフにお声がけください。", pcs: "点" },
    en: { add: "Add", guest: "Guest No.", list: "Your list", hist: "Ordered", empty: "Nothing here yet. Tap “Add” on the menu.", none: "No orders yet.",
      total: "Total", send: "Place this order", sending: "Sending…", resend: "Send again", done: "Order received", pending: "Preparing", served: "Served", cancelled: "Cancelled",
      cancelNote: "To change or cancel an order, please ask our staff.", close: "Close", less: "Fewer", more: "More", conn: "Connecting…",
      net: "We could not confirm your order. Please tap “Send again”. It will not be ordered twice.", offline: "No connection. Please try again.",
      changed: "A price or availability changed, so your list was updated. Please check it and order again.", limit: "No more orders can be placed here. Please ask our staff.", bad: "The order could not be placed. Please ask our staff.",
      closedT: "Your bill has been settled", closedB: "Thank you for coming. To order more, please talk to our staff and scan the QR code again.",
      cardT: "This QR code is not valid", cardB: "Please ask our staff.", setupT: "Mobile ordering is not ready yet", setupB: "Please order with our staff.", pcs: "" }
  };
  function t(k) { return TXT[MENU.lang()][k]; }
  function yen(n) { return "¥" + n.toLocaleString("ja-JP"); }
  function priceOf(i) { return parseFloat(String(i.price).replace(/,/g, "")); }

  // mem.round：このQRを読み取ったときの来店。会計が済むとサーバー側の番号が進むので、古い画面からは注文できない。
  // 再読み込みでは引き継ぎ、QRを読み取り直したときは新しい来店として始める。
  // mem.sent：送信したが結果を確認できていない注文。同じ番号(req)で送り直すので二重にならない。
  var mem = { round: null, cart: {}, sent: null };
  try { mem = JSON.parse(sessionStorage.getItem(KEY)) || mem; } catch (e) {}
  var nav = performance.getEntriesByType && performance.getEntriesByType("navigation")[0];
  var before = mem.round;
  if (nav && nav.type === "navigate" && !mem.sent) mem.round = null;
  function save() { try { sessionStorage.setItem(KEY, JSON.stringify(mem)); } catch (e) {} }

  var guest = null, fatal = window.KOFUNE_ORDER_API || window.KOFUNE_CARD ? "" : "setup", view = "", msg = "", busy = false, loading = false, timer = null;

  var css = document.createElement("style");
  css.textContent = [
    "html.ordering body{padding-bottom:calc(5.6rem + env(safe-area-inset-bottom,0px))}",
    "html.ordering .fbar{position:static;max-width:520px;margin:2.5rem auto 0;border:0}",
    ".ono{display:inline-flex;align-items:baseline;gap:.5rem;margin-top:1rem;padding:.3rem 1.1rem;border:1px solid var(--ink);border-radius:999px;font-size:.9rem}.ono b{font-size:1.35rem;font-weight:700;line-height:1.2}",
    ".oadd{display:flex;justify-content:flex-end;margin-top:.7rem}",
    ".obtn{min-height:44px;padding:.3rem 1.3rem;border:1px solid var(--ink);border-radius:999px;background:var(--ink);color:var(--paper);font-weight:500}",
    ".ostep{display:inline-flex;align-items:center;border:1px solid var(--ink);border-radius:999px;overflow:hidden;background:var(--paper)}.ostep button{width:46px;height:44px;border:0;background:none;font-size:1.3rem;line-height:1}.ostep span{min-width:1.8rem;text-align:center;font-weight:700;font-variant-numeric:tabular-nums}.ostep button:disabled{opacity:.3}",
    ".obar{position:fixed;left:0;right:0;bottom:0;z-index:41;display:grid;grid-template-columns:minmax(0,1fr) auto;gap:.5rem;padding:.55rem max(var(--gutter-r),calc((100% - 620px)/2)) calc(.55rem + env(safe-area-inset-bottom,0px)) max(var(--gutter-l),calc((100% - 620px)/2));background:var(--paper);border-top:1px solid var(--rule)}",
    ".obar button{min-height:3.3rem;border:1px solid var(--ink);border-radius:12px;padding:.3rem 1rem;background:var(--paper)}.obar .big{display:flex;align-items:center;justify-content:space-between;gap:.6rem;background:var(--ink);color:var(--paper);font-weight:700}.obar .big.zero{background:var(--paper);color:var(--ink);font-weight:400}",
    ".osheet{position:fixed;inset:0;z-index:60;display:flex;align-items:flex-end;justify-content:center}.osheet .bg{position:absolute;inset:0;background:rgba(0,0,0,.45)}",
    ".opanel{position:relative;display:flex;flex-direction:column;width:100%;max-width:36rem;max-height:88vh;max-height:88dvh;background:var(--paper);border-radius:16px 16px 0 0;overflow:hidden}",
    ".ohead{display:flex;align-items:center;justify-content:space-between;padding:.5rem .6rem .5rem 1.1rem;background:var(--ink);color:var(--paper);font-weight:500}.ohead button{width:44px;height:44px;border:0;background:none;color:inherit;font-size:1.1rem}",
    ".obody{overflow-y:auto;padding:.4rem 1.1rem 1rem}.orow{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:.3rem .8rem;align-items:center;padding:.8rem 0;border-bottom:1px solid var(--rule)}.orow .p{color:var(--mute);font-size:.9rem}.orow.x .n,.orow.x .p{text-decoration:line-through;color:var(--mute)}",
    ".ost{font-size:.82rem;padding:.1rem .7rem;border-radius:999px;border:1px solid var(--rule);white-space:nowrap}.ost.pending{background:var(--band);border-color:var(--band)}.ost.served{color:var(--green);border-color:var(--green)}",
    ".ofoot{padding:.8rem 1.1rem calc(.9rem + env(safe-area-inset-bottom,0px));border-top:1px solid var(--rule)}.ototal{display:flex;justify-content:space-between;align-items:baseline}.ototal b{font-size:1.5rem;font-variant-numeric:tabular-nums}.ofoot .go{width:100%;min-height:3.3rem;margin-top:.6rem;border:0;border-radius:999px;background:var(--green);color:#fff;font-weight:700;font-size:1.05rem}.ofoot .go:disabled{opacity:.45}",
    ".omsg{margin:.7rem 0 .2rem;padding:.7rem .9rem;border-radius:10px;background:var(--tint);font-size:.92rem}.omsg.ok{background:var(--green);color:#fff;font-weight:700}.onote{margin:.9rem 0 0;color:var(--mute);font-size:.88rem}",
    ".ofull{position:fixed;inset:0;z-index:70;display:grid;place-content:center;gap:.8rem;padding:2rem;background:var(--paper);text-align:center}.ofull h2{display:block;margin:0;font-size:1.4rem;font-weight:700}.ofull h2::after{display:none}.ofull p{margin:0;max-width:26rem}"
  ].join("\n");
  document.head.append(css);
  document.documentElement.classList.add("ordering");
  var noEl = h("p", { class: "ono" }), bar = h("nav", { class: "obar" }), layer = h("div");
  noEl.style.marginBottom = "0";
  document.querySelector(".hero").append(noEl);
  document.body.append(bar, layer);

  // ---- 注文リスト ------------------------------------------------------------------
  function ids() { return Object.keys(mem.cart).filter(function (id) { return MENU.item(id); }); }
  function count() { return ids().reduce(function (n, id) { return n + mem.cart[id]; }, 0); }
  function total() { return ids().reduce(function (n, id) { return n + mem.cart[id] * priceOf(MENU.item(id)); }, 0); }
  function setQty(id, n) {
    if (mem.sent || busy) return;
    if (n > MAX_QTY || (!mem.cart[id] && ids().length >= MAX_ITEMS)) return;
    if (n > 0) mem.cart[id] = n; else delete mem.cart[id];
    msg = ""; save(); update();
  }
  function stepper(id, name) {
    var n = mem.cart[id], off = !!mem.sent || busy;
    function b(d, sign, label) {
      return h("button", { type: "button", "aria-label": name + " " + label, disabled: off || n + d > MAX_QTY ? "" : null, "data-f": id + d, onclick: function (e) { e.stopPropagation(); setQty(id, mem.cart[id] + d); } }, sign);
    }
    return h("div", { class: "ostep" }, b(-1, "−", t("less")), h("span", { "aria-live": "polite" }, n), b(1, "＋", t("more")));
  }
  function nameOf(o) { return MENU.lang() === "en" && o.name_en ? o.name_en : o.name; }
  function fill(box) {
    var id = box.getAttribute("data-item"), it = MENU.item(id);
    box.textContent = "";
    if (!it) return;
    box.append(mem.cart[id] ? stepper(id, nameOf(it)) : h("button", { type: "button", class: "obtn", "data-f": id + "1", "aria-label": nameOf(it) + " " + t("add"), disabled: mem.sent ? "" : null, onclick: function (e) { e.stopPropagation(); setQty(id, 1); } }, "＋ " + t("add")));
  }

  // ---- 通信 ------------------------------------------------------------------------
  function accept(r) {
    guest = r; fatal = "";
    if (mem.round === null) {
      if (before !== r.round && !mem.sent) mem.cart = {}; // 前回の来店で選んだまま残ったものは消す
      mem.round = r.round;
    }
    save();
  }
  function load() {
    if (fatal === "setup" || loading || busy) return;
    loading = true;
    window.KOFUNE_CALL({ a: "guest", card: CARD }).then(function (r) {
      loading = false;
      if (busy) return; // 送信中なら、その結果のほうが新しい
      if (r.ok) accept(r); else if (r.err === "card") fatal = "card"; else throw new Error(r.err);
      update();
    }).catch(function () { loading = false; if (!guest) setTimeout(load, 4000); });
  }
  function uuid() { var a = new Uint8Array(12); crypto.getRandomValues(a); return "r" + Array.from(a, function (b) { return ("0" + b.toString(16)).slice(-2); }).join(""); }
  function send() {
    if (busy || !guest) return;
    if (!mem.sent) {
      var list = ids();
      if (!list.length) return;
      mem.sent = { a: "order", card: CARD, round: mem.round, req: uuid(), items: list.map(function (id) { return { id: id, qty: mem.cart[id], price: priceOf(MENU.item(id)) }; }) };
      save();
    }
    busy = true; msg = ""; update();
    var left = 2;
    (function attempt() {
      window.KOFUNE_CALL(mem.sent).then(function (r) {
        if (!r.ok && (r.err === "busy" || r.err === "server")) throw new Error(r.err);
        busy = false; mem.sent = null;
        if (r.ok) { mem.cart = {}; accept(r); view = "hist"; msg = "done"; }
        else if (r.err === "changed") {
          r.items.forEach(function (c) { var it = MENU.item(c.id); if (c.sold) { delete mem.cart[c.id]; if (it) it.status = "sold_out"; } else if (it) it.price = String(c.price); });
          msg = "changed"; save(); MENU.render(); return;
        }
        else if (r.err === "closed") load();
        else if (r.err === "card") fatal = "card";
        else msg = r.err === "limit" ? "limit" : "bad";
        save(); update();
      }).catch(function () {
        if (left-- > 0) { setTimeout(attempt, 1500); return; }
        busy = false; msg = "net"; update();
      });
    })();
  }

  // ---- 画面 ------------------------------------------------------------------------
  function open(v) { view = v; msg = ""; if (v === "hist") load(); update(); var x = layer.querySelector(".ohead button"); if (x) x.focus(); }
  function close() { view = ""; msg = ""; update(); }
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && view) close(); });
  function panel(title, body, foot) {
    return h("div", { class: "osheet" }, h("div", { class: "bg", onclick: close }),
      h("div", { class: "opanel", role: "dialog", "aria-modal": "true", "aria-label": title },
        h("div", { class: "ohead" }, h("span", null, title), h("button", { type: "button", "aria-label": t("close"), onclick: close }, "✕")), body, foot));
  }
  function totalRow(n) { return h("div", { class: "ototal" }, h("span", null, t("total")), h("b", null, yen(n))); }
  function listView() {
    var body = h("div", { class: "obody" }), list = ids();
    if (msg) body.append(h("p", { class: "omsg", role: "alert" }, t(msg)));
    if (!list.length) body.append(h("p", null, t("empty")));
    list.forEach(function (id) {
      var it = MENU.item(id), p = priceOf(it);
      body.append(h("div", { class: "orow" }, h("div", null, h("div", { class: "n" }, nameOf(it)), h("div", { class: "p" }, yen(p))), stepper(id, nameOf(it))));
    });
    return panel(t("list"), body, h("div", { class: "ofoot" }, totalRow(total()),
      h("button", { type: "button", class: "go", disabled: busy || !guest || !list.length ? "" : null, onclick: send }, busy ? t("sending") : !guest ? t("conn") : mem.sent ? t("resend") : t("send"))));
  }
  function histView() {
    var body = h("div", { class: "obody" }), lines = guest ? guest.lines.slice().reverse() : [];
    if (msg) body.append(h("p", { class: "omsg" + (msg === "done" ? " ok" : ""), role: "status" }, t(msg)));
    if (!guest) body.append(h("p", null, t("conn")));
    else if (!lines.length) body.append(h("p", null, t("none")));
    lines.forEach(function (l) {
      var at = new Date(l.at).toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Tokyo" });
      body.append(h("div", { class: "orow" + (l.status === "cancelled" ? " x" : "") }, h("div", null, h("div", { class: "n" }, nameOf(l) + " × " + l.qty), h("div", { class: "p" }, at + "　" + yen(l.price * l.qty))), h("span", { class: "ost " + l.status }, t(l.status))));
    });
    if (lines.length) body.append(h("p", { class: "onote" }, t("cancelNote")));
    return panel(t("hist"), body, h("div", { class: "ofoot" }, totalRow(guest ? guest.total : 0)));
  }
  function update() {
    var stop = fatal || (guest && mem.round !== null && guest.round !== mem.round ? "closed" : "");
    var f = document.activeElement && document.activeElement.getAttribute("data-f"), inLayer = layer.contains(document.activeElement);
    var sc = layer.querySelector(".obody"), y = sc && sc.getAttribute("data-v") === view ? sc.scrollTop : 0;
    noEl.textContent = "";
    noEl.append(t("guest"), h("b", null, guest ? guest.no : "…"));
    document.querySelectorAll(".oadd").forEach(fill);
    var n = count();
    bar.textContent = "";
    bar.append(h("button", { type: "button", class: "big" + (n ? "" : " zero"), onclick: function () { open("list"); } }, h("span", null, t("list") + (n ? "　" + n + t("pcs") : "")), h("span", null, n ? yen(total()) : "")),
      h("button", { type: "button", onclick: function () { open("hist"); } }, t("hist")));
    layer.textContent = "";
    if (stop) layer.append(h("div", { class: "ofull", role: "alert" }, h("h2", null, t(stop + "T")), h("p", null, t(stop + "B"))));
    else if (view) layer.append(view === "list" ? listView() : histView());
    var b = layer.querySelector(".obody");
    if (b) { b.setAttribute("data-v", view); b.scrollTop = y; }
    if (f) { var el = (inLayer ? layer : document.getElementById("menu")).querySelector('[data-f="' + f + '"]'); if (el) el.focus({ preventScroll: true }); }
    document.documentElement.style.overflow = view && !stop ? "hidden" : "";
    clearInterval(timer);
    if (view === "hist" && !stop) timer = setInterval(function () { if (!document.hidden) load(); }, 15000);
  }

  window.KOFUNE_ORDER = {
    // index.html がカードを作るたびに呼ぶ。注文できるのは item_id のある品目（Drink・Food）だけ
    card: function (card, it) {
      if (!it.item_id || it.status === "sold_out" || isNaN(priceOf(it))) return;
      var box = h("div", { class: "oadd", "data-item": it.item_id });
      box.addEventListener("click", function (e) { e.stopPropagation(); });
      card.append(box); fill(box);
    },
    update: update
  };
  document.addEventListener("visibilitychange", function () { if (!document.hidden) load(); });
  MENU.render();
  load();
})();
