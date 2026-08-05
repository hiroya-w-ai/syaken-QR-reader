import { describe, expect, it } from 'vitest';

import { EMBED_PROTOCOL_VERSION, HANDOFF_SCHEMA_VERSION } from '../src/index';

/**
 * 版数を固定する「地雷」テスト。
 *
 * **これは値が正しいことを確かめるテストではない。**
 * 版を上げる変更をしたときに**必ず赤くする**ことが目的で、
 * 落ちたテストを直すついでにドキュメントの更新を思い出させるための仕掛けである。
 *
 * 2026-08-02 に `HANDOFF_SCHEMA_VERSION` を 2 へ上げた際、`docs/embedding.md` が
 * `1` のまま3か月取り残され、**受け取り側が「抹消車かどうか」を判断できない
 * 手順書**になっていた。同じことを繰り返さないために置いている。
 *
 * **「意味の無いテスト」に見えても消さないこと。** 消すと、版を上げたときに
 * 何も起きなくなる。
 */
describe('版数の固定（変更時にドキュメントの更新を促すための地雷）', () => {
  it('HANDOFF_SCHEMA_VERSION は 2', () => {
    // ここを変えたら、同じ作業の中で次を更新すること。
    //   - docs/embedding.md §4「受け取るデータ」のサンプルJSON
    //   - docs/embedding.md §4 の schemaVersion の履歴表
    //   - docs/embedding.md §5「TypeScript 以外の場合」の1つ目（現在 `2`）
    // 手を入れなくてよいもの:
    //   - docs/handoff-contract.ts（接続先へ配る写し）… docs-snippet.test.ts が
    //     突き合わせているので、忘れれば自動で赤くなる
    //   - apps/web/src/app/embed-demo/page.tsx … 版を直接持たず、契約が返す
    //     UNSUPPORTED_SCHEMA_VERSION で分岐しているだけ
    expect(HANDOFF_SCHEMA_VERSION).toBe(2);
  });

  it('EMBED_PROTOCOL_VERSION は 1', () => {
    // ここを変えたら、同じ作業の中で次を更新すること。
    //   - docs/embedding.md §2「メッセージを受け取る」のサンプルコード
    //   - docs/embedding.md §3「やり取りの流れ」
    expect(EMBED_PROTOCOL_VERSION).toBe(1);
  });

  it('2つの版数は別物として扱う', () => {
    // protocolVersion は「やり取りの手順」、schemaVersion は「ペイロードの構造」。
    // 片方を上げたらもう片方も、という関係にはない
    expect(HANDOFF_SCHEMA_VERSION).not.toBe(EMBED_PROTOCOL_VERSION);
  });
});
