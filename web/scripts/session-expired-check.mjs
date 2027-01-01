// ログインの期限切れを、種目を管理する画面とグループの画面で確かめる。
//
// 401 を受けた client.ts はトークンを消すだけで、画面をログインへ戻すのは
// 各フックの仕事。渡し忘れると、ページを読み直すまで何を押しても失敗する。
// 逆に圏外や 5xx、入力の拒否で戻すと、ジムで電波が切れるたびに入り直しになる。
//
// 設定と初回の設定の期限切れは settings-check.mjs と onboarding-check.mjs が見る。
//
// 使い方は scripts/ui-check.mjs と同じ。ポートは APP= と API= で渡す。
const { chromium } = await import(process.env.PLAYWRIGHT ?? 'playwright-core');
const APP = process.env.APP ?? 'http://localhost:4173';
const API = process.env.API ?? 'http://127.0.0.1:8080';
const TOKEN = 'dev-token-0123456789abcdef0123456789ab';
const auth = { Authorization: `Bearer ${TOKEN}` };

const results = [];
const check = (n, ok, d = '') => {
  results.push({ n, ok, d });
  console.log(`${ok ? '✓' : '✗'} ${n}${d ? ' — ' + d : ''}`);
};

const p2 = (n) => String(n).padStart(2, '0');
const now = new Date();
const day = `${now.getFullYear()}-${p2(now.getMonth() + 1)}-${p2(now.getDate())}`;
const todaysSets = async (weight) => {
  const res = await fetch(`${API}/api/set-logs?from=${day}&to=${day}`, { headers: auth });
  return ((await res.json()).days ?? [])
    .flatMap((d) => d.exercises.flatMap((e) => e.sets))
    .filter((s) => s.weight_kg === weight);
};

const group = await fetch(`${API}/api/groups`, {
  method: 'POST',
  headers: { ...auth, 'Content-Type': 'application/json' },
  body: JSON.stringify({ name: '期限切れの検査', display_name: '自分' }),
}).then((r) => r.json());
const groupPath = `/api/groups/${group.id}`;
const invitePath = `/api/invites/${encodeURIComponent(group.invite_token)}`;

const REFUSED = '検査用の拒否';
const button = (page, name) => page.getByRole('button', { name, exact: true });
const inMain = (page, name) => page.locator('main').getByRole('button', { name, exact: true });

const openSettingsExercises = async (page) => {
  await page.locator('select[aria-label="週に通う回数"]').waitFor();
  await page.locator('button[aria-expanded]', { hasText: /^種目/ }).click();
  await button(page, '種目を管理する').waitFor();
};
const openExercises = async (page) => {
  await page.click('header button[aria-label="設定"]');
  await openSettingsExercises(page);
  await button(page, '種目を管理する').click();
  // 使う種目を読めるまで入り切りは押せない。
  await page.locator('button[aria-pressed="true"]', { hasText: '使う' }).first().waitFor();
};
const openGroups = async (page) => {
  await page.getByRole('navigation').getByRole('button', { name: 'グループ', exact: true }).click();
};
const openGroup = async (page) => {
  await openGroups(page);
  await page.getByRole('button', { name: /期限切れの検査/ }).click();
  await button(page, 'グループを抜ける').waitFor();
};
const retryOr = (open) => async (page) => {
  const retry = button(page, 'もう一度読む');
  if (await retry.count()) await retry.click();
  else await open(page);
};

const sendNotes = { 400: REFUSED, 500: 'できませんでした（500）' };
const readNotes = {
  400: '読み込めませんでした',
  500: '読み込めませんでした',
  offline: 'つながったら見られます',
};
const putNotes = {
  400: REFUSED,
  500: '変えられませんでした（500）',
  offline: 'つながらないので変えられません',
};

// open で画面を整え、act で要求を1つ起こす。act の要求だけを差し替える。
// 400・500・圏外は画面に残るので、同じ画面で続けて act を呼ぶ。
// unsent は未送信の記録の重さ。あれば記録を1件積んでから始める。
const cases = [
  {
    name: '種目: 開いたときの読み込み',
    method: 'GET',
    path: '/api/program',
    notes: {
      400: '使う種目を読めませんでした',
      500: '使う種目を読めませんでした',
      offline: '使う種目を読めませんでした',
    },
    open: async (page) => {
      await page.click('header button[aria-label="設定"]');
      await openSettingsExercises(page);
    },
    act: (page) => button(page, '種目を管理する').click(),
    // 設定へ戻ると設定も同じ口を読むので、差し替えを外してから戻る。
    reset: async (page) => {
      await inMain(page, '設定').click();
      await openSettingsExercises(page);
    },
  },
  {
    name: '種目: 使うの入り切り',
    method: 'PUT',
    path: '/api/program/selected',
    notes: putNotes,
    unsent: 101,
    open: openExercises,
    act: (page) => button(page, 'サイドレイズを使う').click(),
  },
  {
    name: '種目: 追加',
    method: 'POST',
    path: '/api/exercises',
    notes: putNotes,
    open: async (page) => {
      await openExercises(page);
      await button(page, '種目を追加').click();
      const form = page.getByRole('group', { name: '種目の編集' });
      await form.getByLabel('名前').fill('期限切れの検査');
      await form.getByRole('button', { name: '広背筋', exact: true }).click();
    },
    act: (page) => button(page, '保存').click(),
  },
  {
    name: '種目: 削除',
    method: 'DELETE',
    path: /^\/api\/exercises\/[^/]+$/,
    notes: putNotes,
    open: async (page) => {
      await openExercises(page);
      await button(page, 'サイドレイズを編集').click();
    },
    act: async (page) => {
      await button(page, 'この種目を削除').click();
      await button(page, '本当に削除').click();
    },
  },
  {
    name: 'グループ: 一覧',
    method: 'GET',
    path: '/api/groups',
    notes: readNotes,
    open: async () => {},
    act: retryOr(openGroups),
  },
  {
    name: 'グループ: 今週',
    method: 'GET',
    path: `${groupPath}/week`,
    notes: readNotes,
    open: openGroups,
    act: retryOr((page) => page.getByRole('button', { name: /期限切れの検査/ }).click()),
  },
  {
    name: 'グループ: 作る',
    method: 'POST',
    path: '/api/groups',
    notes: { ...sendNotes, offline: 'つながらないのでできません' },
    open: async (page) => {
      await openGroups(page);
      await button(page, 'グループを作る').click();
      await page.getByLabel('グループの名前').fill('作らない');
      await page.getByLabel('このグループでの自分の名前').fill('自分');
    },
    act: (page) => button(page, '作る').click(),
  },
  {
    name: 'グループ: リンクの作り直し',
    method: 'POST',
    path: `${groupPath}/invite`,
    notes: { ...sendNotes, offline: 'つながらないのでできません' },
    open: openGroup,
    act: async (page) => {
      await button(page, 'リンクを作り直す').click();
      await button(page, '作り直す').click();
    },
  },
  {
    name: 'グループ: 抜ける',
    method: 'DELETE',
    path: `${groupPath}/members/me`,
    notes: { ...sendNotes, offline: 'つながらないのでできません' },
    unsent: 102,
    open: openGroup,
    act: async (page) => {
      await button(page, 'グループを抜ける').click();
      await button(page, '抜ける').click();
    },
  },
  {
    name: 'グループ: 招待からの参加',
    method: 'POST',
    path: `${invitePath}/join`,
    notes: { ...sendNotes, offline: 'つながらないので参加できません' },
    query: `invite=${encodeURIComponent(group.invite_token)}`,
    open: (page) => page.getByLabel('このグループでの自分の名前').fill('自分'),
    act: (page) => button(page, '参加する').click(),
    // 入り直したあとに参加できるよう、招待は覚えたままにする。
    atLogin: async (page) =>
      check(
        'グループ: 招待からの参加: 401 のあとも招待を覚えている',
        (await page.getByText('ログインすると参加できます').count()) === 1,
      ),
  },
];

const browser = await chromium.launch({
  executablePath: process.env.CHROME ?? '/usr/bin/chromium',
  args: ['--no-sandbox'],
});
const errs = [];
const json = (status, body) => ({
  status,
  contentType: 'application/json',
  headers: { 'Access-Control-Allow-Origin': APP },
  body: JSON.stringify(body),
});

const run = async (c, page) => {
  const token = () => page.evaluate(() => localStorage.getItem('liftplan.token'));
  const login = page.getByRole('link', { name: 'GitHub でログイン' });

  // null なら本物の API に通す。
  let answer = null;
  let answered = 0;
  const matches = (url) =>
    url.origin === new URL(API).origin &&
    (c.path instanceof RegExp ? c.path.test(url.pathname) : url.pathname === c.path);
  await page.route(matches, async (route) => {
    if (answer === null || route.request().method() !== c.method) return route.fallback();
    answered++;
    return answer === 'offline'
      ? route.abort()
      : route.fulfill(json(answer, answer === 400 ? { error: REFUSED } : {}));
  });
  // インメモリの API は開発用の1人しか入れないので、未参加の応答は作る。
  await page.route(`${API}${invitePath}`, (route) =>
    route.fulfill(
      json(200, { group_id: group.id, name: group.name, member_count: 1, already_member: false }),
    ),
  );
  let blockLogs = c.unsent !== undefined;
  await page.route('**/api/set-logs', (route) =>
    blockLogs && route.request().method() === 'POST' ? route.abort() : route.fallback(),
  );

  // アプリの前に別のページを開いておく。戻りすぎるとそのページへ出る。
  await page.goto('data:text/html,<p>アプリの前のページ</p>');
  await page.goto(`${APP}/?${c.query ?? ''}#token=${TOKEN}`);
  await page.locator('button.set').first().waitFor();

  if (c.unsent !== undefined) {
    await page.locator('button.set:not(.set-done)').first().click();
    await page.fill('dialog input[inputmode=decimal]', String(c.unsent));
    await page.fill('dialog input[inputmode=numeric] >> nth=0', '4');
    await page.click('dialog >> text=記録する');
    await page.locator('dialog[open]').waitFor({ state: 'detached' });
  }

  await c.open(page);
  for (const a of [400, 500, 'offline']) {
    const before = answered;
    answer = a;
    await c.act(page);
    const label = a === 'offline' ? '圏外' : a;
    const told = await page
      .getByText(c.notes[a], { exact: true })
      .waitFor()
      .then(() => answered > before)
      .catch(() => false);
    check(
      `${c.name}: ${label}なら理由を出し、ログイン画面に戻らない`,
      told && (await login.count()) === 0 && (await token()) === TOKEN,
    );
    answer = null;
    await c.reset?.(page);
  }

  answer = 401;
  await c.act(page);
  const returned = await login
    .waitFor()
    // 余計に戻ると、ログイン画面が一瞬出てから前のページへ移る。
    .then(() => page.waitForTimeout(500))
    .then(() => page.url().startsWith(APP) && login.isVisible())
    .catch(() => false);
  // トークンが消えていなければ、401 が画面まで届いていない（検査のほうの誤り）。
  check(
    `${c.name}: 401 ならログイン画面に戻る`,
    returned,
    (await token()) === null ? '' : 'トークンが残っている',
  );
  await c.atLogin?.(page);

  if (c.unsent === undefined) return;
  check(
    `${c.name}: 401 のあと、ログイン画面に未送信の記録が1件と出る`,
    (await page.getByText('未送信の記録が 1 件あります').count()) === 1,
  );
  check(`${c.name}: 入り直す前は記録が届いていない`, (await todaysSets(c.unsent)).length === 0);
  // 認証から戻ると画面は読み直される。# だけの違いだと読み直されないので ? も変える。
  answer = null;
  blockLogs = false;
  await page.goto(`${APP}/?again#token=${TOKEN}`);
  let sent = [];
  for (let i = 0; i < 25 && sent.length === 0; i++) {
    await page.waitForTimeout(200);
    sent = await todaysSets(c.unsent);
  }
  check(`${c.name}: 入り直すと未送信の記録が1件届く`, sent.length === 1, `${sent.length}件`);
  for (const s of sent) {
    await fetch(`${API}/api/set-logs/${encodeURIComponent(s.id)}`, { method: 'DELETE', headers: auth });
  }
};

for (const c of cases) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  page.setDefaultTimeout(4000);
  page.on('pageerror', (e) => errs.push(`${c.name}: ${e.message}`));
  // 途中で止まっても、残りの検査まで進める。
  await run(c, page).catch((e) => check(`${c.name}: 最後まで進む`, false, e.message.split('\n')[0]));
  await context.close();
}

await fetch(`${API}${groupPath}/members/me`, { method: 'DELETE', headers: auth });
check('画面で例外が出ない', errs.length === 0, errs.join(' | '));

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} 通過`);
process.exit(failed.length ? 1 : 0);
