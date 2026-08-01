/**
 * カメラトラックの拡張機能（ピント・ズーム・ライト）を扱うヘルパー。
 *
 * これらは標準の `MediaTrackCapabilities` / `MediaTrackConstraintSet` に型が無く、
 * 対応状況も端末・ブラウザで大きく異なる（ズームは Android Chrome では使えるが
 * iOS Safari には無い、など）。使えるかどうかを実行時に調べ、使えるものだけ適用する。
 */

/** ズームの可動域。端末が対応していない場合は取得できない */
export interface ZoomRange {
  min: number;
  max: number;
  step: number;
}

/** カメラトラックが対応している拡張機能 */
export interface CameraCapabilities {
  zoom: ZoomRange | null;
  torch: boolean;
  focusModes: readonly string[];
}

/** 標準の型に含まれていない capability。存在しない環境があるのですべて optional */
interface ExtendedCapabilities {
  zoom?: { min?: number; max?: number; step?: number };
  torch?: boolean;
  focusMode?: readonly string[];
}

/** 標準の型に含まれていない制約。`advanced` に入れて渡す */
interface ExtendedConstraintSet {
  zoom?: number;
  torch?: boolean;
  focusMode?: string;
}

interface ExtendedConstraints {
  advanced: readonly ExtendedConstraintSet[];
}

/**
 * トラックに拡張制約を適用する。
 *
 * `advanced` は「対応していれば適用し、できなければ無視する」という指定なので、
 * 非対応の端末で例外にはならない。とはいえ実装差があるため呼び出し側で握りつぶす。
 */
async function applyExtendedConstraint(
  track: MediaStreamTrack,
  constraint: ExtendedConstraintSet,
): Promise<boolean> {
  const applyConstraints = track.applyConstraints.bind(track) as (
    constraints: ExtendedConstraints,
  ) => Promise<void>;

  try {
    await applyConstraints({ advanced: [constraint] });
    return true;
  } catch {
    return false;
  }
}

/**
 * トラックが対応している拡張機能を読み取る。
 *
 * `getCapabilities()` 自体が無い環境（iOS Safari の一部）では、すべて非対応として返す。
 */
export function readCameraCapabilities(track: MediaStreamTrack): CameraCapabilities {
  if (typeof track.getCapabilities !== "function") {
    return { zoom: null, torch: false, focusModes: [] };
  }

  let capabilities: ExtendedCapabilities;
  try {
    capabilities = track.getCapabilities() as ExtendedCapabilities;
  } catch {
    return { zoom: null, torch: false, focusModes: [] };
  }

  const { zoom, torch, focusMode } = capabilities;
  const hasZoomRange =
    zoom !== undefined &&
    typeof zoom.min === "number" &&
    typeof zoom.max === "number" &&
    zoom.max > zoom.min;

  return {
    zoom: hasZoomRange
      ? {
          min: zoom.min as number,
          max: zoom.max as number,
          // step が無い実装があるので、可動域を100分割した値で代用する
          step: typeof zoom.step === "number" && zoom.step > 0
            ? zoom.step
            : ((zoom.max as number) - (zoom.min as number)) / 100,
        }
      : null,
    torch: torch === true,
    focusModes: focusMode ?? [],
  };
}

/**
 * 近距離の被写体にピントが合い続けるようにする。
 *
 * 券面のQRは小さく、カメラを近づけて構えることになる。オートフォーカスが背景に
 * 合ってしまうと、いつまでもデコードできない。連続オートフォーカスを要求し、
 * 対応していれば適用されたモード名を返す。
 */
export async function applyContinuousFocus(
  track: MediaStreamTrack,
  capabilities: CameraCapabilities,
): Promise<string | null> {
  for (const mode of ["continuous", "auto"] as const) {
    if (!capabilities.focusModes.includes(mode)) continue;
    if (await applyExtendedConstraint(track, { focusMode: mode })) return mode;
  }

  return null;
}

/** 光学／デジタルズームを適用する。非対応なら何も起きない */
export async function applyZoom(track: MediaStreamTrack, zoom: number): Promise<void> {
  await applyExtendedConstraint(track, { zoom });
}

/** ライト（トーチ）を切り替える。非対応なら何も起きない */
export async function applyTorch(track: MediaStreamTrack, torch: boolean): Promise<void> {
  await applyExtendedConstraint(track, { torch });
}
