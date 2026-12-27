/**
 * Auth — Convex Auth Integration
 *
 * Centralizes auth state via Convex Auth.
 * Components and routes only import from this file.
 */

import { createContext, useCallback, useContext, useEffect, type ReactNode } from "react";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { useAuthActions } from "@convex-dev/auth/react";
import { api } from "@/lib/convex";
import { identifyUser, resetAnalyticsUser } from "@/lib/analytics";

export type AuthUser = {
  id: string;
  email: string;
  name: string;
  avatarUrl?: string;
  role: string;
  plan: string;
};

type AuthState = {
  user: AuthUser | null;
  isLoading: boolean;
  isAuthenticated: boolean;
};

// iPads also report "Macintosh", but have a touch screen.
function isMac() {
  return navigator.userAgent.includes("Macintosh") && navigator.maxTouchPoints === 0;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const { isLoading: authLoading, isAuthenticated } = useConvexAuth();
  const { signOut } = useAuthActions();
  const identity = useQuery(api.viewer.getIdentity, isAuthenticated ? {} : "skip");
  const isLoading = authLoading || (isAuthenticated && identity === undefined);

  useEffect(() => {
    if (authLoading || !isAuthenticated || identity === undefined) {
      return;
    }

    if (identity === null) {
      void signOut();
    }
  }, [authLoading, identity, isAuthenticated, signOut]);

  const userId = identity?.id;
  const userEmail = identity?.email;
  useEffect(() => {
    if (userId && userEmail) identifyUser({ id: userId, email: userEmail });
  }, [userId, userEmail]);

  // The download reminder email only goes to people on a Mac.
  const recordPlatform = useMutation(api.emails.recordPlatform);
  useEffect(() => {
    if (!userId) return;
    void recordPlatform({ isMac: isMac() }).catch((error) => {
      console.error("[emails] recordPlatform failed", error);
    });
  }, [userId, recordPlatform]);

  return (
    <AuthContext.Provider
      value={{
        user: identity ?? null,
        isLoading,
        isAuthenticated: isAuthenticated && identity !== null,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): {
  user: AuthUser | null;
  isLoading: boolean;
  isAuthenticated: boolean;
} {
  const value = useContext(AuthContext);
  if (!value) {
    throw new Error("useAuth must be used within an AuthProvider.");
  }

  return value;
}

export function useSignIn() {
  const { signIn } = useAuthActions();
  return signIn;
}

export function useSignOut() {
  const { signOut } = useAuthActions();
  return useCallback(async () => {
    await signOut();
    resetAnalyticsUser();
  }, [signOut]);
}
