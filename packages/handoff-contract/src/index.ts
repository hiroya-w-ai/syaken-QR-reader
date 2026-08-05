/**
 * 業務システムへの引き渡し契約。
 *
 * このアプリが `postMessage` で親（業務システム）へ渡す JSON の形と、
 * やり取りの手順を定義する。**外部との契約そのもの**なので、
 * アプリの内部実装からは切り離してある。
 *
 * ここに置く理由は2つ。
 *
 * 1. **テストを書ける場所を作るため。** `apps/web` にはテスト基盤が無く、
 *    契約が壊れても検出できなかった。版数を固定する地雷テスト
 *    （`tests/version.test.ts`）もここに置いている
 * 2. **実行時検証を提供するため。** 型だけでは受け取り側が届いたデータを
 *    検証できない。Zod スキーマと `parseHandoffPayload()` を公開する
 *
 * **npm には公開しない**（`private: true`）。`packages/shaken-parser` と同じく
 * モノレポ内部専用で、TypeScript のソースを直接 export している。
 * TypeScript の接続先には、install ではなく `docs/handoff-contract.ts` の
 * コピペ用スニペットを配る（ルート `README.md` の「配布方針」を参照）。
 *
 * DOM・ブラウザAPI・Node の組み込みモジュールに依存しないこと。
 * 受け取り側はブラウザとは限らず、サーバーサイドで検証されることもある。
 */

export {
  HANDOFF_SCHEMA_VERSION,
  HANDOFF_SOURCES,
  handoffRegistrationStatusSchema,
  handoffSourceSchema,
  handoffVehicleSchema,
  parseHandoffPayload,
  shakenHandoffPayloadSchema,
} from './payload';

export type {
  HandoffSource,
  HandoffValidationError,
  HandoffValidationErrorCode,
  HandoffValidationResult,
  HandoffVehicle,
  ShakenHandoffPayload,
} from './payload';

export {
  EMBED_PROTOCOL_VERSION,
  PARENT_MESSAGE_TYPE,
  READER_MESSAGE_TYPES,
  isParentMessage,
  isReaderMessage,
} from './messages';

export type {
  ParentToReaderMessage,
  ReaderToParentMessage,
  ReceivedReaderMessage,
} from './messages';
