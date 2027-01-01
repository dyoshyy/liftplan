import { describe, expect, it } from 'vitest';
import { initialSession, keepsScreen, sessionReducer, type SessionState } from './useSessionOrchestrator';

const signedIn: SessionState = {
  hasToken: true,
  load: 'ready',
  online: true,
  expired: false,
  replaced: false,
};

describe('sessionReducer', () => {
  it('トークンを入れたら読み込みから始める', () => {
    const got = sessionReducer(
      { hasToken: false, load: 'ready', online: true, expired: true, replaced: true },
      { type: 'SIGNED_IN' },
    );
    expect(got).toEqual({ hasToken: true, load: 'loading', online: true, expired: false, replaced: false });
  });

  it('残すものが無いときに切れたら、ログイン画面へ移る', () => {
    expect(sessionReducer(signedIn, { type: 'EXPIRED', keep: false, replaced: false })).toEqual({
      ...signedIn,
      hasToken: false,
    });
  });

  it('入力中に切れたら、画面を残して知らせる', () => {
    expect(sessionReducer(signedIn, { type: 'EXPIRED', keep: true, replaced: false })).toEqual({
      ...signedIn,
      expired: true,
    });
  });

  // 裏の同期は切れたあとも 401 を受け続ける。2回目で画面を替えると、
  // シートを閉じた途端にログイン画面へ飛ぶ。
  it.each([
    { name: '画面を残している間', state: { ...signedIn, expired: true } },
    { name: 'ログイン画面に移ったあと', state: { ...signedIn, hasToken: false } },
  ])('$name は、もう一度切れても動かない', ({ state }) => {
    expect(sessionReducer(state, { type: 'EXPIRED', keep: false, replaced: false })).toBe(state);
    expect(sessionReducer(state, { type: 'EXPIRED', keep: true, replaced: false })).toBe(state);
  });

  it('知らせから入り直すと、ログイン画面へ移って知らせは消える', () => {
    const got = sessionReducer({ ...signedIn, expired: true }, { type: 'SIGNED_OUT' });
    expect(got).toEqual({ ...signedIn, hasToken: false });
  });

  // 勝手に再開すると、入ったのが別の人のとき、前の人のデータを持った画面が続く。
  it.each([
    { name: '使っている途中', state: signedIn, keep: false, want: { hasToken: false, expired: false } },
    { name: '入力中', state: signedIn, keep: true, want: { hasToken: true, expired: true } },
    {
      name: '画面を残している間',
      state: { ...signedIn, expired: true },
      keep: false,
      want: { hasToken: true, expired: true },
    },
    {
      name: 'ログイン画面に移ったあと',
      state: { ...signedIn, hasToken: false },
      keep: false,
      want: { hasToken: false, expired: false },
    },
  ])('$name に別のタブで入り直されたら、知らせるだけで再開しない', ({ state, keep, want }) => {
    const got = sessionReducer(state, { type: 'EXPIRED', keep, replaced: true });
    expect(got).toEqual({ ...signedIn, ...want, replaced: true });
    expect(sessionReducer(got, { type: 'EXPIRED', keep, replaced: true })).toBe(got);
    expect(sessionReducer(got, { type: 'SIGNED_OUT' }).replaced).toBe(true);
  });

  it('つながらないだけならトークンは持ったまま', () => {
    expect(sessionReducer(signedIn, { type: 'LOAD_FAILED' })).toEqual({ ...signedIn, load: 'offline' });
  });

  it('トークンを消したら設定へ戻る', () => {
    expect(sessionReducer(signedIn, { type: 'SIGNED_OUT' }).hasToken).toBe(false);
  });

  it.each([
    { type: 'WENT_ONLINE' as const, want: true },
    { type: 'WENT_OFFLINE' as const, want: false },
  ])('$type で online が $want になる', ({ type, want }) => {
    expect(sessionReducer({ ...signedIn, online: !want }, { type }).online).toBe(want);
  });

  // 電波の有無は読み込みの成否と別物。圏外になっただけで
  // 「読めていない」ことにすると、読み終えた画面が消える。
  it('オフラインになっても読み込みの結果は変えない', () => {
    expect(sessionReducer(signedIn, { type: 'WENT_OFFLINE' }).load).toBe('ready');
  });

  it('知らない遷移では同じものを返す（再描画を起こさない）', () => {
    const state = { ...signedIn };
    expect(sessionReducer(state, { type: 'WENT_ONLINE' })).toBe(state);
  });
});

describe('initialSession', () => {
  it('トークンがあれば読み込みから始まる', () => {
    expect(initialSession(true)).toEqual({
      hasToken: true,
      load: 'loading',
      online: true,
      expired: false,
      replaced: false,
    });
  });

  it('トークンが無ければ読みに行かない', () => {
    expect(initialSession(false).load).toBe('ready');
  });
});

describe('keepsScreen', () => {
  it.each([
    { name: '入力中', editing: true, resting: false, hasMenu: true, want: true },
    { name: 'メニューが無くても入力中', editing: true, resting: false, hasMenu: false, want: true },
    { name: '休憩中', editing: false, resting: true, hasMenu: true, want: true },
    // 休憩の状態は端末に残る。開いた直後に切れていたら、空の画面を残しても意味が無い。
    { name: '休憩中だがメニューが無い', editing: false, resting: true, hasMenu: false, want: false },
    { name: '何もしていない', editing: false, resting: false, hasMenu: true, want: false },
  ])('$name なら $want', ({ want, ...s }) => {
    expect(keepsScreen(s)).toBe(want);
  });
});
