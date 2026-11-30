"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Check, ChevronDown, ChevronRight, Copy, Lock, RefreshCw } from "lucide-react";
import { AvatarIcon } from "@/design/Avatar";
import { Wordmark } from "@/design/Brand";
import type { AdminPlayerRow } from "@/server/admin";

export default function AdminPage() {
  const [token, setToken] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [authed, setAuthed] = useState(false);
  const [rows, setRows] = useState<AdminPlayerRow[]>([]);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/overview", { cache: "no-store" });
      if (res.status === 401) {
        setAuthed(false);
        return;
      }
      if (res.status === 404) {
        setError("Admin is switched off on this server.");
        setAuthed(false);
        return;
      }
      if (!res.ok) throw new Error("Failed to load");
      const data = (await res.json()) as { players: AdminPlayerRow[] };
      setRows(data.players ?? []);
      setAuthed(true);
    } catch {
      setError("Could not reach admin overview.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const res = await fetch("/api/admin/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token }),
    });
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      setError(data.error ?? "Login failed");
      return;
    }
    setToken("");
    await loadOverview();
  };

  const copyTranscript = (row: AdminPlayerRow) => {
    void navigator.clipboard?.writeText(JSON.stringify(row, null, 2));
    setCopiedId(row.id);
    window.setTimeout(() => setCopiedId((cur) => (cur === row.id ? null : cur)), 1500);
  };

  if (loading && !authed) {
    return (
      <main className="flex min-h-[100dvh] items-center justify-center bg-void text-ink-2">
        Loading admin console...
      </main>
    );
  }

  if (!authed) {
    return (
      <main className="flex min-h-[100dvh] flex-col items-center justify-center bg-void p-6 text-approach">
        <div className="mw-sheet w-full max-w-[400px] p-7">
          <Wordmark size="sm" />
          <h1 className="mt-5 mb-1 text-[22px] font-light text-approach">Session transcripts</h1>
          <p className="mb-5 text-[14px] text-ink-2">
            Inspect kid-testing sessions, accuracy, lessons watched, and prerequisite gaps.
          </p>
          <form onSubmit={handleLogin} className="flex flex-col gap-3.5">
            <div className="relative">
              <Lock className="pointer-events-none absolute top-3.5 left-3.5 h-4 w-4 text-ink-3" />
              <input
                type="password"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder="Admin token"
                className="mw-input pl-10 text-[15px]"
              />
            </div>
            {error && <p className="m-0 text-[14px] text-ember">{error}</p>}
            <button type="submit" className="mw-btn mw-primary h-12 w-full text-[14px]">
              Unlock transcripts
            </button>
          </form>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-[100dvh] bg-void p-5 text-approach sm:p-8">
      <div className="mx-auto max-w-5xl">
        <header className="mb-6 flex flex-wrap items-center justify-between gap-4 border-b border-line-1 pb-5">
          <div className="flex items-center gap-4">
            <Wordmark size="sm" />
            <span className="h-5 w-px bg-line-1" aria-hidden="true" />
            <div>
              <h1 className="m-0 text-[22px] font-light text-approach">Kid testing transcripts</h1>
              <p className="m-0 text-[14px] text-ink-2">
                {rows.length} {rows.length === 1 ? "cadet" : "cadets"} recorded · Append-only SQL log
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void loadOverview()}
            className="mw-btn mw-secondary h-10 px-4 text-[14px]"
          >
            <RefreshCw className="h-4 w-4 text-sky" />
            <span>Refresh</span>
          </button>
        </header>

        {rows.length === 0 ? (
          <div className="mw-sheet p-8 text-center text-[15px] text-ink-2">
            No cadet sessions recorded yet.
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {rows.map((row) => {
              const isOpen = expandedId === row.id;
              return (
                <section key={row.id} className="mw-sheet overflow-hidden">
                  <div className="flex flex-wrap items-center justify-between gap-3 p-4 sm:px-5">
                    <button
                      type="button"
                      onClick={() => setExpandedId(isOpen ? null : row.id)}
                      className="flex min-w-0 flex-1 items-center gap-3 text-left cursor-pointer"
                    >
                      {isOpen ? (
                        <ChevronDown className="h-4 w-4 shrink-0 text-gold" />
                      ) : (
                        <ChevronRight className="h-4 w-4 shrink-0 text-ink-3" />
                      )}
                      {row.avatar ? (
                        <AvatarIcon id={row.avatar} size={16} color={row.color} className="shrink-0" />
                      ) : (
                        <span className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: row.color }} />
                      )}
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2.5">
                          <span className="text-[18px] font-medium text-approach">{row.name}</span>
                          <span className="rounded-full border border-line-2 px-2.5 py-0.5 text-[12px] text-sky">
                            {row.calibrating ? "Calibrating" : row.levelName}
                          </span>
                          {row.prereqGaps.length > 0 && (
                            <span className="rounded-full border border-ember/60 px-2.5 py-0.5 text-[12px] text-ember">
                              Gaps: {row.prereqGaps.join(", ")}
                            </span>
                          )}
                        </div>
                        <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-ink-2 type-number">
                          <span>Solved: {row.totalSolved}</span>
                          <span>Clean 1st-try: {row.cleanFirstTryPct}%</span>
                          <span>Lessons: {row.lessonsWatched}</span>
                          <span>
                            Transfers: {row.transferPasses}/{row.transferChecks}
                          </span>
                          <span>Events: {row.eventCount}</span>
                          <span className="text-ink-3">
                            Last seen: {new Date(row.lastSeenAt).toLocaleString()}
                          </span>
                        </div>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => copyTranscript(row)}
                      className="mw-btn mw-secondary h-9 px-3.5 text-[13px]"
                    >
                      {copiedId === row.id ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-gold" />
                          <span>Copied JSON</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5 text-sky" />
                          <span>Copy JSON</span>
                        </>
                      )}
                    </button>
                  </div>

                  {isOpen && (
                    <div className="border-t border-line-1 bg-void p-4">
                      <div className="mb-2 type-label text-ink-3">
                        Recent events (last {row.recentEvents.length})
                      </div>
                      <div className="max-h-72 overflow-auto rounded-xl border border-line-1">
                        <table className="w-full table-fixed text-left text-[12px]">
                          <thead className="sticky top-0 bg-panel text-[11px] font-medium uppercase tracking-[0.12em] text-ink-3">
                            <tr>
                              <th className="w-14 px-3 py-2">#</th>
                              <th className="w-32 px-3 py-2">Type</th>
                              <th className="px-3 py-2">Details</th>
                              <th className="w-28 px-3 py-2 text-right">Time</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-line-1 font-code text-[11px]">
                            {row.recentEvents.map((ev) => (
                              <tr key={ev.id} className="hover:bg-panel">
                                <td className="px-3 py-1.5 align-top text-ink-3">{ev.id}</td>
                                <td className="px-3 py-1.5 align-top text-gold">{ev.type}</td>
                                <td className="px-3 py-1.5 align-top break-words text-ink-2">
                                  {JSON.stringify(ev.payload)}
                                </td>
                                <td className="px-3 py-1.5 align-top text-right whitespace-nowrap text-ink-3">
                                  {new Date(ev.createdAt).toLocaleTimeString()}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        )}
      </div>
    </main>
  );
}
