// oxlint-disable consistent-function-scoping -- every helper below must stay
// nested inside `installDebloat`: the function is serialised with
// `Function.prototype.toString` and run in the page, where a module-scope helper
// would not exist.
/**
 * The page-world debloat engine, as one self-contained function.
 *
 * Ported from Watchdeck's `debloat`: hides the Shorts shelf by toggling a class,
 * never removing the site's nodes, so disabling the plugin puts the shelf back.
 * Re-scans on the site's own re-renders, coalesced to one animation frame.
 */
export interface DebloatEngineConfig {
  readonly hideShortsShelf: boolean;
}

export const installDebloat = (config: DebloatEngineConfig): void => {
  interface PageWindow extends Window {
    __loungeDebloatTeardown?: () => void;
  }

  const page = window as PageWindow;

  const HIDDEN_CLASS = "lounge-db-hidden";
  const STYLE_ID = "lounge-db-style";
  const SHORTS_SHELF_SELECTOR = [
    "ytd-rich-shelf-renderer[is-shorts]",
    "ytd-rich-shelf-renderer:has(ytm-shorts-lockup-view-model)",
  ].join(", ");
  const HIDDEN_STYLE = `.${HIDDEN_CLASS} { display: none; }`;

  const apply = (): void => {
    for (const shelf of document.querySelectorAll(SHORTS_SHELF_SELECTOR)) {
      shelf.classList.toggle(HIDDEN_CLASS, config.hideShortsShelf);
    }
  };

  let scanQueued = false;
  let frameId: number | undefined;
  const queueScan = (): void => {
    if (scanQueued) {
      return;
    }
    scanQueued = true;
    frameId = requestAnimationFrame(() => {
      scanQueued = false;
      frameId = undefined;
      apply();
    });
  };

  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = HIDDEN_STYLE;
  (document.head ?? document.documentElement).append(style);
  apply();

  const observer = new MutationObserver(() => {
    queueScan();
  });
  observer.observe(document.body ?? document.documentElement, {
    childList: true,
    subtree: true,
  });

  page.__loungeDebloatTeardown = () => {
    observer.disconnect();
    if (frameId !== undefined) {
      cancelAnimationFrame(frameId);
      frameId = undefined;
    }
    scanQueued = false;
    style.remove();
    for (const shelf of document.querySelectorAll(`.${HIDDEN_CLASS}`)) {
      shelf.classList.remove(HIDDEN_CLASS);
    }
    page.__loungeDebloatTeardown = undefined;
  };
};
