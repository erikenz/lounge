import { describe, expect, it } from "vitest";

import { parseIdentity, probeAccounts } from "../backend/inner-tube";

/** Trimmed from a real `account/accounts_list` answer. */
const identityFixture = (handle: string, byline: string) => ({
  actions: [
    {
      getMultiPageMenuAction: {
        menu: {
          multiPageMenuRenderer: {
            sections: [
              {
                items: [
                  {
                    accountByline: { simpleText: byline },
                    accountName: { simpleText: "Example Person" },
                    channelHandle: { simpleText: handle },
                    isSelected: true,
                    serviceEndpoint: { selectActiveIdentityEndpoint: {} },
                  },
                ],
              },
            ],
          },
        },
      },
    },
  ],
});

describe("accounts", () => {
  it("an identity is read out of the switcher's response", () => {
    const identity = parseIdentity(
      identityFixture("@channel-two", "1.2K subscribers")
    );

    expect(identity?.handle).toBe("@channel-two");
    expect(identity?.name).toBe("Example Person");
    expect(identity?.byline).toBe("1.2K subscribers");
    expect(identity?.selected).toBe(true);
    expect(parseIdentity({ actions: [] })).toBeUndefined();
  });

  it("probeAccounts keeps the indices that answer and stops after two misses", async () => {
    // A session with two identities at 0 and 1, and nothing above.
    const answers = new Map<number, unknown>([
      [0, identityFixture("@channel-one", "No subscribers")],
      [1, identityFixture("@channel-two", "1.2K subscribers")],
    ]);
    const asked: number[] = [];

    const found = await probeAccounts((index) => {
      asked.push(index);
      const data = answers.get(index);
      return Promise.resolve(
        data === undefined ? undefined : parseIdentity(data)
      );
    });

    expect(asked).toStrictEqual([0, 1, 2, 3]);
    expect(found.map((entry) => entry.index)).toStrictEqual([0, 1]);
    expect(found.map((entry) => entry.identity.handle)).toStrictEqual([
      "@channel-one",
      "@channel-two",
    ]);
  });

  it("probeAccounts binds the index the header asked about", async () => {
    // Only index 1 answers: the identity must carry index 1, not 0.
    const found = await probeAccounts((index) =>
      Promise.resolve(
        index === 1
          ? parseIdentity(identityFixture("@channel-two", "1.2K subscribers"))
          : undefined
      )
    );

    expect(found).toHaveLength(1);
    expect(found[0]?.index).toBe(1);
    expect(found[0]?.identity.handle).toBe("@channel-two");
  });
});
