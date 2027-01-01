// ログインの期限切れを、どの画面でも案内することを確かめる。
//
// 何もしていなければログイン画面に移る。入力中か休憩中なら画面を残し、帯で
// 知らせて、本人が押してから移る。見逃すと、ページを読み直すまで何を押しても
// 失敗する。逆に圏外や 5xx、入力の拒否で移ると、ジムで電波が切れるたびに
// 入り直しになる。
//
// 設定と初回の設定の期限切れは settings-check.mjs と onboarding-check.mjs が見る。
//
// 使い方は scripts/ui-check.mjs と同じ。ポートは APP= と API= で渡す。
// SHOTS=<ディレクトリ> を渡すと、案内が出た画面を残す。ONLY=<文字列> なら、
// 名前にそれを含む検査だけを回す。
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

const offlineNoReason = { 400: null, 403: null, 500: null, offline: null };
const sameNote = (n) => ({ 400: n, 403: n, 500: n });
const sendNotes = { 400: REFUSED, 403: REFUSED, 500: 'できませんでした（500）' };
const readNotes = {
  ...sameNote('読み込めませんでした'),
  offline: 'つながったら見られます',
};
const putNotes = {
  400: REFUSED,
  403: REFUSED,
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
    notes: { ...sameNote('使う種目を読めませんでした'), offline: '使う種目を読めませんでした' },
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
    kept: (page) => page.getByLabel('名前').inputValue(),
    want: '期限切れの検査',
  },
  {
    name: '種目: 直す',
    method: 'PUT',
    path: /^\/api\/exercises\/[^/]+$/,
    notes: putNotes,
    open: async (page) => {
      await openExercises(page);
      await button(page, 'サイドレイズを編集').click();
      await page.getByLabel('名前').fill('直した名前');
    },
    act: (page) => button(page, '保存').click(),
    kept: (page) => page.getByLabel('名前').inputValue(),
    want: '直した名前',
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
    kept: (page) => page.getByLabel('名前').inputValue(),
    want: 'サイドレイズ',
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
    kept: (page) => page.getByLabel('グループの名前').inputValue(),
    want: '作らない',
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
  // 招待から開いた詳細は、一覧を経た詳細と履歴の段の積まれ方が違う。段を数え
  // 間違えると、ログイン画面ではなくアプリの前のページへ出る。
  {
    name: 'グループ: 招待から開いた今週',
    method: 'GET',
    path: `${groupPath}/week`,
    notes: readNotes,
    query: `invite=${encodeURIComponent(group.invite_token)}`,
    already: true,
    open: async () => {},
    act: retryOr((page) => button(page, '見る').click()),
  },
  {
    name: 'グループ: 招待から開いた詳細でのリンクの作り直し',
    method: 'POST',
    path: `${groupPath}/invite`,
    notes: { ...sendNotes, offline: 'つながらないのでできません' },
    query: `invite=${encodeURIComponent(group.invite_token)}`,
    already: true,
    open: (page) => button(page, '見る').click(),
    act: async (page) => {
      await button(page, 'リンクを作り直す').click();
      await button(page, '作り直す').click();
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
    kept: (page) => page.getByLabel('このグループでの自分の名前').inputValue(),
    want: '自分',
    // 入り直したあとに参加できるよう、招待は覚えたままにする。
    atLogin: async (page) =>
      check(
        'グループ: 招待からの参加: 401 のあとも招待を覚えている',
        (await page.getByText('ログインすると参加できます').count()) === 1,
      ),
  },
];

const openHistory = (page) =>
  page.getByRole('navigation').getByRole('button', { name: '履歴', exact: true }).click();
const openToday = (page) => page.getByRole('navigation').getByRole('button', { name: /^今日/ }).click();

cases.push(
  {
    name: '今日: 記録の送信',
    method: 'POST',
    path: '/api/run-logs',
    notes: offlineNoReason,
    // 400 と 403 は「送れなかった記録」として別に扱うので、ここでは見ない。
    answers: [500, 'offline'],
    // ランは休憩を始めないので、送信が 401 になったときは何もしていない。
    open: async () => {},
    act: async (page) => {
      await recordRun(page);
    },
  },
  {
    name: '今日: ランの読み込み',
    method: 'GET',
    path: '/api/run-logs',
    notes: offlineNoReason,
    open: openHistory,
    act: openToday,
    reset: openHistory,
  },
  {
    name: '今日: 補助の差し替え',
    method: 'GET',
    path: '/api/sessions/substitute',
    notes: { ...sameNote('代わりを読み込めませんでした'), offline: 'オフラインでは出せません' },
    open: async () => {},
    act: (page) => button(page, '代替種目').first().click(),
  },
  {
    name: 'この先の予定',
    method: 'GET',
    path: '/api/sessions/forecast',
    notes: { ...sameNote('予定を読み込めませんでした'), offline: 'オフラインでは見られません' },
    open: async () => {},
    act: (page) => button(page, 'この先の予定を見る').click(),
    reset: openToday,
  },
  {
    name: '履歴: 推移',
    method: 'GET',
    path: '/api/stats',
    notes: { ...sameNote('推移を読めませんでした'), offline: '推移を読めませんでした' },
    open: async () => {},
    act: async (page) => {
      await openHistory(page);
      // 401 なら、開いただけでログイン画面に移っている。
      await button(page, '推移')
        .click({ timeout: 1000 })
        .catch(() => {});
    },
    reset: openToday,
  },
  {
    name: '履歴: 過去の月',
    method: 'GET',
    path: '/api/set-logs',
    notes: { ...sameNote('この月の記録を読めませんでした'), offline: 'この月の記録を読めませんでした' },
    open: openHistory,
    act: (page) => button(page, '前の月').click(),
    // 読めた月は取り直さないので、そのまま次の月へさかのぼる。
  },
  {
    name: '設定: アカウント',
    method: 'GET',
    path: '/api/account',
    notes: offlineNoReason,
    open: async () => {},
    act: (page) => page.click('header button[aria-label="設定"]'),
    reset: openToday,
  },
);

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

const fillSet = async (page, weight) => {
  await page.locator('button.set:not(.set-done)').first().click();
  await page.fill('dialog input[inputmode=decimal]', String(weight));
  await page.fill('dialog input[inputmode=numeric] >> nth=0', '4');
};
const recordSet = async (page, weight) => {
  await fillSet(page, weight);
  await page.click('dialog >> text=記録する');
  await page.locator('dialog[open]').waitFor({ state: 'detached' });
};
// 認証から戻ると画面は読み直される。# だけの違いだと読み直されないので ? も変える。
const signInAgain = (page) => page.goto(`${APP}/?again#token=${TOKEN}`);
const arrived = async (page, weight) => {
  for (let i = 0; i < 25; i++) {
    if ((await todaysSets(weight)).length > 0) break;
    await page.waitForTimeout(200);
  }
  return todaysSets(weight);
};
const forget = (sets) =>
  Promise.all(
    sets.map((s) =>
      fetch(`${API}/api/set-logs/${encodeURIComponent(s.id)}`, { method: 'DELETE', headers: auth }),
    ),
  );

const run = async (c, page) => {
  const token = () => page.evaluate(() => localStorage.getItem('liftplan.token'));
  const login = page.getByRole('link', { name: 'GitHub でログイン' });
  const expired = page.getByText('ログインが切れました');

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
      : route.fulfill(json(answer, answer === 400 || answer === 403 ? { error: REFUSED } : {}));
  });
  // インメモリの API は開発用の1人しか入れないので、未参加の応答は作る。
  await page.route(`${API}${invitePath}`, (route) =>
    route.fulfill(
      json(200, {
        group_id: group.id,
        name: group.name,
        member_count: 1,
        already_member: c.already === true,
      }),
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
    await recordSet(page, c.unsent);
    // 休憩中だと画面を残すので、止めておく。
    await button(page, 'やめる').click();
  }

  await c.open(page);
  for (const a of c.answers ?? [400, 403, 500, 'offline']) {
    const before = answered;
    answer = a;
    await c.act(page);
    const label = a === 'offline' ? '圏外' : a;
    // 理由を出さない読み込みは、応答が届いて描き直す時間だけ待つ。
    const told = await (
      c.notes[a] === null ? page.waitForTimeout(400) : page.getByText(c.notes[a], { exact: true }).waitFor()
    )
      .then(() => answered > before)
      .catch(() => false);
    check(
      `${c.name}: ${label}なら${c.notes[a] === null ? '' : '理由を出し、'}ログイン画面に戻らない`,
      told && (await login.count()) === 0 && (await expired.count()) === 0 && (await token()) === TOKEN,
    );
    answer = null;
    await c.reset?.(page);
  }

  answer = 401;
  await c.act(page);
  if (c.kept) {
    const told = await expired.waitFor().then(
      () => true,
      () => false,
    );
    check(
      `${c.name}: 入力中の 401 では画面を残して知らせる`,
      told && (await login.count()) === 0 && (await c.kept(page)) === c.want,
    );
    if (told) await button(page, 'ログインし直す').click();
  }
  const returned = await login
    .waitFor()
    // 余計に戻ると、ログイン画面が一瞬出てから前のページへ移る。
    .then(() => page.waitForTimeout(500))
    .then(() => page.url().startsWith(APP) && login.isVisible())
    .catch(() => false);
  // トークンが消えていなければ、401 が画面まで届いていない（検査のほうの誤り）。
  check(
    `${c.name}: ${c.kept ? '押すと' : '401 なら'}ログイン画面に戻る`,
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
  answer = null;
  blockLogs = false;
  await signInAgain(page);
  const sent = await arrived(page, c.unsent);
  check(`${c.name}: 入り直すと未送信の記録が1件届く`, sent.length === 1, `${sent.length}件`);
  await forget(sent);
};

// 記録中に切れる。1件目を送っている間に次のシートを開き、そこへ 401 が着く。
const midWorkout = async (page) => {
  const login = page.getByRole('link', { name: 'GitHub でログイン' });
  const expired = page.getByText('ログインが切れました');
  const dialog = page.locator('dialog[open]');
  const weight = page.locator('dialog input[inputmode=decimal]');
  const rest = page.getByText('休憩中');
  const startedAt = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('liftplan.rest.state') ?? '{}').startedAt);
  const shot = async (name) => {
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/expired-${name}.png` });
  };
  let expire = true;
  let refused = 0;
  let release = () => {};
  const gate = new Promise((done) => (release = done));
  await page.route(`${API}/**`, async (route) => {
    if (!expire) return route.fallback();
    const req = route.request();
    if (req.method() === 'POST' && req.url().endsWith('/api/set-logs')) await gate;
    else if (await page.evaluate(() => localStorage.getItem('liftplan.token') !== null))
      return route.fallback();
    refused++;
    return route.fulfill(json(401, {}));
  });
  await page.goto(`${APP}/#token=${TOKEN}`);
  await page.locator('button.set').first().waitFor();

  await recordSet(page, 103);
  const started = await startedAt();
  await fillSet(page, 93);
  release();
  const told = await expired.waitFor().then(
    () => true,
    () => false,
  );
  await page.waitForTimeout(500);
  await shot('sheet');
  check(
    '記録中: シートも入力も残る',
    told && (await dialog.count()) === 1 && (await weight.inputValue()) === '93',
  );
  check('記録中: 休憩タイマーは動き続ける', (await rest.count()) === 1 && (await startedAt()) === started);

  await page.click('dialog >> text=記録する');
  await dialog.waitFor({ state: 'detached' });
  await page.waitForTimeout(500);
  check(
    '記録中: シートを閉じても画面は替わらず、未送信が2件と出る',
    (await login.count()) === 0 && (await page.getByText('未送信の記録 2 件は').count()) === 1,
  );
  await shot('after-sheet');

  // 休憩を止めて何もしていない状態にしてから、裏の同期に何度も 401 を返す。
  await button(page, 'やめる').click();
  const before = refused;
  for (let i = 0; i < 4; i++) {
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await page.waitForTimeout(150);
  }
  await page.getByRole('navigation').getByRole('button', { name: '履歴', exact: true }).click();
  await button(page, '推移').waitFor();
  await page.waitForTimeout(300);
  check(
    '記録中: 裏で何度も 401 を受けても、案内は1つのままで画面は替わらない',
    refused > before + 1 && (await expired.count()) === 1 && (await login.count()) === 0,
    `${refused - before}回`,
  );
  check('記録中: 「つながりません」とは出ない', (await page.getByText('つながりません').count()) === 0);

  const signIn = button(page, 'ログインし直す');
  if (await signIn.count()) await signIn.click();
  check(
    '記録中: 入り直すときのログイン画面に未送信の記録が2件と出る',
    (await page
      .getByText('未送信の記録が 2 件あります')
      .waitFor()
      .then(() => login.count())
      .catch(() => 0)) === 1,
  );
  expire = false;
  await signInAgain(page);
  await arrived(page, 93);
  // もう一度開いても、送り直しで増えない。
  await page.reload();
  await page.locator('button.set').first().waitFor();
  await page.waitForTimeout(500);
  const sent = [await todaysSets(103), await todaysSets(93)];
  check(
    '記録中: 入り直すと2件がちょうど1回ずつ届く',
    sent.every((s) => s.length === 1),
    sent.map((s) => s.length).join(' と '),
  );
  check('記録中: 入り直すと案内は消える', (await expired.count()) === 0);
  await forget(sent.flat());
};

// 休憩していなくても、入力中なら画面を残す。休憩を始めない送信（体重かラン）を
// 1件止めておき、入力を始めてから 401 を返す。
const recordBodyWeight = async (page) => {
  await page.getByLabel('体重').fill('70');
  await button(page, '記録').click();
};
const recordRun = async (page) => {
  await button(page, 'ランを記録').click();
  await page.getByLabel('距離 (km)').fill('5');
  await page.getByLabel('分', { exact: true }).fill('25');
  await button(page, '記録する').click();
  await page.locator('dialog[open]').waitFor({ state: 'detached' });
};
const pickFromHistory = async (page) => {
  await openHistory(page);
  await button(page, '記録を足す').click();
};
const inDialog = (page, selector) => page.locator(`dialog[open] ${selector}`).first();
const inputs = [
  {
    name: '記録シート',
    first: recordBodyWeight,
    start: (page) => fillSet(page, 77),
    field: (page) => inDialog(page, 'input[inputmode=decimal]'),
    want: '77',
  },
  {
    name: 'ランのシート',
    first: recordBodyWeight,
    start: async (page) => {
      await button(page, 'ランを記録').click();
      await page.getByLabel('距離 (km)').fill('7');
    },
    field: (page) => page.getByLabel('距離 (km)'),
    want: '7',
  },
  {
    name: '種目を選ぶシート',
    first: recordBodyWeight,
    start: async (page) => {
      await pickFromHistory(page);
      await inDialog(page, 'input[type=search]').fill('ベンチ');
    },
    field: (page) => inDialog(page, 'input[type=search]'),
    want: 'ベンチ',
  },
  {
    name: '履歴のシート',
    first: recordBodyWeight,
    start: async (page) => {
      await pickFromHistory(page);
      await inDialog(page, 'section button').click();
      await inDialog(page, 'input[inputmode=decimal]').fill('52');
    },
    field: (page) => inDialog(page, 'input[inputmode=decimal]'),
    want: '52',
  },
  {
    name: '体重の欄',
    first: recordRun,
    start: (page) => page.getByLabel('体重').fill('71'),
    field: (page) => page.getByLabel('体重'),
    want: '71',
  },
];
const whileTyping = (i) => async (page) => {
  const expired = page.getByText('ログインが切れました');
  let release = () => {};
  const gate = new Promise((done) => (release = done));
  await page.route(/\/api\/(conditions|run-logs)$/, async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    await gate;
    return route.fulfill(json(401, {}));
  });
  await page.goto(`${APP}/#token=${TOKEN}`);
  await page.locator('button.set').first().waitFor();
  await i.first(page);
  await i.start(page);
  release();
  const told = await expired.waitFor().then(
    () => true,
    () => false,
  );
  check(`入力中: ${i.name}は、切れても入力が残る`, told && (await i.field(page).inputValue()) === i.want);
};

// 別のタブで入り直したあとに、前のトークンで送った要求の 401 が遅れて着く（#334）。
const lateReply = async (page) => {
  const OLD = 'old-token';
  const login = page.getByRole('link', { name: 'GitHub でログイン' });
  let held = 0;
  let release = () => {};
  const gate = new Promise((done) => (release = done));
  await page.route(`${API}/**`, async (route) => {
    if (route.request().headers().authorization !== `Bearer ${OLD}`) return route.fallback();
    held++;
    await gate;
    return route.fulfill(json(401, {}));
  });
  const setToken = (t) => page.evaluate((v) => localStorage.setItem('liftplan.token', v), t);
  await page.goto(`${APP}/#token=${TOKEN}`);
  await page.locator('button.set').first().waitFor();
  await setToken(OLD);
  await page.getByRole('navigation').getByRole('button', { name: '履歴', exact: true }).click();
  // 下の点は全体を読み直す。読み込みの失敗でもログアウトしないことを見る。
  await page.getByRole('navigation').getByRole('button').first().click();
  await page.waitForTimeout(500);
  await setToken(TOKEN);
  release();
  await page.waitForTimeout(800);
  check(
    '遅れた古い 401: 新しいトークンを消さず、ログイン画面にも移らない',
    held > 1 &&
      (await page.evaluate(() => localStorage.getItem('liftplan.token'))) === TOKEN &&
      (await login.count()) === 0 &&
      (await page.getByText('ログインが切れました').count()) === 0,
    `${held}件`,
  );
  await button(page, '推移').click();
  check(
    '遅れた古い 401: 新しいトークンで読み直し、失敗とは出ない',
    (await page.getByText('つながりません').count()) === 0 &&
      (await page.getByText('推移を読めませんでした').count()) === 0 &&
      (await page.getByText('推定1RM の推移').count()) === 1,
  );
};

// 帯が出ている間に、別のタブで入り直す。
const otherTab = async (page) => {
  const expired = page.getByText('ログインが切れました');
  const login = page.getByRole('link', { name: 'GitHub でログイン' });
  const today = page.locator('button.set').first();
  const gone = (locator) =>
    locator.waitFor({ state: 'detached' }).then(
      () => true,
      () => false,
    );
  let expire = true;
  let release = () => {};
  const gate = new Promise((done) => (release = done));
  let delivered = 0;
  await page.route(/\/api\/conditions$/, async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    if (!expire) {
      delivered++;
      return route.fallback();
    }
    await gate;
    return route.fulfill(json(401, {}));
  });
  await page.goto(`${APP}/#token=${TOKEN}`);
  await today.waitFor();
  await recordBodyWeight(page);
  await fillSet(page, 77);
  release();
  await expired.waitFor();
  expire = false;
  const other = await page.context().newPage();
  await other.goto(`${APP}/#token=${TOKEN}`);
  check('別のタブで入り直す: 帯が消える', await gone(expired));
  check(
    '別のタブで入り直す: 入力中の値は残る',
    (await inDialog(page, 'input[inputmode=decimal]').inputValue()) === '77',
  );
  for (let i = 0; i < 20 && delivered === 0; i++) await page.waitForTimeout(100);
  check('別のタブで入り直す: 未送信の記録が1回だけ届く', delivered === 1, `${delivered}回`);

  // ログイン画面に移ったあとでも、同じように入れる。
  await page.route(/\/api\/run-logs/, (route) => (expire ? route.fulfill(json(401, {})) : route.fallback()));
  await button(page, '閉じる').click();
  expire = true;
  await openHistory(page);
  await openToday(page);
  await login.waitFor();
  expire = false;
  await other.goto(`${APP}/?again#token=${TOKEN}`);
  check(
    '別のタブで入り直す: ログイン画面からも今日に戻る',
    await today.waitFor().then(
      () => true,
      () => false,
    ),
  );
};

const scenarios = [
  ...cases.map((c) => ({ name: c.name, body: (page) => run(c, page) })),
  ...inputs.map((i) => ({ name: `入力中: ${i.name}`, body: whileTyping(i) })),
  { name: '記録中', body: midWorkout },
  { name: '遅れた古い 401', body: lateReply },
  { name: '別のタブで入り直す', body: otherTab },
].filter((s) => s.name.includes(process.env.ONLY ?? ''));
for (const c of scenarios) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  page.setDefaultTimeout(4000);
  page.on('pageerror', (e) => errs.push(`${c.name}: ${e.message}`));
  // 途中で止まっても、残りの検査まで進める。
  await c.body(page).catch((e) => check(`${c.name}: 最後まで進む`, false, e.message.split('\n')[0]));
  await context.close();
}

await fetch(`${API}${groupPath}/members/me`, { method: 'DELETE', headers: auth });
check('画面で例外が出ない', errs.length === 0, errs.join(' | '));

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} 通過`);
process.exit(failed.length ? 1 : 0);
