import type { NextConfig } from "next";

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
};

export default nextConfig;
