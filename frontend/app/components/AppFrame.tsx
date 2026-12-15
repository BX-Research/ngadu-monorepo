"use client";

import type { ReactNode } from "react";
import AppHeader from "./AppHeader";
import AppNavigation from "./AppNavigation";
import { useAuth } from "./AuthProvider";

function ProfileNotice() {
  const { profileStatus, retryProfile } = useAuth();
  if (profileStatus !== "waiting" && profileStatus !== "retrying" && profileStatus !== "failed") return null;

  const busy = profileStatus === "retrying";
  return (
    <div className="profile-notice">
      <p role="status">
        We couldn’t load your profile. {profileStatus !== "failed" && "We’ll keep trying automatically."}
      </p>
      <button className="text-link" type="button" disabled={busy} onClick={retryProfile}>
        {busy ? "Retrying…" : "Retry now"}
      </button>
    </div>
  );
}

export default function AppFrame({ children, neutral = false }: { children: ReactNode; neutral?: boolean }) {
  return (
    <main className="app-shell">
      <AppHeader neutral={neutral} />
      <ProfileNotice />
      <div className="content">{children}</div>
      <AppNavigation />
    </main>
  );
}
