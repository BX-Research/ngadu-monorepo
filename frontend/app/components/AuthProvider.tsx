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
import { fetchProfile, ProfileUnauthorized, ProfileUnavailable, type Profile } from "../lib/me";

export type AuthStatus = "loading" | "signed-out" | "signed-in" | "unavailable";

type AuthContextValue = {
  status: AuthStatus;
  user: User | null;
  profile: Profile | null;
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
  const [profile, setProfile] = useState<Profile | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const mounted = useRef(true);
  const requestID = useRef(0);

  useEffect(() => {
    mounted.current = true;
    const auth = getFirebaseAuth();
    if (!auth) {
      // One-time status from the synchronous config check; there is no external
      // subscription to wait for when Firebase is not configured.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setStatus("unavailable");
      return () => {
        mounted.current = false;
      };
    }

    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      const request = ++requestID.current;
      if (!nextUser) {
        setUser(null);
        setProfile(null);
        setStatus("signed-out");
        return;
      }

      setUser(nextUser);
      setStatus("signed-in");
      void (async () => {
        try {
          const result = await fetchProfile((force) => nextUser.getIdToken(force));
          if (mounted.current && request === requestID.current && auth.currentUser?.uid === nextUser.uid) {
            setProfile(result);
          }
        } catch (error) {
          if (!mounted.current || request !== requestID.current) return;
          if (error instanceof ProfileUnauthorized) {
            setNotice("Your session expired. Please sign in again.");
            await firebaseSignOut(auth);
          } else if (error instanceof ProfileUnavailable) {
            setProfile(null);
          } else {
            setNotice("Could not load your profile. Please try again.");
          }
        }
      })();
    });

    return () => {
      mounted.current = false;
      unsubscribe();
    };
  }, []);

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
    setNotice(null);
    setProfile(null);
    if (auth) await firebaseSignOut(auth);
  }, []);

  const value = useMemo(
    () => ({ status, user, profile, notice, signInWithGoogle, signOut }),
    [status, user, profile, notice, signInWithGoogle, signOut],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
