import type { TextStyle } from "react-native";
import { skin } from "../skin";

/** Engine-wide theme, sourced from the active skin. */
export const colors = skin.theme.colors;
export const radii = skin.theme.radii;

/** The trip workspace's approved neutral surfaces. */
export const tripColors = {
  background: "#F5F6F7",
  surface: "#FFFFFF",
  text: "#191B1D",
  secondary: "#51565D",
  divider: "#DADDE1",
  accent: "#8C6D35",
} as const;

/**
 * Spacing scale. `page` is the horizontal screen padding and `section` the gap
 * between feed sections (design tokens, decision 0005).
 */
export const spacing = { xs: 4, sm: 8, md: 16, lg: 24, xl: 32, page: 20, section: 28 } as const;

/** Primary button height (48–52 pt per the design tokens). */
export const BUTTON_H = 50;

const t = skin.theme.typography;
const caps = (on: boolean): TextStyle => (on ? { textTransform: "uppercase" } : {});

export const type = {
  /** Photo-led trip and guide titles use the selected Manrope Light face. */
  editorialTitle: {
    fontSize: 30,
    fontWeight: "300",
    letterSpacing: -0.5,
    color: tripColors.text,
  } satisfies TextStyle,
  /** Screen and place titles. */
  title: {
    fontSize: t.display.fontSize,
    fontWeight: t.display.fontWeight,
    letterSpacing: t.display.letterSpacing,
    color: colors.textPrimary,
    ...caps(t.display.uppercase),
  } satisfies TextStyle,
  /** Section headings. */
  heading: {
    fontSize: t.heading.fontSize,
    fontWeight: t.heading.fontWeight,
    letterSpacing: t.heading.letterSpacing,
    color: colors.textPrimary,
    ...caps(t.heading.uppercase),
  } satisfies TextStyle,
  body: { fontSize: 15, color: colors.textPrimary } satisfies TextStyle,
  caption: { fontSize: 12, color: colors.textSecondary, letterSpacing: 0.2 } satisfies TextStyle,
  /** Tiny caps label, pairs under numerals and on chips. */
  label: {
    fontSize: t.label.fontSize,
    letterSpacing: t.label.letterSpacing,
    color: colors.textSecondary,
    textTransform: "uppercase",
  } satisfies TextStyle,
  /** Instrument-cluster numerals. */
  numeral: {
    fontSize: t.numeral.fontSize,
    fontWeight: t.numeral.fontWeight,
    color: colors.textPrimary,
  } satisfies TextStyle,
};

/** Borderless card: surface + radius. The default card from decision 0005 — borders are used selectively. */
export const softCard = {
  backgroundColor: colors.surface,
  borderRadius: radii.card,
} as const;

/** Hairline-bordered surface, for controls and the few places a border earns its keep. */
export const hairlineCard = {
  backgroundColor: colors.surface,
  borderWidth: 1,
  borderColor: colors.hairline,
  borderRadius: radii.card,
} as const;
