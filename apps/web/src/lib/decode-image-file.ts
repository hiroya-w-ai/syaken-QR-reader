import { createQrDecoder, type DetectedQr, type QrDecoderKind } from "./qr-decoder";

/**
 * 撮影した静止画・画像ファイルからQRコードを読み取る。
 *
 * ライブ映像は解像度・ピント・手ぶれの制約が大きく、券面の小さいQRでは読み取りに
 * 苦労することがある。静止画は端末のカメラアプリと同じ高解像度で撮れ、
 * オートフォーカスも落ち着いてから確定するため、ライブで読めないQRの逃げ道になる。
 *
 * 画像は端末内で処理し、外部へ送信しない（CLAUDE.md 設計原則 2）。
 */

/**
 * デコードに回す画像の長辺の上限（px）。
 *
 * 端末のカメラは 12MP（4000px 超）で撮るため、そのまま渡すと処理が重い。
 * 縮小は必ず整数分の1で行う。半端な倍率のリサンプリングはQRのモジュール境界を崩し、
 * かえって読めなくなる（ライブ側で実測した劣化と同じ理由）。
 */
const MAX_IMAGE_SIZE = 2048;

/**
 * 画像の周囲に合成する白い余白の割合（短辺に対する比率）。
 *
 * QRが画像の端で切れている場合に、規格上必要な余白（クワイエットゾーン）を補う。
 */
const QUIET_ZONE_RATIO = 0.05;

export interface ImageScanResult {
  /** 読み取れたQRのテキスト。券面の並び（左から右）に並ぶ */
  texts: string[];
  /**
   * 使用したデコーダが1枚から1つしか読み取れない実装かどうか。
   *
   * `true` のときは複数のQRが写っていてもどれか1つしか返らないため、
   * 「1枚に1つだけ写して撮る」ようUIで案内する必要がある。
   */
  singleOnly: boolean;
  /** どの実装でデコードしたか（診断表示用） */
  decoderKind: QrDecoderKind;
}

/** 画像ファイルを読み込む。読み込めない場合は例外を投げる */
async function loadImage(file: File): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file);

  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("画像を読み込めませんでした"));
      image.src = url;
    });
    return image;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * 画像を、デコードしやすい大きさの canvas に描く。
 *
 * 上限を超える場合だけ整数分の1に縮小し、周囲に白い余白を合成する。
 */
function drawForDecoding(image: HTMLImageElement): HTMLCanvasElement {
  const sourceWidth = image.naturalWidth;
  const sourceHeight = image.naturalHeight;

  let divisor = 1;
  while (Math.max(sourceWidth, sourceHeight) / divisor > MAX_IMAGE_SIZE) {
    divisor *= 2;
  }

  const width = Math.floor(sourceWidth / divisor);
  const height = Math.floor(sourceHeight / divisor);
  const padding = Math.round(Math.min(width, height) * QUIET_ZONE_RATIO);

  const canvas = document.createElement("canvas");
  canvas.width = width + padding * 2;
  canvas.height = height + padding * 2;

  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (context === null) {
    throw new Error("この環境では画像を処理できませんでした");
  }

  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, padding, padding, width, height);

  return canvas;
}

/** 検出位置の横方向の中心を求める。券面のQRは横一列に並ぶので、並べ替えの基準になる */
function horizontalCenter(detected: DetectedQr): number {
  if (detected.points.length === 0) return 0;

  const total = detected.points.reduce((sum, point) => sum + point.x, 0);
  return total / detected.points.length;
}

/**
 * 画像ファイルからQRコードを読み取る。
 *
 * 複数を検出できた場合は、**券面の並び（左から右）に並べ替えて**返す。
 * パーサは券面の並び順を前提にしているため、順序が結果の正しさに直結する。
 *
 * @throws 画像を読み込めなかった場合、または描画できなかった場合
 */
export async function decodeQrFromImageFile(file: File): Promise<ImageScanResult> {
  const [image, decoder] = await Promise.all([loadImage(file), createQrDecoder()]);
  const detected = await decoder.detect(drawForDecoding(image));
  const ordered = [...detected].sort(
    (left, right) => horizontalCenter(left) - horizontalCenter(right),
  );

  return {
    texts: ordered.map((qr) => qr.text),
    // ZXing（JavaScript実装）は1枚から1つしか返さない。
    // 複数読み取りに対応した実装がライブラリに含まれていないため
    singleOnly: decoder.kind === "zxing",
    decoderKind: decoder.kind,
  };
}
