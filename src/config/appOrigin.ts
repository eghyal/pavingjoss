export function getAppOrigin(env: NodeJS.ProcessEnv = process.env): string | null {
  const configured = env.APP_URL?.trim();
  if (configured) return configured;

  if (env.ERP_MANAGED_HOSTING === "true" && env.RENDER === "true") {
    return env.RENDER_EXTERNAL_URL?.trim() || null;
  }

  return null;
}
