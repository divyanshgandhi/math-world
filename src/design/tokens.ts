/**
 * Void and Gold design tokens for Math World Core.
 * One cosmic void (#07070a), quiet opaque panels (#0a0c14), crisp 1px hairlines,
 * Saira variable-width typography, and restrained gold / sky / ember accents.
 */
export const COLOR = {
  void: "#07070a",
  panel: "#0a0c14",
  shadow: "#1a1f33",
  horizon: "#2b2f3d",
  approach: "#e6f1ff",
  sky: "#8fb4ec",
  disk: "#4a79bb",
  gold: "#ffc857",
  ember: "#ff6a3d",
  recede: "#ff3e1f",
} as const;

export const CADET_COLORS = [
  { hex: "#8fb4ec", name: "Sky blue" },
  { hex: "#ffc857", name: "Gold" },
  { hex: "#ff6a3d", name: "Ember" },
  { hex: "#e6f1ff", name: "Starlight" },
  { hex: "#b59cff", name: "Violet" },
  { hex: "#f07a95", name: "Rose" },
] as const;

export type MasteryVisualKey = "gold" | "got" | "learn" | "new";

export const MASTERY_META: Record<MasteryVisualKey, { word: string; color: string }> = {
  gold: { word: "Mastered", color: COLOR.gold },
  got: { word: "Getting it", color: COLOR.approach },
  learn: { word: "Learning", color: COLOR.sky },
  new: { word: "New", color: "rgba(230,241,255,0.4)" },
};
