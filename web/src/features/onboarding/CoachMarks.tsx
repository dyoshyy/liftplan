import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Button } from '../../ui/Button';
import { COACH_STEPS, nextCoachIndex, type CoachTarget } from './coach';

const find = (t: CoachTarget) => document.querySelector<HTMLElement>(`[data-coach="${t}"]`);
const present = (t: CoachTarget) => find(t) !== null;

// 吹き出しは対象の上に出すとき画面の下端から測るので、画面の高さも要る。
type Measured = { top: number; left: number; width: number; height: number; viewport: number };

const measureOf = (el: HTMLElement): Measured => {
  const { top, left, width, height } = el.getBoundingClientRect();
  return { top, left, width, height, viewport: window.innerHeight };
};

const same = (a: Measured, b: Measured) =>
  a.top === b.top &&
  a.left === b.left &&
  a.width === b.width &&
  a.height === b.height &&
  a.viewport === b.viewport;

// 切り抜きの余白。要素の縁に枠が重なると、何を指しているか読みにくい。
const PAD = 6;
// 吹き出しを下に出すのに要る高さ。足りなければ上に出す。
const BUBBLE_ROOM = 200;

// 「今日」の画面を暗くし、1か所だけ切り抜いて吹き出しで説明する。
//
// 状態はメモリだけに持つ。再読み込みで消え、二度と出ない。「済んだ」は
// 設定の保存で既に記録してあり、案内のために保存を足さない。
//
// onDone は描画をまたいで同じ関数を渡すこと。変わるたびに今の段階を
// 測り直し、スクロールし直す。
export function CoachMarks({ onDone }: { onDone: () => void }) {
  // null は「まだ測っていない」。最初の段階は描画中に決めない。描画中の
  // querySelector は前の DOM を見るので、同じ描画で「今日」のカードが
  // 入るとき全部「無い」と判断して、黙って終わる。
  const [index, setIndex] = useState<number | null>(null);
  const [rect, setRect] = useState<Measured | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);

  const advance = useCallback(
    (from: number) => {
      const n = nextCoachIndex(COACH_STEPS, from, present);
      if (n === null) onDone();
      else setIndex(n);
    },
    [onDone],
  );

  // 最初の1回だけ。以後は「次へ」が進める。
  useLayoutEffect(() => advance(0), [advance]);

  useLayoutEffect(() => {
    if (index === null) return;
    const step = COACH_STEPS[index];
    if (!step) return;
    // 出ている間は毎フレーム測る。scroll と resize だけを見ていると、上の帯の
    // 出入りや、カードがせり上がる途中で測った分のずれが残る。
    //
    // 要素も毎回探す。メニューの読み直しで種目が替わるとカードは作り直され、
    // 外れた要素の位置は全部 0 になる。
    let frame = 0;
    let seen: HTMLElement | null = null;
    const measure = () => {
      const el = find(step.target);
      if (!el) {
        advance(index + 1);
        return;
      }
      if (el !== seen) el.scrollIntoView({ block: 'center' });
      seen = el;
      const now = measureOf(el);
      setRect((was) => (was && same(was, now) ? was : now));
      frame = requestAnimationFrame(measure);
    };
    measure();
    return () => cancelAnimationFrame(frame);
  }, [index, advance]);

  // 吹き出しが出たら「次へ」にフォーカスを移す。読み上げが説明から始まり、
  // そのまま Enter で進める。
  const shown = rect !== null;
  useEffect(() => {
    if (shown && !dialog.current?.open) dialog.current?.showModal();
    if (shown) dialog.current?.querySelector<HTMLButtonElement>('button:last-of-type')?.focus();
  }, [index, shown]);

  const step = index === null ? undefined : COACH_STEPS[index];
  if (index === null || !step || !rect) return null;

  const last = nextCoachIndex(COACH_STEPS, index + 1, present) === null;
  const bottom = rect.top + rect.height;
  const below = rect.viewport - bottom > BUBBLE_ROOM;

  return (
    // 後ろの画面は showModal に塞がせる。自前で inert を付け外しすると、途中で
    // ログアウトしたときなどに外し忘れる経路ができる。<dialog> なら消えれば必ず戻る。
    //
    // 画面いっぱいに広げ、暗い部分を押しても閉じない。誤って押して読み飛ばさない
    // ように。Escape はスキップと同じで、close として届く。
    <dialog
      ref={dialog}
      aria-label="使い方"
      onClose={onDone}
      // 押してもフォーカスは「次へ」から動かさない。暗い部分を押すと <dialog> に
      // 移り、Enter で進めなくなる。
      onMouseDown={(e) => e.preventDefault()}
      className="inset-0 m-0 size-full max-h-none max-w-none animate-none overflow-visible rounded-none border-0 bg-transparent backdrop:hidden"
    >
      {/* 枠は outline で描く。ring は box-shadow で描かれ、暗くするための
          box-shadow（style）に上書きされて消える。 */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed rounded-xl outline outline-2 outline-amber"
        style={{
          top: rect.top - PAD,
          left: rect.left - PAD,
          width: rect.width + PAD * 2,
          height: rect.height + PAD * 2,
          boxShadow: '0 0 0 9999px rgb(0 0 0 / 0.65)',
        }}
      />
      <div
        className="fixed inset-x-4 mx-auto grid max-w-[420px] gap-3 rounded-[14px] border border-line bg-surface p-4 shadow-lg"
        style={below ? { top: bottom + PAD + 12 } : { bottom: rect.viewport - rect.top + PAD + 12 }}
      >
        <p className="text-sm leading-[1.7]">{step.text}</p>
        <div className="flex items-center justify-between gap-2">
          <Button variant="quiet" size="chip" onClick={onDone}>
            スキップ
          </Button>
          <Button size="md" onClick={() => (last ? onDone() : advance(index + 1))}>
            {last ? 'はじめる' : '次へ'}
          </Button>
        </div>
      </div>
    </dialog>
  );
}
