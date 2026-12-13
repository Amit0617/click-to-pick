import {
  themeAbyss, themeAbyssSpaced, themeLight, themeLightSpaced, themeDark,
  themeVisualStudio, themeDracula, themeNord, themeNordSpaced,
  themeCatppuccinMocha, themeCatppuccinMochaSpaced, themeMonokai,
  themeSolarizedLight, themeSolarizedLightSpaced, themeGithubDark,
  themeGithubDarkSpaced, themeGithubLight, themeGithubLightSpaced,
} from "dockview-react";

export const DOCK_THEMES = {
  abyss: themeAbyss,
  "abyss-spaced": themeAbyssSpaced,
  dark: themeDark,
  light: themeLight,
  "light-spaced": themeLightSpaced,
  "visual-studio": themeVisualStudio,
  dracula: themeDracula,
  nord: themeNord,
  "nord-spaced": themeNordSpaced,
  catppuccin: themeCatppuccinMocha,
  "catppuccin-spaced": themeCatppuccinMochaSpaced,
  monokai: themeMonokai,
  "solarized-light": themeSolarizedLight,
  "solarized-light-spaced": themeSolarizedLightSpaced,
  "github-dark": themeGithubDark,
  "github-dark-spaced": themeGithubDarkSpaced,
  "github-light": themeGithubLight,
  "github-light-spaced": themeGithubLightSpaced,
} as const;

export type DockThemeName = keyof typeof DOCK_THEMES;
