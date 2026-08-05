import { parseElectronicShaken } from '@syaken/shaken-parser';
import type { ElectronicShakenData } from '@syaken/shaken-parser';
import { describe, expect, expectTypeOf, it } from 'vitest';

import {
  EMBED_PROTOCOL_VERSION,
  HANDOFF_SCHEMA_VERSION,
  HANDOFF_SOURCES,
  PARENT_MESSAGE_TYPE,
  READER_MESSAGE_TYPES,
  handoffRegistrationStatusSchema,
  handoffVehicleSchema,
  isReaderMessage,
  parseHandoffPayload,
} from '../src/index';
import type {
  HandoffSource,
  HandoffValidationErrorCode,
  HandoffVehicle,
  ReceivedReaderMessage,
  ShakenHandoffPayload,
} from '../src/index';

import {
  PROTOCOL_VERSION as SNIPPET_PROTOCOL_VERSION,
  SUPPORTED_SCHEMA_VERSION as SNIPPET_SCHEMA_VERSION,
  isReaderMessage as snippetIsReaderMessage,
  parseHandoffPayload as snippetParseHandoffPayload,
} from '../../../docs/handoff-contract';
import type {
  HandoffSource as SnippetHandoffSource,
  HandoffVehicle as SnippetHandoffVehicle,
  ReceivedReaderMessage as SnippetReceivedReaderMessage,
  RegistrationStatus as SnippetRegistrationStatus,
  ShakenHandoffPayload as SnippetShakenHandoffPayload,
  VehicleCategory as SnippetVehicleCategory,
} from '../../../docs/handoff-contract';
import { SAMPLES } from './fixtures';

/**
 * `docs/handoff-contract.ts`（写し）と `packages/handoff-contract`（正）の突き合わせ。
 *
 * ## なぜパッケージの外のファイルを import しているのか
 *
 * `docs/handoff-contract.ts` は、**TypeScript の接続先がコピーして自分のリポジトリで
 * 使うファイル**である。npm 配布をしない方針のため、これが実質的な配布物になっている
 * （ルート `README.md` の「配布方針」）。
 *
 * 写しである以上、正を変えたときに**黙って古くなる**。それを検出するのがこのテストで、
 * パッケージ外への相対 import は**そのために必要**なもの。
 * 「変な依存」に見えても消さないこと。消すと乖離が検出できなくなる。
 *
 * import しているのには、もうひとつ効果がある。`docs/handoff-contract.ts` は
 * どの `tsconfig` の `include` にも入っておらず、**`pnpm typecheck` で一度も
 * コンパイルされていなかった**。ここから import することで、このパッケージの
 * TypeScript プログラムに取り込まれ、型チェックの対象になる。
 *
 * ## 版数の地雷テスト（`version.test.ts`）では足りない理由
 *
 * あちらのコメントには「版を変えたら `docs/handoff-contract.ts` も更新すること」と
 * 書いてあるが、**地雷は版が変わったときしか鳴らない**。
 * そして運用ルールは「**項目の追加だけなら版を上げない**」である
 * （`HANDOFF_SCHEMA_VERSION` の JSDoc）。つまり:
 *
 *   項目を1つ足す → 版は 2 のまま → 地雷は鳴らない → 写しが古いまま配られる
 *
 * これは 2026-08-05 に丸一回かけて直した「受け取り側の手順書が実装から3か月ずれていた」
 * 問題とまったく同じ形。二重ではなく、**別のずれ方**を見ている。
 *
 * ## 落ちたときにどちらを直すか
 *
 * **正は `packages/handoff-contract`。写し（`docs/handoff-contract.ts`）を合わせる。**
 * 逆向きに直すと、Zod による検証と `docs/embedding.md` の手順書がずれる。
 *
 * 型の一致（`expectTypeOf`）は**コンパイル時**の検査なので、`pnpm test` ではなく
 * `pnpm typecheck` が赤くなる。振る舞いの一致は `pnpm test` で落ちる。
 */

/* -------------------------------------------------------------------------- */
/*  1. 型が一致していること（コンパイル時）                                   */
/* -------------------------------------------------------------------------- */

/**
 * ## なぜ `toEqualTypeOf` なのか（`toMatchTypeOf` や代入では足りない）
 *
 * `toEqualTypeOf` が見ているのは**代入可能性ではなく型の同一性**である。ここが要で、
 * 代入可能性で判定していると **プロパティに付いた `readonly` の差を取りこぼす**。
 * TypeScript では `{ readonly a: number }` と `{ a: number }` は相互に代入可能だからである
 * （`readonly T[]` → `T[]` のような**配列型そのもの**の `readonly` は別で、これは代入不可）。
 *
 * `toEqualTypeOf` なら両方とも捕まる。2026-08-06 に写しの `chassisNumber` へ
 * `readonly` を足して `pnpm typecheck` が赤くなることを確認済み。
 * **判定を「相互に代入可能か」へ緩めないこと。**
 */
describe('型の一致（落ちるのは pnpm typecheck）', () => {
  it('HandoffVehicle の型が同一', () => {
    // 片方向だけでは、項目の欠落か余剰のどちらかしか捕まえられない。
    // `toEqualTypeOf` は両方向を見る
    expectTypeOf<SnippetHandoffVehicle>().toEqualTypeOf<HandoffVehicle>();
    expectTypeOf<HandoffVehicle>().toEqualTypeOf<SnippetHandoffVehicle>();
  });

  it('ShakenHandoffPayload の型が同一', () => {
    expectTypeOf<SnippetShakenHandoffPayload>().toEqualTypeOf<ShakenHandoffPayload>();
    expectTypeOf<ShakenHandoffPayload>().toEqualTypeOf<SnippetShakenHandoffPayload>();
  });

  it('ReceivedReaderMessage の型が同一', () => {
    // ペイロードの型だけを見ていると**封筒**（メッセージの型と版数）のずれを見逃す。
    // 実際 2026-08-06 まで、写しの側にだけ `readonly` が無かった
    expectTypeOf<SnippetReceivedReaderMessage>().toEqualTypeOf<ReceivedReaderMessage>();
    expectTypeOf<ReceivedReaderMessage>().toEqualTypeOf<SnippetReceivedReaderMessage>();
  });

  it('取りうる値の型が一致している', () => {
    expectTypeOf<SnippetVehicleCategory>().toEqualTypeOf<HandoffVehicle['vehicleCategory']>();
    expectTypeOf<SnippetRegistrationStatus>().toEqualTypeOf<HandoffVehicle['registrationStatus']>();
    expectTypeOf<SnippetHandoffSource>().toEqualTypeOf<HandoffSource>();
  });

  it('検証失敗のコードが一致している', () => {
    // 名前が一致しているので、受け取り側は写しでも正でも同じ分岐が書ける
    expectTypeOf<HandoffValidationErrorCode>().toEqualTypeOf<
      'INVALID_PAYLOAD' | 'UNSUPPORTED_SCHEMA_VERSION'
    >();
  });
});

/* -------------------------------------------------------------------------- */
/*  2. 版数が一致していること                                                 */
/* -------------------------------------------------------------------------- */

describe('版数の一致', () => {
  it('SUPPORTED_SCHEMA_VERSION === HANDOFF_SCHEMA_VERSION', () => {
    expect(SNIPPET_SCHEMA_VERSION).toBe(HANDOFF_SCHEMA_VERSION);
  });

  it('PROTOCOL_VERSION === EMBED_PROTOCOL_VERSION', () => {
    expect(SNIPPET_PROTOCOL_VERSION).toBe(EMBED_PROTOCOL_VERSION);
  });
});

/* -------------------------------------------------------------------------- */
/*  3. 取りうる値の集合が一致していること                                     */
/* -------------------------------------------------------------------------- */

/**
 * 写しの `VEHICLE_CATEGORIES` / `REGISTRATION_STATUSES` / `HANDOFF_SOURCES` は
 * **export されていない**（接続先に見せる必要が無いため）。
 * そのため定数どうしを直接比べられないので、**正の側の値をすべて写しに通して
 * 判定が一致すること**で集合を突き合わせる。
 * 型の集合そのものは、上の「取りうる値の型が一致している」が固定している。
 */
const VEHICLE_CATEGORIES = handoffVehicleSchema.shape.vehicleCategory.options;
const REGISTRATION_STATUSES = handoffRegistrationStatusSchema.options;

/* -------------------------------------------------------------------------- */
/*  4. 振る舞いが一致していること                                             */
/* -------------------------------------------------------------------------- */

/** 判定だけを取り出したもの。成功／失敗の理由コードまでを突き合わせる */
type Judgment =
  | { readonly success: true }
  | { readonly success: false; readonly code: HandoffValidationErrorCode };

function judgeBySource(value: unknown): Judgment {
  const result = parseHandoffPayload(value);
  return result.success ? { success: true } : { success: false, code: result.error.code };
}

function judgeBySnippet(value: unknown): Judgment {
  const result = snippetParseHandoffPayload(value);
  return result.success ? { success: true } : { success: false, code: result.code };
}

const OK: Judgment = { success: true };
const INVALID: Judgment = { success: false, code: 'INVALID_PAYLOAD' };
const UNSUPPORTED: Judgment = { success: false, code: 'UNSUPPORTED_SCHEMA_VERSION' };

function parseSample(sample: (typeof SAMPLES)[number]): ElectronicShakenData {
  const result = parseElectronicShaken(sample.segments, {
    declaredDocument: sample.declaredDocument,
  });
  if (!result.success) {
    throw new Error(`フィクスチャのパースに失敗しました: ${result.error.code}`);
  }
  return result.data;
}

/**
 * `apps/web` の `buildHandoffPayload()` と同じ形を組み立てる
 * （あちらはアプリ側のコードなので import できない。`payload.test.ts` と同じ理屈）。
 */
function buildPayload(
  data: ElectronicShakenData,
  sources: readonly HandoffSource[],
): Record<string, unknown> {
  return {
    schemaVersion: HANDOFF_SCHEMA_VERSION,
    vehicle: { ...data },
    meta: { sources },
  };
}

/** 変形の土台に使う、正常なペイロード（登録車・ナンバーあり） */
const BASE_PAYLOAD = buildPayload(parseSample(SAMPLES[0]!), ['camera']);

interface MutablePayload {
  schemaVersion: unknown;
  vehicle: Record<string, unknown>;
  meta: Record<string, unknown>;
}

/**
 * 正常なペイロードを1箇所だけ壊す。
 *
 * `structuredClone` は使えない（このパッケージの `tsconfig` は `lib: ES2022` /
 * `types: []` で、Node の global を型として持たない）。
 */
function broken(mutate: (payload: MutablePayload) => void): unknown {
  const clone = JSON.parse(JSON.stringify(BASE_PAYLOAD)) as MutablePayload;
  mutate(clone);
  return clone;
}

/** 車両情報の項目。土台のペイロードから取る（正のスキーマと同じ並び） */
const VEHICLE_KEYS = Object.keys(handoffVehicleSchema.shape) as (keyof HandoffVehicle)[];

interface ParityCase {
  readonly label: string;
  readonly value: unknown;
  readonly expected: Judgment;
}

const CASES: readonly ParityCase[] = [
  /* --- 正常系（4パターンの車両区分 × 登録状態） --- */
  ...SAMPLES.map((sample) => ({
    label: `正常系: ${sample.label}`,
    value: buildPayload(parseSample(sample), ['camera']),
    expected: OK,
  })),
  {
    label: '正常系: 複数の経路を混ぜた sources',
    value: buildPayload(parseSample(SAMPLES[0]!), ['camera', 'photo', 'manual']),
    expected: OK,
  },

  /* ---
    知らない版。

    **版は正の `HANDOFF_SCHEMA_VERSION` から導出する。** 数字を直書きすると、
    版を上げたときに「対応している版」と衝突して、**写しは何もずれていないのに
    このテストが赤くなる**（例: `3` を直書きしたまま版を 3 へ上げると、
    正も写しも成功を返すのに UNSUPPORTED を期待してしまう）。
    乖離を知らせるための赤が、版を上げるたびの誤報になっては意味が無い。
  --- */
  {
    label: `版が ${HANDOFF_SCHEMA_VERSION - 1}（1つ古い）`,
    value: broken((p) => { p.schemaVersion = HANDOFF_SCHEMA_VERSION - 1; }),
    expected: UNSUPPORTED,
  },
  {
    label: `版が ${HANDOFF_SCHEMA_VERSION + 1}（1つ新しい）`,
    value: broken((p) => { p.schemaVersion = HANDOFF_SCHEMA_VERSION + 1; }),
    expected: UNSUPPORTED,
  },
  {
    label: `版が ${HANDOFF_SCHEMA_VERSION + 97}（大きく離れている）`,
    value: broken((p) => { p.schemaVersion = HANDOFF_SCHEMA_VERSION + 97; }),
    expected: UNSUPPORTED,
  },
  {
    // 版を読めなければ「知らない版」ではなく「壊れている」。両者は対応が違う
    label: '版が文字列（版として読めない）',
    value: broken((p) => { p.schemaVersion = '2'; }),
    expected: INVALID,
  },
  {
    label: '版が無い',
    value: broken((p) => { delete (p as Partial<MutablePayload>).schemaVersion; }),
    expected: INVALID,
  },
  {
    // `typeof NaN === 'number'` なので、素朴な `typeof` の判定は通してしまう。
    // 正は Zod の `z.number()` で弾くため、写しが `typeof` だけだとここで割れる
    // （`postMessage` の構造化複製は `NaN` をそのまま運ぶので実際に届きえる）
    label: '版が NaN',
    value: broken((p) => { p.schemaVersion = Number.NaN; }),
    expected: INVALID,
  },
  {
    label: '版が Infinity',
    value: broken((p) => { p.schemaVersion = Number.POSITIVE_INFINITY; }),
    expected: INVALID,
  },

  /* --- ペイロードがそもそもオブジェクトでない --- */
  { label: 'null', value: null, expected: INVALID },
  { label: 'undefined', value: undefined, expected: INVALID },
  { label: '文字列', value: 'shaken', expected: INVALID },
  { label: '数値', value: 42, expected: INVALID },
  { label: '配列', value: [], expected: INVALID },
  { label: '空オブジェクト', value: {}, expected: INVALID },

  /* --- vehicle の欠落・型違い --- */
  { label: 'vehicle が無い', value: broken((p) => { delete (p as Partial<MutablePayload>).vehicle; }), expected: INVALID },
  { label: 'vehicle が文字列', value: broken((p) => { (p as { vehicle: unknown }).vehicle = 'x'; }), expected: INVALID },
  { label: 'vehicle が配列', value: broken((p) => { (p as { vehicle: unknown }).vehicle = []; }), expected: INVALID },
  { label: 'vehicle が null', value: broken((p) => { (p as { vehicle: unknown }).vehicle = null; }), expected: INVALID },

  /* --- 項目ごとの欠落（9項目すべて） --- */
  ...VEHICLE_KEYS.map((key) => ({
    label: `vehicle.${key} が欠けている`,
    value: broken((p) => { delete p.vehicle[key]; }),
    expected: INVALID,
  })),

  /* --- 項目ごとの型違い（9項目すべて） --- */
  ...VEHICLE_KEYS.map((key) => ({
    label: `vehicle.${key} が数値`,
    value: broken((p) => { p.vehicle[key] = 1; }),
    expected: INVALID,
  })),
  ...VEHICLE_KEYS.map((key) => ({
    label: `vehicle.${key} が null`,
    value: broken((p) => { p.vehicle[key] = null; }),
    expected: INVALID,
  })),

  /* --- 列挙値の集合（正の側の値はすべて通り、知らない値は両方が弾く） --- */
  ...VEHICLE_CATEGORIES.map((category) => ({
    label: `vehicleCategory が ${category}`,
    value: broken((p) => { p.vehicle.vehicleCategory = category; }),
    expected: OK,
  })),
  {
    label: 'vehicleCategory が知らない値',
    value: broken((p) => { p.vehicle.vehicleCategory = 'truck'; }),
    expected: INVALID,
  },
  ...REGISTRATION_STATUSES.map((status) => ({
    label: `registrationStatus が ${status}`,
    value: broken((p) => { p.vehicle.registrationStatus = status; }),
    expected: OK,
  })),
  {
    // パーサの `unknown`（抹消かどうか判断できない）は外へ出さない
    label: 'registrationStatus が unknown',
    value: broken((p) => { p.vehicle.registrationStatus = 'unknown'; }),
    expected: INVALID,
  },
  ...HANDOFF_SOURCES.map((source) => ({
    label: `sources が [${source}]`,
    value: broken((p) => { p.meta.sources = [source]; }),
    expected: OK,
  })),
  {
    label: 'sources に知らない値',
    value: broken((p) => { p.meta.sources = ['fax']; }),
    expected: INVALID,
  },

  /* --- plateNumber の条件付き必須（抹消済みのときだけ空を許す） --- */
  {
    label: 'plateNumber が空 + 現役（抹消済みでないのに空）',
    value: broken((p) => { p.vehicle.plateNumber = ''; }),
    expected: INVALID,
  },
  {
    label: 'plateNumber が空 + 抹消済み',
    value: broken((p) => {
      p.vehicle.plateNumber = '';
      p.vehicle.registrationStatus = 'deregistered';
    }),
    expected: OK,
  },

  /* --- 桁数・形式 --- */
  { label: '初度登録年月が YYYY-M', value: broken((p) => { p.vehicle.firstRegistrationYearMonth = '2023-8'; }), expected: INVALID },
  { label: '初度登録年月が YYYY-MM-DD', value: broken((p) => { p.vehicle.firstRegistrationYearMonth = '2023-08-01'; }), expected: INVALID },
  { label: '型式指定番号が4桁', value: broken((p) => { p.vehicle.typeSpecificationNumber = '2018'; }), expected: INVALID },
  { label: '型式指定番号に英字', value: broken((p) => { p.vehicle.typeSpecificationNumber = '2018A'; }), expected: INVALID },
  { label: '類別区分番号が5桁', value: broken((p) => { p.vehicle.classificationNumber = '00071'; }), expected: INVALID },
  { label: '車台番号が空', value: broken((p) => { p.vehicle.chassisNumber = ''; }), expected: INVALID },
  { label: '型式が空', value: broken((p) => { p.vehicle.model = ''; }), expected: INVALID },
  { label: '原動機の型式が空', value: broken((p) => { p.vehicle.engineModel = ''; }), expected: INVALID },
  {
    // 正は `.trim()` を通してから空を見る。写しも同じでないと、
    // 空白だけの車台番号が接続先だけを素通りする
    label: '車台番号が空白だけ',
    value: broken((p) => { p.vehicle.chassisNumber = '   '; }),
    expected: INVALID,
  },
  {
    label: '自動車登録番号が空白だけ + 現役',
    value: broken((p) => { p.vehicle.plateNumber = ' \t '; }),
    expected: INVALID,
  },

  /* --- meta --- */
  { label: 'meta が無い', value: broken((p) => { delete (p as Partial<MutablePayload>).meta; }), expected: INVALID },
  { label: 'meta.sources が無い', value: broken((p) => { delete p.meta.sources; }), expected: INVALID },
  { label: 'meta.sources が文字列', value: broken((p) => { p.meta.sources = 'camera'; }), expected: INVALID },
];

describe('振る舞いの一致（同じ入力で同じ判定になること）', () => {
  it.each(CASES)('$label', ({ value, expected }) => {
    // 期待値とも突き合わせる。両方が同じように間違っていても気づけるように
    expect(judgeBySource(value)).toEqual(expected);
    expect(judgeBySnippet(value)).toEqual(expected);
  });
});

/* -------------------------------------------------------------------------- */
/*  5. isReaderMessage() の判定が一致していること                             */
/* -------------------------------------------------------------------------- */

interface MessageCase {
  readonly label: string;
  readonly value: unknown;
  readonly expected: boolean;
}

/**
 * メッセージの型は**正の `READER_MESSAGE_TYPES` から導出する**
 * （`VEHICLE_KEYS` や `VEHICLE_CATEGORIES` と同じ書き方）。
 * 手で並べていると、正にメッセージ型が増えたときに写しが古いまま緑になる。
 *
 * **この導出で見えるのは片方向だけである。** 写しは自分のメッセージ型の一覧を
 * export していない（接続先に見せる必要が無いため）ので、突き合わせられるのは
 *
 * - ✅ **正に型が増えたのに写しが追随していない** … 導出したケースが写しで false になる
 * - ❌ **写しにだけ余分な型がある** … 検出できない
 *
 * 後者を捕まえるには写し側も一覧を export する必要があるが、接続先に不要なものを
 * 見せることになるので採っていない。**完全な突き合わせだと思わないこと。**
 * 型のユニオン（上の「`ReceivedReaderMessage` の型が同一」）は両方向を見ているので、
 * 余分な型が**型として**足された場合はそちらが捕まえる。
 */
const MESSAGE_CASES: readonly MessageCase[] = [
  /* --- 正が定義しているメッセージ型（すべてリーダー由来と判定される） --- */
  ...READER_MESSAGE_TYPES.map((type) => ({
    label: `${type}`,
    value: { type, protocolVersion: EMBED_PROTOCOL_VERSION },
    expected: true,
  })),
  {
    label: 'result（payload つき）',
    value: {
      type: 'shaken-reader:result',
      protocolVersion: EMBED_PROTOCOL_VERSION,
      payload: BASE_PAYLOAD,
    },
    expected: true,
  },
  {
    // 版が違っても「リーダー由来ではある」。中身の判断は parseHandoffPayload の仕事
    label: '知らない protocolVersion',
    value: { type: 'shaken-reader:ready', protocolVersion: 99 },
    expected: true,
  },
  { label: 'protocolVersion が無い', value: { type: 'shaken-reader:ready' }, expected: false },
  { label: 'protocolVersion が文字列', value: { type: 'shaken-reader:ready', protocolVersion: '1' }, expected: false },
  {
    // schemaVersion と同じ理屈。`typeof` だけの判定だと写しが通してしまう
    label: 'protocolVersion が NaN',
    value: { type: 'shaken-reader:ready', protocolVersion: Number.NaN },
    expected: false,
  },
  {
    label: 'protocolVersion が Infinity',
    value: { type: 'shaken-reader:ready', protocolVersion: Number.POSITIVE_INFINITY },
    expected: false,
  },
  { label: 'type が無い', value: { protocolVersion: 1 }, expected: false },
  { label: '知らない type', value: { type: 'shaken-reader:hello', protocolVersion: 1 }, expected: false },
  {
    // 親から子へのメッセージ。リーダー由来ではない
    label: `${PARENT_MESSAGE_TYPE}（親からのメッセージ）`,
    value: { type: PARENT_MESSAGE_TYPE, protocolVersion: EMBED_PROTOCOL_VERSION },
    expected: false,
  },
  { label: '無関係なメッセージ（拡張機能など）', value: { type: 'webpackHotUpdate', data: [] }, expected: false },
  { label: 'null', value: null, expected: false },
  { label: 'undefined', value: undefined, expected: false },
  { label: '文字列', value: 'shaken-reader:ready', expected: false },
  { label: '配列', value: ['shaken-reader:ready', 1], expected: false },
];

describe('isReaderMessage の一致', () => {
  it.each(MESSAGE_CASES)('$label', ({ value, expected }) => {
    expect(isReaderMessage(value)).toBe(expected);
    expect(snippetIsReaderMessage(value)).toBe(expected);
  });
});
