import type { NextConfig } from "next";

/**
 * 埋め込みを許可する親のオリジン。
 *
 * `src/lib/embed.ts` と同じ環境変数を見ている。片方だけ設定しても機能しないよう、
 * 意図的に同一の変数にしている。
 */
const allowedParentOrigins = (process.env.NEXT_PUBLIC_ALLOWED_PARENT_ORIGINS ?? "")
  .split(",")
  .map((origin) => origin.trim())
  .filter((origin) => origin.length > 0);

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
   * `@syaken/shaken-parser` は TypeScript のソースをそのまま公開している
   * ワークスペース内パッケージ（Just-in-Time package）。事前ビルドなしで
   * parser の変更が即座に反映される。
   *
   * Next.js 16 の Turbopack はワークスペースパッケージを自動でトランスパイル
   * するため必須ではないが、ソース公開が前提であることを明示するために
   * 明示的に指定しておく（webpack ビルドや Pages Router へ切り替えた場合の保険）。
   */
  transpilePackages: ["@syaken/shaken-parser"],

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
