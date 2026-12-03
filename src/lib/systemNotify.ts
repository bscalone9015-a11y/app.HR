// Notifiche di sistema del browser / telefono (se il dispositivo le supporta e l'utente le ha permesse)

export type SystemPermission = NotificationPermission | 'unsupported';

export const systemPermission = (): SystemPermission => {
  try {
    return typeof Notification === 'undefined' ? 'unsupported' : Notification.permission;
  } catch {
    return 'unsupported';
  }
};

export async function requestSystemPermission(): Promise<SystemPermission> {
  try {
    if (typeof Notification === 'undefined') return 'unsupported';
    return await Notification.requestPermission();
  } catch {
    return 'unsupported';
  }
}

/** Mostra una notifica di sistema quando l'app non è in primo piano */
export function showSystemNotification(title: string, body: string, tag: string) {
  try {
    if (systemPermission() !== 'granted' || document.visibilityState === 'visible') return;
    new Notification(title, { body, tag });
  } catch {
    /* non disponibile (es. alcuni browser mobili senza service worker) */
  }
}
