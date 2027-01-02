# モバイルオーダー

| ファイル | 役割 |
|---|---|
| `index.html` ＋ `order.js` | お客様の注文画面。`?c=カードの番号札` が付いたURLで開いたときだけ注文機能が出る。付いていなければ、これまでどおりのメニュー |
| `staff.html` | 店側タブレット（未提供／提供済／会計／QRカード印刷） |
| `order-config.js` | 受付窓口（Apps Script）のURL |
| `order-server/Code.gs` | 受付窓口。注文を専用シート「KOFUNE オーダー」に保存する |
| `order-server/test.mjs` | `node --test order-server/test.mjs`（`mock-gas.js` は Apps Script の代わりをするテスト用） |
| `qrcode.js` | QRコード生成（kazuhikoarase/qrcode-generator 2.0.4、MIT） |

## 設置（初回のみ）
1. メニューマスターを開けるGoogleアカウントで https://script.google.com → 新しいプロジェクト。名前は「KOFUNE オーダー」。
2. `Code.gs` の中身を全部貼り付けて保存。
3. 関数 `setup` を選んで実行し、権限を承認。シート「KOFUNE オーダー」（非公開）と30枚分のカードができ、実行ログに店側用URLが出る。
4. デプロイ → 新しいデプロイ → ウェブアプリ。実行するユーザー＝自分、アクセスできるユーザー＝全員。
5. 出てきた `https://script.google.com/macros/s/…/exec` を `order-config.js` の `KOFUNE_ORDER_API` に入れて公開する。
6. 店側用URL（`staff.html#k=…`）をタブレットで開き、「QRカード」から印刷する。

`Code.gs` を直したときは「デプロイを管理」から新バージョンにする（新しいデプロイを作るとURLが変わる）。

## 決まりごと
- **このリポジトリは公開**。店側用URLの鍵やカードの番号札（token）を書かない。鍵が漏れたら `resetStaffKey` を実行する。
- 価格・品切れは注文のたびにメニューマスターで確認する（最大30秒の遅れ）。スマホから届いた価格は信用しない。
- 注文できるのは Drink・Food（`item_id` のある品目）。Takeout は表示のみ。
- 会計済みにするとカードの `round` が1進み、前のお客様の画面からは注文できなくなる。
- カードを増やす：`cards` シートに行を足す（token は推測できない英数字、round は 1、active は TRUE）。使わなくするときは active を FALSE。
- Square連携を足すときは `pay` の前後に入れる。`visits` が1会計、`lines` が明細。
