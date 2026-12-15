"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { useAuth } from "./AuthProvider";

function StatusPanel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="app-shell">
      <div className="content">
        <section className="state-panel auth-status" role={title === "Checking sign-in…" ? "status" : "alert"}>
          <h2>{title}</h2>
          {children}
        </section>
      </div>
    </main>
  );
}

export default function AuthGuard({ children }: { children: ReactNode }) {
  const router = useRouter();
  const { status } = useAuth();

  useEffect(() => {
    if (status === "signed-out") router.replace("/login");
  }, [router, status]);

  if (status === "signed-in") return <>{children}</>;
  if (status === "unavailable") {
    return (
      <StatusPanel title="Sign-in isn't configured">
        <p>Add the Firebase web settings to frontend/.env.local to enable Google sign-in.</p>
        <Link className="text-link" href="/leaderboard">View the leaderboard</Link>
      </StatusPanel>
    );
  }
  if (status === "signed-out") return null;
  return (
    <StatusPanel title="Checking sign-in…">
      <p>Just a moment.</p>
    </StatusPanel>
  );
}
