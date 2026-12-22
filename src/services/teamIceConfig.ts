import { createHmac } from "node:crypto";

export function teamIceConfig(userId: string, now = Date.now(), env = process.env) {
  const stun = (env.STUN_URLS ?? "stun:stun.cloudflare.com:3478")
    .split(",").map((url) => url.trim()).filter((url) => /^stuns?:[^\s]+$/i.test(url));
  const turn = (env.TURN_URLS ?? "")
    .split(",").map((url) => url.trim()).filter((url) => /^turns?:[^\s]+$/i.test(url));
  const secret = env.TURN_SHARED_SECRET?.trim();
  const configuredTtl = Number(env.TURN_TTL_SECONDS || 14400);
  const ttl = Number.isSafeInteger(configuredTtl)
    ? Math.max(600, Math.min(86400, configuredTtl)) : 14400;
  const expiresAt = Math.floor(now / 1000) + ttl;
  const iceServers: { urls: string[]; username?: string; credential?: string }[] =
    stun.length ? [{ urls: stun }] : [];
  if (turn.length && secret && secret.length >= 32) {
    const username = `${expiresAt}:${encodeURIComponent(userId)}`;
    iceServers.push({
      urls: turn,
      username,
      // The coturn TURN REST API specifies a base64-encoded HMAC-SHA1 credential.
      credential: createHmac("sha1", secret).update(username).digest("base64"),
    });
  }
  return {
    iceServers,
    relayAvailable: iceServers.some((server) => Boolean(server.credential)),
    expiresAt: new Date(expiresAt * 1000).toISOString(),
  };
}
