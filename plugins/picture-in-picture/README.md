# Picture in picture

One panel button that asks the page's `<video>` element for picture-in-picture.

## What it does

- **No component work.** Nothing runs on enable; the plugin exists for its panel.
- **Overlay (one window, 280x110).** A "Picture in picture" button. Pressing it sends one `plugin-command` (`enter-pip`) over the shared preload bridge; main resolves it to `ctx.playback.enterPip()`, and the app forwards a `playback-command` of `{ type: "pip" }` to the music window, where the preload calls the element's own `requestPictureInPicture()`.

## What the panel can and cannot say

The seam is fire-and-forget, so the panel reports what the **app** did with the command — accepted or rejected — and never claims the video is in picture-in-picture. A **page-side refusal is invisible here**: `requestPictureInPicture()` needs transient user activation, and a call driven from main (rather than from a click inside the page) can be rejected by the browser. The preload already catches that rejection and writes it to the app log; the panel points there instead of pretending to know.

This is a real limitation of the seam, not of the panel: `PlaybackSeam.enterPip()` returns nothing, so no caller can observe the page's answer.

## Optional seam

`ctx.playback` is app-provided. Without it the command is rejected loudly and the panel's button is disabled with an explanation.

## Tests

`pnpm -F @lounge/plugin-picture-in-picture test` covers the definition (no component, no settings), `enter-pip` reaching a fake playback seam, rejection of unknown actions and of a missing seam, and both panel states.
