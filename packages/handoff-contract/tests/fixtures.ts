import type { DocumentKind } from '@syaken/shaken-parser';

/**
 * 券面QRの4パターンをひととおり含むサンプル。
 *
 * 実機サンプルの構造をそのまま写し、**車両を特定できる値だけをダミーへ差し替えた**もの
 * （CLAUDE.md 設計原則 2・3）。`packages/shaken-parser` のテストフィクスチャと同じ値で、
 * 実在の車台番号・自動車登録番号・所有者情報は含まない。
 */
export interface ContractSample {
  readonly label: string;
  readonly segments: readonly string[];
  readonly declaredDocument: DocumentKind;
}

export const SAMPLES: readonly ContractSample[] = [
  {
    label: '登録車（ナンバーあり）',
    declaredDocument: 'inspection-certificate',
    segments: [
      '2/-   /201860007/999999/2308/6AA',
      '-MXPK11/0074/-   /-   /0041/28/',
      '-  /2/0/K/0001/-    /230704/01',
      '2/沖縄  ５０６れ１２３４',
      '/1/MXPK11-0000001/M15A-1NM/1',
    ],
  },
  {
    label: '軽自動車（ナンバーあり）',
    declaredDocument: 'inspection-certificate',
    segments: [
      'K/32/-  /203160006/999999/2409/3BD-S700V/0047/-/-/0044/28/077/-/-/-/-   /-    /01/999',
      'K/22/沖縄　　４８０わ３４５６/1/S700V-0000004/KF/1',
    ],
  },
  {
    label: '登録車・登録識別情報等通知書（抹消済み）',
    declaredDocument: 'registration-notice',
    segments: [
      '2/姫路　　５０１め９０１２',
      '/1/NHP10-0000006/1NZ-1LM/2',
      '2/-  /170530460/000000/1612/DAA',
      '-NHP10/0069/-   /-   /0041/10/',
      '096/2/0/I/0001/-    /161111/01',
      '1//////',
      '1/姫路　　５０１め９０１２/NHP10-0000006/T0000LN0000000',
    ],
  },
  {
    label: '軽自動車・自動車検査証返納証明書（抹消済み）',
    declaredDocument: 'return-certificate',
    segments: [
      'K/81/沖縄　　５８０た５６７８/L650S-0000005/K0000TF0000000',
      'K/71/軽自動車/乗用/自家用/001/4/-/-/-/1000/-/151/122000/km',
      '沖縄県那覇市泉崎１丁目１−１',
      'K/51/テスト　株式会社',
      'K/32/-  /127430008/270220/0804/DBA-L650S/0050/-/-/0028/10/096/-/-/-/-   /-    /01/999',
      'K/22/沖縄　　５８０た５６７８/1/L650S-0000005/EF/4',
      '127430008',
    ],
  },
];
