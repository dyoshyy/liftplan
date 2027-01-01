// グループの画面を実機で確かめる。
//
// 単体テストは判断（格子・自分を先頭・リンクの形）しか見ていない。
// ここで見るのは配線：タブから開けるか、作ったグループの格子に自分が出るか、
// ● を押すと種目が出るか、リンクの共有・作り直し・抜けるが画面内の確認を
// 経て効くか。
//
// インメモリの API は開発用の1人しか入れないので、2人目の参加は API の
// テスト（internal/presentation/httpapi/groups_test.go）が見ている。
//
// 使い方は scripts/ui-check.mjs と同じ。ポートは APP= と API= で渡す。
const { chromium } = await import(process.env.PLAYWRIGHT ?? 'playwright-core');
const APP = process.env.APP ?? 'http://localhost:4173';
const API = process.env.API ?? 'http://127.0.0.1:8080';
const TOKEN = 'dev-token-0123456789abcdef0123456789ab';
const results = [];
const check = (n, ok, d = '') => {
  results.push({ n, ok, d });
  console.log(`${ok ? '✓' : '✗'} ${n}${d ? ' — ' + d : ''}`);
};

// SHOTS=<ディレクトリ> を渡すと、失敗中と復帰後の画面を残す。
const shot = async (p, name) => {
  if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/groups-${name}.png` });
};

const auth = { Authorization: `Bearer ${TOKEN}` };
const day = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

// 前回の実行が残したグループから抜ける。残っていると最初に作る画面が出ない。
const before = await fetch(`${API}/api/groups`, { headers: auth }).then((r) => r.json());
for (const g of before.groups ?? []) {
  await fetch(`${API}/api/groups/${g.id}/members/me`, { method: 'DELETE', headers: auth });
}
// 今日の記録を1件入れておく。格子の今日のマスに ● が出るはず。
await fetch(`${API}/api/set-logs`, {
  method: 'POST',
  headers: { ...auth, 'Content-Type': 'application/json' },
  body: JSON.stringify({
    logs: [
      { id: `groups-check-${Date.now()}`, date: day(), exercise_id: 'bench', weight_kg: 60, reps: 5, rir: 2 },
    ],
  }),
});

const browser = await chromium.launch({
  executablePath: process.env.CHROME ?? '/usr/bin/chromium',
  args: ['--no-sandbox'],
});
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: APP });
const page = await context.newPage();
const errs = [];
page.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
page.on('console', (m) => {
  if (m.type() === 'error') errs.push(m.text());
});
// 共有シートは headless では開けない。無いことにしてクリップボードの経路を通す。
await page.addInitScript(() => {
  Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
});

await page.goto(`${APP}/#token=${TOKEN}`);
await page.waitForTimeout(2000);
const body = () => page.innerText('body');

await page.getByRole('button', { name: 'グループ', exact: true }).click();
await page.waitForTimeout(800);
check('グループが無ければ作る画面が出る', (await body()).includes('グループを作る'));

const create = page.getByRole('button', { name: '作る', exact: true });
check('名前が空なら作れない', await create.isDisabled());
await page.getByLabel('グループの名前').fill('ジム仲間');
await page.getByLabel('このグループでの自分の名前').fill('よし');
await create.click();
await page.waitForTimeout(1000);

let text = await body();
check('作るとそのグループの詳細が開く', text.includes('ジム仲間') && text.includes('今週の記録'));
check('格子に自分の行が出る', text.includes('よし') && text.includes('(自分)'));

const dot = page.getByRole('button', { name: /よし .* の記録へ/ });
check('今日のマスに ● が1つ出る', (await dot.count()) === 1);
check('押さなくても、その日の種目が記録に出る', text.includes('ベンチプレス'));
check('重量は出ない', !text.includes('60kg') && !text.includes('60 kg'));
await dot.first().click();
await page.waitForTimeout(300);
check('詳細に「別のグループを作る」は無い', !(await body()).includes('別のグループを作る'));

await page.locator('main').getByRole('button', { name: 'グループ', exact: true }).click();
await page.waitForTimeout(800);
text = await body();
check(
  '「グループ」で一覧に戻る',
  text.includes('ジム仲間') && text.includes('1人') && !text.includes('今週の記録'),
);
check(
  '一覧に「グループを作る」がある',
  (await page.getByRole('button', { name: 'グループを作る' }).count()) === 1,
);
check('一覧にグループへの操作は無い', !text.includes('招待リンクを共有'));

await page.getByRole('button', { name: /ジム仲間/ }).click();
await page.waitForTimeout(800);
await page.goBack();
await page.waitForTimeout(800);
check('詳細で戻ると一覧に戻る', (await body()).includes('グループを作る'));
await page.getByRole('button', { name: /ジム仲間/ }).click();
await page.waitForTimeout(800);

await page.getByRole('button', { name: '招待リンクを共有' }).click();
await page.waitForTimeout(300);
const first = await page.evaluate(() => navigator.clipboard.readText());
check('共有するとリンクがコピーされる', (await body()).includes('リンクをコピーしました'));
check('リンクは画面のオリジンに invite が付いた形', first.startsWith(`${APP}/?invite=`), first);

await page.getByRole('button', { name: 'リンクを作り直す' }).click();
check('作り直す前に画面内で確認する', (await body()).includes('今のリンクは使えなくなります'));
await page.getByRole('button', { name: '作り直す', exact: true }).click();
await page.waitForTimeout(600);
await page.getByRole('button', { name: '招待リンクを共有' }).click();
await page.waitForTimeout(300);
const second = await page.evaluate(() => navigator.clipboard.readText());
check('作り直すとリンクが替わる', second !== first && second.startsWith(`${APP}/?invite=`));
const old = new URL(first).searchParams.get('invite');
const oldStatus = await fetch(`${API}/api/invites/${encodeURIComponent(old)}`, { headers: auth }).then(
  (r) => r.status,
);
check('作り直す前のリンクは使えない', oldStatus === 404, String(oldStatus));

await page.getByRole('button', { name: 'グループを抜ける' }).click();
check('抜ける前に画面内で確認する', (await body()).includes('お互いの記録が見えなくなります'));
await page.getByRole('button', { name: '抜ける', exact: true }).click();
await page.waitForTimeout(800);
check('最後の1人が抜けると一覧（空なので作る画面）に戻る', (await body()).includes('グループを作る'));
const after = await fetch(`${API}/api/groups`, { headers: auth }).then((r) => r.json());
check('抜けたグループは一覧から消える', after.groups.length === 0);

await page.goBack();
await page.waitForTimeout(500);
check('戻るで今日の画面に戻る', !(await body()).includes('グループを作る'));

// --- 招待リンクから入る ---
//
// 認証の戻り先は固定なので、?invite= はログインの往復で落ちる。開いた時点で
// 端末に覚え、URL からは消し、ログインのあとで聞く。

const fresh = await browser.newContext({ viewport: { width: 390, height: 844 } });
const p2 = await fresh.newPage();
p2.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
await p2.goto(`${APP}/?invite=no-such-token`);
await p2.waitForTimeout(1200);
check(
  'ログイン前でも招待を受け取ったと出る',
  (await p2.innerText('body')).includes('ログインすると参加できます'),
);
check('招待のトークンは URL から消える', !p2.url().includes('invite='), p2.url());

await p2.goto(`${APP}/#token=${TOKEN}`);
await p2.reload();
await p2.waitForTimeout(2000);
check(
  'ログインのあと、使えないリンクだと分かる',
  (await p2.innerText('body')).includes('このリンクは使えません'),
);
await p2.getByRole('button', { name: '閉じる' }).click();
await p2.waitForTimeout(300);
check(
  '閉じると招待は消える',
  (await p2.evaluate(() => localStorage.getItem('liftplan.groups.invite'))) === null,
);

const made = await fetch(`${API}/api/groups`, {
  method: 'POST',
  headers: { ...auth, 'Content-Type': 'application/json' },
  body: JSON.stringify({ name: '会社', display_name: '吉田' }),
}).then((r) => r.json());

await p2.goto(`${APP}/?invite=${encodeURIComponent(made.invite_token)}`);
await p2.waitForTimeout(1500);
check(
  '自分のグループのリンクなら参加済みと出る',
  (await p2.innerText('body')).includes('「会社」には参加しています'),
);
await p2.getByRole('button', { name: '見る', exact: true }).click();
await p2.waitForTimeout(1200);
check('見るとそのグループの詳細が開く', (await p2.innerText('body')).includes('吉田'));

// --- 詳細からの戻り先（#336） ---
//
// 招待から開いた詳細は一覧を通らず、再読み込みのあとは画面が今日に戻っても
// 履歴の段は詳細のまま残る。どちらも、行き先の名前だけから段数を決めると
// ずれる。前の文書も同じアプリだと外へ出たことに気づけないので、アプリでは
// ないページ（about:blank）から開き、今日で戻ったらそこへ出ることまで見る。
const isList = (t) => t.includes('グループを作る') && t.includes('1人');
const isDetail = (t) => t.includes('今週の記録') && t.includes('吉田');
const isToday = (t) => t.includes('体重');
const where = async (p) => {
  if (!p.url().startsWith(APP)) return p.url();
  const t = (await p.innerText('main')).replace(/\s+/g, ' ');
  const screen = isDetail(t) ? '詳細' : isList(t) ? '一覧' : isToday(t) ? '今日' : t.slice(0, 40);
  return `${screen}（履歴 ${await p.evaluate(() => history.state?.route ?? 'なし')}）`;
};
const at = async (p, name, want) => {
  await p.waitForTimeout(800);
  const got = await where(p);
  check(name, got === want, got);
};
const openApp = async (path) => {
  const p = await fresh.newPage();
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  await p.goto('about:blank');
  await p.goto(`${APP}${path}`);
  await p.waitForTimeout(1500);
  return p;
};
const nav = async (p, name) => {
  // 外へ出たあとは押す相手が無い。例外で止めず、残りの検査まで進める。
  if (p.url().startsWith(APP)) await p.locator('nav').getByRole('button', { name, exact: true }).click();
};
const openFromInvite = async (before = async () => {}) => {
  const p = await openApp(`/?invite=${encodeURIComponent(made.invite_token)}`);
  await before(p);
  await p.getByRole('button', { name: '見る', exact: true }).click();
  await p.waitForTimeout(800);
  return p;
};

let q = await openFromInvite();
await q.locator('main').getByRole('button', { name: 'グループ', exact: true }).click();
await at(q, '招待から開いた詳細の「グループ」で一覧に戻る', '一覧（履歴 groups）');
await nav(q, '今日');
await at(q, 'その一覧から「今日」で今日に戻る', '今日（履歴 なし）');
await q.goBack();
await at(q, 'その今日で戻ると、段が残らずアプリを抜ける', 'about:blank');
await q.close();

q = await openFromInvite();
await nav(q, '今日');
await at(q, '招待から開いた詳細から「今日」で、アプリの外へ出ずに今日に戻る', '今日（履歴 なし）');
await q.close();

q = await openFromInvite();
await q.goBack();
await at(q, '招待から開いた詳細で戻ると一覧に出る', '一覧（履歴 groups）');
await q.close();

// 招待の「見る」は、今日のほかの画面でも押せる。そのときは今の段を一覧に
// 置き換えてから詳細を積む。
const openSettings = async (p) => {
  await p.click('header button[aria-label="設定"]');
  await p.getByText(/使う\d+・伸ばす/).waitFor();
};
q = await openFromInvite(openSettings);
await at(q, '設定から招待の「見る」で詳細が開く', '詳細（履歴 group）');
await nav(q, '今日');
await at(q, 'その詳細から「今日」で、アプリの外へ出ずに今日に戻る', '今日（履歴 なし）');
await q.close();

q = await openFromInvite(async (p) => {
  await openSettings(p);
  await p.getByText(/使う\d+・伸ばす/).click();
  await p.getByRole('button', { name: '種目を管理する' }).click();
  await p.waitForTimeout(500);
});
await at(q, '種目から招待の「見る」で詳細が開く', '詳細（履歴 group）');
await q.locator('main').getByRole('button', { name: 'グループ', exact: true }).click();
await at(q, 'その詳細の「グループ」で一覧に戻る', '一覧（履歴 groups）');
await q.close();

q = await openApp('/');
await nav(q, 'グループ');
await q.getByRole('button', { name: /会社/ }).click();
await at(q, '一覧から詳細を開く', '詳細（履歴 group）');
await q.reload();
await q.waitForTimeout(1500);
check('詳細で再読み込みすると今日が出る', (await where(q)).startsWith('今日'), await where(q));
await nav(q, 'グループ');
await at(q, '再読み込みのあと「グループ」で一覧が出る', '一覧（履歴 groups）');
await nav(q, '今日');
await at(q, '再読み込みのあと「グループ」→「今日」で今日に戻る', '今日（履歴 なし）');
await q.goBack();
await at(q, '再読み込みの前の段が残らず、今日で戻るとアプリを抜ける', 'about:blank');
await q.close();

// 旧版は、招待から開いた詳細の下に一覧を積まなかった。その履歴を持ったまま
// 新しい版で読み直しても、外へ出たり、ナビが反応しなくなったりしないこと。
const reloadOnOldDetail = async (p) => {
  await p.evaluate(() => history.pushState({ route: 'group' }, ''));
  await p.reload();
  await p.waitForTimeout(1500);
};
const screenIs = async (p, name, want) => {
  await p.waitForTimeout(800);
  const got = await where(p);
  check(name, got.startsWith(want), got);
};

// 前のページが無いタブ。リンクが新しいタブで開いた形。
const [alone] = await Promise.all([
  fresh.waitForEvent('page'),
  p2.evaluate((url) => void window.open(url, '_blank', 'noopener'), APP),
]);
await alone.waitForTimeout(1500);
check('前のページが無いタブで開けた', (await alone.evaluate(() => history.length)) === 1);
await reloadOnOldDetail(alone);
await nav(alone, '今日');
await screenIs(alone, '旧版の詳細から更新して「今日」を押すと、今日のまま', '今日');
await nav(alone, 'グループ');
await screenIs(alone, 'そのあとも「グループ」が反応する', '一覧');
await nav(alone, '今日');
await screenIs(alone, 'そこから「今日」で今日に戻る', '今日');
await alone.close();

q = await openApp('/');
await reloadOnOldDetail(q);
await nav(q, '今日');
await screenIs(q, '旧版の詳細から更新して「今日」を押しても、アプリの外へ出ない', '今日');
await nav(q, '履歴');
await q.waitForTimeout(500);
await nav(q, '今日');
await screenIs(q, '「履歴」を挟んでも、「今日」で今日に戻る', '今日');
if (q.url().startsWith(APP)) {
  await q.goBack();
  await q.goForward();
}
await nav(q, '今日');
await screenIs(q, '戻ると進むで旧版の段に着いても、「今日」で外へ出ない', '今日');
await q.close();

// 2人目は作れないので、リンクの中身だけ「未参加」に差し替える。参加の送信は
// 本物に送る（既にメンバーなので冪等に同じグループの ID が返る）。
await p2.route(`${API}/api/invites/${encodeURIComponent(made.invite_token)}`, (route) =>
  route.fulfill({
    status: 200,
    contentType: 'application/json',
    headers: { 'Access-Control-Allow-Origin': APP },
    body: JSON.stringify({ group_id: made.id, name: '会社', member_count: 1, already_member: false }),
  }),
);
await p2.getByRole('button', { name: '今日', exact: true }).click();
await p2.goto(`${APP}/?invite=${encodeURIComponent(made.invite_token)}`);
await p2.waitForTimeout(1500);
check('未参加なら参加するかを聞く', (await p2.innerText('body')).includes('「会社」（1人）に参加しますか'));
const joinButton = p2.getByRole('button', { name: '参加する', exact: true });
check('名前を入れるまで参加できない', await joinButton.isDisabled());
await p2.getByLabel('このグループでの自分の名前').fill('たろう');
await joinButton.click();
await p2.waitForTimeout(1500);
const joinedText = await p2.innerText('body');
check('参加するとそのグループの詳細が開く', joinedText.includes('今週') && joinedText.includes('吉田'));
check(
  '参加したら招待は消える',
  (await p2.evaluate(() => localStorage.getItem('liftplan.groups.invite'))) === null,
);

// --- 読めなかったときの再試行 ---
//
// 503 はブラウザがコンソールにもエラーを出すので、コンソールを見ていない
// 別のタブで見る。

const p3 = await fresh.newPage();
p3.on('pageerror', (e) => errs.push('pageerror: ' + e.message));

let down = false;
const failWhileDown = (route) =>
  down && route.request().method() === 'GET'
    ? route.fulfill({ status: 503, headers: { 'Access-Control-Allow-Origin': APP } })
    : route.continue();
await p3.route(`${API}/api/groups`, failWhileDown);
await p3.route((url) => url.origin === new URL(API).origin && url.pathname.endsWith('/week'), failWhileDown);
const retry = p3.getByRole('button', { name: 'もう一度読む', exact: true });
// ボタンが無くても例外で止めず、残りの検査まで進める。
const pressRetry = async () => {
  if ((await retry.count()) === 1) await retry.click();
  await p3.waitForTimeout(800);
};

await p3.goto(APP);
await p3.waitForTimeout(1500);
down = true;
await p3.getByRole('button', { name: 'グループ', exact: true }).click();
await p3.waitForTimeout(800);
let broken = await p3.innerText('main');
check(
  '一覧が 503 なら、読めなかったことと再試行が出る',
  broken.includes('読み込めませんでした') && (await retry.count()) === 1,
);
await shot(p3, 'list-failed');
await pressRetry();
check(
  '一覧の再試行がまた失敗しても、もう一度押せる',
  (await p3.innerText('main')).includes('読み込めませんでした') && (await retry.count()) === 1,
);
down = false;
await pressRetry();
let recovered = await p3.innerText('main');
check(
  '一覧は再試行で普通の表示に戻る',
  recovered.includes('会社') && recovered.includes('1人') && !recovered.includes('読み込めませんでした'),
);
await shot(p3, 'list-recovered');

// 一覧が戻らなくても今週の検査まで進めるように、開き直してから入る。
await p3.getByRole('button', { name: '今日', exact: true }).click();
await p3.waitForTimeout(500);
await p3.getByRole('button', { name: 'グループ', exact: true }).click();
await p3.waitForTimeout(800);
down = true;
await p3.getByRole('button', { name: /会社/ }).click();
await p3.waitForTimeout(800);
broken = await p3.innerText('main');
check(
  '今週が 503 なら、読めなかったことと再試行が出る',
  broken.includes('読み込めませんでした') && (await retry.count()) === 1,
);
check(
  '今週が 503 でも、一覧へ戻るボタンは残る',
  (await p3.locator('main').getByRole('button', { name: 'グループ', exact: true }).count()) === 1,
);
await shot(p3, 'week-failed');
await pressRetry();
check(
  '今週の再試行がまた失敗しても、もう一度押せる',
  (await p3.innerText('main')).includes('読み込めませんでした') && (await retry.count()) === 1,
);
down = false;
await pressRetry();
recovered = await p3.innerText('main');
check(
  '今週は再試行で普通の表示に戻る',
  recovered.includes('今週の記録') &&
    recovered.includes('吉田') &&
    !recovered.includes('読み込めませんでした'),
);
await shot(p3, 'week-recovered');

await fetch(`${API}/api/groups/${made.id}/members/me`, { method: 'DELETE', headers: auth });

check('コンソールにエラーが無い', errs.length === 0, errs.join(' | '));

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} 通過`);
process.exit(failed.length ? 1 : 0);
