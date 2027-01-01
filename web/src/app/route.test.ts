import { describe, expect, it } from 'vitest';
import { fromState, isRoute, planMove, toState, type Route } from './route';

describe('fromState', () => {
  it('積んだ行き先を読み戻す', () => {
    expect(fromState(toState('settings'))).toBe('settings');
    expect(fromState(toState('history'))).toBe('history');
  });

  // 他所が積んだ履歴に乗ることがある。壊れた値で画面が真っ白になるより、
  // 「今日」に戻るほうがよい。
  it.each([
    { name: '空', state: null },
    { name: '別物', state: { foo: 1 } },
    { name: '知らない行き先', state: { ...toState('today'), route: 'admin' } },
    { name: '文字列ではない', state: { ...toState('today'), route: 3 } },
    // 旧版が積んだ段。下に一覧があるとは限らない（#336）。
    { name: '印の無い段', state: { route: 'group' } },
  ])('$name なら今日に倒す', ({ state }) => {
    expect(fromState(state)).toBe('today');
  });

  it('forecast も読み戻す', () => {
    expect(fromState(toState('forecast'))).toBe('forecast');
  });

  it('groups も読み戻す', () => {
    expect(fromState(toState('groups'))).toBe('groups');
  });

  it('group も読み戻す', () => {
    expect(fromState(toState('group'))).toBe('group');
  });

  it('exercises も読み戻す', () => {
    expect(fromState(toState('exercises'))).toBe('exercises');
  });
});

describe('isRoute', () => {
  it('知っている行き先だけを通す', () => {
    expect(isRoute('today')).toBe(true);
    expect(isRoute('nope')).toBe(false);
  });

  it('forecast も知っている行き先', () => {
    expect(isRoute('forecast')).toBe(true);
  });

  it('exercises も知っている行き先', () => {
    expect(isRoute('exercises')).toBe(true);
  });
});

// 行き先の移り方。履歴の積み方を決める判断はここにだけ置き、useRoute は
// 実行するだけにする（フックの中で分岐すると DOM を立てないと検査できない）。
//
// 種目ページは設定の子（設定 → 種目 の2段）。以前は種目へも置き換えで移って
// いたので、種目ページで戻るジェスチャーをすると設定ではなく今日に戻った
// （「← 設定」を押す操作と食い違う。#228）。
describe('planMove', () => {
  it.each<{ name: string; from: Route; to: Route; want: ReturnType<typeof planMove> }>([
    { name: '同じ行き先なら何もしない', from: 'settings', to: 'settings', want: { kind: 'stay' } },
    {
      name: '今日から移るときは積む',
      from: 'today',
      to: 'settings',
      want: { kind: 'push', stack: ['settings'] },
    },
    { name: '今日へは戻る（積まない）', from: 'history', to: 'today', want: { kind: 'back', steps: 1 } },
    {
      name: '並びの画面どうしは置き換える',
      from: 'history',
      to: 'settings',
      want: { kind: 'replace', stack: ['settings'] },
    },
    // ここからが #228
    {
      name: '設定から種目へは1段積む',
      from: 'settings',
      to: 'exercises',
      want: { kind: 'push', stack: ['exercises'] },
    },
    { name: '種目から設定へは1段戻る', from: 'exercises', to: 'settings', want: { kind: 'back', steps: 1 } },
    // 1段だけ戻ると設定に着き、もう一度戻らないとアプリを抜けられない
    { name: '種目から今日へは2段戻る', from: 'exercises', to: 'today', want: { kind: 'back', steps: 2 } },
    // 置き換えだけだと「今日 → 設定 → 履歴」と積み残り、履歴で戻ると設定に出る
    {
      name: '種目から履歴へは1段戻ってから置き換える',
      from: 'exercises',
      to: 'history',
      want: { kind: 'back', steps: 1, then: ['history'] },
    },
    // グループの詳細は一覧の子。戻るジェスチャーで一覧へ帰る。
    {
      name: '一覧から詳細へは1段積む',
      from: 'groups',
      to: 'group',
      want: { kind: 'push', stack: ['group'] },
    },
    { name: '詳細から一覧へは1段戻る', from: 'group', to: 'groups', want: { kind: 'back', steps: 1 } },
    { name: '詳細から今日へは2段戻る', from: 'group', to: 'today', want: { kind: 'back', steps: 2 } },
    {
      name: '詳細から履歴へは1段戻ってから置き換える',
      from: 'group',
      to: 'history',
      want: { kind: 'back', steps: 1, then: ['history'] },
    },
    // 招待からは一覧を通らずに詳細が開く。間の段を省くと、詳細から今日へ
    // 2段戻ったときにアプリの外へ出る（#336）。
    {
      name: '今日から詳細へは一覧も積む',
      from: 'today',
      to: 'group',
      want: { kind: 'push', stack: ['groups', 'group'] },
    },
    {
      name: '設定から詳細へは一覧に置き換えてから積む',
      from: 'settings',
      to: 'group',
      want: { kind: 'replace', stack: ['groups', 'group'] },
    },
    {
      name: '種目から詳細へは1段戻り、一覧に置き換えてから積む',
      from: 'exercises',
      to: 'group',
      want: { kind: 'back', steps: 1, then: ['groups', 'group'] },
    },
  ])('$name', ({ from, to, want }) => {
    expect(planMove(from, to)).toEqual(want);
  });
});
