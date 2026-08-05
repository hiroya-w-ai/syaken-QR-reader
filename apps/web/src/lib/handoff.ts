import type {
  ElectronicShakenData,
  RegistrationStatus,
} from "@syaken/shaken-parser";

/**
 * 読み取った車検証データを、呼び出し側（業務システム）へ引き渡すための形。
 *
 * このアプリの役割は **QRの読み取りから引き渡しまで**で、車両登録フォームの構築や
 * DBへの保存は引き渡し先の責務とする。ここで定義する形が**外部との契約**になる。
 *
 * 引き渡しは端末内、または明示的に設定された送信先に対してのみ行う。
 * パースのためにサーバーへ送ることはしない（CLAUDE.md 設計原則 2）。
 */

/**
 * ペイロードの構造バージョン。
 *
 * 券面QRから取れる項目が増減したときに上げる。複数の業務システムから使われると、
 * すべてを同時に更新することはできないため、**受け取り側がバージョンで分岐できる**
 * 必要がある。項目の追加だけなら受け側は無視できるので、破壊的変更のときに上げる。
 *
 * - `1`: 初版
 * - `2`: `vehicleCategory` / `registrationStatus` を追加。あわせて
 *   **`plateNumber` が空文字になりうる**ようになった（抹消済み車両にはナンバーが無い）。
 *   「必ず値がある」と仮定していた受け取り側は壊れるため、追加だけだがバージョンを上げる
 *
 * **この値を変えたら `docs/embedding.md` §4「受け取るデータ」の
 * サンプルJSON・`schemaVersion` の履歴表も同じ作業の中で更新すること。**
 * あの文書は受け取り側の唯一の手順書で、ずれるとこちらで塞いだ不具合が向こうで再発する
 * （実際 2026-08-02 に `2` へ上げた際、文書が `1` のまま取り残された）。
 *
 * @remarks
 * パーサの `registrationStatus` に `unknown`（抹消かどうか判断できない）が加わったが、
 * **バージョンは 2 のまま据え置いている**。`unknown` はアプリ内部の中間状態で、
 * 引き渡しには載せないため（{@link HandoffVehicle} を参照）。受け取り側から見える
 * 値の範囲は変わっていない。
 */
export const HANDOFF_SCHEMA_VERSION = 2;

/** どの経路で読み取ったか。引き渡し先での監査・不具合調査に使う */
export type HandoffSource = "camera" | "photo" | "manual";

/**
 * 引き渡す車両情報。
 *
 * `ElectronicShakenData` から `rawSegments` を除いたもの。
 * 生のQRテキストは個人情報を含み、登録に必要な値はパース済みの項目で足りるため
 * **引き渡さない**（CLAUDE.md 設計原則 2）。
 * `Omit` で導出しているので、パーサ側の項目が増減するとここも自動で追従する。
 *
 * `registrationStatus` からは `unknown` を除いている。抹消かどうか判断できないまま
 * 引き渡すと、受け取り側が現役車として扱ってしまう恐れがあるため、
 * **確定した値だけを外へ出す**。確定は読み取り前に選んだ書類の種類で行われる。
 */
export type HandoffVehicle = Omit<
  ElectronicShakenData,
  "rawSegments" | "registrationStatus"
> & {
  readonly registrationStatus: Exclude<RegistrationStatus, "unknown">;
};

export interface ShakenHandoffPayload {
  readonly schemaVersion: number;
  readonly vehicle: HandoffVehicle;
  readonly meta: {
    /** 読み取りに使った経路。複数の経路を混ぜた場合は複数入る */
    readonly sources: readonly HandoffSource[];
  };
}

/**
 * 登録状態が確定したパース結果。
 *
 * 引き渡せるのはこの形になったものだけ。{@link isConfirmed} で絞り込む。
 */
export type ConfirmedShakenData = ElectronicShakenData & {
  readonly registrationStatus: Exclude<RegistrationStatus, "unknown">;
};

/**
 * 登録状態が確定しているかを判定する。
 *
 * 抹消かどうかは券面QRだけでは確定できず、読み取り前に選んだ書類の種類との
 * 突き合わせで決まる。確定していないものを引き渡さないための関門。
 */
export function isConfirmed(
  data: ElectronicShakenData,
): data is ConfirmedShakenData {
  return data.registrationStatus !== "unknown";
}

/**
 * パース結果から、引き渡し用のペイロードを組み立てる。
 *
 * **送る項目を増減したら `docs/embedding.md` §4 のサンプルJSONも同じ作業の中で
 * 更新すること。** ここが受け取り側から見える形そのもので、あのサンプルは
 * この関数の出力と一致していることを前提に読まれる。
 * 受け取り側が壊れる変更なら {@link HANDOFF_SCHEMA_VERSION} も上げる。
 */
export function buildHandoffPayload(
  data: ConfirmedShakenData,
  sources: readonly HandoffSource[],
): ShakenHandoffPayload {
  return {
    schemaVersion: HANDOFF_SCHEMA_VERSION,
    vehicle: {
      vehicleCategory: data.vehicleCategory,
      registrationStatus: data.registrationStatus,
      plateNumber: data.plateNumber,
      chassisNumber: data.chassisNumber,
      model: data.model,
      engineModel: data.engineModel,
      firstRegistrationYearMonth: data.firstRegistrationYearMonth,
      typeSpecificationNumber: data.typeSpecificationNumber,
      classificationNumber: data.classificationNumber,
    },
    meta: { sources },
  };
}

/**
 * 引き渡しの実装を差し替えるための境界。
 *
 * 業務システムごとに引き渡し方が変わるため、**この型の関数を1つ差し替えれば済む**
 * ようにしてある。想定している方式は以下の3つ。
 *
 * 1. **同一アプリ内の画面遷移**（最も安全）
 *    `sessionStorage` に置いて遷移し、遷移先で読んだら即削除する。
 *    ネットワークを一切通らない。
 *
 * 2. **別オリジンの業務システムへ POST**
 *    HTMLフォームの `method="post"` で送る。**GET（URLクエリ）は使わない** —
 *    車台番号・登録番号がサーバーのアクセスログ・Referer ヘッダ・ブラウザ履歴に
 *    残ってしまう（CLAUDE.md 設計原則 2）。
 *
 * 3. **iframe 埋め込み + `postMessage`**
 *    業務システムのスタックを問わずに組み込める。実装時は次を必ず守ること。
 *    - `postMessage` の `targetOrigin` に**具体的なオリジンを指定**する（`"*"` 禁止）
 *    - 親から受け取るメッセージは `event.origin` を**許可リストで検証**してから扱う
 *    - 埋め込み元を CSP の `frame-ancestors` で制限する。無制限だと、
 *      悪意あるサイトがこの画面を埋め込んで車検証データを取得できてしまう
 *    - 親側の `<iframe>` に `allow="camera"` が必要（無いとカメラ権限が下りない）
 */
export type HandoffTransport = (
  payload: ShakenHandoffPayload,
) => void | Promise<void>;
