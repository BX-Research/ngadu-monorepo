"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useAuth } from "../components/AuthProvider";

export default function LoginPage() {
  const { status, notice, signInWithGoogle } = useAuth();
  const router = useRouter();
  const [pending, setPending] = useState(false);

  useEffect(() => {
    if (status === "signed-in") router.replace("/");
  }, [status, router]);

  if (status === "signed-in") {
    return (
      <main className="app-shell">
        <div className="content">
          <section className="state-panel" role="status">
            <h2>Signing you in…</h2>
          </section>
        </div>
      </main>
    );
  }

  if (status === "unavailable") {
    return (
      <main className="app-shell">
        <div className="content">
          <section className="state-panel" role="alert">
            <h2>Google sign-in isn&apos;t configured</h2>
            <p>Add the Firebase web settings to frontend/.env.local, then reload this page.</p>
            <Link className="text-link" href="/leaderboard">View the leaderboard</Link>
          </section>
        </div>
      </main>
    );
  }

  return (
    <main className="app-shell login-shell">
      <section className="login-panel">
        <Link className="brand login-brand" href="/">ngadu.</Link>
        <h1>Sign in to Ngadu</h1>
        <p>Use your Google account to keep your profile and rating in one place.</p>
        {notice && <p className="login-error" role="alert">{notice}</p>}
        <button
          className="primary-button"
          type="button"
          disabled={pending || status === "loading"}
          onClick={() => {
            setPending(true);
            void signInWithGoogle().finally(() => setPending(false));
          }}
        >
          {pending ? "Opening Google…" : "Continue with Google"}
        </button>
        <Link className="text-link" href="/leaderboard">View the leaderboard without signing in</Link>
      </section>
    </main>
  );
}
