/** Sends authenticated post-write hints to the Cloudflare push Worker without blocking saves. */
import type { HouseholdState } from './household.ts';
import type { FirebaseHouseholdSession } from './householdSession.ts';
import type { NotebookItem, NotebookState } from './notebookDomain.ts';

export type PushNotifyEvent = 'meal' | 'notebook';

export function mealSelectionChanged(before: HouseholdState, after: HouseholdState): boolean {
  const prevMeal = before.currentMeal;
  const nextMeal = after.currentMeal;
  const prevIds = prevMeal?.selectedRecipeIds ?? [];
  const nextIds = nextMeal?.selectedRecipeIds ?? [];
  if (!prevIds.length && !nextIds.length) return false;
  return prevMeal?.mealId !== nextMeal?.mealId || JSON.stringify(prevIds) !== JSON.stringify(nextIds);
}

function notebookItemSignature(item: NotebookItem | undefined): string {
  if (!item || item.status !== 'active') return '';
  const urgent = item.priority === 'urgent' ? '1' : '0';
  const due = item.dueDate ?? '';
  return urgent === '1' || due ? `${urgent}:${due}` : '';
}

export function notebookNotificationRelevant(before: NotebookState, after: NotebookState): boolean {
  const ids = new Set([...Object.keys(before.items), ...Object.keys(after.items)]);
  for (const id of ids) {
    if (notebookItemSignature(before.items[id]) !== notebookItemSignature(after.items[id])) return true;
  }
  return false;
}

export async function notifyPushWorker(
  session: Pick<FirebaseHouseholdSession, 'auth'>,
  workerUrl: string | undefined,
  event: PushNotifyEvent,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  const rawUrl = workerUrl?.trim();
  if (!rawUrl) return false;
  let endpoint: URL;
  try {
    endpoint = new URL('/notify', rawUrl);
  } catch {
    return false;
  }
  if (endpoint.protocol !== 'https:') return false;
  const user = session.auth?.currentUser;
  if (!user) return false;
  try {
    const token = await user.getIdToken();
    const response = await fetchImpl(endpoint.href, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ event }),
      keepalive: true,
    });
    return response.ok;
  } catch {
    return false;
  }
}
