import { LOUNGE_UI_STYLES } from "./generated-styles";

const STYLE_ID = "lounge-ui-styles";

/**
 * Injects the shared stylesheet once into a document.
 *
 * Host pages (YouTube / YouTube Music) receive it so plugin page scripts can
 * use the shared `lounge-ui-*` classes and tokens without each plugin shipping
 * its own copy. All selectors are prefixed or scoped, so injecting into a host
 * page cannot restyle the page itself.
 */
export const installLoungeUiStyles = (document: Document): void => {
  if (document.querySelector(`#${STYLE_ID}`) !== null) {
    return;
  }
  const parent = document.head;
  if (parent === null) {
    document.addEventListener(
      "DOMContentLoaded",
      () => {
        installLoungeUiStyles(document);
      },
      { once: true }
    );
    return;
  }
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = LOUNGE_UI_STYLES;
  parent.append(style);
};
