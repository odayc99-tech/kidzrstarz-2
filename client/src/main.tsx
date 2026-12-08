import { trpc } from "@/lib/trpc";
import { UNAUTHED_ERR_MSG } from '@shared/const';
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { httpBatchLink, TRPCClientError } from "@trpc/client";
import { createRoot } from "react-dom/client";
import superjson from "superjson";
import { ClerkProvider } from "@clerk/clerk-react";
import App from "./App";
import { CLERK_AUTH_CONFIG, CLERK_PUBLISHABLE_KEY } from "./const";
import "./index.css";

const queryClient = new QueryClient();

const redirectToLoginIfUnauthorized = (error: unknown) => {
  if (!(error instanceof TRPCClientError)) return;
  if (typeof window === "undefined") return;
  const isUnauthorized = error.message === UNAUTHED_ERR_MSG;
  if (!isUnauthorized) return;
  // Clerk modal will handle sign-in; just reload to show it
  window.location.reload();
};

queryClient.getQueryCache().subscribe(event => {
  if (event.type === "updated" && event.action.type === "error") {
    const error = event.query.state.error;
    redirectToLoginIfUnauthorized(error);
    console.error("[API Query Error]", error);
  }
});

queryClient.getMutationCache().subscribe(event => {
  if (event.type === "updated" && event.action.type === "error") {
    const error = event.mutation.state.error;
    redirectToLoginIfUnauthorized(error);
    console.error("[API Mutation Error]", error);
  }
});

const trpcClient = trpc.createClient({
  links: [
    httpBatchLink({
      url: "/api/trpc",
      transformer: superjson,
      async fetch(input, init) {
        const response = await globalThis.fetch(input, {
          ...(init ?? {}),
          credentials: "include",
        });
        const contentType = response.headers.get("content-type") || "";
        if (!contentType.includes("application/json") && !response.ok) {
          throw new Error(
            "Server temporarily unavailable. Please refresh the page and try again."
          );
        }
        return response;
      },
    }),
  ],
});

queryClient.setDefaultOptions({
  queries: {
    retry: (failureCount, error) => {
      if (failureCount >= 3) return false;
      if (error instanceof TRPCClientError) {
        if (error.message === UNAUTHED_ERR_MSG) return false;
        if (error.data?.code === "BAD_REQUEST") return false;
        if (error.data?.code === "NOT_FOUND") return false;
        if (error.data?.code === "FORBIDDEN") return false;
      }
      return true;
    },
    retryDelay: (attemptIndex) => Math.min(1000 * 2 ** attemptIndex, 10000),
  },
});

createRoot(document.getElementById("root")!).render(
  CLERK_PUBLISHABLE_KEY ? (
    <ClerkProvider publishableKey={CLERK_PUBLISHABLE_KEY}>
      <trpc.Provider client={trpcClient} queryClient={queryClient}>
        <QueryClientProvider client={queryClient}>
          <App />
        </QueryClientProvider>
      </trpc.Provider>
    </ClerkProvider>
  ) : (
    <main className="min-h-screen bg-gradient-to-br from-purple-50 via-pink-50 to-orange-50 px-6 py-16 flex items-center justify-center">
      <section className="w-full max-w-xl rounded-3xl bg-white p-8 sm:p-12 shadow-xl border border-purple-100" aria-labelledby="auth-setup-heading">
        <p className="font-bold text-purple-600 mb-3">KidzRstarz</p>
        <h1 id="auth-setup-heading" className="text-3xl font-bold text-purple-950 mb-4">
          Sign-in setup needed
        </h1>
        <p className="text-gray-700 mb-4" role="alert">{CLERK_AUTH_CONFIG.error}</p>
        <p className="text-gray-600 leading-relaxed">
          The site owner needs to configure the production Clerk publishable key
          (<code>pk_live_</code>) as <code>VITE_CLERK_PUBLISHABLE_KEY</code>,
          configure the matching production instance's <code>CLERK_SECRET_KEY</code>
          (<code>sk_live_</code>) on the server, and rebuild the frontend.
          Sign-in is unavailable until this setup is complete. No substitute account has been activated.
        </p>
      </section>
    </main>
  )
);
