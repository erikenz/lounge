/**
 * The serialised engine, run as source against a fake page.
 *
 * Every test here executes the exact string the app injects
 * (`renderVimEngineScript`), so these assertions cover what really lands in the
 * music window — including that the engine is self-contained, since a reference
 * to module scope would throw in the sandbox.
 */
import { describe, expect, it } from "vitest";

import { DEFAULT_KEYMAP } from "./keymap";
import { renderVimEngineTeardownScript } from "./script";
import {
  HINT_LIMIT,
  HINT_SELECTOR,
  runVimEngine,
  SEARCH_SELECTOR,
} from "./test-support/vim-harness";

describe("vim engine: install", () => {
  it("marks the page installed and shows the HUD flush in the bottom-right corner", () => {
    const page = runVimEngine();

    expect(page.installed()).toBe(true);
    expect(page.hud()?.textContent).toBe("NORMAL");
    expect(page.hud()?.style.right).toBe("0px");
    expect(page.hud()?.style.bottom).toBe("0px");
  });

  it("is idempotent: a second install adds no second key listener", () => {
    const page = runVimEngine();

    page.press("j");
    page.runAgain();
    page.press("j");

    expect(page.scrollCalls()).toHaveLength(2);
  });
});

describe("vim engine: scrolling", () => {
  it("scrolls one step down on j and up on k, swallowing both", () => {
    const page = runVimEngine();

    expect(page.press("j")).toBe(true);
    expect(page.scrollY()).toBe(60);

    page.press("k");

    expect(page.scrollY()).toBe(0);
  });

  it("applies a count prefix and then forgets it", () => {
    const page = runVimEngine();

    expect(page.press("5")).toBe(true);

    page.press("j");

    expect(page.scrollY()).toBe(300);

    page.press("j");

    expect(page.scrollY()).toBe(360);
  });

  it("scrolls half a viewport on d/u, multiplied by the count", () => {
    const page = runVimEngine({ innerHeight: 800 });

    page.press("d");

    expect(page.scrollY()).toBe(400);

    page.press("2");
    page.press("u");

    expect(page.scrollY()).toBe(-400);
  });

  it("jumps to the bottom on G and back to the top on gg", () => {
    const page = runVimEngine({ scrollHeight: 2000 });

    page.press("G");

    expect(page.scrollY()).toBe(2000);

    expect(page.press("g")).toBe(true);
    expect(page.scrollY()).toBe(2000);

    page.press("g");

    expect(page.scrollY()).toBe(0);
  });

  it("leaves keys it does not own to the page", () => {
    const page = runVimEngine();

    expect(page.press("x")).toBe(false);
    expect(page.scrollCalls()).toStrictEqual([]);
  });

  it("adds quick presses up instead of racing", () => {
    const page = runVimEngine();

    page.press("j");
    page.press("j");

    expect(page.scrollY()).toBe(120);
  });

  it("never throws out of the key handler", () => {
    const page = runVimEngine();
    page.setScrollingBroken(true);

    expect(() => page.press("j")).not.toThrow();
    expect(page.hud()?.textContent).toBe("NORMAL");
  });
});

describe("vim engine: insert mode", () => {
  it("swallows nothing while a text field is focused", () => {
    const page = runVimEngine();
    const field = page.element({ tagName: "input" });

    page.focus(field);

    expect(page.hud()?.textContent).toBe("INSERT");
    expect(page.press("j")).toBe(false);
    expect(page.scrollCalls()).toStrictEqual([]);
  });

  it("leaves insert mode on Escape and blurs the field", () => {
    const page = runVimEngine();
    const field = page.element({ tagName: "input" });
    page.focus(field);

    expect(page.press("Escape")).toBe(false);
    expect(field.parent).toBeNull();
    expect(page.hud()?.textContent).toBe("NORMAL");

    page.press("j");

    expect(page.scrollY()).toBe(60);
  });

  it("treats contenteditable as a text field", () => {
    const page = runVimEngine();
    const editor = page.element({ isContentEditable: true });

    page.focus(editor);

    expect(page.press("j")).toBe(false);
    expect(page.scrollCalls()).toStrictEqual([]);
  });
});

describe("vim engine: focus search", () => {
  it("focuses the first visible text input and puts the caret at the end", () => {
    const page = runVimEngine();
    const hidden = page.element({ hidden: true, tagName: "input" });
    const visible = page.element({ tagName: "input", value: "hello" });
    page.setCandidates(SEARCH_SELECTOR, [hidden, visible]);

    expect(page.press("/")).toBe(true);

    expect(visible.focusCount).toBe(1);
    expect(visible.selection).toStrictEqual({ end: 5, start: 5 });
    expect(hidden.focusCount).toBe(0);
    expect(page.hud()?.textContent).toBe("INSERT");
  });

  it("does nothing when the page has no search field", () => {
    const page = runVimEngine();
    page.setCandidates(SEARCH_SELECTOR, []);

    expect(() => page.press("/")).not.toThrow();
    expect(page.scrollCalls()).toStrictEqual([]);
  });
});

const withTargets = (count: number) => {
  const page = runVimEngine();
  const targets = Array.from({ length: count }, (_, index) =>
    page.element({ left: 10 * index, tagName: "a" })
  );
  page.setCandidates(HINT_SELECTOR, targets);
  return { page, targets };
};

/** One page with every kind of hintable element, in label order. */
const hintable = (hintAction: "click" | "focus") => {
  const page = runVimEngine({ hintAction });
  const link = page.element({
    attributes: { href: "/watch?v=1" },
    tagName: "a",
  });
  const button = page.element({ tagName: "button" });
  const roleButton = page.element({
    attributes: { role: "button" },
    tagName: "div",
  });
  const plain = page.element({ tagName: "div" });
  const field = page.element({ tagName: "input" });
  const area = page.element({ tagName: "textarea" });
  const select = page.element({ tagName: "select" });
  page.setCandidates(HINT_SELECTOR, [
    link,
    button,
    roleButton,
    plain,
    field,
    area,
    select,
  ]);
  return { area, button, field, link, page, plain, roleButton, select };
};

describe("vim engine: hints", () => {
  it("marks every visible focusable element with a label", () => {
    const page = runVimEngine();
    const first = page.element({ tagName: "a" });
    const second = page.element({ tagName: "button" });
    const hidden = page.element({ hidden: true, tagName: "a" });
    const offscreen = page.element({ tagName: "a", top: 5000 });
    page.setCandidates(HINT_SELECTOR, [first, second, hidden, offscreen]);

    page.press("f");

    expect(page.hud()?.textContent).toBe("HINT");
    expect(page.markers()).toHaveLength(2);
    expect(page.markers().map((marker) => marker.textContent)).toStrictEqual([
      "a",
      "s",
    ]);
  });

  it("caps the marker count", () => {
    const { page } = withTargets(HINT_LIMIT + 10);

    page.press("f");

    expect(page.markers()).toHaveLength(HINT_LIMIT);
  });

  it("focuses the element a typed label points at, then clears the markers", () => {
    const { page, targets } = withTargets(3);

    page.press("f");
    const [firstMarker] = page.markers();

    expect(firstMarker?.textContent).toBe("a");

    page.press("a");

    expect(targets[0]?.focusCount).toBe(1);
    expect(page.markers()).toHaveLength(0);
    expect(page.hud()?.textContent).toBe("NORMAL");
  });

  it("keeps collecting until a two-character label is complete", () => {
    const { page, targets } = withTargets(HINT_LIMIT);

    page.press("f");

    expect(page.press("s")).toBe(true);
    expect(page.markers()).toHaveLength(HINT_LIMIT);

    page.press("a");

    expect(targets[0]?.focusCount).toBe(1);
    expect(page.markers()).toHaveLength(0);
  });

  it("clears markers on Escape", () => {
    const { page } = withTargets(3);
    page.press("f");

    expect(page.press("Escape")).toBe(true);
    expect(page.markers()).toHaveLength(0);
    expect(page.hud()?.textContent).toBe("NORMAL");
  });

  it("clears markers when the window loses focus", () => {
    const { page } = withTargets(3);
    page.press("f");

    page.blurWindow();

    expect(page.markers()).toHaveLength(0);
    expect(page.hud()?.textContent).toBe("NORMAL");
  });

  it("clears markers when a label cannot be completed", () => {
    const { page } = withTargets(1);
    page.press("f");

    page.press("z");

    expect(page.markers()).toHaveLength(0);
    expect(page.hud()?.textContent).toBe("NORMAL");
  });

  it("does nothing when the page has no focusable element", () => {
    const page = runVimEngine();
    page.setCandidates(HINT_SELECTOR, []);

    page.press("f");

    expect(page.markers()).toHaveLength(0);
    expect(page.hud()?.textContent).toBe("NORMAL");
  });
});

describe("vim engine: hint action", () => {
  it("focus only by default, so nothing is pressed on a stray keystroke", () => {
    const { button, link, page } = hintable("focus");

    page.press("f");
    page.press("a");

    expect(link.focusCount).toBe(1);
    expect(link.clickCount).toBe(0);
    expect(button.clickCount).toBe(0);
  });

  it("clicks a link, a button and a role=button, and still focuses them", () => {
    const { button, link, page, roleButton } = hintable("click");

    page.press("f");
    page.press("a");

    expect(link.clickCount).toBe(1);
    expect(link.focusCount).toBe(1);

    page.press("f");
    page.press("s");

    expect(button.clickCount).toBe(1);

    page.press("f");
    page.press("d");

    expect(roleButton.clickCount).toBe(1);
  });

  it("never clicks a text field, a textarea or a select", () => {
    const { area, field, page, select } = hintable("click");

    // Labels run a=link, s=button, d=role, f=plain, g=field, h=textarea, j=select.
    // Each focus puts the engine in INSERT mode, so Esc hands the keys back
    // before the next label — exactly what a user typing into the field would do.
    for (const label of ["g", "h", "j"]) {
      page.press("f");
      page.press(label);
      page.press("Escape");
    }

    expect(field.clickCount).toBe(0);
    expect(area.clickCount).toBe(0);
    expect(select.clickCount).toBe(0);
    expect(field.focusCount).toBe(1);
    expect(area.focusCount).toBe(1);
    expect(select.focusCount).toBe(1);
  });

  it("leaves an element with no clickable meaning unclicked", () => {
    const { page, plain } = hintable("click");

    page.press("f");
    page.press("f");

    expect(plain.clickCount).toBe(0);
    expect(plain.focusCount).toBe(1);
  });

  it("no-ops when the element left the document mid-hint-mode", () => {
    const { link, page } = hintable("click");
    page.press("f");
    // The page re-rendered a row while the markers were up: the label now points
    // at a detached node.
    link.isConnected = false;

    expect(() => page.press("a")).not.toThrow();
    expect(link.clickCount).toBe(0);
    expect(link.focusCount).toBe(0);
    expect(page.markers()).toHaveLength(0);
    expect(page.hud()?.textContent).toBe("NORMAL");
  });
});

describe("vim engine: modified keys", () => {
  it("ignores a chord the page or the desktop owns", () => {
    const page = runVimEngine();

    for (const modifiers of [
      { ctrlKey: true },
      { altKey: true },
      { metaKey: true },
    ]) {
      expect(page.press("j", modifiers)).toBe(false);
    }

    expect(page.scrollCalls()).toStrictEqual([]);
    expect(page.hud()?.textContent).toBe("NORMAL");
  });

  it("still handles shift, which is how G is typed", () => {
    const page = runVimEngine({ scrollHeight: 2000 });

    expect(page.press("G", { shiftKey: true })).toBe(true);
    expect(page.scrollY()).toBe(2000);
  });
});

const noopKey = (): void => {
  // The page's handler only has to exist: the harness records what reaches it.
};

/**
 * A page with a site-side keydown handler, as YouTube installs one.
 *
 * The handler runs in the bubble phase on `document`, after the engine's
 * capture-phase listener on `window` — so it sees exactly the keys the engine
 * did not swallow.
 */
const pageWithSiteHandler = () => {
  const page = runVimEngine({ scrollHeight: 2000 });
  page.onPageKeydown(noopKey);
  return page;
};

describe("vim engine: key swallowing", () => {
  it("swallows f so the page's fullscreen shortcut never fires", () => {
    const page = pageWithSiteHandler();
    const link = page.element({
      attributes: { href: "/watch?v=1" },
      tagName: "a",
    });
    page.setCandidates(HINT_SELECTOR, [link]);

    expect(page.press("f")).toBe(true);

    expect(page.hud()?.textContent).toBe("HINT");
    expect(page.markers()).toHaveLength(1);
    expect(page.pageKeys()).toStrictEqual([]);
  });

  it("swallows every handled normal-mode key", () => {
    const page = pageWithSiteHandler();

    for (const key of ["j", "k", "d", "u", "G", "?", "5", "0"]) {
      expect(page.press(key)).toBe(true);
    }

    // The first half of `gg` is a prefix and is ours just as much as the match.
    expect(page.press("g")).toBe(true);
    expect(page.press("g")).toBe(true);

    expect(page.pageKeys()).toStrictEqual([]);
  });

  it("swallows / and focuses the field without a second page handler reacting", () => {
    const page = pageWithSiteHandler();
    const field = page.element({ tagName: "input", value: "query" });
    page.setCandidates(SEARCH_SELECTOR, [field]);

    expect(page.press("/")).toBe(true);

    expect(field.focusCount).toBe(1);
    expect(page.pageKeys()).toStrictEqual([]);
  });

  it("leaves an unhandled key and a bare Escape to the page", () => {
    const page = pageWithSiteHandler();

    expect(page.press("x")).toBe(false);
    expect(page.press(" ")).toBe(false);
    expect(page.press("Escape")).toBe(false);

    expect(page.pageKeys()).toStrictEqual(["x", " ", "Escape"]);
  });

  it("leaves chords to the page, modified or not", () => {
    const page = pageWithSiteHandler();

    for (const modifiers of [
      { ctrlKey: true },
      { altKey: true },
      { metaKey: true },
    ]) {
      expect(page.press("j", modifiers)).toBe(false);
    }

    expect(page.pageKeys()).toStrictEqual(["j", "j", "j"]);
    expect(page.scrollCalls()).toStrictEqual([]);
  });

  it("swallows a typed hint label, so its page shortcut cannot also fire", () => {
    const page = pageWithSiteHandler();
    const targets = ["a", "s", "d"].map((_, index) =>
      page.element({ left: 10 * index, tagName: "a" })
    );
    page.setCandidates(HINT_SELECTOR, targets);

    page.press("f");

    // `d` is half-page-down in NORMAL mode and a seek shortcut on YouTube.
    expect(page.press("d")).toBe(true);

    expect(targets[2]?.focusCount).toBe(1);
    expect(page.pageKeys()).toStrictEqual([]);
    expect(page.scrollCalls()).toStrictEqual([]);
  });

  it("swallows Escape in hint mode but not a modifier-only press", () => {
    const page = pageWithSiteHandler();
    page.setCandidates(HINT_SELECTOR, [
      page.element({ tagName: "a" }),
      page.element({ tagName: "a" }),
    ]);

    page.press("f");

    expect(page.press("Shift")).toBe(false);
    expect(page.press("Escape")).toBe(true);

    expect(page.pageKeys()).toStrictEqual(["Shift"]);
    expect(page.markers()).toHaveLength(0);
    expect(page.hud()?.textContent).toBe("NORMAL");
  });

  it("swallows nothing in insert mode, so typed keys reach the field", () => {
    const page = pageWithSiteHandler();
    const field = page.element({ tagName: "input" });
    page.focus(field);

    for (const key of ["j", "f", "/", "?", "5", "Escape"]) {
      expect(page.press(key)).toBe(false);
    }

    expect(page.pageKeys()).toStrictEqual(["j", "f", "/", "?", "5", "Escape"]);
    expect(page.scrollCalls()).toStrictEqual([]);
    expect(page.hud()?.textContent).toBe("NORMAL");
    expect(field.focusCount).toBe(1);
  });
});

describe("vim engine: HUD", () => {
  it("toggles visibility on ?", () => {
    const page = runVimEngine();

    page.press("?");

    expect(page.hud()?.style.display).toBe("none");

    page.press("?");

    expect(page.hud()?.style.display).toBe("block");
  });

  it("shows the pending count", () => {
    const page = runVimEngine();

    page.press("3");

    expect(page.hud()?.textContent).toBe("NORMAL 3");
  });
});

describe("vim engine: teardown", () => {
  it("removes the HUD and the key listener", () => {
    const page = runVimEngine();

    page.teardown();

    expect(page.installed()).toBe(false);
    expect(page.hud()).toBeUndefined();

    page.press("j");

    expect(page.scrollCalls()).toStrictEqual([]);
  });

  it("is what the plugin's disable path runs", () => {
    const page = runVimEngine();

    // The teardown script is a separate injection; it must reach the same hook.
    expect(renderVimEngineTeardownScript()).toContain("__loungeVimTeardown");

    page.teardown();

    expect(page.installed()).toBe(false);
  });
});

describe("vim engine: custom keymap", () => {
  it("honours a keymap baked in at install time", () => {
    const page = runVimEngine({
      keymap: { ...DEFAULT_KEYMAP, scrollDown: "n" },
    });

    expect(page.press("n")).toBe(true);
    expect(page.scrollY()).toBe(60);
    expect(page.press("j")).toBe(false);
    expect(page.scrollY()).toBe(60);
  });
});
