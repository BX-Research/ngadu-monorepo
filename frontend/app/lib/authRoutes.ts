export function isPublicPath(pathname: string): boolean {
  const path = pathname.replace(/\/+$/, "") || "/";
  return path === "/login" || path === "/leaderboard" || path.startsWith("/leaderboard/");
}
