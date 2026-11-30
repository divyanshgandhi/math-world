import type { ReactNode } from "react";
import { isAvatarId, type AvatarId } from "@/core/avatars";

/** Line drawings on a 24 grid, in the Void and Gold hairline style. They take the cadet's rocket colour. */
const SHAPES: Record<AvatarId, ReactNode> = {
  planet: (
    <>
      <circle cx="12" cy="12" r="5.5" />
      <ellipse cx="12" cy="12" rx="10" ry="3.2" transform="rotate(-20 12 12)" />
    </>
  ),
  star: <path d="M12 3.5l2.6 5.3 5.9.9-4.25 4.1 1 5.8L12 16.9l-5.25 2.7 1-5.8L3.5 9.7l5.9-.9z" />,
  moon: <path d="M19.5 14.5A8 8 0 1 1 9.5 4.5a6.5 6.5 0 0 0 10 10z" />,
  comet: (
    <>
      <circle cx="15.5" cy="8.5" r="4" />
      <path d="M12.5 11.5 4 20M11.4 8.2 6.5 13.1M15.8 12.6l-4.9 4.9" />
    </>
  ),
  astronaut: (
    <>
      <circle cx="12" cy="11" r="7.5" />
      <rect x="7.5" y="8" width="9" height="5.5" rx="2.75" />
      <path d="M8.5 20.5h7" />
    </>
  ),
  alien: (
    <>
      <path d="M12 3.5c4.4 0 7.5 3.2 7.5 7.3 0 4.6-4 9.7-7.5 9.7s-7.5-5.1-7.5-9.7c0-4.1 3.1-7.3 7.5-7.3z" />
      <ellipse cx="9" cy="11.5" rx="2" ry="1.2" transform="rotate(25 9 11.5)" fill="currentColor" />
      <ellipse cx="15" cy="11.5" rx="2" ry="1.2" transform="rotate(-25 15 11.5)" fill="currentColor" />
    </>
  ),
  satellite: (
    <>
      <path d="M9.5 9.5h5v5h-5zM2.5 10h5v4h-5zM16.5 10h5v4h-5zM7.5 12h2M14.5 12h2M12 9.5V6.5M10.5 5.5h3" />
    </>
  ),
  ufo: (
    <>
      <path d="M8 11a4 4 0 0 1 8 0" />
      <ellipse cx="12" cy="12.5" rx="9" ry="3" />
      <path d="M8 16.5 6.5 19.5M16 16.5l1.5 3" />
    </>
  ),
};

export function AvatarIcon({
  id,
  size = 20,
  color = "currentColor",
  className,
}: {
  id: string | null | undefined;
  size?: number;
  color?: string;
  className?: string;
}) {
  if (!isAvatarId(id)) return null;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
      style={{ color }}
    >
      {SHAPES[id]}
    </svg>
  );
}
