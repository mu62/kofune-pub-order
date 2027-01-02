/**
 * KOFUNE モバイルオーダー：注文の受付窓口（Google Apps Script・単独プロジェクト）
 *
 * お客様のスマホ（index.html?c=カード）と店側タブレット（staff.html）の両方がここを読み書きする。
 * 注文は専用のスプレッドシート「KOFUNE オーダー」に保存する（非公開のまま）。
 * メニューマスターは読むだけで、書き換えない。価格・品切れは必ずここで確認し、スマホから届いた値は信用しない。
 *
 * 設置：setup を1回実行 → ウェブアプリとしてデプロイ（実行：自分／アクセス：全員）。手順は README.md。
 */
var MENU_SHEET_ID = "1wfXNVlI9ALLiHmdttbk2uPoLmdvzqddP0x3Uui7a5fY";
var SITE_URL = "https://mu62.github.io/kofune-pub-order/";
var CARD_COUNT = 30;
var MAX_QTY = 20;        // 1品目あたり
var MAX_ITEMS = 30;      // 1回の注文の品目数
var MAX_LINES = 200;     // 1グループの1回の来店での行数
var RECENT_MS = 18 * 3600 * 1000; // 提供済・会計済を画面に残す時間
var TAIL = 2000;         // 読むのは新しい行だけ（1日数百行の想定で数日分）。これより古い未会計は画面に出ない

var HEAD = {
  cards: ["group_no", "token", "round", "active"],
  visits: ["visit_id", "group_no", "round", "opened_at", "status", "total", "paid_at"],
  lines: ["line_id", "visit_id", "group_no", "ordered_at", "item_id", "name", "name_en", "menu_type", "price", "qty", "status", "changed_at", "request_id"]
};

// ---- 初期設定 --------------------------------------------------------------------
function setup() {
  var P = PropertiesService.getScriptProperties();
  var id = P.getProperty("ORDER_SHEET_ID"), ss;
  if (id) ss = SpreadsheetApp.openById(id);
  else {
    ss = SpreadsheetApp.create("KOFUNE オーダー");
    P.setProperty("ORDER_SHEET_ID", ss.getId());
  }
  Object.keys(HEAD).forEach(function (n) {
    var sh = ss.getSheetByName(n);
    if (sh) return;
    sh = ss.insertSheet(n);
    sh.getRange(1, 1, 1, HEAD[n].length).setValues([HEAD[n]]);
    sh.setFrozenRows(1);
    if (n === "cards") {
      var rows = [];
      for (var i = 1; i <= CARD_COUNT; i++) rows.push([i, newToken_(), 1, true]);
      sh.getRange(2, 1, rows.length, HEAD.cards.length).setValues(rows);
    }
  });
  if (!P.getProperty("STAFF_KEY")) P.setProperty("STAFF_KEY", newToken_() + newToken_());
  menu_(true); // メニューマスターを読めることの確認
  Logger.log("注文のシート：" + ss.getUrl());
  Logger.log("店側タブレット用URL（スタッフ以外に見せない）：" + SITE_URL + "staff.html#k=" + P.getProperty("STAFF_KEY"));
}
/** 店側URLが外に漏れたとき：実行すると古いURLは使えなくなり、新しいURLが出る。 */
function resetStaffKey() {
  PropertiesService.getScriptProperties().setProperty("STAFF_KEY", newToken_() + newToken_());
  CacheService.getScriptCache().remove("staffKey");
  setup();
}
// T で始めるのは、数字だけの並びをシートが数値に変えてしまうのを防ぐため
function newToken_() { return "T" + Utilities.getUuid().replace(/-/g, "").slice(0, 20); }

// ---- 窓口 ------------------------------------------------------------------------
function doGet() { return json_({ ok: true, service: "kofune-order" }); }
function doPost(e) {
  var out;
  try {
    var q = JSON.parse(e.postData.contents);
    var f = Object.prototype.hasOwnProperty.call(API, q.a) ? API[q.a] : null;
    if (!f) fail_("bad");
    if (f.staff && !staffOk_(q.key)) fail_("auth");
    if (f.write) {
      var lock = LockService.getScriptLock();
      if (!lock.tryLock(20000)) fail_("busy");
      try {
        out = f.run(q);
        SpreadsheetApp.flush();
      } finally {
        CacheService.getScriptCache().put("rev", Utilities.getUuid(), 21600);
        lock.releaseLock();
      }
      if (f.staff) out = staffState_(); // 操作の結果として最新の一覧を返す
    } else out = f.run(q);
    out.ok = true;
  } catch (err) {
    if (err && err.code) {
      out = err.extra || {};
      // 操作が古い画面からだったときは、最新の一覧も返してすぐ画面を直せるようにする
      if (err.code === "stale" || err.code === "paid" || err.code === "reused") out = staffState_();
      out.ok = false; out.err = err.code;
    }
    else { console.error(err && err.stack || err); out = { ok: false, err: "server" }; }
  }
  out.now = Date.now();
  return json_(out);
}
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function fail_(code, extra) { throw { code: code, extra: extra }; }
function staffOk_(key) {
  var C = CacheService.getScriptCache(), k = C.get("staffKey");
  if (!k) {
    k = PropertiesService.getScriptProperties().getProperty("STAFF_KEY");
    if (!k) return false;
    C.put("staffKey", k, 21600);
  }
  return typeof key === "string" && key === k;
}

var API = {
  // お客様：カードの番号と、今回の来店で注文した内容
  guest: { run: function (q) { return guestState_(card_(q.card)); } },

  // お客様：まとめて注文。req は1回の注文ごとの番号で、通信の再試行で二重注文にならないようにする
  order: { write: true, run: function (q) {
    var card = card_(q.card), now = new Date();
    if (typeof q.req !== "string" || !/^[\w-]{8,64}$/.test(q.req)) fail_("bad");
    var vid = card.group_no + "-" + card.round;
    var all = read_("lines");
    if (all.some(function (l) { return l.request_id === q.req && l.group_no === card.group_no; })) return guestState_(card);
    if (q.round !== card.round) fail_("closed"); // 会計が済んだ後の画面からの注文
    if (!Array.isArray(q.items) || !q.items.length || q.items.length > MAX_ITEMS) fail_("bad");
    var menu = menu_(), seen = Object.create(null), changed = [];
    q.items.forEach(function (i) {
      if (!i || typeof i.id !== "string" || seen[i.id] || typeof i.qty !== "number" || i.qty % 1 !== 0 || i.qty < 1 || i.qty > MAX_QTY) fail_("bad");
      seen[i.id] = true;
      var m = Object.prototype.hasOwnProperty.call(menu, i.id) ? menu[i.id] : null;
      if (!m || m.sold) changed.push({ id: i.id, sold: true });
      else if (m.price !== i.price) changed.push({ id: i.id, price: m.price });
    });
    if (changed.length) fail_("changed", { items: changed });
    if (all.filter(function (l) { return l.visit_id === vid; }).length + q.items.length > MAX_LINES) fail_("limit");
    if (!read_("visits").some(function (v) { return v.visit_id === vid; })) {
      append_("visits", [{ visit_id: vid, group_no: card.group_no, round: card.round, opened_at: now, status: "open", total: "", paid_at: "" }]);
    }
    append_("lines", q.items.map(function (i) {
      var m = menu[i.id];
      return { line_id: newLineId_(), visit_id: vid, group_no: card.group_no, ordered_at: now, item_id: i.id, name: m.name, name_en: m.name_en,
        menu_type: m.type, price: m.price, qty: i.qty, status: "pending", changed_at: now, request_id: q.req };
    }));
    return guestState_(card);
  } },

  // 店側：一覧。rev が同じなら変更なし（シートを読まずに済ませる）
  staff: { staff: true, run: function (q) {
    var rev = CacheService.getScriptCache().get("rev");
    return rev && q.rev === rev ? { same: true } : staffState_();
  } },

  // 店側：提供済にする／未提供に戻す（複数まとめて）。キャンセルを未提供に戻すときも使う
  set: { staff: true, write: true, run: function (q) {
    if (!Array.isArray(q.changes) || !q.changes.length || q.changes.length > 200) fail_("bad");
    var byId = index_(read_("lines"), "line_id"), visits = index_(read_("visits"), "visit_id"), now = new Date();
    q.changes.forEach(function (c) {
      var l = c && byId[c.id];
      if (!l || (c.to !== "pending" && c.to !== "served")) return;
      // 別の端末で先にキャンセルされていたら、提供済にはしない。キャンセルを戻せるのは会計前だけ
      if (l.status === "cancelled" && !(c.from === "cancelled" && c.to === "pending" && visits[l.visit_id].status === "open")) return;
      if (l.status !== c.to) update_("lines", l, { status: c.to, changed_at: now });
    });
    return {};
  } },

  // 店側：キャンセル。qty が注文数より少なければ、その数だけ別の行に分けてキャンセルにする
  cancel: { staff: true, write: true, run: function (q) {
    var l = index_(read_("lines"), "line_id")[q.id], now = new Date();
    if (!l || l.status === "cancelled" || l.qty !== q.of) fail_("stale");
    if (index_(read_("visits"), "visit_id")[l.visit_id].status !== "open") fail_("paid");
    if (typeof q.qty !== "number" || q.qty % 1 !== 0 || q.qty < 1 || q.qty > l.qty) fail_("bad");
    if (q.qty === l.qty) update_("lines", l, { status: "cancelled", changed_at: now });
    else {
      update_("lines", l, { qty: l.qty - q.qty });
      var c = {};
      HEAD.lines.forEach(function (k) { c[k] = l[k]; });
      c.line_id = newLineId_(); c.qty = q.qty; c.status = "cancelled"; c.changed_at = now;
      append_("lines", [c]);
    }
    return {};
  } },

  // 店側：会計済みにする。画面の合計と違えば（直前に追加注文が入ったなど）止める
  pay: { staff: true, write: true, run: function (q) {
    var v = index_(read_("visits"), "visit_id")[q.visit];
    if (!v || v.status !== "open") fail_("paid");
    var mine = read_("lines").filter(function (l) { return l.visit_id === v.visit_id; });
    var total = sum_(mine);
    if (total !== q.total || mine.length !== q.lines) fail_("stale");
    update_("visits", v, { status: "paid", total: total, paid_at: new Date() });
    setRound_(v.group_no, v.round + 1); // このカードは次のお客様用になる
    return {};
  } },

  // 店側：会計済みの取り消し。次のお客様がもう注文していたら戻せない
  unpay: { staff: true, write: true, run: function (q) {
    var visits = read_("visits"), v = index_(visits, "visit_id")[q.visit];
    if (!v || v.status !== "paid") fail_("stale");
    if (visits.some(function (x) { return x.group_no === v.group_no && x.round > v.round; })) fail_("reused");
    update_("visits", v, { status: "open", total: "", paid_at: "" });
    setRound_(v.group_no, v.round);
    return {};
  } },

  // 店側：QRカードの一覧（印刷用）
  cards: { staff: true, run: function () {
    return { cards: read_("cards").filter(function (c) { return c.active === true; }).map(function (c) { return { no: c.group_no, token: c.token }; }) };
  } }
};

// ---- 状態の組み立て -----------------------------------------------------------------
function guestState_(card) {
  var vid = card.group_no + "-" + card.round;
  var mine = read_("lines").filter(function (l) { return l.visit_id === vid; });
  return { no: card.group_no, round: card.round, total: sum_(mine), lines: mine.map(function (l) {
    return { id: l.line_id, item: l.item_id, name: l.name, name_en: l.name_en, price: l.price, qty: l.qty, status: l.status, at: ms_(l.ordered_at) };
  }) };
}
function staffState_() {
  // rev を先に読む：読み取り中に別の注文が入っても、次の確認で必ず拾える
  var C = CacheService.getScriptCache(), rev = C.get("rev");
  if (!rev) { rev = Utilities.getUuid(); C.put("rev", rev, 21600); }
  var since = Date.now() - RECENT_MS, keep = {};
  var visits = read_("visits").filter(function (v) {
    return (keep[v.visit_id] = v.status === "open" || ms_(v.paid_at) > since);
  });
  var lines = read_("lines").filter(function (l) { return keep[l.visit_id] || l.status === "pending"; });
  return {
    rev: rev,
    visits: visits.map(function (v) { return { id: v.visit_id, no: v.group_no, at: ms_(v.opened_at), status: v.status, total: v.total, paid: ms_(v.paid_at) }; }),
    lines: lines.map(function (l) {
      return { id: l.line_id, visit: l.visit_id, no: l.group_no, at: ms_(l.ordered_at), name: l.name, type: l.menu_type, price: l.price, qty: l.qty, status: l.status, changed: ms_(l.changed_at), req: l.request_id };
    })
  };
}
function sum_(lines) { return lines.reduce(function (t, l) { return l.status === "cancelled" ? t : t + l.price * l.qty; }, 0); }
function ms_(d) { return d instanceof Date ? d.getTime() : 0; }
function index_(list, key) { var o = Object.create(null); list.forEach(function (x) { o[x[key]] = x; }); return o; }
function newLineId_() { return "L" + Utilities.getUuid().replace(/-/g, "").slice(0, 16); }

function card_(token) {
  var c = typeof token === "string" && token ? read_("cards").filter(function (x) { return x.token === token && x.active === true; })[0] : null;
  if (!c) fail_("card");
  return c;
}
function setRound_(no, round) {
  var c = read_("cards").filter(function (x) { return x.group_no === no; })[0];
  update_("cards", c, { round: round });
}

// ---- メニューマスター（読むだけ） ---------------------------------------------------
// お客様に見えている品目だけを返す。Takeout（item_id が空の行）は対象外
function menu_(fresh) {
  var C = CacheService.getScriptCache(), hit = fresh ? null : C.get("menu");
  if (hit) return JSON.parse(hit);
  var ss = SpreadsheetApp.openById(MENU_SHEET_ID), type = {}, out = {};
  table_(ss, "categories").forEach(function (c) { if (c.visible.toUpperCase() !== "FALSE") type[c.category_id] = c.menu_type; });
  table_(ss, "items").forEach(function (i) {
    var price = parseFloat(i.price.replace(/,/g, ""));
    if (!i.item_id || !type[i.category_id] || i.status === "hidden" || isNaN(price)) return;
    out[i.item_id] = { name: i.name, name_en: i.name_en || "", type: type[i.category_id], price: price, sold: i.status === "sold_out" };
  });
  C.put("menu", JSON.stringify(out), 30);
  return out;
}
function table_(ss, name) {
  var v = ss.getSheetByName(name).getDataRange().getDisplayValues(), h = v[0];
  return v.slice(1).map(function (r) { var o = {}; h.forEach(function (k, i) { o[k] = r[i]; }); return o; });
}

// ---- 注文シートの読み書き ------------------------------------------------------------
var book_ = null;
function sheet_(name) {
  if (!book_) book_ = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty("ORDER_SHEET_ID"));
  return book_.getSheetByName(name);
}
function read_(name) {
  var sh = sheet_(name), last = sh.getLastRow(), H = HEAD[name];
  if (last < 2) return [];
  var first = Math.max(2, last - TAIL + 1);
  return sh.getRange(first, 1, last - first + 1, H.length).getValues().map(function (r, i) {
    var o = { _row: first + i };
    H.forEach(function (k, j) { o[k] = r[j]; });
    return o;
  }).filter(function (o) { return o[H[0]] !== ""; });
}
function row_(name, o) {
  // visit_id（例 3-1）はそのまま入れると日付に変わり、= で始まる品名は数式になるため、文字列は ' を付けて入れる
  return HEAD[name].map(function (k) { var v = o[k]; return typeof v === "string" && v ? "'" + v : v; });
}
function append_(name, list) {
  var sh = sheet_(name);
  sh.getRange(sh.getLastRow() + 1, 1, list.length, HEAD[name].length).setValues(list.map(function (o) { return row_(name, o); }));
}
function update_(name, o, patch) {
  Object.keys(patch).forEach(function (k) { o[k] = patch[k]; });
  sheet_(name).getRange(o._row, 1, 1, HEAD[name].length).setValues([row_(name, o)]);
}
