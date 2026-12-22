import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const html = await readFile(new URL("../../index.html", import.meta.url), "utf8");
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
function createPage(fetch) {
  const elements = new Map();
  function element(id = "") {
    return { id, value: id === "api" ? "http://localhost:8000" : "", disabled: false, textContent: "", children: [], handlers: {},
      addEventListener(name, handler) { this.handlers[name] = handler; },
      replaceChildren() { this.children = []; }, appendChild(child) { this.children.push(child); }, click() {} };
  }
  const get = id => { if (!elements.has(id)) elements.set(id, element(id)); return elements.get(id); };
  const document = { getElementById: get, createElement: () => element(), querySelectorAll: () => [...elements.values()].filter(e => e.id !== "api") };
  const context = { document, URL, Blob, setTimeout, confirm: () => true, fetch };
  vm.runInNewContext(script, context);
  return { get, async upload(role, text) { await get(`${role}-file`).handlers.change({ target: { files: [{ text: async () => text }] } }); } };
}

test("nursery import accepts required columns without optional columns", async () => {
  let sent;
  const page = createPage(async (_url, options) => { sent = JSON.parse(options.body); return { ok: true, json: async () => ({}) }; });
  const csv = "email,password,display_name,role,nursery_name,owner_name,registration_number,years_in_operation,address_line,village_town,mandal_taluk,district,state,pin_code,phone_number,nursery_type,categories,specialties,production_capacity,capacity_period\nowner@example.com,Password123,Owner,nursery,Green Nursery,Owner,REG123,2,Main Road,Town,Mandal,District,State,500001,9876543210,retail,fruit,Seedlings,1000,month";
  await page.upload("nursery", csv);
  assert.equal(page.get("nursery-submit").disabled, false);
  await page.get("nursery-submit").onclick();
  assert.equal(sent.role, "nursery");
  assert.deepEqual(sent.nursery_details.categories, ["fruit"]);
  assert.match(page.get("nursery-status").textContent, /1 registered/);
});

test("rate-limited registrations remain available for retry", async () => {
  const page = createPage(async () => ({ ok: false, status: 429, json: async () => ({}) }));
  await page.upload("farmer", "email,password,display_name,role\nfarmer@example.com,Password123,Farmer,farmer");
  await page.get("farmer-submit").onclick();
  assert.equal(page.get("farmer-submit").disabled, false);
  assert.match(page.get("farmer-rows").children[0].children[4].textContent, /Rate limit/);
});

test("uncertain registration is not automatically retried", async () => {
  const page = createPage(async () => { throw new Error("connection lost"); });
  await page.upload("farmer", "email,password,display_name,role\nfarmer@example.com,Password123,Farmer,farmer");
  await page.get("farmer-submit").onclick();
  assert.equal(page.get("farmer-submit").disabled, true);
  assert.match(page.get("farmer-status").textContent, /1 need account verification/);
});
