export const SPONSOR_BLOCK_REPOSITORY =
  "https://github.com/ajayyy/SponsorBlock";

export const sponsorBlockReleasePage = (tag?: string): string =>
  tag !== undefined && tag !== ""
    ? `${SPONSOR_BLOCK_REPOSITORY}/releases/tag/${tag}`
    : `${SPONSOR_BLOCK_REPOSITORY}/releases`;
