import { describe, expect, it } from 'vitest';

import {
  isShakenQrSegment,
  normalizeQrSegments,
  parseElectronicShaken,
  validateElectronicShakenData,
  type ElectronicShakenData,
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
  /** パース結果の期待値（`rawSegments` を除く全項目） */
  readonly expected: Omit<ElectronicShakenData, 'rawSegments'>;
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

const SAMPLES = [SAMPLE_2023, SAMPLE_2011, SAMPLE_KEI_2019, SAMPLE_KEI_2024];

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
function parseOrFail(segments: readonly string[]): ElectronicShakenData {
  const result = parseElectronicShaken(segments);
  if (!result.success) {
    throw new Error(
      `パースに失敗しました: ${result.error.code} ${(result.error.issues ?? []).join(', ')}`,
    );
  }
  return result.data;
}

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

describe.each(SAMPLES)('実機サンプル: $label', ({ segments, expected }) => {
  it('全項目を期待どおりに取り出す', () => {
    expect(parseOrFail(segments)).toMatchObject(expected);
  });

  it('読み取った生のQRテキストを読み取り順で保持する', () => {
    expect(parseOrFail(segments).rawSegments).toEqual(segments);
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
  it.each([
    { label: '2023年の登録車', sample: SAMPLE_2023, category: 'registered' },
    { label: '2011年の登録車', sample: SAMPLE_2011, category: 'registered' },
    { label: '2019年の軽自動車', sample: SAMPLE_KEI_2019, category: 'light' },
    { label: '2024年の軽自動車', sample: SAMPLE_KEI_2024, category: 'light' },
  ])('$label の車両区分を $category と判定する', ({ sample, category }) => {
    expect(parseOrFail(sample.segments).vehicleCategory).toBe(category);
  });

  it.each(SAMPLES)('$label: ナンバーがあるので active と判定する', ({ segments }) => {
    expect(parseOrFail(segments).registrationStatus).toBe('active');
  });
});

/**
 * 抹消済み車両（登録識別情報等通知書 / 自動車検査証返納証明書）。
 *
 * **実機サンプルは未入手**（マイルストーン #9 / #10）。「自動車登録番号の項目が
 * プレースホルダで埋められる」という**仮説**に基づくモックデータで、判定ロジックだけを検証する。
 * 実物が手に入ったら、このモックを実データ由来のフィクスチャに置き換えること。
 */
describe('抹消済み車両（モックデータ・実機サンプル未入手）', () => {
  /** 値が無い項目のプレースホルダ。券面QRでは `-` に空白が続く形で符号化されている */
  const PLACEHOLDER = '-';

  const deregisteredRegistered = () =>
    withReplacementIn(SAMPLE_2023, '沖縄  ５０６れ１２３４', PLACEHOLDER);

  const deregisteredLight = () =>
    withReplacementIn(SAMPLE_KEI_2024, '沖縄　　４８０わ３４５６', PLACEHOLDER);

  it('登録車: ナンバーがプレースホルダなら「登録車 / 抹消」と判定する', () => {
    const data = parseOrFail(deregisteredRegistered());

    expect(data.vehicleCategory).toBe('registered');
    expect(data.registrationStatus).toBe('deregistered');
    expect(data.plateNumber).toBe('');
  });

  it('軽自動車: ナンバーがプレースホルダなら「軽自動車 / 抹消」と判定する', () => {
    const data = parseOrFail(deregisteredLight());

    expect(data.vehicleCategory).toBe('light');
    expect(data.registrationStatus).toBe('deregistered');
    expect(data.plateNumber).toBe('');
  });

  it('抹消済みでも、ナンバー以外の項目は通常どおり取り出せる', () => {
    const data = parseOrFail(deregisteredRegistered());

    expect(data.chassisNumber).toBe(SAMPLE_2023.expected.chassisNumber);
    expect(data.model).toBe(SAMPLE_2023.expected.model);
    expect(data.engineModel).toBe(SAMPLE_2023.expected.engineModel);
    expect(data.typeSpecificationNumber).toBe(SAMPLE_2023.expected.typeSpecificationNumber);
  });

  it('ナンバーが空でプレースホルダでもない場合は、抹消と見なさず INVALID_FIELD で失敗する', () => {
    // 読み取りに失敗して値が落ちただけの場合を「抹消済み」と取り違えると、
    // ナンバーの無い車両情報のまま登録されてしまう。両者は区別しなければならない
    const result = parseElectronicShaken(
      withReplacementIn(SAMPLE_2023, '沖縄  ５０６れ１２３４', ''),
    );

    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error.code).toBe('INVALID_FIELD');
    expect(result.error.issues?.some((issue) => issue.includes('plateNumber'))).toBe(true);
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

  it.each(SAMPLES)(
    '$label: 券面QRの一部しか読めていない場合は UNSUPPORTED_FORMAT で失敗する',
    ({ segments }) => {
      const result = parseElectronicShaken(segments.slice(0, -1));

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
  it.todo('QRの読み取り順が入れ替わった場合の扱いを決める');
});

describe('validateElectronicShakenData', () => {
  const validData: ElectronicShakenData = {
    ...SAMPLE_2023.expected,
    rawSegments: SAMPLE_2023.segments,
  };

  it('妥当なデータを受け付ける', () => {
    const result = validateElectronicShakenData(validData);

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.chassisNumber).toBe('MXPK11-0000001');
    expect(result.data.rawSegments).toEqual(SAMPLE_2023.segments);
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
