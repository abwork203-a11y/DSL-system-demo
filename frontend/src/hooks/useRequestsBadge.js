import { useCallback, useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { requestsApi } from '../api/endpoints';
import { useAuth } from '../context/AuthContext';
import { useLiveOrderEvents } from '../context/SocketContext';

// The number shown on the Requests link in the sidebar.
//  - Admin: requests waiting for approval, plus requests a rep declined since the
//    admin last opened the Requests page.
//  - Sales rep: requests waiting for their answer (the admin changed the order),
//    plus requests approved or rejected since they last opened the Requests page.
// It refreshes when the signed-in user changes, when you move between pages, when
// the tab regains focus, every minute, and instantly on a live request event.

const seenKey = (userId) => `ledgerone_requests_seen_${userId}`;

function readSeen(userId) {
  try {
    return Number(localStorage.getItem(seenKey(userId))) || 0;
  } catch {
    return 0;
  }
}

function writeSeen(userId) {
  try {
    localStorage.setItem(seenKey(userId), String(Date.now()));
  } catch {
    // storage blocked: the badge just won't remember what was seen
  }
}

const after = (iso, ms) => !!iso && new Date(iso).getTime() > ms;

export default function useRequestsBadge() {
  const { user, isAdmin } = useAuth();
  const { pathname } = useLocation();
  const [count, setCount] = useState(0);

  const onRequestsPage = pathname.startsWith('/requests');
  const userId = user?.id;

  const refresh = useCallback(async () => {
    if (!userId) {
      setCount(0);
      return;
    }
    try {
      // Someone looking at the page has seen everything on it, but a request that
      // still needs an answer keeps counting until it is answered.
      const seen = onRequestsPage ? Date.now() : readSeen(userId);
      if (onRequestsPage) writeSeen(userId);

      if (isAdmin) {
        const [pending, declined] = await Promise.all([
          requestsApi.list({ status: 'pending', page: 1, pageSize: 1 }),
          requestsApi.list({ status: 'declined', page: 1, pageSize: 50 }),
        ]);
        const unseenDeclined = (declined.data.data || []).filter((r) => after(r.declined_at, seen)).length;
        setCount((pending.data.pagination?.total ?? 0) + unseenDeclined);
        return;
      }

      const res = await requestsApi.list({ mine: 'true', page: 1, pageSize: 50 });
      const rows = res.data.data || [];
      const awaiting = rows.filter((r) => r.status === 'awaiting_rep').length;
      const unseen = rows.filter(
        (r) => r.status !== 'awaiting_rep' && ['approved', 'rejected'].includes(r.status) && after(r.reviewed_at, seen)
      ).length;
      setCount(awaiting + unseen);
    } catch {
      // A failed check shouldn't show an error toast for a decoration; try again next time.
    }
  }, [userId, isAdmin, onRequestsPage]);

  useEffect(() => { refresh(); }, [refresh, pathname]);

  useEffect(() => {
    const timer = setInterval(refresh, 60_000);
    const onVisible = () => { if (document.visibilityState === 'visible') refresh(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [refresh]);

  useLiveOrderEvents(refresh);

  return count;
}
