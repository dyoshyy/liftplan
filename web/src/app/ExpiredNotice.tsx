import { Button } from '../ui/Button';
import { Note } from '../ui/Card';

// 入力中か休憩中にログインが切れたことを知らせる帯。
//
// 更新の通知（UpdateBanner）と同じく、押すまで画面を替えない。あちらと違って
// ヘッダーの中に置くのは、記録シートを閉じたときに画面の途中まで送ってあると、
// 一番上のカードは見えないため。
export function ExpiredNotice({ pending, onSignIn }: { pending: number; onSignIn: () => void }) {
  return (
    <div role="status" className="animate-drop-in border-t border-amber/40 bg-amber/15">
      <div className="mx-auto flex max-w-[620px] items-center gap-3 px-4 py-2.5">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-bold">ログインが切れました</p>
          <Note>
            {pending > 0
              ? `未送信の記録 ${pending} 件は端末に残っています。`
              : '記録はこのまま続けられます。'}
            区切りのいいところでどうぞ。
          </Note>
        </div>
        <Button variant="quiet" size="chip" className="shrink-0" onClick={onSignIn}>
          ログインし直す
        </Button>
      </div>
    </div>
  );
}
