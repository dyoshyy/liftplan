import { Button } from '../ui/Button';
import { Note } from '../ui/Card';

// 別のタブでログインし直したことを知らせる帯。
//
// 勝手に読み直さないのは、入力中の内容が消えるため。押す前に分かるように書く。
export function ReplacedNotice({ pending }: { pending: number }) {
  return (
    <div role="status" className="animate-drop-in border-t border-amber/40 bg-amber/15">
      <div className="mx-auto flex max-w-[620px] items-center gap-3 px-4 py-2.5">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-bold">別のタブでログインしました</p>
          <Note>
            続けるには開き直してください。この画面ではもう保存できず、入力中の内容は消えます。
            {pending > 0 && `未送信の記録 ${pending} 件は端末に残ります。`}
          </Note>
        </div>
        <Button variant="quiet" size="chip" className="shrink-0" onClick={() => location.reload()}>
          開き直す
        </Button>
      </div>
    </div>
  );
}
