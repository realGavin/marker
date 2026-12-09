import React, { createContext, useContext, type ReactNode } from "react";
import {
  StyleSheet,
  Text as NativeText,
  TextInput as NativeTextInput,
  type TextProps,
  type TextInputProps,
  type TextStyle,
  type StyleProp,
} from "react-native";
import { useFonts } from "expo-font";

const fontSources = {
  "Manrope-Light": require("../../assets/fonts/manrope/Manrope-Light.ttf"),
  "Manrope-Regular": require("../../assets/fonts/manrope/Manrope-Regular.ttf"),
  "Manrope-Medium": require("../../assets/fonts/manrope/Manrope-Medium.ttf"),
  "Manrope-SemiBold": require("../../assets/fonts/manrope/Manrope-SemiBold.ttf"),
  "Manrope-Bold": require("../../assets/fonts/manrope/Manrope-Bold.ttf"),
  "Manrope-ExtraBold": require("../../assets/fonts/manrope/Manrope-ExtraBold.ttf"),
};

const faces = {
  300: "Manrope-Light",
  400: "Manrope-Regular",
  500: "Manrope-Medium",
  600: "Manrope-SemiBold",
  700: "Manrope-Bold",
  800: "Manrope-ExtraBold",
} as const;

type Weight = NonNullable<TextStyle["fontWeight"]>;
const FontsReady = createContext(false);
const InheritedWeight = createContext<Weight>("400");

export function TypographyProvider({ children }: { children: ReactNode }) {
  const [ready, error] = useFonts(fontSources);
  if (!ready && !error) return null;
  return <FontsReady.Provider value={ready}>{children}</FontsReady.Provider>;
}

export function useManropeFace(weight: Weight) {
  const ready = useContext(FontsReady);
  const requested = weight === "bold" ? 700 : weight === "normal" ? 400 : Number(weight);
  const closest = Math.max(300, Math.min(800, Math.round(requested / 100) * 100)) as keyof typeof faces;
  return ready ? (faces[closest] ?? faces[400]) : undefined;
}

function fontStyle(
  style: StyleProp<TextStyle>,
  resolved: TextStyle | undefined,
  face: string | undefined,
): StyleProp<TextStyle> {
  // Each static face has its own family in Expo 57. Clear the style's
  // weight when selecting a face so React Native doesn't synthesize it.
  if (!face || resolved?.fontFamily || resolved?.fontStyle === "italic") return style;
  return [style, { fontFamily: face, fontWeight: undefined }];
}

export const Text = React.forwardRef<NativeText, TextProps>(function Text({ style, ...props }, ref) {
  const resolved = StyleSheet.flatten(style);
  const inherited = useContext(InheritedWeight);
  const weight = resolved?.fontWeight ?? inherited;
  const face = useManropeFace(weight);
  return (
    <InheritedWeight.Provider value={weight}>
      <NativeText {...props} ref={ref} style={fontStyle(style, resolved, face)} />
    </InheritedWeight.Provider>
  );
});

export type TextInput = NativeTextInput;

export const TextInput = React.forwardRef<NativeTextInput, TextInputProps>(
  function TextInput({ style, ...props }, ref) {
    const resolved = StyleSheet.flatten(style);
    const face = useManropeFace(resolved?.fontWeight ?? "400");
    return <NativeTextInput {...props} ref={ref} style={fontStyle(style, resolved, face)} />;
  },
);
