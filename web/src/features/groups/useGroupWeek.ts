import { useCallback, useEffect, useRef, useState } from 'react';
import { getJSON, Unauthorized } from '../../api/client';
import type { GroupWeek, InviteTokenResponse } from '../../api/types';
import { today } from '../../domain/date';
import { groupErrorMessage } from './groups';
import { sendGroupRequest } from './request';

export type GroupWeekState = {
  week: GroupWeek | null;
  /** 読めなかったときの一言。空なら出さない。 */
  error: string;
  /** 送って断られたときの一言。 */
  note: string;
  busy: boolean;
  reload: () => Promise<void>;
  rotate: () => Promise<void>;
  /** leave は抜けられたかを返す。 */
  leave: () => Promise<boolean>;
};

/**
 * useGroupWeek は1つのグループの今週と、そのグループへの操作を束ねる。
 *
 * onUnauthorized は描画をまたいで同じ関数を渡す。替わるたびに読み直すため。
 */
export function useGroupWeek(id: string, onUnauthorized: () => void): GroupWeekState {
  const [week, setWeek] = useState<GroupWeek | null>(null);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const base = `/api/groups/${encodeURIComponent(id)}`;

  // 別のグループへ移った直後に前の応答が着いても、上書きさせない。
  const latest = useRef(0);

  const reload = useCallback(async () => {
    const mine = ++latest.current;
    setWeek(null);
    setError('');
    try {
      const w = await getJSON<GroupWeek>(`${base}/week?date=${today()}`);
      if (mine === latest.current) setWeek(w);
    } catch (e) {
      if (e instanceof Unauthorized) onUnauthorized();
      else if (mine === latest.current) setError(groupErrorMessage(e));
    }
  }, [base, onUnauthorized]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const run = async <T>(path: string, method: string): Promise<T | null> => {
    setBusy(true);
    setNote('');
    const sent = await sendGroupRequest<T>(onUnauthorized, path, method);
    setBusy(false);
    if (!sent.ok) {
      setNote(sent.note);
      return null;
    }
    return sent.value;
  };

  const rotate = async () => {
    const res = await run<InviteTokenResponse>(`${base}/invite`, 'POST');
    if (res) setWeek((w) => (w ? { ...w, invite_token: res.invite_token } : w));
  };

  const leave = async () => (await run(`${base}/members/me`, 'DELETE')) !== null;

  return { week, error, note, busy, reload, rotate, leave };
}
