import type { DocumentKind } from "@syaken/shaken-parser";

/**
 * 券面QRのサンプル。
 *
 * 実機サンプルの構造をそのまま写し、**車両を特定できる値だけをダミーへ差し替えた**もの
 * （CLAUDE.md 設計原則 2・3）。`packages/shaken-parser` / `packages/handoff-contract` の
 * テストフィクスチャと同じ値で、実在の車台番号・自動車登録番号・所有者情報は含まない。
 *
 * ここで欲しいのは「パーサの出力を `buildHandoffPayload()` に通せること」なので、
 * 4パターンのうち**登録車とその抹消済み（登録識別情報等通知書）**の2つを取ってある。
 * 前者は `plateNumber` あり・`registrationStatus: "active"`、
 * 後者は `registrationStatus: "deregistered"` になり、契約側の条件付き必須
 * （抹消済みなら `plateNumber` が空でも通る）を跨いだ確認になる。
 */
export interface WebSample {
  readonly label: string;
  readonly segments: readonly string[];
  readonly declaredDocument: DocumentKind;
}

export const SAMPLES: readonly WebSample[] = [
  {
    label: "登録車（ナンバーあり）",
    declaredDocument: "inspection-certificate",
    segments: [
      "2/-   /201860007/999999/2308/6AA",
      "-MXPK11/0074/-   /-   /0041/28/",
      "-  /2/0/K/0001/-    /230704/01",
      "2/沖縄  ５０６れ１２３４",
      "/1/MXPK11-0000001/M15A-1NM/1",
    ],
  },
  {
    label: "登録車・登録識別情報等通知書（抹消済み）",
    declaredDocument: "registration-notice",
    segments: [
      "2/姫路　　５０１め９０１２",
      "/1/NHP10-0000006/1NZ-1LM/2",
      "2/-  /170530460/000000/1612/DAA",
      "-NHP10/0069/-   /-   /0041/10/",
      "096/2/0/I/0001/-    /161111/01",
      "1//////",
      "1/姫路　　５０１め９０１２/NHP10-0000006/T0000LN0000000",
    ],
  },
];
