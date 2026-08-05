"use client";

/**
 * 組み込みの参考実装（受け取り側 / 親）。
 *
 * 業務システムがこのリーダーを `<iframe>` で埋め込み、`postMessage` で車両情報を
 * 受け取るまでの流れを、そのまま動く形で示す。**このページ自体が見本**なので、
 * 流用先ではここのコードを自分のシステムへ写して使う（`docs/embedding.md` も参照）。
 *
 * デモとして自分自身を埋め込んでいるため送信先は同一オリジンだが、
 * 実際の業務システムでは別オリジンになる。オリジンの検証の書き方は同じ。
 */

import {
  EMBED_PROTOCOL_VERSION,
  isReaderMessage,
  parseHandoffPayload,
} from "@syaken/handoff-contract";
import type { ShakenHandoffPayload } from "@syaken/handoff-contract";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link2, RotateCcw, TriangleAlert } from "lucide-react";

import { Button } from "@/components/ui/button";

/** リーダーの画面（このデモでは同一オリジンの `/`） */
const READER_PATH = "/";

interface LogEntry {
  id: number;
  direction: "受信" | "送信";
  type: string;
}

export default function EmbedDemoPage() {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const logIdRef = useRef(0);

  const [isConnected, setIsConnected] = useState(false);
  const [payload, setPayload] = useState<ShakenHandoffPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [log, setLog] = useState<readonly LogEntry[]>([]);

  const appendLog = useCallback((direction: LogEntry["direction"], type: string) => {
    logIdRef.current += 1;
    const entry: LogEntry = { id: logIdRef.current, direction, type };
    setLog((prev) => [...prev, entry]);
  }, []);

  /** 親側で `init` を送る。リーダーは `event.origin` を検証してから応答する */
  const sendInit = useCallback(() => {
    const readerWindow = frameRef.current?.contentWindow;
    if (readerWindow === null || readerWindow === undefined) return;

    // ★ targetOrigin に "*" を使わない。実際の業務システムではリーダーのオリジンを指定する
    readerWindow.postMessage(
      { type: "shaken-reader:init", protocolVersion: EMBED_PROTOCOL_VERSION },
      window.location.origin,
    );
    appendLog("送信", "shaken-reader:init");
  }, [appendLog]);

  const handleMessage = useCallback(
    (event: MessageEvent) => {
      // ★必須: リーダー以外からのメッセージは一切扱わない。
      //   実際の業務システムでは、ここをリーダーのオリジンと比較する
      if (event.origin !== window.location.origin) return;

      // ★必須: リーダー由来の形かを確かめる。`window` には拡張機能や他の
      //   ライブラリのメッセージも届く。ここではペイロードの中身までは見ない
      const message: unknown = event.data;
      if (!isReaderMessage(message)) return;

      appendLog("受信", message.type);

      switch (message.type) {
        case "shaken-reader:ready":
          // リーダーの読み込みが完了した。ハンドシェイクを開始する
          sendInit();
          break;

        case "shaken-reader:connected":
          setIsConnected(true);
          break;

        case "shaken-reader:result": {
          // ★必須: 届いたデータを**実際に検証してから**使う。
          //   型アサーションで受けるだけでは、形式が違っても気付けない
          const result = parseHandoffPayload(message.payload);

          if (!result.success) {
            setPayload(null);
            setError(
              result.error.code === "UNSUPPORTED_SCHEMA_VERSION"
                ? // 壊れているのではなく、こちらの更新が追いついていない。
                  // schemaVersion が上がるのは「受け取り側が壊れる変更」が
                  // 入ったときなので、既知の項目だけ拾って進めてはいけない
                  // （例: 版 1 → 2 で plateNumber が空文字になりうるようになった）
                  `${result.error.message}システム担当者へ連絡してください。`
                : // 形式が違う。リーダーの不具合か、別のものが紛れ込んでいる
                  `${result.error.message}（${(result.error.issues ?? []).join(" / ")}）`,
            );
            break;
          }

          // 業務システムではここで自分のフォームへ流し込む
          setError(null);
          setPayload(result.payload);
          break;
        }
      }
    },
    [appendLog, sendInit],
  );

  useEffect(() => {
    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [handleMessage]);

  const reload = () => {
    setIsConnected(false);
    setPayload(null);
    setError(null);
    setLog([]);
    logIdRef.current = 0;

    const frame = frameRef.current;
    if (frame !== null) frame.src = READER_PATH;
  };

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-col gap-6 p-6">
      <header className="flex flex-col gap-2">
        <h1 className="text-xl font-semibold tracking-tight">
          組み込みデモ（受け取り側）
        </h1>
        <p className="text-sm text-muted-foreground">
          業務システムがリーダーを <code className="font-mono">&lt;iframe&gt;</code>{" "}
          で埋め込み、<code className="font-mono">postMessage</code>{" "}
          で車両情報を受け取るまでの参考実装です。
          このページのコードをそのまま業務システムへ写して使えます。
        </p>
        {isConnected ? (
          <p className="flex items-center gap-2 text-xs text-muted-foreground">
            <Link2 className="size-3.5 shrink-0" aria-hidden />
            リーダーと接続済み
          </p>
        ) : (
          <p className="flex items-center gap-2 text-xs text-muted-foreground">
            <TriangleAlert className="size-3.5 shrink-0" aria-hidden />
            接続待ち。リーダーの読み込みが終わると自動でハンドシェイクします
          </p>
        )}
      </header>

      {/*
        allow="camera" は必須。これが無いと iframe 内でカメラ権限が下りず、
        読み取りができない。
      */}
      <iframe
        ref={frameRef}
        src={READER_PATH}
        allow="camera"
        title="電子車検証リーダー"
        className="h-[36rem] w-full rounded-lg border border-border"
      />

      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-medium">やり取りの記録</h2>
          <Button size="sm" variant="ghost" onClick={reload}>
            <RotateCcw aria-hidden />
            やり直す
          </Button>
        </div>
        {log.length === 0 ? (
          <p className="text-xs text-muted-foreground">まだやり取りはありません。</p>
        ) : (
          <ol className="divide-y divide-border rounded-lg border border-border">
            {log.map((entry) => (
              <li
                key={entry.id}
                className="flex items-center gap-3 p-2 px-3 font-mono text-xs"
              >
                <span className="shrink-0 text-muted-foreground">
                  {entry.direction}
                </span>
                <span className="min-w-0 flex-1 truncate">{entry.type}</span>
              </li>
            ))}
          </ol>
        )}
      </div>

      <div className="flex flex-col gap-2">
        <h2 className="text-sm font-medium">受け取ったデータ</h2>
        {error !== null ? (
          <p className="flex items-start gap-2 rounded-lg border border-destructive/50 p-3 text-xs text-destructive">
            <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            <span>{error}</span>
          </p>
        ) : payload === null ? (
          <p className="text-xs text-muted-foreground">
            リーダーでQRコードを読み取り、「この内容で送信」を押すとここに表示されます。
          </p>
        ) : (
          <pre className="max-h-80 overflow-auto rounded-lg border border-border bg-muted/50 p-3 font-mono text-xs">
            {JSON.stringify(payload, null, 2)}
          </pre>
        )}
      </div>
    </main>
  );
}
