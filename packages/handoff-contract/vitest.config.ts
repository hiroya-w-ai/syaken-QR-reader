import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    /* 引き渡し契約はDOMに依存しない。受け取り側はブラウザとは限らず、
       サーバーサイドで検証されることもある（CLAUDE.md 設計原則 1 と同じ理屈）。
       jsdom を使わない = ブラウザAPIを参照した実装はテストで即座に落ちる。 */
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});
