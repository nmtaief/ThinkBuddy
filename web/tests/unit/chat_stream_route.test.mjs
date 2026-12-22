import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const route = fs.readFileSync(
  path.join(here, "../../src/app/api/chat/stream/route.ts"),
  "utf8"
);

test("chat stream returns upstream body, not the outer earlyBody stream", () => {
  // Regression: handle() returned `new NextResponse(earlyBody)` while
  // earlyBody's pump was reading handle()'s response, throwing
  // "Response body object should not be disturbed or locked" and turning
  // every Buddy answer into BACKEND_ERROR.
  const earlyBodyResponses = route.match(/new NextResponse\(earlyBody/g) || [];
  assert.equal(earlyBodyResponses.length, 1, "only the final outer return may use earlyBody");
  assert.ok(route.includes("return new NextResponse(body, {"));
});
