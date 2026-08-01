import type { DecodeHintType } from "@zxing/library";

/**
 * QRコードのデコーダ。
 *
 * カメラ映像 → 文字列 の変換は `apps/web` の責務であり、`@syaken/shaken-parser` は
 * デコード済みの文字列しか受け取らない（CLAUDE.md 設計原則 1）。
 * デコードは端末内で完結し、画像・映像を外部へ送信しない（設計原則 2）。
 */

/** デコード対象画像の座標系（px, 左上原点）における位置 */
export interface Point {
  x: number;
  y: number;
}

/** 検出したQRコード1件 */
export interface DetectedQr {
  /** デコードした文字列 */
  text: string;
  /**
   * 検出位置を示す点。デコード対象として渡した画像の座標系。
   *
   * BarcodeDetector は4隅（時計回り）を返す。ZXing が返すのは QR の位置検出パターン
   * （左下・左上・右上、アライメントパターンがあれば4点目）で、四角形の頂点ではない。
   * どちらも「どこを捉えたか」を描くには十分なので、点列としてまとめて扱う。
   */
  points: readonly Point[];
}

/** どの実装でデコードしているか。診断表示に使う */
export type QrDecoderKind = "barcode-detector" | "zxing";

export interface DetectOptions {
  /**
   * 時間をかけて総当たりするか。
   *
   * ライブ映像は毎秒何度も走るため、1回あたりを短く保って試行回数を稼ぐ方が有利
   * （既定の `false`）。静止画は1回きりの処理なので、試せる方式をすべて試した方がよい。
   */
  exhaustive?: boolean;
}

export interface QrDecoder {
  readonly kind: QrDecoderKind;
  /**
   * 画像1枚からQRコードを読み取る。
   *
   * @returns 検出できたQR。見つからなければ空配列。ZXing は常に最大1件
   */
  detect(
    canvas: HTMLCanvasElement,
    options?: DetectOptions,
  ): Promise<readonly DetectedQr[]>;
}

/* -------------------------------------------------------------------------- */
/* BarcodeDetector（ネイティブ実装）                                          */
/* -------------------------------------------------------------------------- */

/**
 * `BarcodeDetector` の型定義。
 *
 * TypeScript の標準ライブラリにはまだ含まれていないため最小限を自前で持つ。
 * Android Chrome では利用できるが、iOS Safari には無い。
 */
interface DetectedBarcode {
  rawValue: string;
  cornerPoints: readonly Point[];
}

interface BarcodeDetectorInstance {
  detect(source: CanvasImageSource): Promise<readonly DetectedBarcode[]>;
}

interface BarcodeDetectorConstructor {
  new (options?: { formats?: readonly string[] }): BarcodeDetectorInstance;
  getSupportedFormats(): Promise<readonly string[]>;
}

function getBarcodeDetectorConstructor(): BarcodeDetectorConstructor | null {
  const candidate = (globalThis as { BarcodeDetector?: BarcodeDetectorConstructor })
    .BarcodeDetector;

  return typeof candidate === "function" ? candidate : null;
}

/**
 * ネイティブの BarcodeDetector が使えるならそれを返す。
 *
 * ZXing より認識が強く、1フレームから複数のQRを位置つきで検出できる。
 * 実装があっても QR に対応しているとは限らないため `getSupportedFormats()` で確認する。
 */
async function createNativeDecoder(): Promise<QrDecoder | null> {
  const BarcodeDetector = getBarcodeDetectorConstructor();
  if (BarcodeDetector === null) return null;

  try {
    const formats = await BarcodeDetector.getSupportedFormats();
    if (!formats.includes("qr_code")) return null;

    const detector = new BarcodeDetector({ formats: ["qr_code"] });

    return {
      kind: "barcode-detector",
      async detect(canvas) {
        try {
          const barcodes = await detector.detect(canvas);
          return barcodes.map((barcode) => ({
            text: barcode.rawValue,
            points: barcode.cornerPoints,
          }));
        } catch {
          // 検出できないフレームで例外を投げる実装があるため握りつぶす。
          // 読み取り内容が例外に含まれる可能性があるのでログにも出さない（設計原則 2）
          return [];
        }
      },
    };
  } catch {
    return null;
  }
}

/* -------------------------------------------------------------------------- */
/* ZXing（フォールバック）                                                     */
/* -------------------------------------------------------------------------- */

/**
 * ImageData（RGBA）から ZXing に渡す輝度バッファを作る。
 *
 * 緑を重視した安価な計算式で、ZXing の `RGBLuminanceSource` が内部で使っているものと同じ。
 */
function toLuminances(imageData: ImageData): Uint8ClampedArray {
  const { data } = imageData;
  const luminances = new Uint8ClampedArray(imageData.width * imageData.height);

  for (let pixel = 0, offset = 0; pixel < luminances.length; pixel += 1, offset += 4) {
    luminances[pixel] = (data[offset] + 2 * data[offset + 1] + data[offset + 2]) / 4;
  }

  return luminances;
}

/**
 * ZXing によるデコーダ。
 *
 * pure JS のため WASM の配信が不要で、iOS Safari を含めどの環境でも1つのコード経路で動く。
 */
async function createZxingDecoder(): Promise<QrDecoder> {
  const {
    BarcodeFormat,
    BinaryBitmap,
    DecodeHintType: DecodeHint,
    GlobalHistogramBinarizer,
    HybridBinarizer,
    MultiFormatReader,
    RGBLuminanceSource,
  } = await import("@zxing/library");

  const hints = new Map<DecodeHintType, unknown>();
  hints.set(DecodeHint.POSSIBLE_FORMATS, [BarcodeFormat.QR_CODE]);
  // 券面のQRは小さく印字されており、傾き・照明の影響も受けやすいので時間をかけて探す
  hints.set(DecodeHint.TRY_HARDER, true);

  const reader = new MultiFormatReader();
  reader.setHints(hints);

  /**
   * 二値化の方式。フレームごとに交互に使う。
   *
   * `HybridBinarizer` は局所的に閾値を決めるため、照明ムラのある写真に強い。
   * ただし券面のような光沢紙では反射で局所の分布が崩れて失敗することがあり、
   * 画像全体で閾値を決める `GlobalHistogramBinarizer` の方が読める場合がある。
   *
   * 1回の呼び出しで両方試すと判定時間が倍になり、手持ちで揺れている間の試行回数が
   * その分だけ減る。読み取りは毎秒何度も走るので、交互に当てる方が総合的に有利。
   */
  const binarizers = [HybridBinarizer, GlobalHistogramBinarizer];
  let binarizerIndex = 0;

  return {
    kind: "zxing",
    detect(canvas, options) {
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (context === null) return Promise.resolve([]);

      const imageData = context.getImageData(0, 0, canvas.width, canvas.height);
      const source = new RGBLuminanceSource(
        toLuminances(imageData),
        imageData.width,
        imageData.height,
      );

      // 静止画は1回きりの処理なので両方試す。ライブは交互に当てて試行回数を稼ぐ
      let candidates: typeof binarizers;
      if (options?.exhaustive === true) {
        candidates = binarizers;
      } else {
        candidates = [binarizers[binarizerIndex]];
        binarizerIndex = (binarizerIndex + 1) % binarizers.length;
      }

      for (const Binarizer of candidates) {
        try {
          const result = reader.decode(new BinaryBitmap(new Binarizer(source)));
          const points = result
            .getResultPoints()
            // 見つからなかったパターンが null で入ることがある
            .filter((point) => point !== null && point !== undefined)
            .map((point) => ({ x: point.getX(), y: point.getY() }));

          return Promise.resolve([{ text: result.getText(), points }]);
        } catch {
          // QRが写っていないフレームでは例外が飛ぶ。読み取り中は当たり前に起きるので握りつぶす。
          // 読み取り内容が例外に含まれる可能性があるため、ログにも出さない（設計原則 2）
        } finally {
          reader.reset();
        }
      }

      return Promise.resolve([]);
    },
  };
}

/**
 * QRデコーダを生成する。
 *
 * ネイティブの BarcodeDetector が使えるならそちらを優先し、無ければ ZXing に落とす。
 * ZXing は初期表示に必要ないうえ小さくないので、その場合だけ動的 import する。
 */
export async function createQrDecoder(): Promise<QrDecoder> {
  return (await createNativeDecoder()) ?? (await createZxingDecoder());
}
