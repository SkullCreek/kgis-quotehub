import { test } from "node:test";
import assert from "node:assert/strict";
import { buildCompanyPhone, parseCompanyPhone } from "./document-defaults";

test("parseCompanyPhone parses default phone string", () => {
  const res = parseCompanyPhone("+91-9998726601 / 9724485878");
  assert.deepEqual(res.selectedOptions, ["+91-9998726601", "9724485878"]);
  assert.equal(res.customPhone, "");
});

test("parseCompanyPhone detects 9008474779 option", () => {
  const res = parseCompanyPhone("+91-9998726601 / 9008474779");
  assert.deepEqual(res.selectedOptions, ["+91-9998726601", "9008474779"]);
  assert.equal(res.customPhone, "");
});

test("parseCompanyPhone separates custom phone numbers", () => {
  const res = parseCompanyPhone("+91-9998726601 / 9876543210");
  assert.deepEqual(res.selectedOptions, ["+91-9998726601"]);
  assert.equal(res.customPhone, "9876543210");
});

test("buildCompanyPhone combines options and custom text", () => {
  const built = buildCompanyPhone(["+91-9998726601", "9008474779"], "");
  assert.equal(built, "+91-9998726601 / 9008474779");

  const builtCustom = buildCompanyPhone(["+91-9998726601"], "0260-123456");
  assert.equal(builtCustom, "+91-9998726601 / 0260-123456");
});
