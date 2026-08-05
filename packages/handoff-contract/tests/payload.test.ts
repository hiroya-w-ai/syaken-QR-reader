import { describe, expect, it } from 'vitest';
import { parseElectronicShaken } from '@syaken/shaken-parser';
import type { ElectronicShakenData } from '@syaken/shaken-parser';

import {
  HANDOFF_SCHEMA_VERSION,
  parseHandoffPayload,
  shakenHandoffPayloadSchema,
} from '../src/index';
import type { HandoffSource, ShakenHandoffPayload } from '../src/index';
import { SAMPLES } from './fixtures';

/**
 * 引き渡しペイロードに含まれる車両情報のキー。**これがすべて**。
 *
 * `packages/shaken-parser` の「返すのは決められた9項目だけ」と対になっている。
 * パーサが項目を増やしたのに契約スキーマが古いまま、を検出するための固定。
 */
const VEHICLE_KEYS = [
  'vehicleCategory',
  'registrationStatus',
  'plateNumber',
  'chassisNumber',
  'engineModel',
  'model',
  'firstRegistrationYearMonth',
  'typeSpecificationNumber',
  'classificationNumber',
] as const;

/**
 * `apps/web` の `buildHandoffPayload()` と同じ形を組み立てる。
 *
 * あちらは import できない（アプリ側のコード）ので、ここでは
 * **パースした結果をそのまま `vehicle` に載せる**という同じ性質を再現している。
 * `ElectronicShakenData` が生のQRテキストを持たなくなったため、
 * 詰め替えではなくそのまま渡せる。
 */
function buildPayload(
  data: ElectronicShakenData,
  sources: readonly HandoffSource[],
): unknown {
  return {
    schemaVersion: HANDOFF_SCHEMA_VERSION,
    vehicle: { ...data },
    meta: { sources },
  };
}

function parseSample(sample: (typeof SAMPLES)[number]): ElectronicShakenData {
  const result = parseElectronicShaken(sample.segments, {
    declaredDocument: sample.declaredDocument,
  });
  if (!result.success) {
    throw new Error(`フィクスチャのパースに失敗しました: ${result.error.code}`);
  }
  return result.data;
}

describe.each(SAMPLES)('実機サンプル由来のペイロード: $label', (sample) => {
  it('パーサの出力から組み立てたペイロードがスキーマを通る', () => {
    const payload = buildPayload(parseSample(sample), ['camera']);

    const result = parseHandoffPayload(payload);

    expect(result.success).toBe(true);
  });

  it('vehicle のキーが9項目と完全に一致する', () => {
    const payload = buildPayload(parseSample(sample), ['camera']);

    const result = parseHandoffPayload(payload);

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(Object.keys(result.payload.vehicle).sort()).toEqual([...VEHICLE_KEYS].sort());
  });
});

describe('parseHandoffPayload', () => {
  const validPayload = (): ShakenHandoffPayload => {
    const result = parseHandoffPayload(buildPayload(parseSample(SAMPLES[0]!), ['camera']));
    if (!result.success) throw new Error('フィクスチャが不正です');
    return result.payload;
  };

  it('妥当なペイロードを受け付け、値をそのまま返す', () => {
    const payload = validPayload();

    const result = parseHandoffPayload(payload);

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.payload).toEqual(payload);
  });

  it.each([
    ['null', null],
    ['undefined', undefined],
    ['文字列', 'not-a-payload'],
    ['配列', []],
  ])('%s を渡しても例外を投げず失敗を返す', (_label, value) => {
    const result = parseHandoffPayload(value);

    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error.code).toBe('INVALID_PAYLOAD');
  });

  it('schemaVersion が欠けていれば INVALID_PAYLOAD で失敗する', () => {
    const { schemaVersion: _omitted, ...withoutVersion } = validPayload();

    const result = parseHandoffPayload(withoutVersion);

    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error.code).toBe('INVALID_PAYLOAD');
  });

  it('schemaVersion が文字列なら INVALID_PAYLOAD で失敗する', () => {
    const result = parseHandoffPayload({ ...validPayload(), schemaVersion: '2' });

    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error.code).toBe('INVALID_PAYLOAD');
  });

  it('知らない schemaVersion は、形式エラーとは区別して返す', () => {
    // 受け取り側は「壊れている」のか「リーダーが新しい」のかで対応が変わる。
    // 前者は不具合、後者は自分の更新が追いついていないだけ
    const result = parseHandoffPayload({ ...validPayload(), schemaVersion: 99 });

    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error.code).toBe('UNSUPPORTED_SCHEMA_VERSION');
    expect(result.error.receivedSchemaVersion).toBe(99);
  });

  it.each(VEHICLE_KEYS)('vehicle から %s が欠けていれば失敗する', (key) => {
    const payload = validPayload();
    const { [key]: _omitted, ...vehicle } = payload.vehicle;

    const result = parseHandoffPayload({ ...payload, vehicle });

    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error.code).toBe('INVALID_PAYLOAD');
    expect(result.error.issues?.some((issue) => issue.startsWith(`vehicle.${key}`))).toBe(
      true,
    );
  });

  it('registrationStatus に unknown は通さない', () => {
    // `unknown`（抹消かどうか判断できない）はリーダー内部の中間状態で、
    // 引き渡しには載せない。載ると受け取り側が現役車として扱う恐れがある
    const payload = validPayload();

    const result = parseHandoffPayload({
      ...payload,
      vehicle: { ...payload.vehicle, registrationStatus: 'unknown' },
    });

    expect(result.success).toBe(false);
  });

  it('抹消済みなら plateNumber が空でも通す', () => {
    const payload = validPayload();

    const result = parseHandoffPayload({
      ...payload,
      vehicle: {
        ...payload.vehicle,
        registrationStatus: 'deregistered',
        plateNumber: '',
      },
    });

    expect(result.success).toBe(true);
  });

  it('ナンバーありで plateNumber が空なら失敗する', () => {
    // 「抹消済みだから空」と「読み取りに失敗して空」を取り違えると、
    // 誤った車両情報のまま登録される
    const payload = validPayload();

    const result = parseHandoffPayload({
      ...payload,
      vehicle: { ...payload.vehicle, registrationStatus: 'active', plateNumber: '' },
    });

    expect(result.success).toBe(false);
  });

  it('meta.sources が未知の値なら失敗する', () => {
    const payload = validPayload();

    const result = parseHandoffPayload({ ...payload, meta: { sources: ['telepathy'] } });

    expect(result.success).toBe(false);
  });
});

describe('shakenHandoffPayloadSchema', () => {
  it('公開スキーマとしても直接使える', () => {
    const payload = buildPayload(parseSample(SAMPLES[0]!), ['photo']);

    expect(shakenHandoffPayloadSchema.safeParse(payload).success).toBe(true);
  });
});
