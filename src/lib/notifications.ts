import { Capacitor } from '@capacitor/core';

/**
 * Native push notification scheduler using @capacitor/local-notifications.
 * These notifications fire even when the app is CLOSED, locked, or in the background.
 * On Android they appear in the notification drawer just like a real alarm app.
 * On iOS they appear as a system banner with sound.
 */

// Dynamically import so web-only builds don't break if Capacitor is absent
let LocalNotifications: typeof import('@capacitor/local-notifications').LocalNotifications | null = null;

async function getPlugin() {
  // Capacitor's native plugin proxy is thenable; returning it from this async
  // helper on web causes Promise assimilation to call its unsupported .then().
  // Keep browser builds on the Web Notifications path instead.
  if (!Capacitor.isNativePlatform()) return null;
  if (LocalNotifications) return LocalNotifications;
  try {
    const mod = await import('@capacitor/local-notifications');
    LocalNotifications = mod.LocalNotifications;
    return LocalNotifications;
  } catch {
    return null;
  }
}

/** Returns true when running inside a real Capacitor native container (Android / iOS) */
function isNative(): boolean {
  return Capacitor.isNativePlatform();
}

/**
 * Request OS notification permission.
 * Must be called once after the user has interacted (e.g. tapped "Allow" in onboarding).
 */
export async function requestNativeNotificationPermission(): Promise<boolean> {
  const plugin = await getPlugin();
  if (!plugin) return false;
  try {
    const result = await plugin.requestPermissions();
    return result.display === 'granted';
  } catch {
    return false;
  }
}

/**
 * Schedule a medicine reminder as a native OS notification.
 * @param id      Unique integer ID (use medicine.id)
 * @param name    Medicine name, e.g. "Metformin"
 * @param dosage  Dosage string, e.g. "1 tablet"
 * @param food    Food instruction, e.g. "After food"
 * @param hour    0-23
 * @param minute  0-59
 */
export async function scheduleMedicineNotification(
  id: number,
  name: string,
  dosage: string,
  food: string,
  hour: number,
  minute: number,
  days: number[] = [0, 1, 2, 3, 4, 5, 6],
): Promise<boolean> {
  const plugin = await getPlugin();
  if (!plugin) return false;

  // Cancel any previous notification for this medicine first
  await cancelMedicineNotification(id);
  if (!days.length) return false;

  const idMapKey = 'arogyam-notification-id-map';
  let idMap: Record<string, number> = {};
  try { idMap = JSON.parse(localStorage.getItem(idMapKey) || '{}') as Record<string, number>; } catch { /* recover with a fresh map */ }
  let notificationBaseId = idMap[String(id)];
  if (!notificationBaseId) {
    let nextId = Number(localStorage.getItem('arogyam-notification-id-sequence')) || 1_000_000;
    if (nextId >= 250_000_000) nextId = 1_000_000;
    notificationBaseId = nextId;
    idMap[String(id)] = notificationBaseId;
    localStorage.setItem(idMapKey, JSON.stringify(idMap));
    localStorage.setItem('arogyam-notification-id-sequence', String(nextId + 1));
  }
  const nativeWeekdays = [2, 3, 4, 5, 6, 7, 1]; // App uses Monday=0; Capacitor uses Sunday=1.
  const notifications = days.map((day) => ({
    id: notificationBaseId * 8 + day + 1,
    title: 'Medicine reminder',
    body: 'Open Arogyam to view your reminder.',
    schedule: { on: { weekday: nativeWeekdays[day], hour, minute }, allowWhileIdle: true },
    sound: 'default',
    smallIcon: 'ic_launcher_foreground',
    iconColor: '#2E8B57',
    extra: { medicineId: id, medicineName: name, dosage, food },
    channelId: 'medicine-reminders-v2',
    // Avoid sending users into Android's special Alarms & reminders settings.
    isExactNotification: false,
    // Allow Android to use an inexact reminder when exact-alarm access is off.
    isExactMandatory: false,
    ongoing: false,
  }));

  try {
    await plugin.schedule({ notifications });
    return true;
  } catch (err) {
    console.warn('[Arogyam] Failed to schedule notification:', err);
    return false;
  }
}

/** Send one short native notification so the user can verify reminder sound and permission. */
export async function scheduleTestNotification(): Promise<boolean> {
  const plugin = await getPlugin();
  if (!plugin) return false;
  try {
    await plugin.cancel({ notifications: [{ id: 999998 }] });
    await plugin.schedule({
      notifications: [{
        id: 999998,
        title: 'Arogyam reminder test',
        body: 'Notifications and medicine reminder sound are ready.',
        schedule: { at: new Date(Date.now() + 3000), allowWhileIdle: true },
        sound: 'default',
        smallIcon: 'ic_launcher_foreground',
        iconColor: '#2E8B57',
        channelId: 'medicine-reminders-v2',
        isExactNotification: false,
        isExactMandatory: false,
      }],
    });
    return true;
  } catch (err) {
    console.warn('[Arogyam] Failed to schedule test notification:', err);
    return false;
  }
}

/**
 * Cancel a previously scheduled native notification for a medicine.
 */
export async function cancelMedicineNotification(id: number): Promise<void> {
  const plugin = await getPlugin();
  if (!plugin) return;
  try {
    const idMapKey = 'arogyam-notification-id-map';
    let idMap: Record<string, number> = {};
    try { idMap = JSON.parse(localStorage.getItem(idMapKey) || '{}') as Record<string, number>; } catch { /* ignore invalid map */ }
    const notificationBaseId = idMap[String(id)];
    const ids = notificationBaseId ? Array.from({ length: 7 }, (_, day) => notificationBaseId * 8 + day + 1) : [];
    // Old versions used millisecond timestamps, which exceed the Android int ID range.
    if (Number.isInteger(id) && id > 0 && id <= 2_147_483_647) ids.push(id);
    await plugin.cancel({ notifications: ids.map((notificationId) => ({ id: notificationId })) });
    delete idMap[String(id)];
    localStorage.setItem(idMapKey, JSON.stringify(idMap));
  } catch {
    // Ignore if notification didn't exist
  }
}

/**
 * Cancel ALL scheduled medicine notifications (call on full reset / profile delete).
 */
export async function cancelAllMedicineNotifications(): Promise<void> {
  const plugin = await getPlugin();
  if (!plugin) return;
  try {
    const pending = await plugin.getPending();
    if (pending.notifications.length > 0) {
      await plugin.cancel({ notifications: pending.notifications.map((n) => ({ id: n.id })) });
    }
  } catch {
    // Ignore
  }
}

/**
 * Create the Android notification channel for medicine reminders.
 * Must be called once at app startup on Android (safe to call on iOS too).
 */
export async function createMedicineNotificationChannel(): Promise<void> {
  const plugin = await getPlugin();
  if (!plugin || !isNative()) return;
  try {
    // Only available on Android
    const p = plugin as unknown as {
      createChannel?: (ch: object) => Promise<void>;
    };
    if (typeof p.createChannel === 'function') {
      await p.createChannel({
        id: 'medicine-reminders-v2',
        name: 'Arogyam Medicine Reminders',
        description: 'Daily medicine alarm reminders from Arogyam',
        importance: 5,         // IMPORTANCE_HIGH — shows as heads-up popup
        visibility: 0,         // VISIBILITY_PRIVATE — hide health details on lock screen
        sound: 'default',
        vibration: true,
        lights: true,
        lightColor: '#2E8B57',
      });
    }
  } catch {
    // Ignore channel creation errors on non-Android
  }
}

/** Schedule private, one-shot reminders for an appointment. */
export async function scheduleAppointmentNotifications(id: number, date: string, time: string, reminderMinutes: number): Promise<boolean> {
  const plugin = await getPlugin();
  if (!plugin || !isNative()) return false;
  try {
    const permission = await plugin.checkPermissions();
    if (permission.display !== 'granted' && !(await requestNativeNotificationPermission())) return false;
  } catch { return false; }
  await cancelAppointmentNotifications(id);
  if (!reminderMinutes) return true;
  const appointmentTime = new Date(`${date}T${time}`).getTime();
  const now = Date.now();
  const offsets = reminderMinutes === 1500 ? [1440, 60] : [reminderMinutes];
  const notifications = offsets.map((minutes, index) => ({
    id: 800_000_000 + (Math.abs(id) % 10_000_000) * 2 + index,
    title: 'Upcoming health appointment',
    body: 'You have an appointment soon. Open Arogyam to see details.',
    schedule: { at: new Date(appointmentTime - minutes * 60_000), allowWhileIdle: true },
    sound: 'default', smallIcon: 'ic_launcher_foreground', iconColor: '#2E8B57',
    channelId: 'medicine-reminders-v2', isExactNotification: false, isExactMandatory: false,
  })).filter((item) => item.schedule.at.getTime() > now);
  if (!notifications.length) return true;
  try { await plugin.schedule({ notifications }); return true; }
  catch (err) { console.warn('[Arogyam] Failed to schedule appointment reminder:', err); return false; }
}

/** Rebuild saved daily reminders after a native app restart when access is already granted. */
export async function rescheduleMedicineNotifications(medicines: Array<{ id: number; name: string; dosage: string; food: string; time: string; scheduleDays: number[]; paused: boolean }>): Promise<void> {
  const plugin = await getPlugin();
  if (!plugin || !isNative()) return;
  try { if ((await plugin.checkPermissions()).display !== 'granted') return; } catch { return; }
  await createMedicineNotificationChannel();
  for (const medicine of medicines) {
    if (medicine.paused) { await cancelMedicineNotification(medicine.id); continue; }
    const [hour = '0', minute = '0'] = medicine.time.split(':');
    await scheduleMedicineNotification(medicine.id, medicine.name, medicine.dosage, medicine.food, Number(hour), Number(minute), medicine.scheduleDays);
  }
}

export async function cancelAppointmentNotifications(id: number): Promise<void> {
  const plugin = await getPlugin();
  if (!plugin) return;
  try { await plugin.cancel({ notifications: [0, 1].map((index) => ({ id: 800_000_000 + (Math.abs(id) % 10_000_000) * 2 + index })) }); } catch { /* ignore missing reminders */ }
}

/**
 * Listen for a notification being tapped by the user and open the app.
 * Returns a cleanup function.
 */
export async function listenForNotificationTap(
  onTap: (medicineId: number, medicineName: string) => void,
): Promise<() => void> {
  const plugin = await getPlugin();
  if (!plugin) return () => {};
  try {
    const listener = await plugin.addListener('localNotificationActionPerformed', (action) => {
      const extra = action.notification.extra as { medicineId?: number; medicineName?: string } | undefined;
      if (extra?.medicineId !== undefined) {
        onTap(extra.medicineId, extra.medicineName ?? '');
      }
    });
    return () => { listener.remove().catch(() => {}); };
  } catch {
    return () => {};
  }
}
