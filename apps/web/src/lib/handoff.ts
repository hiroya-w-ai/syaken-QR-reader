import { HANDOFF_SCHEMA_VERSION } from "@syaken/handoff-contract";
import type {
  HandoffSource,
  ShakenHandoffPayload,
} from "@syaken/handoff-contract";
import type {
  ElectronicShakenData,
  RegistrationStatus,
} from "@syaken/shaken-parser";

/**
 * 読み取った車検証データを、呼び出し側（業務システム）へ引き渡すための処理。
 *
 * このアプリの役割は **QRの読み取りから引き渡しまで**で、車両登録フォームの構築や
 * DBへの保存は引き渡し先の責務とする。
 *
 * **契約そのもの（ペイロードの型・版数・メッセージ形式）は
 * `@syaken/handoff-contract` にある。** ここに置くのはアプリ側の組み立てロジックだけで、
 * 外部から見える形を変えるときは契約パッケージを直す。
 *
 * 引き渡しは端末内、または明示的に設定された送信先に対してのみ行う。
 * パースのためにサーバーへ送ることはしない（CLAUDE.md 設計原則 2）。
 */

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
 * 受け取り側が壊れる変更なら `HANDOFF_SCHEMA_VERSION` も上げる
 * （`@syaken/handoff-contract`。上げると版数の地雷テストが赤くなる）。
 *
 * この出力が契約スキーマを通ることは、契約パッケージのテストで固定している。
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
