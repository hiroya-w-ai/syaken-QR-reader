"use client";

/**
 * 読み取る書類の種類を選ぶ。
 *
 * 券面QRから判定できるのは「抹消**である**」ことだけで、「抹消でない」ことは
 * 何枚読んでも証明できない。そのため登録状態の確定には、手元の書類が何かという
 * 利用者の申告が要る（`@syaken/shaken-parser` の `RegistrationStatus` を参照）。
 *
 * 選択肢は**券面の表題そのもの**にしてある。「乗用車か軽自動車か」「抹消かどうか」を
 * 判断させると誤りうるが、表題を選ぶだけなら紙を見れば決まる。
 * 書類とその意味の対応はパーサ側が持っているため、ここにはフォーマットの知識を書かない
 * （CLAUDE.md 設計原則 1）。
 */

import { Check, FileText } from "lucide-react";

import {
  DOCUMENT_KINDS,
  DOCUMENT_KIND_LABELS,
  type DocumentKind,
} from "@syaken/shaken-parser";
import { cn } from "@/lib/utils";

/** 利用者が書類を見分けるための補足。表題だけでは自信を持てない場合の手掛かり */
const DOCUMENT_KIND_HINTS: Record<DocumentKind, string> = {
  "inspection-certificate": "ナンバーが付いている車両の、通常の車検証",
  "registration-notice": "登録車を抹消したときに交付される書類",
  "return-certificate": "軽自動車を抹消したときに交付される書類",
};

interface DocumentKindSelectProps {
  /** 選択中の書類。未選択なら `null` */
  readonly value: DocumentKind | null;
  readonly onChange: (value: DocumentKind) => void;
  /** 読み取り中は選び直せないようにする */
  readonly disabled?: boolean;
}

export function DocumentKindSelect({
  value,
  onChange,
  disabled = false,
}: DocumentKindSelectProps) {
  return (
    <fieldset className="flex flex-col gap-3" disabled={disabled}>
      <div className="flex flex-col gap-1">
        <legend className="flex items-center gap-2 text-sm font-medium">
          <FileText className="size-4 shrink-0" aria-hidden />
          読み取る書類を選んでください
        </legend>
        <p className="text-xs text-muted-foreground">
          抹消済みかどうかはQRコードだけでは確定できないため、書類の種類が必要です。
          お手元の紙の<strong>表題</strong>と同じものを選んでください。
        </p>
      </div>

      <div className="flex flex-col gap-2">
        {DOCUMENT_KINDS.map((kind) => {
          const selected = value === kind;

          return (
            <label
              key={kind}
              className={cn(
                "flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors",
                "has-[:focus-visible]:border-ring has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50",
                selected
                  ? "border-primary bg-primary/5"
                  : "border-border hover:bg-muted/50",
                disabled && "cursor-not-allowed opacity-60",
              )}
            >
              <input
                type="radio"
                name="document-kind"
                value={kind}
                checked={selected}
                onChange={() => onChange(kind)}
                className="sr-only"
              />
              <span
                className={cn(
                  "mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border",
                  selected ? "border-primary bg-primary text-primary-foreground" : "border-input",
                )}
                aria-hidden
              >
                {selected && <Check className="size-3" />}
              </span>
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="text-sm font-medium">{DOCUMENT_KIND_LABELS[kind]}</span>
                <span className="text-xs text-muted-foreground">
                  {DOCUMENT_KIND_HINTS[kind]}
                </span>
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
