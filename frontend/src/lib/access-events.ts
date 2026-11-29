import { supabase } from "@/lib/supabase";

const API_BASE_URL =
  import.meta.env.DEV && import.meta.env.VITE_API_URL
    ? import.meta.env.VITE_API_URL
    : "/api/v1";

type AccessEvent = "login" | "logout" | "login_failed";

export async function reportAccessEvent(
  event: AccessEvent,
  options?: { email?: string; portal?: "client" | "admin" }
): Promise<void> {
  try {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (event !== "login_failed") {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (session?.access_token) {
        headers.Authorization = `Bearer ${session.access_token}`;
      }
    }
    await fetch(`${API_BASE_URL}/auth/access-event`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        event,
        email: options?.email,
        portal: options?.portal || "client",
      }),
    });
  } catch {
    // Access logging must never block sign-in or sign-out.
  }
}
