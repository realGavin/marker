import React, { createContext, useContext, useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { usePathname, useRouter } from "expo-router";
import { getSupabase } from "../lib/supabase";
import { cancelAllVisitReminders } from "../lib/reminders";

interface AuthState {
  session: Session | null;
  loading: boolean;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthState>({
  session: null,
  loading: true,
  signOut: async () => {},
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const supabase = getSupabase();
    if (!supabase) {
      setLoading(false);
      return;
    }
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setLoading(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, s) => {
      setSession(s);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  const signOut = async () => {
    await cancelAllVisitReminders();
    await getSupabase()?.auth.signOut();
  };

  return (
    <AuthContext.Provider value={{ session, loading, signOut }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);

/**
 * Guests can browse the whole catalogue (courses, holes, conditions, rankings);
 * anything that writes to the golfer's own data needs an account. Call the
 * returned function at the top of such an action: it returns true when signed
 * in, otherwise opens the sign-in sheet (with `why` as its headline) and
 * returns false so the caller stops. After signing in, the sheet closes back
 * to where the golfer was.
 */
export function useRequireSignIn(onboardingReturn?: string) {
  const { session } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  return (why?: string): boolean => {
    if (session) return true;
    returnTo = onboardingReturn ?? pathname;
    router.push({ pathname: "/sign-in", params: why ? { why } : {} });
    return false;
  };
}

/**
 * Where a sign-in started. Existing accounts never need it (the sheet closes
 * back over the same screen), but a NEW account detours through onboarding,
 * which replaces the whole stack — the root gate sends them back here after.
 */
let returnTo: string | null = null;
export function takeReturnTo(): string | null {
  const r = returnTo;
  returnTo = null;
  return r;
}
