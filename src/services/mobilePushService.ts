import { GoogleAuth } from "google-auth-library";
import db from "../db/database.ts";

const projectId = process.env.FCM_PROJECT_ID?.trim();
const credentialsJson = process.env.FCM_SERVICE_ACCOUNT_JSON?.trim();
const keyFilename = process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim();
let auth: GoogleAuth | undefined;

export function mobilePushEnabled() {
  return Boolean(projectId && /^[a-z][a-z0-9-]{4,39}$/.test(projectId) &&
    (credentialsJson || keyFilename));
}

export async function notifyIncomingCall(
  recipient: string,
  callId: string,
  expiresAtMs: number,
) {
  if (!mobilePushEnabled()) return;
  const targets = db.prepare(`
    SELECT device.token FROM mobile_push_devices device
    JOIN users ON users.id = device.user_id
    WHERE LOWER(TRIM(users.username)) = LOWER(TRIM(?))
      AND COALESCE(users.status, 'APPROVED') IN ('APPROVED', 'ACTIVE')
  `).all(recipient) as { token: string }[];
  if (!targets.length || expiresAtMs <= Date.now()) return;

  try {
    auth ??= new GoogleAuth({
      scopes: ["https://www.googleapis.com/auth/firebase.messaging"],
      ...(credentialsJson ? { credentials: JSON.parse(credentialsJson) } : { keyFilename }),
    });
    const accessToken = await auth.getAccessToken();
    if (!accessToken || expiresAtMs <= Date.now()) return;
    await Promise.allSettled(targets.map(async ({ token }) => {
      const ttl = Math.max(0, Math.ceil((expiresAtMs - Date.now()) / 1000));
      const response = await fetch(`https://fcm.googleapis.com/v1/projects/${projectId}/messages:send`, {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
        signal: AbortSignal.timeout(8000),
        body: JSON.stringify({
          message: {
            token,
            notification: { title: "Paving Joss ERP", body: "Incoming Team call" },
            data: { kind: "call", recipient, target: callId },
            android: { priority: "HIGH", ttl: `${ttl}s`, notification: { tag: callId } },
            apns: { headers: {
              "apns-push-type": "alert", "apns-priority": "10",
              "apns-expiration": String(Math.floor(expiresAtMs / 1000)),
              "apns-collapse-id": callId,
            }, payload: { aps: { sound: "default" } } },
          },
        }),
      });
      if (!response.ok) {
        const failure = await response.json().catch(() => null);
        if (failure?.error?.details?.some((detail: { errorCode?: string }) => detail.errorCode === "UNREGISTERED")) {
          db.prepare("DELETE FROM mobile_push_devices WHERE token = ?").run(token);
        } else {
          console.warn("[MobilePush] Delivery rejected", response.status);
        }
      }
    }));
  } catch {
    console.warn("[MobilePush] Call delivery unavailable");
  }
}
