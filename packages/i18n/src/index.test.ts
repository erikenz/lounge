import { afterEach, describe, expect, it, vi } from "vitest";

import {
  DEFAULT_LANGUAGE,
  getLanguage,
  isLanguage,
  resolveLanguage,
  setLanguage,
  subscribeLanguage,
  SUPPORTED_LANGUAGES,
  t,
  translate,
} from "./index";

describe("index", () => {
  afterEach(() => {
    setLanguage(DEFAULT_LANGUAGE);
  });

  describe("@lounge/i18n", () => {
    it("lists English and Spanish with native labels", () => {
      expect(SUPPORTED_LANGUAGES).toStrictEqual([
        { code: "en", label: "English" },
        { code: "es", label: "Español" },
      ]);
    });

    it("translates the same key per language", () => {
      expect(translate("en", "settings.title")).toBe("Settings");
      expect(translate("es", "settings.title")).toBe("Configuración");
    });

    it("interpolates named parameters", () => {
      expect(
        translate("en", "settings.failedToStart", { reason: "boom" })
      ).toBe("Failed to start: boom");
      expect(
        translate("es", "about.detail", {
          repository: "repo",
          version: "1.2.0",
        })
      ).toContain("Versión 1.2.0\nrepo");
    });

    it("leaves unknown placeholders intact", () => {
      expect(translate("en", "about.title", {})).toBe("About {name}");
      expect(
        translate("en", "about.title", { name: undefined, unused: 1 })
      ).toBe("About {name}");
    });

    it("switches the active language and notifies subscribers once", () => {
      const listener = vi.fn<(language: "en" | "es") => void>();
      const unsubscribe = subscribeLanguage(listener);

      expect(getLanguage()).toBe("en");
      expect(t("menu.settings")).toBe("Settings…");

      setLanguage("es");

      expect(getLanguage()).toBe("es");
      expect(t("menu.settings")).toBe("Configuración…");
      expect(listener).toHaveBeenCalledOnce();

      // Setting the same language is not a change.
      setLanguage("es");

      expect(listener).toHaveBeenCalledOnce();

      unsubscribe();
      setLanguage("en");

      expect(listener).toHaveBeenCalledOnce();
    });

    it("tolerates a throwing subscriber", () => {
      const error = vi.spyOn(console, "warn").mockImplementation(() => {});
      const unsubscribeBad = subscribeLanguage(() => {
        throw new Error("boom");
      });
      const good = vi.fn<(language: "en" | "es") => void>();
      const unsubscribeGood = subscribeLanguage(good);

      setLanguage("es");

      expect(good).toHaveBeenCalledWith("es");
      expect(error).toHaveBeenCalledOnce();

      unsubscribeBad();
      unsubscribeGood();
      error.mockRestore();
    });

    it("recognises supported languages and resolves region tags", () => {
      expect(isLanguage("en")).toBe(true);
      expect(isLanguage("es")).toBe(true);
      expect(isLanguage("fr")).toBe(false);
      expect(isLanguage(null)).toBe(false);

      expect(resolveLanguage("es-MX")).toBe("es");
      expect(resolveLanguage("ES")).toBe("es");
      expect(resolveLanguage("fr")).toBe("en");
      expect(resolveLanguage(42)).toBe("en");
    });
  });
});
