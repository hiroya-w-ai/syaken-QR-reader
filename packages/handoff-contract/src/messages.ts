import { z } from 'zod';

import type { ShakenHandoffPayload } from './payload';

/**
 * メッセージのプロトコルバージョン。
 *
 * メッセージの型や意味を変えたときに上げる。ペイロードの構造は
 * {@link ShakenHandoffPayload} 側の `schemaVersion` が持つので、こちらは
 * **やり取りの手順**の版数になる。
 *
 * **この値を変えたら `docs/embedding.md` §2「メッセージを受け取る」の
 * サンプルコードと §3「やり取りの流れ」も同じ作業の中で更新すること。**
 * `tests/version.test.ts` が地雷として置いてあり、変更すると必ず赤くなる。
 */
export const EMBED_PROTOCOL_VERSION = 1;

/** 子（リーダー）から親へ送るメッセージの型 */
export const READER_MESSAGE_TYPES = [
  /** 読み込みが完了した。ハンドシェイクの開始を促す（内容を持たない） */
  'shaken-reader:ready',
  /** ハンドシェイクが成立した */
  'shaken-reader:connected',
  /** 読み取った車両情報 */
  'shaken-reader:result',
] as const;

/** 親から子（リーダー）へ送るメッセージの型 */
export const PARENT_MESSAGE_TYPE = 'shaken-reader:init';

/**
 * 子（リーダー）から親へ送るメッセージ。**送る側**の型。
 *
 * `result` の `payload` は組み立て済みの {@link ShakenHandoffPayload} になる。
 * 受け取る側は中身を信用できないので {@link ReceivedReaderMessage} を使う。
 */
export type ReaderToParentMessage =
  | { readonly type: 'shaken-reader:ready'; readonly protocolVersion: number }
  | { readonly type: 'shaken-reader:connected'; readonly protocolVersion: number }
  | {
      readonly type: 'shaken-reader:result';
      readonly protocolVersion: number;
      readonly payload: ShakenHandoffPayload;
    };

/**
 * 親が**受け取った**メッセージ。
 *
 * `payload` が `unknown` なのが {@link ReaderToParentMessage} との違い。
 * 封筒（型と版数）とペイロードの検証を分けているためで、中身は
 * `parseHandoffPayload()` に通してから使う。
 *
 * 分けている理由: ペイロードが壊れていても「リーダー由来ではある」と分かる方が、
 * 受け取り側は原因を切り分けやすい（無関係なメッセージなのか、形式が違うのか）。
 */
export type ReceivedReaderMessage =
  | { readonly type: 'shaken-reader:ready'; readonly protocolVersion: number }
  | { readonly type: 'shaken-reader:connected'; readonly protocolVersion: number }
  | {
      readonly type: 'shaken-reader:result';
      readonly protocolVersion: number;
      readonly payload: unknown;
    };

/** 親から子（リーダー）へ送るメッセージ */
export type ParentToReaderMessage = {
  readonly type: typeof PARENT_MESSAGE_TYPE;
  readonly protocolVersion: number;
};

const readerMessageSchema = z.object({
  type: z.enum(READER_MESSAGE_TYPES),
  protocolVersion: z.number(),
});

const parentMessageSchema = z.object({
  type: z.literal(PARENT_MESSAGE_TYPE),
  protocolVersion: z.number(),
});

/**
 * 受け取った値がリーダー由来のメッセージの形かを判定する。
 *
 * **ペイロードの中身までは見ない**（それは `parseHandoffPayload()` の仕事）。
 * `window` には拡張機能や他のライブラリのメッセージも届くため、
 * オリジンの照合とあわせて、扱う前に必ずこれを通すこと。
 */
export function isReaderMessage(value: unknown): value is ReceivedReaderMessage {
  return readerMessageSchema.safeParse(value).success;
}

/** 受け取った値が親からのメッセージの形かを判定する。リーダー側で使う */
export function isParentMessage(value: unknown): value is ParentToReaderMessage {
  return parentMessageSchema.safeParse(value).success;
}
