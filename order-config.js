// モバイルオーダーの受付窓口（order-server/Code.gs をデプロイしたウェブアプリのURL）。空のあいだは注文できない。
window.KOFUNE_ORDER_API = "";
// 読み込み側の共通処理。Apps Script は text/plain で送ると追加の確認通信なしで受け付ける。
window.KOFUNE_CALL = window.KOFUNE_CALL || function (q, timeout) {
  if (!window.KOFUNE_ORDER_API) return Promise.reject(new Error("no api"));
  var ctl = new AbortController(), timer = setTimeout(function () { ctl.abort(); }, timeout || 30000);
  return fetch(window.KOFUNE_ORDER_API, { method: "POST", credentials: "omit", body: JSON.stringify(q), signal: ctl.signal })
    .then(function (r) { if (!r.ok) throw new Error("http"); return r.json(); })
    .finally(function () { clearTimeout(timer); });
};
