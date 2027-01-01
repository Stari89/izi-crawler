import { useCallback, useEffect, useState } from 'react';

import { useAppData } from './app/AppDataProvider';
import { type InviteLookUp, lookUpInvite } from './join-requests';

export type InviteLookUpState = { kind: 'idle' } | { kind: 'looking' } | InviteLookUp;

// Looks an invite code up while `enabled`, once, and holds the answer for as long as the screen
// is open: it is stored nowhere. `again` asks once more (after "no connection"). A look-up
// registers a device the server does not know, so `enabled` is false until the person asked.
export function useInviteLookUp(
  code: string | null,
  enabled: boolean,
): { state: InviteLookUpState; again: () => void } {
  const appData = useAppData();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ key: string; answer: InviteLookUp } | null>(null);
  const key = code !== null && enabled ? `${code} ${attempt}` : null;

  useEffect(() => {
    if (key === null || code === null) return;
    let isCurrent = true;
    lookUpInvite(appData, code).then(
      (answer) => {
        if (isCurrent) setResult({ key, answer });
      },
      () => {
        if (isCurrent) setResult({ key, answer: { kind: 'failed' } });
      },
    );
    return () => {
      isCurrent = false;
    };
  }, [appData, code, key]);

  const again = useCallback(() => setAttempt((n) => n + 1), []);
  if (key === null) return { state: { kind: 'idle' }, again };
  return { state: result?.key === key ? result.answer : { kind: 'looking' }, again };
}
