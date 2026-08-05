import {
  DOCUMENT_EXPECTATIONS,
  DOCUMENT_KIND_LABELS,
  VEHICLE_CATEGORY_LABELS,
  electronicShakenDataSchema,
  type DocumentKind,
  type ElectronicShakenData,
  type ParseError,
  type ParseErrorCode,
  type ParseResult,
  type ParseWarning,
  type RegistrationStatus,
  type VehicleCategory,
} from './types';

export {
  DOCUMENT_EXPECTATIONS,
  DOCUMENT_KINDS,
  DOCUMENT_KIND_LABELS,
  PARSE_ERROR_CODES,
  PARSE_WARNING_CODES,
  REGISTRATION_STATUSES,
  REGISTRATION_STATUS_LABELS,
  VEHICLE_CATEGORIES,
  VEHICLE_CATEGORY_LABELS,
  chassisNumberSchema,
  classificationNumberSchema,
  documentKindSchema,
  electronicShakenDataSchema,
  engineModelSchema,
  isoYearMonthSchema,
  modelSchema,
  parseErrorCodeSchema,
  parseWarningCodeSchema,
  plateNumberSchema,
  registrationStatusSchema,
  typeSpecificationNumberSchema,
  vehicleCategorySchema,
} from './types';

export type {
  ChassisNumber,
  ClassificationNumber,
  DocumentKind,
  ElectronicShakenData,
  EngineModel,
  IsoYearMonth,
  Model,
  ParseError,
  ParseErrorCode,
  ParseResult,
  ParseWarning,
  ParseWarningCode,
  PlateNumber,
  RegistrationStatus,
  TypeSpecificationNumber,
  VehicleCategory,
} from './types';

/* -------------------------------------------------------------------------- */
/*  券面QRのレイアウト                                                        */
/* -------------------------------------------------------------------------- */

/** 項目の区切り文字 */
const FIELD_SEPARATOR = '/';

/**
 * 券面QRの構造。
 *
 * 券面には複数のQRコードが印字され、レコードは **ブロック** に分かれている。
 * 各ブロックの先頭にはヘッダがあり、ヘッダを取り除いた後の項目位置は
 * 登録車・軽自動車で共通になっている。
 *
 * 登録車ではブロックがQRをまたいで分割されており、例えば型式 `6AA-MXPK11` は
 * あるQRの末尾 `6AA` と次のQRの先頭 `-MXPK11` に割れて入っている。そのため
 * **全セグメントを区切り文字なしで連結してから** `/` で分割する。
 * （軽自動車はQR1つがブロック1つに対応しており、値が途中で切れない。）
 *
 * ```text
 * 登録車:   2 / <車両情報ブロック 18項目> [2] / <登録情報ブロック 5項目>
 * 軽自動車: K / 32 / <車両情報ブロック 18項目>  K / 22 / <登録情報ブロック 5項目>
 *           ~~~~~~ ヘッダ2項目                 連結するとここで項目が1つ融合する
 * ```
 *
 * 連結すると後続ブロックのヘッダが直前の項目とくっついて壊れるため、
 * **先頭ブロックは前から、登録情報ブロックは後ろから**数えて取り出す。
 *
 * @remarks
 * この構造は実機の券面QRサンプル3台分（登録車2台・軽自動車1台）から確認したもので、
 * 公式仕様書による裏付けはまだ取れていない。読み取れる車種を増やしながら
 * 検証すること（未確認の論点は `PROGRESS.md` に記載）。
 */

/** 軽自動車のブロックはこの値で始まる */
const KEI_VEHICLE_MARKER = 'K';

/** ブロックヘッダのフィールド数。登録車は `2` の1つ、軽自動車は `K` + ブロック番号の2つ */
const BLOCK_HEADER_LENGTH = {
  registered: 1,
  kei: 2,
} as const;

/**
 * 登録車で、新しいブロックの開始を示すQRの形。
 *
 * ブロックヘッダは1桁の数字（`2` や `1`）。値が数字で始まるQRと区別するため、
 * **1桁であること**を条件にしている（`096/2/0/…` のような続きのQRを拾わないため）。
 */
const REGISTERED_BLOCK_START_PATTERN = /^\d\//;

/**
 * 登録車で、抹消済みの書類にのみ現れるブロックヘッダ。
 *
 * 通常の車検証のブロックはすべて `2` だが、登録識別情報等通知書では
 * ヘッダ `1` のブロックが加わる（実機サンプルの比較による）。
 */
const DEREGISTERED_BLOCK_HEADER = '1';

/**
 * 軽自動車のブロック番号。
 *
 * 軽自動車の券面QRは **QR1つがブロック1つ**に対応しており、値がQRをまたがない。
 * そのため連結して位置で数えるのではなく、**ブロック番号で必要なものを選ぶ**。
 *
 * 通常の車検証・記録事項は `32` `22` の2ブロックだけだが、
 * **自動車検査証返納証明書（抹消済み）では `81` `71` `51` が加わり、
 * `32` は先頭ブロックではなくなる**（実機サンプルで確認）。
 * ブロックヘッダを持たない単独QR（所有者の住所・型式指定番号）も混ざる。
 */
const KEI_BLOCK_NUMBER = {
  /** 車両情報（型式・初度登録年月・型式指定番号など） */
  vehicle: '32',
  /** 登録情報（車両番号・車台番号・原動機の型式） */
  registration: '22',
  /**
   * 抹消済みの書類にのみ現れるブロック（車両番号・車台番号・証明書番号）。
   *
   * @remarks
   * 返納証明書の実機サンプル1台と、通常の車検証3台の比較による判定。
   * 番号そのものの意味は特定できていない。
   */
  deregistration: '81',
} as const;

/** 車両情報ブロック（レコード先頭）の、ヘッダを除いた本体内での位置 */
const VEHICLE_BLOCK_INDEX = {
  /** 型式指定番号(5桁) + 類別区分番号(4桁) を結合した9桁のコード。例: `201860007` */
  typeAndClassificationCode: 1,
  /** 初度登録年月（西暦下2桁 + 月）。例: `2308` */
  firstRegistrationYearMonth: 3,
  /** 型式。例: `6AA-MXPK11` */
  model: 4,
} as const;

/** 車両情報ブロックの本体フィールド数（サンプル3台とも18個） */
const VEHICLE_BLOCK_BODY_LENGTH = 18;

/** 登録情報ブロック（レコード末尾）の本体フィールド数 */
const REGISTRATION_BLOCK_LENGTH = 5;

/** 登録情報ブロックの、ヘッダを除いた本体内での位置 */
const REGISTRATION_BLOCK_INDEX = {
  /** 自動車登録番号／車両番号。例: `沖縄  ５０６れ１２３４` */
  plateNumber: 0,
  /** 車台番号。例: `MXPK11-0000001` */
  chassisNumber: 2,
  /** 原動機の型式。例: `M15A-1NM` */
  engineModel: 3,
} as const;

/** 値が入っていない項目のプレースホルダ（`-` に空白が続く形で符号化されている） */
const PLACEHOLDER_PATTERN = /^-+$/;

/** 型式指定番号(5桁) + 類別区分番号(4桁) の9桁コード */
const TYPE_AND_CLASSIFICATION_PATTERN = /^(\d{5})(\d{4})$/;

/** 西暦下2桁 + 月（`YYMM`） */
const YEAR_MONTH_PATTERN = /^(\d{2})(\d{2})$/;

/**
 * 西暦下2桁を4桁に補うときの境界。
 * この値以上なら 19xx 年、未満なら 20xx 年として解釈する（1950〜2049年をカバー）。
 *
 * **この方式は 2050年に破綻する。** 2050年以降に初度登録された車両は
 * `50` → 1950年と解釈され、100年ずれる（1949年以前の旧車も同様に誤る）。
 * 券面QRが西暦下2桁で符号化されている以上、桁の補完には必ずどこかに境界が要る。
 * 破綻が近づいたら、境界を動かすのではなく**別の手掛かり**（同じレコードにある
 * 交付年月日など）で判断する形に作り替えること。
 */
const CENTURY_PIVOT = 50;

/** 自動車登録番号（運輸支局名・分類番号・ひらがな・一連指定番号） */
const PLATE_NUMBER_PATTERN = /^([^\s\d]+)\s*([0-9A-Z]{1,3})\s*([ぁ-んァ-ヶ])\s*(\d{1,4})$/u;

/* -------------------------------------------------------------------------- */
/*  内部ヘルパー                                                              */
/* -------------------------------------------------------------------------- */

function failure<T>(
  code: ParseErrorCode,
  message: string,
  issues?: readonly string[],
): ParseResult<T> {
  const error: ParseError = issues === undefined ? { code, message } : { code, message, issues };
  return { success: false, error };
}

function success<T>(data: T): ParseResult<T> {
  return { success: true, data };
}

/**
 * 指定位置のフィールドを取り出す。前後の空白を落とし、
 * プレースホルダ（`-`）は「値なし」として空文字に倒す。
 */
function readField(fields: readonly string[], index: number): string {
  const value = (fields[index] ?? '').trim();
  return PLACEHOLDER_PATTERN.test(value) ? '' : value;
}

/** パースに必要なブロックを取り出した結果 */
interface ExtractedBlocks {
  /** 車両情報ブロックの本体（ヘッダを除いたもの） */
  readonly vehicleBlock: readonly string[];
  /** 登録情報ブロックの本体（ヘッダを除いたもの） */
  readonly registrationBlock: readonly string[];
  readonly registrationStatus: RegistrationStatus;
}

/**
 * 軽自動車の券面QRを、ブロック番号ごとに分解する。
 *
 * 軽自動車はQR1つがブロック1つに対応しており、値がQRをまたがない。
 * ブロックヘッダを持たない単独QR（所有者の住所・型式指定番号）は読み飛ばす。
 */
function collectKeiBlocks(segments: readonly string[]): Map<string, readonly string[]> {
  const blocks = new Map<string, readonly string[]>();

  for (const segment of segments) {
    const fields = segment.split(FIELD_SEPARATOR);
    const [marker, blockNumber] = fields;

    if (marker !== KEI_VEHICLE_MARKER) continue;
    // ブロック番号は数字。値の一部がたまたま `K` で始まっただけのものを拾わないようにする
    if (blockNumber === undefined || !/^\d+$/.test(blockNumber)) continue;

    blocks.set(blockNumber, fields.slice(BLOCK_HEADER_LENGTH.kei));
  }

  return blocks;
}

/**
 * 軽自動車の券面QRから、必要なブロックを取り出す。
 *
 * 連結して位置で数えるのではなく**ブロック番号で選ぶ**ため、返納証明書のように
 * ブロックが増えても、QRの読み取り順が入れ替わっても影響を受けない。
 */
function extractKeiBlocks(
  blocks: Map<string, readonly string[]>,
): ParseResult<ExtractedBlocks> {
  const vehicleBlock = blocks.get(KEI_BLOCK_NUMBER.vehicle);
  const registrationBlock = blocks.get(KEI_BLOCK_NUMBER.registration);

  if (
    vehicleBlock === undefined ||
    registrationBlock === undefined ||
    vehicleBlock.length < VEHICLE_BLOCK_BODY_LENGTH ||
    registrationBlock.length < REGISTRATION_BLOCK_LENGTH
  ) {
    return failure(
      'UNSUPPORTED_FORMAT',
      '軽自動車の券面QRとして必要な情報がそろっていません。券面のQRコードをすべて読み取ってください。',
    );
  }

  return success({
    vehicleBlock,
    registrationBlock,
    // 抹消済みの書類にのみ現れるブロックの有無で判定する。
    // 返納証明書には車両番号がそのまま入っているため、ナンバーの有無では判定できない
    // （実機サンプルで確認）。
    //
    // 証拠が無い場合は `active` ではなく `unknown` に倒す。「通常の車検証だから
    // 証拠が無い」のか「返納証明書だが証拠のQRをまだ読んでいない」のかを、
    // 券面QRだけでは区別できないため
    registrationStatus: blocks.has(KEI_BLOCK_NUMBER.deregistration)
      ? 'deregistered'
      : 'unknown',
  });
}

/** 登録車のブロック。ヘッダは1項目（`2` や `1`）で、番号だけでは種類を特定できない */
interface RegisteredBlock {
  readonly header: string;
  readonly body: string[];
}

/**
 * 登録車の券面QRを、ブロックごとに組み立て直す。
 *
 * 登録車はブロックがQRをまたいで分割されており、単純に連結すると**ブロックの継ぎ目が
 * 融合してしまう**（登録情報の末尾 `2` と次ブロックのヘッダ `2` が `22` になる）。
 * そこでQRの境界を手がかりに、ブロックの区切りを保ったまま組み立てる。
 *
 * - 1桁の数字 + `/` で始まるQRは、新しいブロックの開始
 * - `/` で始まるQRは、前のブロックの続き（直前のフィールドは完結している）
 * - それ以外は、前のブロックの**最後のフィールドの途中**から続いている
 *   （型式 `DAA` + `-NHP10` のように値が割れる）
 */
function collectRegisteredBlocks(segments: readonly string[]): RegisteredBlock[] {
  const blocks: RegisteredBlock[] = [];

  for (const segment of segments) {
    const fields = segment.split(FIELD_SEPARATOR);

    if (REGISTERED_BLOCK_START_PATTERN.test(segment)) {
      blocks.push({ header: fields[0] ?? '', body: fields.slice(1) });
      continue;
    }

    const current = blocks[blocks.length - 1];
    // 先頭のQRがブロックの開始でない場合（読み取り漏れなど）は、置き場所が無いので捨てる
    if (current === undefined) continue;

    if (segment.startsWith(FIELD_SEPARATOR)) {
      current.body.push(...fields.slice(1));
      continue;
    }

    const lastIndex = current.body.length - 1;
    if (lastIndex < 0) {
      current.body.push(...fields);
      continue;
    }

    current.body[lastIndex] = `${current.body[lastIndex] ?? ''}${fields[0] ?? ''}`;
    current.body.push(...fields.slice(1));
  }

  return blocks;
}

/**
 * 登録車の券面QRから、必要なブロックを取り出す。
 *
 * 登録車のブロックヘッダは番号を持たない（`2` や `1`）ため、番号では種類を特定できない。
 * 代わりに**本体のフィールド数**で見分ける。車両情報は18項目、登録情報は5項目で、
 * これは実機サンプルすべてで一致している。
 *
 * 通常の車検証は「車両情報 → 登録情報」の順だが、**登録識別情報等通知書では順序が逆**に
 * なっていた。位置ではなくフィールド数で選ぶことで、順序が変わっても影響を受けない。
 */
function extractRegisteredBlocks(
  segments: readonly string[],
): ParseResult<ExtractedBlocks> {
  const blocks = collectRegisteredBlocks(segments);

  const vehicleBlock = blocks.find((block) => block.body.length === VEHICLE_BLOCK_BODY_LENGTH);
  const registrationBlock = blocks.find(
    (block) => block.body.length === REGISTRATION_BLOCK_LENGTH,
  );

  if (vehicleBlock === undefined || registrationBlock === undefined) {
    return failure(
      'UNSUPPORTED_FORMAT',
      '電子車検証の券面QRとして解釈できません。券面のQRコードをすべて読み取ってください。',
    );
  }

  return success({
    vehicleBlock: vehicleBlock.body,
    registrationBlock: registrationBlock.body,
    // 抹消済みの書類にのみ現れるヘッダの有無で判定する。
    // 通常の車検証のブロックはすべて `2` で、`1` は現れない（実機サンプルで確認）。
    // 軽自動車と同じく、証拠が無い場合は `unknown` に倒す
    registrationStatus: blocks.some(
      (block) => block.header === DEREGISTERED_BLOCK_HEADER,
    )
      ? 'deregistered'
      : 'unknown',
  });
}

/** 申告との突き合わせを終えた登録状態 */
interface ReconciledStatus {
  readonly registrationStatus: RegistrationStatus;
  readonly warnings: readonly ParseWarning[];
}

/**
 * 券面から判定した内容を、利用者が申告した書類の種類と突き合わせる。
 *
 * 券面QRから言えるのは「抹消**である**」ことだけで、「抹消でない」ことは何枚読んでも
 * 証明できない（{@link RegistrationStatus} を参照）。そのため登録状態の確定には、
 * 手元の書類が何かという利用者の申告が要る。
 *
 * 突き合わせは同時に**読み逃しの検出器**にもなる。抹消済みの書類だと申告されたのに
 * 証拠のブロックが見つからなければ、券面のQRをまだ読み切っていない。
 * ここで失敗を返すことで、読み取りを打ち切らせない。
 *
 * 申告と証拠が食い違う場合は**証拠を優先**する。利用者が書類を選び間違えても、
 * 抹消車が現役として引き渡されることはない。
 */
function reconcileWithDeclaration(
  declared: DocumentKind | undefined,
  vehicleCategory: VehicleCategory,
  detected: RegistrationStatus,
): ParseResult<ReconciledStatus> {
  if (declared === undefined) {
    return success({ registrationStatus: detected, warnings: [] });
  }

  const expectation = DOCUMENT_EXPECTATIONS[declared];
  const warnings: ParseWarning[] = [];

  // 現役の車検証は登録車・軽自動車で表題が共通なので、区分を問わない書類がある
  if (
    expectation.vehicleCategory !== null &&
    expectation.vehicleCategory !== vehicleCategory
  ) {
    warnings.push({
      code: 'DOCUMENT_MISMATCH',
      message:
        `選択された書類は「${DOCUMENT_KIND_LABELS[declared]}」` +
        `（${VEHICLE_CATEGORY_LABELS[expectation.vehicleCategory]}）ですが、` +
        `読み取ったQRコードは${VEHICLE_CATEGORY_LABELS[vehicleCategory]}のものでした。`,
    });
  }

  if (expectation.registrationStatus === 'deregistered') {
    if (detected !== 'deregistered') {
      return failure(
        'INCOMPLETE_SCAN',
        `「${DOCUMENT_KIND_LABELS[declared]}」であることを示すQRコードを、まだ読み取れていません。` +
          '券面のQRコードをすべて読み取ってください。',
      );
    }
    return success({ registrationStatus: 'deregistered', warnings });
  }

  // 申告は現役だが、券面には抹消の証拠がある。証拠を信じる
  if (detected === 'deregistered') {
    warnings.push({
      code: 'DOCUMENT_MISMATCH',
      message:
        `選択された書類は「${DOCUMENT_KIND_LABELS[declared]}」ですが、` +
        '読み取ったQRコードには抹消済みであることを示す情報が含まれていました。',
    });
    return success({ registrationStatus: 'deregistered', warnings });
  }

  return success({ registrationStatus: 'active', warnings });
}

/* -------------------------------------------------------------------------- */
/*  読み取り順の解決（登録車）                                                */
/* -------------------------------------------------------------------------- */

/**
 * 全順列を試すセグメント数の上限。
 *
 * 実機サンプルは登録車で5〜7個。`8! = 40320` 通りまで許容しておけば余裕がある。
 * 実測は 5個 0.4ms / 7個 7.7ms / **8個 57ms**（2026-08-05、Node 22）。
 * ライブ読み取り中に毎回呼んでも支障のない範囲に収まっている。
 * 9個にすると `362880` 通りで約10倍になるため、ここが打ち切りの位置になる。
 *
 * **超えた場合は読み取り順のまま1回だけ試し、{@link ORDER_NOT_VERIFIED_WARNING} を
 * 付けて返す**（失敗させない理由は同定数のコメントを参照）。
 */
const MAX_PERMUTED_SEGMENTS = 8;

/**
 * 総当たりを諦めたときの警告。
 *
 * 上限を超えると読み取り順のまま1回だけ試すため、**8枚以下は順序非依存、
 * 9枚以上は順序依存**という不連続な挙動になる。このとき値が途中で割れた候補
 * （型式 `6AA-` など）はブロックの項目数もスキーマも満たしてしまうので、
 * 黙って通りうる（{@link resolveRegisteredData} の表を参照）。
 *
 * **`AMBIGUOUS_ORDER` で失敗させない。** あのコードは「券面どおりに並べ替えれば
 * 直る」という意味だが、上限を超えると総当たり自体を行わないため並べ替えても
 * 解消しない。嘘のメッセージになるうえ、**正しく並べて読んだQRまで読めなくなる**。
 * 読めることを優先し、検証していない事実を利用者に伝えるだけに留める。
 *
 * メッセージに読み取り内容を埋め込まないこと（CLAUDE.md 設計原則 2）。
 */
const ORDER_NOT_VERIFIED_WARNING: ParseWarning = {
  code: 'ORDER_NOT_VERIFIED',
  message:
    'QRコードの枚数が多いため、読み取った並び順の検証を省略しました。' +
    '表示された内容が券面と一致しているか確認してください。',
};

/**
 * 型式の形（「排出ガス規制識別記号 - 型式」）。
 *
 * **順序の決着にのみ使い、スキーマの必須条件にはしない。**
 * 候補が1つしか無ければ形を問わず採用するため、この記号を持たない旧車・輸入車が
 * 来ても弾かれない（{@link resolveRegisteredData} を参照）。
 */
const MODEL_FORM_PATTERN = /^[0-9A-Z]{1,5}-[0-9A-Z]{2,}$/;

/** 配列の全順列を、必要になった分だけ生成する */
function* permutations<T>(items: readonly T[]): Generator<readonly T[]> {
  if (items.length <= 1) {
    yield items;
    return;
  }

  for (let i = 0; i < items.length; i += 1) {
    const head = items[i] as T;
    const rest = [...items.slice(0, i), ...items.slice(i + 1)];
    for (const permutation of permutations(rest)) {
      yield [head, ...permutation];
    }
  }
}

/**
 * 取り出したブロックから、車検証データの各項目を組み立てて検証する。
 *
 * 順列ごとに呼ぶため、副作用を持たせない。`registrationStatus` は券面から
 * 判定したままの値（`deregistered` / `unknown`）で、申告との突き合わせは
 * 順序が確定してから1回だけ行う。
 */
function buildShakenData(
  vehicleCategory: VehicleCategory,
  extracted: ExtractedBlocks,
): ParseResult<ElectronicShakenData> {
  const { vehicleBlock, registrationBlock, registrationStatus } = extracted;

  const { typeSpecificationNumber, classificationNumber } = splitTypeAndClassificationCode(
    readField(vehicleBlock, VEHICLE_BLOCK_INDEX.typeAndClassificationCode),
  );

  return validateElectronicShakenData({
    vehicleCategory,
    registrationStatus,
    plateNumber: normalizePlateNumber(
      readField(registrationBlock, REGISTRATION_BLOCK_INDEX.plateNumber),
    ),
    chassisNumber: readField(registrationBlock, REGISTRATION_BLOCK_INDEX.chassisNumber),
    engineModel: readField(registrationBlock, REGISTRATION_BLOCK_INDEX.engineModel),
    model: readField(vehicleBlock, VEHICLE_BLOCK_INDEX.model),
    firstRegistrationYearMonth: toIsoYearMonth(
      readField(vehicleBlock, VEHICLE_BLOCK_INDEX.firstRegistrationYearMonth),
    ),
    typeSpecificationNumber,
    classificationNumber,
  });
}

/**
 * 軽自動車の券面QRを解決する。
 *
 * ブロック番号で必要なものを選ぶため、総当たりは要らない（元から順序非依存）。
 */
function resolveKeiData(
  keiBlocks: Map<string, readonly string[]>,
): ParseResult<ElectronicShakenData> {
  const extracted = extractKeiBlocks(keiBlocks);
  if (!extracted.success) {
    return failure(extracted.error.code, extracted.error.message);
  }

  return buildShakenData('light', extracted.data);
}

/**
 * 登録車の券面QRを、**読み取り順に依存せず**解決する。
 *
 * 登録車のブロックヘッダは `2` / `1` だけで連番を持たず、さらに値がQRをまたいで
 * 割れる（型式 `6AA` + `-MXPK11`）。**券面の内容からは順序が決まらない。**
 *
 * そこで全順列を試し、妥当だった候補を突き合わせる。実機サンプル3台を総当たりした
 * 結果は次のとおりで、**7項目のうち6項目は順序を問わず一致した**。
 * ブロックを本体のフィールド数で選んでいるため、ブロック単位の順序はすでに無関係で、
 * 残る曖昧さは車両情報ブロック内のチャンク順だけだった。
 *
 * | 車両 | 正しい型式 | もう一方の候補 |
 * | --- | --- | --- |
 * | 2023年式 | `6AA-MXPK11` | `6AA-` |
 * | 2011年式 | `DAA-GP3` | `DA96` |
 * | 2016年式・通知書 | `DAA-NHP10` | `DAA096` |
 *
 * 誤りの候補はいずれも型式の形を満たさないため、そこで決着させる。
 * **決着できなければ黙って選ばず `AMBIGUOUS_ORDER` を返す。**
 * 間違った値を通すより、利用者に並べ替えてもらう方が安全（CLAUDE.md 設計原則）。
 *
 * ただし総当たりは階乗で伸びるため、枚数が {@link MAX_PERMUTED_SEGMENTS} を超えると
 * 諦めて読み取り順のまま1回だけ試す。**このとき上の決着は働かないので、
 * {@link ORDER_NOT_VERIFIED_WARNING} を付けた成功として返す**（失敗にしない理由は
 * 同定数のコメントを参照）。
 */
function resolveRegisteredData(
  segments: readonly string[],
): ParseResult<ElectronicShakenData> {
  // 値が同じ候補は1つにまとめる。ブロック単位の順序違いはここでほとんど潰れる
  const candidates = new Map<string, ElectronicShakenData>();
  // 候補が1つも無かったときに返す失敗。読み取り順で試したものを使い、
  // `UNSUPPORTED_FORMAT` / `INVALID_FIELD` と issues をそのまま活かす
  let firstFailure: ParseResult<ElectronicShakenData> | null = null;

  // 総当たりは階乗で伸びるため、枚数が多い券面では諦めて読み取り順のまま試す。
  // 諦めたことは警告として利用者に伝える（{@link ORDER_NOT_VERIFIED_WARNING}）
  const exceedsPermutationLimit = segments.length > MAX_PERMUTED_SEGMENTS;
  const orders = exceedsPermutationLimit ? [segments] : permutations(segments);

  for (const order of orders) {
    const extracted = extractRegisteredBlocks(order);
    if (!extracted.success) {
      firstFailure ??= failure(extracted.error.code, extracted.error.message);
      continue;
    }

    const built = buildShakenData('registered', extracted.data);
    if (!built.success) {
      firstFailure ??= built;
      continue;
    }

    candidates.set(candidateKey(built.data), built.data);
  }

  if (candidates.size === 0) {
    return (
      firstFailure ??
      failure(
        'UNSUPPORTED_FORMAT',
        '電子車検証の券面QRとして解釈できません。券面のQRコードをすべて読み取ってください。',
      )
    );
  }

  const all = [...candidates.values()];
  // 型式の形で絞る。1つも残らないなら絞らない（形を満たさない型式もありうる）
  const preferred = all.filter((candidate) => MODEL_FORM_PATTERN.test(candidate.model));
  const resolved = preferred.length > 0 ? preferred : all;

  if (resolved.length > 1) {
    return failure(
      'AMBIGUOUS_ORDER',
      'QRコードの並び順を確定できません。券面の左から右の順に並べ替えてください。',
    );
  }

  const data = resolved[0] as ElectronicShakenData;

  // 総当たりを諦めた場合、この結果は「読み取り順で通った」だけで、
  // 他の並びと突き合わせていない。成功させたうえで、その事実を伝える
  if (exceedsPermutationLimit) {
    return { success: true, data, warnings: [ORDER_NOT_VERIFIED_WARNING] };
  }

  return success(data);
}

/**
 * 候補の重複排除に使う、**値が同じなら必ず同じになる**キーを作る。
 *
 * 素の `JSON.stringify(data)` は使えない。出力がプロパティの**挿入順**で決まるため、
 * 同じ値でも組み立て順が違えば別のキーになる。現在は {@link buildShakenData} が
 * 常に同じ順序で組み立てるので偶然一致しているが、Zod の `safeParse` が返す
 * オブジェクトのキー順が変わる、あるいは項目を足すといった変更で静かに崩れる。
 * 崩れると**値が同じ候補が別物として数えられ、`AMBIGUOUS_ORDER` が誤って返る**
 * （読めていた券面が突然読めなくなる形で表面化する）。
 *
 * そこでキー名で並べ替えてから直列化する。**項目名を列挙していない**ので、
 * 項目が増減しても自動で追従する。手で列挙すると追従漏れが起き、
 * 「別の車両が同一視される」というより悪い壊れ方をする。
 *
 * @remarks
 * {@link ElectronicShakenData} が**入れ子も配列も持たないフラットな型**であることに
 * 依存している（値はすべて文字列）。入れ子の項目を足す場合は、内側のキー順にも
 * 同じ処理を掛ける必要がある。
 *
 * 振る舞いを変えない堅牢化のため、これ単体を落とせるテストは書けない。
 * 担保になるのは「読み取り順への非依存（登録車）」のテスト群で、
 * 重複排除が壊れればあちらが `AMBIGUOUS_ORDER` で落ちる。
 */
function candidateKey(data: ElectronicShakenData): string {
  const entries = Object.entries(data).sort(([left], [right]) =>
    left < right ? -1 : left > right ? 1 : 0,
  );
  return JSON.stringify(entries);
}

/**
 * 9桁のコードを型式指定番号（先頭5桁）と類別区分番号（後半4桁）に分解する。
 *
 * 例: `201860007` → 型式指定番号 `20186` / 類別区分番号 `0007`
 *
 * 類別区分番号は先頭の 0 に意味があるため、数値ではなく文字列のまま保持する。
 * 桁数が想定と異なる場合は分解せず元の値を返し、スキーマ検証で
 * `INVALID_FIELD` として報告させる。
 */
function splitTypeAndClassificationCode(value: string): {
  typeSpecificationNumber: string;
  classificationNumber: string;
} {
  const matched = TYPE_AND_CLASSIFICATION_PATTERN.exec(value);
  if (matched === null) {
    return { typeSpecificationNumber: value, classificationNumber: value };
  }
  return {
    typeSpecificationNumber: matched[1] ?? '',
    classificationNumber: matched[2] ?? '',
  };
}

/**
 * 券面QRの `YYMM`（西暦下2桁 + 月）を ISO 8601 の年月に変換する。
 *
 * 例: `2308` → `2023-08`
 *
 * 同じレコードに含まれる交付年月日が `230704`（2023年7月4日）であることから、
 * 日付は和暦ではなく西暦下2桁で符号化されていると判断している。
 * 変換できない場合は元の値を返し、スキーマ検証で `INVALID_FIELD` として報告させる。
 */
function toIsoYearMonth(value: string): string {
  const matched = YEAR_MONTH_PATTERN.exec(value);
  if (matched === null) {
    return value;
  }

  const year = Number(matched[1]);
  const month = Number(matched[2]);
  if (month < 1 || month > 12) {
    return value;
  }

  const fullYear = year >= CENTURY_PIVOT ? 1900 + year : 2000 + year;
  return `${fullYear}-${String(month).padStart(2, '0')}`;
}

/**
 * 自動車登録番号を表示用に正規化する。
 *
 * 例: `沖縄  ５０６れ１２３４` → `沖縄 506 れ 1234`
 *
 * 全角英数字を半角に寄せ（NFKC）、「運輸支局名 分類番号 ひらがな 一連指定番号」を
 * 半角スペース区切りに整える。想定外の並び（外交官ナンバーなど）は分解せず、
 * 連続する空白を1つに詰めただけの文字列を返す。
 */
function normalizePlateNumber(value: string): string {
  const normalized = value.normalize('NFKC').replace(/\s+/gu, ' ').trim();

  const matched = PLATE_NUMBER_PATTERN.exec(normalized);
  if (matched === null) {
    return normalized;
  }

  return [matched[1], matched[2], matched[3], matched[4]].join(' ');
}

/* -------------------------------------------------------------------------- */
/*  公開API                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * 読み取ったQRテキストを、パースに渡せる形（空要素を除いた文字列配列）に正規化する。
 *
 * 券面には複数のQRコードが印字されるため、UI側は読み取れたものを順に配列で渡す。
 * 単一の文字列を渡した場合も1要素の配列として扱う。
 *
 * @param input デコード済みのQRテキスト。文字列単体、または配列。
 * @returns 前後の空白を除去し、空文字を除いた文字列配列
 */
export function normalizeQrSegments(input: string | readonly string[]): string[] {
  const segments = typeof input === 'string' ? [input] : input;
  return segments.map((segment) => segment.trim()).filter((segment) => segment.length > 0);
}

/** 所有者の住所・氏名など、日本語の値だけが入った単独QRを見分けるためのパターン */
const JAPANESE_PATTERN = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u;

/** 型式指定番号など、数字だけが入った単独QRを見分けるためのパターン */
const DIGITS_ONLY_PATTERN = /^\d+$/;

/** 制御文字（改行・タブを含む）。券面QRのテキストには現れない */
const CONTROL_CHARACTERS = /[\u0000-\u001F\u007F]/;

/**
 * 読み取った文字列が、券面QRのセグメントとして妥当かどうかを判定する。
 *
 * 券面のQRは横一列に密接して並んでいるため、読み取り時に隣のQRが視野へ入り込む。
 * デコーダが複数のQRの位置検出パターンを誤って組み合わせると、**実在しないQRを
 * 「検出」し、誤り訂正をすり抜けた無意味な文字列を返すことがある**（実機で確認）。
 * これをそのまま読み取り済みへ積むと、パースが黙って失敗する。
 *
 * 券面QRの形式に踏み込みすぎると、未検証の車種（輸入車・旧車など）を誤って弾く恐れが
 * あるため、確実に言えることだけを見る。制御文字を含まないことに加えて、
 * 次のいずれかに当てはまれば受け付ける。
 *
 * - 項目の区切り文字（`/`）を含む（ブロック形式のQR）
 * - 日本語を含む（所有者の住所・氏名だけが入った単独QR）
 * - 数字だけで構成される（型式指定番号だけが入った単独QR）
 *
 * @remarks
 * 当初は「`/` を含むこと」だけを条件にしていたが、返納証明書の実機サンプルに
 * **区切り文字を持たない単独QR**（住所 / 型式指定番号）が含まれており、
 * それらを誤って退けていた。これらはパースには使わないが、利用者が券面のQRを
 * 順に読んでいるときに「車検証のQRではない」と表示されるのは正しくない。
 *
 * @param text デコード済みのQRテキスト
 * @returns 券面QRのセグメントとして妥当なら `true`
 */
export function isShakenQrSegment(text: string): boolean {
  const trimmed = text.trim();

  if (trimmed.length === 0) return false;
  if (CONTROL_CHARACTERS.test(trimmed)) return false;

  return (
    trimmed.includes(FIELD_SEPARATOR) ||
    JAPANESE_PATTERN.test(trimmed) ||
    DIGITS_ONLY_PATTERN.test(trimmed)
  );
}

/** {@link parseElectronicShaken} の任意設定 */
export interface ParseOptions {
  /**
   * 利用者が読み取り前に申告した、手元の書類の種類。
   *
   * 渡すと登録状態が確定し、申告と食い違う場合は警告または
   * `INCOMPLETE_SCAN` の失敗を返す（{@link reconcileWithDeclaration} を参照）。
   * 省略すると、抹消の証拠が無い券面の登録状態は `unknown` のままになる。
   */
  readonly declaredDocument?: DocumentKind;
}

/**
 * 電子車検証の券面QRコードのテキストをパースして {@link ElectronicShakenData} を返す。
 *
 * 例外は投げず、失敗時も {@link ParseResult} の失敗系で返す（CLAUDE.md 設計原則 3）。
 * ブラウザAPI・DOMには一切依存しないため、Web／React Native／Node のいずれからも呼べる。
 *
 * **読み取り順は問わない。** 軽自動車はブロック番号で識別し、登録車は全順列を試して
 * 解決する（{@link resolveRegisteredData} を参照）。ただし登録車で並びを一意に
 * 決められない場合は `AMBIGUOUS_ORDER` を返し、QRの枚数が多すぎて総当たりを
 * 諦めた場合は `ORDER_NOT_VERIFIED` の警告を付けて返すため、券面の並び順で
 * 渡せる場合はその方が確実。
 *
 * @param input デコード済みのQRテキスト。文字列単体、または券面の複数QRを並べた配列。
 * @param options 利用者の申告など、判定を補う任意の情報。
 */
export function parseElectronicShaken(
  input: string | readonly string[],
  options?: ParseOptions,
): ParseResult<ElectronicShakenData> {
  const segments = normalizeQrSegments(input);

  if (segments.length === 0) {
    return failure('EMPTY_INPUT', 'QRコードのテキストが空です。読み取り直してください。');
  }

  // 軽自動車のブロック（`K` + ブロック番号）が1つでもあれば軽自動車とみなす。
  // 先頭QRだけを見ると、読み取り順が入れ替わったときに判定を誤る
  const keiBlocks = collectKeiBlocks(segments);
  const isKeiVehicle = keiBlocks.size > 0;
  const vehicleCategory: VehicleCategory = isKeiVehicle ? 'light' : 'registered';

  // 解決の方法が車両区分で異なる。軽自動車はQR1つがブロック1つなので、ブロック番号で
  // 選べば順序に依存しない。登録車はブロックがQRをまたいで割れるため総当たりが要る
  const resolved = isKeiVehicle
    ? resolveKeiData(keiBlocks)
    : resolveRegisteredData(segments);

  if (!resolved.success) {
    return resolved;
  }

  // 券面から言えることと、利用者の申告を突き合わせて登録状態を確定させる
  const reconciled = reconcileWithDeclaration(
    options?.declaredDocument,
    vehicleCategory,
    resolved.data.registrationStatus,
  );
  if (!reconciled.success) {
    return failure(reconciled.error.code, reconciled.error.message);
  }
  const { registrationStatus } = reconciled.data;

  // 警告の出どころは2つある。**解決の段階**（並び順を検証できなかった）と
  // **申告との突き合わせ**（書類の取り違え）で、どちらか一方しか見ないと
  // もう片方が黙って消える
  const warnings = [...(resolved.warnings ?? []), ...reconciled.data.warnings];

  // 登録状態は申告との突き合わせで変わりうるので、確定した値で作り直して検証し直す
  const validated = validateElectronicShakenData({ ...resolved.data, registrationStatus });

  if (!validated.success || warnings.length === 0) {
    return validated;
  }

  return { success: true, data: validated.data, warnings };
}

/**
 * 任意の値が {@link ElectronicShakenData} として妥当かを Zod で検証する。
 *
 * パース結果の最終チェックのほか、永続化した車検証データを読み戻すときの
 * 境界チェックにも使う。
 *
 * @param value 検証対象の値
 */
export function validateElectronicShakenData(
  value: unknown,
): ParseResult<ElectronicShakenData> {
  const result = electronicShakenDataSchema.safeParse(value);

  if (!result.success) {
    const issues = result.error.issues.map((issue) => {
      const path = issue.path.map((key) => String(key)).join('.');
      return path.length > 0 ? `${path}: ${issue.message}` : issue.message;
    });
    return failure('INVALID_FIELD', '車検証データの形式が不正です。', issues);
  }

  return success(result.data);
}
