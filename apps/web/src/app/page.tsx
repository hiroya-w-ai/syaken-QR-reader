"use client";

/**
 * 電子車検証リーダーの読み取り画面。
 *
 * QRのデコードとパースはすべてブラウザ内で完結させる（CLAUDE.md 設計原則 2）。
 * このページは Server Action / API Route を一切呼ばず、`@syaken/shaken-parser` を
 * クライアント側で直接実行する。カメラ映像も端末外へ出さない。
 */

import { useCallback, useState } from "react";
import { Camera, ScanLine, ShieldCheck, TriangleAlert, X } from "lucide-react";

import {
  isShakenQrSegment,
  parseElectronicShaken,
  type ElectronicShakenData,
  type ParseResult,
} from "@syaken/shaken-parser";
import { QrCamera, type ScanOutcome } from "@/components/qr-camera";
import { Button } from "@/components/ui/button";

/**
 * 表示する項目とその日本語名。
 *
 * `ElectronicShakenData` から `rawSegments` を除いた全項目を要求しているので、
 * パーサ側で項目が増減すると、このファイルが型エラーになって気付ける。
 */
const FIELD_LABELS: Record<
  Exclude<keyof ElectronicShakenData, "rawSegments">,
  string
> = {
  plateNumber: "自動車登録番号",
  chassisNumber: "車台番号",
  model: "型式",
  engineModel: "原動機の型式",
  firstRegistrationYearMonth: "初度登録年月",
  typeSpecificationNumber: "型式指定番号",
  classificationNumber: "類別区分番号",
};

const FIELD_KEYS = Object.keys(FIELD_LABELS) as Array<keyof typeof FIELD_LABELS>;

/**
 * 動作確認用のダミーサンプル。
 * 実在する車台番号・登録番号は置かないこと（CLAUDE.md 設計原則 2・3）。
 */
const SAMPLES: ReadonlyArray<{ label: string; segments: string[] }> = [
  {
    label: "登録車",
    segments: [
      "2/-   /201860007/999999/2308/6AA",
      "-MXPK11/0074/-   /-   /0041/28/",
      "-  /2/0/K/0001/-    /230704/01",
      "2/沖縄  ５０６れ１２３４",
      "/1/MXPK11-0000001/M15A-1NM/1",
    ],
  },
  {
    label: "軽自動車",
    segments: [
      "K/32/-  /203160006/999999/2409/3BD-S700V/0047/-/-/0044/28/077/-/-/-/-   /-    /01/999",
      "K/22/沖縄　　４８０わ３４５６/1/S700V-0000004/KF/1",
    ],
  },
];

export default function Home() {
  const [segments, setSegments] = useState<readonly string[]>([]);
  const [manualText, setManualText] = useState("");
  const [isScanning, setIsScanning] = useState(false);
  const [result, setResult] = useState<ParseResult<ElectronicShakenData> | null>(
    null,
  );

  const handleScan = useCallback(
    (text: string): ScanOutcome => {
      // 券面のQRは横一列に密接して並んでおり、隣のQRが視野へ入り込むと、
      // デコーダが複数のQRの位置検出パターンを誤って組み合わせて実在しないQRを
      // 「検出」することがある。そのまま積むとパースが黙って失敗するため、
      // 券面QRの形式に合わないものはここで退ける（判定はパーサ側の責務）。
      if (!isShakenQrSegment(text)) return "rejected";

      // 同じQRを読み直しても増えないようにする。
      // 券面の並び順が読み取り順になるため、順序はそのまま保持する。
      // 既読かどうかはカメラ側の表示（色・メッセージ）に反映される。
      if (segments.includes(text)) return "duplicate";

      const next = [...segments, text];
      setSegments(next);

      // 1つ読み取るたびにパースを試し、全項目そろった時点で自動的に読み取りを終える
      const parsed = parseElectronicShaken(next);
      if (parsed.success) {
        setResult(parsed);
        setIsScanning(false);
      }

      return "accepted";
    },
    [segments],
  );

  const startScanning = () => {
    setSegments([]);
    setResult(null);
    setIsScanning(true);
  };

  const removeSegment = (index: number) => {
    setSegments((prev) => prev.filter((_, i) => i !== index));
    setResult(null);
  };

  const replaceSegments = (next: readonly string[]) => {
    setIsScanning(false);
    setResult(null);
    setSegments(next);
  };

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-col gap-8 p-6">
      <header className="flex flex-col gap-2">
        <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight">
          <ScanLine className="size-5" aria-hidden />
          電子車検証リーダー
        </h1>
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <ShieldCheck className="size-4 shrink-0" aria-hidden />
          読み取りと解析はすべてこの端末上で行われ、外部へ送信されません。
        </p>
      </header>

      <section className="flex flex-col gap-3">
        {isScanning ? (
          <>
            <QrCamera onScan={handleScan} scannedCount={segments.length} />
            <div>
              <Button size="lg" variant="outline" onClick={() => setIsScanning(false)}>
                読み取りを中止
              </Button>
            </div>
          </>
        ) : (
          <div className="flex flex-wrap gap-2">
            <Button size="lg" onClick={startScanning}>
              <Camera aria-hidden />
              カメラで読み取る
            </Button>
            {SAMPLES.map((sample) => (
              <Button
                key={sample.label}
                size="lg"
                variant="outline"
                onClick={() => replaceSegments(sample.segments)}
              >
                サンプル（{sample.label}）
              </Button>
            ))}
          </div>
        )}
      </section>

      {segments.length > 0 && (
        <section className="flex flex-col gap-3">
          <h2 className="text-sm font-medium">
            読み取り済みのQRコード（{segments.length}件）
          </h2>
          <ol className="divide-y divide-border rounded-lg border border-border">
            {segments.map((segment, index) => (
              <li
                key={segment}
                className="flex items-center gap-2 p-2 pl-3 font-mono text-xs"
              >
                <span className="shrink-0 text-muted-foreground">{index + 1}.</span>
                <span className="min-w-0 flex-1 truncate">{segment}</span>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  onClick={() => removeSegment(index)}
                  aria-label={`${index + 1}件目を削除`}
                >
                  <X aria-hidden />
                </Button>
              </li>
            ))}
          </ol>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => setResult(parseElectronicShaken(segments))}>
              パースする
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                setSegments([]);
                setResult(null);
              }}
            >
              すべて消す
            </Button>
          </div>
        </section>
      )}

      {result !== null && result.success && (
        <section className="flex flex-col gap-3">
          <h2 className="text-sm font-medium">読み取り結果</h2>
          <dl className="divide-y divide-border rounded-lg border border-border">
            {FIELD_KEYS.map((key) => (
              <div
                key={key}
                className="flex flex-col gap-1 p-3 sm:flex-row sm:items-baseline sm:gap-4"
              >
                <dt className="shrink-0 text-sm text-muted-foreground sm:w-40">
                  {FIELD_LABELS[key]}
                </dt>
                <dd className="font-mono text-sm break-all">{result.data[key]}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      {result !== null && !result.success && (
        <section className="flex flex-col gap-2">
          <h2 className="flex items-center gap-2 text-sm font-medium text-destructive">
            <TriangleAlert className="size-4 shrink-0" aria-hidden />
            読み取りに失敗しました
          </h2>
          <p className="text-sm">{result.error.message}</p>
          {result.error.issues !== undefined && (
            <ul className="list-disc pl-5 text-xs text-muted-foreground">
              {result.error.issues.map((issue) => (
                <li key={issue}>{issue}</li>
              ))}
            </ul>
          )}
          <p className="text-xs text-muted-foreground">
            エラーコード: <code className="font-mono">{result.error.code}</code>
          </p>
        </section>
      )}

      <details className="rounded-lg border border-border p-3">
        <summary className="cursor-pointer text-sm font-medium">
          QRテキストを手入力する（開発用）
        </summary>
        <div className="mt-3 flex flex-col gap-2">
          <label htmlFor="manual-qr-text" className="text-xs text-muted-foreground">
            デコード済みのQRテキストを、券面の並び順で1行に1つ貼り付けてください。
          </label>
          <textarea
            id="manual-qr-text"
            value={manualText}
            onChange={(event) => setManualText(event.target.value)}
            rows={5}
            spellCheck={false}
            className="w-full rounded-lg border border-border bg-background p-3 font-mono text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
          />
          <div>
            <Button
              variant="outline"
              onClick={() =>
                replaceSegments(
                  manualText
                    .split("\n")
                    .map((line) => line.trim())
                    .filter((line) => line.length > 0),
                )
              }
            >
              この内容で読み込む
            </Button>
          </div>
        </div>
      </details>
    </main>
  );
}
