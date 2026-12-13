import { describe, expect, it } from "vitest";

import { pushOutcomeText } from "./pushOutcomeText.ts";

describe("pushOutcomeText", () => {
  it("names every outcome over the days shown, on all devices", () => {
    expect(pushOutcomeText({ days: 7, counts: { accepted: 12, refused: 0, gone: 1, gave_up: 2, no_device: 3 } })).toBe(
      "Last 7 days, all devices: 12 notifications accepted by the push service, 0 refused, 1 ended subscription removed, "
        + "2 given up after retries, 3 times with no device to notify.",
    );
    expect(pushOutcomeText({ days: 7, counts: { accepted: 1, refused: 1, gone: 0, gave_up: 0, no_device: 1 } })).toBe(
      "Last 7 days, all devices: 1 notification accepted by the push service, 1 refused, 0 ended subscriptions removed, "
        + "0 given up after retries, 1 time with no device to notify.",
    );
  });
});
