import { trpc } from "@/lib/trpc";
import { TRPCClientError } from "@trpc/client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getAllGuestTokens, removeGuestToken } from "@/lib/guestToken";
import { useAuth as useClerkAuth, useClerk } from "@clerk/clerk-react";

type UseAuthOptions = {
  redirectOnUnauthenticated?: boolean;
};

export function useAuth(options?: UseAuthOptions) {
  const { redirectOnUnauthenticated = false } = options ?? {};
  const utils = trpc.useUtils();
  const { signOut, openSignIn } = useClerk();
  const { getToken, isLoaded: clerkLoaded, isSignedIn, sessionId } = useClerkAuth();

  // Associate the application-session exchange with the actual Clerk session.
  const [exchangedSessionId, setExchangedSessionId] = useState<string | null>(null);
  const [exchangeError, setExchangeError] = useState<Error | null>(null);
  const sessionExchanged = Boolean(sessionId && exchangedSessionId === sessionId);

  // Exchange a real short-lived Clerk token for our app-owned JWT cookie.
  useEffect(() => {
    if (!clerkLoaded || !isSignedIn || !sessionId || sessionExchanged) return;
    let active = true;
    const controller = new AbortController();
    setExchangeError(null);

    (async () => {
      try {
        const token = await getToken();
        if (!active) return;
        if (!token) throw new Error("Clerk did not provide a session token. Please sign in again.");

        const res = await fetch("/api/auth/clerk-session", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          signal: controller.signal,
          body: JSON.stringify({ token }),
        });
        if (!res.ok) {
          throw new Error(res.status === 503
            ? "Authentication setup needed. The site owner must configure matching Clerk test keys on the server."
            : "Unable to establish your application session. Please sign in again.");
        }
        if (!active) return;
        setExchangedSessionId(sessionId);
        // Only the verified server cookie supplies application identity and roles.
        await utils.auth.me.invalidate();
      } catch (err) {
        if (!active) return;
        setExchangeError(err instanceof Error ? err : new Error("Clerk session exchange failed."));
        console.warn("[Auth] Clerk session exchange failed");
      }
    })();

    return () => {
      active = false;
      controller.abort();
    };
  }, [clerkLoaded, isSignedIn, sessionId, sessionExchanged, getToken, utils]);

  useEffect(() => {
    if (clerkLoaded && !isSignedIn) {
      setExchangedSessionId(null);
      setExchangeError(null);
    }
  }, [clerkLoaded, isSignedIn]);

  const meQuery = trpc.auth.me.useQuery(undefined, {
    retry: false,
    refetchOnWindowFocus: false,
    // Logged-out Clerk state still permits the existing real admin-secret login.
    enabled: clerkLoaded && (!isSignedIn || sessionExchanged),
  });

  const logoutMutation = trpc.auth.logout.useMutation({
    onSuccess: () => {
      utils.auth.me.setData(undefined, null);
    },
  });

  const logout = useCallback(async () => {
    try {
      await logoutMutation.mutateAsync();
    } catch (error: unknown) {
      if (
        error instanceof TRPCClientError &&
        error.data?.code === "UNAUTHORIZED"
      ) {
        // Already logged out on server side, continue.
      } else {
        console.warn("[Auth] Server logout error", error);
      }
    } finally {
      utils.auth.me.setData(undefined, null);
      setExchangedSessionId(null);
      setExchangeError(null);
      await signOut();
      await utils.auth.me.invalidate();
    }
  }, [logoutMutation, utils, signOut]);

  const state = useMemo(() => {
    // Do not expose cached identity from a different, unexchanged Clerk session.
    const user = (!isSignedIn || sessionExchanged) ? meQuery.data ?? null : null;
    return {
      user,
      loading: !clerkLoaded || Boolean(isSignedIn && !sessionExchanged && !exchangeError)
        || meQuery.isLoading || logoutMutation.isPending,
      error: exchangeError ?? meQuery.error ?? logoutMutation.error ?? null,
      isAuthenticated: Boolean(user),
    };
  }, [
    clerkLoaded,
    isSignedIn,
    sessionExchanged,
    exchangeError,
    meQuery.data,
    meQuery.error,
    meQuery.isLoading,
    logoutMutation.error,
    logoutMutation.isPending,
  ]);

  useEffect(() => {
    if (!redirectOnUnauthenticated || state.loading || isSignedIn) return;
    if (state.user || typeof window === "undefined") return;
    openSignIn();
  }, [redirectOnUnauthenticated, state.loading, isSignedIn, state.user, openSignIn]);

  // Auto-claim guest orders only after the server recognizes the real user.
  const claimMutation = trpc.orders.claimGuestOrders.useMutation();
  const hasClaimed = useRef(false);

  useEffect(() => {
    if (!state.isAuthenticated) {
      hasClaimed.current = false;
      return;
    }
    if (state.loading || hasClaimed.current) return;

    const tokens = getAllGuestTokens();
    if (tokens.length === 0) return;

    hasClaimed.current = true;
    const guestTokens = tokens.map((t) => t.guestToken);

    claimMutation.mutateAsync({ guestTokens }).then((result) => {
      if (result.claimed > 0) {
        tokens.forEach((t) => removeGuestToken(t.orderId));
        utils.orders.getUserOrders.invalidate();
        console.log(`[Auth] Claimed ${result.claimed} guest order(s)`);
      }
    }).catch((err) => {
      console.warn("[Auth] Failed to claim guest orders:", err);
      hasClaimed.current = false;
    });
  }, [state.isAuthenticated, state.loading]);

  return {
    ...state,
    openSignIn,
    refresh: () => meQuery.refetch(),
    logout,
  };
}
