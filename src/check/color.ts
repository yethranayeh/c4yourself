export type ColorWhen = "auto" | "always" | "never";

const colorWhens: ReadonlySet<string> = new Set(["auto", "always", "never"]);

export function parseColorWhen(value: string): ColorWhen | undefined {
  return colorWhens.has(value) ? (value as ColorWhen) : undefined;
}

/** Whether to emit ANSI colors, following rustc's rules for --color auto. */
export function colorEnabled(
  when: ColorWhen,
  context: { isTTY: boolean; env: Record<string, string | undefined> },
): boolean {
  if (when === "always") {
    return true;
  }
  if (when === "never") {
    return false;
  }
  return context.isTTY && !context.env.NO_COLOR && context.env.TERM !== "dumb";
}
