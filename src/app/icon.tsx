import { ImageResponse } from "next/og";

export const size = { width: 64, height: 64 };
export const contentType = "image/png";

export function ringLogo(px: number) {
  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: "#07070a",
        borderRadius: px * 0.22,
      }}
    >
      <svg width={px * 0.8} height={px * 0.8} viewBox="0 0 34 34">
        <circle cx="17" cy="17" r="14.6" fill="none" stroke="#e6f1ff" strokeWidth="1.9" />
        <circle cx="17" cy="17" r="7.3" fill="none" stroke="#ffc857" strokeWidth="1.9" />
        <circle cx="28.9" cy="9.2" r="2.6" fill="#e6f1ff" />
      </svg>
    </div>
  );
}

export default function Icon() {
  return new ImageResponse(ringLogo(size.width), { ...size });
}
