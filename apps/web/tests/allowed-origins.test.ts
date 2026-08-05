import { describe, expect, it } from "vitest";

import { parseAllowedParentOrigins } from "@/lib/allowed-origins";

/**
 * `parseAllowedParentOrigins()` の固定。
 *
 * **`NEXT_PUBLIC_ALLOWED_PARENT_ORIGINS` を読み解くのはこの関数だけ**で、
 * CSP の `frame-ancestors`（`next.config.ts`）と `postMessage` の
 * `event.origin` 検証（`src/lib/embed.ts`）の両方がこの結果を使う。
 * かつては両者が別々に解釈していて、**末尾のスラッシュ1つで
 * 「CSP は通るのに `event.origin` で弾かれる」**という一番気付きにくい壊れ方をした。
 *
 * ここで固定するのは**解釈の規則**であって、本番のビルドに正しい値が
 * 埋め込まれているかではない（`embed.test.ts` 冒頭の注意書きを参照）。
 */

describe("parseAllowedParentOrigins（正規化）", () => {
  it("末尾のスラッシュを吸収する", () => {
    expect(parseAllowedParentOrigins("https://example.com/").origins).toEqual([
      "https://example.com",
    ]);
  });

  it("パス付きの指定を origin へ丸める", () => {
    expect(
      parseAllowedParentOrigins("https://example.com/app/vehicles").origins,
    ).toEqual(["https://example.com"]);
  });

  it("スキームとホストの大文字小文字を正規化する", () => {
    expect(parseAllowedParentOrigins("HTTPS://Example.COM").origins).toEqual([
      "https://example.com",
    ]);
  });

  it("既定のポートを省く（https の :443 / http の :80）", () => {
    expect(
      parseAllowedParentOrigins("https://example.com:443,http://example.com:80")
        .origins,
    ).toEqual(["https://example.com", "http://example.com"]);
  });

  it("既定でないポートは残す", () => {
    expect(parseAllowedParentOrigins("http://localhost:3001").origins).toEqual([
      "http://localhost:3001",
    ]);
  });

  it("正規化の結果が同じものは1つにまとめる", () => {
    expect(
      parseAllowedParentOrigins(
        "https://example.com/,https://example.com/app,HTTPS://EXAMPLE.COM:443",
      ).origins,
    ).toEqual(["https://example.com"]);
  });

  it("クエリやフラグメントが付いていても origin だけを取る", () => {
    expect(
      parseAllowedParentOrigins("https://example.com/x?a=1#b").origins,
    ).toEqual(["https://example.com"]);
  });

  it("書かれた順序を保つ", () => {
    expect(
      parseAllowedParentOrigins("https://b.example.com/,https://a.example.com/")
        .origins,
    ).toEqual(["https://b.example.com", "https://a.example.com"]);
  });
});

describe("parseAllowedParentOrigins（解釈できない値）", () => {
  it.each([
    ["スキームが無い", "example.com"],
    ["URL ではない", "not a url"],
    ["スキーム相対", "//example.com"],
    ["空白だけのホスト", "https://"],
  ])("%s（%s）は落とす", (_label, value) => {
    const result = parseAllowedParentOrigins(value);

    expect(result.origins).toEqual([]);
    expect(result.invalid).toEqual([value]);
  });

  it.each([
    ["javascript:", "javascript:alert(1)"],
    ["mailto:", "mailto:someone@example.com"],
    ["file:", "file:///etc/passwd"],
    ["ftp:", "ftp://example.com"],
  ])("http / https 以外のスキーム（%s）は落とす", (_label, value) => {
    const result = parseAllowedParentOrigins(value);

    expect(result.origins).toEqual([]);
    expect(result.invalid).toEqual([value]);
  });

  /**
   * `*` はホスト名として妥当な文字なので `new URL()` を素通りする。
   * **CSP はこれをサブドメインのワイルドカードとして解釈する**のに対し、
   * `event.origin` との照合では絶対に一致しない。落とさないと
   * 「CSP だけが緩む」という、この関数が潰したはずの食い違いを作り直す。
   */
  it("ホスト名のワイルドカードは受け付けない（許可の範囲を広げる仕組みは無い）", () => {
    const result = parseAllowedParentOrigins("*,https://*.example.com,https://*");

    expect(result.origins).toEqual([]);
    expect(result.invalid).toEqual(["*", "https://*.example.com", "https://*"]);
  });

  it("解釈できない値が混ざっていても、正しい値は生き残る", () => {
    const result = parseAllowedParentOrigins(
      "example.com,https://ok.example.com/,not a url",
    );

    expect(result.origins).toEqual(["https://ok.example.com"]);
    expect(result.invalid).toEqual(["example.com", "not a url"]);
  });

  it("落とした値は設定に書かれたままの文字列で返す（ビルド時の警告に出すため）", () => {
    expect(parseAllowedParentOrigins("  example.com  ").invalid).toEqual([
      "example.com",
    ]);
  });

  it.each([
    "",
    " ",
    ",",
    ",,,",
    "https://a.example.com,",
    "\n\t",
    "://",
    "https:///",
    "%",
    "http://[",
    "'self'",
    "https://example.com https://other.example.com",
  ])("どんな文字列を渡しても例外を投げない（%j）", (value) => {
    expect(() => parseAllowedParentOrigins(value)).not.toThrow();
  });
});

describe("parseAllowedParentOrigins（未設定・空）", () => {
  it("undefined なら空になる", () => {
    expect(parseAllowedParentOrigins(undefined)).toEqual({
      origins: [],
      invalid: [],
    });
  });

  it("空文字なら空になる", () => {
    expect(parseAllowedParentOrigins("")).toEqual({ origins: [], invalid: [] });
  });

  it("空の要素は不正として数えない（末尾カンマ・連続カンマ・空白だけ）", () => {
    const result = parseAllowedParentOrigins("https://a.example.com,,   ,");

    expect(result.origins).toEqual(["https://a.example.com"]);
    expect(result.invalid).toEqual([]);
  });
});
