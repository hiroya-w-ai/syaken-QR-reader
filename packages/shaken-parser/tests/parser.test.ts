import { describe, expect, it } from 'vitest';

import {
  isShakenQrSegment,
  normalizeQrSegments,
  parseElectronicShaken,
  validateElectronicShakenData,
  type DocumentKind,
  type ElectronicShakenData,
  type ParseOptions,
} from '../src/index';

/**
 * 実機の券面QRサンプルに基づくテストフィクスチャ。
 *
 * 車両を特定できる値（車台番号の連番・一連指定番号）はダミーに差し替えてある
 * （CLAUDE.md 設計原則 3）。フィールドの位置・桁数・文字種は実データと同一なので、
 * パースが通るコード経路は実データと変わらない。
 */
interface Sample {
  /** テスト名に出す説明 */
  readonly label: string;
  /** 券面のQRを読み取り順に並べたもの */
  readonly segments: readonly string[];
  /** この券面に対応する、利用者が申告するはずの書類の種類 */
  readonly declaredDocument: DocumentKind;
  /**
   * パース結果の期待値（全項目）。
   *
   * `registrationStatus` は **{@link declaredDocument} を正しく申告したとき**の値。
   * 申告しなければ、抹消の証拠が無い券面は `unknown` になる。
   */
  readonly expected: ElectronicShakenData;
}

/**
 * 2023年初度登録の普通乗用車。
 *
 * - ナンバーの区切りが半角スペース、数字は全角
 * - 型式 `6AA-MXPK11` が「1つ目の末尾 `6AA`」+「2つ目の先頭 `-MXPK11`」に割れている
 */
const SAMPLE_2023: Sample = {
  label: '2023年初度登録（ナンバーの区切りが半角スペース）',
  segments: [
    '2/-   /201860007/999999/2308/6AA',
    '-MXPK11/0074/-   /-   /0041/28/',
    '-  /2/0/K/0001/-    /230704/01',
    '2/沖縄  ５０６れ１２３４',
    '/1/MXPK11-0000001/M15A-1NM/1',
  ],
  declaredDocument: 'inspection-certificate',
  expected: {
    vehicleCategory: 'registered',
    registrationStatus: 'active',
    plateNumber: '沖縄 506 れ 1234',
    chassisNumber: 'MXPK11-0000001',
    engineModel: 'M15A-1NM',
    model: '6AA-MXPK11',
    firstRegistrationYearMonth: '2023-08',
    typeSpecificationNumber: '20186',
    classificationNumber: '0007',
  },
};

/**
 * 2011年初度登録の普通乗用車。
 *
 * - ナンバーの区切りが全角スペース（U+3000）
 * - 一連指定番号 `５６７８` が「4つ目の末尾 `５６７`」+「5つ目の先頭 `８`」に割れている
 * - 型式 `DAA-GP3` の分割位置も 2023年車 とは異なる（`DA` + `A-GP3`）
 */
const SAMPLE_2011: Sample = {
  label: '2011年初度登録（ナンバーが全角スペース区切り・QRをまたいで分割）',
  segments: [
    '2/-  /170070003/999999/1110/DA',
    'A-GP3/0079/-   /-   /0060/10/0',
    '96/2/0/I/0001/-    /111021/01',
    '2/沖縄　　５０８れ５６７',
    '８/1/GP3-0000002/LEA-MF6/1',
  ],
  declaredDocument: 'inspection-certificate',
  expected: {
    vehicleCategory: 'registered',
    registrationStatus: 'active',
    plateNumber: '沖縄 508 れ 5678',
    chassisNumber: 'GP3-0000002',
    engineModel: 'LEA-MF6',
    model: 'DAA-GP3',
    firstRegistrationYearMonth: '2011-10',
    typeSpecificationNumber: '17007',
    classificationNumber: '0003',
  },
};

/**
 * 2019年初度登録の軽自動車。
 *
 * - 券面のQRは2つで、**それぞれが独立したブロック**（`K/32/` `K/22/` で始まる）。
 *   登録車と違い、値がQRをまたいで分割されていない
 * - ブロックヘッダが2フィールド（`K` + ブロック番号）で、登録車の1フィールド（`2`）より長い。
 *   ヘッダを剥がした後の項目位置は登録車と一致する
 * - 分類番号に英字が入る（`５８Ａ` → `58A`）
 */
const SAMPLE_KEI_2019: Sample = {
  label: '2019年初度登録の軽自動車（QRごとに独立したブロック・分類番号に英字）',
  segments: [
    'K/32/-  /193840002/999999/1911/6BA-JF3/0054/-/-/0036/28/073/-/-/-/-   /-    /01/999',
    'K/22/沖縄　　５８Ａわ７８９０/1/JF3-0000003/S07B/1',
  ],
  declaredDocument: 'inspection-certificate',
  expected: {
    vehicleCategory: 'light',
    registrationStatus: 'active',
    plateNumber: '沖縄 58A わ 7890',
    chassisNumber: 'JF3-0000003',
    engineModel: 'S07B',
    model: '6BA-JF3',
    firstRegistrationYearMonth: '2019-11',
    typeSpecificationNumber: '19384',
    classificationNumber: '0002',
  },
};

/**
 * 2024年初度登録の軽自動車。
 *
 * - ブロックヘッダが `K/32/` `K/22/` で {@link SAMPLE_KEI_2019} と同じ（2台目で固定を確認）
 * - 分類番号が数字のみ（`４８０`）。軽自動車でも英字が入るとは限らない
 * - 原動機の型式が2文字（`KF`）と短い
 */
const SAMPLE_KEI_2024: Sample = {
  label: '2024年初度登録の軽自動車（分類番号が数字のみ・原動機の型式が2文字）',
  segments: [
    'K/32/-  /203160006/999999/2409/3BD-S700V/0047/-/-/0044/28/077/-/-/-/-   /-    /01/999',
    'K/22/沖縄　　４８０わ３４５６/1/S700V-0000004/KF/1',
  ],
  declaredDocument: 'inspection-certificate',
  expected: {
    vehicleCategory: 'light',
    registrationStatus: 'active',
    plateNumber: '沖縄 480 わ 3456',
    chassisNumber: 'S700V-0000004',
    engineModel: 'KF',
    model: '3BD-S700V',
    firstRegistrationYearMonth: '2024-09',
    typeSpecificationNumber: '20316',
    classificationNumber: '0006',
  },
};

/**
 * 2008年初度登録の軽自動車の**自動車検査証返納証明書**（抹消済み）。
 *
 * 通常の車検証・記録事項とは券面QRの構成が大きく異なることが、この実機サンプルで判明した。
 *
 * - **QRが7つあり、5つのブロックと2つの単独QRで構成される。**
 *   通常の軽自動車（`K/32/` `K/22/` の2つ）に対し、`K/81/` `K/71/` `K/51/` が加わる
 * - `K/32/`（車両情報）が**先頭ではない**。連結して先頭から数える方式では位置がずれる
 * - **抹消済みでも自動車登録番号が入っている。** ナンバーの有無では抹消を判定できない
 * - ブロックヘッダを持たない単独QR（所有者の住所 / 型式指定番号）が混ざる
 * - `K/32/` の本体3項目目が `270220`。通常の車検証では `999999` だったため、
 *   この位置は定数ではないと分かった（意味は未特定）
 */
const SAMPLE_KEI_RETURN_2008: Sample = {
  label: '2008年初度登録の軽自動車・返納証明書（抹消済み・QR7つ）',
  segments: [
    'K/81/沖縄　　５８０た５６７８/L650S-0000005/K0000TF0000000',
    'K/71/軽自動車/乗用/自家用/001/4/-/-/-/1000/-/151/122000/km',
    '沖縄県那覇市泉崎１丁目１−１',
    'K/51/テスト　株式会社',
    'K/32/-  /127430008/270220/0804/DBA-L650S/0050/-/-/0028/10/096/-/-/-/-   /-    /01/999',
    'K/22/沖縄　　５８０た５６７８/1/L650S-0000005/EF/4',
    '127430008',
  ],
  declaredDocument: 'return-certificate',
  expected: {
    vehicleCategory: 'light',
    registrationStatus: 'deregistered',
    plateNumber: '沖縄 580 た 5678',
    chassisNumber: 'L650S-0000005',
    engineModel: 'EF',
    model: 'DBA-L650S',
    firstRegistrationYearMonth: '2008-04',
    typeSpecificationNumber: '12743',
    classificationNumber: '0008',
  },
};

/**
 * 2016年初度登録の登録車の**登録識別情報等通知書**（抹消済み）。
 *
 * 通常の車検証とはブロックの構成・順序が異なることが、この実機サンプルで判明した。
 *
 * - **登録情報ブロックが先頭**に来て、車両情報ブロックは3つ目のQRから始まる。
 *   通常の車検証（車両情報 → 登録情報）とは**順序が逆**
 * - **ヘッダが `1` のブロックが2つ加わる**（通常の車検証はすべて `2`）。
 *   1つは中身がすべて空、もう1つは車両番号・車台番号・通知書番号を持つ
 * - 値がQRをまたいで分割される点は通常の車検証と同じ（`DAA` + `-NHP10`）
 * - 車両情報ブロックの本体3項目目が `000000`。
 *   通常の車検証は `999999`、軽の返納証明書は `270220` で、値は一定しない
 */
const SAMPLE_DEREGISTERED_2016: Sample = {
  label: '2016年初度登録の登録車・登録識別情報等通知書（抹消済み・QR7つ）',
  segments: [
    '2/姫路　　５０１め９０１２',
    '/1/NHP10-0000006/1NZ-1LM/2',
    '2/-  /170530460/000000/1612/DAA',
    '-NHP10/0069/-   /-   /0041/10/',
    '096/2/0/I/0001/-    /161111/01',
    '1//////',
    '1/姫路　　５０１め９０１２/NHP10-0000006/T0000LN0000000',
  ],
  declaredDocument: 'registration-notice',
  expected: {
    vehicleCategory: 'registered',
    registrationStatus: 'deregistered',
    plateNumber: '姫路 501 め 9012',
    chassisNumber: 'NHP10-0000006',
    engineModel: '1NZ-1LM',
    model: 'DAA-NHP10',
    firstRegistrationYearMonth: '2016-12',
    typeSpecificationNumber: '17053',
    classificationNumber: '0460',
  },
};

const SAMPLES = [
  SAMPLE_2023,
  SAMPLE_2011,
  SAMPLE_KEI_2019,
  SAMPLE_KEI_2024,
  SAMPLE_KEI_RETURN_2008,
  SAMPLE_DEREGISTERED_2016,
];

/**
 * 登録車のサンプルだけを集めたもの。
 *
 * 読み取り順の扱いが軽自動車と根本的に違う（値がQRをまたいで割れる）ため、
 * 順序に関する観点はこちらにだけ適用する。
 */
const REGISTERED_SAMPLES = SAMPLES.filter(
  (sample) => sample.expected.vehicleCategory === 'registered',
);

/** 配列の全順列を列挙する（テストで総当たりするため） */
function permutationsOf<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) return [[...items]];

  const result: T[][] = [];
  for (let i = 0; i < items.length; i += 1) {
    const head = items[i] as T;
    const rest = [...items.slice(0, i), ...items.slice(i + 1)];
    for (const permutation of permutationsOf(rest)) {
      result.push([head, ...permutation]);
    }
  }
  return result;
}

/** 1つのサンプルで試す並びの上限。これを超えたら等間隔で間引く */
const MAX_ORDERINGS_PER_SAMPLE = 60;

/**
 * 順序への非依存を確かめる並びを作る。
 *
 * パーサ自身も内部で全順列を試すため、テストでも全順列を回すと**階乗の二乗**になる
 * （QR7つなら 5040 × 5040）。全数が現実的な範囲は全数を、超える場合は
 * 等間隔で間引いたものを使う。乱数を使わないので結果は毎回同じ。
 */
function orderingsOf(segments: readonly string[]): string[][] {
  const all = permutationsOf(segments);
  if (all.length <= MAX_ORDERINGS_PER_SAMPLE * 2) return all;

  const step = Math.ceil(all.length / MAX_ORDERINGS_PER_SAMPLE);
  return all.filter((_, index) => index % step === 0);
}

/**
 * 券面QRの枚数を増やす。指定したセグメントを `/` の位置で2つに割る。
 *
 * 券面QRは元から**値がQRをまたいで割れる**形式（型式 `6AA` + `-MXPK11`）なので、
 * `/` の位置で割ったものを読み取り順のまま渡しても、パース結果は変わらない。
 * 総当たりの上限（`MAX_PERMUTED_SEGMENTS = 8`）を超える枚数の券面はまだ
 * 実機で確認できていないため、既存のサンプルから作る。
 *
 * @param segments 元のセグメント
 * @param splits `[割るセグメントの位置, 前半に残すフィールド数]` の並び
 */
function splitSegments(
  segments: readonly string[],
  splits: readonly (readonly [index: number, keepFields: number])[],
): string[] {
  const result = [...segments];

  // 後ろから割れば、まだ割っていないセグメントの位置がずれない
  for (const [index, keepFields] of [...splits].sort(([a], [b]) => b - a)) {
    const target = result[index];
    if (target === undefined) {
      throw new Error(`テストの前提が壊れています: ${index} 番目のQRがありません`);
    }

    const fields = target.split('/');
    if (keepFields < 1 || keepFields >= fields.length) {
      throw new Error(`テストの前提が壊れています: ${index} 番目のQRを割れません`);
    }

    result.splice(
      index,
      1,
      fields.slice(0, keepFields).join('/'),
      `/${fields.slice(keepFields).join('/')}`,
    );
  }

  return result;
}

/** 任意のサンプルの一部を差し替えた入力を作る（異常系・モックデータ用） */
function withReplacementIn(
  sample: Sample,
  target: string,
  replacement: string,
): string[] {
  const replaced = sample.segments.map((segment) =>
    segment.replace(target, replacement),
  );
  if (replaced.join('') === sample.segments.join('')) {
    throw new Error(`テストの前提が壊れています: "${target}" が見つかりません`);
  }
  return replaced;
}

/** {@link SAMPLE_2023} の一部を差し替えた入力を作る（異常系テスト用） */
function withReplacement(target: string, replacement: string): string[] {
  return withReplacementIn(SAMPLE_2023, target, replacement);
}

/** パースに成功することを前提に、結果のデータを取り出す */
function parseOrFail(
  segments: readonly string[],
  options?: ParseOptions,
): ElectronicShakenData {
  const result = parseElectronicShaken(segments, options);
  if (!result.success) {
    throw new Error(
      `パースに失敗しました: ${result.error.code} ${(result.error.issues ?? []).join(', ')}`,
    );
  }
  return result.data;
}

/** 書類の種類を正しく申告した状態でパースする（実運用と同じ呼び方） */
function parseSample(sample: Sample): ElectronicShakenData {
  return parseOrFail(sample.segments, { declaredDocument: sample.declaredDocument });
}

/**
 * パース結果に含まれる項目。**これがすべて**で、これ以外は返さない。
 *
 * `satisfies` を付けてあるので、型に存在しないキーを書くとコンパイルエラーになる。
 * 逆に**項目が増えた**場合は、返り値との完全一致を見るテストが落ちて気付ける。
 */
const DATA_KEYS = [
  'vehicleCategory',
  'registrationStatus',
  'plateNumber',
  'chassisNumber',
  'engineModel',
  'model',
  'firstRegistrationYearMonth',
  'typeSpecificationNumber',
  'classificationNumber',
] as const satisfies readonly (keyof ElectronicShakenData)[];

describe('normalizeQrSegments', () => {
  it('文字列単体を1要素の配列にする', () => {
    expect(normalizeQrSegments('DUMMY-QR-SEGMENT-1')).toEqual(['DUMMY-QR-SEGMENT-1']);
  });

  it('前後の空白を除去する', () => {
    expect(normalizeQrSegments(['  DUMMY-QR-SEGMENT-1\n'])).toEqual(['DUMMY-QR-SEGMENT-1']);
  });

  it('空文字・空白のみの要素を除外する', () => {
    expect(normalizeQrSegments(['DUMMY-QR-SEGMENT-1', '', '   '])).toEqual([
      'DUMMY-QR-SEGMENT-1',
    ]);
  });

  it('読み取った順序を保持する', () => {
    expect(normalizeQrSegments(['A', 'B', 'C'])).toEqual(['A', 'B', 'C']);
  });

  it('入力配列を破壊しない', () => {
    const input = ['  A  ', ''];
    normalizeQrSegments(input);
    expect(input).toEqual(['  A  ', '']);
  });
});

describe.each(SAMPLES)('実機サンプル: $label', (sample) => {
  const { segments, expected } = sample;

  it('全項目を期待どおりに取り出す', () => {
    // 実運用と同じく、手元の書類の種類を申告した状態で読み取る
    expect(parseSample(sample)).toMatchObject(expected);
  });

  it('読み取った生のQRテキストは返さない', () => {
    // 生のQRテキストには所有者の氏名・住所が含まれる。呼び出し側は入力として
    // 同じものを持っているので返す必要が無く、結果に混ぜると
    // `console.log(result.data)` の一行で漏れる（CLAUDE.md 設計原則 2）
    expect(parseOrFail(segments)).not.toHaveProperty('rawSegments');
  });

  it('返すのは決められた9項目だけ', () => {
    // 生のQRテキストのような値が結果に紛れ込まないことを、`Omit` による規律ではなく
    // **キーの集合を固定する**ことで担保する関門（CLAUDE.md 設計原則 2）。
    // 項目を増やすときは、それが個人情報を含まないことを確認したうえでここを更新する。
    expect(Object.keys(parseSample(sample)).sort()).toEqual([...DATA_KEYS].sort());
  });

  it('文字列を改行区切りで渡しても同じ結果になる', () => {
    const fromArray = parseElectronicShaken(segments);
    const fromLines = parseElectronicShaken(segments.join('\n').split('\n'));

    expect(fromLines).toEqual(fromArray);
  });
});

describe('項目ごとの変換', () => {
  it.each([
    { label: '2023年車', sample: SAMPLE_2023, code: '201860007' },
    { label: '2011年車', sample: SAMPLE_2011, code: '170070003' },
    { label: '軽自動車2019', sample: SAMPLE_KEI_2019, code: '193840002' },
    { label: '軽自動車2024', sample: SAMPLE_KEI_2024, code: '203160006' },
  ])('$label: 9桁コード $code を型式指定番号(5桁)と類別区分番号(4桁)に分ける', ({ sample }) => {
    const data = parseOrFail(sample.segments);

    expect(data.typeSpecificationNumber).toBe(sample.expected.typeSpecificationNumber);
    expect(data.classificationNumber).toBe(sample.expected.classificationNumber);
  });

  it('類別区分番号は先頭の 0 を保持する', () => {
    // 170070003 → 0003（数値化すると 3 になってしまう）
    expect(parseOrFail(SAMPLE_2011.segments).classificationNumber).toBe('0003');
  });

  it.each([
    { label: '2023年車', sample: SAMPLE_2023, raw: '2308', iso: '2023-08' },
    { label: '2011年車', sample: SAMPLE_2011, raw: '1110', iso: '2011-10' },
    { label: '軽自動車2019', sample: SAMPLE_KEI_2019, raw: '1911', iso: '2019-11' },
    { label: '軽自動車2024', sample: SAMPLE_KEI_2024, raw: '2409', iso: '2024-09' },
  ])('$label: 初度登録年月 $raw を西暦の $iso に変換する', ({ sample, iso }) => {
    expect(parseOrFail(sample.segments).firstRegistrationYearMonth).toBe(iso);
  });

  it.each([
    { label: '2023年車', sample: SAMPLE_2023, head: '6AA', tail: '-MXPK11' },
    { label: '2011年車', sample: SAMPLE_2011, head: 'DA', tail: 'A-GP3' },
  ])('$label: QRをまたいで分割された型式（$head + $tail）を連結する', ({ sample }) => {
    expect(parseOrFail(sample.segments).model).toBe(sample.expected.model);
  });

  it.each([
    { label: '半角スペース区切り', sample: SAMPLE_2023 },
    { label: '全角スペース区切り・QRをまたいで分割', sample: SAMPLE_2011 },
    { label: '全角スペース区切り・分類番号に英字', sample: SAMPLE_KEI_2019 },
    { label: '全角スペース区切り・分類番号が数字のみ', sample: SAMPLE_KEI_2024 },
  ])('$label のナンバーを半角スペース区切りに正規化する', ({ sample }) => {
    expect(parseOrFail(sample.segments).plateNumber).toBe(sample.expected.plateNumber);
  });

  it('一連指定番号がQRをまたいで分割されていても連結する', () => {
    // 4つ目の末尾 "５６７" + 5つ目の先頭 "８" → 5678
    expect(parseOrFail(SAMPLE_2011.segments).plateNumber).toBe('沖縄 508 れ 5678');
  });

  it('分類番号に英字が含まれていても半角に正規化する', () => {
    // ５８Ａ → 58A
    expect(parseOrFail(SAMPLE_KEI_2019.segments).plateNumber).toBe('沖縄 58A わ 7890');
  });
});

describe('車両区分ごとのブロックヘッダ', () => {
  it('登録車はヘッダが1フィールド（`2`）でも項目位置がずれない', () => {
    expect(parseOrFail(SAMPLE_2023.segments).typeSpecificationNumber).toBe('20186');
  });

  it.each([
    { label: '2019年車', sample: SAMPLE_KEI_2019 },
    { label: '2024年車', sample: SAMPLE_KEI_2024 },
  ])(
    '軽自動車$label はヘッダが2フィールド（`K` + ブロック番号）でも項目位置がずれない',
    ({ sample }) => {
      // ヘッダ長を考慮しないと 9桁コードの位置が1つずれ、プレースホルダ "-" を読んでしまう
      expect(parseOrFail(sample.segments).typeSpecificationNumber).toBe(
        sample.expected.typeSpecificationNumber,
      );
    },
  );

  it('軽自動車のブロックヘッダは `K/32` `K/22` で2台とも共通', () => {
    for (const sample of [SAMPLE_KEI_2019, SAMPLE_KEI_2024]) {
      expect(sample.segments[0]?.startsWith('K/32/')).toBe(true);
      expect(sample.segments[1]?.startsWith('K/22/')).toBe(true);
    }
  });

  it('原動機の型式が2文字でも取り出せる', () => {
    expect(parseOrFail(SAMPLE_KEI_2024.segments).engineModel).toBe('KF');
  });

  it('軽自動車はQRごとに独立したブロックで、値がQRをまたがない', () => {
    const data = parseOrFail(SAMPLE_KEI_2019.segments);

    expect(data.model).toBe('6BA-JF3');
    expect(data.chassisNumber).toBe('JF3-0000003');
  });
});

/* -------------------------------------------------------------------- */
/*  車検証の種類（車両区分 × 登録状態）                                 */
/* -------------------------------------------------------------------- */

describe('車検証の種類の判別', () => {
  it.each(SAMPLES)('$label: 車両区分を期待どおりに判定する', ({ segments, expected }) => {
    // 車両区分は券面QRの構造そのものから決まるため、申告に関係なく判定できる
    expect(parseOrFail(segments).vehicleCategory).toBe(expected.vehicleCategory);
  });

  it.each(SAMPLES)('$label: 登録状態を期待どおりに判定する', (sample) => {
    expect(parseSample(sample).registrationStatus).toBe(sample.expected.registrationStatus);
  });

  it('抹消済みでも自動車登録番号は入っている（ナンバーの有無では判定できない）', () => {
    // 返納証明書の実機サンプルで判明した。「抹消ならナンバーが無い」という
    // 当初の想定は誤りで、券面QRにはナンバーがそのまま入っている
    const data = parseOrFail(SAMPLE_KEI_RETURN_2008.segments);

    expect(data.registrationStatus).toBe('deregistered');
    expect(data.plateNumber).toBe('沖縄 580 た 5678');
  });
});

/**
 * 軽自動車の返納証明書（抹消済み）で判明した、通常の車検証との構成の違い。
 *
 * 実機サンプル {@link SAMPLE_KEI_RETURN_2008} に基づく。
 */
describe('軽自動車: 返納証明書のブロック構成', () => {
  it('車両情報が先頭ブロックでなくても取り出せる', () => {
    // 返納証明書では `K/81/` `K/71/` …と続き、`K/32/`（車両情報）は5つ目に現れる。
    // 連結して先頭から数える方式では位置がずれてしまう
    const data = parseOrFail(SAMPLE_KEI_RETURN_2008.segments);

    expect(data.model).toBe('DBA-L650S');
    expect(data.firstRegistrationYearMonth).toBe('2008-04');
    expect(data.typeSpecificationNumber).toBe('12743');
  });

  it('ブロックヘッダを持たない単独QR（住所・型式指定番号）が混ざっても影響を受けない', () => {
    const data = parseOrFail(SAMPLE_KEI_RETURN_2008.segments);

    expect(data.chassisNumber).toBe('L650S-0000005');
    expect(data.engineModel).toBe('EF');
  });

  it('車両情報と登録情報だけでもパースできるが、登録状態は unknown になる', () => {
    // 抹消を示すブロック（K/81/）を読み取らないと、抹消の証拠が無い。
    // これを `active` と断定すると抹消車がナンバーありとして引き渡されるため、
    // 「判断できない」に倒す
    const essential = SAMPLE_KEI_RETURN_2008.segments.filter(
      (segment) => segment.startsWith('K/32/') || segment.startsWith('K/22/'),
    );

    expect(parseOrFail(essential)).toMatchObject({
      ...SAMPLE_KEI_RETURN_2008.expected,
      registrationStatus: 'unknown',
    });
  });

  it('QRの並び順が入れ替わっても同じ結果になる（ブロック番号で識別するため）', () => {
    // 軽自動車はQR1つがブロック1つに対応しており、値がQRをまたがない。
    // ブロック番号で必要なものを選ぶので、読み取り順に依存しない
    const shuffled = [...SAMPLE_KEI_RETURN_2008.segments].reverse();

    expect(parseOrFail(shuffled)).toMatchObject(SAMPLE_KEI_RETURN_2008.expected);
  });

  it('車両情報ブロック（K/32/）が無い場合は UNSUPPORTED_FORMAT で失敗する', () => {
    const withoutVehicleBlock = SAMPLE_KEI_RETURN_2008.segments.filter(
      (segment) => !segment.startsWith('K/32/'),
    );
    const result = parseElectronicShaken(withoutVehicleBlock);

    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error.code).toBe('UNSUPPORTED_FORMAT');
  });
});

/**
 * 登録車の登録識別情報等通知書（抹消済み）で判明した、通常の車検証との構成の違い。
 *
 * 実機サンプル {@link SAMPLE_DEREGISTERED_2016} に基づく。
 */
describe('登録車: 登録識別情報等通知書のブロック構成', () => {
  it('登録情報ブロックが先頭でも、車両情報を取り出せる', () => {
    // 通常の車検証は「車両情報 → 登録情報」の順だが、通知書では逆になっていた。
    // 位置ではなく本体のフィールド数（18項目 / 5項目）で見分けている
    const data = parseOrFail(SAMPLE_DEREGISTERED_2016.segments);

    expect(data.model).toBe('DAA-NHP10');
    expect(data.firstRegistrationYearMonth).toBe('2016-12');
    expect(data.typeSpecificationNumber).toBe('17053');
  });

  it('値がQRをまたいで割れていても連結できる', () => {
    // 型式 `DAA` + `-NHP10`。ブロックの区切りを保ったまま組み立てる必要がある
    const data = parseOrFail(SAMPLE_DEREGISTERED_2016.segments);

    expect(data.model).toBe('DAA-NHP10');
  });

  it('抹消済みでも自動車登録番号は入っている', () => {
    const data = parseOrFail(SAMPLE_DEREGISTERED_2016.segments);

    expect(data.registrationStatus).toBe('deregistered');
    expect(data.plateNumber).toBe('姫路 501 め 9012');
  });

  it('ヘッダが 1 のブロックを読み取っていなければ、登録状態は unknown になる', () => {
    // 抹消の判定はヘッダ `1` のブロックの有無による。
    // 読み取っていない状態を `active` と断定しない
    const withoutDeregistrationBlocks = SAMPLE_DEREGISTERED_2016.segments.filter(
      (segment) => !segment.startsWith('1/'),
    );

    expect(parseOrFail(withoutDeregistrationBlocks)).toMatchObject({
      ...SAMPLE_DEREGISTERED_2016.expected,
      registrationStatus: 'unknown',
    });
  });

  it('ナンバーが読み取れていない場合は INVALID_FIELD で失敗する', () => {
    // 抹消済みでもナンバーは入っているため、空なら読み取りに失敗している。
    // 欠けたまま登録されるより失敗させる方が安全（設計原則）
    const result = parseElectronicShaken(
      withReplacementIn(SAMPLE_2023, '沖縄  ５０６れ１２３４', ''),
    );

    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error.code).toBe('INVALID_FIELD');
    expect(result.error.issues?.some((issue) => issue.includes('plateNumber'))).toBe(true);
  });
});

/* -------------------------------------------------------------------- */
/*  読み取り順への非依存（登録車）                                       */
/* -------------------------------------------------------------------- */

/**
 * 登録車の券面QRを、読み取った順に関係なく同じ結果へ解決できること。
 *
 * 軽自動車はブロック番号（`32` / `22` / `81`）で識別するため元から順序非依存だが、
 * 登録車はブロックヘッダが `2` / `1` だけで連番を持たず、さらに値がQRをまたいで
 * 割れる（`6AA` + `-MXPK11`）。**券面の内容からは順序が決まらない。**
 *
 * そこで全順列を試し、妥当な候補すべてが一致する項目をそのまま採用する。
 * 実機サンプルでは型式以外の6項目が常に一致し、型式だけが2候補に割れるため、
 * そこだけ**型式の形**で決着させる。
 */
describe('読み取り順への非依存（登録車）', () => {
  it.each(REGISTERED_SAMPLES)(
    '$label: どの順序で読んでも同じ結果になる',
    (sample) => {
      const expected = parseSample(sample);

      for (const permutation of orderingsOf(sample.segments)) {
        const result = parseElectronicShaken(permutation, {
          declaredDocument: sample.declaredDocument,
        });

        expect(result.success).toBe(true);
        if (!result.success) return;
        // 読み取り順に依存する項目はもう返さないので、結果をまるごと比較できる
        expect(result.data).toEqual(expected);
      }
    },
  );

  it.each(REGISTERED_SAMPLES)('$label: 逆順で読んでも同じ結果になる', (sample) => {
    const reversed = [...sample.segments].reverse();

    expect(
      parseOrFail(reversed, { declaredDocument: sample.declaredDocument }),
    ).toMatchObject(sample.expected);
  });

  it('型式が途中で切れた候補（`6AA-`）は選ばない', () => {
    // 車両情報ブロックの続きを入れ替えると、型式が `6AA-` になる候補が生まれる。
    // 項目数は 18/5 のままでスキーマも通ってしまうため、形で退ける必要がある
    const [first, second, third, ...rest] = SAMPLE_2023.segments;
    const swapped = [first, third, second, ...rest].filter(
      (segment): segment is string => segment !== undefined,
    );

    expect(parseOrFail(swapped).model).toBe('6AA-MXPK11');
  });

  it('鍵になるのは型式だけで、他の項目はどの順序でも変わらない', () => {
    // 実データを総当たりした結果、割れるのは型式のみだった。
    // 他の項目まで割れるようになったら前提が変わったということなので気付けるようにする
    const [first, second, third, ...rest] = SAMPLE_2023.segments;
    const swapped = [first, third, second, ...rest].filter(
      (segment): segment is string => segment !== undefined,
    );
    const data = parseOrFail(swapped);

    expect(data.plateNumber).toBe(SAMPLE_2023.expected.plateNumber);
    expect(data.chassisNumber).toBe(SAMPLE_2023.expected.chassisNumber);
    expect(data.engineModel).toBe(SAMPLE_2023.expected.engineModel);
    expect(data.firstRegistrationYearMonth).toBe(
      SAMPLE_2023.expected.firstRegistrationYearMonth,
    );
  });

  it('どの候補も型式の形を満たさない場合は AMBIGUOUS_ORDER で失敗する', () => {
    // 型式のハイフンを潰すと、正しい候補（`6AA9MXPK11`）も誤りの候補（`6AA-`）も
    // 形を満たさなくなる。決め手が無いので、黙って選ばずに利用者へ返す
    const result = parseElectronicShaken(withReplacement('-MXPK11', '9MXPK11'));

    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error.code).toBe('AMBIGUOUS_ORDER');
  });

  it('候補が1つなら、型式が想定の形でなくても採用する', () => {
    // 排出ガス規制識別記号を持たない旧車を想定。候補が割れていない以上、
    // 形を理由に弾くと読めるはずのものが読めなくなる
    const [, , , plate, registration] = SAMPLE_2023.segments;
    // 車両情報ブロックを1つのQRにまとめると、ブロック内の順序に曖昧さが無くなる
    const oldCar = [
      '2/-   /201860007/999999/2308/AE',
      '86/0074/-   /-   /0041/28/-  /2/0/K/0001/-    /230704/01',
      plate,
      registration,
    ].filter((segment): segment is string => segment !== undefined);

    expect(parseOrFail(oldCar).model).toBe('AE86');
  });

  it('軽自動車には総当たりを持ち込まない（結果が変わらないこと）', () => {
    // 軽自動車はブロック番号で識別しており、順序非依存はすでに成立している
    const shuffled = [...SAMPLE_KEI_RETURN_2008.segments].reverse();

    expect(
      parseOrFail(shuffled, { declaredDocument: 'return-certificate' }),
    ).toMatchObject(SAMPLE_KEI_RETURN_2008.expected);
  });
});

/* -------------------------------------------------------------------- */
/*  総当たりの上限を超えた場合（登録車）                                 */
/* -------------------------------------------------------------------- */

/**
 * QRの枚数が総当たりの上限（`MAX_PERMUTED_SEGMENTS = 8`）を超えたときの扱い。
 *
 * 上限を超えると総当たりを諦め、**読み取り順のまま1回だけ**試す。つまり
 * 8枚以下では順序非依存だが、9枚以上では順序依存になる。このとき
 * 割れた型式（`6AA-`）を黙って通しうるため、**警告を付けて成功を返す**。
 *
 * `AMBIGUOUS_ORDER` で失敗させないのは、上限を超えると総当たりしない以上、
 * 利用者が券面どおりに並べ替えても解消しないからである。「並べ替えれば直る」
 * という意味のコードを返すと嘘になり、**正しく並べて読んだQRまで読めなくなる**。
 */
describe('総当たりの上限を超えた場合（登録車）', () => {
  /** 上限ちょうど（8枚）。総当たりが働く */
  const AT_LIMIT = splitSegments(SAMPLE_2023.segments, [
    [0, 5],
    [1, 3],
    [4, 3],
  ]);

  /** 上限超過（9枚）。総当たりを諦める */
  const OVER_LIMIT = splitSegments(SAMPLE_2023.segments, [
    [0, 5],
    [1, 3],
    [2, 4],
    [4, 3],
  ]);

  it('前提: 割ったセグメントの枚数が意図どおり', () => {
    expect(AT_LIMIT).toHaveLength(8);
    expect(OVER_LIMIT).toHaveLength(9);
  });

  it('上限ちょうど（8枚）なら総当たりが働き、曖昧さを検出できる', () => {
    // **これが警告を入れた理由そのもの。** 同じ券面でも、上限以内なら全順列を
    // 突き合わせるので「他の並びでも成り立つ」ことに気付ける。細かく割ったこの
    // フィクスチャでは、余りのチャンクから別の登録情報ブロックが組めてしまい
    // `AMBIGUOUS_ORDER` になる（型式は同じなので形では決着しない）。
    //
    // 上限を超えると、この検出そのものが働かなくなる（次のテスト）
    const result = parseElectronicShaken(AT_LIMIT, {
      declaredDocument: SAMPLE_2023.declaredDocument,
    });

    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error.code).toBe('AMBIGUOUS_ORDER');
  });

  it.each([
    { label: '実データの登録車（5枚）', sample: SAMPLE_2023 },
    { label: '実データの通知書（7枚）', sample: SAMPLE_DEREGISTERED_2016 },
  ])('上限以下（$label）では並び順を検証するので警告は出ない', ({ sample }) => {
    const result = parseElectronicShaken(sample.segments, {
      declaredDocument: sample.declaredDocument,
    });

    expect(sample.segments.length).toBeLessThanOrEqual(8);
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.warnings ?? []).toEqual([]);
  });

  it('上限を超えても（9枚）失敗させず、読み取り順の結果を返す', () => {
    // ここで失敗させると、券面どおりに並べて読んだQRまで読めなくなる
    const result = parseElectronicShaken(OVER_LIMIT, {
      declaredDocument: SAMPLE_2023.declaredDocument,
    });

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data).toMatchObject(SAMPLE_2023.expected);
  });

  it('上限を超えたら、並び順を検証していないことを警告する', () => {
    const result = parseElectronicShaken(OVER_LIMIT, {
      declaredDocument: SAMPLE_2023.declaredDocument,
    });

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.warnings?.map((warning) => warning.code)).toContain('ORDER_NOT_VERIFIED');
  });

  it('警告のメッセージに読み取り内容を含めない（設計原則 2）', () => {
    const result = parseElectronicShaken(OVER_LIMIT);

    expect(result.success).toBe(true);
    if (!result.success) return;
    for (const warning of result.warnings ?? []) {
      expect(warning.message).not.toContain(SAMPLE_2023.expected.chassisNumber);
      expect(warning.message).not.toContain(SAMPLE_2023.expected.plateNumber);
    }
  });

  it('申告との食い違いがあれば、両方の警告が返る', () => {
    // 警告の出どころが2つ（順序の検証・申告との突き合わせ）あり、
    // どちらか一方しか見ていないと片方が黙って消える
    const overLimit = splitSegments(SAMPLE_DEREGISTERED_2016.segments, [
      [1, 3],
      [3, 3],
    ]);
    const result = parseElectronicShaken(overLimit, {
      declaredDocument: 'inspection-certificate',
    });

    expect(overLimit).toHaveLength(9);
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data).toMatchObject(SAMPLE_DEREGISTERED_2016.expected);
    expect(result.warnings?.map((warning) => warning.code)).toEqual(
      expect.arrayContaining(['ORDER_NOT_VERIFIED', 'DOCUMENT_MISMATCH']),
    );
  });

  it('軽自動車は枚数が多くても警告を出さない（元から順序非依存）', () => {
    // 軽自動車はブロック番号で識別しており、総当たりを使っていない。
    // 返納証明書は実データでQR7つあるので、割って9枚にする
    const overLimit = splitSegments(SAMPLE_KEI_RETURN_2008.segments, [
      [0, 3],
      [1, 6],
    ]);
    const result = parseElectronicShaken(overLimit, {
      declaredDocument: SAMPLE_KEI_RETURN_2008.declaredDocument,
    });

    expect(overLimit).toHaveLength(9);
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.warnings ?? []).toEqual([]);
  });
});

/* -------------------------------------------------------------------- */
/*  利用者が申告した書類との突き合わせ                                   */
/* -------------------------------------------------------------------- */

/**
 * 券面QRから言えるのは「抹消**である**」ことだけで、「抹消でない」ことは
 * 何枚読んでも証明できない。そのため登録状態の確定は、利用者が申告した
 * 書類の種類との突き合わせで行う。
 *
 * この突き合わせは同時に**読み逃しの検出器**として働く。抹消済みの書類だと
 * 申告されたのに証拠のブロックが読めていなければ、読み取りが終わっていない。
 */
describe('申告された書類との突き合わせ', () => {
  /** 通知書のうち、抹消の証拠（ヘッダ `1` のブロック）を除いたもの */
  const NOTICE_WITHOUT_EVIDENCE = SAMPLE_DEREGISTERED_2016.segments.filter(
    (segment) => !segment.startsWith('1/'),
  );

  it('申告しなければ、抹消の証拠が無い券面は unknown のままになる', () => {
    expect(parseOrFail(SAMPLE_2023.segments).registrationStatus).toBe('unknown');
  });

  it('申告しなくても、抹消の証拠があれば deregistered と判定する', () => {
    expect(parseOrFail(SAMPLE_DEREGISTERED_2016.segments).registrationStatus).toBe(
      'deregistered',
    );
  });

  it('「検査証」と申告し、抹消の証拠が無ければ active に確定する', () => {
    const result = parseElectronicShaken(SAMPLE_2023.segments, {
      declaredDocument: 'inspection-certificate',
    });

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.registrationStatus).toBe('active');
    expect(result.warnings ?? []).toEqual([]);
  });

  it('「検査証」と申告しても、抹消の証拠があれば deregistered を優先して警告する', () => {
    // 申告よりも券面の証拠を信じる。利用者が書類を選び間違えても、
    // 抹消車が現役として引き渡されることはない
    const result = parseElectronicShaken(SAMPLE_DEREGISTERED_2016.segments, {
      declaredDocument: 'inspection-certificate',
    });

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.registrationStatus).toBe('deregistered');
    expect(result.warnings?.map((warning) => warning.code)).toContain('DOCUMENT_MISMATCH');
  });

  it.each([
    { label: '通知書', sample: SAMPLE_DEREGISTERED_2016 },
    { label: '返納証明書', sample: SAMPLE_KEI_RETURN_2008 },
  ])('「$label」と申告し、証拠も揃っていれば警告なしで成功する', ({ sample }) => {
    const result = parseElectronicShaken(sample.segments, {
      declaredDocument: sample.declaredDocument,
    });

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.registrationStatus).toBe('deregistered');
    expect(result.warnings ?? []).toEqual([]);
  });

  it('「通知書」と申告したのに証拠が無ければ INCOMPLETE_SCAN で失敗する', () => {
    // これが今回塞ぐ事故。通知書はQR7つのうち5つ読めば全項目そろってしまうため、
    // 証拠のブロックを読まないまま「現役」として引き渡されうる
    const result = parseElectronicShaken(NOTICE_WITHOUT_EVIDENCE, {
      declaredDocument: 'registration-notice',
    });

    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error.code).toBe('INCOMPLETE_SCAN');
  });

  it('「返納証明書」と申告したのに証拠が無ければ INCOMPLETE_SCAN で失敗する', () => {
    const essential = SAMPLE_KEI_RETURN_2008.segments.filter(
      (segment) => segment.startsWith('K/32/') || segment.startsWith('K/22/'),
    );
    const result = parseElectronicShaken(essential, {
      declaredDocument: 'return-certificate',
    });

    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error.code).toBe('INCOMPLETE_SCAN');
  });

  it('通常の車検証を「通知書」と申告した場合も INCOMPLETE_SCAN で失敗する', () => {
    // 読み進めても証拠は出てこないが、パーサからは読み逃しと区別できない。
    // 利用者が書類の選択を直すことで解消する
    const result = parseElectronicShaken(SAMPLE_2023.segments, {
      declaredDocument: 'registration-notice',
    });

    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error.code).toBe('INCOMPLETE_SCAN');
  });

  it('同じQRでも「検査証」と申告すれば active として成功する', () => {
    // 一つ上のテストと同じ入力。申告だけで結果が変わることを示す
    const result = parseElectronicShaken(NOTICE_WITHOUT_EVIDENCE, {
      declaredDocument: 'inspection-certificate',
    });

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.registrationStatus).toBe('active');
  });

  it('申告した書類と車両区分が食い違えば、区分は券面を優先して警告する', () => {
    // 「返納証明書」は軽自動車の書類だが、読み取ったのは登録車のQR
    const result = parseElectronicShaken(SAMPLE_DEREGISTERED_2016.segments, {
      declaredDocument: 'return-certificate',
    });

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.vehicleCategory).toBe('registered');
    expect(result.warnings?.map((warning) => warning.code)).toContain('DOCUMENT_MISMATCH');
  });

  it('警告のメッセージに読み取り内容を含めない（設計原則 2）', () => {
    const result = parseElectronicShaken(SAMPLE_DEREGISTERED_2016.segments, {
      declaredDocument: 'inspection-certificate',
    });

    expect(result.success).toBe(true);
    if (!result.success) return;
    for (const warning of result.warnings ?? []) {
      expect(warning.message).not.toContain(SAMPLE_DEREGISTERED_2016.expected.chassisNumber);
      expect(warning.message).not.toContain(SAMPLE_DEREGISTERED_2016.expected.plateNumber);
    }
  });

  it('「検査証」の申告は登録車・軽自動車のどちらでも警告を出さない', () => {
    // 現役の車検証は表題が共通で、区分は券面から判定できる。区分は照合しない
    for (const sample of [SAMPLE_2023, SAMPLE_KEI_2019]) {
      const result = parseElectronicShaken(sample.segments, {
        declaredDocument: 'inspection-certificate',
      });

      expect(result.success).toBe(true);
      if (!result.success) return;
      expect(result.warnings ?? []).toEqual([]);
    }
  });

  it('申告しても、券面QRとして解釈できなければ従来どおり失敗する', () => {
    const result = parseElectronicShaken('https://example.com/vehicle/1234', {
      declaredDocument: 'inspection-certificate',
    });

    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error.code).toBe('UNSUPPORTED_FORMAT');
  });
});

describe('ナンバーの正規化', () => {
  it('分類番号とひらがなの間に空白があっても同じ結果になる', () => {
    const result = parseElectronicShaken(
      withReplacement('沖縄  ５０６れ１２３４', '沖縄  ５０６ れ １２３４'),
    );

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.plateNumber).toBe('沖縄 506 れ 1234');
  });

  it('はじめから半角で符号化されていても同じ結果になる', () => {
    const result = parseElectronicShaken(
      withReplacement('沖縄  ５０６れ１２３４', '沖縄  506れ1234'),
    );

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.plateNumber).toBe('沖縄 506 れ 1234');
  });

  it('想定外の並びでも失敗させず、空白を詰めた文字列として返す', () => {
    const result = parseElectronicShaken(
      withReplacement('沖縄  ５０６れ１２３４', '外交  １２３４５'),
    );

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.plateNumber).toBe('外交 12345');
  });
});

describe('異常系', () => {
  it('空文字を渡すと EMPTY_INPUT で失敗する', () => {
    const result = parseElectronicShaken('');

    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error.code).toBe('EMPTY_INPUT');
  });

  it('空配列を渡すと EMPTY_INPUT で失敗する', () => {
    const result = parseElectronicShaken([]);

    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error.code).toBe('EMPTY_INPUT');
  });

  it('空白のみの要素だけの配列を渡すと EMPTY_INPUT で失敗する', () => {
    const result = parseElectronicShaken(['', '  ', '\n']);

    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error.code).toBe('EMPTY_INPUT');
  });

  it.each([SAMPLE_2023, SAMPLE_2011])(
    '$label（登録車）: 券面QRの一部しか読めていない場合は UNSUPPORTED_FORMAT で失敗する',
    ({ segments }) => {
      // 登録車は1レコードがQRをまたいで分割されているため、1つ欠けるとフィールドが足りなくなる
      const result = parseElectronicShaken(segments.slice(0, -1));

      expect(result.success).toBe(false);
      if (result.success) return;
      expect(result.error.code).toBe('UNSUPPORTED_FORMAT');
    },
  );

  it.each([SAMPLE_KEI_2019, SAMPLE_KEI_2024, SAMPLE_KEI_RETURN_2008])(
    '$label（軽自動車）: 車両情報ブロックが読めていない場合は UNSUPPORTED_FORMAT で失敗する',
    ({ segments }) => {
      // 軽自動車はQR1つがブロック1つなので、「何個読めたか」ではなく
      // 「必要なブロックがあるか」で判定される
      const result = parseElectronicShaken(
        segments.filter((segment) => !segment.startsWith('K/32/')),
      );

      expect(result.success).toBe(false);
      if (result.success) return;
      expect(result.error.code).toBe('UNSUPPORTED_FORMAT');
    },
  );

  it('電子車検証以外のQRは UNSUPPORTED_FORMAT で失敗する', () => {
    const result = parseElectronicShaken('https://example.com/vehicle/1234');

    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error.code).toBe('UNSUPPORTED_FORMAT');
  });

  it('9桁コードの桁数が違う場合は INVALID_FIELD で失敗する', () => {
    const result = parseElectronicShaken(withReplacement('201860007', '20186007'));

    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error.code).toBe('INVALID_FIELD');
    expect(
      result.error.issues?.some((issue) => issue.startsWith('typeSpecificationNumber:')),
    ).toBe(true);
  });

  it('初度登録年月の月が不正な場合は INVALID_FIELD で失敗する', () => {
    const result = parseElectronicShaken(withReplacement('/2308/', '/2313/'));

    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error.code).toBe('INVALID_FIELD');
    expect(
      result.error.issues?.some((issue) =>
        issue.startsWith('firstRegistrationYearMonth:'),
      ),
    ).toBe(true);
  });

  it('車台番号が未設定（プレースホルダ）の場合は INVALID_FIELD で失敗する', () => {
    const result = parseElectronicShaken(withReplacement('MXPK11-0000001', '-   '));

    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error.code).toBe('INVALID_FIELD');
    expect(result.error.issues?.some((issue) => issue.startsWith('chassisNumber:'))).toBe(
      true,
    );
  });

  it('どんな文字列を渡しても例外を投げず、失敗結果を返す', () => {
    const inputs = ['https://example.com', '{"foo":"bar"}', ' ', '/////', 'あ'.repeat(10_000)];

    for (const input of inputs) {
      expect(() => parseElectronicShaken(input)).not.toThrow();
      expect(parseElectronicShaken(input).success).toBe(false);
    }
  });
});

/* -------------------------------------------------------------------- */
/*  読み取った文字列が券面QRのものかどうかの判定                        */
/* -------------------------------------------------------------------- */

describe('isShakenQrSegment', () => {
  /**
   * 券面のQRは横一列に密接して並んでいるため、読み取り時に隣のQRが視野へ入り込む。
   * デコーダが複数のQRの位置検出パターンを誤って組み合わせると、実在しないQRを
   * 「検出」し、誤り訂正をすり抜けた無意味な文字列を返すことがある（実機で確認）。
   *
   * そのまま読み取り済みへ積むとパースが黙って失敗するため、
   * 券面QRの形式に合わないものはここで退ける。
   */
  it.each(
    SAMPLES.flatMap(({ label, segments }) =>
      segments.map((segment, index) => ({ label, position: index + 1, segment })),
    ),
  )('$label の $position 番目のセグメントを受け付ける', ({ segment }) => {
    expect(isShakenQrSegment(segment)).toBe(true);
  });

  it.each([
    { label: '空文字', text: '' },
    { label: '空白のみ', text: '   ' },
    { label: 'フィールド区切り(/)を含まない', text: 'ABC123XYZ' },
    { label: '誤検出でありがちな短い英数字列', text: 'R7T' },
    { label: '制御文字を含む', text: `2/AB${String.fromCharCode(1)}CD/1` },
  ])('$label は券面QRではないと判定する', ({ text }) => {
    expect(isShakenQrSegment(text)).toBe(false);
  });

  it.each([
    { label: '所有者の住所', text: '沖縄県那覇市泉崎１丁目１−１' },
    { label: '所有者の氏名', text: 'テスト　株式会社' },
    { label: '型式指定番号（数字のみ）', text: '127430008' },
  ])('区切り文字を持たない単独QR（$label）も受け付ける', ({ text }) => {
    // 返納証明書の実機サンプルに含まれていた。パースには使わないが、
    // 券面のQRを順に読んでいるときに「車検証のQRではない」と出すのは正しくない
    expect(isShakenQrSegment(text)).toBe(true);
  });

  it('前後に空白があっても判定に影響しない', () => {
    expect(isShakenQrSegment('  2/沖縄  ５０６れ１２３４  ')).toBe(true);
  });
});

/* -------------------------------------------------------------------- */
/*  追加の実機サンプルが手に入ったら実装する                            */
/* -------------------------------------------------------------------- */

describe('未検証の仕様', () => {
  it.todo('型式指定番号を持たない輸入車（プレースホルダ）の扱いを決める');
  it.todo('1990年代に初度登録された車両の年月を19xx年として解釈する');
  it.todo('券面QRから有効期間の満了する日を取り出す');
});

describe('validateElectronicShakenData', () => {
  const validData: ElectronicShakenData = SAMPLE_2023.expected;

  it('妥当なデータを受け付ける', () => {
    const result = validateElectronicShakenData(validData);

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.chassisNumber).toBe('MXPK11-0000001');
  });

  it('必須項目が欠けていると INVALID_FIELD で失敗し、欠けた項目を issues に含める', () => {
    const { chassisNumber: _chassisNumber, ...withoutChassisNumber } = validData;

    const result = validateElectronicShakenData(withoutChassisNumber);

    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error.code).toBe('INVALID_FIELD');
    expect(result.error.issues?.some((issue) => issue.startsWith('chassisNumber:'))).toBe(
      true,
    );
  });

  it('型式指定番号が5桁でないと失敗する', () => {
    const result = validateElectronicShakenData({
      ...validData,
      typeSpecificationNumber: '2018',
    });

    expect(result.success).toBe(false);
    if (result.success) return;
    expect(
      result.error.issues?.some((issue) => issue.startsWith('typeSpecificationNumber:')),
    ).toBe(true);
  });

  it('類別区分番号が4桁でないと失敗する', () => {
    const result = validateElectronicShakenData({
      ...validData,
      classificationNumber: '7',
    });

    expect(result.success).toBe(false);
    if (result.success) return;
    expect(
      result.error.issues?.some((issue) => issue.startsWith('classificationNumber:')),
    ).toBe(true);
  });

  it('初度登録年月が ISO 8601 の年月でないと失敗する', () => {
    const result = validateElectronicShakenData({
      ...validData,
      firstRegistrationYearMonth: '令和5年8月',
    });

    expect(result.success).toBe(false);
    if (result.success) return;
    expect(
      result.error.issues?.some((issue) =>
        issue.startsWith('firstRegistrationYearMonth:'),
      ),
    ).toBe(true);
  });

  it('車台番号が空文字だと失敗する', () => {
    const result = validateElectronicShakenData({ ...validData, chassisNumber: '' });

    expect(result.success).toBe(false);
  });

  it('オブジェクト以外を渡しても例外を投げず、失敗結果を返す', () => {
    for (const input of [null, undefined, 0, 'string', [], true]) {
      expect(() => validateElectronicShakenData(input)).not.toThrow();
      expect(validateElectronicShakenData(input).success).toBe(false);
    }
  });

  it('前後に空白を含む値はトリムして受け付ける', () => {
    const result = validateElectronicShakenData({
      ...validData,
      chassisNumber: '  MXPK11-0000001  ',
    });

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.chassisNumber).toBe('MXPK11-0000001');
  });
});
