import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    /* パースロジックはDOMに依存しない（CLAUDE.md 設計原則 1）。
       jsdom を使わない = ブラウザAPIを参照した実装はテストで即座に落ちる。 */
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});
