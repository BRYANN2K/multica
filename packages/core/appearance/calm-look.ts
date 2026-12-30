import type { ThemeOption, ThemeTokens } from "./themes";

/**
 * The calm look of the Default theme: neutral greys further apart, light on
 * the top edge of what stands out, soft shadows, page titles that read as
 * titles. An option of the theme, so Settings, Appearance, turns it off and an
 * installed theme never meets it.
 */

export const CALM_LOOK_OPTION_ID = "calm-look";

export const CALM_LOOK_OPTIONS: readonly ThemeOption[] = [
  {
    id: CALM_LOOK_OPTION_ID,
    type: "toggle",
    default: true,
    label: {
      en: "Depth and large titles",
      es: "Relieve y títulos grandes",
      fr: "Relief et grands titres",
      ja: "奥行きと大きな見出し",
      ko: "입체감과 큰 제목",
      "pt-BR": "Relevo e títulos grandes",
      ru: "Объём и крупные заголовки",
      "zh-Hans": "层次感与大标题",
      "zh-Hant": "層次感與大標題",
    },
    description: {
      en: "Softer greys, light on the edges, and page titles that stand out.",
      es: "Grises más suaves, luz en los bordes y títulos de página que destacan.",
      fr: "Des gris plus doux, de la lumière sur les bords et des titres de page qui ressortent.",
      ja: "やわらかなグレー、縁の光、目に留まるページ見出し。",
      ko: "부드러운 회색, 가장자리의 빛, 눈에 띄는 페이지 제목.",
      "pt-BR": "Cinzas mais suaves, luz nas bordas e títulos de página que se destacam.",
      ru: "Мягкие серые тона, свет по краям и заметные заголовки страниц.",
      "zh-Hans": "更柔和的灰色、边缘的光泽，以及醒目的页面标题。",
      "zh-Hant": "更柔和的灰色、邊緣的光澤，以及醒目的頁面標題。",
    },
  },
];

export const CALM_LOOK_TOKENS: { light: ThemeTokens; dark: ThemeTokens } = {
  light: {
    "app-shell": "oklch(0.95 0.004 286)",
    "page-canvas": "oklch(0.985 0.002 286)",
    surface: "oklch(1 0 0)",
    "surface-hover": "oklch(0.962 0.003 286)",
    "surface-selected": "oklch(0.94 0.004 286)",
    "surface-border": "oklch(0.2 0.02 286 / 8%)",
    foreground: "oklch(0.235 0.008 286)",
    "muted-foreground": "oklch(0.48 0.014 286)",
    border: "oklch(0.2 0.02 286 / 7%)",
    "surface-shadow": "0 1px 2px oklch(0.2 0.02 286 / 5%), 0 8px 20px -12px oklch(0.2 0.02 286 / 14%)",
    "page-shadow": "0 1px 2px oklch(0.2 0.02 286 / 5%), 0 18px 40px -22px oklch(0.2 0.02 286 / 22%)",
    "menu-shadow": "0 1px 2px oklch(0.2 0.02 286 / 6%), 0 12px 32px -8px oklch(0.2 0.02 286 / 18%)",
  },
  dark: {
    "app-shell": "oklch(0.125 0.005 286)",
    "page-canvas": "oklch(0.172 0.006 286)",
    surface: "oklch(0.218 0.007 286)",
    "surface-raised": "oklch(0.256 0.008 286)",
    "surface-border": "oklch(1 0 0 / 7%)",
    foreground: "oklch(0.965 0.003 286)",
    "muted-foreground": "oklch(0.715 0.014 286)",
    "surface-shadow": "inset 0 1px 0 oklch(1 0 0 / 5%), 0 1px 2px oklch(0 0 0 / 30%), 0 10px 24px -14px oklch(0 0 0 / 70%)",
    "page-shadow": "inset 0 1px 0 oklch(1 0 0 / 6%), 0 18px 40px -20px oklch(0 0 0 / 80%)",
    "menu-shadow": "inset 0 1px 0 oklch(1 0 0 / 7%), 0 16px 40px -8px oklch(0 0 0 / 62%), 0 4px 10px -2px oklch(0 0 0 / 34%)",
  },
};

/** Both modes: larger things get rounder corners. */
const SHAPE: ThemeTokens = {
  "card-radius": "calc(var(--radius) * 1.75)",
  "page-radius": "calc(var(--radius) * 1.75)",
  "board-card-radius": "calc(var(--radius) * 1.5)",
};

const ON = `:root[data-theme-option-${CALM_LOOK_OPTION_ID}]`;

const block = (selector: string, tokens: ThemeTokens) =>
  `${selector} {\n${Object.entries(tokens)
    .map(([name, value]) => `  --${name}: ${value};`)
    .join("\n")}\n}`;

export const CALM_LOOK_CSS = [
  block(`${ON}.theme-light`, { ...SHAPE, ...CALM_LOOK_TOKENS.light }),
  block(`${ON}.theme-dark`, { ...SHAPE, ...CALM_LOOK_TOKENS.dark }),
  `${ON} [data-mc="page-header"] h1,
${ON} [data-mc="page-header"] h1 > [data-slot="button"] {
  font-size: calc(17px * var(--font-scale, 1));
  font-weight: 600;
  letter-spacing: -0.018em;
}`,
  `${ON} [data-mc="empty-state"][data-variant="page"] [data-slot="empty-title"] {
  font-size: calc(20px * var(--font-scale, 1));
  line-height: calc(28px * var(--font-scale, 1));
  font-weight: 600;
  letter-spacing: -0.018em;
}`,
  `${ON} [data-mc="nav-item"][data-active="true"] {
  box-shadow: inset 0 1px 0 oklch(1 0 0 / 6%);
}`,
  `${ON}.theme-dark [data-slot="button"][data-variant="default"] {
  box-shadow: inset 0 1px 0 oklch(1 0 0 / 60%), 0 1px 2px oklch(0 0 0 / 40%);
}`,
  `${ON}.theme-light [data-slot="button"][data-variant="default"] {
  box-shadow: inset 0 1px 0 oklch(1 0 0 / 18%), 0 1px 2px oklch(0 0 0 / 18%);
}`,
].join("\n\n");
