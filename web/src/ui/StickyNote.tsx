// StickyNote は失敗の一言をヘッダーの真下に貼り付ける。
//
// 押したその場で送る画面で使う。先頭に置いただけだと、下のほうを押して失敗した
// とき、スクロールの外に出て気づけない。--header-h は App が測る。ログインの帯が
// 出るとヘッダーが伸びるので、決め打ちだと帯の裏に隠れる。
export function StickyNote({ children }: { children: string }) {
  return (
    <p className="sticky top-[var(--header-h,73px)] z-20 -mx-4 bg-ground/95 px-4 py-2 text-[13px] text-red backdrop-blur-[10px]">
      {children}
    </p>
  );
}
