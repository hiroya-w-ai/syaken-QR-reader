"use client";

/**
 * 電子車検証リーダーの読み取り画面。
 *
 * このアプリの役割は **QR情報の取得から引き渡しまで**に限る。
 * 車両登録フォームの構築・DB連携・業務ロジックは、引き渡し先の業務システムの責務とする
 * （CLAUDE.md 設計原則 1）。複数の業務システムから使い回せるようにするため、
 * 引き渡しの実装は `lib/handoff.ts` の1箇所に隔離してある。
 *
 * QRのデコードとパースはすべてブラウザ内で完結させる（CLAUDE.md 設計原則 2）。
 * このページは Server Action / API Route を一切呼ばず、`@syaken/shaken-parser` を
 * クライアント側で直接実行する。カメラ映像も端末外へ出さない。
 */

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowUpDown,
  Camera,
  ChevronDown,
  ChevronUp,
  CircleCheck,
  FileText,
  ImageUp,
  Link2,
  Loader2,
  RotateCcw,
  ScanLine,
  ShieldCheck,
  TriangleAlert,
  X,
} from "lucide-react";

import {
  isShakenQrSegment,
  parseElectronicShaken,
  type DocumentKind,
  type ElectronicShakenData,
  type ParseErrorCode,
  type ParseResult,
} from "@syaken/shaken-parser";
import { DocumentKindSelect } from "@/components/document-kind-select";
import { QrCamera, type ScanOutcome } from "@/components/qr-camera";
import { ScanResultPanel } from "@/components/scan-result-panel";
import { Button } from "@/components/ui/button";
import {
  decodeQrFromImageFile,
  type ImageScanDiagnostics,
} from "@/lib/decode-image-file";
import { useEmbedHandoff } from "@/lib/embed";
import type { HandoffSource } from "@syaken/handoff-contract";

/**
 * 動作確認用のダミーサンプル。券面QRの4パターンを一通り確認できる。
 * いずれも実機サンプルの構造をそのまま写し、車両を特定できる値だけを
 * ダミーへ差し替えたもの（CLAUDE.md 設計原則 2・3）。
 */
const SAMPLES: ReadonlyArray<{
  label: string;
  declaredDocument: DocumentKind;
  segments: string[];
}> = [
  {
    label: "登録車",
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
    label: "軽自動車",
    declaredDocument: "inspection-certificate",
    segments: [
      "K/32/-  /203160006/999999/2409/3BD-S700V/0047/-/-/0044/28/077/-/-/-/-   /-    /01/999",
      "K/22/沖縄　　４８０わ３４５６/1/S700V-0000004/KF/1",
    ],
  },
  {
    // 登録識別情報等通知書。登録情報ブロックが先頭に来て、ヘッダ `1` のブロックが加わる
    label: "登録車・通知書",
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
  {
    // 自動車検査証返納証明書。ブロックが5つ + 単独QRが2つで、通常の車検証と構成が異なる
    label: "軽自動車・返納証明書",
    declaredDocument: "return-certificate",
    segments: [
      "K/81/沖縄　　５８０た５６７８/L650S-0000005/K0000TF0000000",
      "K/71/軽自動車/乗用/自家用/001/4/-/-/-/1000/-/151/122000/km",
      "沖縄県那覇市泉崎１丁目１−１",
      "K/51/テスト　株式会社",
      "K/32/-  /127430008/270220/0804/DBA-L650S/0050/-/-/0028/10/096/-/-/-/-   /-    /01/999",
      "K/22/沖縄　　５８０た５６７８/1/L650S-0000005/EF/4",
      "127430008",
    ],
  },
];

/**
 * 「壊れている」のではなく、利用者の操作で解消できる失敗。
 *
 * これらは読み取りを中断させず、何をすればよいかを画面に出す。
 * それ以外の失敗（券面QRとして解釈できない・値が不正）とは扱いを分ける。
 */
const ACTIONABLE_ERROR_CODES: readonly ParseErrorCode[] = [
  // 抹消済みの書類と申告されたが、抹消を示すQRをまだ読んでいない
  "INCOMPLETE_SCAN",
  // 登録車で、QRの並び順が一意に決まらなかった
  "AMBIGUOUS_ORDER",
];

/** 写真からの読み取り結果を画面に伝えるメッセージ */
interface ImageScanMessage {
  tone: "info" | "error";
  text: string;
}

const IMAGE_LOADER_LABELS: Record<ImageScanDiagnostics["loader"], string> = {
  "image-bitmap": "createImageBitmap",
  "img-element": "img要素（フォールバック）",
};

const IMAGE_DECODER_LABELS: Record<ImageScanDiagnostics["decoderKind"], string> = {
  "barcode-detector": "ネイティブ（BarcodeDetector）",
  zxing: "ZXing（JavaScript）",
};

/**
 * 写真からの読み取りの診断情報。
 *
 * 読めないときに「画像が描けていない」のか「画像は描けているがQRが見つからない」のかを
 * 切り分けるために出す。輝度が真っ白（min も max も 255 付近）なら前者。
 * **QRの内容は含めない**（CLAUDE.md 設計原則 2）。
 */
function ImageDiagnosticsPanel({
  diagnostics,
}: {
  diagnostics: ImageScanDiagnostics;
}) {
  const { luminance } = diagnostics;
  // 画像が描けていれば、券面の白と QR の黒で輝度の幅が出る
  const looksBlank = luminance.max - luminance.min < 16;

  return (
    <details className="rounded-lg border border-border p-2 text-xs">
      <summary className="cursor-pointer text-muted-foreground">
        写真の読み取り診断情報
      </summary>
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 font-mono">
        <dt className="text-muted-foreground">認識エンジン</dt>
        <dd>{IMAGE_DECODER_LABELS[diagnostics.decoderKind]}</dd>

        <dt className="text-muted-foreground">画像の読み込み</dt>
        <dd>{IMAGE_LOADER_LABELS[diagnostics.loader]}</dd>

        <dt className="text-muted-foreground">元画像</dt>
        <dd>
          {diagnostics.sourceWidth}×{diagnostics.sourceHeight}
        </dd>

        <dt className="text-muted-foreground">試行</dt>
        <dd>
          <ul>
            {diagnostics.attempts.map((attempt) => (
              <li key={attempt.divisor}>
                1/{attempt.divisor}（{attempt.width}×{attempt.height}）→{" "}
                {attempt.found > 0 ? `${attempt.found}件` : "検出なし"}
              </li>
            ))}
          </ul>
        </dd>

        <dt className="text-muted-foreground">画像の輝度</dt>
        <dd>
          min {luminance.min} / max {luminance.max} / 平均 {luminance.mean}
        </dd>

        <dt className="text-muted-foreground">所要時間</dt>
        <dd>{diagnostics.elapsedMs} ms</dd>
      </dl>

      {looksBlank && (
        <p className="mt-2 text-destructive">
          画像がほぼ一様です。写真を canvas
          へ描けていない可能性があります（QRの写り方ではなく、読み込み処理の問題）。
        </p>
      )}
    </details>
  );
}

export default function Home() {
  const [segments, setSegments] = useState<readonly string[]>([]);
  const [manualText, setManualText] = useState("");
  /**
   * 読み取る書類の種類。利用者が読み取り前に選ぶ。
   *
   * 券面QRから判定できるのは「抹消**である**」ことだけで、抹消でないことは
   * 何枚読んでも証明できない。登録状態を確定させるにはこの申告が要る。
   */
  const [declaredDocument, setDeclaredDocument] = useState<DocumentKind | null>(
    null,
  );
  const [isScanning, setIsScanning] = useState(false);
  const [result, setResult] = useState<ParseResult<ElectronicShakenData> | null>(
    null,
  );
  const [isDecodingImage, setIsDecodingImage] = useState(false);
  const [imageMessage, setImageMessage] = useState<ImageScanMessage | null>(null);
  const [imageDiagnostics, setImageDiagnostics] =
    useState<ImageScanDiagnostics | null>(null);
  /**
   * どの経路で読み取ったか。引き渡し先での監査・不具合調査に使うため、
   * 読み取りのたびに記録して送信データの `meta.sources` に載せる。
   */
  const [sources, setSources] = useState<readonly HandoffSource[]>([]);

  const addSource = (source: HandoffSource) => {
    setSources((prev) => (prev.includes(source) ? prev : [...prev, source]));
  };

  /**
   * 業務システムへの引き渡し。
   *
   * `<iframe>` に埋め込まれ、親とのハンドシェイクが成立していれば `postMessage` で渡す。
   * 単体で開いている場合は `send` が `undefined` になり、送信データを画面に
   * 表示するだけのデモ動作になる。
   */
  const { isEmbedded, parentOrigin, send } = useEmbedHandoff();

  const fileInputRef = useRef<HTMLInputElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);

  /**
   * パースが通ったら登録フォームまでスクロールする。
   *
   * ライブ読み取りでも「写真から読み込む」でも、成功した瞬間に画面がカメラから
   * フォームへ切り替わる。読み取り済み一覧を挟むため、そのままだと結果が画面外に出る。
   */
  useEffect(() => {
    if (result === null || !result.success) return;
    resultRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [result]);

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
      addSource("camera");

      // 1つ読み取るたびにパースを試し、全項目そろった時点で自動的に読み取りを終える。
      //
      // 選んだ書類が抹消済みのものなら、抹消を示すQRを読むまで成功しない
      // （`INCOMPLETE_SCAN`）。パースに必要な項目は先にそろってしまうため、
      // これが無いと**抹消車をナンバーありとして引き渡してしまう**
      const parsed = parseElectronicShaken(next, {
        declaredDocument: declaredDocument ?? undefined,
      });
      if (parsed.success) {
        setResult(parsed);
        setIsScanning(false);
      } else if (ACTIONABLE_ERROR_CODES.includes(parsed.error.code)) {
        // 「壊れている」のではなく、あと一歩で完了する状態。
        // 読み取りは続けたまま、何をすればよいかを画面に出す
        setResult(parsed);
      }

      return "accepted";
    },
    [segments, declaredDocument],
  );

  /**
   * 撮影した写真・画像ファイルから読み取る。
   *
   * ライブ映像は解像度・ピント・手ぶれの制約が大きく、券面の小さいQR（特に端のもの）は
   * 読み取りに苦労することがある。静止画は端末のカメラアプリと同じ高解像度で撮れるため、
   * ライブで読めないQRの逃げ道になる。
   */
  const handleImageFile = async (file: File) => {
    setIsDecodingImage(true);
    setImageMessage(null);
    setImageDiagnostics(null);

    try {
      const { texts, singleOnly, diagnostics } = await decodeQrFromImageFile(file);
      // 読めなかった原因を実機で切り分けられるようにする。QRの内容は含まない（設計原則 2）
      setImageDiagnostics(diagnostics);
      const valid = texts.filter(isShakenQrSegment);

      if (valid.length === 0) {
        setImageMessage({
          tone: "error",
          text:
            texts.length === 0
              ? "QRコードを検出できませんでした。QRコードが大きく写るように、近づけて撮影してください。"
              : "車検証のQRコードではありませんでした。券面のQRコードを撮影してください。",
        });
        return;
      }

      const added = valid.filter((text) => !segments.includes(text));
      if (added.length === 0) {
        setImageMessage({ tone: "info", text: "すべて読み取り済みのQRコードでした。" });
        return;
      }

      // 写真から読み取ったものは末尾に足す。順序が券面と違ってしまった場合は
      // 一覧の並べ替えで直せる（パーサは券面の並び順を前提にしている）
      const next = [...segments, ...added];
      setSegments(next);
      addSource("photo");
      setImageMessage({
        tone: "info",
        text: singleOnly
          ? `${added.length}件を追加しました。この端末では1枚から1つずつ読み取ります。`
          : `${added.length}件を追加しました。`,
      });

      const parsed = parseElectronicShaken(next, {
        declaredDocument: declaredDocument ?? undefined,
      });
      if (parsed.success) {
        setResult(parsed);
        setIsScanning(false);
      } else if (ACTIONABLE_ERROR_CODES.includes(parsed.error.code)) {
        setResult(parsed);
      }
    } catch (error) {
      setImageMessage({
        tone: "error",
        text: error instanceof Error ? error.message : "画像を読み取れませんでした。",
      });
    } finally {
      setIsDecodingImage(false);
    }
  };

  const startScanning = () => {
    setSegments([]);
    setResult(null);
    setImageMessage(null);
    setImageDiagnostics(null);
    setSources([]);
    setIsScanning(true);
  };

  const removeSegment = (index: number) => {
    setSegments((prev) => prev.filter((_, i) => i !== index));
    setResult(null);
  };

  /** 読み取り順を入れ替える。パーサは券面の並び順を前提にしているため、順序を直せる必要がある */
  const moveSegment = (index: number, delta: number) => {
    const target = index + delta;
    const moved = segments[index];
    const replaced = segments[target];
    if (moved === undefined || replaced === undefined) return;

    const next = [...segments];
    next[index] = replaced;
    next[target] = moved;

    setSegments(next);
    setResult(null);
  };

  const replaceSegments = (next: readonly string[], document?: DocumentKind) => {
    setIsScanning(false);
    setResult(null);
    setImageMessage(null);
    setImageDiagnostics(null);
    // サンプル・手入力から差し替えた場合はカメラ経由ではない
    setSources(["manual"]);
    setSegments(next);
    if (document !== undefined) setDeclaredDocument(document);
  };

  /**
   * 書類を選び直したら、読み取り済みを破棄して最初からにする。
   *
   * 別の書類のQRが混ざったまま判定すると、警告が出るだけで値は通ってしまう。
   */
  const changeDeclaredDocument = (next: DocumentKind) => {
    if (next === declaredDocument) return;

    setDeclaredDocument(next);
    setSegments([]);
    setResult(null);
    setImageMessage(null);
    setImageDiagnostics(null);
    setSources([]);
    setIsScanning(false);
  };

  /** ライブ映像で読めないQRの逃げ道。読み取り中も押せるようにする */
  const photoButton = (
    <Button
      size="lg"
      variant="outline"
      onClick={() => fileInputRef.current?.click()}
      disabled={isDecodingImage || declaredDocument === null}
    >
      {isDecodingImage ? (
        <Loader2 className="animate-spin" aria-hidden />
      ) : (
        <ImageUp aria-hidden />
      )}
      写真から読み込む
    </Button>
  );

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-col gap-8 p-6">
      <header className="flex flex-col gap-2">
        <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight">
          <ScanLine className="size-5" aria-hidden />
          電子車検証リーダー
        </h1>
        <p className="text-sm text-muted-foreground">
          券面のQRコードを読み取り、車両情報を業務システムへ引き渡します。
        </p>
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <ShieldCheck className="size-4 shrink-0" aria-hidden />
          読み取りと解析はすべてこの端末上で行われ、外部へ送信されません。
        </p>

        {/*
          埋め込み時の接続状態。許可リスト（NEXT_PUBLIC_ALLOWED_PARENT_ORIGINS）に
          載っていない相手からは受け付けないため、設定漏れをここで気付けるようにする。
        */}
        {isEmbedded && parentOrigin !== null && (
          <p className="flex items-center gap-2 text-xs text-muted-foreground">
            <Link2 className="size-3.5 shrink-0" aria-hidden />
            送信先: <code className="font-mono">{parentOrigin}</code>
          </p>
        )}
        {isEmbedded && parentOrigin === null && (
          <p className="flex items-center gap-2 text-xs text-destructive">
            <TriangleAlert className="size-3.5 shrink-0" aria-hidden />
            埋め込み元との接続が確立していません。読み取りはできますが、送信できません。
          </p>
        )}
      </header>

      {/*
        実機検証の結果、A4の「自動車検査証記録事項」は一番右のQRまで確実に読める一方、
        電子車検証（A6・厚紙）はQRが小さく光沢もあって読み取れないことが分かった。
        どちらも同じレコードを印字したものなので、読みやすい方を正とする運用にしている。
      */}
      <div className="flex items-start gap-2 rounded-lg border border-border bg-muted/40 p-3">
        <FileText className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
        <div className="flex flex-col gap-1 text-sm">
          <p className="font-medium">
            A4の「自動車検査証記録事項」を読み取ってください
          </p>
          <p className="text-xs text-muted-foreground">
            電子車検証（A6・厚紙）の券面QRは小さく、表面の光沢もあって読み取れないことが
            あります。記録事項は同じ内容がA4に大きく印字されており、確実に読み取れます。
            電子車検証しか手元にない場合も試せますが、読めないことがあります。
          </p>
        </div>
      </div>

      {/*
        読み取る書類の選択。抹消済みかどうかは券面QRだけでは確定できないため、
        読み取りの前提として必要（`DocumentKindSelect` のコメントを参照）。
      */}
      <DocumentKindSelect
        value={declaredDocument}
        onChange={changeDeclaredDocument}
        disabled={isScanning}
      />

      <section className="flex flex-col gap-3">
        {/*
          撮影・画像選択。`capture` を付けると対応端末ではカメラアプリが直接開く。
          画像は端末内で処理し、外部へ送信しない（CLAUDE.md 設計原則 2）。
        */}
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            // 同じ写真を選び直せるように値を空へ戻す
            event.target.value = "";
            if (file !== undefined) void handleImageFile(file);
          }}
        />

        {isScanning ? (
          <>
            <QrCamera onScan={handleScan} scannedCount={segments.length} />
            <div className="flex flex-wrap gap-2">
              <Button size="lg" variant="outline" onClick={() => setIsScanning(false)}>
                読み取りを中止
              </Button>
              {photoButton}
            </div>
            <p className="text-xs text-muted-foreground">
              読み取りにくいQRコードがあれば、そこだけ<strong>写真から読み込む</strong>
              こともできます。写真の方が高解像度で、ピントも安定します。
            </p>
          </>
        ) : (
          <div className="flex flex-wrap gap-2">
            <Button
              size="lg"
              onClick={startScanning}
              disabled={declaredDocument === null}
            >
              <Camera aria-hidden />
              カメラで読み取る
            </Button>
            {photoButton}
            {SAMPLES.map((sample) => (
              <Button
                key={sample.label}
                size="lg"
                variant="outline"
                onClick={() =>
                  replaceSegments(sample.segments, sample.declaredDocument)
                }
              >
                サンプル（{sample.label}）
              </Button>
            ))}
          </div>
        )}

        {imageMessage !== null && (
          <p
            className={
              imageMessage.tone === "error"
                ? "text-sm text-destructive"
                : "text-sm text-muted-foreground"
            }
            aria-live="polite"
          >
            {imageMessage.text}
          </p>
        )}

        {imageDiagnostics !== null && (
          <ImageDiagnosticsPanel diagnostics={imageDiagnostics} />
        )}
      </section>

      {segments.length > 0 && (
        <section className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <h2 className="text-sm font-medium">
              読み取り済みのQRコード（{segments.length}件）
            </h2>
            <p className="text-xs text-muted-foreground">
              並び順は<strong>自動で判別する</strong>ため、読み取った順序は問いません。
              まれに判別できない場合だけ、↑↓ で券面の左から右の順に並べ替えてください。
            </p>
          </div>
          <ol className="divide-y divide-border rounded-lg border border-border">
            {segments.map((segment, index) => (
              <li
                key={segment}
                className="flex items-center gap-1 p-2 pl-3 font-mono text-xs"
              >
                <span className="shrink-0 text-muted-foreground">{index + 1}.</span>
                <span className="min-w-0 flex-1 truncate">{segment}</span>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  onClick={() => moveSegment(index, -1)}
                  disabled={index === 0}
                  aria-label={`${index + 1}件目を上へ`}
                >
                  <ChevronUp aria-hidden />
                </Button>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  onClick={() => moveSegment(index, 1)}
                  disabled={index === segments.length - 1}
                  aria-label={`${index + 1}件目を下へ`}
                >
                  <ChevronDown aria-hidden />
                </Button>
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
            <Button
              onClick={() =>
                setResult(
                  parseElectronicShaken(segments, {
                    declaredDocument: declaredDocument ?? undefined,
                  }),
                )
              }
            >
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
        <div ref={resultRef} className="flex flex-col gap-4 scroll-mt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="flex items-center gap-2 text-sm font-medium text-green-600 dark:text-green-500">
              <CircleCheck className="size-4 shrink-0" aria-hidden />
              読み取りが完了しました
            </p>
            <Button size="sm" variant="ghost" onClick={startScanning}>
              <RotateCcw aria-hidden />
              別の車検証を読み取る
            </Button>
          </div>

          {/*
            引き渡し先（業務システム）が未設定のため、送信データを表示するデモ動作になる。
            組み込む際は `onHandoff` に実装を差し込む（lib/handoff.ts を参照）。
          */}
          <ScanResultPanel
            data={result.data}
            warnings={result.warnings}
            sources={sources}
            onHandoff={send}
          />
        </div>
      )}

      {result !== null && !result.success && (
        <section className="flex flex-col gap-2">
          {/*
            `INCOMPLETE_SCAN` は「壊れている」のではなく「まだ読み終えていない」。
            選んだ書類が抹消済みのものなら、抹消を示すQRを読むまでこの状態が続く。
            読み取りを続ければ解消するため、失敗として突き放さない
          */}
          {result.error.code === "INCOMPLETE_SCAN" ? (
            <>
              <h2 className="flex items-center gap-2 text-sm font-medium">
                <ScanLine className="size-4 shrink-0" aria-hidden />
                まだ読み取れていないQRコードがあります
              </h2>
              <p className="text-sm">{result.error.message}</p>
              <p className="text-xs text-muted-foreground">
                書類の選択が正しいかも確認してください。通常の車検証・記録事項の場合は、
                上の選択を「自動車検査証／自動車検査証記録事項」に変えてください。
              </p>
            </>
          ) : result.error.code === "AMBIGUOUS_ORDER" ? (
            /*
              並び順が一意に決まらなかった。値は取れているが、どれが正しいか
              判断できない状態。誤った値を通すより利用者に並べ替えてもらう
            */
            <>
              <h2 className="flex items-center gap-2 text-sm font-medium">
                <ArrowUpDown className="size-4 shrink-0" aria-hidden />
                QRコードの並び順を確認してください
              </h2>
              <p className="text-sm">{result.error.message}</p>
              <p className="text-xs text-muted-foreground">
                上の一覧の ↑↓ で、券面の左から右の順に並べ替えてから
                「パースする」を押してください。
              </p>
            </>
          ) : (
            <>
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
            </>
          )}
          <p className="text-xs text-muted-foreground">
            エラーコード: <code className="font-mono">{result.error.code}</code>
          </p>
        </section>
      )}

      {/* 埋め込まれているときは、その中でさらに埋め込みデモへ入れても意味がない */}
      {!isEmbedded && (
        <p className="text-xs text-muted-foreground">
          業務システムへの組み込み方は{" "}
          <a href="/embed-demo" className="underline underline-offset-2">
            組み込みデモ（受け取り側）
          </a>{" "}
          で確認できます。
        </p>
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
