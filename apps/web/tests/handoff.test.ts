import { describe, expect, it } from "vitest";

import {
  HANDOFF_SCHEMA_VERSION,
  parseHandoffPayload,
} from "@syaken/handoff-contract";
import type { HandoffSource } from "@syaken/handoff-contract";
import { parseElectronicShaken } from "@syaken/shaken-parser";
import type { ElectronicShakenData } from "@syaken/shaken-parser";

import { buildHandoffPayload, isConfirmed } from "@/lib/handoff";
import type { ConfirmedShakenData } from "@/lib/handoff";

import { SAMPLES } from "./fixtures";

/**
 * 引き渡しペイロードに載る車両情報のキー。**これがすべて**。
 *
 * `packages/handoff-contract` 側にも同じ固定があるが、あちらが見ているのは
 * 「契約スキーマが9項目であること」で、こちらが見ているのは
 * 「**アプリの組み立て関数が**9項目を載せること」。片方だけ変えると落ちる。
 */
const VEHICLE_KEYS = [
  "vehicleCategory",
  "registrationStatus",
  "plateNumber",
  "chassisNumber",
  "engineModel",
  "model",
  "firstRegistrationYearMonth",
  "typeSpecificationNumber",
  "classificationNumber",
] as const;

function parseSample(sample: (typeof SAMPLES)[number]): ElectronicShakenData {
  const result = parseElectronicShaken(sample.segments, {
    declaredDocument: sample.declaredDocument,
  });
  if (!result.success) {
    throw new Error(`フィクスチャのパースに失敗しました: ${result.error.code}`);
  }
  return result.data;
}

/** 登録状態が確定していることを確認したうえで、確定済みの型として取り出す */
function confirmedSample(
  sample: (typeof SAMPLES)[number],
): ConfirmedShakenData {
  const data = parseSample(sample);
  if (!isConfirmed(data)) {
    throw new Error(
      `フィクスチャの登録状態が確定していません: ${sample.label}`,
    );
  }
  return data;
}

describe("isConfirmed", () => {
  it.each(SAMPLES)(
    "書類の種類を申告して読めたものは確定している: $label",
    (sample) => {
      expect(isConfirmed(parseSample(sample))).toBe(true);
    },
  );

  it('registrationStatus が "unknown" のものを弾く', () => {
    // 券面QRから言えるのは「抹消である」ことだけで、「抹消でない」ことは
    // 何枚読んでも証明できない。確定していないデータを引き渡さないための関門
    const data = {
      ...parseSample(SAMPLES[0]),
      registrationStatus: "unknown",
    } as ElectronicShakenData;

    expect(isConfirmed(data)).toBe(false);
  });

  it.each(["active", "deregistered"] as const)(
    'registrationStatus が "%s" のものは通す',
    (status) => {
      const data = {
        ...parseSample(SAMPLES[0]),
        registrationStatus: status,
      } as ElectronicShakenData;

      expect(isConfirmed(data)).toBe(true);
    },
  );
});

describe("buildHandoffPayload", () => {
  it("schemaVersion に契約パッケージの版数を載せる", () => {
    const payload = buildHandoffPayload(confirmedSample(SAMPLES[0]), [
      "camera",
    ]);

    expect(payload.schemaVersion).toBe(HANDOFF_SCHEMA_VERSION);
  });

  it.each(SAMPLES)("vehicle が9項目ちょうどになる: $label", (sample) => {
    const payload = buildHandoffPayload(confirmedSample(sample), ["camera"]);

    expect(Object.keys(payload.vehicle).sort()).toEqual(
      [...VEHICLE_KEYS].sort(),
    );
  });

  it("vehicle の値がパース結果と一致する", () => {
    const data = confirmedSample(SAMPLES[0]);

    const payload = buildHandoffPayload(data, ["camera"]);

    for (const key of VEHICLE_KEYS) {
      expect(payload.vehicle[key]).toBe(data[key]);
    }
  });

  it.each([
    [["camera"]],
    [["photo"]],
    [["camera", "photo"]],
    [["camera", "photo", "manual"]],
    [[]],
  ] as [HandoffSource[]][])("meta.sources に %j をそのまま載せる", (sources) => {
    const payload = buildHandoffPayload(confirmedSample(SAMPLES[0]), sources);

    expect(payload.meta.sources).toEqual(sources);
  });

  it("meta は sources だけを持つ", () => {
    const payload = buildHandoffPayload(confirmedSample(SAMPLES[0]), [
      "camera",
    ]);

    expect(Object.keys(payload.meta)).toEqual(["sources"]);
  });

  it("トップレベルは schemaVersion / vehicle / meta の3つだけ", () => {
    const payload = buildHandoffPayload(confirmedSample(SAMPLES[0]), [
      "camera",
    ]);

    expect(Object.keys(payload).sort()).toEqual([
      "meta",
      "schemaVersion",
      "vehicle",
    ]);
  });
});

/**
 * **アプリの組み立てと外部契約が噛み合っていることの固定。**
 *
 * `buildHandoffPayload()`（`apps/web`）と `parseHandoffPayload()`
 * （`@syaken/handoff-contract`）は別パッケージにあり、片方だけ変えても
 * これまで誰も気づかなかった。契約側のテストは「同じ形を組み立てて」
 * 検証しているだけで、**アプリの実際の組み立て関数は通っていない**。
 *
 * ここが送る側と受け取る側の契約を実際に閉じる一本になる。
 */
describe("buildHandoffPayload → parseHandoffPayload（契約が閉じていること）", () => {
  it.each(SAMPLES)(
    "組み立てたペイロードが契約の検証を通る: $label",
    (sample) => {
      const payload = buildHandoffPayload(confirmedSample(sample), ["camera"]);

      const result = parseHandoffPayload(payload);

      expect(result.success).toBe(true);
    },
  );

  it("検証を通ったペイロードの中身が、組み立てたものと一致する", () => {
    const payload = buildHandoffPayload(confirmedSample(SAMPLES[0]), [
      "camera",
      "photo",
    ]);

    const result = parseHandoffPayload(payload);

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.payload).toEqual(payload);
  });

  it("抹消済みでも通る（plateNumber の条件付き必須を跨ぐ）", () => {
    const data = confirmedSample(SAMPLES[1]);
    expect(data.registrationStatus).toBe("deregistered");

    const result = parseHandoffPayload(buildHandoffPayload(data, ["camera"]));

    expect(result.success).toBe(true);
  });
});
