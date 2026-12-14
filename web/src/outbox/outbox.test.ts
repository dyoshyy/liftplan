import { beforeEach, describe, expect, it } from 'vitest';
import 'fake-indexeddb/auto';
import { Outbox } from './outbox';
import type { QueueItem } from './db';
import { clearAll } from './db';

// ok は成功の応答。send を差し替えられるようにしてあるので、
// ネットワークを立てずに再送の規則を検査できる。
const ok = () => new Response('', { status: 200 });
const status = (code: number) => () => new Response('', { status: code });

/** recorder は送られたものを順に控える送信関数を作る。 */
function recorder(reply: (item: QueueItem) => Response = ok) {
  const sent: QueueItem[] = [];
  return {
    sent,
    send: async (item: QueueItem) => {
      sent.push(item);
      return reply(item);
    },
  };
}

/** tick はマクロタスクを数回まわす。IndexedDB の読み取りが挟まるので、
 *  マイクロタスクだけでは相手側が進まない。 */
const tick = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
};

const setLog = (id: string): QueueItem => ({
  path: '/api/set-logs',
  body: { logs: [{ id, date: '2026-09-07', exercise_id: 'bench', weight_kg: 100, reps: 8, rir: 2 }] },
});

describe('Outbox', () => {
  beforeEach(async () => {
    await clearAll();
  });

  it('積んだものを順に送り、送れたら待ち行列から外す', async () => {
    const r = recorder();
    const outbox = new Outbox(r.send);

    await outbox.enqueue(setLog('a'));
    await outbox.enqueue(setLog('b'));
    await outbox.flush();

    expect(r.sent.map((i) => (i.body as { logs: { id: string }[] }).logs[0]!.id)).toEqual(['a', 'b']);
    expect(await outbox.pendingCount()).toBe(0);
  });

  // 4xx は再送しても永久に通らない。残すと後続が全部詰まる。
  // ただし黙って消すと、記録したはずのものが無いことに気づけない。
  it('4xx は rejected へ移し、後続を通す', async () => {
    const r = recorder((item) =>
      (item.body as { logs: { id: string }[] }).logs[0]!.id === 'a'
        ? new Response('', { status: 400 })
        : new Response('', { status: 200 }),
    );
    const outbox = new Outbox(r.send);

    await outbox.enqueue(setLog('a'));
    await outbox.enqueue(setLog('b'));
    await outbox.flush();

    expect(await outbox.pendingCount()).toBe(0);
    expect(await outbox.rejected()).toHaveLength(1);
    expect(r.sent).toHaveLength(2);
  });

  // 5xx はやり直せば通る。捨てたら記録が消える。
  it('5xx は待ち行列に残し、そこで止める', async () => {
    const r = recorder(status(503));
    const outbox = new Outbox(r.send);

    await outbox.enqueue(setLog('a'));
    await outbox.enqueue(setLog('b'));
    await outbox.flush();

    expect(await outbox.pendingCount()).toBe(2);
    // 先頭で止める。後続を先に送ると、記録の順序が入れ替わる。
    expect(r.sent).toHaveLength(1);
    expect(await outbox.rejected()).toHaveLength(0);
  });

  it('電波が無いときは待ち行列を減らさない', async () => {
    const outbox = new Outbox(async () => {
      throw new TypeError('Failed to fetch');
    });

    await outbox.enqueue(setLog('a'));
    await outbox.flush();

    expect(await outbox.pendingCount()).toBe(1);
  });

  // 同時に2回 flush が走ると、同じ先頭を2回送って二重に記録される。
  //
  // 送信を手で止められるようにして「1件目が飛んでいる最中に」2本目の
  // flush を始める。止めないと、2本目が待ち行列を読み終える前に
  // 1件目が完了してしまい、重なりが起きないまま緑になる。
  it('1件目の送信中に始めた flush は何も送らない', async () => {
    let release: (res: Response) => void = () => {};
    const inFlight = new Promise<Response>((r) => {
      release = r;
    });
    let calls = 0;
    const outbox = new Outbox(async () => {
      calls++;
      return inFlight;
    });

    await outbox.enqueue(setLog('a'));
    await outbox.enqueue(setLog('b'));

    const first = outbox.flush();
    await tick(); // 1件目が send に入るまで進める

    const second = outbox.flush();
    await tick(); // 2本目が待ち行列を読みきるだけの余裕を与える

    expect(calls).toBe(1);

    release(ok());
    await Promise.all([first, second]);
  });

  it('rejected を消せる', async () => {
    const outbox = new Outbox(recorder(status(409)).send);
    await outbox.enqueue(setLog('a'));
    await outbox.flush();
    expect(await outbox.rejected()).toHaveLength(1);

    await outbox.clearRejected();
    expect(await outbox.rejected()).toHaveLength(0);
  });
});

describe('Outbox.enqueueAll', () => {
  beforeEach(async () => {
    await clearAll();
  });

  const idOf = (i: QueueItem) => (i.body as { logs: { id: string }[] }).logs[0]!.id;

  // 修正は「DELETE を積んでから同じIDで POST」の2件で表す。入れ替わると、
  // 消したはずの記録が残る。1回の書き込みにまとめても、積んだ順は保つ。
  it('渡した順に積み、その順に送る', async () => {
    const r = recorder();
    const outbox = new Outbox(r.send);

    await outbox.enqueueAll([setLog('a'), setLog('b'), setLog('c')]);
    await outbox.flush();

    expect(r.sent.map(idOf)).toEqual(['a', 'b', 'c']);
  });

  // 修正の DELETE だけが積まれて POST が積まれないと、直したつもりの記録が
  // 消える。書き込みは全部積むか、1件も積まないかのどちらかにする。
  // 2件目が積めないとき（保存できない値）に、1件目だけが残ってはいけない。
  it('1件でも積めなければ、1件も積まない', async () => {
    const outbox = new Outbox(ok as unknown as ConstructorParameters<typeof Outbox>[0]);
    const unsavable: QueueItem = { path: '/api/set-logs', body: () => 'IndexedDB に入らない' };

    await expect(outbox.enqueueAll([setLog('a'), unsavable])).rejects.toBeDefined();

    expect(await outbox.pendingCount()).toBe(0);
  });

  it('空なら何もしない', async () => {
    const outbox = new Outbox(recorder().send);

    await outbox.enqueueAll([]);

    expect(await outbox.pendingCount()).toBe(0);
  });
});

describe('Outbox.flush の同時呼び出し', () => {
  beforeEach(async () => {
    await clearAll();
  });

  // reload は flush を待ってから読み直す。送信中の flush に重ねて呼んだ
  // 2本目が即座に返ると、まだ送れていない状態で読み直してしまい、
  // 記録が消えたように見える。重ねた呼び出しも送り切りを待つこと。
  it('送信中に重ねた flush も送り切りを待つ', async () => {
    let release: (res: Response) => void = () => {};
    const inFlight = new Promise<Response>((r) => {
      release = r;
    });
    const outbox = new Outbox(async () => inFlight);
    await outbox.enqueue(setLog('a'));

    const first = outbox.flush();
    await tick(); // 送信に入るまで進める

    let secondDone = false;
    const second = outbox.flush().then(() => {
      secondDone = true;
    });
    await tick();
    expect(secondDone).toBe(false);

    release(ok());
    await Promise.all([first, second]);
    expect(await outbox.pendingCount()).toBe(0);
  });
});
