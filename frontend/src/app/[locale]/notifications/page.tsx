'use client';

import { useCallback, useEffect, useState } from 'react';
import { Bell, CheckCheck, Inbox } from 'lucide-react';
import { DashboardLayout } from '@/components/DashboardLayout';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/dates';
import { cn } from '@/lib/cn';
import { PushOptIn } from '@/components/PushOptIn';
import { Button, Card, EmptyState, LoadingState, Badge, useToast } from '@/components/ui';

interface NotificationItem {
  id: number;
  title: string;
  body: string;
  channel: string;
  read_at: string | null;
  created_at: string;
}

function timeAgo(value: string): string {
  const diff = Date.now() - new Date(value).getTime();
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return formatDateTime(value);
}

/** In-app inbox. Push mirrors these entries; SMS and email are disabled. */
export default function NotificationsPage() {
  const toast = useToast();
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(() => {
    setLoading(true);
    api<NotificationItem[]>('/notifications')
      .then(setItems)
      .catch((err: Error) => toast.error('Could not load notifications', err.message))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const markRead = async (id: number) => {
    try {
      await api(`/notifications/${id}/read`, { method: 'POST' });
      setItems((current) =>
        current.map((item) =>
          item.id === id ? { ...item, read_at: new Date().toISOString() } : item
        )
      );
    } catch (err) {
      toast.error('Could not mark as read', (err as Error).message);
    }
  };

  const markAllRead = async () => {
    const unread = items.filter((item) => !item.read_at);
    await Promise.all(
      unread.map((item) =>
        api(`/notifications/${item.id}/read`, { method: 'POST' }).catch(() => undefined)
      )
    );
    toast.success('All notifications marked as read');
    load();
  };

  const unreadCount = items.filter((item) => !item.read_at).length;

  return (
    <DashboardLayout>
      <div className="page-header">
        <div>
          <h1 className="page-title">Notifications</h1>
          <p className="page-subtitle">
            {unreadCount > 0
              ? `${unreadCount} unread message${unreadCount === 1 ? '' : 's'}`
              : 'You are all caught up.'}
          </p>
        </div>
        {unreadCount > 0 && (
          <Button variant="secondary" onClick={markAllRead} icon={<CheckCheck size={16} />}>
            Mark all as read
          </Button>
        )}
      </div>

      <PushOptIn />

      {loading ? (
        <Card>
          <LoadingState />
        </Card>
      ) : items.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Inbox size={26} />}
            title="No notifications yet"
            description="Attendance, discipline, and fee updates will appear here."
          />
        </Card>
      ) : (
        <Card flush>
          <ul className="divide-y divide-ink-100">
            {items.map((item) => (
              <li
                key={item.id}
                className={cn(
                  'flex items-start gap-3 p-4 transition',
                  !item.read_at && 'bg-brand-50/40'
                )}
              >
                <span
                  className={cn(
                    'mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl',
                    item.read_at ? 'bg-ink-100 text-ink-400' : 'bg-brand-100 text-brand-600'
                  )}
                >
                  <Bell size={16} />
                </span>

                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-3">
                    <p className="text-sm font-semibold text-ink-900">{item.title}</p>
                    <span className="shrink-0 text-2xs text-ink-400">
                      {timeAgo(item.created_at)}
                    </span>
                  </div>
                  <p className="mt-0.5 text-sm text-ink-600">{item.body}</p>
                  {!item.read_at && (
                    <button
                      type="button"
                      onClick={() => markRead(item.id)}
                      className="mt-2 text-xs font-medium text-brand-600 hover:underline"
                    >
                      Mark as read
                    </button>
                  )}
                </div>

                {!item.read_at && (
                  <Badge tone="brand" className="shrink-0">
                    New
                  </Badge>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </DashboardLayout>
  );
}
