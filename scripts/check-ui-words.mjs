#!/usr/bin/env node
/**
 * One word for one thing: a task is a task in every language. Refuses "ticket"
 * and "card" (and their translations) where the interface talks about tasks.
 *
 * Where the word means something else, the key is listed below with the reason.
 * Names inside `{{…}}` and `<…>` are not shown, so they are not read.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const WORDS = {
  en: /\b(tickets?|cards?)\b/i,
  es: /\b(tickets?|tarjetas?)\b/i,
  fr: /\b(tickets?|cartes?|cards?)\b/i,
  ja: /チケット|カード/,
  ko: /티켓|카드/,
  "pt-BR": /(\b(tickets?|cards?)\b|cart(ão|ões))/i,
  ru: /тикет|карточ/i,
  "zh-Hans": /工单|卡片/,
  "zh-Hant": /工單|卡片/,
};

/** Key prefixes where the word is not about a task. */
export const ALLOWED = [
  // Items of Linear, GitHub and Jira, which their own products call so.
  "workbench.",
  // A payment card.
  "billing.",
  "settings.members.member_limit_trial_description",
  // A box drawn on screen: pricing cards, board card properties, a progress card.
  "agents.intro.art.comment",
  "issues.display.card_properties_section",
  "settings.issue.opening.click",
  "projects.intro.slides.progress.description",
  "runtimes.usage.when_tab_heatmap",
  "layout.feature_intro.",
  // The map of a factory, a drawing of its steps.
  "factory.views.map",
  "window.task.map",
  "window.task.empty_hint",
  "factory.map.label",
  "issues.actions.show_on_map",
  // The profile card of an agent.
  "squads.members_tab.view_agent_tooltip",
];

const shown = (text) => text.replace(/\{\{[^}]*\}\}|<[^>]*>/g, "");

/** `[{ key, text }]` of the strings of one namespace that use a refused word. */
export function wordViolations(locale, namespace, strings) {
  const word = WORDS[locale];
  if (!word) return [];
  const found = [];
  const walk = (node, path) => {
    for (const [name, value] of Object.entries(node)) {
      const key = `${path}.${name}`;
      if (value && typeof value === "object") walk(value, key);
      else if (typeof value === "string" && word.test(shown(value)) && !ALLOWED.some((prefix) => key.startsWith(prefix))) {
        found.push({ key, text: value });
      }
    }
  };
  walk(strings, namespace);
  return found;
}

function main() {
  const root = fileURLToPath(new URL("../packages/views/locales", import.meta.url));
  const findings = [];
  for (const locale of Object.keys(WORDS)) {
    const directory = join(root, locale);
    for (const file of readdirSync(directory).filter((name) => name.endsWith(".json"))) {
      const strings = JSON.parse(readFileSync(join(directory, file), "utf8"));
      for (const found of wordViolations(locale, file.slice(0, -5), strings)) findings.push({ locale, ...found });
    }
  }
  if (findings.length === 0) {
    console.log("UI words: a task is called a task in every locale.");
    return;
  }
  for (const { locale, key, text } of findings) console.error(`${locale} ${key}: ${text}`);
  console.error(`\n${findings.length} string(s) call a task a ticket or a card. Say "task", or list the key in ALLOWED with why.`);
  process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
