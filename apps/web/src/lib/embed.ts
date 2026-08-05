"use client";

/**
 * 業務システムへの iframe 埋め込み連携（`postMessage`）。
 *
 * このアプリを `<iframe>` で埋め込んだ業務システムへ、読み取った車両情報を渡す。
 * 相手のスタック（PHP / Rails / .NET など）を問わず組み込めるのが利点で、
 * パーサやカメラ制御の更新がこのアプリ側だけで完結する。
 *
 * **セキュリティ上、次の3つは必ず守ること。**
 *
 * 1. **埋め込み元の制限**: CSP の `frame-ancestors` で許可した相手だけが埋め込める
 *    （`next.config.ts`）。無制限だと、悪意あるサイトがこの画面を埋め込んで
 *    利用者に読み取らせ、車検証データを取得できてしまう
 * 2. **オリジンの検証**: 親から届くメッセージは `event.origin` を許可リストで
 *    照合してから扱う
 * 3. **送信先の明示**: 車両情報を載せたメッセージの `targetOrigin` には、
 *    検証済みの具体的なオリジンだけを指定する（`"*"` は使わない）
 *
 * 親側の実装例は `docs/embedding.md` を参照。
 */

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";

import type { HandoffTransport, ShakenHandoffPayload } from "./handoff";

/**
 * メッセージのプロトコルバージョン。
 *
 * メッセージの型や意味を変えたときに上げる。ペイロードの構造は
 * {@link ShakenHandoffPayload} 側の `schemaVersion` が持つので、こちらは
 * **やり取りの手順**の版数になる。
 *
 * **この値を変えたら `docs/embedding.md` §2「メッセージを受け取る」の
 * サンプルコードと §3「やり取りの流れ」も同じ作業の中で更新すること。**
 * あの文書は受け取り側の唯一の手順書で、ずれると業務システム側が
 * 誤った実装をすることになる。
 */
export const EMBED_PROTOCOL_VERSION = 1;

/** 子（このアプリ）から親へ送るメッセージ */
export type ReaderToParentMessage =
  /** 読み込みが完了した。ハンドシェイクの開始を促す（内容を持たない） */
  | { readonly type: "shaken-reader:ready"; readonly protocolVersion: number }
  /** ハンドシェイクが成立した */
  | { readonly type: "shaken-reader:connected"; readonly protocolVersion: number }
  /** 読み取った車両情報 */
  | {
      readonly type: "shaken-reader:result";
      readonly protocolVersion: number;
      readonly payload: ShakenHandoffPayload;
    };

/** 親から子（このアプリ）へ送るメッセージ */
export type ParentToReaderMessage = {
  readonly type: "shaken-reader:init";
  readonly protocolVersion: number;
};

/**
 * 埋め込みを許可する親のオリジン。
 *
 * `NEXT_PUBLIC_ALLOWED_PARENT_ORIGINS` にカンマ区切りで設定する。
 * `next.config.ts` の `frame-ancestors` も同じ変数を見ており、片方だけ設定した
 * 噛み合わない状態を作れないようにしている。
 *
 * 自分自身のオリジンは常に含める。組み込みの参考実装（`/embed-demo`）が
 * 自分自身を埋め込んで動作を確認できるようにするためで、同一オリジンなので
 * 攻撃者がそこに置くことはできない。
 */
export function getAllowedParentOrigins(): readonly string[] {
  // NEXT_PUBLIC_ 変数はビルド時に埋め込まれるため、静的に参照する必要がある
  const raw = process.env.NEXT_PUBLIC_ALLOWED_PARENT_ORIGINS ?? "";

  const configured = raw
    .split(",")
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);

  if (typeof window === "undefined") return configured;
  return [window.location.origin, ...configured];
}

/** 親から届いたメッセージが、扱ってよい形かを判定する */
function isParentMessage(data: unknown): data is ParentToReaderMessage {
  if (typeof data !== "object" || data === null) return false;

  const { type } = data as { type?: unknown };
  return type === "shaken-reader:init";
}

const NOOP_SUBSCRIBE = () => () => {};

/**
 * `<iframe>` に埋め込まれているかどうか。
 *
 * サーバー側では判定できないため、`useSyncExternalStore` でクライアント側の値を返す。
 */
function useIsEmbedded(): boolean {
  return useSyncExternalStore(
    NOOP_SUBSCRIBE,
    () => window.parent !== window,
    () => false,
  );
}

export interface EmbedHandoff {
  /** `<iframe>` に埋め込まれているか */
  readonly isEmbedded: boolean;
  /** ハンドシェイクが成立した親のオリジン。未成立なら `null` */
  readonly parentOrigin: string | null;
  /**
   * 車両情報を親へ渡す実装。
   *
   * ハンドシェイク未成立のときは `undefined`。呼び出し側はこれを
   * `ScanResultPanel` の `onHandoff` に渡す。未接続なら送信データを
   * 画面に表示するだけのデモ動作になる。
   */
  readonly send: HandoffTransport | undefined;
}

/**
 * 親とのハンドシェイクを確立し、車両情報を渡す手段を返す。
 *
 * 手順は次のとおり。親がまだ待ち受けていない場合に備えて子から先に声をかけるが、
 * **その最初の1通は内容を持たない**ため `"*"` でも情報は漏れない。
 * 車両情報を載せるメッセージは、検証済みのオリジンにしか送らない。
 *
 * ```text
 * 子 → 親  ready       （"*"。内容なし）
 * 親 → 子  init        （子は event.origin を許可リストで検証）
 * 子 → 親  connected   （検証済みオリジンへ）
 * 子 → 親  result      （検証済みオリジンへ。車両情報を含む）
 * ```
 */
export function useEmbedHandoff(): EmbedHandoff {
  const isEmbedded = useIsEmbedded();
  const [parentOrigin, setParentOrigin] = useState<string | null>(null);

  const handleMessage = useCallback((event: MessageEvent) => {
    // 許可していないオリジンからのメッセージは一切扱わない
    if (!getAllowedParentOrigins().includes(event.origin)) return;
    if (!isParentMessage(event.data)) return;

    setParentOrigin(event.origin);

    const connected: ReaderToParentMessage = {
      type: "shaken-reader:connected",
      protocolVersion: EMBED_PROTOCOL_VERSION,
    };
    window.parent.postMessage(connected, event.origin);
  }, []);

  useEffect(() => {
    if (!isEmbedded) return;

    window.addEventListener("message", handleMessage);

    // 親がまだ待ち受けていない場合に備えて、こちらから存在を知らせる。
    // 内容を持たないメッセージなので、送信先を絞らなくても情報は漏れない
    const ready: ReaderToParentMessage = {
      type: "shaken-reader:ready",
      protocolVersion: EMBED_PROTOCOL_VERSION,
    };
    window.parent.postMessage(ready, "*");

    return () => window.removeEventListener("message", handleMessage);
  }, [isEmbedded, handleMessage]);

  const send = useMemo<HandoffTransport | undefined>(() => {
    if (parentOrigin === null) return undefined;

    return (payload) => {
      const message: ReaderToParentMessage = {
        type: "shaken-reader:result",
        protocolVersion: EMBED_PROTOCOL_VERSION,
        payload,
      };
      // 検証済みのオリジンにだけ送る
      window.parent.postMessage(message, parentOrigin);
    };
  }, [parentOrigin]);

  return { isEmbedded, parentOrigin, send };
}
