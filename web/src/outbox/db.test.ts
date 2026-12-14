import { describe, expect, it, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { add, count } from './db';

// 開くのに一度失敗した接続を掴み続けると、そのあとの保存が全部失敗する。
// 履歴からの追加は失敗を画面に出していなかったので、「同期済み」と
// 出ているのに再読み込みで記録が消える、という形で現れた。
// 失敗したら次に開き直せること。
describe('db', () => {
  it('開くのに失敗しても、次は開き直す', async () => {
    const realOpen = indexedDB.open.bind(indexedDB);
    let first = true;
    const spy = vi.spyOn(indexedDB, 'open').mockImplementation((...args: Parameters<IDBFactory['open']>) => {
      if (first) {
        first = false;
        const req = { error: new Error('開けない') } as IDBOpenDBRequest;
        queueMicrotask(() => req.onerror?.(new Event('error')));
        return req;
      }
      return realOpen(...args);
    });
    try {
      await expect(add('queue', { path: '/api/set-logs' })).rejects.toBeDefined();
      await add('queue', { path: '/api/set-logs' });
      expect(await count('queue')).toBe(1);
    } finally {
      spy.mockRestore();
    }
  });
});
