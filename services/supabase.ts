
import { createClient } from '@supabase/supabase-js';

const supabaseUrl = (window as any)._env_?.SUPABASE_URL || 'https://MISSING_PROJECT.supabase.co';
const supabaseAnonKey = (window as any)._env_?.SUPABASE_ANON_KEY || 'MISSING_KEY';

// Helper to determine if we should even attempt to connect
export const isSupabaseConfigured = () => {
  return !supabaseUrl.includes('MISSING_PROJECT') && !supabaseAnonKey.includes('MISSING_KEY');
};

export const supabase = createClient(supabaseUrl, supabaseAnonKey);
