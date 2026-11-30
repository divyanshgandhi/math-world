import { existsSync } from "node:fs";
import path from "node:path";

export const dynamic = "force-dynamic";

/**
 * The offline worker's kill switch. 204 means "on". 200 means "off": the page and the worker then unregister it and
 * delete its caches. Turn it off by setting MW_SW_OFF=1, or by adding an (empty) file public/sw-off, and deploy.
 */
export function GET() {
  const off = process.env.MW_SW_OFF === "1" || existsSync(path.join(process.cwd(), "public", "sw-off"));
  return new Response(off ? "off" : null, { status: off ? 200 : 204, headers: { "Cache-Control": "no-store" } });
}
