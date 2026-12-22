import { test } from "node:test";
import assert from "node:assert/strict";
import { geocode } from "../functions/_lib/geocode.js";

function stubFetch(hitWhen) {
  const calls = [];
  globalThis.fetch = async (url) => {
    const p = new URL(url).searchParams;
    calls.push(Object.fromEntries(p));
    const hit = hitWhen(p);
    return { json: async () => (hit ? [{ lat: "1.5", lon: "2.5" }] : []) };
  };
  return calls;
}

test("falls back to the city when the street does not match", async () => {
  const calls = stubFetch((p) => !p.has("street"));
  const geo = await geocode({ address: "8800 Eastlake Drive", city: "Burnaby", state: "British Columbia", country: "Canada" });
  assert.deepEqual(geo, { lat: 1.5, lng: 2.5 });
  assert.equal(calls[0].street, "8800 Eastlake Drive");
  assert.equal(calls[1].city, "Burnaby");
});

test("drops a wrong region before giving up on the city", async () => {
  const calls = stubFetch((p) => !p.has("state"));
  const geo = await geocode({ address: "", city: "Manama", state: "Northern", country: "Bahrain" });
  assert.deepEqual(geo, { lat: 1.5, lng: 2.5 });
  assert.equal(calls.length, 2);
});

test("never pins a club to just its country", async () => {
  const calls = stubFetch(() => false);
  assert.equal(await geocode({ country: "Bahrain" }), null);
  assert.equal(calls.length, 0);
});

test("a network failure returns null instead of throwing", async () => {
  globalThis.fetch = async () => { throw new Error("offline"); };
  assert.equal(await geocode({ city: "Burnaby" }), null);
});
