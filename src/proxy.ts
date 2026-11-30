import { NextResponse } from "next/server";
import { configuredAdminToken } from "@/server/adminToken";

/**
 * With no ADMIN_TOKEN, /admin must answer a real 404. Doing it in the page streams a 200 first (the loading
 * screen is already on its way), so the check lives here, before anything renders.
 */
export function proxy() {
  if (!configuredAdminToken()) return new NextResponse("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  return NextResponse.next();
}

export const config = { matcher: ["/admin", "/admin/:path*"] };
