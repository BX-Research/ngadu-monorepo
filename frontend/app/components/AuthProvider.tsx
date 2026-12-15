"use client";

import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut as firebaseSignOut,
  type User,
} from "firebase/auth";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { authErrorMessage } from "../lib/authErrors";
import { getFirebaseAuth } from "../lib/firebase";
import { fetchProfile, type Profile } from "../lib/me";
import { startProfileSync, type ProfileSyncState } from "../lib/profileSync";

export type AuthStatus = "loading" | "signed-out" | "signed-in" | "unavailable";

type AuthContextValue = {
  status: AuthStatus;
  user: User | null;
  profile: Profile | null;
  profileStatus: ProfileSyncState["status"] | null;
  retryProfile: () => void;
  notice: string | null;
  signInWithGoogle: () => Promise<void>;
  signOut: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used within AuthProvider");
  return value;
}

function errorCode(error: unknown): string | undefined {
  if (typeof error === "object" && error !== null && "code" in error) {
    return String((error as { code: unknown }).code);
  }
  return undefined;
}

export default function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>("loading");
  const [user, setUser] = useState<User | null>(null);
  const [profileState, setProfileState] = useState<ProfileSyncState | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const sync = useRef<ReturnType<typeof startProfileSync> | null>(null);
  const retryProfile = useCallback(() => sync.current?.retry(), []);
  const cancelProfileSync = useCallback(() => {
    sync.current?.cancel();
    sync.current = null;
  }, []);

  useEffect(() => {
    const auth = getFirebaseAuth();
    if (!auth) {
      // One-time status from the synchronous config check; there is no external
      // subscription to wait for when Firebase is not configured.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setStatus("unavailable");
      return;
    }

    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      cancelProfileSync();
      setProfileState(null);
      setUser(nextUser);
      setStatus(nextUser ? "signed-in" : "signed-out");
      if (!nextUser) return;

      sync.current = startProfileSync(
        (signal) => fetchProfile((force) => nextUser.getIdToken(force), fetch, signal),
        (state) => {
          if (auth.currentUser?.uid !== nextUser.uid) return;
          setProfileState(state);
          if (state.status === "unauthorized") {
            setNotice("Your session expired. Please sign in again.");
            void firebaseSignOut(auth);
          }
        },
      );
    });

    return () => {
      unsubscribe();
      cancelProfileSync();
    };
  }, [cancelProfileSync]);

  const signInWithGoogle = useCallback(async () => {
    const auth = getFirebaseAuth();
    if (!auth) {
      setStatus("unavailable");
      setNotice("Google sign-in isn't configured for this app.");
      return;
    }
    setNotice(null);
    try {
      await signInWithPopup(auth, new GoogleAuthProvider());
    } catch (error) {
      setNotice(authErrorMessage(errorCode(error)));
    }
  }, []);

  const signOut = useCallback(async () => {
    const auth = getFirebaseAuth();
    cancelProfileSync();
    setNotice(null);
    setProfileState(null);
    if (auth) await firebaseSignOut(auth);
  }, [cancelProfileSync]);

  const value = useMemo<AuthContextValue>(
    () => ({
      status, user, notice, signInWithGoogle, signOut, retryProfile,
      profile: profileState?.status === "ready" ? profileState.profile : null,
      profileStatus: profileState?.status ?? null,
    }),
    [status, user, profileState, notice, signInWithGoogle, signOut, retryProfile],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
