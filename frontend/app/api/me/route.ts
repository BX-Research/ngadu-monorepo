import { connection } from "next/server";
import { serveMe } from "../../lib/server/me";

export async function GET(request: Request) {
  await connection();
  return serveMe(request.headers.get("authorization"), {
    origin: process.env.NGADU_BACKEND_ORIGIN,
  });
}
