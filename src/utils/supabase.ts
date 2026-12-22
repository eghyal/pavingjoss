import { createClient } from '@supabase/supabase-js';

const metaEnv = import.meta.env;
const configuredUrl = metaEnv?.VITE_SUPABASE_URL?.trim();
const configuredKey = metaEnv?.VITE_SUPABASE_PUBLISHABLE_KEY?.trim();
export const isSupabaseConfigured = Boolean(configuredUrl && configuredKey);

// The ERP can run locally with its own SQLite storage and OTP.
export const supabaseUrl: string = configuredUrl || "http://127.0.0.1:1";
export const supabaseKey: string = configuredKey || "offline-local";

export const supabase = createClient(supabaseUrl, supabaseKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false,
    flowType: 'pkce',
  },
});

