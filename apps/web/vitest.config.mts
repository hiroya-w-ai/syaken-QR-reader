/*
 * 拡張子が `.mts` なのは、`apps/web/package.json` に `"type": "module"` が無く、
 * `.ts` のままだと vitest の設定ファイルが CJS として読み込まれて
 * `ERR_REQUIRE_ESM` で落ちるため（`packages/*` は `"type": "module"` なので `.ts`）。
 * アプリ側を ESM に切り替えるのは影響範囲が大きいので、拡張子で解決している。
 */
import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    // `tsconfig.json` の paths（`@/*` → `./src/*`）と揃える。
    // 片方だけ変えると、型は通るのにテストが解決できない状態になる
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  test: {
    /* 対象は純粋関数だけなので DOM は要らない。jsdom を入れずに済ませることで
       依存を1つ増やさない。`window` を参照する関数（getAllowedParentOrigins）は
       テスト側で最小限のスタブを置けば足りる。
       コンポーネントのテストを始めるときに、この判断を見直すこと。 */
    environment: "node",
    include: ["tests/**/*.test.ts"],
  },
});
