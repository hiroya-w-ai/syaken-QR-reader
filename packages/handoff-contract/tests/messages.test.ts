import { describe, expect, it } from 'vitest';

import {
  EMBED_PROTOCOL_VERSION,
  isParentMessage,
  isReaderMessage,
} from '../src/index';

describe('isReaderMessage', () => {
  it.each([
    'shaken-reader:ready',
    'shaken-reader:connected',
    'shaken-reader:result',
  ])('%s を受け付ける', (type) => {
    expect(
      isReaderMessage({ type, protocolVersion: EMBED_PROTOCOL_VERSION, payload: {} }),
    ).toBe(true);
  });

  it('result はペイロードの中身を見ない', () => {
    // 封筒（型と版数）とペイロードの検証は分ける。中身が壊れていても
    // 「リーダー由来ではある」と分かる方が、受け取り側は原因を切り分けやすい。
    // ペイロードの検証は parseHandoffPayload の仕事
    expect(
      isReaderMessage({
        type: 'shaken-reader:result',
        protocolVersion: EMBED_PROTOCOL_VERSION,
        payload: { broken: true },
      }),
    ).toBe(true);
  });

  it.each([
    ['null', null],
    ['undefined', undefined],
    ['文字列', 'shaken-reader:ready'],
    ['配列', []],
    ['type が無い', { protocolVersion: 1 }],
    ['知らない type', { type: 'shaken-reader:unknown', protocolVersion: 1 }],
    ['親向けの type', { type: 'shaken-reader:init', protocolVersion: 1 }],
    ['protocolVersion が無い', { type: 'shaken-reader:ready' }],
    ['protocolVersion が文字列', { type: 'shaken-reader:ready', protocolVersion: '1' }],
  ])('%s は受け付けない', (_label, value) => {
    expect(isReaderMessage(value)).toBe(false);
  });

  it('別オリジンから紛れ込んだ無関係なメッセージを退ける', () => {
    // `window` には拡張機能や他のライブラリのメッセージも届く
    expect(isReaderMessage({ type: 'webpackHotUpdate', data: [] })).toBe(false);
  });
});

describe('isParentMessage', () => {
  it('shaken-reader:init を受け付ける', () => {
    expect(
      isParentMessage({ type: 'shaken-reader:init', protocolVersion: EMBED_PROTOCOL_VERSION }),
    ).toBe(true);
  });

  it.each([
    ['null', null],
    ['子向けの type', { type: 'shaken-reader:ready', protocolVersion: 1 }],
    ['protocolVersion が無い', { type: 'shaken-reader:init' }],
  ])('%s は受け付けない', (_label, value) => {
    expect(isParentMessage(value)).toBe(false);
  });
});
