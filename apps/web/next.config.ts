import type { NextConfig } from "next";

import { readAllowedParentOrigins } from "./src/lib/allowed-origins";

/**
 * 埋め込みを許可する親のオリジン。
 *
 * **解釈は `src/lib/allowed-origins.ts` に一本化してある。**
 * `src/lib/embed.ts`（`event.origin` の検証）も同じものを使うので、
 * 「CSP は通るのに `event.origin` で弾かれる」という食い違いは起きない。
 */
const { origins: allowedParentOrigins, invalid } = readAllowedParentOrigins();

/**
 * 解釈できなかった値は**ビルドログで知らせる**。
 *
 * 黙って落とすと「相手が埋め込めない」という安全側の失敗になるが、
 * 症状（白紙 + CSP 違反）から設定の書き損じには辿り着きにくい。
 * 人が見るのはビルドログなので、ここで出すのが一番効く。
 */
if (invalid.length > 0) {
  console.warn(
    `\n⚠ NEXT_PUBLIC_ALLOWED_PARENT_ORIGINS: オリジンとして解釈できない値を無視しました\n` +
      invalid.map((value) => `    ${value}\n`).join("") +
      `  スキームから書いてください（例: https://example.co.jp）。\n` +
      `  無視された相手は、この画面を <iframe> に埋め込めません。\n`,
  );
}

/**
 * 誰がこの画面を `<iframe>` に埋め込めるか。
 *
 * この画面は車検証を読み取らせるものなので、埋め込み元を制限しないと、
 * 悪意あるサイトが利用者に読み取らせて車検証データを取得できてしまう
 * （CLAUDE.md 設計原則 2）。**未設定なら自分自身からの埋め込みだけ**を許す。
 *
 * `'self'` を常に含めているのは、組み込みの参考実装（`/embed-demo`）が
 * 自分自身を埋め込んで動作を確認できるようにするため。同一オリジンなので
 * 攻撃者がここに置くことはできず、安全性は下がらない。
 */
const frameAncestors = ["'self'", ...allowedParentOrigins].join(" ");

const nextConfig: NextConfig = {
  /**
   * どちらも TypeScript のソースをそのまま公開しているワークスペース内パッケージ
   * （Just-in-Time package）。事前ビルドなしで変更が即座に反映される。
   *
   * Next.js 16 の Turbopack はワークスペースパッケージを自動でトランスパイル
   * するため必須ではないが、ソース公開が前提であることを明示するために
   * 明示的に指定しておく（webpack ビルドや Pages Router へ切り替えた場合の保険）。
   */
  transpilePackages: ["@syaken/shaken-parser", "@syaken/handoff-contract"],

  headers() {
    return Promise.resolve([
      {
        source: "/:path*",
        headers: [
          {
            key: "Content-Security-Policy",
            value: `frame-ancestors ${frameAncestors}`,
          },
          {
            // 遷移先へこの画面のURLを渡さない。URLに車検証データは載せない方針だが、
            // 万一の漏れを構成レベルでも塞いでおく（CLAUDE.md 設計原則 2）
            key: "Referrer-Policy",
            value: "no-referrer",
          },
        ],
      },
    ]);
  },
};

export default nextConfig;
