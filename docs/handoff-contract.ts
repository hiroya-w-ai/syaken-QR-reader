/**
 * 電子車検証リーダー — 引き渡し契約（TypeScript の接続先向けコピペ用）
 * ============================================================================
 *
 * **このファイルは写しです。正は `packages/handoff-contract` にあります。**
 * リーダー側で契約を変えたときは、あちらを直してからここへ反映します。
 * 食い違いを見つけたら `packages/handoff-contract/src/payload.ts` を正としてください。
 *
 * ## 使い方
 *
 * このファイルをそのまま自分のリポジトリへコピーして import してください。
 * **npm パッケージとしては配布していません**（接続先が言語混在のため、
 * iframe 埋め込みで組み込む方式を採っています）。
 *
 * 依存はありません。Zod も使っていません。接続先に依存を強いないためです。
 * すでに Zod を使っているなら、同じ条件で自前のスキーマを書いても構いません。
 *
 * 組み込み手順の全体は `docs/embedding.md` を参照してください。
 *
 * ## 対応している版
 *
 * - `schemaVersion`（ペイロードの構造）: {@link SUPPORTED_SCHEMA_VERSION}
 * - `protocolVersion`（やり取りの手順）: {@link PROTOCOL_VERSION}
 *
 * **ここに数字を直書きしないこと。** 突き合わせのテストが見ているのは
 * export された定数だけなので、直書きするとその値だけが黙って古くなります。
 */

/* -------------------------------------------------------------------------- */
/*  型                                                                        */
/* -------------------------------------------------------------------------- */

/** 車両区分。`registered` = 登録車 / `light` = 軽自動車 */
export type VehicleCategory = 'registered' | 'light';

/** 登録状態。`active` = ナンバーあり / `deregistered` = 抹消済み */
export type RegistrationStatus = 'active' | 'deregistered';

/** どの経路で読み取ったか。監査・不具合調査に使えます */
export type HandoffSource = 'camera' | 'photo' | 'manual';

/** 引き渡される車両情報。**この9項目がすべて**です */
export interface HandoffVehicle {
  /** 車両区分（券面から読んだ値ではなく、QRの構造から判定した分類） */
  vehicleCategory: VehicleCategory;
  /**
   * 登録状態（同上）。
   *
   * **抹消済みの車両かどうかを判断できる唯一の手段**です。
   * ナンバーの有無では判定できません（抹消済みでも `plateNumber` に値が入ります）。
   */
  registrationStatus: RegistrationStatus;
  /**
   * 自動車登録番号。「運輸支局名 分類番号 ひらがな 一連指定番号」に正規化済み。
   *
   * **`registrationStatus === 'deregistered'` のときに限り空文字になりえます。**
   * 必須項目として扱っていると、抹消済み車両でバリデーションに掛かります。
   */
  plateNumber: string;
  /** 車台番号 */
  chassisNumber: string;
  /** 型式（排出ガス規制識別記号を含む） */
  model: string;
  /** 原動機の型式 */
  engineModel: string;
  /** 初度登録年月。ISO 8601 の `YYYY-MM` */
  firstRegistrationYearMonth: string;
  /** 型式指定番号（5桁の数字） */
  typeSpecificationNumber: string;
  /** 類別区分番号（4桁の数字）。**先頭の 0 に意味があるので数値化しないこと** */
  classificationNumber: string;
}

/** `shaken-reader:result` の `payload` に載って届くもの */
export interface ShakenHandoffPayload {
  schemaVersion: number;
  vehicle: HandoffVehicle;
  meta: {
    /**
     * 読み取りに使った経路。複数の経路を混ぜた場合は複数入ります。
     *
     * 受け取ったものを書き換える必要は無いので `readonly` です
     * （正の側の型と揃えてあります）。
     */
    sources: readonly HandoffSource[];
  };
}

/**
 * リーダーから届くメッセージ。`payload` は検証前なので `unknown` です。
 *
 * 受け取ったものを書き換える必要は無いので `readonly` です（正の側の型と揃えてあります）。
 */
export type ReceivedReaderMessage =
  | { readonly type: 'shaken-reader:ready'; readonly protocolVersion: number }
  | { readonly type: 'shaken-reader:connected'; readonly protocolVersion: number }
  | {
      readonly type: 'shaken-reader:result';
      readonly protocolVersion: number;
      readonly payload: unknown;
    };

/* -------------------------------------------------------------------------- */
/*  検証                                                                      */
/* -------------------------------------------------------------------------- */

/** この写しが対応しているペイロードの版 */
export const SUPPORTED_SCHEMA_VERSION = 2;

/** やり取りの手順の版。`init` を送るときに載せます */
export const PROTOCOL_VERSION = 1;

/**
 * 検証に失敗した理由。
 *
 * - `INVALID_PAYLOAD`: 形式が違う。壊れているか、リーダー以外から届いている
 * - `UNSUPPORTED_SCHEMA_VERSION`: 形式は読めたが**知らない版**。
 *   壊れているわけではなく、こちらの更新が追いついていないだけ
 */
export type HandoffValidationErrorCode =
  | 'INVALID_PAYLOAD'
  | 'UNSUPPORTED_SCHEMA_VERSION';

export type HandoffValidationResult =
  | { success: true; payload: ShakenHandoffPayload }
  | {
      success: false;
      code: HandoffValidationErrorCode;
      /** どこが不正だったか（`項目名: 理由`） */
      issues: string[];
      /** `UNSUPPORTED_SCHEMA_VERSION` のとき、実際に届いた版 */
      receivedSchemaVersion?: number;
    };

const VEHICLE_CATEGORIES: VehicleCategory[] = ['registered', 'light'];
const REGISTRATION_STATUSES: RegistrationStatus[] = ['active', 'deregistered'];
const HANDOFF_SOURCES: HandoffSource[] = ['camera', 'photo', 'manual'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * 版数として読める値かを判定します。
 *
 * `typeof value === 'number'` だけでは **`NaN` と `Infinity` を通してしまう**。
 * 正の側は Zod の `z.number()` で、これらを数値として扱いません
 * （`postMessage` の構造化複製は `NaN` をそのまま運ぶので、実際に届きえます）。
 */
function isVersionNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * 受け取ったメッセージがリーダー由来の形かを判定します。
 *
 * **ペイロードの中身までは見ません**（それは `parseHandoffPayload` の仕事）。
 * `window` には拡張機能や他のライブラリのメッセージも届くため、
 * オリジンの照合とあわせて、扱う前に必ず通してください。
 */
export function isReaderMessage(value: unknown): value is ReceivedReaderMessage {
  if (!isRecord(value)) return false;
  if (!isVersionNumber(value.protocolVersion)) return false;

  return (
    value.type === 'shaken-reader:ready' ||
    value.type === 'shaken-reader:connected' ||
    value.type === 'shaken-reader:result'
  );
}

/**
 * 届いたペイロードを検証します。**例外は投げません。**
 *
 * 版の確認を形式の検証より先に行います。知らない版は項目の構成そのものが
 * 違いうるので、形式エラーとして返すと「壊れている」と誤解するためです。
 * 両者は対応が違います（前者は自分の更新、後者は不具合の調査）。
 *
 * @example
 * ```ts
 * window.addEventListener('message', (event) => {
 *   if (event.origin !== READER_ORIGIN) return;      // ★必須
 *   if (!isReaderMessage(event.data)) return;
 *   if (event.data.type !== 'shaken-reader:result') return;
 *
 *   const result = parseHandoffPayload(event.data.payload);
 *   if (!result.success) {
 *     // 知らない版なら「フォームへ流し込まず、利用者に知らせて処理を止める」
 *     showError(result.code, result.issues);
 *     return;
 *   }
 *   fillVehicleForm(result.payload.vehicle);
 * });
 * ```
 */
export function parseHandoffPayload(value: unknown): HandoffValidationResult {
  if (!isRecord(value)) {
    return { success: false, code: 'INVALID_PAYLOAD', issues: ['ペイロードがオブジェクトではありません'] };
  }

  if (!isVersionNumber(value.schemaVersion)) {
    return { success: false, code: 'INVALID_PAYLOAD', issues: ['schemaVersion: 数値ではありません'] };
  }

  if (value.schemaVersion !== SUPPORTED_SCHEMA_VERSION) {
    return {
      success: false,
      code: 'UNSUPPORTED_SCHEMA_VERSION',
      issues: [
        `schemaVersion: 対応していない版です（届いた版: ${value.schemaVersion} / 対応している版: ${SUPPORTED_SCHEMA_VERSION}）`,
      ],
      receivedSchemaVersion: value.schemaVersion,
    };
  }

  const issues: string[] = [];
  const vehicle = value.vehicle;

  if (!isRecord(vehicle)) {
    issues.push('vehicle: オブジェクトではありません');
    return { success: false, code: 'INVALID_PAYLOAD', issues };
  }

  // 空かどうかは前後の空白を取り除いてから見ます。空白だけの値は「読み取れた」
  // ようで実際には読み取れていないため、リーダー側も同じ条件で弾いています。
  // なお**値そのものは正規化しません**（受け取ったオブジェクトをそのまま返します）。
  // リーダーが送る値はパーサ側で正規化済みなので、判定だけを揃えてあります。
  const requireNonEmptyString = (key: keyof HandoffVehicle): void => {
    const field = vehicle[key];
    if (typeof field !== 'string' || field.trim().length === 0) {
      issues.push(`vehicle.${key}: 空でない文字列である必要があります`);
    }
  };

  if (!VEHICLE_CATEGORIES.includes(vehicle.vehicleCategory as VehicleCategory)) {
    issues.push(`vehicle.vehicleCategory: ${VEHICLE_CATEGORIES.join(' / ')} のいずれかである必要があります`);
  }

  if (!REGISTRATION_STATUSES.includes(vehicle.registrationStatus as RegistrationStatus)) {
    issues.push(`vehicle.registrationStatus: ${REGISTRATION_STATUSES.join(' / ')} のいずれかである必要があります`);
  }

  // 抹消済みのときだけ空を許す。「抹消済みだから空」と「読み取りに失敗して空」を
  // 取り違えると、誤った車両情報のまま登録されてしまう
  if (typeof vehicle.plateNumber !== 'string') {
    issues.push('vehicle.plateNumber: 文字列である必要があります');
  } else if (
    vehicle.plateNumber.trim().length === 0 &&
    vehicle.registrationStatus !== 'deregistered'
  ) {
    issues.push('vehicle.plateNumber: 抹消済み以外では空にできません');
  }

  requireNonEmptyString('chassisNumber');
  requireNonEmptyString('model');
  requireNonEmptyString('engineModel');

  if (typeof vehicle.firstRegistrationYearMonth !== 'string' || !/^\d{4}-\d{2}$/.test(vehicle.firstRegistrationYearMonth)) {
    issues.push('vehicle.firstRegistrationYearMonth: YYYY-MM 形式である必要があります');
  }

  if (typeof vehicle.typeSpecificationNumber !== 'string' || !/^\d{5}$/.test(vehicle.typeSpecificationNumber)) {
    issues.push('vehicle.typeSpecificationNumber: 5桁の数字である必要があります');
  }

  if (typeof vehicle.classificationNumber !== 'string' || !/^\d{4}$/.test(vehicle.classificationNumber)) {
    issues.push('vehicle.classificationNumber: 4桁の数字である必要があります');
  }

  const meta = value.meta;
  if (!isRecord(meta) || !Array.isArray(meta.sources)) {
    issues.push('meta.sources: 配列である必要があります');
  } else if (!meta.sources.every((source) => HANDOFF_SOURCES.includes(source as HandoffSource))) {
    issues.push(`meta.sources: ${HANDOFF_SOURCES.join(' / ')} のいずれかである必要があります`);
  }

  if (issues.length > 0) {
    return { success: false, code: 'INVALID_PAYLOAD', issues };
  }

  return { success: true, payload: value as unknown as ShakenHandoffPayload };
}
