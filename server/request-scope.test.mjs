import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { requestScope } from "./request-scope.mjs";

test("scope cancellation is isolated to the ended session, listeners cleaned on close/dispose", () => {
  const app = new EventEmitter();
  const a = new EventEmitter(),
    b = new EventEmitter(),
    c = new EventEmitter();
  const ana = requestScope(app, { token: "one" }, a);
  const same = requestScope(app, { token: "one" }, b);
  const other = requestScope(app, { token: "two" }, c);
  assert.equal(app.listenerCount("session-ended"), 1);
  app.emit("session-ended", "one");
  for (const scope of [ana, same])
    assert.equal(scope.signal.reason.status, 401);
  assert.equal(other.signal.aborted, false);
  c.emit("close");
  assert.equal(other.signal.reason.name, "AbortError");
  for (const scope of [ana, same, other]) scope.dispose();
  for (const res of [a, b, c]) assert.equal(res.listenerCount("close"), 0);
  const later = requestScope(app, { token: "three" }, new EventEmitter());
  assert.equal(later.signal.aborted, false);
  later.dispose();
});
