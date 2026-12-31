import { useCallback, useEffect, useRef, useState } from 'react';
import { fromState, planMove, type Route } from './route';

// useRoute は行き先を持ち、戻るジェスチャーに応える。
//
// 「今日」を土台にして、そこから移った先を履歴に積む。戻ると1段上へ帰り、
// 今日で戻ればアプリを抜ける。積まずに状態だけで切り替えると、設定を開いた
// あとの戻るでアプリが閉じる。どう積むかは planMove（route.ts）が決め、
// ここは実行するだけ。
export function useRoute() {
  const [route, setRoute] = useState<Route>('today');
  // 履歴の上でいまいる行き先。go は setRoute の更新関数の中で決めない。
  // 更新関数は描画のときに遅れて走るので、戻り着いたあとに古い行き先から
  // もう一度戻り、アプリの前のページへ出ることがある。
  const at = useRef<Route>('today');
  // 戻っている途中なら、戻ったあとに置き換える行き先を持つ。history.go は
  // 非同期で、着いたことは popstate でしか分からない。
  const goingBack = useRef<{ then?: Route } | null>(null);

  const show = useCallback((next: Route) => {
    at.current = next;
    setRoute(next);
  }, []);

  useEffect(() => {
    const onPop = (e: PopStateEvent) => {
      const then = goingBack.current?.then;
      goingBack.current = null;
      if (then) {
        history.replaceState({ route: then }, '');
        show(then);
        return;
      }
      show(fromState(e.state));
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [show]);

  const go = useCallback(
    (next: Route) => {
      const move = planMove(at.current, next);
      switch (move.kind) {
        case 'stay':
          return;
        case 'push':
          history.pushState({ route: next }, '');
          show(next);
          return;
        case 'replace':
          history.replaceState({ route: next }, '');
          show(next);
          return;
        case 'back':
          // 着くまでにもう一度戻ると、段数が重なってアプリの外へ出る。
          if (goingBack.current) return;
          goingBack.current = { then: move.then };
          history.go(-move.steps); // popstate が来たときに切り替わる
          return;
      }
    },
    [show],
  );

  return { route, go };
}
