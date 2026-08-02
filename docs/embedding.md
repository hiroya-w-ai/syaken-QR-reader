# 業務システムへの組み込み方（iframe + postMessage）

電子車検証リーダーを `<iframe>` で埋め込み、読み取った車両情報を `postMessage` で
受け取るための手順。**業務システム側の技術スタックは問わない**（PHP / Rails / .NET など）。

このリーダーの役割は **QRの読み取りから引き渡しまで**。車両登録の入力欄や保存処理は
受け取り側で実装する。

## 動く見本がある

**`/embed-demo`** が受け取り側の参考実装になっている（実装は
`apps/web/src/app/embed-demo/page.tsx`）。デモとして自分自身を埋め込んでいるが、
オリジンの検証やハンドシェイクの書き方は実際の業務システムと同じ。

このページを開くと、やり取りの記録と受け取ったJSONがその場で確認できる。
**まずここで動作を見てから、コードを自分のシステムへ写すのが早い。**

---

## 1. リーダー側の設定（このリポジトリ）

埋め込みを許可する親のオリジンを環境変数に設定する。

```bash
NEXT_PUBLIC_ALLOWED_PARENT_ORIGINS=https://example.co.jp,https://staging.example.co.jp
```

- カンマ区切りで複数指定できる
- 末尾のスラッシュは付けない（オリジンは scheme + host + port）
- **未設定なら、自分自身（`'self'`）からの埋め込みだけ**が許可される。
  `/embed-demo` は設定なしで動くが、外部の業務システムから埋め込むには設定が必要
- 自分自身のオリジンは常に許可される。同一オリジンなので攻撃者がそこに置くことはできず、
  安全性は下がらない

この変数は次の2箇所で使われる。片方だけ設定しても機能しないよう、意図的に同じ変数にしている。

| 場所 | 役割 |
| --- | --- |
| `next.config.ts` | CSP `frame-ancestors` で、埋め込めるサイトを制限する |
| `src/lib/embed.ts` | 親から届くメッセージの `event.origin` を検証する |

Vercel で運用する場合は、環境変数を設定したうえで**再デプロイ**が必要
（`NEXT_PUBLIC_` 変数はビルド時に埋め込まれるため）。

---

## 2. 業務システム側の実装

### iframe を置く

```html
<iframe
  id="shaken-reader"
  src="https://reader.example.com/"
  allow="camera"
  style="width: 100%; height: 720px; border: 0"
></iframe>
```

**`allow="camera"` は必須。** これが無いと iframe 内でカメラ権限が下りず、
読み取りができない。

### メッセージを受け取る

```html
<script>
  const READER_ORIGIN = "https://reader.example.com";
  const frame = document.getElementById("shaken-reader");

  window.addEventListener("message", (event) => {
    // ★必須: リーダー以外からのメッセージは一切扱わない
    if (event.origin !== READER_ORIGIN) return;

    const message = event.data;
    if (typeof message !== "object" || message === null) return;

    switch (message.type) {
      case "shaken-reader:ready":
        // リーダーの読み込みが完了した。ハンドシェイクを開始する
        frame.contentWindow.postMessage(
          { type: "shaken-reader:init", protocolVersion: 1 },
          READER_ORIGIN, // ★"*" を使わない
        );
        break;

      case "shaken-reader:connected":
        // ハンドシェイク成立。以降 result が届きうる
        break;

      case "shaken-reader:result":
        // 読み取った車両情報。ここで自分のフォームへ流し込む
        fillVehicleForm(message.payload.vehicle);
        break;
    }
  });
</script>
```

---

## 3. やり取りの流れ

```text
子（リーダー） → 親   shaken-reader:ready       読み込み完了（内容を持たない）
親 → 子（リーダー）   shaken-reader:init        ハンドシェイク開始
子（リーダー） → 親   shaken-reader:connected   成立（検証済みオリジンへ）
子（リーダー） → 親   shaken-reader:result      車両情報（検証済みオリジンへ）
```

`result` は、利用者が読み取り結果を確認して**「この内容で送信」を押したとき**に届く。
読み取っただけでは送られない。

最初の `ready` だけは `targetOrigin` に `"*"` を使う。親がまだ待ち受けていない場合に
備えて子から声をかけるためで、**このメッセージは内容を持たない**ので情報は漏れない。
車両情報を載せるメッセージは、検証済みのオリジンにしか送らない。

---

## 4. 受け取るデータ

```jsonc
{
  "schemaVersion": 1,
  "vehicle": {
    "plateNumber": "沖縄 500 あ 1234",   // 自動車登録番号（正規化済み）
    "chassisNumber": "ABC12-0000001",     // 車台番号
    "model": "DBA-ABC12",                 // 型式
    "engineModel": "1AB",                 // 原動機の型式
    "firstRegistrationYearMonth": "2014-10", // 初度登録年月（ISO 8601）
    "typeSpecificationNumber": "12345",   // 型式指定番号（5桁）
    "classificationNumber": "0001"        // 類別区分番号（4桁・先頭の0に意味がある）
  },
  "meta": {
    "sources": ["camera"]                 // camera / photo / manual
  }
}
```

- **`schemaVersion` を必ず確認すること。** 項目が増減したときに上げる。
  複数の業務システムを同時に更新することはできないため、受け取り側がバージョンで
  分岐できるようにしてある。項目の追加だけなら無視して構わない
- **生のQRテキストは含まれない。** 個人情報を含むうえ、登録に必要な値は
  パース済みの項目で足りるため（設計原則 2）
- `classificationNumber` は**文字列**。先頭の `0` に意味があるので数値化しないこと
- `meta.sources` は読み取り経路。不具合調査（「写真から読んだものだけ値がおかしい」等）に使える

---

## 5. セキュリティ上の注意

| 項目 | 内容 |
| --- | --- |
| **埋め込み元の制限** | `NEXT_PUBLIC_ALLOWED_PARENT_ORIGINS` に業務システムのオリジンだけを設定する。無制限にすると、悪意あるサイトがこの画面を埋め込んで利用者に車検証を読み取らせ、データを取得できてしまう |
| **オリジンの検証** | 親・子の双方で `event.origin` を照合する。上のサンプルの `if (event.origin !== READER_ORIGIN) return;` を省略しない |
| **送信先の明示** | `postMessage` の `targetOrigin` に具体的なオリジンを指定する。`"*"` は使わない |
| **URLに載せない** | 車検証データを URLクエリで渡さない。車台番号・登録番号がサーバーのアクセスログ・Referer ヘッダ・ブラウザ履歴に残る |
| **HTTPS 必須** | カメラ（`getUserMedia`）はセキュアコンテキストでしか動かない |
| **ログに残さない** | 受け取ったデータをそのままログ出力しない。エラー通知に載せる場合も車台番号・登録番号はマスクする |

---

## 6. 埋め込みが使えない場合

業務システムの制約で iframe が使えない場合は、リダイレクト型（別画面でリーダーを開き、
読み取り後に業務システムへ POST で戻す）を検討する。その際も次を守ること。

- **POST で返す。GET（URLクエリ）は使わない**
- 戻り先URL（`returnUrl`）は**許可リストで検証**する（オープンリダイレクト対策）

引き渡しの実装は `src/lib/handoff.ts` の `HandoffTransport` 型に隔離してあるため、
差し替えは1箇所で済む。
