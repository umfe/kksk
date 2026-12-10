import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolveCfstOptions, runCfst, type CfstOptions, type CfstRunResult } from "kksk/cfst";
import * as other from "kksk/other";

const options: CfstOptions = resolveCfstOptions({ count: 2 });
const result: CfstRunResult = await runCfst([], options);
assert.equal(options.count, 2);
assert.deepEqual(result.ips, []);

const otherOptions: other.CfstOptions = { label: "other" };
assert.equal(other.resolveCfstOptions(otherOptions), "other");
// @ts-expect-error The other module's label option is not part of CFST.
type NotACfstOption = CfstOptions["label"];

const require = createRequire(import.meta.url);
assert.equal(require("kksk/cfst").resolveCfstOptions, resolveCfstOptions);
assert.equal(require("kksk/other").resolveCfstOptions, other.resolveCfstOptions);
assert.equal("CfstOptions" in require("kksk/cfst"), false);
assert.equal("CfstOptions" in other, false);
for (const privatePath of ["kksk/cfst/network", "kksk/cli", "kksk/commands"]) {
  assert.throws(() => require.resolve(privatePath));
}
