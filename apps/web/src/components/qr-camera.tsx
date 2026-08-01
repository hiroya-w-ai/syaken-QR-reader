"use client";

import { useEffect, useRef, useState } from "react";
import { CameraOff, Flashlight, Loader2, TriangleAlert } from "lucide-react";

import {
  applyContinuousFocus,
  applyTorch,
  applyZoom,
  readCameraCapabilities,
  type CameraCapabilities,
} from "@/lib/camera-track";
import { createQrDecoder, type Point, type QrDecoderKind } from "@/lib/qr-decoder";
import { Button } from "@/components/ui/button";

/**
 * デコード対象にする中央領域の割合（映像の短辺に対する比率）。
 *
 * 券面には複数のQRが隣接して印字されているため、フレーム全体を対象にすると
 * どのQRが読まれるか制御できず、読み取り順が保証できない。
 * ガイド枠の内側だけをデコードすることで「利用者が狙ったQR」だけを読む。
 *
 * 枠を狭めるほど狙いを絞れるが、その分カメラを近づける必要があり、
 * 端末の最短撮影距離を割るとピントが合わなくなる。実機で調整できるよう選択式にした。
 */
const RETICLE_PRESETS = [
  { label: "狭い", ratio: 0.45 },
  { label: "標準", ratio: 0.65 },
  { label: "広い", ratio: 0.85 },
] as const;

const DEFAULT_RETICLE_RATIO: number = RETICLE_PRESETS[1].ratio;

/** 誤検出・複数検出のときに勧める枠サイズ（隣のQRを視野から外しやすい） */
const NARROWEST_RETICLE_RATIO: number = RETICLE_PRESETS[0].ratio;

/**
 * 要求する映像解像度。
 *
 * 一度 4K（3840×2160）を要求したが、実機で**読み取り精度が落ちた**ため戻した。
 * 判定領域の実効解像度は上がるものの、切り出しが 1400px を超えて処理が重くなり、
 * 上限に収めるための縮小が QR を劣化させていた（{@link MAX_DECODE_SIZE} 参照）。
 */
const REQUESTED_FRAME = { width: 1920, height: 1080 } as const;

/**
 * デコードに回す画像の一辺の上限（px）。これを超える場合だけ縮小する。
 *
 * 縮小は必ず整数分の1（1/2, 1/4, …）で行う。QRは白黒が細かく交互する高周波パターンで、
 * 半端な倍率で縮小するとモジュールの境界が不規則にボケ、干渉縞（エイリアシング）が出る。
 * 二値化にとって最悪の入力になり、実機で精度が落ちることを確認した。
 * 通常の解像度では切り出しがこの値を下回るため、**等倍のまま**デコードされる。
 */
const MAX_DECODE_SIZE = 1280;

/**
 * デコード画像の周囲に合成する白い余白の割合（切り出し一辺に対する比率）。
 *
 * QRコードは規格上、周囲に4モジュール分の白い余白（クワイエットゾーン）を必要とし、
 * デコーダはここを使ってQRの境界を判定する。券面のQRが小さいと、利用者はカメラを
 * 近づけてガイド枠いっぱいに写すことになり、**余白が枠の外に出てしまう**。
 * 特に券面の端にあるQRは、余白側に券面の縁や背景が入り込む。
 *
 * 切り出した映像を縮小せずに中央へ置き、周囲を白で埋めることで、
 * 実物に手を加えずクワイエットゾーンを満たせる。
 */
const QUIET_ZONE_RATIO = 0.15;

/** デコードを試みる間隔（ミリ秒）。毎フレーム回すと発熱するので間引く */
const DECODE_INTERVAL_MS = 120;

/** 同じQRを連続で通知しないためのクールダウン（ミリ秒） */
const SAME_CODE_COOLDOWN_MS = 1500;

/** 検出マーカーを表示し続ける時間（ミリ秒）。見失うとこの時間でフェードアウトする */
const SIGHTING_TTL_MS = 400;

/**
 * 読み取り結果。呼び出し側の判定を受け取り、表示に反映する。
 *
 * `rejected` は「デコードはできたが、車検証のQRではなかった」場合。
 * 券面のQRは横一列に密接して並んでおり、隣のQRが視野へ入り込むと、デコーダが
 * 複数のQRの位置検出パターンを誤って組み合わせて**実在しないQRを検出する**ことがある。
 */
export type ScanOutcome = "accepted" | "duplicate" | "rejected";

/** 画面に出す検出状態 */
type SightingOutcome = ScanOutcome | "ambiguous";

const OUTCOME_COLORS: Record<SightingOutcome, string> = {
  accepted: "#22c55e",
  duplicate: "#38bdf8",
  rejected: "#ef4444",
  ambiguous: "#f59e0b",
};

const OUTCOME_MESSAGES: Record<SightingOutcome, string> = {
  accepted: "読み取りました",
  duplicate: "読み取り済みのQRコードです",
  rejected: "車検証のQRコードではありません。1つだけ枠に入れてください",
  ambiguous: "枠の中にQRコードが複数あります。1つだけ入れてください",
};

interface Sighting {
  outcome: SightingOutcome;
  /**
   * 検出位置。ガイド枠の左上を (0,0)、右下を (1,1) とした相対座標。
   * 表示サイズに依存しないので、コンテナの大きさが変わってもそのまま描ける。
   */
  shapes: readonly (readonly Point[])[];
  at: number;
}

interface Diagnostics {
  decoderKind: QrDecoderKind;
  frameWidth: number;
  frameHeight: number;
  focusMode: string | null;
  capabilities: CameraCapabilities;
}

type Status = "starting" | "scanning" | "error";

interface QrCameraProps {
  /**
   * QRを読み取るたびに呼ばれる。
   *
   * @returns 新規に受け付けたか、すでに読み取り済みだったか。表示の色分けに使う
   */
  onScan: (text: string) => ScanOutcome;
  /** これまでに読み取った件数。進捗として表示する */
  scannedCount: number;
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

const DECODER_LABELS: Record<QrDecoderKind, string> = {
  "barcode-detector": "ネイティブ（BarcodeDetector）",
  zxing: "ZXing（JavaScript）",
};

/**
 * 切り出しサイズから、デコードに使う一辺を決める。
 *
 * 上限を超えるときだけ整数分の1に落とす。半端な倍率でリサンプリングすると
 * QRのモジュールが潰れるため、縮小率は 1/2, 1/4, … に限る。
 */
function toDecodeSize(cropSize: number): number {
  let size = cropSize;
  while (size > MAX_DECODE_SIZE) size = Math.floor(size / 2);
  return size;
}

/** 検出した点列を、ガイド枠に重ねて描く */
function drawSighting(
  context: CanvasRenderingContext2D,
  size: number,
  reticleRatio: number,
  sighting: Sighting,
  now: number,
): void {
  const age = now - sighting.at;
  if (age > SIGHTING_TTL_MS) return;

  const inset = (size * (1 - reticleRatio)) / 2;
  const reticleSize = size * reticleRatio;
  const toCanvasX = (x: number) => inset + x * reticleSize;
  const toCanvasY = (y: number) => inset + y * reticleSize;

  context.globalAlpha = 1 - age / SIGHTING_TTL_MS;
  context.strokeStyle = OUTCOME_COLORS[sighting.outcome];
  context.fillStyle = OUTCOME_COLORS[sighting.outcome];
  context.lineWidth = Math.max(2, size * 0.008);
  context.lineJoin = "round";

  for (const points of sighting.shapes) {
    if (points.length === 0) continue;

    context.beginPath();
    points.forEach((point, index) => {
      const x = toCanvasX(point.x);
      const y = toCanvasY(point.y);
      if (index === 0) context.moveTo(x, y);
      else context.lineTo(x, y);
    });
    // 4点そろっていれば四隅なので閉じる。3点は位置検出パターンなので折れ線のまま
    if (points.length >= 4) context.closePath();
    context.stroke();

    for (const point of points) {
      context.beginPath();
      context.arc(toCanvasX(point.x), toCanvasY(point.y), context.lineWidth * 1.6, 0, Math.PI * 2);
      context.fill();
    }
  }

  context.globalAlpha = 1;
}

export function QrCamera({ onScan, scannedCount }: QrCameraProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);

  const [status, setStatus] = useState<Status>("starting");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [diagnostics, setDiagnostics] = useState<Diagnostics | null>(null);
  const [reticleRatio, setReticleRatio] = useState(DEFAULT_RETICLE_RATIO);
  const [zoom, setZoom] = useState<number | null>(null);
  const [isTorchOn, setIsTorchOn] = useState(false);
  const [sightingOutcome, setSightingOutcome] = useState<SightingOutcome | null>(null);
  const [decodeElapsedMs, setDecodeElapsedMs] = useState<number | null>(null);

  /**
   * 背面カメラの選択。
   *
   * iPhone のメインカメラは最短撮影距離が長く（15 Pro でおよそ 20cm）、
   * 小さなQRに近づくとピントが合わない。標準のカメラアプリは近接時に超広角カメラへ
   * 自動で切り替わる（マクロ撮影）が、`getUserMedia` ではこの切り替えが働かない。
   * そのため、超広角を明示的に選べるようにしている。
   */
  const [devices, setDevices] = useState<readonly MediaDeviceInfo[]>([]);
  const [deviceId, setDeviceId] = useState<string | null>(null);

  // 読み取りループは張り替えたくないので、変化する値は ref 経由で参照する
  const onScanRef = useRef(onScan);
  const reticleRatioRef = useRef(reticleRatio);
  const trackRef = useRef<MediaStreamTrack | null>(null);

  useEffect(() => {
    onScanRef.current = onScan;
  }, [onScan]);

  useEffect(() => {
    reticleRatioRef.current = reticleRatio;
  }, [reticleRatio]);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let animationFrame = 0;
    let cancelled = false;

    const stop = () => {
      cancelAnimationFrame(animationFrame);
      stream?.getTracks().forEach((track) => track.stop());
      stream = null;
      trackRef.current = null;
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
            // 明示的に選ばれていなければ背面カメラを既定にする
            ...(deviceId === null
              ? { facingMode: { ideal: "environment" as const } }
              : { deviceId: { exact: deviceId } }),
            width: { ideal: REQUESTED_FRAME.width },
            height: { ideal: REQUESTED_FRAME.height },
          },
        });
      } catch (error) {
        if (!cancelled) {
          setStatus("error");
          setErrorMessage(toErrorMessage(error));
        }
        return;
      }

      // ラベル付きのデバイス一覧はカメラ権限が下りて初めて取れる
      try {
        const allDevices = await navigator.mediaDevices.enumerateDevices();
        if (!cancelled) {
          setDevices(allDevices.filter((device) => device.kind === "videoinput"));
        }
      } catch {
        // 一覧が取れなくても既定のカメラで読み取りは続けられる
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

      const [videoTrack] = stream.getVideoTracks();
      const capabilities = readCameraCapabilities(videoTrack);
      trackRef.current = videoTrack;

      // 券面に近づけて構えることになるため、背景にピントが合ったままにならないようにする
      const focusMode = await applyContinuousFocus(videoTrack, capabilities);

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
      setZoom(capabilities.zoom === null ? null : capabilities.zoom.min);
      setDiagnostics({
        decoderKind: decoder.kind,
        frameWidth: video.videoWidth,
        frameHeight: video.videoHeight,
        focusMode,
        capabilities,
      });

      let lastDecodedAt = 0;
      let lastText = "";
      let lastTextAt = 0;
      let isDecoding = false;
      let sighting: Sighting | null = null;
      let reportedOutcome: SightingOutcome | null = null;
      // 判定1回あたりの所要時間。毎回 state に入れると重いので、1秒ごとに反映する
      let lastElapsedMs = 0;
      let elapsedReportedAt = 0;

      /** 検出状態が変わったときだけ再レンダリングする */
      const reportOutcome = (outcome: SightingOutcome | null) => {
        if (outcome === reportedOutcome) return;
        reportedOutcome = outcome;
        setSightingOutcome(outcome);
      };

      const detect = async (now: number) => {
        const { videoWidth, videoHeight } = video;
        if (videoWidth === 0 || videoHeight === 0) return;

        // 映像を正方形コンテナに object-cover で表示しているため、
        // 画面中央のガイド枠は「短辺基準の中央正方形」と一致する
        const ratio = reticleRatioRef.current;
        const cropSize = Math.floor(Math.min(videoWidth, videoHeight) * ratio);
        const sourceX = Math.floor((videoWidth - cropSize) / 2);
        const sourceY = Math.floor((videoHeight - cropSize) / 2);

        // 通常は等倍。上限を超える解像度の端末でだけ整数分の1に落とす
        const decodeSize = toDecodeSize(cropSize);

        // 映像は等倍のまま中央に置き、周囲を白で埋めてクワイエットゾーンを作る
        const padding = Math.round(decodeSize * QUIET_ZONE_RATIO);
        const paddedSize = decodeSize + padding * 2;

        canvas.width = paddedSize;
        canvas.height = paddedSize;
        context.fillStyle = "#ffffff";
        context.fillRect(0, 0, paddedSize, paddedSize);
        context.drawImage(
          video,
          sourceX,
          sourceY,
          cropSize,
          cropSize,
          padding,
          padding,
          decodeSize,
          decodeSize,
        );

        const detectStartedAt = performance.now();
        const detected = await decoder.detect(canvas);
        lastElapsedMs = performance.now() - detectStartedAt;

        if (detected.length === 0) return;

        // 合成した余白を差し引き、ガイド枠内の相対座標に直す
        const shapes = detected.map((qr) =>
          qr.points.map((point) => ({
            x: (point.x - padding) / decodeSize,
            y: (point.y - padding) / decodeSize,
          })),
        );

        // 枠内に複数あると、どれを何番目として読んだのか決められない。
        // パーサは券面の並び順を前提にしているため、通知せず構え直してもらう
        if (detected.length > 1) {
          sighting = { outcome: "ambiguous", shapes, at: now };
          reportOutcome("ambiguous");
          return;
        }

        const { text } = detected[0];
        const isSameCode = text === lastText && now - lastTextAt < SAME_CODE_COOLDOWN_MS;

        // 同じQRを枠に入れ続けている間、何度も通知しない。
        // 位置マーカーは追従させたいので、直前の判定結果を引き継いで描き続ける
        const outcome: SightingOutcome =
          isSameCode && reportedOutcome !== null && reportedOutcome !== "ambiguous"
            ? reportedOutcome
            : onScanRef.current(text);

        if (!isSameCode) {
          lastText = text;
          lastTextAt = now;
        }

        sighting = { outcome, shapes, at: now };
        reportOutcome(outcome);
      };

      const draw = (now: number) => {
        const overlay = overlayRef.current;
        if (overlay === null) return;

        // 表示サイズに合わせる（端末の画素密度を考慮）
        const displaySize = overlay.clientWidth;
        if (displaySize === 0) return;
        const pixelSize = Math.floor(displaySize * (window.devicePixelRatio || 1));
        if (overlay.width !== pixelSize) {
          overlay.width = pixelSize;
          overlay.height = pixelSize;
        }

        const overlayContext = overlay.getContext("2d");
        if (overlayContext === null) return;

        overlayContext.clearRect(0, 0, pixelSize, pixelSize);
        if (sighting === null) return;

        if (now - sighting.at > SIGHTING_TTL_MS) {
          sighting = null;
          reportOutcome(null);
          return;
        }

        drawSighting(overlayContext, pixelSize, reticleRatioRef.current, sighting, now);
      };

      const tick = () => {
        animationFrame = requestAnimationFrame(tick);

        const now = performance.now();
        draw(now);

        if (lastElapsedMs > 0 && now - elapsedReportedAt > 1000) {
          elapsedReportedAt = now;
          setDecodeElapsedMs(Math.round(lastElapsedMs));
        }

        if (isDecoding || now - lastDecodedAt < DECODE_INTERVAL_MS) return;
        lastDecodedAt = now;
        isDecoding = true;
        void detect(now).finally(() => {
          isDecoding = false;
        });
      };

      animationFrame = requestAnimationFrame(tick);
    };

    void start();

    return () => {
      cancelled = true;
      stop();
    };
  }, [deviceId]);

  /** カメラを切り替える。ストリームを張り直すので起動状態に戻す */
  const handleDeviceChange = (nextDeviceId: string) => {
    if (nextDeviceId === deviceId) return;
    setStatus("starting");
    setDiagnostics(null);
    setSightingOutcome(null);
    setIsTorchOn(false);
    setDeviceId(nextDeviceId);
  };

  const handleZoomChange = (value: number) => {
    setZoom(value);
    const track = trackRef.current;
    if (track !== null) void applyZoom(track, value);
  };

  const handleTorchToggle = () => {
    const next = !isTorchOn;
    setIsTorchOn(next);
    const track = trackRef.current;
    if (track !== null) void applyTorch(track, next);
  };

  if (status === "error") {
    return (
      <div className="flex flex-col items-center gap-2 rounded-lg border border-border p-6 text-center">
        <CameraOff className="size-6 text-muted-foreground" aria-hidden />
        <p className="text-sm">{errorMessage}</p>
      </div>
    );
  }

  const reticleInsetPercent = ((1 - reticleRatio) / 2) * 100;
  const zoomRange = diagnostics?.capabilities.zoom ?? null;
  const cropSize =
    diagnostics === null
      ? 0
      : Math.floor(Math.min(diagnostics.frameWidth, diagnostics.frameHeight) * reticleRatio);
  const decodeSize = toDecodeSize(cropSize);
  const quietZonePadding = Math.round(decodeSize * QUIET_ZONE_RATIO);

  // 誤検出（赤）・複数検出（橙）は、どちらも「隣のQRが視野に入っている」ことが原因
  const needsFramingHelp =
    sightingOutcome === "rejected" || sightingOutcome === "ambiguous";
  const isNarrowestReticle = reticleRatio === NARROWEST_RETICLE_RATIO;

  return (
    <div className="flex flex-col gap-3">
      <div className="relative mx-auto aspect-square w-full max-w-sm overflow-hidden rounded-lg bg-black">
        <video
          ref={videoRef}
          className="absolute inset-0 size-full object-cover"
          playsInline
          muted
        />

        {/* デコード対象と一致するガイド枠 */}
        <div
          className="pointer-events-none absolute rounded-md border-2 border-white/80 shadow-[0_0_0_100vmax_rgba(0,0,0,0.35)] transition-all"
          style={{
            top: `${reticleInsetPercent}%`,
            right: `${reticleInsetPercent}%`,
            bottom: `${reticleInsetPercent}%`,
            left: `${reticleInsetPercent}%`,
          }}
          aria-hidden
        />

        {/* 検出したQRの位置を重ねる。枠と同じ座標系で描くのでズレない */}
        <canvas
          ref={overlayRef}
          className="pointer-events-none absolute inset-0 size-full"
          aria-hidden
        />

        <div className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-col items-center gap-1 bg-gradient-to-t from-black/70 to-transparent p-3 text-center">
          <p
            className="text-sm font-medium text-white"
            style={
              sightingOutcome === null
                ? undefined
                : { color: OUTCOME_COLORS[sightingOutcome] }
            }
            aria-live="polite"
          >
            {sightingOutcome === null
              ? "QRコードを枠に合わせてください"
              : OUTCOME_MESSAGES[sightingOutcome]}
          </p>
          <p className="text-xs text-white/70">読み取り済み {scannedCount} 件</p>
        </div>

        {status === "starting" && (
          <div className="absolute inset-0 flex items-center justify-center gap-2 bg-black/60 text-sm text-white">
            <Loader2 className="size-4 animate-spin" aria-hidden />
            カメラを起動しています…
          </div>
        )}
      </div>

      <div className="mx-auto flex w-full max-w-sm flex-col gap-3">
        <div className="flex items-center gap-2">
          <span className="shrink-0 text-xs text-muted-foreground">読み取り枠</span>
          <div
            className="flex flex-1 gap-1"
            role="group"
            aria-label="読み取り枠の大きさ"
          >
            {RETICLE_PRESETS.map((preset) => (
              <Button
                key={preset.label}
                size="sm"
                variant={preset.ratio === reticleRatio ? "default" : "outline"}
                className="flex-1"
                onClick={() => setReticleRatio(preset.ratio)}
                aria-pressed={preset.ratio === reticleRatio}
              >
                {preset.label}
              </Button>
            ))}
          </div>
          {diagnostics?.capabilities.torch === true && (
            <Button
              size="icon-sm"
              variant={isTorchOn ? "default" : "outline"}
              onClick={handleTorchToggle}
              aria-pressed={isTorchOn}
              aria-label="ライトを切り替える"
            >
              <Flashlight aria-hidden />
            </Button>
          )}
        </div>

        {/*
          誤検出（赤）・複数検出（橙）のときは、その場で対処できるように
          枠サイズの操作の**直下**に案内を出す。どちらも「隣のQRが視野に入っている」ことが
          原因なので対処法は共通で、枠を狭めるボタンをこの中に置いて1タップで直せるようにする。
          案内の高さぶん下の要素がずれないよう、領域は常に確保しておく。
        */}
        <div className="min-h-14">
          {needsFramingHelp && (
            <div
              className="flex flex-col gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-2.5"
              aria-live="polite"
            >
              <p className="flex items-start gap-1.5 text-xs text-destructive">
                <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden />
                <span>
                  隣のQRコードが読み取り枠に入っている可能性があります。
                  枠を狭めるか、読みたいQRコードにもう少し近づけてください。
                </span>
              </p>
              {!isNarrowestReticle && (
                <div>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setReticleRatio(NARROWEST_RETICLE_RATIO)}
                  >
                    読み取り枠を「狭い」にする
                  </Button>
                </div>
              )}
            </div>
          )}
        </div>

        {devices.length > 1 && (
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <span className="shrink-0">カメラ</span>
            <select
              value={deviceId ?? ""}
              onChange={(event) => handleDeviceChange(event.target.value)}
              className="min-w-0 flex-1 rounded-md border border-border bg-background p-1.5 text-xs text-foreground outline-none focus-visible:border-ring"
            >
              {deviceId === null && <option value="">自動（背面カメラ）</option>}
              {devices.map((device, index) => (
                <option key={device.deviceId} value={device.deviceId}>
                  {device.label === "" ? `カメラ ${index + 1}` : device.label}
                </option>
              ))}
            </select>
          </label>
        )}

        {zoomRange !== null && zoom !== null && (
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <span className="shrink-0">ズーム</span>
            <input
              type="range"
              min={zoomRange.min}
              max={zoomRange.max}
              step={zoomRange.step}
              value={zoom}
              onChange={(event) => handleZoomChange(Number(event.target.value))}
              className="min-w-0 flex-1 accent-foreground"
            />
            <span className="w-10 shrink-0 text-right font-mono">{zoom.toFixed(1)}×</span>
          </label>
        )}

        <p className="text-center text-xs text-muted-foreground">
          枠の中に QRコードを<strong>1つだけ</strong>入れてください。券面の
          <strong>左から順に</strong>読み取ります。
        </p>

        {diagnostics !== null && (
          <details className="rounded-lg border border-border p-2 text-xs">
            <summary className="cursor-pointer text-muted-foreground">
              読み取りの診断情報
            </summary>
            <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 font-mono">
              <dt className="text-muted-foreground">認識エンジン</dt>
              <dd>{DECODER_LABELS[diagnostics.decoderKind]}</dd>

              <dt className="text-muted-foreground">カメラ解像度</dt>
              <dd>
                {diagnostics.frameWidth}×{diagnostics.frameHeight}
              </dd>

              <dt className="text-muted-foreground">判定領域</dt>
              <dd>
                {cropSize}px を切り出し
                {cropSize > decodeSize ? ` → ${decodeSize}px に縮小` : "（等倍）"}
                、余白 {quietZonePadding}px を合成
              </dd>

              <dt className="text-muted-foreground">判定時間</dt>
              <dd>
                {decodeElapsedMs === null ? "計測中…" : `${decodeElapsedMs} ms / 回`}
              </dd>

              <dt className="text-muted-foreground">ピント制御</dt>
              <dd>{diagnostics.focusMode ?? "非対応"}</dd>

              <dt className="text-muted-foreground">ズーム</dt>
              <dd>
                {zoomRange === null
                  ? "非対応"
                  : `${zoomRange.min}〜${zoomRange.max}× に対応`}
              </dd>

              <dt className="text-muted-foreground">ライト</dt>
              <dd>{diagnostics.capabilities.torch ? "対応" : "非対応"}</dd>
            </dl>
          </details>
        )}
      </div>
    </div>
  );
}
