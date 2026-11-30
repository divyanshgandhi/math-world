import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { configuredAdminToken } from "@/server/admin";

/** Admin fails closed: with no ADMIN_TOKEN the page does not exist (404), exactly like /api/admin/*. */
export const dynamic = "force-dynamic";
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default function AdminLayout({ children }: { children: ReactNode }) {
  if (!configuredAdminToken()) notFound();
  return children;
}
