"use client";

/**
 * 読み取り結果の確認と、業務システムへの引き渡し。
 *
 * このアプリの役割は **QRの読み取りから引き渡しまで**に限る。車両登録フォームの構築や
 * DBへの保存は引き渡し先の責務とし、ここでは値を**読み取り専用**で確認して送るだけにする
 * （CLAUDE.md 設計原則 1）。
 *
 * 引き渡しはクライアントサイドで完結し、パースのためにサーバーへ送ることはしない
 * （CLAUDE.md 設計原則 2）。
 */

import { useState } from "react";
import { ClipboardCopy, ScanLine, Send, TriangleAlert } from "lucide-react";
import { toast } from "sonner";

import {
  REGISTRATION_STATUS_LABELS,
  VEHICLE_CATEGORY_LABELS,
  type ElectronicShakenData,
  type ParseWarning,
} from "@syaken/shaken-parser";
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
import type {
  HandoffSource,
  ShakenHandoffPayload,
} from "@syaken/handoff-contract";
import {
  buildHandoffPayload,
  isConfirmed,
  type HandoffTransport,
} from "@/lib/handoff";

/**
 * 一覧に値として並べる項目のキー。
 *
 * 車両区分・登録状態は「車検証の種類」としてバッジで示すため、ここからは外す。
 */
type QrFieldKey = Exclude<
  keyof ElectronicShakenData,
  "vehicleCategory" | "registrationStatus"
>;

interface FieldDefinition {
  /** 画面に出す日本語の項目名 */
  readonly label: string;
  /** 値の下に添える補足 */
  readonly hint?: string;
}

/**
 * 表示する項目とその日本語名。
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

interface ScanResultPanelProps {
  /** パース結果 */
  readonly data: ElectronicShakenData;
  /** パースは通ったが利用者に確認してほしいこと。パーサが返したものをそのまま渡す */
  readonly warnings?: readonly ParseWarning[];
  /** どの経路で読み取ったか。引き渡し先での監査に使う */
  readonly sources: readonly HandoffSource[];
  /**
   * 引き渡しの実装。
   *
   * 省略すると、送信データを画面に表示するだけのデモ動作になる。
   * 業務システムへ組み込む際は、ここに実装を差し込む（{@link HandoffTransport} を参照）。
   */
  readonly onHandoff?: HandoffTransport;
}

export function ScanResultPanel({
  data,
  warnings = [],
  sources,
  onHandoff,
}: ScanResultPanelProps) {
  const [preview, setPreview] = useState<ShakenHandoffPayload | null>(null);

  // 登録状態が確定していないものは引き渡さない。書類を選んで読み取れば必ず確定するため、
  // ここに来るのは手入力など例外的な経路のみ
  const confirmed = isConfirmed(data);

  const handleSubmit = async () => {
    if (!confirmed) return;

    const payload = buildHandoffPayload(data, sources);

    if (onHandoff === undefined) {
      // 引き渡し先が未設定のときは、送られるはずのデータを見せるだけにする
      setPreview(payload);
      return;
    }

    try {
      await onHandoff(payload);
      toast.success("送信しました");
    } catch {
      // 失敗理由に読み取り内容が含まれる可能性があるため、そのままは出さない（設計原則 2）
      toast.error("送信できませんでした", {
        description: "通信状況を確認して、もう一度お試しください。",
      });
    }
  };

  const handleCopy = async () => {
    if (preview === null) return;

    try {
      await navigator.clipboard.writeText(JSON.stringify(preview, null, 2));
      toast.success("送信データをコピーしました");
    } catch {
      // クリップボードは権限やセキュアコンテキストの制約で失敗しうる
      toast.error("コピーできませんでした", {
        description: "表示されている内容を手動で選択してコピーしてください。",
      });
    }
  };

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-medium">読み取り結果</h2>
        <div className="flex flex-wrap items-center gap-1.5">
          {/*
            車検証の種類。車両区分は券面QRの構造から判定したもので、
            登録状態は選択した書類との突き合わせで確定したもの
          */}
          <Badge
            variant={
              data.registrationStatus === "active" ? "secondary" : "destructive"
            }
          >
            {VEHICLE_CATEGORY_LABELS[data.vehicleCategory]} /{" "}
            {REGISTRATION_STATUS_LABELS[data.registrationStatus]}
          </Badge>
          <Badge variant="secondary">
            <ScanLine data-icon="inline-start" aria-hidden />
            QRから読み取り
          </Badge>
        </div>
      </div>

      {/*
        パーサが返した警告。書類の取り違え（DOCUMENT_MISMATCH）と、QRの枚数が多くて
        並び順を検証できなかったこと（ORDER_NOT_VERIFIED）のいずれも入りうる。
        **コードで分岐せず、届いたものをそのまま並べる。** 分岐すると、パーサに
        警告が増えたときに画面へ出ないまま埋もれる（メッセージ自体が説明になっている）
      */}
      {warnings.length > 0 && (
        <div
          className="flex items-start gap-2 rounded-lg border border-destructive/50 bg-destructive/5 p-3"
          role="alert"
        >
          <TriangleAlert
            className="mt-0.5 size-4 shrink-0 text-destructive"
            aria-hidden
          />
          <div className="flex flex-col gap-1">
            <p className="text-sm font-medium text-destructive">
              読み取り結果を確認してください
            </p>
            <ul className="flex list-disc flex-col gap-1 pl-4 text-xs text-muted-foreground">
              {warnings.map((warning) => (
                <li key={warning.message}>{warning.message}</li>
              ))}
            </ul>
            <p className="text-xs text-muted-foreground">
              上の内容はQRコードから読み取ったものです。券面と一致しているか、
              書類の選択が正しいかを確認してください。
            </p>
          </div>
        </div>
      )}

      <dl className="divide-y divide-border rounded-lg border border-border">
        {QR_FIELD_KEYS.map((key) => {
          const field = QR_FIELDS[key];
          const value = data[key];
          // 抹消済みの書類にもナンバーは入っているが（実機サンプルで確認）、
          // 未確認の書類で空になる場合に読み取り漏れと区別が付かなくなるため補足する
          const isMissingPlate =
            key === "plateNumber" &&
            data.registrationStatus === "deregistered" &&
            value.length === 0;

          return (
            <div key={key} className="flex flex-col gap-1 p-3">
              <dt className="text-xs text-muted-foreground">{field.label}</dt>
              <dd className="font-mono text-sm break-all">
                {value.length === 0 ? "—" : value}
              </dd>
              {isMissingPlate ? (
                <p className="text-xs text-muted-foreground">
                  抹消済みのため、この書類には記載がありません
                </p>
              ) : (
                field.hint !== undefined && (
                  <p className="text-xs text-muted-foreground">{field.hint}</p>
                )
              )}
            </div>
          );
        })}
      </dl>

      <div className="flex flex-col gap-2">
        <Button size="lg" onClick={() => void handleSubmit()} disabled={!confirmed}>
          <Send aria-hidden />
          この内容で送信
        </Button>
        {confirmed ? (
          <p className="text-xs text-muted-foreground">
            値の修正はできません。誤りがある場合はQRコードを読み直してください。
            車両登録の入力欄は、送信先の画面で構築されます。
          </p>
        ) : (
          <p className="text-xs text-destructive">
            登録状態が確定していないため送信できません。
            読み取る書類の種類を選んでから読み直してください。
          </p>
        )}
      </div>

      <Dialog
        open={preview !== null}
        onOpenChange={(open) => {
          if (!open) setPreview(null);
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>送信データ（デモ）</DialogTitle>
            <DialogDescription>
              業務システムへは、この形のデータを引き渡します。
              このデモでは送信先が未設定のため、画面に表示するだけです。
              生のQRテキストは個人情報を含むため含めていません。
            </DialogDescription>
          </DialogHeader>

          <pre className="max-h-72 overflow-auto rounded-lg border border-border bg-muted/50 p-3 font-mono text-xs">
            {preview === null ? "" : JSON.stringify(preview, null, 2)}
          </pre>

          <DialogFooter>
            <Button variant="outline" onClick={() => setPreview(null)}>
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
