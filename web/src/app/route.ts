// 画面の行き先。ルーターは入れない。
//
// 行き先は3つで、パラメータもネストも無い。ルーターを足すと、URL の設計と
// 型と再描画の規則が増えるだけで、返ってくるものが無い。
//
// ただし**戻るジェスチャーだけは扱う**。Android では画面端のスワイプが
// 「1つ前へ」の主要な操作で、状態だけで画面を切り替えると、設定を開いた
// あとに戻ろうとしてアプリごと閉じる。PWA では致命的で、記録の途中なら
// なおさら困る。

export type Route = 'today' | 'history' | 'groups' | 'group' | 'settings' | 'forecast' | 'exercises';

export const isRoute = (v: unknown): v is Route =>
  v === 'today' ||
  v === 'history' ||
  v === 'groups' ||
  v === 'group' ||
  v === 'settings' ||
  v === 'forecast' ||
  v === 'exercises';

/** stateFormat は、間の段を省かずに積んだ履歴だという印。積み方を変えたら
 *  上げる。再読み込みしても履歴は残るので、旧版が積んだ段にも出会う。 */
const stateFormat = 2;

/** toState は履歴に積む値を作る。読むのは fromState。 */
export const toState = (route: Route) => ({ route, format: stateFormat });

/** fromState は履歴の値を Route に戻す。
 *  他所が積んだ履歴や壊れた値でも、必ず既定へ倒す。
 *
 *  印の無い段も今日として扱う。旧版は詳細の下に一覧を積まないことがあり、
 *  段数を信じて戻るとアプリの外へ出るか、戻る先が無くてナビが止まる（#336）。 */
export const fromState = (state: unknown): Route => {
  const s = state as { route?: unknown; format?: unknown } | null;
  return s?.format === stateFormat && isRoute(s.route) ? s.route : 'today';
};

/** parentOf は1段上の行き先。種目ページは設定から、グループの詳細は一覧から
 *  開く子。無ければ今日の直下。 */
const parentOf: Partial<Record<Route, Route>> = { exercises: 'settings', group: 'groups' };

/** pathTo は今日から r までに積む段。今日そのものは含まない。 */
const pathTo = (r: Route): Route[] => {
  if (r === 'today') return [];
  const p = parentOf[r];
  return p ? [...pathTo(p), r] : [r];
};

/** Move は行き先を移るときの履歴の扱い。段の並びは下から上の順。 */
export type Move =
  | { kind: 'stay' }
  /** push は段を順に積む。 */
  | { kind: 'push'; stack: Route[] }
  /** replace は今の段を stack の先頭に置き換え、残りを積む。 */
  | { kind: 'replace'; stack: Route[] }
  /** back は steps 段戻る。then があれば、着いた段を replace と同じに扱う。 */
  | { kind: 'back'; steps: number; then?: Route[] };

/**
 * planMove は current から next へ移るときの履歴の扱いを決める。
 *
 * 履歴は「今日 → 画面 → 子の画面」の段そのものにする。戻るジェスチャーが
 * 1段上へ、今日で戻ればアプリを抜ける。今日や上の段へは積まずに戻る（積むと、
 * 戻るを余計に押さないと抜けられない）。
 *
 * 子の画面へ直接移るときも、間の段を省かない。省くと戻る段数が行き先から
 * 決まらなくなり、詳細から「今日」でアプリの前のページへ出る（#336）。
 */
export function planMove(current: Route, next: Route): Move {
  if (current === next) return { kind: 'stay' };

  const from = pathTo(current);
  const to = pathTo(next);
  let shared = 0;
  while (shared < from.length && from[shared] === to[shared]) shared++;

  const up = from.length - shared;
  const stack = to.slice(shared);
  if (up === 0) return { kind: 'push', stack };
  if (stack.length === 0) return { kind: 'back', steps: up };
  // 別の枝。分かれ目の1つ上の段まで戻ってから置き換える。
  return up === 1 ? { kind: 'replace', stack } : { kind: 'back', steps: up - 1, then: stack };
}
