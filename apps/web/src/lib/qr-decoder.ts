import type { DecodeHintType } from "@zxing/library";

/**
 * QRコードのデコーダ。
 *
 * カメラ映像 → 文字列 の変換は `apps/web` の責務であり、`@syaken/shaken-parser` は
 * デコード済みの文字列しか受け取らない（CLAUDE.md 設計原則 1）。
 * デコードは端末内で完結し、画像・映像を外部へ送信しない（設計原則 2）。
 */
export interface QrDecoder {
  /**
   * 画像1枚からQRコードを1つ読み取る。
   *
   * @returns 読み取れた文字列。QRが見つからない場合は `null`
   */
  decode(imageData: ImageData): string | null;
}

/**
 * ImageData（RGBA）から ZXing に渡す輝度バッファを作る。
 *
 * 緑を重視した安価な計算式で、ZXing の `RGBLuminanceSource` が内部で使っているものと同じ。
 */
function toLuminances(imageData: ImageData): Uint8ClampedArray {
  const { data, width, height } = imageData;
  const luminances = new Uint8ClampedArray(width * height);

  for (let pixel = 0, offset = 0; pixel < luminances.length; pixel += 1, offset += 4) {
    luminances[pixel] = (data[offset] + 2 * data[offset + 1] + data[offset + 2]) / 4;
  }

  return luminances;
}

/**
 * QRデコーダを生成する。
 *
 * ZXing は初期表示に必要ないうえ小さくないので、カメラ起動時に動的 import する。
 */
export async function createQrDecoder(): Promise<QrDecoder> {
  const {
    BarcodeFormat,
    BinaryBitmap,
    DecodeHintType: DecodeHint,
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

  return {
    decode(imageData: ImageData): string | null {
      const source = new RGBLuminanceSource(
        toLuminances(imageData),
        imageData.width,
        imageData.height,
      );
      const bitmap = new BinaryBitmap(new HybridBinarizer(source));

      try {
        return reader.decodeWithState(bitmap).getText();
      } catch {
        // QRが写っていないフレームでは例外が飛ぶ。読み取り中は当たり前に起きるので握りつぶす。
        // 読み取り内容が例外に含まれる可能性があるため、ログにも出さない（設計原則 2）。
        return null;
      } finally {
        reader.reset();
      }
    },
  };
}
