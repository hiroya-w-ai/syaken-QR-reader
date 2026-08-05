# 電子車検証QRリーダー

[![CI](https://github.com/hiroya-w-ai/syaken-QR-reader/actions/workflows/ci.yml/badge.svg)](https://github.com/hiroya-w-ai/syaken-QR-reader/actions/workflows/ci.yml)

電子車検証（2023年1月導入）の券面QRコードをスマートフォンのカメラで読み取り、
車両情報を業務システムへ引き渡すWebアプリケーションです。
**社内利用を前提とした private リポジトリ**で、外部への配布は行いません。

このアプリの役割は **QRの読み取りから引き渡しまで**です。
車両登録の入力欄や保存処理は、引き渡し先の業務システムで実装します。

> **バッジが表示されない場合**: private リポジトリのため、GitHub にログインしていない
> 状態では CI バッジは表示されません。動作としては正常です。

---

## 何ができるか

券面QRから次の**9項目**を取り出し、業務システムへ渡します。

| 項目 | 日本語名 | 備考 |
| --- | --- | --- |
| `vehicleCategory` | 車両区分 | 登録車 / 軽自動車。**QRの構造から判定** |
| `registrationStatus` | 登録状態 | ナンバーあり / 抹消済み。**QRの構造から判定** |
| `plateNumber` | 自動車登録番号 | 「運輸支局名 分類番号 ひらがな 一連指定番号」に正規化 |
| `chassisNumber` | 車台番号 | |
| `model` | 型式 | 排出ガス規制識別記号を含む |
| `engineModel` | 原動機の型式 | |
| `firstRegistrationYearMonth` | 初度登録年月 | ISO 8601（`YYYY-MM`）に正規化 |
| `typeSpecificationNumber` | 型式指定番号 | 券面QRの9桁コードの先頭5桁 |
| `classificationNumber` | 類別区分番号 | 券面QRの9桁コードの後半4桁 |

はじめの2項目は券面に印字された値ではなく、**パーサがQRの構造から判定した分類**です。
残る7項目が券面QRから読み取った値になります。

型の正は [`packages/shaken-parser/src/types.ts`](packages/shaken-parser/src/types.ts) の
`electronicShakenDataSchema`、引き渡す形の正は
[`apps/web/src/lib/handoff.ts`](apps/web/src/lib/handoff.ts) の `buildHandoffPayload` です。
実際に届くJSONの例は [`docs/embedding.md`](docs/embedding.md) §4 にあります。

### 対応している書類（4パターン）

読み取り前に、利用者が手元の紙の**表題**を選びます。抹消済みかどうかは券面QRだけでは
確定できないため、この申告が必要です。

| 選ぶ表題 | 車両区分 | 登録状態 |
| --- | --- | --- |
| 自動車検査証／自動車検査証記録事項 | 登録車・軽自動車（**自動判定**） | ナンバーあり |
| 登録識別情報等通知書 | 登録車 | 抹消済み |
| 自動車検査証返納証明書 | 軽自動車 | 抹消済み |

いずれも実機サンプルで確認済みです（登録車2台・軽自動車2台・通知書1台・返納証明書1台）。

---

## できないこと

**接続先の設計に影響するため、先に目を通してください。**

- **有効期間の満了する日は取れません。** 券面QRに含まれていないと見られ、現状は取り出せません。
  ICタグ、または「自動車検査証記録事項」の券面を参照する必要があります
- **型式指定番号を持たない輸入車は未対応です。** 必須項目として扱っているため、
  現状は `INVALID_FIELD` でパース全体が失敗します。実機サンプルの入手待ちです
- **1949年以前に初度登録された車両は年を誤変換します。** 券面QRの年は西暦下2桁で
  符号化されており、境界50で補完しています（1950〜2049年をカバー）。
  なお1990年代の車両は理屈上は正しく出ますが、**実機サンプルでの検証はできていません**
- **電子車検証（A6・厚紙）の本体は、一番右のQRが読めないことがあります。**
  券面QRが小さく表面に光沢があるためで、**運用はA4の「自動車検査証記録事項」を正とします**。
  同じ内容が大きく印字されており、実機で全QRを読み取れることを確認しています
- 券面QRの構成は**実機サンプル6台分からの推定**で、国土交通省の公式仕様書による
  裏付けは取れていません

**正確な現状は [`PROGRESS.md`](PROGRESS.md) の「未解決の課題・ブロッカー」を参照してください。**
このリストは要約で、更新が遅れることがあります。

---

## 業務システムへの組み込み

**iframe + `postMessage`** で組み込みます。業務システム側は `<iframe allow="camera">` を
置いて `postMessage` を受けるだけなので、**相手の技術スタックを問いません**
（PHP / Rails / .NET など）。カメラ制御やパーサの更新は、このアプリ側だけで完結します。

- **手順書**: [`docs/embedding.md`](docs/embedding.md) — 受け取り側の唯一の手順書です。
  実装するときはここを読んでください
- **動く見本**: `/embed-demo` — 受け取り側の参考実装
  （[`apps/web/src/app/embed-demo/page.tsx`](apps/web/src/app/embed-demo/page.tsx)）。
  自分自身を埋め込んでいるので、その場で動作を見てからコードを写せます

手順そのものは README には書きません（二重管理になり、ずれると受け取り側が誤った実装をします）。

---

## 配布方針

**npm パッケージとしては配布しません。** 接続先が言語混在の複数システムであり、
iframe 埋め込みの方が組み込みも更新も容易なためです。

- 実際の配布物は、`apps/web` を Vercel にデプロイした**iframe 埋め込み用の画面**です
- **外部との契約は `postMessage` で渡すメッセージの形式**であり、
  [`packages/handoff-contract`](packages/handoff-contract) が正です。
  `HANDOFF_SCHEMA_VERSION`（ペイロードの構造）と
  `EMBED_PROTOCOL_VERSION`（やり取りの手順）で版を管理しています
- `packages/*` は **モノレポ内部専用**です。`private: true` で、`exports` が
  TypeScript のソースを直接指しているのは**意図的**で、リポジトリ外から install しても
  動きません。事前ビルドなしで変更が即座に反映される利点を取っています
- **TypeScript の接続先には、install ではなくコピペで配ります。**
  [`docs/handoff-contract.ts`](docs/handoff-contract.ts) が型定義と検証関数を含む
  単一ファイルで、依存はありません。**このファイルが正からずれたら CI で赤くなります**
  （型・版数・取りうる値・振る舞いを突き合わせています）。TypeScript 以外の接続先向けには、
  検証すべきことの一覧を [`docs/embedding.md`](docs/embedding.md) §5 に置いています

将来 TypeScript の業務システムからコアだけを使いたくなった場合に必要な作業は、
`PROGRESS.md` の「コアの npm 配布は見送り」に残してあります。

---

## リポジトリ構成

pnpm workspaces によるモノレポです。

| パッケージ | 役割 | 技術 |
| --- | --- | --- |
| [`packages/shaken-parser`](packages/shaken-parser) | QRテキストのパース、型定義、Zodスキーマ | Pure TypeScript / Zod / Vitest |
| [`packages/handoff-contract`](packages/handoff-contract) | `postMessage` の契約（型・版数・メッセージ形式）と実行時検証 | Pure TypeScript / Zod / Vitest |
| [`apps/web`](apps/web) | UI、カメラ制御、業務システムへの引き渡し | Next.js 16 (App Router) / Tailwind CSS v4 / shadcn/ui |

パースロジックは `packages/shaken-parser` に閉じ込め、DOM・ブラウザAPIに依存させていません。
詳細は [`CLAUDE.md`](CLAUDE.md) の「設計原則」を参照してください。

---

## セットアップ

Node.js 22（[`.node-version`](.node-version) で固定）と pnpm 10.15.1
（`packageManager` で固定）が必要です。

```bash
pnpm install   # 依存関係のインストール
pnpm dev       # 開発サーバー（http://localhost:3000）
pnpm test      # テスト（Vitest）
```

カメラ（`getUserMedia`）は**セキュアコンテキストでしか動きません**。PCの `localhost` は
そのまま使えますが、スマホ実機で確認する場合は `pnpm dev:https` を使うか、
デプロイ先の正規HTTPS URLで確認してください。

**コマンド一覧・前提環境・変更の進め方の正は [`CLAUDE.md`](CLAUDE.md) です。**

---

## セキュリティ方針

車検証には車台番号・所有者情報など、**個人情報および車両を一意に特定できる情報**が
含まれます。これらを不必要にネットワークへ流さないため、
**QRの読み取りからパース・検証まで、すべてブラウザ内で完結**させています。

- 生のQRテキストや車検証の内容を、パースのためにサーバーへ送信しません
- カメラ映像・撮影画像をサーバーへアップロードしません
- 引き渡すのは業務上必要と確認された項目のみで、生のQRテキストは含めません
- ビルド出力は全ルートが静的（`○ (Static)`）で、サーバーサイド処理を持ちません。
  これは CI で毎回チェックされます

詳細は [`CLAUDE.md`](CLAUDE.md) の「設計原則 2」を参照してください。

---

## ドキュメントの地図

| ファイル | 内容 | 読む人 |
| --- | --- | --- |
| [`README.md`](README.md) | 全体像・できること／できないこと | 全員 |
| [`docs/embedding.md`](docs/embedding.md) | 業務システムへの組み込み手順 | 接続先の開発者 |
| [`docs/handoff-contract.ts`](docs/handoff-contract.ts) | 型定義と検証関数（コピペ用・依存なし） | 接続先の開発者（TypeScript） |
| [`CLAUDE.md`](CLAUDE.md) | 設計原則・構成・コマンド・規約 | 開発者 / AIエージェント |
| [`PROGRESS.md`](PROGRESS.md) | 現在地（現在のフェーズ・次にやること・未解決の課題）と作業ログの索引 | 開発者 |
| [`docs/worklog/`](docs/worklog/) | 作業ログの全文（月別） | 開発者（経緯をたどるとき） |
| [`docs/decisions.md`](docs/decisions.md) | 技術的判断の記録（なぜこうなっているか） | 開発者（設計を変えるとき） |
| [`.github/workflows/ci.yml`](.github/workflows/ci.yml) | CI のカバー範囲 | 開発者 |

CI は型チェック・Lint・テスト・ビルドを push / PR ごとに実行しますが、
**カバー範囲は均一ではありません**（`apps/web` のテストは**純粋関数だけ**が対象で、
画面・カメラ・QRデコードには一切触れていません。`packages/*` に Lint がありません）。
内訳は `ci.yml` 冒頭の表にあります。

---

## ライセンス

社内利用を前提とした非公開のソフトウェアです（`UNLICENSED`）。
社外への配布・公開は想定していません。
