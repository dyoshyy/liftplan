import { useCallback, useEffect, useReducer, useRef } from 'react';
import { subscribeToExpiry } from '../api/client';
import { getToken, isReplaced, ownToken, setToken, subscribeToSignIn } from '../storage/local';
import { applyTokenIntake, planTokenIntake } from '../features/setup/auth';
import { isEditing } from '../ui/editing';
import { useLiftplan } from './useLiftplan';
import { useOutbox } from './useOutbox';

/** LoadState は読み込みの結果。電波の有無とは別物。 */
export type LoadState = 'loading' | 'ready' | 'offline';

export type SessionState = {
  hasToken: boolean;
  load: LoadState;
  online: boolean;
  /** expired はログインが切れたまま画面を残している間 true。 */
  expired: boolean;
  /** replaced は別のタブでログインし直されたこと。ページを開き直すまで戻らない。 */
  replaced: boolean;
};

export type SessionAction =
  | { type: 'SIGNED_IN' }
  | { type: 'SIGNED_OUT' }
  /** EXPIRED はこのタブのログインが使えなくなったこと。keep なら画面を替えない。 */
  | { type: 'EXPIRED'; keep: boolean; replaced: boolean }
  | { type: 'LOAD_STARTED' }
  | { type: 'LOAD_SUCCEEDED' }
  | { type: 'LOAD_FAILED' }
  | { type: 'WENT_ONLINE' }
  | { type: 'WENT_OFFLINE' };

export const initialSession = (hasToken: boolean): SessionState => ({
  hasToken,
  // トークンが無ければ読みに行かない。読みに行っても 401 が返るだけで、
  // その 401 がトークンを消しにかかる。
  load: hasToken ? 'loading' : 'ready',
  online: true,
  expired: false,
  replaced: false,
});

export function sessionReducer(state: SessionState, action: SessionAction): SessionState {
  switch (action.type) {
    case 'SIGNED_IN':
      return { ...state, hasToken: true, load: 'loading', expired: false, replaced: false };

    case 'SIGNED_OUT':
      return { ...state, hasToken: false, load: 'ready', expired: false };

    // 裏の同期は何度も 401 を受ける。最初の1回だけで決め、あとは動かさない。
    // 残した画面を2回目で替えると、シートを閉じた途端にログイン画面へ飛ぶ。
    case 'EXPIRED': {
      const next = action.replaced && !state.replaced ? { ...state, replaced: true } : state;
      if (!state.hasToken || state.expired) return next;
      return action.keep ? { ...next, expired: true } : { ...next, hasToken: false, load: 'ready' };
    }

    case 'LOAD_STARTED':
      return state.load === 'loading' ? state : { ...state, load: 'loading' };

    case 'LOAD_SUCCEEDED':
      return { ...state, load: 'ready' };

    case 'LOAD_FAILED':
      // つながらないだけならトークンは持ったまま。圏外で開くたびに消えたら、
      // ジムで入力し直すことになる。401 は EXPIRED が先に届いている。
      return { ...state, load: 'offline' };

    // 電波の有無は読み込みの成否を変えない。圏外になっただけで
    // 「読めていない」ことにすると、読み終えた画面が消える。
    case 'WENT_ONLINE':
      return state.online ? state : { ...state, online: true };

    case 'WENT_OFFLINE':
      return state.online ? { ...state, online: false } : state;
  }
}

/** keepsScreen は、ログインが切れたときに今の画面を残すか。
 *
 *  休憩中も残す。切れたことに最初に気づくのは、たいてい記録を送った直後で、
 *  そこでは休憩が始まっている。替えると、次のセットの予定が見えなくなる。
 *  メニューがまだ無ければ、休憩中でも残すものが無い。 */
export const keepsScreen = (s: { editing: boolean; resting: boolean; hasMenu: boolean }): boolean =>
  s.editing || (s.resting && s.hasMenu);

// セッションの調停。読み込み・待ち行列・認証・電波を1箇所で束ねる。
//
// **順序に意味がある。**溜まっているものを先に送りきってから読む。逆に
// すると、送信前の状態で描画してから送ることになり、記録したのに緑が
// 消えて見える。オフラインで記録して復帰したときに必ず踏み、「消えた」と
// 思ってもう一度記録して重複する。
//
// 遷移そのものは session.ts（純粋）にある。ここは順に実行して、
// 結果を dispatch するだけ。
export function useSessionOrchestrator({ resting }: { resting: boolean }) {
  const [state, dispatch] = useReducer(sessionReducer, ownToken() !== '', initialSession);
  const { data, loadAll, loadToday, recordLocally, forgetLocally, applyLocally } = useLiftplan();

  // 捨てた記録の説明に種目名が要る。名前は読み込みで手に入るので、
  // ここで繋ぐ。外から渡す形にすると、名前を持っているのは中なのに
  // 呼び手が用意することになり、循環する。
  const nameOf = useCallback((id: string) => data.names.get(id) ?? id, [data.names]);
  const outbox = useOutbox(nameOf);
  const { flush } = outbox;

  const canKeep = useRef({ resting, hasMenu: false });
  canKeep.current = { resting, hasMenu: data.session !== null };
  const expire = useCallback(
    () =>
      dispatch({
        type: 'EXPIRED',
        keep: keepsScreen({ editing: isEditing(), ...canKeep.current }),
        replaced: isReplaced(),
      }),
    [],
  );
  useEffect(() => subscribeToExpiry(expire), [expire]);
  // 別のタブで入り直しても、ここでは再開しない。入ったのが別の人だと、各画面が
  // 持つ前の人のデータが残ったまま続く。開き直してもらえば、全部まとめて消える。
  useEffect(() => subscribeToSignIn(expire), [expire]);

  const reload = useCallback(async () => {
    // 別のタブでログアウトや入り直しをしていたら、読みに行かない。
    if (getToken() !== ownToken()) return expire();
    dispatch({ type: 'LOAD_STARTED' });

    await flush();
    dispatch({ type: (await loadAll()) ? 'LOAD_SUCCEEDED' : 'LOAD_FAILED' });
  }, [expire, flush, loadAll]);

  const signedIn = state.hasToken && !state.expired;
  useEffect(() => {
    if (signedIn) void reload();
  }, [signedIn, reload]);

  // ログインから戻ってきたときの取り込み。
  //
  // 何をどの順でやるかは planTokenIntake が決めている。ここは順に実行する
  // だけで、並べ替えない。history.state をそのまま渡し直すのは、
  // useRoute が積んだ行き先を消さないため（消すと戻るでアプリが閉じる）。
  useEffect(() => {
    applyTokenIntake(planTokenIntake(location.hash), {
      saveToken: setToken,
      clearHash: () => history.replaceState(history.state, '', location.pathname + location.search),
      signIn: () => dispatch({ type: 'SIGNED_IN' }),
    });
  }, []);

  // 復帰したら送るだけでなく、メニューも取り直す。
  //
  // 圏外で開くと「つながりません」だけの画面になる。電波が戻っても送信
  // しかしないと、メニューは空のままで、利用者が押すまで今日の内容が
  // 出ない。ジムに着いて開き、電波を掴んだところで何も出ないのは、
  // 壊れているのと区別がつかない。
  //
  // 取り直すのはメニューが無いときだけ。毎回取り直すと、記録の最中に
  // 一瞬電波が切れただけで画面が組み替わる。
  const loadRef = useRef(state.load);
  loadRef.current = state.load;

  useEffect(() => {
    const onOnline = () => {
      dispatch({ type: 'WENT_ONLINE' });
      if (loadRef.current === 'offline') void reload();
      else void flush();
    };
    const onOffline = () => dispatch({ type: 'WENT_OFFLINE' });

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [flush, reload]);

  const signOut = useCallback(() => dispatch({ type: 'SIGNED_OUT' }), []);

  return {
    ...state,
    nameOf,
    data,
    outbox,
    reload,
    loadToday,
    recordLocally,
    forgetLocally,
    applyLocally,
    signOut,
  };
}
