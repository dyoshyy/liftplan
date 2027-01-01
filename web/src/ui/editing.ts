import { useEffect } from 'react';

// 入力中のものがあるか。ログインが切れたとき、画面を替えてよいかを決めるのに使う。
//
// 開いている dialog や入力欄を DOM から探さない。初回の案内（CoachMarks）も
// dialog だが、入力は無いので替えてよい。何が入力かは、入力を持つ部品しか知らない。

let count = 0;

export const isEditing = (): boolean => count > 0;

/** useEditing は、出ている間（active の間）入力中だと知らせる。 */
export function useEditing(active = true): void {
  useEffect(() => {
    if (!active) return;
    count++;
    return () => {
      count--;
    };
  }, [active]);
}
