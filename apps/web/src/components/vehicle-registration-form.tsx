"use client";

/**
 * 車両登録フォームの自動補完デモ。
 *
 * このアプリは `@syaken/shaken-parser` の**流用先アプリの参考実装**という位置づけで、
 * ライブラリ側は「QRの読み取り・パース」までを担い、フォーム・入力補完・DB連携は
 * 呼び出し側アプリの責務とする（CLAUDE.md 設計原則 1）。
 * ここでは、パース結果をそのままフォームへ流し込むと何がどこまで埋まるのかを示す。
 *
 * 入力内容はサーバーへ送らない。「登録」を押しても、送信されるはずのデータを
 * 画面に表示するだけで、ネットワークアクセスは一切行わない（CLAUDE.md 設計原則 2）。
 */

import { useState } from "react";
import { ClipboardCopy, ScanLine, Send, SquarePen } from "lucide-react";
import { toast } from "sonner";

import type { ElectronicShakenData } from "@syaken/shaken-parser";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/* -------------------------------------------------------------------------- */
/*  項目の定義                                                                */
/* -------------------------------------------------------------------------- */

/** 券面QRから読み取れる項目のキー */
type QrFieldKey = Exclude<keyof ElectronicShakenData, "rawSegments">;

interface FieldDefinition {
  /** 画面に出す日本語の項目名 */
  readonly label: string;
  /** 入力欄の下に添える補足 */
  readonly hint?: string;
  readonly type?: "text" | "date";
  readonly placeholder?: string;
  readonly required?: boolean;
}

/**
 * 券面QRから自動入力される項目。
 *
 * `Record<QrFieldKey, …>` を要求しているので、パーサ側の項目が増減すると
 * このファイルが型エラーになって気付ける。表示順はこの定義順。
 */
const QR_FIELDS: Record<QrFieldKey, FieldDefinition> = {
  plateNumber: {
    label: "自動車登録番号",
    hint: "「運輸支局名 分類番号 ひらがな 一連指定番号」に正規化済み",
  },
  chassisNumber: { label: "車台番号" },
  model: { label: "型式", hint: "排出ガス規制識別記号を含む" },
  engineModel: { label: "原動機の型式" },
  firstRegistrationYearMonth: {
    label: "初度登録年月",
    hint: "券面の西暦下2桁を ISO 8601（YYYY-MM）に変換済み",
  },
  typeSpecificationNumber: {
    label: "型式指定番号",
    hint: "券面QRの9桁コードの先頭5桁",
  },
  classificationNumber: {
    label: "類別区分番号",
    hint: "券面QRの9桁コードの後半4桁",
  },
};

const QR_FIELD_KEYS = Object.keys(QR_FIELDS) as readonly QrFieldKey[];

/**
 * 券面QRに含まれないため、手入力で補う項目。
 *
 * 有効期間の満了する日・所有者・使用者は券面QRからは取得できず、
 * ICタグまたは「自動車検査証記録事項」を参照する必要がある。
 */
const MANUAL_FIELD_KEYS = [
  "inspectionValidUntil",
  "ownerName",
  "userName",
  "useBaseLocation",
  "note",
] as const;

type ManualFieldKey = (typeof MANUAL_FIELD_KEYS)[number];

const MANUAL_FIELDS: Record<ManualFieldKey, FieldDefinition> = {
  inspectionValidUntil: {
    label: "有効期間の満了する日",
    hint: "券面QRに含まれないため、車検証の記載から入力する",
    type: "date",
    required: true,
  },
  ownerName: {
    label: "所有者の氏名又は名称",
    hint: "券面QRに含まれない",
    placeholder: "例: 株式会社◯◯",
    required: true,
  },
  userName: {
    label: "使用者の氏名又は名称",
    hint: "所有者と同じ場合は空欄のままでよい",
    placeholder: "例: 山田 太郎",
  },
  useBaseLocation: {
    label: "使用の本拠の位置",
    placeholder: "例: 沖縄県◯◯市…",
  },
  note: {
    label: "備考",
    placeholder: "任意",
  },
};

/* -------------------------------------------------------------------------- */
/*  送信データ                                                                */
/* -------------------------------------------------------------------------- */

/**
 * 「登録」で組み立てる送信データ。
 *
 * 生のQRテキスト（`rawSegments`）は**含めない**。個人情報を含むうえ、
 * 車両登録に必要な項目はパース済みの値で足りる（CLAUDE.md 設計原則 2）。
 * 実際に送信する項目は、流用先アプリの業務要件に合わせて絞り込むこと。
 */
interface VehicleRegistrationPayload {
  readonly vehicle: Record<QrFieldKey, string>;
  readonly registration: Record<ManualFieldKey, string>;
  readonly meta: {
    /** QRから自動入力され、そのまま使われた項目 */
    readonly autofilledFields: readonly string[];
    /** 自動入力されたが、利用者が手で直した項目 */
    readonly correctedFields: readonly string[];
    /** はじめから手入力した項目 */
    readonly manualFields: readonly string[];
  };
}

interface VehicleRegistrationFormProps {
  /** パース結果。フォームの初期値になる */
  readonly data: ElectronicShakenData;
}

function toQrValues(data: ElectronicShakenData): Record<QrFieldKey, string> {
  return {
    plateNumber: data.plateNumber,
    chassisNumber: data.chassisNumber,
    model: data.model,
    engineModel: data.engineModel,
    firstRegistrationYearMonth: data.firstRegistrationYearMonth,
    typeSpecificationNumber: data.typeSpecificationNumber,
    classificationNumber: data.classificationNumber,
  };
}

const EMPTY_MANUAL_VALUES: Record<ManualFieldKey, string> = {
  inspectionValidUntil: "",
  ownerName: "",
  userName: "",
  useBaseLocation: "",
  note: "",
};

export function VehicleRegistrationForm({ data }: VehicleRegistrationFormProps) {
  const initialQrValues = toQrValues(data);

  const [qrValues, setQrValues] =
    useState<Record<QrFieldKey, string>>(initialQrValues);
  const [manualValues, setManualValues] =
    useState<Record<ManualFieldKey, string>>(EMPTY_MANUAL_VALUES);
  const [payload, setPayload] = useState<VehicleRegistrationPayload | null>(null);

  const correctedKeys = QR_FIELD_KEYS.filter(
    (key) => qrValues[key] !== initialQrValues[key],
  );

  const filledManualKeys = MANUAL_FIELD_KEYS.filter(
    (key) => manualValues[key].trim() !== "",
  );

  const missingRequiredLabels = [
    ...QR_FIELD_KEYS.filter((key) => qrValues[key].trim() === "").map(
      (key) => QR_FIELDS[key].label,
    ),
    ...MANUAL_FIELD_KEYS.filter(
      (key) =>
        MANUAL_FIELDS[key].required === true && manualValues[key].trim() === "",
    ).map((key) => MANUAL_FIELDS[key].label),
  ];

  const handleSubmit = () => {
    if (missingRequiredLabels.length > 0) {
      toast.warning("未入力の項目があります", {
        description: missingRequiredLabels.join(" / "),
      });
      return;
    }

    setPayload({
      vehicle: { ...qrValues },
      registration: { ...manualValues },
      meta: {
        autofilledFields: QR_FIELD_KEYS.filter(
          (key) => !correctedKeys.includes(key),
        ),
        correctedFields: correctedKeys,
        manualFields: filledManualKeys,
      },
    });
  };

  const handleCopy = async () => {
    if (payload === null) return;

    try {
      await navigator.clipboard.writeText(JSON.stringify(payload, null, 2));
      toast.success("送信データをコピーしました");
    } catch {
      // クリップボードは権限やセキュアコンテキストの制約で失敗しうる
      toast.error("コピーできませんでした", {
        description: "表示されている内容を手動で選択してコピーしてください。",
      });
    }
  };

  return (
    <section className="flex flex-col gap-5">
      <div className="flex flex-col gap-1">
        <h2 className="text-sm font-medium">車両登録フォーム（自動補完デモ）</h2>
        <p className="text-xs text-muted-foreground">
          券面QRから <strong>{QR_FIELD_KEYS.length}項目</strong>{" "}
          を自動入力しました。QRに含まれない項目は手入力で補ってください。
          入力内容は端末外へ送信されません。
        </p>
      </div>

      {/* QRから自動入力された項目 */}
      <fieldset className="flex flex-col gap-4 rounded-lg border border-border p-4">
        <legend className="flex items-center gap-2 px-1 text-xs font-medium">
          <Badge>
            <ScanLine data-icon="inline-start" aria-hidden />
            QRから自動入力
          </Badge>
        </legend>

        {QR_FIELD_KEYS.map((key) => {
          const field = QR_FIELDS[key];
          const isCorrected = qrValues[key] !== initialQrValues[key];

          return (
            <div key={key} className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor={`vehicle-${key}`}>{field.label}</Label>
                {isCorrected && (
                  <Badge variant="outline" className="text-muted-foreground">
                    手修正
                  </Badge>
                )}
              </div>
              <Input
                id={`vehicle-${key}`}
                value={qrValues[key]}
                onChange={(event) =>
                  setQrValues((prev) => ({ ...prev, [key]: event.target.value }))
                }
                className="font-mono"
                spellCheck={false}
              />
              {field.hint !== undefined && (
                <p className="text-xs text-muted-foreground">{field.hint}</p>
              )}
            </div>
          );
        })}

        {correctedKeys.length > 0 && (
          <div>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setQrValues(initialQrValues)}
            >
              QRの読み取り値に戻す
            </Button>
          </div>
        )}
      </fieldset>

      {/* 券面QRに含まれず、手入力が必要な項目 */}
      <fieldset className="flex flex-col gap-4 rounded-lg border border-dashed border-border p-4">
        <legend className="flex items-center gap-2 px-1 text-xs font-medium">
          <Badge variant="outline">
            <SquarePen data-icon="inline-start" aria-hidden />
            手入力が必要
          </Badge>
        </legend>

        {MANUAL_FIELD_KEYS.map((key) => {
          const field = MANUAL_FIELDS[key];

          return (
            <div key={key} className="flex flex-col gap-1.5">
              <Label htmlFor={`registration-${key}`}>
                {field.label}
                {field.required === true && (
                  <span className="text-destructive" aria-label="必須">
                    *
                  </span>
                )}
              </Label>
              <Input
                id={`registration-${key}`}
                type={field.type ?? "text"}
                value={manualValues[key]}
                placeholder={field.placeholder}
                onChange={(event) =>
                  setManualValues((prev) => ({
                    ...prev,
                    [key]: event.target.value,
                  }))
                }
              />
              {field.hint !== undefined && (
                <p className="text-xs text-muted-foreground">{field.hint}</p>
              )}
            </div>
          );
        })}
      </fieldset>

      <div className="flex flex-col gap-2">
        <Button size="lg" onClick={handleSubmit}>
          <Send aria-hidden />
          この内容で車両登録（デモ）
        </Button>
        <p className="text-xs text-muted-foreground">
          デモのため実際の登録は行いません。押すと、送信されるデータの形（JSON）を表示します。
        </p>
      </div>

      <Dialog
        open={payload !== null}
        onOpenChange={(open) => {
          if (!open) setPayload(null);
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>送信データ（デモ）</DialogTitle>
            <DialogDescription>
              実際の車両登録では、この形のデータをサーバーへ送ります。
              このデモでは送信せず、画面に表示するだけです。
              生のQRテキストは個人情報を含むため含めていません。
            </DialogDescription>
          </DialogHeader>

          <pre className="max-h-72 overflow-auto rounded-lg border border-border bg-muted/50 p-3 font-mono text-xs">
            {payload === null ? "" : JSON.stringify(payload, null, 2)}
          </pre>

          <DialogFooter>
            <Button variant="outline" onClick={() => setPayload(null)}>
              閉じる
            </Button>
            <Button onClick={() => void handleCopy()}>
              <ClipboardCopy aria-hidden />
              JSONをコピー
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
