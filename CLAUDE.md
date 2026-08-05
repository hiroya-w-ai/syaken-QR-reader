# CLAUDE.md

電子車検証（2023年1月導入）の券面QRコードを読み取り、車両登録を行うWebアプリケーション。

全体像・できること／できないこと・配布方針は [`README.md`](./README.md) を参照する。

## 進捗の記録（必須）

記録は3つのファイルに分かれている。**現在地は [`PROGRESS.md`](./PROGRESS.md) だけ**で、
過去の記録は別ファイルに置く。`PROGRESS.md` は毎セッション読まれるため、
大きさがそのまま固定コストになる（**500行以下 / 40KB以下**に保つ）。

| ファイル | 何が入っているか | いつ読むか |
| --- | --- | --- |
| [`PROGRESS.md`](./PROGRESS.md) | 現在のフェーズ / 次にやること / 未解決の課題・ブロッカー / マイルストーン / 検証状況 / 作業ログの索引 | **着手時に必ず** |
| [`docs/worklog/YYYY-MM.md`](./docs/worklog/) | 作業ログの全文（月別・新しいものが上） | 索引から目当てのログへ飛ぶとき |
| [`docs/decisions.md`](./docs/decisions.md) | 非自明な設計判断の一覧（日付順の表） | 既存の設計判断を変えるとき / なぜこうなっているか分からないとき |

**着手時**: `PROGRESS.md` の「現在のフェーズ」「次にやること」「未解決の課題・ブロッカー」を確認する。
`docs/` 配下は必要になったときだけ開く。

**完了時**: 以下をすべて更新してから作業を終える。**`PROGRESS.md` だけを更新して終わらせないこと。**

1. `docs/worklog/YYYY-MM.md` の**先頭**に `## YYYY-MM-DD — 見出し` でエントリを追記
   （**何を**変えたかと**なぜ**そうしたか。その月のファイルが無ければ作る）
2. `PROGRESS.md` の「作業ログ」に**索引を1行追加**（新しいものを上）。
   形式は `- YYYY-MM-DD — [見出し](docs/worklog/YYYY-MM.md#アンカー)`
   （アンカーは見出しを小文字化し、記号を取り除き、空白を `-` に置き換えたもの）
3. 非自明な設計判断をしたら `docs/decisions.md` の表の**末尾**に1行追加
4. `PROGRESS.md` の「マイルストーン」の状態（✅ / 🚧 / ⬜ / ⛔）
5. `pnpm test` / `typecheck` / `lint` / `build` を実行し `PROGRESS.md` の「検証状況」の結果と確認日
6. ブロッカーの解消・発生を `PROGRESS.md` の「未解決の課題・ブロッカー」に反映
   （解消したものは「いつ・何で解消したか」の1行に畳み、詳細は作業ログへのリンクに譲る）
7. `PROGRESS.md` 冒頭の「最終更新 / 現在のフェーズ / 次にやること」

対象となる変更: 機能実装、設計・構成の変更、依存やツールチェーンの変更、ブロッカーの発生・解消。
タイプミス修正やコメントの整形だけなら更新不要。

**索引（2）を忘れないこと。** 本文だけ足すと `PROGRESS.md` からそのログに辿り着けない。

いずれのファイルにも実在する車台番号・自動車登録番号・所有者情報を書かないこと（設計原則 2・3）。

## リポジトリ構成

pnpm workspaces によるモノレポ。将来的にモバイルアプリ（React Native 等）や他システムからコアロジックを再利用することを前提とした構成。

```
.
├── packages/
│   ├── shaken-parser/     # 電子車検証QRのパース・検証ロジック（Pure TypeScript）
│   └── handoff-contract/  # 業務システムへの引き渡し契約と、その実行時検証
└── apps/
    └── web/               # Next.js (App Router) 製のWebアプリ
```

| パッケージ | 名前 | 役割 | 技術 |
| --- | --- | --- | --- |
| `packages/shaken-parser` | `@syaken/shaken-parser` | QRテキストのパース、型定義、Zodスキーマ | Pure TypeScript / Zod / Vitest |
| `packages/handoff-contract` | `@syaken/handoff-contract` | `postMessage` の契約（ペイロードの型・版数・メッセージ形式）と Zod による実行時検証 | Pure TypeScript / Zod / Vitest |
| `apps/web` | `@syaken/web` | UI、カメラ制御、業務システムへの引き渡し | Next.js 16 (App Router) / Tailwind CSS v4 / shadcn/ui / Lucide React |

**外部との契約は `packages/handoff-contract` が正。** ペイロードの形・版数・メッセージの型を
変えるときはここを直す。`apps/web` に残っているのは組み立てロジックと React フックだけで、
契約そのものは持たない。接続先へは npm ではなく `docs/handoff-contract.ts`
（コピペ用の写し）を配る。

`apps/web` には create-next-app が生成した `AGENTS.md` があり、Next.js 16 の破壊的変更について
`node_modules/next/dist/docs/` を参照するよう指示している。App Router 配下のコードを書く前に必ず確認する。

### `packages/*` はソース公開型の内部パッケージ

`packages/shaken-parser` と `packages/handoff-contract` は同じ構成で、
`exports` が `src/index.ts` を指しており、実行コードのトランスパイルは各アプリのバンドラ
（Next.js の Turbopack など）に任せる。事前ビルドなしで変更が即座に反映される。

そのため以下の制約がある。

- **パッケージ内の相対 import は拡張子を付けない**（`from './types'`）。
  `./types.js` 形式は Turbopack / Metro が `.ts` に解決できずビルドが落ちる。
- `pnpm build` は JS を出力せず、外部参照用の型定義（`dist/*.d.ts`）のみを出力する。
- 公開APIは `src/index.ts` からのみ export する。`apps/web` から `@syaken/shaken-parser/src/...`
  のような深いパスを直接 import しないこと。
- DOM・ブラウザAPI・Node の組み込みモジュールに依存しないこと。`tsconfig.json` の
  `lib` から DOM を外してあるので、型レベルで防げる。
- 新しいアプリから利用する場合、そのバンドラでワークスペースパッケージのTSソースが
  トランスパイルされる設定になっているか確認する（`apps/web` では `next.config.ts` の
  `transpilePackages` に明示している）。

## 設計原則

### 1. パースロジックは `packages/shaken-parser` に閉じ込める

- **純粋なパースロジックは `packages/shaken-parser` にのみ実装する。** 画面・DOM・ブラウザAPIに一切依存させないこと。
- 以下は `shaken-parser` から参照禁止：
  - `window` / `document` / `navigator` / `localStorage` などのブラウザグローバル
  - React / Next.js / DOMライブラリ
  - `fs` / `path` などの Node.js 組み込みモジュール
  - QRのデコードライブラリそのもの（カメラ映像 → 文字列 の変換は `apps/web` の責務）
- `shaken-parser` の入力は**すでにデコードされた文字列（`string[]`）**、出力は**プレーンなオブジェクト**のみ。この境界を守ることで、React Native / CLI / サーバーサイドのいずれからも同じコードで再利用できる。
- 逆に、`apps/web` 側に車検証フォーマットの知識（フィールドの区切り位置、コード値の意味など）を書かないこと。UIは `shaken-parser` の返す型付きデータを表示するだけにする。

### 2. パース・解析はクライアントサイドで完結させる（セキュリティ方針）

車検証には車台番号・所有者情報など、個人情報および車両を一意に特定できる情報が含まれる。これらを不必要にネットワークへ流さない。

- **QRの読み取りからパース・検証まで、すべてブラウザ内（クライアントサイド）で完結させる。** 生のQRテキストや車検証の内容を、パースのためにサーバーへ送信してはならない。
- `shaken-parser` はサーバー／クライアント双方で動作するが、`apps/web` からは**クライアントコンポーネントとして呼び出す**。Server Action や API Route にQRテキストを渡す実装を追加しないこと。
- 外部API・解析サービス・ログ収集サービスへ車検証データを送信しない。エラーレポートを送る場合も、車台番号・登録番号・所有者情報はマスクする。
- `console.log` に車検証データをそのまま出力しない（開発時のみ、明示的なデバッグフラグの下で行う）。
- カメラ映像・撮影画像をサーバーへアップロードしない。デコードは端末上で行う。
- 車両登録のためにサーバーへ送信するのは、**業務上必要と確認された項目のみ**に限定する。送信項目を増やす際は明示的なレビューを必要とする。

### 3. パースロジックは TDD で構築する

`packages/shaken-parser` の実装は必ず以下のサイクルで進める。

1. **Red**: 期待する入出力をテスト（`tests/*.test.ts`）に書き、失敗することを確認する
2. **Green**: テストが通る最小限の実装を書く
3. **Refactor**: テストが通り続けることを確認しながら整理する

- 実装を先に書いてから後付けでテストを書かないこと。
- 仕様が未確定なケースは `it.todo(...)` として残し、「未実装であること」を可視化する。
- 実データに基づくテストケースを追加する場合、**実在する車台番号・登録番号・所有者情報をリポジトリにコミットしない。** テストフィクスチャは必ずダミー値に置き換えること。
- パースは例外を投げず、`ParseResult`（成功／失敗の判別可能なユニオン）で返す。異常なQRを読ませても落ちないことをテストで担保する。

## 前提環境

- Node.js **22**（`.node-version` で固定。CI もこのファイルを読むので、ローカルと CI で同じ版になる）。
  `package.json` の `engines` は `>=20.9.0` のままだが、これは Next.js 16 が要求する**下限の宣言**で、
  実際に検証している版とは別物
- pnpm 10.15.1（`package.json` の `packageManager` で固定。corepack 経由で自動選択される）

fnm / nvm を使っている場合は、リポジトリ直下で `fnm use`（`nvm use`）すると `.node-version` が読まれる。

## コマンド

すべてリポジトリルートから実行する。

```bash
pnpm install          # 依存関係のインストール
pnpm dev              # Webアプリの開発サーバー起動
pnpm dev:https        # 同上（自己署名HTTPS）。実機のカメラ確認に使う
pnpm test             # 全パッケージのテスト実行（Vitest）
pnpm typecheck        # 全パッケージの型チェック
pnpm lint             # Lint
pnpm build            # 全パッケージのビルド
```

`typecheck` / `lint` / `test` / `build` は GitHub Actions（`.github/workflows/ci.yml`）でも
push / PR ごとに流れる。**ただしカバー範囲は均一ではない**（`apps/web` のテストは
**純粋関数だけ**でコンポーネントには一切触れておらず、`packages/*` に Lint が無い）。
内訳は `ci.yml` 冒頭の表を参照。
実機でのカメラ読み取り・iframe 埋め込みは CI では代替できないので、引き続き手動で確認する。

## 変更の進め方

**`main` への直接 push はできない**（ruleset「CI Check」）。次の流れで進める。

```bash
git switch -c <branch>     # main で直接コミットしない
# 変更 → コミット
git push -u origin <branch>
gh pr create               # PR を作ると CI（pull_request トリガー）が走る
# verify が緑になったらマージ
```

- `verify` が緑でないとマージできない。ブランチが `main` より古い場合も通らないため、
  その時は `main` を取り込んでから push し直す
- 承認は0人でよいので、1人でもそのままマージできる
- force-push と `main` の削除は禁止されている

`getUserMedia`（カメラ）はセキュアコンテキストでしか動かない。

- **PCで確認する場合**: `pnpm dev` で `http://localhost:3000`。localhost はセキュアコンテキスト扱いなので、
  内蔵カメラがそのまま使える。
- **スマホ実機で確認する場合**: `http://192.168.x.x:3000` はセキュアコンテキストではないため使えない。
  `pnpm dev:https` を使う（初回は mkcert のCAインストールでパスワードを求められる）。
  ただし生成される証明書のSANは `localhost 127.0.0.1 ::1` のみでLAN IPを含まないため、
  スマホからは証明書警告を手動で通す必要がある。警告を避けたい場合はトンネル
  （cloudflared / ngrok）で正規のHTTPS URLを使う方が確実。

`packages/shaken-parser` のみをウォッチしながら開発する場合：

```bash
pnpm --filter @syaken/shaken-parser test:watch
```

`pnpm build` は依存関係の順序（parser → web）で実行される。

## 実装ステータス

最新の状況・マイルストーンは [`PROGRESS.md`](./PROGRESS.md)、作業ログの全文は
[`docs/worklog/`](./docs/worklog/) を参照する（このファイルには重複して書かない）。

> **注意**: 券面QRのフィールド構成は、実機サンプル**4台分**（登録車2台・軽自動車2台）から
> 確定させたもので、国土交通省の公式仕様書による裏付けはまだ取れていない
> （`packages/shaken-parser/src/index.ts` の `VEHICLE_BLOCK_INDEX` / `REGISTRATION_BLOCK_INDEX`）。
> レコードはブロックに分かれており、**ブロックヘッダの長さが車両区分で異なる**
> （登録車は `2` の1項目、軽自動車は `K` + ブロック番号の2項目）。
> 輸入車・旧車などで前提が崩れる可能性があるため、フィールド位置や値の解釈を変える際は、
> 推測で直さず実機サンプルで確認してから TDD で進めること。
> 未検証の論点は `PROGRESS.md` の「未解決の課題・ブロッカー」に一覧がある。

## コーディング規約

- TypeScript は `strict` 有効。`any` を使わない。外部入力は Zod でバリデーションする。
- `shaken-parser` の公開APIは `src/index.ts` からのみ export する。
- 日付は内部的に ISO 8601（`YYYY-MM-DD` / 年月なら `YYYY-MM`）に正規化して保持する。
  券面QRは西暦下2桁で符号化されており、桁の補完は `shaken-parser` の責務。
- 車検証の項目名は日本語の正式名称をコメントで併記する（例: `chassisNumber` → 車台番号）。
