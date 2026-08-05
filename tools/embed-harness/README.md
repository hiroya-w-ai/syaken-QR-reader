# 埋め込み検証ハーネス（業務システムの代役）

**リーダーを「別オリジンから」`<iframe>` に埋め込み、許可リストが効いていることを確かめるための検証用ページ。**
`apps/web` の外に置いてあり、ビルド・デプロイには含まれない。

`/embed-demo`（同一オリジン）では CSP の `'self'` の経路しか通らないため、
`NEXT_PUBLIC_ALLOWED_PARENT_ORIGINS` の分岐は一度も実行されない。
ポートが違えば別オリジンなので、`localhost:3001` からリーダー（`localhost:3000`）を
埋め込めば、本番と同じ経路を通せる。

**`docs/embedding.md` §2・§5 のサンプルコードをそのまま貼ってある**ので、
配っているサンプルが実際に動くかどうかの検証装置も兼ねている。
素の HTML + JavaScript なのは、接続先（PHP / Rails / .NET）に近づけるため。

## 使い方

```bash
# 1. リーダー側。apps/web/.env.local に許可するオリジンを書いて dev サーバーを起動
echo 'NEXT_PUBLIC_ALLOWED_PARENT_ORIGINS=http://localhost:3001' > apps/web/.env.local
pnpm dev                                   # → http://localhost:3000

# 2. 親（業務システムの代役）。別ターミナルで
node tools/embed-harness/serve.mjs 3001    # → http://localhost:3001
```

`http://localhost:3001` を開くと、ハンドシェイクの記録・受け取った `vehicle`・
`parseHandoffPayload()` の判定結果が画面に出る。

- リーダーのオリジンは `?reader=http://localhost:3000` で切り替えられる
- **許可していないオリジンからの埋め込みを試す**には、同じサーバーを別ポートで上げる
  （`node tools/embed-harness/serve.mjs 3002`）。CSP `frame-ancestors` でブロックされる
- `.env.local` は dev サーバーの起動時に読まれるので、**変更したら再起動する**

## 依存を持たない

- 静的サーバーは Node の標準モジュールだけで書いてある（`serve.mjs`）
- `/handoff-contract.js` は `docs/handoff-contract.ts`（接続先へ配る写しそのもの）を
  リクエストのたびに型除去して返す。生成物をコミットすると写しが3つになってずれるため、
  ファイルには落とさない
