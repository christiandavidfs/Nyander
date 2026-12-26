export const WEB_BASE_URL = process.env.EXPO_PUBLIC_WEB_URL || 'https://nyander-pets.netlify.app';

/** Latest installable APK. Override with EXPO_PUBLIC_APP_DOWNLOAD_URL (e.g. Play Store link later). */
export const APP_DOWNLOAD_URL = process.env.EXPO_PUBLIC_APP_DOWNLOAD_URL ||
  'https://expo.dev/artifacts/eas/YGlIYPoRZTqKKFCbpMH1BuzfGVOxg9frzqS3pqhwOng.apk';

/** Public link used in QR codes and share sheets: opens the chooser page (app or web). */
export function catShareLink(id: string): string {
  return `${WEB_BASE_URL}/c/${id}`;
}

/** Deep link that opens the cat profile directly inside the installed app. */
export function catDeepLink(id: string): string {
  return `nyander://cat/${id}`;
}
