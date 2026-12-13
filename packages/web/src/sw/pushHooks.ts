import { UUID_PATTERN, type PierPush } from "@pier/shared/protocol";
import { readBinding, updateBadge, type PushBinding } from "../pwa/pushBinding.ts";
import { pushTargetData, pushTargetOf, pushTargetPath, pushTargetTag } from "../pushTarget.ts";

/** What the lock screen shows when the device hides previews, or for a push this worker cannot place. */
export const PRIVATE_PUSH_TITLE = "Pier 有待处理事项";

export interface PushServiceWorkerScope {
  readonly registration: Pick<ServiceWorkerRegistration, "showNotification">;
  readonly navigator: Pick<Navigator, "setAppBadge" | "clearAppBadge">;
  readonly clients: {
    openWindow(url: string): Promise<unknown>;
    matchAll(options: { type: "window" }): Promise<readonly { postMessage(message: unknown, transfer: Transferable[]): void }[]>;
  };
  addEventListener(type: string, listener: (event: unknown) => void): void;
}

/**
 * Shows a push for this installation's signed-in person, and nothing for anyone else. One whose target this worker
 * does not know still shows, without its text, and opens the inbox: a later server may send kinds this worker
 * predates, and iOS can take back a subscription whose pushes show nothing.
 */
export async function showPush(sw: PushServiceWorkerScope, data: PierPush, binding: PushBinding | undefined) {
  if (!binding || typeof data !== "object" || data === null) return;
  const { actorId } = data;
  if (typeof actorId !== "string" || !UUID_PATTERN.test(actorId) || binding.actorId !== actorId || binding.installation !== data.installation) return;
  const target = pushTargetOf(data);
  const preview = binding.preview && target !== undefined;
  await sw.registration.showNotification(preview && typeof data.title === "string" ? data.title : PRIVATE_PUSH_TITLE, {
    ...(preview && typeof data.body === "string" && data.body !== "" ? { body: data.body } : {}),
    data: target === undefined ? { actorId } : pushTargetData(actorId, target), tag: pushTargetTag(target),
  });
  if (Number.isSafeInteger(data.badge) && data.badge >= 0) await updateBadge(sw.navigator, data.badge);
}

export function notificationPath(data: unknown): string {
  const target = pushTargetOf(data);
  const actorId = typeof data === "object" && data !== null && "actorId" in data ? data.actorId : undefined;
  return target !== undefined && typeof actorId === "string" && UUID_PATTERN.test(actorId)
    ? `/#/push/${actorId}/${pushTargetPath(target)}`
    : "/#/inbox";
}

export function registerPushHandlers(sw: PushServiceWorkerScope): void {
  sw.addEventListener("push", raw => {
    const event = raw as { data: { json(): PierPush } | null; waitUntil(promise: Promise<void>): void };
    if (event.data) {
      const payload = event.data.json();
      event.waitUntil(readBinding().then(binding => showPush(sw, payload, binding)));
    }
  });
  sw.addEventListener("notificationclick", raw => {
    const event = raw as { notification: Notification; waitUntil(promise: Promise<unknown>): void };
    event.notification.close();
    event.waitUntil(sw.clients.openWindow(notificationPath(event.notification.data)));
  });
  sw.addEventListener("pushsubscriptionchange", raw => {
    const event = raw as { waitUntil(promise: Promise<void>): void };
    event.waitUntil(sw.clients.matchAll({ type: "window" }).then(clients => {
      for (const client of clients) client.postMessage("pier:push-subscription-changed", []);
    }));
  });
}
