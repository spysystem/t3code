import { assert, describe, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

import { ThreadMetadataMcpUpdateInput } from "./threadMetadataMcp.ts";

const decodeUpdate = Schema.decodeUnknownSync(ThreadMetadataMcpUpdateInput);

describe("ThreadMetadataMcpUpdateInput", () => {
  it("decodes a space move and rejects invalid spaces", () => {
    assert.deepEqual(decodeUpdate({ action: "set_space", space: "support" }), {
      action: "set_space",
      space: "support",
    });
    assert.deepEqual(decodeUpdate({ action: "set_space", space: "automation" }), {
      action: "set_space",
      space: "automation",
    });
    assert.throws(() => decodeUpdate({ action: "set_space" }));
    assert.throws(() => decodeUpdate({ action: "set_space", space: "elsewhere" }));
    assert.throws(() => decodeUpdate({ action: "rename", title: "Moved", space: "support" }));
  });
});
