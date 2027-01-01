// 初回の案内を実機で確かめる。
//
// 単体テストは送る順（onboarding.ts）と段階の進み方（coach.ts）しか見て
// いない。設定画面が「今日」の代わりに出ること、「はじめる」で本当に保存
// されること、コーチマークが本物の画面の要素を指して出ること、再読み込みで
// 二度と出ないことは配線なので、ここで見る。
//
// **API は DEV_ONBOARDING_PENDING=1 で立てる。**無いと開発用の利用者は
// 済んだ状態で始まり、設定画面が出ない（1で止まる）。
//
// 使い方は scripts/ui-check.mjs と同じ。ポートは APP= と API= で渡す。
const { chromium } = await import(process.env.PLAYWRIGHT ?? 'playwright-core');
const APP = process.env.APP ?? 'http://localhost:4173';
const API = process.env.API ?? 'http://127.0.0.1:8080';
const SHOTS = process.env.SHOTS; // スクリーンショットを置くディレクトリ。無ければ撮らない
const TOKEN = 'dev-token-0123456789abcdef0123456789ab';
const auth = { Authorization: `Bearer ${TOKEN}` };
const get = (path) => fetch(`${API}${path}`, { headers: auth }).then((r) => r.json());

let failed = 0;
const check = (ok, label) => {
  console.log(`${ok ? 'OK  ' : 'NG  '} ${label}`);
  if (!ok) failed++;
};

const before = await get('/api/onboarding');
check(before.completed === false, `始めは未完了（completed=${before.completed}）`);
if (before.completed) {
  console.log('API を DEV_ONBOARDING_PENDING=1 で立て直すこと');
  process.exit(1);
}

const browser = await chromium.launch({
  executablePath: process.env.CHROME ?? '/usr/bin/chromium',
  args: ['--no-sandbox'],
});
const page = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
const errs = [];
page.on('pageerror', (e) => errs.push(e.message));
page.on('console', (m) => {
  if (m.type() === 'error') errs.push(m.text());
});
const shot = async (name) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/onboarding-${name}.png` });
};

const FREQ = 'select[aria-label="週に通う回数"]';
const login = page.getByRole('link', { name: 'GitHub でログイン' });
const appears = (locator) =>
  locator
    .waitFor({ timeout: 5000 })
    .then(() => true)
    .catch(() => false);
const unauthorized = { status: 401, headers: { 'Access-Control-Allow-Origin': APP } };
// 認証から戻ると画面は読み直される。# だけの違いだと読み直されないので ? も変える。
const signIn = () => page.goto(`${APP}/?t=${Date.now()}#token=${TOKEN}`);

// 0. 設定画面の読み込みで401を受けたらログイン画面に戻る。「読み直す」を
//    出しても、トークンはもう無いので何度押しても抜けられない。
//    プリセットは loadAll が取らないので、ここで初めて読まれる。
let presets = 'expired';
await page.route('**/api/split-presets', (route) => {
  const answer = presets;
  presets = 'ok';
  if (answer === 'expired') return route.fulfill(unauthorized);
  return answer === 'fail' ? route.abort() : route.continue();
});
await signIn();
check(await appears(login), '読み込みで401を受けたらログイン画面に戻る');

//    401 以外で1回失敗しても抜けられる。歯車も下のナビも出していないので、
//    読み直す手段が画面に無いと骨組みのまま止まる。
presets = 'fail';
await signIn();
const retry = page.getByRole('button', { name: '読み直す' });
const retried = await retry
  .waitFor({ timeout: 10000 })
  .then(() => true)
  .catch(() => false);
check(retried, '読み込みに失敗したら「読み直す」が出る');
await shot('0-load-failed');
if (retried) await retry.click();
await page.waitForSelector(FREQ, { timeout: 10000 });
await shot('1-frequency');

// 1. 「今日」の代わりに出ていて、抜け道（歯車・下のナビ）が無い
check((await page.locator('header button[aria-label="設定"]').count()) === 0, '歯車が出ていない');
check((await page.getByRole('navigation').count()) === 0, '下のナビが出ていない');
check((await page.getByText('休憩を始める').count()) === 0, '「今日」が出ていない');

// 2. 週5・5分割を選んで進む
await page.selectOption(FREQ, '5');
await page.getByRole('button', { name: '次へ' }).click();
const fiveWay = page.getByRole('button', { name: /^5分割/ });
check(await fiveWay.isEnabled(), '週5なら5分割を選べる');
await fiveWay.click();
await shot('2-split');
await page.getByRole('button', { name: '次へ' }).click();
await shot('3-volume');
await page.getByRole('button', { name: '次へ' }).click();
await shot('4-declared');

// 戻っても選んだ値が残る（段階2で5分割が押された状態）
await page.getByRole('button', { name: '戻る' }).click();
await page.getByRole('button', { name: '戻る' }).click();
check((await fiveWay.getAttribute('aria-pressed')) === 'true', '戻っても5分割が選ばれたまま');
await page.getByRole('button', { name: '次へ' }).click();
await page.getByRole('button', { name: '次へ' }).click();

const start = page.getByRole('button', { name: 'はじめる' });
const alert = page.getByRole('alert');

// 3. 送っている最中にセッションが切れたら、選んだ内容を残して知らせる。
//    押すとログイン画面に移る。
//    回数と分割が通ったあとの1回の量で切る。入り直したら、通ったぶんが
//    選ばれた状態から続けられる。
let expire = true;
let failVolume = false;
await page.route('**/api/program/volume', (route) => {
  if (route.request().method() !== 'PUT') return route.continue();
  if (expire) {
    expire = false;
    return route.fulfill(unauthorized);
  }
  if (failVolume) {
    failVolume = false;
    return route.abort();
  }
  return route.continue();
});
await start.click();
const signInNotice = page.getByRole('button', { name: 'ログインし直す' });
check(await appears(signInNotice), '送信中に401を受けたら、ログインが切れたと知らせる');
check((await start.count()) === 1 && (await login.count()) === 0, '設定の途中の画面は残る');
if (await signInNotice.count()) await signInNotice.click();
check(await appears(login), '「ログインし直す」でログイン画面に移る');
// 401 が画面まで届いたこと。届いていなければ、上は別の理由で落ちている。
check((await page.evaluate(() => localStorage.getItem('liftplan.token'))) === null, '401でトークンが消えた');
await shot('4-expired');
await signIn();
await page.waitForSelector(FREQ, { timeout: 10000 });
check((await page.locator(FREQ).inputValue()) === '5', '入り直すと、届いていた週5が選ばれている');
await page.getByRole('button', { name: '次へ' }).click();
check((await fiveWay.getAttribute('aria-pressed')) === 'true', '入り直すと、届いていた5分割が選ばれている');
await page.getByRole('button', { name: '次へ' }).click();
await page.getByRole('button', { name: '次へ' }).click();

// 4. 途中でつながらなくなったら、理由を出してその場に留まる。
//    送り直しの順序は読み直した設定で決まるので、読み直したことも見る。
failVolume = true;
const reread = page
  .waitForResponse((r) => r.url().endsWith('/api/program') && r.request().method() === 'GET', {
    timeout: 5000,
  })
  .then((r) => r.ok())
  .catch(() => false);
await start.click();
const alerted = await appears(alert);
check(alerted, '途中で落ちたら理由が出る');
check(alerted && (await alert.innerText()) === 'つながらないので変えられません', '理由は「つながらない」');
check(await reread, '失敗したあとに設定を読み直している');
check((await login.count()) === 0, 'つながらないだけではログイン画面に戻らない');
const partial = await get('/api/program');
check(partial.per_week === 5, `落ちる前の per_week=5 は届いている（${partial.per_week}）`);
check(partial.splits.length === 5, `落ちる前の分割5件は届いている（${partial.splits.length}）`);

// ログイン画面に移ってしまっていたら、残りも検査できるように入り直す。
if (await login.count()) {
  await signIn();
  await page.waitForSelector(FREQ, { timeout: 10000 });
  for (let i = 0; i < 3; i++) await page.getByRole('button', { name: '次へ' }).click();
}

// 5. 週2・全身法に選び直して送り直すと、選び直したほうが保存される
for (let i = 0; i < 3; i++) await page.getByRole('button', { name: '戻る' }).click();
await page.selectOption(FREQ, '2');
await page.getByRole('button', { name: '次へ' }).click();
await page.getByRole('button', { name: '全身法', exact: true }).click();
await page.getByRole('button', { name: '次へ' }).click();
await page.getByRole('button', { name: '次へ' }).click();
await start.click();

const dialog = page.getByRole('dialog', { name: '使い方' });
await dialog.waitFor({ timeout: 10000 });
const program = await get('/api/program');
check(program.per_week === 2, `per_week=2（${program.per_week}）`);
check(program.splits.length === 0, `分割が0件（${program.splits.length}）`);
check((await get('/api/onboarding')).completed === true, '完了が記録されている');

// 6. コーチマークが出て（上の waitFor）、最後まで進められる
const texts = [];
for (let i = 0; i < 10; i++) {
  texts.push(await dialog.locator('p').innerText());
  await shot(`5-coach-${i + 1}`);
  const done = dialog.getByRole('button', { name: 'はじめる' });
  if (await done.count()) {
    await done.click();
    break;
  }
  await dialog.getByRole('button', { name: '次へ' }).click();
}
texts.forEach((t, i) => console.log(`     ${i + 1}: ${t}`));
check(texts.length >= 3, `段階が3つ以上出た（${texts.length}）`);
check((await dialog.count()) === 0, '最後で閉じた');
check(await page.getByText('休憩を始める').isVisible(), '「今日」が出ている');

// 7. 再読み込みで二度と出ない
await page.reload();
await page.waitForTimeout(2500);
check((await page.locator(FREQ).count()) === 0, '再読み込みで設定画面が出ない');
check((await dialog.count()) === 0, '再読み込みでコーチマークが出ない');
await shot('6-reloaded');

// ── ここから下は、読み進める以外の操作をしたとき ──────────────────
//
// 案内は利用者ごとに1回しか出ない。サーバーを立て直さずに何度も見るため、
// 未完了という答えだけを差し替える。保存は本物のサーバーに届く。
const setUp = async (query = '', prepare = async () => {}) => {
  const p = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  p.on('pageerror', (e) => errs.push(e.message));
  let completed = false;
  p.on('request', (r) => {
    if (r.method() === 'PUT' && r.url().endsWith('/api/onboarding/completed')) completed = true;
  });
  await p.route('**/api/onboarding', (route) =>
    completed
      ? route.continue()
      : route.fulfill({ json: { completed: false }, headers: { 'Access-Control-Allow-Origin': APP } }),
  );
  await prepare(p);
  await p.goto(`${APP}/${query}#token=${TOKEN}`);
  await p.waitForSelector(FREQ, { timeout: 10000 });
  return p;
};
const finishSetUp = async (p, lastStep = async () => {}) => {
  for (let i = 0; i < 3; i++) await p.getByRole('button', { name: '次へ' }).click();
  await lastStep();
  await p.getByRole('button', { name: 'はじめる' }).click();
};
const guide = (p) => p.getByRole('dialog', { name: '使い方' });
// 実際に押せるか。塞がれたままなら、押す先が別の要素になって時間切れになる。
const pressable = (locator) =>
  locator
    .click({ trial: true, timeout: 2000 })
    .then(() => true)
    .catch(() => false);
const firstSet = (p) => p.locator('button.set').first();
const gear = (p) => p.locator('header button[aria-label="設定"]');
const historyTab = (p) => p.getByRole('navigation').getByRole('button', { name: '履歴' });
// 後ろの画面の上・中・下が押せること。
const restored = async (p) =>
  (await pressable(firstSet(p))) && (await pressable(gear(p))) && (await pressable(historyTab(p)));

// 閉じたあとの Tab が、画面の中身の先頭から始まること。
const tabsIntoMain = async (p) => {
  await p.keyboard.press('Tab');
  return p.evaluate(() => {
    const first = document.querySelector('main :is(button, input, select, a[href])');
    return document.activeElement === first;
  });
};
// 切り抜きと対象の中心のずれ。切り抜きは対象より四方に同じだけ広い。
const drift = (p, target) =>
  p.evaluate((name) => {
    const center = (el) => {
      const r = el.getBoundingClientRect();
      return r.top + r.height / 2;
    };
    const ring = document.querySelector('.outline-amber');
    const target = document.querySelector(`[data-coach="${name}"]`);
    return ring && target ? Math.abs(center(ring) - center(target)) : null;
  }, target);
const reconnect = (p) => p.evaluate(() => window.dispatchEvent(new Event('online')));

// 8. Tab と Enter で後ろの画面を触れない
{
  const p = await setUp();
  await finishSetUp(p);
  await guide(p).waitFor({ timeout: 10000 });
  check(!(await restored(p)), '案内の間は後ろの画面を押せない');
  await p.mouse.click(195, 700);
  check(
    await p.evaluate(() => document.activeElement?.textContent === '次へ'),
    '暗い部分を押してもフォーカスは「次へ」のまま',
  );
  const reached = new Set();
  for (let i = 0; i < 30; i++) {
    await p.keyboard.press('Tab');
    reached.add(
      await p.evaluate(() => {
        const el = document.activeElement;
        if (!el || el === document.body || el.closest('[aria-label="使い方"]')) return '';
        return el.getAttribute('aria-label') ?? el.textContent ?? el.tagName;
      }),
    );
  }
  reached.delete('');
  check(reached.size === 0, `Tab で後ろの画面に届かない（${[...reached].slice(0, 4).join('・')}）`);
  await p.keyboard.press('Escape');
  await p.waitForTimeout(300);
  check((await guide(p).count()) === 0, 'Escape で案内が閉じる');
  check(await tabsIntoMain(p), 'Escape のあと Tab が画面の中身の先頭から始まる');
  check(await restored(p), 'Escape のあと後ろの画面を押せる');
  if (await pressable(firstSet(p))) await firstSet(p).click();
  check((await p.locator('dialog[open]').count()) === 1, '閉じたあとは記録シートが開く');
  await p.context().close();
}

// 9. 案内の途中で別の画面へ移ったら、そこで終わる
//
//    設定の途中で招待からグループを開き、読み込み直した人は、履歴にグループの
//    段を持ったまま「今日」で案内を見る。「進む」でそこへ移れる。
{
  const made = await fetch(`${API}/api/groups`, {
    method: 'POST',
    headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: '案内の検査', display_name: '検査' }),
  }).then((r) => r.json());
  const p = await setUp(`?invite=${encodeURIComponent(made.invite_token)}`);
  await p.getByRole('button', { name: '見る' }).click();
  await p.waitForFunction(() => history.state?.route === 'group');
  await p.reload();
  await p.waitForSelector(FREQ, { timeout: 10000 });
  await finishSetUp(p);
  check(await appears(guide(p)), '設定の途中で招待を開いた人にも案内が出る');
  await guide(p).getByRole('button', { name: '次へ' }).click();
  // いる段がグループなら、先に「今日」の段まで戻る。画面は「今日」のまま。
  if (await p.evaluate(() => history.state?.route === 'group')) await p.goBack();
  await p.goForward();
  await p.waitForTimeout(500);
  check((await guide(p).count()) === 0, '別の画面へ移ったら案内が消える');
  check(await pressable(historyTab(p)), '移った先の画面を押せる');
  await p.goBack();
  await p.waitForTimeout(1000);
  check(await p.getByText('休憩を始める').isVisible(), '「今日」に戻っている');
  check((await guide(p).count()) === 0, '「今日」に戻っても案内をやり直さない');
  check(await restored(p), '「今日」に戻ったあと画面を押せる');
  await p.context().close();
}

// 10. 測ったあとに対象が動いても、切り抜きがずれない
//
//     1段階目の対象はカードで、せり上がりながら出る。4段階目の対象は画面の
//     上のほうにあり、帯が消えてもスクロールが起きずに対象だけが動く。
//
//     保存のあとの読み込みで今日のメニューだけ落とすと、「つながりません」の
//     帯が出たまま案内が始まる。電波が戻ると読み直し、帯が消える。
{
  const p = await setUp();
  let offline = false;
  await p.route('**/api/sessions?*', (route) => (offline ? route.abort() : route.continue()));
  const banner = p.getByText('つながりません');
  offline = true;
  await finishSetUp(p);
  await guide(p).waitFor({ timeout: 10000 });
  await p.waitForTimeout(500);
  check((await banner.count()) === 1, '帯が出たまま案内が始まる');
  const atStart = await drift(p, 'target');
  check(atStart !== null && atStart < 1, `出てきたカードを囲んでいる（ずれ ${atStart}px）`);
  for (let i = 0; i < 3; i++) await guide(p).getByRole('button', { name: '次へ' }).click();
  await p.waitForTimeout(300);
  const before = await drift(p, 'rest');
  check(before !== null && before < 1, `帯が出ている間、対象を囲んでいる（ずれ ${before}px）`);
  offline = false;
  await reconnect(p);
  await banner.waitFor({ state: 'detached', timeout: 5000 });
  await p.waitForTimeout(500);
  const afterGone = await drift(p, 'rest');
  check(afterGone !== null && afterGone < 1, `帯が消えても対象を囲んでいる（ずれ ${afterGone}px）`);
  await p.context().close();
}

// 11. 案内の途中でログインが切れたら、ログイン画面を塞がない
{
  const p = await setUp();
  let answer = 'ok';
  await p.route('**/api/sessions?*', (route) => {
    if (answer === 'fail') return route.abort();
    return answer === 'expired' ? route.fulfill(unauthorized) : route.continue();
  });
  answer = 'fail';
  await finishSetUp(p);
  await guide(p).waitFor({ timeout: 10000 });
  answer = 'expired';
  await reconnect(p);
  const out = p.getByRole('link', { name: 'GitHub でログイン' });
  check(await appears(out), '案内の途中で401を受けたらログイン画面に戻る');
  check((await guide(p).count()) === 0, 'ログイン画面に案内が残らない');
  check(await pressable(out), 'ログイン画面を押せる');
  await p.context().close();
}

//     休憩中なら画面が残り、帯が案内の後ろに出る。閉じたあとに帯を押せること。
//     別のタブで入り直されたときも同じ。
for (const c of [
  { name: '休憩中に401を受けた', button: 'ログインし直す', elsewhere: false },
  { name: '休憩中に別のタブで入り直された', button: '開き直す', elsewhere: true },
]) {
  const p = await setUp('', (page) =>
    page.addInitScript(() => {
      const rest = { kind: 'running', startedAt: Date.now(), durationSec: 600 };
      localStorage.setItem('liftplan.rest.state', JSON.stringify(rest));
    }),
  );
  let answer = 'ok';
  await p.route('**/api/sessions?*', (route) => {
    if (answer === 'fail') return route.abort();
    return answer === 'expired' ? route.fulfill(unauthorized) : route.continue();
  });
  answer = 'fail';
  await finishSetUp(p);
  await guide(p).waitFor({ timeout: 10000 });
  if (c.elsewhere) {
    const other = await p.context().newPage();
    await other.goto(APP);
    await other.evaluate(() => localStorage.setItem('liftplan.token', 'second-token'));
    await p.bringToFront();
  } else {
    answer = 'expired';
    await reconnect(p);
  }
  const press = p.getByRole('button', { name: c.button });
  check(await appears(press), `案内の途中で${c.name}ら、帯が出る`);
  check(
    (await guide(p).count()) === 1 && !(await pressable(press)),
    `${c.name}: 案内は続き、帯はまだ押せない`,
  );
  await guide(p).getByRole('button', { name: 'スキップ' }).click();
  check(await pressable(press), `${c.name}: 案内を閉じると帯のボタンを押せる`);
  if (!c.elsewhere && (await pressable(press))) {
    await press.click();
    check(
      await pressable(p.getByRole('link', { name: 'GitHub でログイン' })),
      `${c.name}: 帯を押すとログイン画面に移る`,
    );
  }
  await p.context().close();
}

//     設定の途中で別のタブで入り直されたら、「はじめる」は断り、選んだ内容を残す。
{
  const p = await setUp();
  for (let i = 0; i < 3; i++) await p.getByRole('button', { name: '次へ' }).click();
  const other = await p.context().newPage();
  await other.goto(APP);
  await other.evaluate(() => localStorage.setItem('liftplan.token', 'second-token'));
  await p.bringToFront();
  await p.getByRole('button', { name: 'はじめる' }).click();
  check(
    await appears(p.getByText('ここではできません。開き直すとできます。')),
    '設定の途中で別のタブで入り直されたら、「はじめる」はできないと言う',
  );
  check(
    (await p.getByRole('button', { name: 'はじめる' }).count()) === 1,
    '設定の途中の画面は残る（別のタブ）',
  );
  await p.context().close();
}

// 12. 保存のあとの読み直しに失敗しても、あとで「今日」が出たときに案内が出る
{
  const p = await setUp();
  let broken = false;
  await p.route('**/api/exercises', (route) => (broken ? route.abort() : route.continue()));
  broken = true;
  await finishSetUp(p);
  const again = p.getByRole('button', { name: 'もう一度つなぐ' });
  check(await appears(again), '読み直しに失敗したら「もう一度つなぐ」が出る');
  await p.waitForTimeout(500);
  check((await guide(p).count()) === 0, '設定画面の上には案内が出ない');
  broken = false;
  check(await pressable(again), '「もう一度つなぐ」を押せる');
  await again.click();
  check(await appears(guide(p)), '読めたら「今日」で案内が出る');
  if (await guide(p).count()) await guide(p).getByRole('button', { name: 'スキップ' }).click();
  check(await tabsIntoMain(p), 'スキップのあと Tab が画面の中身の先頭から始まる');
  check(await restored(p), 'スキップのあと画面を押せる');
  await p.context().close();
}

// 13. 今日のメニューを読めないまま設定を終えたら、読めてから1段階目を出す
{
  let offline = true;
  const p = await setUp('', (page) =>
    page.route('**/api/sessions?*', (route) => (offline ? route.abort() : route.continue())),
  );
  await finishSetUp(p);
  await p.getByText('休憩を始める').waitFor({ timeout: 10000 });
  await p.waitForTimeout(500);
  check((await guide(p).count()) === 0, 'メニューが読めるまで案内が出ない');
  offline = false;
  await reconnect(p);
  const shown = await appears(guide(p));
  check(shown, 'メニューが読めたら案内が出る');
  check(shown && (await guide(p).locator('p').innerText()) === texts[0], '案内は1段階目から始まる');
  await p.context().close();
}

// 14. 案内の途中で先頭の種目が替わっても、新しいカードを囲む
//
//     伸ばしたい種目を変えたあと、古いメニューのまま案内が始まる場合。
{
  const p = await setUp();
  let offline = false;
  await p.route('**/api/sessions?*', (route) => (offline ? route.abort() : route.continue()));
  await finishSetUp(p, async () => {
    await p.getByRole('button', { name: '✓ ベンチプレス', exact: true }).click();
    offline = true;
  });
  await guide(p).waitFor({ timeout: 10000 });
  const firstName = () => p.locator('span.font-bold.text-\\[17px\\]').first().innerText();
  const was = await firstName();
  offline = false;
  await reconnect(p);
  await p.getByText('つながりません').waitFor({ state: 'detached', timeout: 5000 });
  await p.waitForTimeout(500);
  const now = await firstName();
  check(was !== now, `先頭の種目が替わった（${was} → ${now}）`);
  const d = await drift(p, 'target');
  check(d !== null && d < 1, `替わったカードを囲んでいる（ずれ ${d}px）`);
  await p.context().close();
}

// 0 と 4 で落とした通信と、0 と 3 で返した 401 は除く。
const unexpected = errs.filter((e) => !e.includes('ERR_FAILED') && !e.includes('status of 401'));
check(unexpected.length === 0, `画面のエラーが0件（${unexpected.length}）`);
unexpected.forEach((e) => console.log('     ', e));

await browser.close();
console.log(failed === 0 ? '\n全部通った' : `\n${failed}件落ちた`);
process.exit(failed === 0 ? 0 : 1);
