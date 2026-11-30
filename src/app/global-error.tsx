"use client";

/**
 * Last resort when the root layout itself breaks. It cannot use the app's CSS or fonts, so it carries its own
 * small inline styles in the same Void and Gold colours.
 */
export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          minHeight: "100dvh",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 24,
          padding: 24,
          textAlign: "center",
          background: "#07070a",
          color: "#e6f1ff",
          fontFamily: "system-ui, -apple-system, Segoe UI, sans-serif",
        }}
      >
        <svg width="64" height="64" viewBox="0 0 34 34" aria-hidden="true">
          <circle cx="17" cy="17" r="15.2" fill="none" stroke="#e6f1ff" strokeWidth="1.2" />
          <circle cx="17" cy="17" r="7.5" fill="none" stroke="#ffc857" strokeWidth="1.2" />
          <circle cx="29.6" cy="8.8" r="1.9" fill="#e6f1ff" />
        </svg>
        <p style={{ margin: 0, maxWidth: "24ch", fontSize: 24, fontWeight: 300, lineHeight: 1.3 }}>
          Something went wrong. Your progress is safe.
        </p>
        <button
          type="button"
          onClick={() => reset()}
          style={{
            height: 52,
            padding: "0 36px",
            border: 0,
            borderRadius: 999,
            background: "#ffc857",
            color: "#07070a",
            fontSize: 16,
            fontWeight: 600,
            cursor: "pointer",
          }}
        >
          Try again
        </button>
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a href="/" style={{ color: "rgba(230,241,255,0.78)", fontSize: 15 }}>
          Back to the game
        </a>
      </body>
    </html>
  );
}
