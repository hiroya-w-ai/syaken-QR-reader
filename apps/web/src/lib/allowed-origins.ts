/**
 * 埋め込みを許可する親のオリジンの解釈。
 *
 * **`NEXT_PUBLIC_ALLOWED_PARENT_ORIGINS` を読み解くのは、このファイルだけ。**
 * 次の2箇所が同じ結果を使う。
 *
 * | 使う場所 | 何に使うか |
 * | --- | --- |
 * | `next.config.ts` | CSP `frame-ancestors`（誰がこの画面を埋め込めるか） |
 * | `src/lib/embed.ts` | `postMessage` の `event.origin` 検証（誰の指示を受け付けるか） |
 *
 * かつては両方が同じ分割コードを**別々に持っていて**、解釈が食い違っていた。
 * CSP の `frame-ancestors` は**パスを見ない**ので `https://example.com/` でも通るのに、
 * `event.origin`（`https://example.com`）との照合は文字列の完全一致なので落ちる。
 * 結果、**iframe は普通に表示されるのに送信だけできず、コンソールにも何も出ない**という
 * 一番気付きにくい壊れ方をした（2026-08-06 の別オリジン検証で発見）。
 * 解釈を1箇所にまとめたうえで `new URL()` に正規化させ、罠そのものを無くしてある。
 *
 * **セキュリティ境界なので、ここでやるのは「同じオリジンを同じものとして扱う」ことだけ。**
 * 許可の範囲を広げる仕組み（サブドメインのワイルドカードなど）は足さない。
 *
 * このファイルは `next.config.ts`（ビルド時の Node）からも読まれるため、
 * **React にも `"use client"` にも DOM にも依存しないこと。**
 */

/**
 * 親のオリジンとして受け付けるスキーム。
 *
 * この画面を `<iframe>` に埋め込める相手は Web ページだけなので、
 * `http:` / `https:` 以外は書き間違いとみなす。`javascript:` や `data:` を
 * 弾く効果もある（いずれも `new URL()` は通してしまう）。
 */
const ALLOWED_SCHEMES: ReadonlySet<string> = new Set(["http:", "https:"]);

export interface AllowedParentOrigins {
  /** オリジンへ正規化できたもの。重複は取り除いてある */
  readonly origins: readonly string[];
  /** オリジンとして解釈できず、落としたもの（設定に書かれたままの文字列） */
  readonly invalid: readonly string[];
}

/**
 * カンマ区切りの設定値を、正規化済みのオリジンの一覧にする。
 *
 * `new URL()` に解釈させているので、次はすべて同じオリジンになる。
 * **末尾のスラッシュだけを削る対症療法にしない**のは、パス付きが同じ罠にかかるため。
 *
 * ```text
 * https://example.com/        → https://example.com
 * https://example.com/app     → https://example.com
 * HTTPS://Example.COM         → https://example.com
 * https://example.com:443     → https://example.com
 * ```
 *
 * **解釈できない値（`example.com` / `not a url` / `//example.com`）は落とす。**
 * 例外は外へ出さない — 設定の書き損じでアプリが起動しなくなる方が困るため。
 * ただし黙って落とすと「相手が埋め込めない」という**原因の見えない失敗**になるので、
 * 落としたものは {@link AllowedParentOrigins.invalid} で返し、
 * **`next.config.ts` がビルド時に警告を出す**（人が見るのはビルドログなので、そこが効く）。
 * ブラウザ側では警告しない — 呼ばれるたびに出るうえ、利用者には何もできない。
 */
export function parseAllowedParentOrigins(
  raw: string | undefined,
): AllowedParentOrigins {
  const origins: string[] = [];
  const invalid: string[] = [];

  for (const entry of (raw ?? "").split(",")) {
    const trimmed = entry.trim();
    if (trimmed.length === 0) continue;

    const origin = toOrigin(trimmed);
    if (origin === null) {
      invalid.push(trimmed);
      continue;
    }
    if (!origins.includes(origin)) origins.push(origin);
  }

  return { origins, invalid };
}

/** オリジンへ正規化する。解釈できなければ `null`（例外は投げない） */
function toOrigin(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }

  if (!ALLOWED_SCHEMES.has(url.protocol)) return null;

  // `*` はホスト名として妥当な文字なので `new URL()` を素通りするが、**CSP では
  // サブドメインのワイルドカードとして解釈される**一方、`event.origin` との照合では
  // 絶対に一致しない。通すと CSP だけが緩み、この関数が潰したはずの
  // 「2箇所で解釈が違う」状態を作り直してしまう（しかも許可を広げる方向に）
  if (url.hostname.includes("*")) return null;

  // http / https の `origin` は必ず `scheme://host[:port]` になり、空白も `;` も
  // 含まない。CSP ヘッダへそのまま並べても、ディレクティブを壊すことはない
  return url.origin;
}

/**
 * 環境変数を読んで解釈する。
 *
 * **`process.env.NEXT_PUBLIC_ALLOWED_PARENT_ORIGINS` を書くのはここ1箇所だけ。**
 * 変数名を2箇所に書くと、片方だけ書き間違えたときに沈黙して噛み合わなくなる。
 */
export function readAllowedParentOrigins(): AllowedParentOrigins {
  // NEXT_PUBLIC_ 変数はビルド時に値が埋め込まれるため、静的に参照する必要がある
  // （`process.env[key]` のような動的アクセスにすると置き換えられない）
  return parseAllowedParentOrigins(process.env.NEXT_PUBLIC_ALLOWED_PARENT_ORIGINS);
}
