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
 * 例: `沖縄 506 れ 1234`。QR上は全角数字・複数スペースで符号化されているため、
 * パーサ側で「運輸支局名 分類番号 ひらがな 一連指定番号」を半角スペース区切りに
 * 正規化してから保持する。
 *
 * **単体では空を許容する。** ただし {@link electronicShakenDataSchema} 側で、
 * 抹消済みと確定していない限り空を認めない。
 *
 * @remarks
 * 当初は「抹消済みの車両にはナンバーが無い」と想定していたが、返納証明書・
 * 登録識別情報等通知書の実機サンプルはいずれも**ナンバーを持っていた**。
 * 抹消済みでも空にならない可能性が高いが、未確認の書類で空になる場合に
 * パース全体を失敗させたくないため、`deregistered` のときだけ空を許している。
 */
export const plateNumberSchema = z.string().trim();

export type PlateNumber = z.infer<typeof plateNumberSchema>;

/* -------------------------------------------------------------------------- */
/*  車検証の種類                                                              */
/* -------------------------------------------------------------------------- */

/**
 * 車両区分。
 *
 * - `registered`: 登録車（いわゆる乗用車。運輸支局の登録を受ける）
 * - `light`: 軽自動車（軽自動車検査協会の検査を受ける）
 *
 * 券面QRのブロックヘッダの形が異なる（登録車は `2` の1項目、軽自動車は
 * `K` + ブロック番号の2項目）ため、パース時に必ず判定している。
 */
export const VEHICLE_CATEGORIES = ['registered', 'light'] as const;

export const vehicleCategorySchema = z.enum(VEHICLE_CATEGORIES);

export type VehicleCategory = z.infer<typeof vehicleCategorySchema>;

/** 車両区分の日本語名。画面表示・警告メッセージで使う */
export const VEHICLE_CATEGORY_LABELS: Record<VehicleCategory, string> = {
  registered: '登録車',
  light: '軽自動車',
};

/**
 * 登録状態。
 *
 * - `active`: ナンバーが付いている（通常の車検証・自動車検査証記録事項）
 * - `deregistered`: 抹消済み（登録識別情報等通知書 / 自動車検査証返納証明書）
 * - `unknown`: **判断できない**
 *
 * @remarks
 * `unknown` があるのは、券面QRから言えるのが「抹消**である**」ことだけだからである。
 * 抹消の判定は「抹消済みの書類にのみ現れるブロックの有無」で行っているため、
 * 証拠が見つからない状態には次の2つの意味があり、QRだけでは区別できない。
 *
 * 1. 通常の車検証なので、そもそも証拠が存在しない
 * 2. 抹消済みの書類だが、証拠のQRをまだ読み取っていない
 *
 * これを `active` と断定すると、**抹消車がナンバーありとして引き渡される**。
 * そのためパーサは `unknown` に倒し、確定は利用者が申告した書類の種類
 * （{@link DOCUMENT_KINDS}）との突き合わせで行う。
 */
export const REGISTRATION_STATUSES = ['active', 'deregistered', 'unknown'] as const;

export const registrationStatusSchema = z.enum(REGISTRATION_STATUSES);

export type RegistrationStatus = z.infer<typeof registrationStatusSchema>;

/** 登録状態の日本語名。画面表示・警告メッセージで使う */
export const REGISTRATION_STATUS_LABELS: Record<RegistrationStatus, string> = {
  active: 'ナンバーあり',
  deregistered: '抹消',
  unknown: '登録状態 不明',
};

/* -------------------------------------------------------------------------- */
/*  書類の種類（利用者の申告）                                                */
/* -------------------------------------------------------------------------- */

/**
 * 利用者が読み取り前に申告する、手元の書類の種類。
 *
 * 値は**券面の表題そのもの**に対応させてある。「乗用車か軽自動車か」「抹消かどうか」を
 * 利用者に判断させると誤りうるが、表題を選ぶだけなら紙を見れば決まる。
 * 抹消済みの書類は車両区分ごとに表題が異なるため、これで4パターンすべてを表せる。
 *
 * - `inspection-certificate`: 自動車検査証／自動車検査証記録事項（現役。区分は自動判定）
 * - `registration-notice`: 登録識別情報等通知書（登録車・抹消済み）
 * - `return-certificate`: 自動車検査証返納証明書（軽自動車・抹消済み）
 */
export const DOCUMENT_KINDS = [
  'inspection-certificate',
  'registration-notice',
  'return-certificate',
] as const;

export const documentKindSchema = z.enum(DOCUMENT_KINDS);

export type DocumentKind = z.infer<typeof documentKindSchema>;

/** 書類の日本語名。券面の表題をそのまま使う */
export const DOCUMENT_KIND_LABELS: Record<DocumentKind, string> = {
  'inspection-certificate': '自動車検査証／自動車検査証記録事項',
  'registration-notice': '登録識別情報等通知書',
  'return-certificate': '自動車検査証返納証明書',
};

/**
 * 各書類が期待する車両区分・登録状態。
 *
 * 券面QRのフォーマット知識はこのパッケージに閉じ込める（CLAUDE.md 設計原則 1）ため、
 * 「どの書類がどの区分・状態に対応するか」もここに置く。画面側はこの表を持たない。
 */
export const DOCUMENT_EXPECTATIONS: Record<
  DocumentKind,
  {
    /** 期待する車両区分。`null` なら区分を問わない（現役の車検証は登録車・軽の両方にある） */
    readonly vehicleCategory: VehicleCategory | null;
    /** 期待する登録状態 */
    readonly registrationStatus: Exclude<RegistrationStatus, 'unknown'>;
  }
> = {
  'inspection-certificate': { vehicleCategory: null, registrationStatus: 'active' },
  'registration-notice': { vehicleCategory: 'registered', registrationStatus: 'deregistered' },
  'return-certificate': { vehicleCategory: 'light', registrationStatus: 'deregistered' },
};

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
 *
 * **読み取った生のQRテキストはこの型に含めない**（CLAUDE.md 設計原則 2）。
 * 券面QRには所有者の氏名・住所がそのまま入っており、結果に含めると
 * `console.log(result.data)` や `JSON.stringify(result.data)` の一行で漏れる。
 * 呼び出し側は**入力として同じデータを元から持っている**ので返す必要が無く、
 * 正規化した形が要るなら {@link normalizeQrSegments} を直接呼べばよい。
 * デバッグのために戻したくなったら、この型ではなく別の経路を用意すること。
 *
 * 実際に返す項目がここで定義したものだけであることは、
 * `tests/parser.test.ts` の「返すのは決められた9項目だけ」で固定している。
 */
export const electronicShakenDataSchema = z
  .object({
    /** 車両区分（登録車 / 軽自動車） */
    vehicleCategory: vehicleCategorySchema,

    /** 登録状態（ナンバーあり / 抹消済み / 判断できない） */
    registrationStatus: registrationStatusSchema,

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
  })
  .superRefine((data, ctx) => {
    // 登録番号が空なのは、読み取りに失敗している。
    // 「抹消済みだから空」なのか「読めなかったから空」なのかを取り違えると、
    // 誤った車両情報のまま登録されてしまうため、ここで失敗させる。
    //
    // 抹消済みと**確定した**ときだけ空を許す。実機サンプルでは抹消済みでも
    // ナンバーが入っていたが、未確認の書類で空になる可能性を残している。
    // `unknown`（判断できない）で空を通してしまうと、この安全網が最も必要な
    // 「読み取り途中」の状態で外れてしまう
    if (data.registrationStatus !== 'deregistered' && data.plateNumber.length === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['plateNumber'],
        message: '自動車登録番号が空です',
      });
    }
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
 * - `INCOMPLETE_SCAN`: 項目は取り出せたが、**申告された書類の判定に必要なQRがまだ読めていない**。
 *   抹消済みの書類だと申告されたのに、抹消を示すブロックが見つからない場合に返す。
 *   利用者が読み取りを続ければ解消するため、他のコードとは扱いが異なる
 * - `AMBIGUOUS_ORDER`: **QRの並び順を確定できない**。登録車は読み取り順を問わずに
 *   解決を試みるが、複数の並びが等しくもっともらしい場合にこれを返す。
 *   利用者が券面どおりに並べ替えれば解消するため、これも扱いが異なる
 */
export const PARSE_ERROR_CODES = [
  'EMPTY_INPUT',
  'UNSUPPORTED_FORMAT',
  'INVALID_FIELD',
  'INCOMPLETE_SCAN',
  'AMBIGUOUS_ORDER',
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
 * 警告の理由。
 *
 * - `DOCUMENT_MISMATCH`: 利用者が申告した書類と、読み取ったQRから判定した内容が食い違う
 * - `ORDER_NOT_VERIFIED`: **QRの並び順を検証していない**。登録車は全順列を試して
 *   読み取り順への依存を消しているが、枚数が上限を超えると総当たりを諦め、
 *   読み取り順のまま1回だけ試す。値が途中で割れた候補（型式 `6AA-` など）を
 *   黙って通しうるため、成功させたうえで利用者に確認を求める。
 *
 *   **`AMBIGUOUS_ORDER`（失敗）ではないのは、並べ替えても解消しないから。**
 *   上限を超えると総当たり自体を行わないので、券面どおりに並べ直しても
 *   検証は走らない。失敗させると、正しく並べて読んだQRまで読めなくなる
 */
export const PARSE_WARNING_CODES = ['DOCUMENT_MISMATCH', 'ORDER_NOT_VERIFIED'] as const;

export const parseWarningCodeSchema = z.enum(PARSE_WARNING_CODES);

export type ParseWarningCode = (typeof PARSE_WARNING_CODES)[number];

/**
 * パースは成功したが、利用者に確認してほしいこと。
 *
 * 失敗させるほどではないが黙って進めるべきでもない、という中間の状態を表す。
 * `message` には読み取り内容を埋め込まない（CLAUDE.md 設計原則 2）。
 */
export interface ParseWarning {
  readonly code: ParseWarningCode;
  readonly message: string;
}

/**
 * パース結果。例外を投げる代わりに、成功／失敗を判別可能なユニオンで返す
 * （CLAUDE.md 設計原則 3）。
 *
 * `warnings` は省略可能。既存の呼び出し側は無視できる。
 */
export type ParseResult<T> =
  | {
      readonly success: true;
      readonly data: T;
      readonly warnings?: readonly ParseWarning[];
    }
  | { readonly success: false; readonly error: ParseError };
