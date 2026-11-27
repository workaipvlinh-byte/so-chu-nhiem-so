import type { QueuedMutation } from '../types';
import { generateId } from './crypto';

const QUEUE_DB_NAME = 'edupulse_lan_offline_queue_v1';
const QUEUE_STORE = 'pending_mutations';
const QUEUE_KEY = 'queue_list';
const FALLBACK_KEY = 'edupulse_lan_offline_queue_fallback';

function openQueueDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(QUEUE_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(QUEUE_STORE)) {
        db.createObjectStore(QUEUE_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function getOfflineQueue(): Promise<QueuedMutation[]> {
  try {
    const db = await openQueueDb();
    const list = await new Promise<QueuedMutation[] | undefined>((resolve, reject) => {
      const tx = db.transaction(QUEUE_STORE, 'readonly');
      const req = tx.objectStore(QUEUE_STORE).get(QUEUE_KEY);
      req.onsuccess = () => resolve(req.result as QueuedMutation[] | undefined);
      req.onerror = () => reject(req.error);
    });
    db.close();
    if (Array.isArray(list)) return list;
  } catch {
    try {
      const raw = window.localStorage.getItem(FALLBACK_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed as QueuedMutation[];
      }
    } catch {
      // ignore
    }
  }
  return [];
}

async function saveQueue(items: QueuedMutation[]): Promise<void> {
  const bounded = items.slice(-100);
  try {
    const db = await openQueueDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(QUEUE_STORE, 'readwrite');
      tx.objectStore(QUEUE_STORE).put(bounded, QUEUE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    try {
      window.localStorage.setItem(FALLBACK_KEY, JSON.stringify(bounded));
    } catch {
      // ignore
    }
  }
}

export async function enqueueOfflineMutation(
  type: string,
  payload: Record<string, unknown> | undefined,
  label: string,
): Promise<QueuedMutation[]> {
  const current = await getOfflineQueue();
  const next: QueuedMutation[] = [
    ...current,
    {
      id: generateId('qmut'),
      type,
      payload,
      queuedAt: new Date().toISOString(),
      label,
    },
  ];
  await saveQueue(next);
  return next;
}

export async function removeOfflineMutation(id: string): Promise<QueuedMutation[]> {
  const current = await getOfflineQueue();
  const next = current.filter((item) => item.id !== id);
  await saveQueue(next);
  return next;
}

export async function clearOfflineQueue(): Promise<void> {
  await saveQueue([]);
}
