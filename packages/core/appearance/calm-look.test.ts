// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { appearanceThemeAttributes, DEFAULT_APPEARANCE } from "./index";
import { findBuiltInTheme } from "./built-in-themes";
import { CALM_LOOK_OPTION_ID, CALM_LOOK_OPTIONS, CALM_LOOK_TOKENS } from "./calm-look";
import { basePaletteFromTokens, contrastRatio, resolveColor } from "./theme-contrast";
import { THEME_VARIABLE_NAMES } from "./theme-variables";
import { isSafeThemeValue } from "./themes";

const base = basePaletteFromTokens(readFileSync(new URL("../../ui/styles/tokens.css", import.meta.url), "utf8"));
const theme = findBuiltInTheme(DEFAULT_APPEARANCE.theme)!;
const attribute = `data-theme-option-${CALM_LOOK_OPTION_ID}`;

/** What text is painted on. */
const SURFACES = ["app-shell", "page-canvas", "surface", "surface-raised", "surface-hover", "surface-selected", "muted", "sidebar", "sidebar-accent"];

describe("calm look", () => {
  it("is on in the Default theme until it is turned off", () => {
    // On <html>, where the rules read it.
    expect(appearanceThemeAttributes(theme, DEFAULT_APPEARANCE)).toEqual({ "data-theme": null, [attribute]: "on" });
    const off = { ...DEFAULT_APPEARANCE, themeOptions: { [theme.id]: { [CALM_LOOK_OPTION_ID]: false } } };
    expect(appearanceThemeAttributes(theme, off)[attribute]).toBeNull();
    // Every rule it adds waits for the option.
    for (const rule of theme.css.matchAll(/^([^{}\n]*)\{/gm)) {
      if (!rule[1]!.startsWith(".theme-")) expect(rule[1]).toContain(`[${attribute}]`);
    }
  });

  it("is named in every language of the app", () => {
    for (const option of CALM_LOOK_OPTIONS) {
      for (const text of [option.label, option.description]) {
        expect(Object.keys(text as object).sort()).toEqual(["en", "es", "fr", "ja", "ko", "pt-BR", "ru", "zh-Hans", "zh-Hant"]);
      }
    }
  });

  it.each(["light", "dark"] as const)("keeps text readable in %s mode", (mode) => {
    const palette = new Map([...base[mode], ...Object.entries(CALM_LOOK_TOKENS[mode]).map(([name, value]) => [`--${name}`, value] as const)]);
    const color = (name: string) => {
      const found = resolveColor(palette, `--${name}`);
      if (!("color" in found)) throw new Error(found.unresolved);
      return found.color;
    };
    for (const surface of SURFACES) {
      for (const [ink, floor] of [["foreground", 7], ["muted-foreground", 4.5], ["success", 4.5], ["warning", 4.5], ["destructive", 4.5], ["faint-foreground", 3]] as const) {
        expect(contrastRatio(color(ink), color(surface)), `${ink} on ${surface}`).toBeGreaterThanOrEqual(floor);
      }
    }
  });

  it("sets public variables only", () => {
    for (const [name, value] of [...Object.entries(CALM_LOOK_TOKENS.light), ...Object.entries(CALM_LOOK_TOKENS.dark)]) {
      expect(THEME_VARIABLE_NAMES.has(name), name).toBe(true);
      expect(isSafeThemeValue(value), value).toBe(true);
    }
  });
});
