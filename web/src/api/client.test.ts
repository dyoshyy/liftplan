import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearToken, isReplaced, setToken } from '../storage/local';
import { refusalWhenReplaced } from '../ui/useReplacedGuard';
import { failureNote, REPLACED_NOTE, send, subscribeToExpiry, Unauthorized, type Request } from './client';

// stored は全部のタブで共有の保存先。別のタブは、ここを直接書き換える。
let stored = '';
let status = 401;
let sent: string[] = [];
let whileSending = () => {};

beforeEach(() => {
  vi.stubGlobal('localStorage', {
    getItem: () => stored || null,
    setItem: (_: string, v: string) => (stored = v),
    removeItem: () => (stored = ''),
  });
  vi.stubGlobal('fetch', async (_: string, init: { headers: { Authorization: string } }) => {
    sent.push(init.headers.Authorization);
    whileSending();
    return new Response(null, { status });
  });
  setToken('A');
  status = 401;
  sent = [];
  whileSending = () => {};
});
afterEach(() => vi.unstubAllGlobals());

const expiries = async (req: Request = { path: '/api/program' }): Promise<number> => {
  const notify = vi.fn();
  const stop = subscribeToExpiry(notify);
  await send(req).catch((e: unknown) => expect(e).toBeInstanceOf(Unauthorized));
  stop();
  return notify.mock.calls.length;
};

describe('send の 401', () => {
  it('送ったトークンがいまのものなら、捨てて1回知らせる', async () => {
    expect(await expiries()).toBe(1);
    expect(stored).toBe('');
  });

  // 消すと、別のタブで入り直したばかりなのにまたログインを求める（#334）。
  it('待つ間に別のタブで入り直されたら、新しいトークンを残して知らせ、送り直さない', async () => {
    whileSending = () => (stored = 'B');
    expect(await expiries()).toBe(1);
    expect(stored).toBe('B');
    expect(sent).toEqual(['Bearer A']);
  });

  it('待つ間にこのタブで入り直していたら、前の 401 では知らせない', async () => {
    whileSending = () => setToken('B');
    expect(await expiries()).toBe(0);
    expect(stored).toBe('B');
  });

  it.each([400, 403, 500, 503])('%i ではトークンを残して知らせない', async (s) => {
    status = s;
    expect(await expiries()).toBe(0);
    expect(stored).toBe('A');
  });
});

// 保存されたトークンで送ると、前の人の画面から別の人のデータを読み書きする。
describe('別のタブがトークンを替えたあと', () => {
  it.each([
    { name: '入り直したあとの読み取り', now: 'B', req: { path: '/api/program' } },
    { name: '入り直したあとの書き込み', now: 'B', req: { path: '/api/program', method: 'PUT', body: {} } },
    { name: 'ログアウトしたあと', now: '', req: { path: '/api/program' } },
  ])('$name は、送らずに知らせる', async ({ now, req }) => {
    stored = now;
    status = 200;
    expect(await expiries(req)).toBe(1);
    expect(sent).toEqual([]);
    expect(stored).toBe(now);
  });

  it('このタブのログアウトで、新しいトークンを消さない', () => {
    stored = 'B';
    clearToken();
    expect(stored).toBe('B');
  });

  it.each([
    { now: 'B', want: true },
    { now: 'A', want: false },
    { now: '', want: false },
  ])('保存が「$now」なら、入り直されたかは $want', ({ now, want }) => {
    stored = now;
    expect(isReplaced()).toBe(want);
  });
});

describe('failureNote', () => {
  it('401 を「つながらない」と言わない', () => {
    expect(failureNote(new Unauthorized(), 'つながらない')).toBe('ログインが切れています');
    expect(failureNote(new TypeError(), 'つながらない')).toBe('つながらない');
  });

  // 新しいログインは有効なので「切れています」は誤り。
  it('別のタブで入り直されたあとは、開き直すよう言う', () => {
    stored = 'B';
    expect(failureNote(new Unauthorized(), 'つながらない')).toBe(REPLACED_NOTE);
  });
});

describe('refusalWhenReplaced', () => {
  // 切れているだけなら断らない。記録は端末に積めて、入り直せば届く。
  it.each([
    { name: 'ログイン中', now: 'A', refused: false },
    { name: '切れたあと', now: '', refused: false },
    { name: '別のタブで入り直されたあと', now: 'B', refused: true },
  ])('$name に保存を断るかは $refused', ({ now, refused }) => {
    stored = now;
    expect(refusalWhenReplaced() !== '').toBe(refused);
  });
});
