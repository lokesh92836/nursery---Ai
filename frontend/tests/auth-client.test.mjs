import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../src/lib/api-client.js", import.meta.url), "utf8");
const { apiClient, getStoredTokens, setStoredTokens, uploadFileViaBackend } = await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);

const store = new Map();
const events = new EventTarget();
globalThis.window = { localStorage: { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value), removeItem: key => store.delete(key) }, dispatchEvent: event => events.dispatchEvent(event) };
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

test("expired sessions refresh once for concurrent requests", async () => {
  store.clear();
  setStoredTokens({ uid: "u1", email: "a@example.test", id_token: "old", refresh_token: "refresh", expires_at: Date.now() - 1 });
  let refreshes = 0;
  globalThis.fetch = async (url, options) => {
    if (url.endsWith("/auth/refresh")) { refreshes++; await new Promise(resolve => setTimeout(resolve, 10)); return json({ uid: "u1", id_token: "new", refresh_token: "next", expires_in: 3600 }); }
    assert.equal(options.headers.get("Authorization"), "Bearer new");
    return json({ uid: "u1", role: "farmer" });
  };
  await Promise.all([apiClient.authMe(), apiClient.getMyProfile()]);
  assert.equal(refreshes, 1);
  assert.equal(getStoredTokens().id_token, "new");
});

test("an older unauthorized response does not refresh a newer token", async () => {
  store.clear();
  setStoredTokens({ uid: "u1", id_token: "old", refresh_token: "refresh", expires_at: Date.now() + 60000 });
  let refreshes = 0;
  globalThis.fetch = async (url, options) => {
    if (url.endsWith("/auth/refresh")) { refreshes++; return json({ uid: "u1", id_token: "new", refresh_token: "next", expires_in: 3600 }); }
    if (options.headers.get("Authorization") === "Bearer old") {
      if (url.endsWith("/users/me")) await new Promise(resolve => setTimeout(resolve, 25));
      return json({ error: { message: "Expired" } }, 401);
    }
    return json({ uid: "u1", role: "farmer" });
  };
  await Promise.all([apiClient.authMe(), apiClient.getMyProfile()]);
  assert.equal(refreshes, 1);
  assert.equal(getStoredTokens().id_token, "new");
});

test("a refresh completing after logout does not restore the session", async () => {
  store.clear();
  setStoredTokens({ uid: "u1", id_token: "old", refresh_token: "refresh", expires_at: Date.now() - 1 });
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  globalThis.fetch = async url => {
    if (url.endsWith("/auth/refresh")) { await pending; return json({ uid: "u1", id_token: "new", refresh_token: "next", expires_in: 3600 }); }
    throw new Error("The authenticated request should not be sent after logout");
  };
  const request = apiClient.authMe();
  setStoredTokens(null);
  release();
  await assert.rejects(request, error => error.code === "session_changed");
  assert.equal(getStoredTokens(), null);
});

test("public login requests do not send an existing user's bearer token", async () => {
  store.clear();
  setStoredTokens({ uid: "u1", id_token: "old", refresh_token: "refresh", expires_at: Date.now() + 60000 });
  globalThis.fetch = async (url, options) => {
    assert.equal(options.headers.has("Authorization"), false);
    return json({ uid: "u2" });
  };
  await apiClient.login({ email: "other@example.test", password: "password" });
});

test("a response from a previous account is discarded after switching accounts", async () => {
  store.clear();
  setStoredTokens({ uid: "farmer", id_token: "farmer-token", expires_at: Date.now() + 60000 });
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  globalThis.fetch = async () => { await pending; return json({ uid: "farmer", role: "farmer" }); };
  const request = apiClient.authMe();
  setStoredTokens({ uid: "nursery", id_token: "nursery-token", expires_at: Date.now() + 60000 });
  release();
  await assert.rejects(request, error => error.code === "session_changed");
  assert.equal(getStoredTokens().uid, "nursery");
});

test("marking a saved notification read uses the authenticated alerts endpoint", async () => {
  store.clear();
  setStoredTokens({ uid: "farmer", id_token: "farmer-token", expires_at: Date.now() + 60000 });
  globalThis.fetch = async (url, options) => {
    assert.ok(url.endsWith("/api/v1/notifications/alerts/alert123/read"));
    assert.equal(options.method, "PATCH");
    assert.equal(options.headers.get("Authorization"), "Bearer farmer-token");
    return json({ id: "alert123", read: true });
  };
  assert.equal((await apiClient.markNotificationAlertRead("alert123")).read, true);
});

test("signed photo upload sends bytes without a bearer authorization header", async () => {
  store.clear();
  setStoredTokens({ uid: "u1", id_token: "id", refresh_token: "refresh", expires_at: Date.now() + 60000 });
  const file = new Blob(["photo"], { type: "image/png" });
  Object.defineProperty(file, "name", { value: "photo.png" });
  globalThis.fetch = async (url, options) => {
    if (url.endsWith("/upload-sessions")) return json({ upload_session_id: "file-1", signed_url: "https://storage.example/upload?token=signed", token: "signed" });
    if (url.startsWith("https://storage.example")) { assert.equal(options.method, "PUT"); assert.equal(options.headers.Authorization, undefined); assert.equal(options.body, file); return new Response(null, { status: 200 }); }
    if (url.endsWith("/upload-sessions/file-1/complete")) return json({ file_id: "file-1" });
    throw new Error(`Unexpected request: ${url}`);
  };
  assert.equal((await uploadFileViaBackend("nursery-images", file)).file_id, "file-1");
});
