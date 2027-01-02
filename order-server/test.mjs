// node --test order-server/test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import "./mock-gas.js";
const code = readFileSync(new URL("Code.gs", import.meta.url), "utf8");
const MENU = {
  categories: [["category_id", "menu_type", "visible"], ["sake", "drink", "TRUE"], ["food", "food", "TRUE"], ["off", "food", "FALSE"]],
  items: [["item_id", "category_id", "name", "name_en", "price", "status"],
    ["d01", "sake", "下らん酒", "Kudaran", "800", "available"], ["f01", "food", "=豚バラ", "", "600", "available"],
    ["f02", "food", "売切", "", "500", "sold_out"], ["f03", "food", "隠し", "", "500", "hidden"], ["f04", "off", "非表示カテゴリ", "", "500", "available"],
    ["", "t_kofune", "ボトル", "", "4000", "available"]],
};
let r = 0;
function shop() {
  const g = globalThis.mockGas(MENU).start(code);
  const key = g.props.STAFF_KEY, cards = g.call({ a: "cards", key }).cards;
  const s = (a, q = {}) => g.call({ a, key, ...q });
  const order = (no, items, x = {}) => g.call({ a: "order", card: cards[no - 1].token, round: 1, req: "req-" + String(++r).padStart(6, "0"), items, ...x });
  const guest = (no) => g.call({ a: "guest", card: cards[no - 1].token });
  return { g, key, cards, s, order, guest };
}
const A = { id: "d01", qty: 2, price: 800 }, B = { id: "f01", qty: 1, price: 600 };

test("カードごとに番号が決まり、注文が番号ごとに溜まる", () => {
  const { cards, order, guest, s } = shop();
  assert.equal(cards.length, 30);
  assert.equal(new Set(cards.map((c) => c.token)).size, 30);
  assert.deepEqual([guest(3).no, guest(3).lines.length], [3, 0]);
  assert.equal(order(3, [A, B]).total, 2200);
  assert.equal(order(3, [B]).lines.length, 3);
  order(5, [A]);
  assert.equal(guest(3).total, 2800);
  assert.equal(guest(5).total, 1600);
  const st = s("staff");
  assert.equal(st.lines.length, 4);
  assert.equal(st.visits.length, 2);
  assert.equal(st.lines[1].name, "=豚バラ");
});
test("同じ注文の再送で二重にならない（会計後の再送も含む）", () => {
  const { order, s } = shop();
  order(1, [A], { req: "same-request" });
  assert.equal(order(1, [A], { req: "same-request" }).lines.length, 1);
  s("pay", { visit: "1-1", total: 1600, lines: 1 });
  assert.equal(order(1, [A], { req: "same-request" }).ok, true);
  assert.equal(s("staff").lines.length, 1);
});
test("おかしな注文は受け付けない", () => {
  const { g, order, guest, s } = shop();
  for (const items of [[], [{ ...A, qty: 0 }], [{ ...A, qty: -1 }], [{ ...A, qty: 1.5 }], [{ ...A, qty: 21 }], [{ ...A, qty: "2" }], [A, A], null, [null]]) assert.equal(order(1, items).err, "bad");
  assert.deepEqual(order(1, [{ ...A, price: 1 }]).items, [{ id: "d01", price: 800 }]);
  for (const id of ["f02", "f03", "f04", "zz", "", "constructor"]) assert.equal(order(1, [{ id, qty: 1, price: 500 }]).err, "changed", id);
  for (const card of ["x", "", null, 1, undefined]) assert.equal(g.call({ a: "guest", card }).err, "card");
  assert.equal(guest(1).lines.length, 0);
  assert.equal(s("staff").visits.length, 0);
});
test("店側の操作は鍵がないとできない", () => {
  const { g, cards, order } = shop();
  order(1, [A]);
  for (const a of ["staff", "set", "cancel", "pay", "unpay", "cards"]) for (const key of [undefined, "", "x", cards[0].token]) assert.equal(g.call({ a, key }).err, "auth");
  assert.equal(g.call({ a: "toString" }).err, "bad");
  const old = g.props.STAFF_KEY;
  g.run().resetStaffKey();
  assert.equal(g.call({ a: "staff", key: old }).err, "auth");
  assert.equal(g.call({ a: "staff", key: g.props.STAFF_KEY }).ok, true);
});
test("提供済と未提供の切り替え", () => {
  const { order, guest, s } = shop();
  const id = order(1, [A]).lines[0].id;
  assert.equal(s("set", { changes: [{ id, from: "pending", to: "served" }] }).lines[0].status, "served");
  assert.equal(guest(1).lines[0].status, "served");
  assert.equal(s("set", { changes: [{ id, from: "served", to: "pending" }] }).lines[0].status, "pending");
});
test("キャンセル：全部・一部・取り消し", () => {
  const { order, guest, s } = shop();
  const [a, b] = order(1, [A, B]).lines;
  s("cancel", { id: a.id, qty: 1, of: 2 });
  let g = guest(1);
  assert.equal(g.total, 1400);
  assert.deepEqual(g.lines.map((l) => [l.qty, l.status]), [[1, "pending"], [1, "pending"], [1, "cancelled"]]);
  assert.equal(s("cancel", { id: a.id, qty: 1, of: 2 }).err, "stale");
  s("cancel", { id: b.id, qty: 1, of: 1 });
  s("set", { changes: [{ id: b.id, from: "pending", to: "served" }] });
  assert.equal(guest(1).total, 800, "キャンセル後に届いた提供済は無視");
  s("set", { changes: [{ id: b.id, from: "cancelled", to: "pending" }] });
  assert.equal(guest(1).total, 1400);
});
test("会計：合計の確認、次のお客様、取り消し", () => {
  const { order, guest, s } = shop();
  order(2, [A]);
  order(2, [B]); // 画面を開いた後の追加注文
  assert.equal(s("pay", { visit: "2-1", total: 1600, lines: 1 }).err, "stale");
  const st = s("pay", { visit: "2-1", total: 2200, lines: 2 });
  assert.deepEqual([st.visits[0].status, st.visits[0].total], ["paid", 2200]);
  assert.equal(st.lines.length, 2, "未提供は会計後もキッチンに残る");
  assert.equal(s("pay", { visit: "2-1", total: 2200, lines: 2 }).err, "paid");
  assert.equal(s("cancel", { id: st.lines[0].id, qty: 2, of: 2 }).err, "paid");
  assert.equal(order(2, [A]).err, "closed");
  assert.deepEqual([guest(2).round, guest(2).lines.length], [2, 0]);
  assert.equal(s("unpay", { visit: "2-1" }).visits[0].status, "open");
  assert.equal(guest(2).total, 2200);
  s("pay", { visit: "2-1", total: 2200, lines: 2 });
  assert.equal(order(2, [B], { round: 2 }).total, 600);
  assert.equal(s("unpay", { visit: "2-1" }).err, "reused");
});
test("変更がないときは読み直さず、変更があれば必ず気づく", () => {
  const { g, order, s } = shop();
  const rev = s("staff").rev;
  assert.equal(s("staff", { rev }).same, true);
  order(1, [A]);
  assert.equal(s("staff", { rev }).lines.length, 1);
  g.locked = true;
  assert.equal(order(1, [A]).err, "busy");
});
test("setup を再実行してもカードと注文は残る", () => {
  const { g, order, guest } = shop();
  order(1, [A]);
  g.run().setup();
  assert.equal(guest(1).total, 1600);
});
