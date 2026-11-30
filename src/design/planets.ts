import type { Fact, SuperpowerId } from "@/core";

export interface PlanetInfo {
  level: number;
  id: string;
  name: string;
  shortName: string;
  color: string;
  accent: string;
}

/**
 * 7-Planet Space Journey mapped 1-to-1 onto adaptive levels L0–L6
 * (matching original Math World's Earth -> Uranus progression).
 */
export const PLANETS: readonly PlanetInfo[] = [
  { level: 0, id: "earth", name: "Earth", shortName: "Earth", color: "#8fb4ec", accent: "#e6f1ff" },
  { level: 1, id: "moon", name: "The Moon", shortName: "Moon", color: "#c9d6ea", accent: "#e6f1ff" },
  { level: 2, id: "mars", name: "Mars", shortName: "Mars", color: "#ff6a3d", accent: "#ffc857" },
  { level: 3, id: "asteroid-belt", name: "Asteroid Belt", shortName: "Belt", color: "#b59cff", accent: "#e6f1ff" },
  { level: 4, id: "jupiter", name: "Jupiter", shortName: "Jupiter", color: "#e5a667", accent: "#ffc857" },
  { level: 5, id: "saturn", name: "Saturn", shortName: "Saturn", color: "#ffc857", accent: "#ffe2a1" },
  { level: 6, id: "uranus", name: "Uranus", shortName: "Uranus", color: "#7cc6e8", accent: "#e6f1ff" },
];

export function planetOfLevel(level: number): PlanetInfo {
  return PLANETS[Math.max(0, Math.min(PLANETS.length - 1, level))];
}

/** Representative, clean example fact launched when a learner taps a Trick Tile in the Resting Bay. */
export const TRICK_DEMO_FACT: Record<SuperpowerId, Fact> = {
  anchors: { a: 5, b: 7 },
  "double-twice": { a: 4, b: 6 },
  "near-ten": { a: 6, b: 9 },
  "split-parts": { a: 8, b: 7 },
  "place-value": { a: 6, b: 24 },
};
