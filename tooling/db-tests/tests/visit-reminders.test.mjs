import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

const remindersUrl = new URL("../../../apps/mobile/src/lib/reminders.ts", import.meta.url);
const mockUrl = `data:text/javascript,${encodeURIComponent(`
  export const scheduled = new Map();
  export const writes = [];
  export const permission = { status: "granted", requests: 0 };
  export const SchedulableTriggerInputTypes = { DATE: "date" };
  export const setNotificationHandler = () => {};
  export const getPermissionsAsync = async () => ({ status: permission.status });
  export const requestPermissionsAsync = async () => {
    permission.requests++;
    return getPermissionsAsync();
  };
  export const getAllScheduledNotificationsAsync = async () => [...scheduled.values()];
  export const cancelScheduledNotificationAsync = async (id) => scheduled.delete(id);
  export const scheduleNotificationAsync = async (request) => {
    writes.push(request);
    scheduled.set(request.identifier, request);
  };
`)}`;
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "expo-notifications" && context.parentURL === remindersUrl.href) {
      return { url: mockUrl, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
const { cancelLegacyReminders, cancelVisitReminders, reconcileReminders, scheduleVisitReminders, visitReminderTime } =
  await import(remindersUrl.href);
const { scheduled, writes, permission } = await import(mockUrl);
hooks.deregister();

test("tee times use a full 24 elapsed hours across DST and skip a passed reminder window", () => {
  const teeTime = new Date("2026-11-01T09:00:00-08:00");
  const expected = new Date("2026-10-31T10:00:00-07:00");
  assert.deepEqual(visitReminderTime(teeTime, expected.getTime() - 1), expected);
  assert.equal(visitReminderTime(teeTime, expected.getTime()), null);
  assert.equal(visitReminderTime(new Date("invalid"), 0), null);
});

test("replaces old alerts with one 24-hour alert and keeps reconciliation idempotent", async () => {
  const at = new Date(Date.now() + 3 * 24 * 60 * 60_000);
  const visit = { id: "saved-round", at: at.toISOString(), place_name: "Bandon Dunes" };
  const expected = at.getTime() - 24 * 60 * 60_000;
  for (const identifier of [
    "visit-saved-round-evening", "visit-saved-round-leave", "visit-saved-round-4h",
    "visit-saved-round-24h", "visit-deleted-round-24h", "unrelated-alert",
  ]) {
    scheduled.set(identifier, { identifier, content: { data: {} } });
  }
  await cancelLegacyReminders();
  assert.deepEqual([...scheduled.keys()], [
    "visit-saved-round-24h", "visit-deleted-round-24h", "unrelated-alert",
  ]);
  await reconcileReminders([visit]);
  assert.deepEqual([...scheduled.keys()], ["visit-saved-round-24h", "unrelated-alert"]);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].trigger.date.getTime(), expected);
  assert.equal(writes[0].content.data.fireAt, expected);
  await reconcileReminders([visit]);
  assert.equal(writes.length, 1);
  assert.equal(permission.requests, 0);
  await cancelVisitReminders(visit.id);
  assert.deepEqual([...scheduled.keys()], ["unrelated-alert"]);
});

test("a new tee time skips the permission prompt inside 24 hours and honors denied permission", async () => {
  const now = Date.now();
  const tomorrow = new Date(now + 25 * 60 * 60_000);
  assert.equal(await scheduleVisitReminders("soon", "Near course", new Date(now + 60_000)), "too-soon");
  assert.equal(permission.requests, 0);
  permission.status = "denied";
  assert.equal(await scheduleVisitReminders("new", "New course", tomorrow), "permission-denied");
  assert.equal(scheduled.has("visit-new-24h"), false);
  permission.status = "granted";
  assert.equal(await scheduleVisitReminders("new", "New course", tomorrow), "scheduled");
  assert.equal(scheduled.get("visit-new-24h").trigger.date.getTime(), now + 60 * 60_000);
});
