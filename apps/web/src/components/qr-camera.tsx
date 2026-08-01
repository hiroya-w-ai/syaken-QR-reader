"use client";

import { useEffect, useRef, useState } from "react";
import { CameraOff, Loader2 } from "lucide-react";

import { createQrDecoder } from "@/lib/qr-decoder";

/**
 * デコード対象にする中央領域の割合（映像の短辺に対する比率）。
 *
 * 券面には複数のQRが隣接して印字されているため、フレーム全体を対象にすると
 * どのQRが読まれるか制御できず、読み取り順が保証できない。
 * ガイド枠の内側だけをデコードすることで「利用者が狙ったQR」だけを読む。
 */
const RETICLE_RATIO = 0.6;

/** ガイド枠の表示位置。映像を `object-cover` した正方形の中で {@link RETICLE_RATIO} と一致する */
const RETICLE_INSET_PERCENT = ((1 - RETICLE_RATIO) / 2) * 100;

/** デコードを試みる間隔（ミリ秒）。毎フレーム回すと発熱するので間引く */
const DECODE_INTERVAL_MS = 150;

/** 同じQRを連続で通知しないためのクールダウン（ミリ秒） */
const SAME_CODE_COOLDOWN_MS = 1500;

type Status = "starting" | "scanning" | "error";

interface QrCameraProps {
  /** QRを読み取るたびに呼ばれる。重複の除外は呼び出し側の責務 */
  onScan: (text: string) => void;
}

function toErrorMessage(error: unknown): string {
  const name = error instanceof Error ? error.name : "";

  switch (name) {
    case "NotAllowedError":
    case "SecurityError":
      return "カメラの使用が許可されませんでした。ブラウザの設定で許可してください。";
    case "NotFoundError":
    case "OverconstrainedError":
      return "利用できるカメラが見つかりませんでした。";
    case "NotReadableError":
      return "カメラを起動できませんでした。他のアプリが使用していないか確認してください。";
    default:
      return "カメラの起動に失敗しました。";
  }
}

export function QrCamera({ onScan }: QrCameraProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [status, setStatus] = useState<Status>("starting");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // 読み取りループは張り替えたくないので、最新のコールバックを ref 経由で参照する
  const onScanRef = useRef(onScan);
  useEffect(() => {
    onScanRef.current = onScan;
  }, [onScan]);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let animationFrame = 0;
    let cancelled = false;

    const stop = () => {
      cancelAnimationFrame(animationFrame);
      stream?.getTracks().forEach((track) => track.stop());
      stream = null;
    };

    const start = async () => {
      if (typeof navigator === "undefined" || navigator.mediaDevices === undefined) {
        setStatus("error");
        setErrorMessage(
          "この環境ではカメラを利用できません。HTTPS または localhost でアクセスしてください。",
        );
        return;
      }

      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            facingMode: { ideal: "environment" },
            // 券面のQRは小さいので、取得できるなら高い解像度を要求する
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
        });
      } catch (error) {
        if (!cancelled) {
          setStatus("error");
          setErrorMessage(toErrorMessage(error));
        }
        return;
      }

      const video = videoRef.current;
      if (cancelled || video === null) {
        stop();
        return;
      }

      video.srcObject = stream;
      try {
        await video.play();
      } catch {
        // 再生開始前にアンマウントされた場合など。ループ側で videoWidth を見て待つので握りつぶす
      }

      const decoder = await createQrDecoder();
      if (cancelled) {
        stop();
        return;
      }

      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (context === null) {
        setStatus("error");
        setErrorMessage("この環境では映像を処理できませんでした。");
        stop();
        return;
      }

      setStatus("scanning");

      let lastDecodedAt = 0;
      let lastText = "";
      let lastTextAt = 0;

      const tick = () => {
        animationFrame = requestAnimationFrame(tick);

        const now = performance.now();
        if (now - lastDecodedAt < DECODE_INTERVAL_MS) return;
        lastDecodedAt = now;

        const { videoWidth, videoHeight } = video;
        if (videoWidth === 0 || videoHeight === 0) return;

        // 映像を正方形コンテナに object-cover で表示しているため、
        // 画面中央のガイド枠は「短辺基準の中央正方形」と一致する
        const side = Math.floor(Math.min(videoWidth, videoHeight) * RETICLE_RATIO);
        const sourceX = Math.floor((videoWidth - side) / 2);
        const sourceY = Math.floor((videoHeight - side) / 2);

        canvas.width = side;
        canvas.height = side;
        context.drawImage(video, sourceX, sourceY, side, side, 0, 0, side, side);

        const text = decoder.decode(context.getImageData(0, 0, side, side));
        if (text === null) return;

        // 同じQRを枠に入れ続けている間、何度も通知しない
        if (text === lastText && now - lastTextAt < SAME_CODE_COOLDOWN_MS) return;
        lastText = text;
        lastTextAt = now;

        onScanRef.current(text);
      };

      animationFrame = requestAnimationFrame(tick);
    };

    void start();

    return () => {
      cancelled = true;
      stop();
    };
  }, []);

  if (status === "error") {
    return (
      <div className="flex flex-col items-center gap-2 rounded-lg border border-border p-6 text-center">
        <CameraOff className="size-6 text-muted-foreground" aria-hidden />
        <p className="text-sm">{errorMessage}</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="relative mx-auto aspect-square w-full max-w-sm overflow-hidden rounded-lg bg-black">
        <video
          ref={videoRef}
          className="absolute inset-0 size-full object-cover"
          playsInline
          muted
        />

        {/* デコード対象と一致するガイド枠 */}
        <div
          className="pointer-events-none absolute rounded-md border-2 border-white/80 shadow-[0_0_0_100vmax_rgba(0,0,0,0.35)]"
          style={{
            top: `${RETICLE_INSET_PERCENT}%`,
            right: `${RETICLE_INSET_PERCENT}%`,
            bottom: `${RETICLE_INSET_PERCENT}%`,
            left: `${RETICLE_INSET_PERCENT}%`,
          }}
          aria-hidden
        />

        {status === "starting" && (
          <div className="absolute inset-0 flex items-center justify-center gap-2 bg-black/60 text-sm text-white">
            <Loader2 className="size-4 animate-spin" aria-hidden />
            カメラを起動しています…
          </div>
        )}
      </div>

      <p className="text-center text-xs text-muted-foreground">
        枠の中に QRコードを<strong>1つだけ</strong>入れてください。券面の<strong>左から順に</strong>
        読み取ります。
      </p>
    </div>
  );
}
