import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { failureNote, send, subscribeToExpiry, Unauthorized } from './client';

// 応答が着いた時点のトークンは after で決める。別のタブは要求の途中で書き換える。
let token = '';
let after = '';
let status = 401;

beforeEach(() => {
  token = 'A';
  after = 'A';
  status = 401;
  vi.stubGlobal('localStorage', {
    getItem: () => token || null,
    setItem: (_: string, v: string) => (token = v),
    removeItem: () => (token = ''),
  });
  vi.stubGlobal('fetch', async () => {
    token = after;
    return new Response(null, { status });
  });
});
afterEach(() => vi.unstubAllGlobals());

const expiries = async (): Promise<number> => {
  const notify = vi.fn();
  const stop = subscribeToExpiry(notify);
  await send({ path: '/api/program' }).catch((e: unknown) => expect(e).toBeInstanceOf(Unauthorized));
  stop();
  return notify.mock.calls.length;
};

describe('send の 401', () => {
  it('送ったトークンがいまのものなら、捨てて1回知らせる', async () => {
    expect(await expiries()).toBe(1);
    expect(token).toBe('');
  });

  // 消すと、別のタブで入り直したばかりなのにまたログインを求める（#334）。
  it('別のタブで入り直していたら、新しいトークンを残して知らせない', async () => {
    after = 'B';
    expect(await expiries()).toBe(0);
    expect(token).toBe('B');
  });

  // 別のタブでログアウトすると、ここは空のトークンで送る。黙ると画面が残る。
  it('トークンが無いまま送っても知らせる', async () => {
    token = '';
    after = '';
    expect(await expiries()).toBe(1);
  });

  it.each([400, 403, 500, 503])('%i ではトークンを残して知らせない', async (s) => {
    status = s;
    expect(await expiries()).toBe(0);
    expect(token).toBe('A');
  });
});

describe('failureNote', () => {
  it('401 を「つながらない」と言わない', () => {
    expect(failureNote(new Unauthorized(), 'つながらない')).toBe('ログインが切れています');
    expect(failureNote(new TypeError(), 'つながらない')).toBe('つながらない');
  });
});
