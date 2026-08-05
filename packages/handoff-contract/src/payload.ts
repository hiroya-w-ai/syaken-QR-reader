import {
  chassisNumberSchema,
  classificationNumberSchema,
  engineModelSchema,
  isoYearMonthSchema,
  modelSchema,
  plateNumberSchema,
  registrationStatusSchema,
  typeSpecificationNumberSchema,
  vehicleCategorySchema,
} from '@syaken/shaken-parser';
import type { ElectronicShakenData } from '@syaken/shaken-parser';
import { z } from 'zod';

/**
 * ペイロードの構造バージョン。
 *
 * 券面QRから取れる項目が増減したときに上げる。複数の業務システムから使われると、
 * すべてを同時に更新することはできないため、**受け取り側がバージョンで分岐できる**
 * 必要がある。項目の追加だけなら受け側は無視できるので、破壊的変更のときに上げる。
 *
 * - `1`: 初版
 * - `2`: `vehicleCategory` / `registrationStatus` を追加。あわせて
 *   **`plateNumber` が空文字になりうる**ようになった（抹消済み車両）。
 *   「必ず値がある」と仮定していた受け取り側は壊れるため、追加だけだが版を上げる
 *
 * **この値を変えたら `docs/embedding.md` §4「受け取るデータ」の
 * サンプルJSON・履歴表、`docs/handoff-contract.ts`、`/embed-demo` の
 * `SUPPORTED_SCHEMA_VERSION` も同じ作業の中で更新すること。**
 * 忘れると受け取り側の手順書が実装からずれる（実際 2026-08-02 に起きた）。
 * `tests/version.test.ts` が地雷として置いてあり、変更すると必ず赤くなる。
 */
export const HANDOFF_SCHEMA_VERSION = 2;

/** どの経路で読み取ったか。引き渡し先での監査・不具合調査に使う */
export const HANDOFF_SOURCES = ['camera', 'photo', 'manual'] as const;

export const handoffSourceSchema = z.enum(HANDOFF_SOURCES);

export type HandoffSource = z.infer<typeof handoffSourceSchema>;

/**
 * 引き渡す登録状態。
 *
 * パーサの `registrationStatus` から **`unknown`（抹消かどうか判断できない）を除いた**もの。
 * 判断できないまま引き渡すと受け取り側が現役車として扱う恐れがあるため、
 * **確定した値だけを外へ出す**。パーサの列挙から導出しているので、
 * あちらに値が増えればここも追従する。
 */
export const handoffRegistrationStatusSchema = registrationStatusSchema.exclude(['unknown']);

/**
 * 引き渡す車両情報のスキーマ。
 *
 * 各項目は `@syaken/shaken-parser` が公開しているスキーマを**再利用**している。
 * 手で書き直すと、パーサ側の桁数や正規化の条件が変わったときに黙ってずれる。
 *
 * `satisfies Record<keyof ElectronicShakenData, …>` を付けているのが要で、
 * **パーサの項目が増えても減ってもここがコンパイルエラーになる**
 * （不足すれば「プロパティがありません」、余分があれば「不明なプロパティ」）。
 * 契約が古いままパーサだけ変わる状態を型で防いでいる。
 *
 * 項目の並びは `docs/embedding.md` §4 のサンプルJSONに揃えてある。
 * JSON のキー順に意味は無いが、検証を通した値をそのまま画面に出したときに
 * **手順書のサンプルと見た目が一致する**方が、受け取り側が突き合わせやすい。
 */
export const handoffVehicleSchema = z.object({
  /** 車両区分（登録車 / 軽自動車） */
  vehicleCategory: vehicleCategorySchema,
  /** 登録状態（ナンバーあり / 抹消済み） */
  registrationStatus: handoffRegistrationStatusSchema,
  /** 自動車登録番号。**抹消済みのときだけ空文字になりうる**（下の `superRefine`） */
  plateNumber: plateNumberSchema,
  /** 車台番号 */
  chassisNumber: chassisNumberSchema,
  /** 型式 */
  model: modelSchema,
  /** 原動機の型式 */
  engineModel: engineModelSchema,
  /** 初度登録年月（ISO 8601 の `YYYY-MM`） */
  firstRegistrationYearMonth: isoYearMonthSchema,
  /** 型式指定番号（券面QRの9桁コードの先頭5桁） */
  typeSpecificationNumber: typeSpecificationNumberSchema,
  /** 類別区分番号（券面QRの9桁コードの後半4桁） */
  classificationNumber: classificationNumberSchema,
} satisfies Record<keyof ElectronicShakenData, z.ZodType>);

/**
 * 引き渡す車両情報。
 *
 * **型はスキーマから導出する**（`z.infer`）。型とスキーマを別々に書くと、
 * 片方だけ直したときに黙ってずれるため。
 */
export type HandoffVehicle = z.infer<typeof handoffVehicleSchema>;

/**
 * 引き渡しペイロード。**これが外部との契約そのもの**。
 *
 * 生のQRテキストは含まない。個人情報を含むうえ、登録に必要な値はパース済みの項目で
 * 足りるため（CLAUDE.md 設計原則 2）。パーサがそもそも返さないので、
 * 構造的に混入しない。
 */
export const shakenHandoffPayloadSchema = z
  .object({
    schemaVersion: z.number(),
    vehicle: handoffVehicleSchema,
    meta: z.object({
      /** 読み取りに使った経路。複数の経路を混ぜた場合は複数入る */
      sources: z.array(handoffSourceSchema).readonly(),
    }),
  })
  .superRefine((data, ctx) => {
    // 登録番号が空なのは、抹消済みでない限り読み取りに失敗している。
    // 「抹消済みだから空」と「読めなかったから空」を取り違えると、
    // 誤った車両情報のまま登録されてしまう（パーサ側と同じ条件）
    if (
      data.vehicle.registrationStatus !== 'deregistered' &&
      data.vehicle.plateNumber.length === 0
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['vehicle', 'plateNumber'],
        message: '自動車登録番号が空です',
      });
    }
  });

export type ShakenHandoffPayload = z.infer<typeof shakenHandoffPayloadSchema>;

/* -------------------------------------------------------------------------- */
/*  受け取り側の検証                                                          */
/* -------------------------------------------------------------------------- */

/**
 * 検証に失敗した理由。
 *
 * - `INVALID_PAYLOAD`: 形式が違う。壊れているか、リーダー以外から届いている
 * - `UNSUPPORTED_SCHEMA_VERSION`: 形式は読めたが、**知らない版**だった。
 *   受け取り側の更新が追いついていないだけで、壊れているわけではない
 */
export type HandoffValidationErrorCode = 'INVALID_PAYLOAD' | 'UNSUPPORTED_SCHEMA_VERSION';

export interface HandoffValidationError {
  readonly code: HandoffValidationErrorCode;
  /** 画面に出せる日本語のメッセージ */
  readonly message: string;
  /** `INVALID_PAYLOAD` のとき、どの項目が不正だったか（`項目名: 理由`） */
  readonly issues?: readonly string[];
  /** `UNSUPPORTED_SCHEMA_VERSION` のとき、実際に届いた版 */
  readonly receivedSchemaVersion?: number;
}

/**
 * 検証の結果。**例外を投げず、成功／失敗を判別できるユニオンで返す**
 * （`@syaken/shaken-parser` の `ParseResult` と同じ流儀。CLAUDE.md 設計原則 3）。
 */
export type HandoffValidationResult =
  | { readonly success: true; readonly payload: ShakenHandoffPayload }
  | { readonly success: false; readonly error: HandoffValidationError };

/** 版だけを先に読むためのスキーマ。形式エラーと版違いを区別するために使う */
const schemaVersionProbe = z.object({ schemaVersion: z.number() });

/**
 * 受け取ったペイロードを検証する。**受け取り側が使う入口**。
 *
 * 版の確認を**形式の検証より先**に行う。知らない版は項目の構成そのものが違いうるので、
 * 形式エラーとして返すと受け取り側が「壊れている」と誤解する。両者は対応が違う
 * （前者は自分の更新、後者は不具合の調査）。
 *
 * @example
 * ```ts
 * const result = parseHandoffPayload(event.data.payload);
 * if (!result.success) {
 *   if (result.error.code === 'UNSUPPORTED_SCHEMA_VERSION') {
 *     // リーダーが新しい。利用者に知らせて処理を止める
 *   }
 *   return;
 * }
 * fillVehicleForm(result.payload.vehicle);
 * ```
 */
export function parseHandoffPayload(value: unknown): HandoffValidationResult {
  const probed = schemaVersionProbe.safeParse(value);

  if (probed.success && probed.data.schemaVersion !== HANDOFF_SCHEMA_VERSION) {
    return {
      success: false,
      error: {
        code: 'UNSUPPORTED_SCHEMA_VERSION',
        message: `対応していないデータ形式です（届いた版: ${probed.data.schemaVersion} / 対応している版: ${HANDOFF_SCHEMA_VERSION}）。`,
        receivedSchemaVersion: probed.data.schemaVersion,
      },
    };
  }

  const parsed = shakenHandoffPayloadSchema.safeParse(value);

  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: 'INVALID_PAYLOAD',
        message: '引き渡しデータの形式が正しくありません。',
        issues: parsed.error.issues.map(
          (issue) => `${issue.path.join('.')}: ${issue.message}`,
        ),
      },
    };
  }

  return { success: true, payload: parsed.data };
}
