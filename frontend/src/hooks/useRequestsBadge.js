import { useCallback, useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { requestsApi } from '../api/endpoints';
import { useAuth } from '../context/AuthContext';
import { useLiveOrderEvents } from '../context/SocketContext';

// The number shown on the Requests link in the sidebar.
//  - Admin: how many requests are waiting for approval. It stays until they are handled.
//  - Sales rep: how many of their own requests were approved or rejected since they
//    last opened the Requests page. Opening the page clears it.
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
      if (isAdmin) {
        const res = await requestsApi.list({ status: 'pending', page: 1, pageSize: 1 });
        setCount(res.data.pagination?.total ?? 0);
        return;
      }

      // A rep who is looking at the page has, by definition, seen everything on it.
      if (onRequestsPage) {
        writeSeen(userId);
        setCount(0);
        return;
      }

      const res = await requestsApi.list({ mine: 'true', page: 1, pageSize: 50 });
      const seen = readSeen(userId);
      const unseen = (res.data.data || []).filter(
        (r) => r.reviewed_at && new Date(r.reviewed_at).getTime() > seen
      );
      setCount(unseen.length);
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
