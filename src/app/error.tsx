"use client";

import { useEffect } from "react";
import { NovaPortrait } from "@/design/Brand";

/** When a screen breaks: one plain line, one way to try again, one quiet way back. No details for kids. */
export default function ScreenError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <main className="flex h-[100dvh] w-full flex-col items-center justify-center gap-6 bg-void px-6 text-center text-approach">
      <NovaPortrait size={72} />
      <p className="m-0 max-w-[24ch] text-[22px] font-light leading-snug sm:text-[26px]">
        Something went wrong. Your progress is safe.
      </p>
      <button type="button" onClick={() => reset()} className="mw-btn mw-primary h-14 px-9 text-[16px]">
        Try again
      </button>
      {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
      <a href="/" className="text-[15px] text-ink-2 underline underline-offset-4">
        Back to the game
      </a>
    </main>
  );
}
