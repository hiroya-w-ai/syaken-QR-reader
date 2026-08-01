import { z } from 'zod';

/* -------------------------------------------------------------------------- */
/*  プリミティブ                                                              */
/* -------------------------------------------------------------------------- */

/**
 * ISO 8601 の年月（`YYYY-MM`）。初度登録年月など、日を持たない項目に使う。
 *
 * 券面QRの日付は西暦下2桁で符号化されているため、パーサ内部で4桁に補って
 * この形で保持する（CLAUDE.md コーディング規約）。
 */
export const isoYearMonthSchema = z
  .string()
  .regex(/^\d{4}-\d{2}$/, 'ISO 8601 の年月（YYYY-MM）である必要があります');

export type IsoYearMonth = z.infer<typeof isoYearMonthSchema>;

/**
 * 自動車登録番号（いわゆるナンバー）。
 *
 * 例: `沖縄 506 れ 9488`。QR上は全角数字・複数スペースで符号化されているため、
 * パーサ側で「運輸支局名 分類番号 ひらがな 一連指定番号」を半角スペース区切りに
 * 正規化してから保持する。
 */
export const plateNumberSchema = z
  .string()
  .trim()
  .min(1, '自動車登録番号が空です');

export type PlateNumber = z.infer<typeof plateNumberSchema>;

/**
 * 車台番号。
 *
 * 例: `MXPK11-0000001`。国産車では「型式-通し番号」形式が多く、
 * 国際的な17桁VINとは異なる形式もあるため、桁数の固定バリデーションは行わない。
 */
export const chassisNumberSchema = z
  .string()
  .trim()
  .min(1, '車台番号が空です');

export type ChassisNumber = z.infer<typeof chassisNumberSchema>;

/**
 * 型式。
 *
 * 例: `6AA-MXPK11`。「排出ガス規制識別記号 - 型式」の形式。
 * 券面QRでは記号部分と型式部分が別のQRに分かれて印字されることがあるため、
 * 全セグメントを連結してから取り出す（{@link ChassisNumber} と異なりハイフンは
 * データ側に含まれている）。
 */
export const modelSchema = z.string().trim().min(1, '型式が空です');

export type Model = z.infer<typeof modelSchema>;

/** 原動機の型式。例: `M15A-1NM` */
export const engineModelSchema = z.string().trim().min(1, '原動機の型式が空です');

export type EngineModel = z.infer<typeof engineModelSchema>;

/**
 * 型式指定番号。
 *
 * 券面QRでは類別区分番号と結合した9桁の数値で符号化されており、その**先頭5桁**。
 * 例: `201860007` → `20186`
 */
export const typeSpecificationNumberSchema = z
  .string()
  .regex(/^\d{5}$/, '型式指定番号は5桁の数字である必要があります');

export type TypeSpecificationNumber = z.infer<typeof typeSpecificationNumberSchema>;

/**
 * 類別区分番号。
 *
 * 券面QRでは型式指定番号と結合した9桁の数値で符号化されており、その**後半4桁**。
 * 例: `201860007` → `0007`（先頭の 0 が意味を持つため文字列で保持する）
 */
export const classificationNumberSchema = z
  .string()
  .regex(/^\d{4}$/, '類別区分番号は4桁の数字である必要があります');

export type ClassificationNumber = z.infer<typeof classificationNumberSchema>;

/* -------------------------------------------------------------------------- */
/*  電子車検証データ                                                          */
/* -------------------------------------------------------------------------- */

/**
 * 電子車検証の券面QRコードから読み取れる情報。
 *
 * 券面QRに含まれるのは車検証の一部の項目のみで、有効期間の満了する日などの
 * 詳細な記録事項はICタグおよび「自動車検査証記録事項」を参照する必要がある。
 */
export const electronicShakenDataSchema = z.object({
  /** 自動車登録番号（ナンバー） */
  plateNumber: plateNumberSchema,

  /** 車台番号 */
  chassisNumber: chassisNumberSchema,

  /** 原動機の型式 */
  engineModel: engineModelSchema,

  /** 型式 */
  model: modelSchema,

  /** 初度登録年月 */
  firstRegistrationYearMonth: isoYearMonthSchema,

  /** 型式指定番号（券面QRの9桁コードの先頭5桁） */
  typeSpecificationNumber: typeSpecificationNumberSchema,

  /** 類別区分番号（券面QRの9桁コードの後半4桁） */
  classificationNumber: classificationNumberSchema,

  /**
   * 読み取った生のQRテキスト（デコード結果）を、読み取った順に保持したもの。
   *
   * 電子車検証の券面には複数のQRコードが印字され、1つのレコードが複数のQRに
   * またがって分割されているため配列で保持する。仕様変更やパース失敗時の
   * 原因調査に使えるよう、加工前の文字列をそのまま残す。
   * 個人情報を含むため、サーバーへ送信・ログ出力してはならない（CLAUDE.md 設計原則 2）。
   */
  rawSegments: z.array(z.string()).readonly(),
});

export type ElectronicShakenData = z.infer<typeof electronicShakenDataSchema>;

/* -------------------------------------------------------------------------- */
/*  パース結果                                                                */
/* -------------------------------------------------------------------------- */

/**
 * パース失敗の理由。
 *
 * - `EMPTY_INPUT`: 入力が空、または空文字のみ
 * - `UNSUPPORTED_FORMAT`: 電子車検証の券面QRとして解釈できない（フィールド数が足りないなど）
 * - `INVALID_FIELD`: 構造は読めたが、項目の値がスキーマを満たさない
 */
export const PARSE_ERROR_CODES = [
  'EMPTY_INPUT',
  'UNSUPPORTED_FORMAT',
  'INVALID_FIELD',
] as const;

export const parseErrorCodeSchema = z.enum(PARSE_ERROR_CODES);

export type ParseErrorCode = (typeof PARSE_ERROR_CODES)[number];

/**
 * パース失敗の詳細。
 *
 * `message` はログ・画面表示に使うため、車台番号などの読み取り内容を
 * 埋め込まないこと（CLAUDE.md 設計原則 2）。
 */
export interface ParseError {
  readonly code: ParseErrorCode;
  readonly message: string;
  /** スキーマ検証で複数の項目が不正だった場合の内訳（`項目名: 理由` の形式） */
  readonly issues?: readonly string[];
}

/**
 * パース結果。例外を投げる代わりに、成功／失敗を判別可能なユニオンで返す
 * （CLAUDE.md 設計原則 3）。
 */
export type ParseResult<T> =
  | { readonly success: true; readonly data: T }
  | { readonly success: false; readonly error: ParseError };
