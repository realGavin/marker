import React, { createContext, useContext, useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { useRouter } from "expo-router";
import { getSupabase } from "../lib/supabase";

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
export function useRequireSignIn() {
  const { session } = useAuth();
  const router = useRouter();
  return (why?: string): boolean => {
    if (session) return true;
    router.push({ pathname: "/sign-in", params: why ? { why } : {} });
    return false;
  };
}
