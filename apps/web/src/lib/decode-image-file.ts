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
 * 見つからなかったときに、さらに縮小して試す回数。
 *
 * QRが大きく写っているほど、縮小した方がモジュールの境界が安定して読めることがある。
 * 逆に小さく写っている場合は解像度を残した方がよい。どちらが当たるかは撮り方で変わるので、
 * 静止画では大きい方から順に試す（1回きりの処理なので時間をかけてよい）。
 */
const EXTRA_SCALE_STEPS = 2;

/**
 * 画像の周囲に合成する白い余白の割合（短辺に対する比率）。
 *
 * QRが画像の端で切れている場合に、規格上必要な余白（クワイエットゾーン）を補う。
 */
const QUIET_ZONE_RATIO = 0.05;

/** 輝度を測るときの間引き幅（px）。全画素を見る必要はない */
const LUMINANCE_SAMPLE_STEP = 4;

/** 1回のデコード試行の記録 */
export interface ImageDecodeAttempt {
  /** 元画像に対する縮小率の分母（1 なら等倍） */
  divisor: number;
  /** 実際にデコードへ渡した画像の大きさ（合成した余白を含む） */
  width: number;
  height: number;
  /** 検出できた件数 */
  found: number;
}

/**
 * 読み取れなかったときに原因を切り分けるための情報。
 *
 * **QRの内容は含めない**（CLAUDE.md 設計原則 2）。画像そのものを復元できる情報も持たない。
 */
export interface ImageScanDiagnostics {
  decoderKind: QrDecoderKind;
  /** 画像の読み込み方法。`img-element` は古い環境向けのフォールバック */
  loader: "image-bitmap" | "img-element";
  /** 元画像の画素数 */
  sourceWidth: number;
  sourceHeight: number;
  /** 縮小率を変えながら試した記録（大きい方から） */
  attempts: readonly ImageDecodeAttempt[];
  /**
   * デコードへ渡した画像の輝度（0〜255）。
   *
   * **描画に失敗していると真っ白（min も max も 255）になる**ため、
   * 「画像は読めているがQRが見つからない」のか「そもそも画像が描けていない」のかを
   * ここで切り分けられる。
   */
  luminance: { min: number; max: number; mean: number };
  /** 読み取りにかかった時間（ミリ秒） */
  elapsedMs: number;
}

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
  /** 読めなかったときの切り分けに使う情報 */
  diagnostics: ImageScanDiagnostics;
}

/**
 * canvas へ描ける形にした画像。
 *
 * `release()` は**描画が終わってから**呼ぶこと。iOS Safari は画像のデコードを遅延させる
 * ことがあり、`load` の直後に `URL.revokeObjectURL()` してしまうと、その後の
 * `drawImage()` が何も描かず**真っ白な canvas** になる。
 */
interface LoadedImage {
  source: CanvasImageSource;
  width: number;
  height: number;
  loader: ImageScanDiagnostics["loader"];
  release: () => void;
}

/** `<img>` 経由で読み込む（`createImageBitmap` が無い環境向け） */
async function loadImageElement(url: string): Promise<HTMLImageElement> {
  const image = new Image();

  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error("画像を読み込めませんでした"));
    image.src = url;
  });

  // load はデータの取得完了で発火し、デコードの完了は保証しない。
  // decode() まで待つと、この後の drawImage が空振りしにくくなる
  if (typeof image.decode === "function") {
    try {
      await image.decode();
    } catch {
      // decode に失敗しても drawImage は成功しうるので、ここでは止めない
    }
  }

  return image;
}

/**
 * 画像ファイルを canvas へ描ける形にする。
 *
 * `createImageBitmap()` を優先する。EXIF の向きを反映した状態で受け取れ、
 * blob URL の寿命に依存しないため、上記の「真っ白な canvas」問題を避けられる。
 */
async function loadImageSource(file: File): Promise<LoadedImage> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file, {
        // iPhone の写真は EXIF に向きを持つ。反映しないと縦横が入れ替わって歪む
        imageOrientation: "from-image",
      });

      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        loader: "image-bitmap",
        release: () => bitmap.close(),
      };
    } catch {
      // 未対応の画像形式などで失敗しうる。<img> へ落とす
    }
  }

  const url = URL.createObjectURL(file);
  try {
    const image = await loadImageElement(url);
    return {
      source: image,
      width: image.naturalWidth,
      height: image.naturalHeight,
      loader: "img-element",
      // 描画が終わるまで解放しない
      release: () => URL.revokeObjectURL(url),
    };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

/** 長辺を上限に収めるための、整数分の1の縮小率を求める */
function toBaseDivisor(width: number, height: number): number {
  let divisor = 1;
  while (Math.max(width, height) / divisor > MAX_IMAGE_SIZE) {
    divisor *= 2;
  }
  return divisor;
}

/**
 * 画像を、デコードしやすい大きさの canvas に描く。
 *
 * 整数分の1に縮小し、周囲に白い余白を合成する。
 */
function drawForDecoding(loaded: LoadedImage, divisor: number): HTMLCanvasElement {
  const width = Math.max(1, Math.floor(loaded.width / divisor));
  const height = Math.max(1, Math.floor(loaded.height / divisor));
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
  context.drawImage(loaded.source, padding, padding, width, height);

  return canvas;
}

/**
 * canvas の輝度を測る。
 *
 * 描画に失敗していれば真っ白（min = max = 255）になるので、
 * 「読めない」の原因が画像側かデコーダ側かを切り分けられる。
 */
function measureLuminance(
  canvas: HTMLCanvasElement,
): ImageScanDiagnostics["luminance"] {
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (context === null) return { min: 0, max: 0, mean: 0 };

  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);

  let min = 255;
  let max = 0;
  let total = 0;
  let count = 0;

  for (let offset = 0; offset < data.length; offset += 4 * LUMINANCE_SAMPLE_STEP) {
    const luminance =
      (data[offset] + 2 * data[offset + 1] + data[offset + 2]) / 4;
    if (luminance < min) min = luminance;
    if (luminance > max) max = luminance;
    total += luminance;
    count += 1;
  }

  return {
    min: Math.round(min),
    max: Math.round(max),
    mean: count === 0 ? 0 : Math.round(total / count),
  };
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
 * 縮小率を変えながら、見つかるまで繰り返し試す。静止画は1回きりの処理なので、
 * ライブ読み取りと違って時間をかけてよい。
 * 複数を検出できた場合は、**券面の並び（左から右）に並べ替えて**返す。
 * パーサは券面の並び順を前提にしているため、順序が結果の正しさに直結する。
 *
 * @throws 画像を読み込めなかった場合、または描画できなかった場合
 */
export async function decodeQrFromImageFile(file: File): Promise<ImageScanResult> {
  const startedAt = performance.now();
  const [loaded, decoder] = await Promise.all([
    loadImageSource(file),
    createQrDecoder(),
  ]);

  try {
    const baseDivisor = toBaseDivisor(loaded.width, loaded.height);
    const attempts: ImageDecodeAttempt[] = [];
    let luminance: ImageScanDiagnostics["luminance"] | null = null;
    let found: readonly DetectedQr[] = [];

    for (let step = 0; step <= EXTRA_SCALE_STEPS; step += 1) {
      const divisor = baseDivisor * 2 ** step;
      const canvas = drawForDecoding(loaded, divisor);

      // 最初（最大解像度）の1枚だけ測れば、描画できているかは判定できる
      luminance ??= measureLuminance(canvas);

      const detected = await decoder.detect(canvas, { exhaustive: true });
      attempts.push({
        divisor,
        width: canvas.width,
        height: canvas.height,
        found: detected.length,
      });

      if (detected.length > 0) {
        found = detected;
        break;
      }

      // これ以上小さくしても意味がない
      if (Math.max(canvas.width, canvas.height) < 320) break;
    }

    const ordered = [...found].sort(
      (left, right) => horizontalCenter(left) - horizontalCenter(right),
    );

    return {
      texts: ordered.map((qr) => qr.text),
      // ZXing（JavaScript実装）は1枚から1つしか返さない。
      // 複数読み取りに対応した実装がライブラリに含まれていないため
      singleOnly: decoder.kind === "zxing",
      decoderKind: decoder.kind,
      diagnostics: {
        decoderKind: decoder.kind,
        loader: loaded.loader,
        sourceWidth: loaded.width,
        sourceHeight: loaded.height,
        attempts,
        luminance: luminance ?? { min: 0, max: 0, mean: 0 },
        elapsedMs: Math.round(performance.now() - startedAt),
      },
    };
  } finally {
    // 描画がすべて終わってから解放する
    loaded.release();
  }
}
