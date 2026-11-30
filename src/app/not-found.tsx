import { NovaPortrait } from "@/design/Brand";

/** A page that is not in the game: one plain line and one way home. */
export default function NotFound() {
  return (
    <main className="flex h-[100dvh] w-full flex-col items-center justify-center gap-6 bg-void px-6 text-center text-approach">
      <NovaPortrait size={72} />
      <p className="m-0 max-w-[24ch] text-[22px] font-light leading-snug sm:text-[26px]">
        We could not find that page.
      </p>
      {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
      <a href="/" className="mw-btn mw-primary h-14 px-9 text-[16px]">
        Back to the game
      </a>
    </main>
  );
}
