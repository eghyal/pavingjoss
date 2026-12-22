type GoogleIdentity = {
  initialize(options: {
    client_id: string;
    nonce: string;
    callback: (response: { credential?: string }) => void;
  }): void;
  renderButton(element: HTMLElement, options: {
    type: "standard";
    theme: "outline";
    size: "large";
    text: "continue_with";
    locale: "id";
    width: number;
  }): void;
};


let loading: Promise<GoogleIdentity> | undefined;

function identityApi() {
  return (window as Window & { google?: { accounts?: { id?: GoogleIdentity } } })
    .google?.accounts?.id;
}

export function loadShopGoogleIdentity(): Promise<GoogleIdentity> {
  const existing = identityApi();
  if (existing) return Promise.resolve(existing);
  loading ??= new Promise<GoogleIdentity>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    const finish = () => {
      window.clearTimeout(timeout);
      const api = identityApi();
      if (api) resolve(api);
      else {
        script.remove();
        reject(new Error("Google Identity Services tidak tersedia."));
      }
    };
    const timeout = window.setTimeout(finish, 5000);
    script.addEventListener("load", finish, { once: true });
    script.addEventListener("error", finish, { once: true });
    document.head.append(script);
  }).catch((error) => {
    loading = undefined;
    throw error;
  });
  return loading;
}

export function shopGoogleClientId(): string | undefined {
  const clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID?.trim();
  if (!clientId || window.location.protocol !== "https:") return undefined;
  const origins = String(import.meta.env.VITE_GOOGLE_ALLOWED_ORIGINS || "")
    .split(",").map((origin) => origin.trim()).filter(Boolean);
  return origins.length === 0 || origins.includes(window.location.origin) ? clientId : undefined;
}
