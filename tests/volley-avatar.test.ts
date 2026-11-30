import { describe, expect, it } from "vitest";
import { AVATAR_IDS, isAvatarId, volleyStops } from "@/core";

describe("volleyStops: one shot per ship", () => {
  it("dot board: one shot per ship, ending on the answer", () => {
    expect(volleyStops(3, 4, 12)).toEqual(Array.from({ length: 12 }, (_, i) => i + 1));
  });
  it("too low a guess stops on the guess", () => {
    expect(volleyStops(7, 8, 50).at(-1)).toBe(50);
    expect(volleyStops(7, 8, 50)).toHaveLength(50);
  });
  it("base-10 board: one shot per block, ending exactly on the count", () => {
    const s = volleyStops(12, 12, 144);
    expect(s).toHaveLength(36);
    expect(s.slice(0, 3)).toEqual([10, 11, 12]);
    expect(s.at(-1)).toBe(144);
  });
  it("a guess that ends inside a block still lands on the guess", () => {
    const s = volleyStops(12, 34, 45);
    expect(s.at(-1)).toBe(45);
    expect(s.every((v, i) => i === 0 || v > s[i - 1])).toBe(true);
  });
  it("nothing to pop gives no shots", () => {
    expect(volleyStops(3, 4, 0)).toEqual([]);
  });
});

describe("avatars", () => {
  it("accepts only the fixed list", () => {
    expect(AVATAR_IDS.every(isAvatarId)).toBe(true);
    expect(isAvatarId("rocket<script>")).toBe(false);
    expect(isAvatarId(null)).toBe(false);
  });
});

import { buildPracticeDeck, foldEvents } from "@/core";

describe("table practice up to ×20", () => {
  it("builds a 5-card deck for the 13s, every card from the 13 times table", () => {
    const deck = buildPracticeDeck(foldEvents([]), 5, 7, 13);
    expect(deck).toHaveLength(5);
    for (const c of deck) expect(c.a === 13 || c.b === 13).toBe(true);
  });
});
