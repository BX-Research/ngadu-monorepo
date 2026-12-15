"use client";

import { getApps, initializeApp, type FirebaseApp } from "firebase/app";
import { connectAuthEmulator, getAuth, type Auth } from "firebase/auth";
import { readFirebaseConfig } from "./firebaseConfig";

let auth: Auth | null | undefined;
let emulatorConnected = false;

export function getFirebaseAuth(): Auth | null {
  if (auth !== undefined) return auth;
  if (typeof window === "undefined") return null;

  const config = readFirebaseConfig();
  if (!config) {
    auth = null;
    return auth;
  }

  try {
    const app: FirebaseApp = getApps()[0] ?? initializeApp({
      apiKey: config.apiKey,
      authDomain: config.authDomain,
      projectId: config.projectId,
      appId: config.appId,
    });
    const instance = getAuth(app);
    if (config.emulatorHost && !emulatorConnected) {
      connectAuthEmulator(instance, `http://${config.emulatorHost}`, { disableWarnings: true });
      emulatorConnected = true;
    }
    auth = instance;
  } catch {
    auth = null;
  }
  return auth;
}
