import { describe, expect, it, vi } from "vitest";

import type { Listing, Project } from "@/types";

vi.mock("@/lib/db", () => ({
  getStoreCredentials: () => {
    throw new Error("not reached");
  },
  listListings: () => {
    throw new Error("not reached");
  },
  getProject: () => {
    throw new Error("not reached");
  },
}));

// Storage en mémoire: une icône de projet + une icône localisée pour fr-FR.
const FILES: Record<string, string[]> = {
  "p1/icon": ["icon.png"],
  "p1/icon/locales": ["fr-FR.png"],
  "p1/feature-graphic": [],
  "p1/feature-graphic/locales": [],
};
vi.mock("@/lib/storage", () => ({
  listFiles: (prefix: string) =>
    (FILES[prefix] ?? []).map((name) => ({ name, path: `${prefix}/${name}` })),
  readFile: (path: string) => Buffer.from(path),
}));

import { buildUpdatesFromListings } from "./index";
import { pushesIcon } from "./playstore";

const project = {
  id: "p1",
  user_id: "u1",
  store: "playstore",
  privacy_policy_url: "",
} as unknown as Project;

const listing = (locale: string) =>
  ({
    locale,
    title: "T",
    short_description: "S",
    description: "D",
    keywords: "",
    screenshots: [],
    screenshots_tablet: [],
  }) as unknown as Listing;

const ASSETS_ONLY = { text: false, screenshots: false, storeAssets: true, privacyAndWhatsNew: false };

describe("localized icon", () => {
  it("sends a language its own icon, flagged as localized", async () => {
    const [update] = await buildUpdatesFromListings(project, [listing("fr-FR")], ASSETS_ONLY);
    expect(update.iconLocalized).toBe(true);
    expect(update.icon?.buffer.toString()).toBe("p1/icon/locales/fr-FR.png");
  });

  it("falls back to the project icon when the language has none", async () => {
    const [update] = await buildUpdatesFromListings(project, [listing("de-DE")], ASSETS_ONLY);
    expect(update.iconLocalized).toBeUndefined();
    expect(update.icon?.buffer.toString()).toBe("p1/icon/icon.png");
  });

  it("does not take a localized icon for a language whose code only starts the same", async () => {
    const [update] = await buildUpdatesFromListings(project, [listing("fr")], ASSETS_ONLY);
    expect(update.iconLocalized).toBeUndefined();
  });
});

describe("pushesIcon (Play Store)", () => {
  const icon = { buffer: Buffer.from("x"), fileName: "x.png" };

  it("pushes a localized icon on its own language, default or not", () => {
    const update = { locale: "fr-FR", icon, iconLocalized: true };
    expect(pushesIcon(update, false)).toBe(true);
    expect(pushesIcon(update, true)).toBe(true);
  });

  it("pushes the project icon on the default language only", () => {
    const update = { locale: "de-DE", icon };
    expect(pushesIcon(update, false)).toBe(false);
    expect(pushesIcon(update, true)).toBe(true);
  });

  it("pushes nothing without an icon", () => {
    expect(pushesIcon({ locale: "fr-FR", iconLocalized: true }, true)).toBe(false);
  });
});
