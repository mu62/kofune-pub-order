// Apps Script の代わりをする簡易版。Code.gs をそのまま動かして、テストとデモに使う（本番では使わない）。
(function (root) {
  root.mockGas = function (menuRaw) {
    var books = {}, n = 0, cache = {}, props = {};
    function conv(v) {
      if (typeof v === "string" && v[0] === "'") return v.slice(1);
      if (typeof v === "string" && (/^\d+-\d+$/.test(v) || v[0] === "=")) throw new Error("sheet would convert: " + v);
      return v == null ? "" : v;
    }
    function Sheet(name, rows) { this.name = name; this.rows = rows || []; }
    Sheet.prototype = {
      getLastRow: function () { return this.rows.length; },
      setFrozenRows: function () {},
      getDataRange: function () { return this.getRange(1, 1, this.rows.length, this.rows[0].length); },
      getRange: function (r, c, nr, nc) {
        var s = this;
        return {
          getValues: function () {
            var out = [];
            for (var i = 0; i < nr; i++) out.push((s.rows[r - 1 + i] || []).slice(c - 1, c - 1 + nc));
            return out;
          },
          getDisplayValues: function () { return this.getValues().map(function (x) { return x.map(String); }); },
          setValues: function (v) {
            if (v.length !== nr || v.some(function (x) { return x.length !== nc; })) throw new Error("range size");
            v.forEach(function (x, i) { s.rows[r - 1 + i] = x.map(conv); });
          }
        };
      }
    };
    function Book(id) { this.id = id; this.sheets = {}; }
    Book.prototype = {
      getId: function () { return this.id; }, getUrl: function () { return "mock://" + this.id; },
      getSheetByName: function (k) { return this.sheets[k] || null; },
      insertSheet: function (k) { return (this.sheets[k] = new Sheet(k)); }
    };
    var env = {
      locked: false, props: props, books: books, clearCache: function () { Object.keys(cache).forEach(function (k) { delete cache[k]; }); },
      Logger: { log: function () {} },
      Utilities: { getUuid: function () { return crypto.randomUUID(); } },
      SpreadsheetApp: {
        create: function () { var b = new Book("order" + ++n); return (books[b.id] = b); },
        openById: function (id) { if (!books[id]) throw new Error("no book " + id); return books[id]; },
        flush: function () {}
      },
      PropertiesService: { getScriptProperties: function () { return { getProperty: function (k) { return props[k] || null; }, setProperty: function (k, v) { props[k] = v; } }; } },
      CacheService: { getScriptCache: function () { return { get: function (k) { return cache[k] || null; }, put: function (k, v) { cache[k] = String(v); }, remove: function (k) { delete cache[k]; } }; } },
      LockService: { getScriptLock: function () { return { tryLock: function () { return env.locked ? false : (env.locked = true); }, releaseLock: function () { env.locked = false; } }; } },
      ContentService: { MimeType: { JSON: "json" }, createTextOutput: function (t) { return { text: t, setMimeType: function () { return this; } }; } }
    };
    env.menu = new Book("menu");
    Object.keys(menuRaw).forEach(function (k) { env.menu.sheets[k] = new Sheet(k, menuRaw[k].map(function (r) { return r.slice(); })); });
    env.start = function (code) {
      var names = ["Logger", "Utilities", "SpreadsheetApp", "PropertiesService", "CacheService", "LockService", "ContentService"];
      // 本番では呼び出しごとに変数が初期化されるので、毎回読み込み直す
      var make = new Function(names.join(","), code + "\n;return { doPost: doPost, setup: setup, resetStaffKey: resetStaffKey, MENU: MENU_SHEET_ID };");
      env.run = function () { var g = make.apply(null, names.map(function (k) { return env[k]; })); books[g.MENU] = env.menu; return g; };
      env.run().setup();
      env.call = function (q) { return JSON.parse(env.run().doPost({ postData: { contents: JSON.stringify(q) } }).text); };
      return env;
    };
    return env;
  };
})(typeof window === "undefined" ? globalThis : window);
