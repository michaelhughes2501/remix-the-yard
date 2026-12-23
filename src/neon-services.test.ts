// End-to-end check of the Neon Auth sign-in and Object Storage wiring.
// Starts the real server.ts with NEON_AUTH_BASE_URL and the AWS_* storage
// settings pointed at two small local stand-ins: a JWKS endpoint holding a
// test signing key (Neon Auth signs its tokens the same way, with EdDSA), and
// an S3-style server that keeps objects in memory. The database is PGlite.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { spawn, type ChildProcess } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { generateKeyPair, exportJWK, SignJWT } from "jose";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 4500 + Math.floor(Math.random() * 400);
const base = `http://127.0.0.1:${PORT}`;
let server: ChildProcess;
let log = "";

// Neon Auth stand-in: serves the public key; tokens are signed with the private key.
let privateKey: CryptoKey;
let authBase = "";
const authServer = http.createServer();

// Object Storage stand-in: PUT, GET and DELETE on /<bucket>/<key>.
const objects = new Map<string, { body: Buffer; type: string }>();
const s3Server = http.createServer((req, res) => {
  const key = decodeURIComponent((req.url || "").split("?")[0]);
  const chunks: Buffer[] = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    if (req.method === "PUT") {
      objects.set(key, { body: Buffer.concat(chunks), type: String(req.headers["content-type"] || "") });
      res.writeHead(200, { ETag: '"test"' }).end();
    } else if (req.method === "GET") {
      const obj = objects.get(key);
      if (!obj) return res.writeHead(404, { "Content-Type": "application/xml" }).end("<Error><Code>NoSuchKey</Code></Error>");
      res.writeHead(200, { "Content-Type": obj.type, "Content-Length": obj.body.length }).end(obj.body);
    } else if (req.method === "DELETE") {
      objects.delete(key);
      res.writeHead(204).end();
    } else {
      res.writeHead(405).end();
    }
  });
});

const listen = (s: http.Server) =>
  new Promise<number>((resolve) => s.listen(0, "127.0.0.1", () => resolve((s.address() as any).port)));

async function tokenFor(sub: string, email: string, name: string, issuer = new URL(authBase).origin) {
  return new SignJWT({ email, name })
    .setProtectedHeader({ alg: "EdDSA", kid: "test" })
    .setSubject(sub)
    .setIssuer(issuer)
    .setAudience(new URL(authBase).origin)
    .setIssuedAt()
    .setExpirationTime("15m")
    .sign(privateKey);
}

before(async () => {
  const pair = await generateKeyPair("EdDSA", { crv: "Ed25519" });
  privateKey = pair.privateKey as CryptoKey;
  const jwk = { ...(await exportJWK(pair.publicKey)), kid: "test", alg: "EdDSA" };
  authServer.on("request", (_req, res) => {
    res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ keys: [jwk] }));
  });
  const authPort = await listen(authServer);
  authBase = `http://127.0.0.1:${authPort}/neondb/auth`;
  const s3Port = await listen(s3Server);

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: "production",
    DB_DRIVER: "pglite",
    PORT: String(PORT),
    NEON_AUTH_BASE_URL: authBase,
    AWS_ENDPOINT_URL_S3: `http://127.0.0.1:${s3Port}`,
    AWS_ACCESS_KEY_ID: "test-key",
    AWS_SECRET_ACCESS_KEY: "test-secret",
    AWS_REGION: "us-east-2",
    STORAGE_BUCKET: "uploads",
  };
  delete env.DATABASE_URL;
  server = spawn(process.execPath, ["--import", "tsx", "server.ts"], { cwd: root, env });
  server.stdout?.on("data", (d) => (log += d));
  server.stderr?.on("data", (d) => (log += d));
  for (let i = 0; i < 450; i++) { // up to 90s: parallel PGlite startup is slow on small CI runners
    try {
      if ((await fetch(`${base}/api/health`)).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`server did not start:\n${log}`);
});

after(() => {
  server?.kill();
  authServer.close();
  s3Server.close();
});

async function call(method: string, url: string, token?: string, body?: unknown) {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data: any = text;
  try { data = JSON.parse(text); } catch {}
  return { status: res.status, data };
}

test("Neon Auth: a signed token signs the member in and creates their profile", async () => {
  const token = await tokenFor("11111111-1111-4111-8111-111111111111", "dana@example.com", "Dana R");
  const me = await call("GET", "/api/auth/me", token);
  assert.equal(me.status, 200, JSON.stringify(me.data) + log.slice(-1500));
  assert.equal(me.data.user.id, "11111111-1111-4111-8111-111111111111");
  assert.equal(me.data.user.email, "dana@example.com");
  assert.equal(me.data.user.username, "dana_r");

  const profile = await call("POST", "/api/auth/profile", token, { username: "dana", facility: "North", location: "Denver", bio: "hi" });
  assert.equal(profile.status, 200, JSON.stringify(profile.data));
  assert.equal(profile.data.user.username, "dana");
  assert.equal(profile.data.user.facility, "North");
  assert.equal((await call("POST", "/api/auth/profile", token, { username: "no spaces" })).status, 400);
});

test("Neon Auth: forged, wrong-issuer and missing tokens are refused, and old password routes are off", async () => {
  const other = await generateKeyPair("EdDSA", { crv: "Ed25519" });
  const forged = await new SignJWT({ email: "x@example.com" })
    .setProtectedHeader({ alg: "EdDSA", kid: "test" })
    .setSubject("22222222-2222-4222-8222-222222222222")
    .setIssuer(new URL(authBase).origin)
    .setExpirationTime("15m")
    .sign(other.privateKey);
  assert.equal((await call("GET", "/api/auth/me", forged)).status, 401);
  const wrongIssuer = await tokenFor("33333333-3333-4333-8333-333333333333", "y@example.com", "Y", "https://evil.example");
  assert.equal((await call("GET", "/api/auth/me", wrongIssuer)).status, 401);
  assert.equal((await call("GET", "/api/auth/me")).status, 401);
  assert.equal((await call("POST", "/api/auth/login", undefined, { username: "dana", password: "x" })).status, 410);
  assert.equal((await call("POST", "/api/auth/register", undefined, { username: "z", password: "x" })).status, 410);
});

test("Object Storage: files go to the bucket, come back as sent, and are removed on delete", async () => {
  const token = await tokenFor("44444444-4444-4444-8444-444444444444", "eli@example.com", "eli");
  const other = await tokenFor("55555555-5555-4555-8555-555555555555", "fay@example.com", "fay");
  const dataUrl = `data:image/png;base64,${Buffer.from("png bytes").toString("base64")}`;

  const doc = await call("POST", "/api/documents", token, { title: "ID", file_name: "id.png", file_type: "image/png", file_data: dataUrl });
  assert.equal(doc.status, 200, JSON.stringify(doc.data) + log.slice(-1500));
  const key = `/uploads/documents/44444444-4444-4444-8444-444444444444/${doc.data.id}`;
  assert.equal(objects.get(key)?.body.toString(), "png bytes", "the file bytes are in the bucket");
  assert.equal(objects.get(key)?.type, "image/png");

  const download = await call("GET", `/api/documents/${doc.data.id}/download`, token);
  assert.equal(download.data.file_data, dataUrl, "the download matches the upload exactly");
  assert.equal((await call("GET", `/api/documents/${doc.data.id}/download`, other)).status, 404, "other members can't read it");

  // The same file served as a profile photo.
  const avatar = await fetch(`${base}/api/avatar/${doc.data.id}`, { headers: { authorization: `Bearer ${token}` } });
  assert.equal(avatar.status, 200);
  assert.equal(Buffer.from(await avatar.arrayBuffer()).toString(), "png bytes");

  assert.equal((await call("DELETE", `/api/documents/${doc.data.id}`, token)).status, 200);
  assert.equal(objects.has(key), false, "deleting the document removes the file");
});
