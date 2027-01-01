import { useState } from 'react';
import { isReplaced } from '../storage/local';

const CANNOT_SAVE = '別のタブでログインしたので、ここでは保存できません。開き直すと記録できます。';

/** refusalWhenReplaced は、別のタブで入り直されていたら断りの一言を、そうでなければ空を返す。 */
export const refusalWhenReplaced = (note = CANNOT_SAVE): string => (isReplaced() ? note : '');

// useReplacedGuard は、別のタブで入り直された画面での保存を、押した時点で断る。
//
// 待ち行列（useOutbox）の断りだけでは足りない。記録は保存を待たずに画面を進める
// ので、断られたと分かるときにはシートが閉じ、休憩と演出が始まっている。
export function useReplacedGuard(note?: string) {
  const [refusal, setRefusal] = useState('');
  const guard = (act: () => void) => {
    const refused = refusalWhenReplaced(note);
    setRefusal(refused);
    if (refused === '') act();
  };
  return { refusal, guard };
}
