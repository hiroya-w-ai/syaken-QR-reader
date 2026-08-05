import { afterEach, describe, expect, it } from "vitest";

import { getAllowedParentOrigins } from "@/lib/embed";

/**
 * `getAllowedParentOrigins()` の固定。
 *
 * この関数は**どのオリジンからの埋め込み・メッセージを受け付けるかを決める
 * セキュリティ境界**にあたる。判定を誤ると、悪意あるサイトがこの画面を埋め込んで
 * 利用者に車検証を読み取らせ、データを取得できてしまう。
 * CSP の `frame-ancestors`（`next.config.ts`）が二重防御になっている。
 * **両者は解釈を `src/lib/allowed-origins.ts` で共有している**ので、
 * 片方だけ書式のゆれを吸収する、といった食い違いは起きない
 * （解釈の規則そのものは `allowed-origins.test.ts` で固定してある）。
 *
 * ## このテストが固定していないこと（重要）
 *
 * `NEXT_PUBLIC_` で始まる変数は、本番では **Next.js がビルド時に値を埋め込む**。
 * 実行時に `process.env` を読むわけではない。したがってここで固定できるのは
 * **カンマ区切り文字列の分割ロジックと `window` の扱い**だけで、
 * 「本番のビルドに正しい値が埋め込まれているか」は一切保証しない。
 *
 * 本番の埋め込み挙動は、次の2つでしか確認できない。
 *
 * - デプロイ後に実際のレスポンスヘッダ（CSP の `frame-ancestors`）を見る
 * - 別オリジンから実際に埋め込んでハンドシェイクを試す
 *
 * **「テストが通っているから本番も大丈夫」とは読まないこと。**
 * 環境変数を変えたら再デプロイが要る点も同じ理由による（`PROGRESS.md` の
 * 「実際の業務システムからの接続が未実施」を参照）。
 */

const ENV_KEY = "NEXT_PUBLIC_ALLOWED_PARENT_ORIGINS";

/** テスト用のオリジン。`window.location.origin` のスタブに使う */
const SELF_ORIGIN = "https://reader.example.com";

const originalEnv = process.env[ENV_KEY];

/**
 * 環境変数を差し替える。値が `undefined` なら未設定にする。
 *
 * 各テストのあとに {@link restoreEnv} で必ず戻すこと。漏れると
 * 実行順によって結果が変わるテストになる。
 */
function setEnv(value: string | undefined): void {
  if (value === undefined) {
    delete process.env[ENV_KEY];
    return;
  }
  process.env[ENV_KEY] = value;
}

function restoreEnv(): void {
  setEnv(originalEnv);
}

/**
 * `window` の最小スタブを置く。
 *
 * `getAllowedParentOrigins()` が触るのは `window.location.origin` だけなので、
 * jsdom を入れずにこれで足りる（`vitest.config.ts` の `environment: 'node'`）。
 * 参照する範囲が広がったら、その時点で jsdom の導入を検討する。
 */
function stubWindow(origin: string): void {
  (globalThis as { window?: unknown }).window = {
    location: { origin },
  };
}

function removeWindow(): void {
  delete (globalThis as { window?: unknown }).window;
}

afterEach(() => {
  restoreEnv();
  removeWindow();
});

describe("getAllowedParentOrigins（window がある = ブラウザ側）", () => {
  it("環境変数が未設定なら、自分自身のオリジンだけを返す", () => {
    stubWindow(SELF_ORIGIN);
    setEnv(undefined);

    expect(getAllowedParentOrigins()).toEqual([SELF_ORIGIN]);
  });

  it("空文字が設定されていても、自分自身のオリジンだけを返す", () => {
    stubWindow(SELF_ORIGIN);
    setEnv("");

    expect(getAllowedParentOrigins()).toEqual([SELF_ORIGIN]);
  });

  it("カンマ区切りの複数指定を分割する", () => {
    stubWindow(SELF_ORIGIN);
    setEnv("https://a.example.com,https://b.example.com");

    expect(getAllowedParentOrigins()).toEqual([
      SELF_ORIGIN,
      "https://a.example.com",
      "https://b.example.com",
    ]);
  });

  it("各要素の前後の空白を取り除く", () => {
    stubWindow(SELF_ORIGIN);
    setEnv("  https://a.example.com ,\thttps://b.example.com\n");

    expect(getAllowedParentOrigins()).toEqual([
      SELF_ORIGIN,
      "https://a.example.com",
      "https://b.example.com",
    ]);
  });

  it("空の要素を落とす（末尾カンマ・連続カンマ・空白だけの要素）", () => {
    stubWindow(SELF_ORIGIN);
    setEnv("https://a.example.com,,   ,https://b.example.com,");

    expect(getAllowedParentOrigins()).toEqual([
      SELF_ORIGIN,
      "https://a.example.com",
      "https://b.example.com",
    ]);
  });

  it("自分自身のオリジンを常に含む（/embed-demo が設定なしで動く条件）", () => {
    stubWindow(SELF_ORIGIN);
    setEnv("https://a.example.com");

    expect(getAllowedParentOrigins()).toContain(SELF_ORIGIN);
  });

  it("自分自身のオリジンは設定値より先に来る", () => {
    stubWindow(SELF_ORIGIN);
    setEnv("https://a.example.com");

    expect(getAllowedParentOrigins()[0]).toBe(SELF_ORIGIN);
  });

  it("設定していないオリジンは含まれない", () => {
    stubWindow(SELF_ORIGIN);
    setEnv("https://a.example.com");

    expect(getAllowedParentOrigins()).not.toContain("https://evil.example.com");
  });
});

describe("getAllowedParentOrigins（書式のゆれを吸収する）", () => {
  /**
   * 解釈の規則そのものは `allowed-origins.test.ts` で固定してある。
   * ここで見るのは、**セキュリティ境界の入口である `getAllowedParentOrigins()` が
   * その正規化を通しているか**（`event.origin` は正規化済みのオリジンなので、
   * 素の設定値と照合すると噛み合わない）。
   */
  it("末尾スラッシュ付きで設定しても event.origin と照合できる形になる", () => {
    stubWindow(SELF_ORIGIN);
    setEnv("https://a.example.com/");

    expect(getAllowedParentOrigins()).toContain("https://a.example.com");
  });

  it("パス付きで設定しても origin に丸められる", () => {
    stubWindow(SELF_ORIGIN);
    setEnv("https://a.example.com/vehicles/new");

    expect(getAllowedParentOrigins()).toEqual([
      SELF_ORIGIN,
      "https://a.example.com",
    ]);
  });

  it("解釈できない値は落ちるが、他の指定は生き残る", () => {
    stubWindow(SELF_ORIGIN);
    setEnv("example.com,https://a.example.com");

    expect(getAllowedParentOrigins()).toEqual([
      SELF_ORIGIN,
      "https://a.example.com",
    ]);
  });

  it("解釈できない値しか無ければ、自分自身だけになる（許可は広がらない）", () => {
    stubWindow(SELF_ORIGIN);
    setEnv("example.com,*");

    expect(getAllowedParentOrigins()).toEqual([SELF_ORIGIN]);
  });
});

describe("getAllowedParentOrigins（window が無い = サーバー側）", () => {
  it("自分自身のオリジンを含めない", () => {
    removeWindow();
    setEnv("https://a.example.com");

    expect(getAllowedParentOrigins()).toEqual(["https://a.example.com"]);
  });

  it("環境変数も未設定なら空になる", () => {
    removeWindow();
    setEnv(undefined);

    expect(getAllowedParentOrigins()).toEqual([]);
  });
});
