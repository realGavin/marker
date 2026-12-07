import * as Notifications from "expo-notifications";

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

export const VISIT_REMINDER_LEAD_MS = 24 * 60 * 60 * 1000;
const LEGACY_TAGS = ["evening", "leave", "4h"] as const;
const VISIT_REMINDER_ID = /^visit-(.+)-(24h|evening|leave|4h)$/;

export function visitReminderTime(at: Date, now = Date.now()): Date | null {
  const fireAt = at.getTime() - VISIT_REMINDER_LEAD_MS;
  return fireAt > now ? new Date(fireAt) : null;
}

function reminderId(visitId: string) {
  return `visit-${visitId}-24h`;
}

async function scheduleReminder(visitId: string, placeName: string, at: Date, fireAt: Date) {
  const dateTime = at.toLocaleString([], {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  await Notifications.scheduleNotificationAsync({
    identifier: reminderId(visitId),
    content: {
      title: `Tee time at ${placeName}`,
      body: dateTime,
      sound: true,
      // Expo's native trigger shape doesn't reliably expose the absolute time.
      data: { fireAt: fireAt.getTime() },
    },
    trigger: {
      type: Notifications.SchedulableTriggerInputTypes.DATE,
      date: fireAt,
    },
  });
}

export async function scheduleVisitReminders(
  visitId: string,
  placeName: string,
  at: Date,
): Promise<"scheduled" | "too-soon" | "permission-denied"> {
  if (!visitReminderTime(at)) return "too-soon";
  const { status } = await Notifications.requestPermissionsAsync();
  if (status !== "granted") return "permission-denied";
  const fireAt = visitReminderTime(at);
  if (!fireAt) return "too-soon";
  await scheduleReminder(visitId, placeName, at, fireAt);
  return "scheduled";
}

function cancelReminder(identifier: string) {
  return Notifications.cancelScheduledNotificationAsync(identifier).catch(() => {});
}

export async function cancelVisitReminders(visitId: string): Promise<void> {
  await cancelReminder(reminderId(visitId));
  for (const tag of LEGACY_TAGS) await cancelReminder(`visit-${visitId}-${tag}`);
}

/** Clear obsolete alarms on launch even when visit data is unavailable. */
export async function cancelLegacyReminders(): Promise<void> {
  const scheduled = await Notifications.getAllScheduledNotificationsAsync();
  for (const notification of scheduled) {
    const match = VISIT_REMINDER_ID.exec(notification.identifier);
    if (match && match[2] !== "24h") await cancelReminder(notification.identifier);
  }
}

/** Keep a single dated alert per saved tee time without prompting for permission. */
export async function reconcileReminders(
  visits: ReadonlyArray<{ id: string; at: string; place_name: string }>,
): Promise<void> {
  const scheduled = await Notifications.getAllScheduledNotificationsAsync();
  const visitsById = new Map(visits.map((visit) => [visit.id, visit]));
  const scheduledFireTimes = new Map<string, unknown>();
  for (const notification of scheduled) {
    const match = VISIT_REMINDER_ID.exec(notification.identifier);
    if (!match) continue;
    const visit = visitsById.get(match[1]!);
    if (match[2] !== "24h" || !visit || !visitReminderTime(new Date(visit.at))) {
      await cancelReminder(notification.identifier);
    } else {
      scheduledFireTimes.set(notification.identifier, notification.content.data?.fireAt);
    }
  }

  const { status } = await Notifications.getPermissionsAsync();
  if (status !== "granted") return;

  for (const visit of visits) {
    const at = new Date(visit.at);
    const fireAt = visitReminderTime(at);
    if (fireAt && scheduledFireTimes.get(reminderId(visit.id)) !== fireAt.getTime()) {
      await scheduleReminder(visit.id, visit.place_name, at, fireAt);
    }
  }
}

export async function cancelAllVisitReminders(): Promise<void> {
  try {
    const scheduled = await Notifications.getAllScheduledNotificationsAsync();
    for (const notification of scheduled) {
      if (notification.identifier.startsWith("visit-")) await cancelReminder(notification.identifier);
    }
  } catch {
    /* notifications unavailable */
  }
}
