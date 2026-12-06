import { getLabRuntime } from "@/features/sync-lab/runtime";
import { authClient } from "@/lib/auth-client";
import { syncService } from "@/lib/sync-service";

/**
 * Leaves for Google's sign-in, which returns to the app's start. The sync
 * controller is told just before the page leaves, so the page it returns to
 * waits for the session check instead of showing a signed-out view; a
 * sign-in that cannot start (offline, say) leaves no such mark. Throws
 * when the sign-in cannot start.
 */
export async function signInWithGoogle(): Promise<void> {
  if (getLabRuntime()) return;
  const { data, error } = await authClient.signIn.social({
    provider: "google",
    callbackURL: window.location.origin,
    disableRedirect: true,
  });
  const url = data && "url" in data ? data.url : undefined;
  if (error || !url)
    throw new Error(error?.message || "Google sign-in failed");
  syncService.controller.beginSignIn();
  window.location.assign(url);
}
