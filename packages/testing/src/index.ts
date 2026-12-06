/**
 * `@lounge/testing` — fixture infrastructure and the shared integration harness.
 *
 * Consumed as TypeScript source like the other workspace packages. The test
 * matrix itself lives beside this file (`*.test.ts`); what is exported here is
 * the reusable part: the fixture loader and the typed fixture shapes.
 *
 * The harness (`./support/harness`) and the wire mapping (`./support/wire`) stay
 * internal so test-only helpers never become public API by accident.
 */

export {
  FIXTURE_NAMES,
  fixturePath,
  isFixtureName,
  loadFixture,
  loadFixtureJson,
  type BrowseFixture,
  type FixtureFamily,
  type FixtureName,
  type FixturesByName,
  type HeartbeatFixture,
  type NestedVideoIdFixture,
  type NextFixture,
  type PlayabilityFixture,
  type PlayerFixture,
  type ThumbnailFixture,
  type TranscriptFixture,
  type VideoDetailsFixture,
} from "./fixtures";
