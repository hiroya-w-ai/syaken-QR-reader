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
- **書式のゆれは吸収される。** 末尾のスラッシュ・パス・クエリ・大文字小文字・既定ポートは
  リーダー側で正規化されるので、`https://example.co.jp/` や
  `https://example.co.jp/vehicles/new` と書いても `https://example.co.jp` として扱われる
- **スキームから書くこと。** `example.co.jp` のようにスキームが無いものはオリジンとして
  解釈できず、**無視される**（`http:` / `https:` 以外のスキームも同じ）。
  無視した値はリーダーのビルドログに警告として出る
- **未設定なら、自分自身（`'self'`）からの埋め込みだけ**が許可される。
  `/embed-demo` は設定なしで動くが、外部の業務システムから埋め込むには設定が必要
- 自分自身のオリジンは常に許可される。同一オリジンなので攻撃者がそこに置くことはできず、
  安全性は下がらない
- **ワイルドカード（`https://*.example.co.jp`）は使えない。** 許可するオリジンは
  1つずつ書く

この変数は次の2箇所で使われる。片方だけ設定しても機能しないよう、意図的に同じ変数にしており、
**解釈も `apps/web/src/lib/allowed-origins.ts` に一本化**してある。

| 場所 | 役割 |
| --- | --- |
| `apps/web/next.config.ts` | CSP `frame-ancestors` で、埋め込めるサイトを制限する |
| `apps/web/src/lib/embed.ts` | 親から届くメッセージの `event.origin` を検証する |

Vercel で運用する場合は、環境変数を設定したうえで**再デプロイ**が必要
（`NEXT_PUBLIC_` 変数はビルド時に埋め込まれるため）。

### よくある設定ミスと症状

**接続当日はここを最初に見る。** 下の表は 2026-08-06 に、リーダー（`localhost:3000`）を
別オリジンの親（`localhost:3001`）から実際に埋め込んで確かめた結果である
（検証用のページは `tools/embed-harness/`）。

| 設定 | 何が起きるか | どこに出るか |
| --- | --- | --- |
| 正しい（`http://localhost:3001`） | iframe が表示され、`ready → init → connected` が成立する | リーダー画面に **「送信先: `<オリジン>`」** が出る |
| **末尾のスラッシュ**（`http://localhost:3001/`） | **正規化されるので問題ない**（`http://localhost:3001` として扱われる） | 上と同じ |
| **パス・クエリ付き**（`http://localhost:3001/app?x=1`） | 同上。オリジンだけが取り出される | 上と同じ |
| **大文字小文字・既定ポート**（`HTTP://LocalHost:80`） | 同上 | 上と同じ |
| **スキーム違い**（`https://` と `http://` の取り違え） | iframe がブロックされ、白紙になる | コンソールに CSP 違反（下記） |
| **ポートの省略**（`http://localhost`） | 同上。既定ポート（80 / 443）とみなされるため、非標準ポートの相手とは一致しない | 同上 |
| **スキームが無い**（`example.co.jp`） | オリジンとして解釈できないので**無視される**。他に有効な指定が無ければ `frame-ancestors 'self'` だけになり、ブロックされる | **リーダーのビルドログに警告**（下記）。ブラウザ側は上と同じ CSP 違反 |
| 未設定 / 空 | ブロックされる（`frame-ancestors 'self'` だけになる） | コンソールに CSP 違反 |
| カンマ区切りで複数 | **記載したオリジンすべてから埋め込める**。前後の空白は無視される | — |

**末尾のスラッシュとパス付きは、以前は一番厄介な設定ミスだった**（CSP は通るのに
`event.origin` の照合だけが落ち、iframe は表示されるのに送信できない）。
2026-08-06 に正規化で吸収するようにしたので、**もう起きない**。
ただし**本番へ再デプロイするまでは古い挙動が動いている**ことに注意
（`NEXT_PUBLIC_` 変数はビルド時に埋め込まれる）。

解釈できない値があると、リーダーのビルドログにこう出る。

```text
⚠ NEXT_PUBLIC_ALLOWED_PARENT_ORIGINS: オリジンとして解釈できない値を無視しました
    example.co.jp
  スキームから書いてください（例: https://example.co.jp）。
  無視された相手は、この画面を <iframe> に埋め込めません。
```

ブロックされたときにコンソールへ出るのは、次の2行。

```text
Framing 'http://localhost:3000/' violates the following Content Security Policy
directive: "frame-ancestors 'self' http://localhost:3001". The request has been blocked.

GET http://localhost:3000/ net::ERR_BLOCKED_BY_RESPONSE
```

**この `frame-ancestors ...` の中身が、リーダーに実際に設定されている値**である。
`curl -sI <リーダーのURL> | grep -i content-security-policy` でも同じものが読める。
設定したはずの値が入っていなければ、**再デプロイされていない**（`NEXT_PUBLIC_` 変数は
ビルド時に埋め込まれる）。

#### どこまで進んだかは、リーダーの画面で分かる

不通のとき、**どの関門で止まったか**をリーダー画面の上部で切り分けられる。

| リーダー画面の表示 | 意味 |
| --- | --- |
| **「送信先: `<オリジン>`」** | CSP も `event.origin` も通っている。ここまで来ていれば設定は正しい |
| **赤字「埋め込み元との接続が確立していません」** | iframe は表示された（＝CSP は通った）が、**`event.origin` で弾かれている**。親が `init` を送っていないか、リーダーが別の値を許可している |
| 画面が白紙・そもそも出ない | **CSP でブロックされている。** コンソールの `frame-ancestors ...` に、リーダーが実際に許可している値が出る |

書式のゆれは正規化で吸収されるようになったので、赤字が出るときは
**別のオリジンを設定している**か、**親側が `init` を送っていない**かのどちらかを疑う。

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

  // このシステムが対応しているペイロードの版。§4 の履歴を見て決める
  const SUPPORTED_SCHEMA_VERSION = 2;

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

      case "shaken-reader:result": {
        // 読み取った車両情報
        const payload = message.payload;

        // ★必須: 知らない版のペイロードはフォームへ流し込まない。
        //   schemaVersion が上がるのは「受け取り側が壊れる変更」が入ったときなので、
        //   黙って進むと誤ったデータのまま登録されうる（§4 の履歴を参照）
        if (payload.schemaVersion !== SUPPORTED_SCHEMA_VERSION) {
          showError(
            "リーダーのデータ形式（v" +
              payload.schemaVersion +
              "）に、この画面（v" +
              SUPPORTED_SCHEMA_VERSION +
              "対応）が追いついていません。システム担当者へ連絡してください。",
          );
          return;
        }

        // ここで自分のフォームへ流し込む
        fillVehicleForm(payload.vehicle);
        break;
      }
    }
  });
</script>
```

### 想定より新しい版が来たら

**無視して先へ進めない。** `schemaVersion` が上がるのは、既存の受け取り側が壊れる
変更が入ったときだけ（項目が増えるだけなら上げない）。上のサンプルのように
**利用者に知らせて処理を止める**のが基本で、`vehicle` を部分的に使うのは避ける。

実例として、版 `1` → `2` では `plateNumber` が空文字になりうるようになった。
版を見ずに「必ず値がある」前提のまま流し込むと、**ナンバーの無い車両が空欄のまま登録される**。

古い版が来た場合（リーダー側のデプロイが古い）も同じ扱いでよい。
どちらも「片方の更新が止まっている」という運用上の問題で、黙って続行すべきではない。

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

### `protocolVersion` と `schemaVersion` は別物

バージョンが2つ出てくるが、指しているものが違う。**`protocolVersion` は上の4行の
やり取りの手順**（メッセージの型と順序）の版数で、すべてのメッセージに付く。
**`schemaVersion` は `result` に載るペイロードの構造**（`vehicle` にどんな項目が
あるか）の版数で、`payload` の中にだけ入る。読み取れる項目が増減しても手順は
変わらないので別々に管理しており、実際 `schemaVersion` が `2` になった今も
`protocolVersion` は `1` のままである。受け取り側が日常的に見るのは
**`schemaVersion` の方**（§4）で、`protocolVersion` は `init` にそのまま
書いておけばよい。

| | 定義 | 何の版数か | どこに載るか |
| --- | --- | --- | --- |
| `protocolVersion` | `EMBED_PROTOCOL_VERSION`（`apps/web/src/lib/embed.ts`） | やり取りの手順 | すべてのメッセージ |
| `schemaVersion` | `HANDOFF_SCHEMA_VERSION`（`apps/web/src/lib/handoff.ts`） | ペイロードの構造 | `result` の `payload` の中 |

---

## 4. 受け取るデータ

```jsonc
{
  "schemaVersion": 2,
  "vehicle": {
    "vehicleCategory": "registered",         // 車両区分（registered / light）
    "registrationStatus": "active",          // 登録状態（active / deregistered）
    "plateNumber": "沖縄 500 あ 1234",       // 自動車登録番号（正規化済み）
    "chassisNumber": "ABC12-0000001",        // 車台番号
    "model": "DBA-ABC12",                    // 型式
    "engineModel": "1AB",                    // 原動機の型式
    "firstRegistrationYearMonth": "2014-10", // 初度登録年月（ISO 8601）
    "typeSpecificationNumber": "12345",      // 型式指定番号（5桁）
    "classificationNumber": "0001"           // 類別区分番号（4桁・先頭の0に意味がある）
  },
  "meta": {
    "sources": ["camera"]                    // camera / photo / manual
  }
}
```

`vehicle` は**この9項目**。実装は `apps/web/src/lib/handoff.ts` の
`buildHandoffPayload()` で、上のJSONはその出力と一致している。

- **生のQRテキストは含まれない。** 個人情報を含むうえ、登録に必要な値は
  パース済みの項目で足りるため（設計原則 2）
- `classificationNumber` は**文字列**。先頭の `0` に意味があるので数値化しないこと
- `meta.sources` は読み取り経路。不具合調査（「写真から読んだものだけ値がおかしい」等）に使える

### 車両区分と登録状態

先頭の2項目は券面から読み取った値ではなく、**リーダーがQRの構造から判定した分類**。
取りうる値は次のとおりで、これ以外は来ない。

| 項目 | 値 | 意味 |
| --- | --- | --- |
| `vehicleCategory` | `"registered"` | 登録車（運輸支局の登録を受ける、いわゆる乗用車） |
| | `"light"` | 軽自動車（軽自動車検査協会の検査を受ける） |
| `registrationStatus` | `"active"` | ナンバーあり（自動車検査証 / 自動車検査証記録事項） |
| | `"deregistered"` | 抹消済み（登録識別情報等通知書 / 自動車検査証返納証明書） |

**`registrationStatus` が、抹消済みの車両かどうかを判断できる唯一の手段。**
ナンバーの有無では判定できない（抹消済みでも `plateNumber` に値が入っていることが
実機サンプルで確認されている）。抹消車を現役車として登録してしまわないよう、
受け取り側の業務要件に応じてこの値で分岐すること。

なお、リーダー内部には「抹消かどうか判断できない」状態も存在するが、
**それは引き渡されない**。確定した値だけが送られてくる。

### `plateNumber` は空文字になりうる

**`registrationStatus === "deregistered"` のときに限り**、`plateNumber` が
空文字（`""`）で届くことがある。それ以外の項目、および `registrationStatus`
が `"active"` のときの `plateNumber` は、必ず1文字以上の値が入っている
（空ならリーダー側で読み取り失敗として扱われ、そもそも送られない）。

`plateNumber` を必須項目として扱っている場合、抹消済み車両でバリデーションに
掛かる。抹消済みなら空を許すようにしておくこと。

### `schemaVersion` の履歴

| 版 | 内容 |
| --- | --- |
| `1` | 初版 |
| `2` | `vehicleCategory` / `registrationStatus` を追加。あわせて**`plateNumber` が空文字になりうる**ようになった（抹消済み車両）。「必ず値がある」と仮定していた受け取り側は壊れるため、追加だけだが版を上げた |

**現行は `2`。** 版が上がるのは、このように**既存の受け取り側が壊れる変更**が
入ったときだけで、項目が増えるだけなら上げない。複数の業務システムを同時に
更新することはできないため、受け取り側がこの値で分岐できるようにしてある
（§2 のサンプルコードを参照）。

---

## 5. 受け取ったデータを検証する

**届いた JSON は必ず検証してから使うこと。** リーダーは信頼できる相手だが、
検証を入れておくと「リーダーが更新された」「別のものが紛れ込んだ」「実装がずれた」を
**フォームへ流し込む前に**切り分けられる。

### TypeScript の場合: コピペ用のファイルがある

[`handoff-contract.ts`](./handoff-contract.ts) を**そのまま自分のリポジトリへコピー**して
使える。依存は無く（Zod も使っていない）、型定義と検証関数が入っている。

```ts
import { isReaderMessage, parseHandoffPayload } from './handoff-contract';

window.addEventListener('message', (event) => {
  if (event.origin !== READER_ORIGIN) return;   // ★必須
  if (!isReaderMessage(event.data)) return;     // 無関係なメッセージを退ける
  if (event.data.type !== 'shaken-reader:result') return;

  const result = parseHandoffPayload(event.data.payload);
  if (!result.success) {
    // UNSUPPORTED_SCHEMA_VERSION なら「リーダーが新しい」、
    // INVALID_PAYLOAD なら「形式が違う」。対応が違うので出し分ける
    showError(result.code, result.issues);
    return;
  }
  fillVehicleForm(result.payload.vehicle);
});
```

**npm では配布していない。** 接続先が言語混在のため、install させるより
1ファイルをコピーしてもらう方が確実という判断（リポジトリルートの `README.md`
「配布方針」を参照）。`packages/handoff-contract` が正で、`docs/handoff-contract.ts` は
その写しである。

### TypeScript 以外の場合: 検証すべきことの一覧

PHP / Rails / .NET などでは、次を自分の言語で実装する。上のファイルが実装の見本になる。

- [ ] **`schemaVersion` が対応している版（現在 `2`）と一致するか。**
      違えば**フォームへ流し込まず処理を止める**（§4 の履歴を参照）。
      「形式が違う」のとは別のエラーとして扱う — 対応が違うため
- [ ] **`vehicle` の9項目がすべて存在するか**（§4 の表）
- [ ] **`plateNumber` が空でよいのは `registrationStatus === "deregistered"` のときだけ。**
      それ以外で空なら読み取り失敗なので受け付けない
- [ ] **`registrationStatus` が `"active"` / `"deregistered"` のいずれかか。**
      `"unknown"` は届かない（届いたら実装がずれている）
- [ ] **`vehicleCategory` が `"registered"` / `"light"` のいずれかか**
- [ ] **`classificationNumber` を数値へ変換していないか。** 先頭の `0` に意味がある。
      `typeSpecificationNumber` も同様に文字列のまま扱う
- [ ] **`typeSpecificationNumber` が5桁の数字、`classificationNumber` が4桁の数字か。**
      桁数を見ないと、数値化して先頭の `0` が落ちた値（`0007` → `7`）を素通りさせてしまう
- [ ] `firstRegistrationYearMonth` が `YYYY-MM` 形式か
- [ ] 検証に失敗しても**例外で落とさず**、利用者に伝えて処理を止める

---

## 6. セキュリティ上の注意

| 項目 | 内容 |
| --- | --- |
| **埋め込み元の制限** | `NEXT_PUBLIC_ALLOWED_PARENT_ORIGINS` に業務システムのオリジンだけを設定する。無制限にすると、悪意あるサイトがこの画面を埋め込んで利用者に車検証を読み取らせ、データを取得できてしまう |
| **オリジンの検証** | 親・子の双方で `event.origin` を照合する。上のサンプルの `if (event.origin !== READER_ORIGIN) return;` を省略しない |
| **送信先の明示** | `postMessage` の `targetOrigin` に具体的なオリジンを指定する。`"*"` は使わない |
| **URLに載せない** | 車検証データを URLクエリで渡さない。車台番号・登録番号がサーバーのアクセスログ・Referer ヘッダ・ブラウザ履歴に残る |
| **HTTPS 必須** | カメラ（`getUserMedia`）はセキュアコンテキストでしか動かない |
| **ログに残さない** | 受け取ったデータをそのままログ出力しない。エラー通知に載せる場合も車台番号・登録番号はマスクする |

---

## 7. 埋め込みが使えない場合

業務システムの制約で iframe が使えない場合は、リダイレクト型（別画面でリーダーを開き、
読み取り後に業務システムへ POST で戻す）を検討する。その際も次を守ること。

- **POST で返す。GET（URLクエリ）は使わない**
- 戻り先URL（`returnUrl`）は**許可リストで検証**する（オープンリダイレクト対策）

引き渡しの実装は `apps/web/src/lib/handoff.ts` の `HandoffTransport` 型に隔離してあるため、
差し替えは1箇所で済む。
