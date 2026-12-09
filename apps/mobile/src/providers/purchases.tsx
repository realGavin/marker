import React, { createContext, useContext, useEffect, useRef, useState } from "react";
import Purchases, { LOG_LEVEL, type CustomerInfo } from "react-native-purchases";
import { useAuth } from "./auth";

const KEY = process.env.EXPO_PUBLIC_REVENUECAT_KEY ?? "";
const ENTITLEMENT = "pro";

interface PurchasesState {
  isPro: boolean;
  ready: boolean;
  refresh: () => Promise<void>;
  logOut: () => Promise<void>;
}

const PurchasesContext = createContext<PurchasesState>({
  isPro: false,
  ready: false,
  refresh: async () => {},
  logOut: async () => {},
});

export function PurchasesProvider({ children }: { children: React.ReactNode }) {
  const { session } = useAuth();
  const [isPro, setIsPro] = useState(false);
  const [ready, setReady] = useState(false);

  const apply = (info: CustomerInfo) => {
    setIsPro(info.entitlements.active[ENTITLEMENT] !== undefined);
  };

  // Configure RevenueCat once, then follow the auth user with logIn/logOut so
  // one account's Pro never carries over to a guest or to another account.
  const configured = useRef(false);
  const userId = session?.user.id ?? null;
  useEffect(() => {
    if (!userId) {
      // Signed out: drop Pro immediately (no waiting on the network) and detach
      // RevenueCat from the previous account.
      setIsPro(false);
      setReady(false);
      if (KEY && configured.current) Purchases.logOut().catch(() => {});
      return;
    }
    if (!KEY) return;
    let cancelled = false;
    const listener = (info: CustomerInfo) => {
      if (!cancelled) apply(info);
    };
    setIsPro(false); // until this account's own entitlements arrive
    (async () => {
      try {
        if (!configured.current) {
          Purchases.setLogLevel(LOG_LEVEL.WARN);
          // appUserID = our auth user id, so the RevenueCat webhook can write the
          // server-side entitlements row for this user.
          Purchases.configure({ apiKey: KEY, appUserID: userId });
          configured.current = true;
          listener(await Purchases.getCustomerInfo());
        } else {
          listener((await Purchases.logIn(userId)).customerInfo);
        }
      } catch {
        /* offline — stays free until RevenueCat answers */
      }
      if (!cancelled) setReady(true);
    })();
    Purchases.addCustomerInfoUpdateListener(listener);
    return () => {
      cancelled = true;
      Purchases.removeCustomerInfoUpdateListener(listener);
    };
  }, [userId]);

  /** Detach RevenueCat from this account (call before deleting it). */
  const logOut = async () => {
    setIsPro(false);
    if (KEY && configured.current) await Purchases.logOut().catch(() => {});
  };

  const refresh = async () => {
    if (!KEY || !configured.current) return;
    try {
      apply(await Purchases.getCustomerInfo());
    } catch {
      /* offline — keep last known state */
    }
  };

  return (
    <PurchasesContext.Provider value={{ isPro, ready, refresh, logOut }}>
      {children}
    </PurchasesContext.Provider>
  );
}

export const usePurchases = () => useContext(PurchasesContext);
