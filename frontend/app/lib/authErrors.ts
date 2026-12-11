const messages: Record<string, string> = {
  "auth/popup-closed-by-user": "Sign-in was cancelled.",
  "auth/popup-blocked": "Your browser blocked the sign-in window. Allow pop-ups and try again.",
  "auth/unauthorized-domain": "This site isn't authorized for Google sign-in.",
  "auth/operation-not-allowed": "Google sign-in isn't enabled for this Firebase project.",
  "auth/network-request-failed": "Couldn't reach Google sign-in. Check your connection and try again.",
};

export function authErrorMessage(code: string | undefined): string {
  return (code && messages[code]) || "Sign-in didn't complete. Please try again.";
}
