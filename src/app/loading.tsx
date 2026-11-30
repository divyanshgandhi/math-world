import { RingLogo } from "@/design/Brand";

/** Shown while a screen loads: the ring logo turning on the void, nothing else. */
export default function Loading() {
  return (
    <main
      role="status"
      aria-label="Loading"
      className="flex h-[100dvh] w-full flex-col items-center justify-center bg-void"
    >
      <div className="anim-spin flex h-14 w-14 items-center justify-center rounded-full border border-dashed border-line-3">
        <RingLogo size={26} />
      </div>
    </main>
  );
}
