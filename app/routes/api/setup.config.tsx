import { nanoid } from "nanoid";
import { fail, readJson } from "~/.server/api";
import { saveConfig } from "~/.server/config";
import { validateCsrf } from "~/.server/csrf";
import { initDatabase, isFirstRun, resetDatabase } from "~/.server/db";
import { rateLimit } from "~/.server/rate-limit";
import { getStorage, resetStorage } from "~/.server/storage";

/** First step of finishing the setup wizard: stores the database and storage choices and checks that the database answers. */
export async function action({ request }: { request: Request }) {
  if (request.method !== "POST") return fail("Method not allowed", 405);
  if (!isFirstRun()) return fail("Setup already completed", 403);
  const csrfError = await validateCsrf(request);
  if (csrfError) return csrfError;
  const limited = rateLimit("setup", request, 20, 10 * 60 * 1000);
  if (limited) return limited;

  const body = await readJson(request);
  // One line per value: a line break would add settings of its own to the file
  const clean = (v: unknown) => String(v ?? "").replace(/[\r\n]/g, "").trim();

  const values: Record<string, string> = {
    DB_TYPE: body.dbType === "mysql" ? "mysql" : "sqlite",
    STORAGE_TYPE: body.storageType === "s3" ? "s3" : "local",
  };
  if (values.DB_TYPE === "mysql") {
    Object.assign(values, {
      DB_HOST: clean(body.dbHost) || "localhost", DB_PORT: clean(body.dbPort) || "3306",
      DB_USER: clean(body.dbUser) || "root", DB_PASSWORD: clean(body.dbPassword), DB_NAME: clean(body.dbName) || "rxshare",
    });
  }
  if (values.STORAGE_TYPE === "s3") {
    Object.assign(values, {
      S3_BUCKET: clean(body.s3Bucket), S3_REGION: clean(body.s3Region) || "us-east-1",
      S3_ACCESS_KEY: clean(body.s3AccessKey), S3_SECRET_KEY: clean(body.s3SecretKey),
      ...(body.s3Endpoint ? { S3_ENDPOINT: clean(body.s3Endpoint) } : {}),
    });
  }

  const before = Object.fromEntries(Object.keys(values).map((k) => [k, process.env[k]]));
  Object.assign(process.env, values);
  const restore = () => { for (const [k, v] of Object.entries(before)) if (v === undefined) delete process.env[k]; else process.env[k] = v; };
  await resetDatabase();
  try {
    await initDatabase();
  } catch (err: any) {
    restore();
    await resetDatabase();
    const reasons: Record<string, string> = {
      ECONNREFUSED: "Nothing answers at that host and port.", ENOTFOUND: "That host name does not exist.", ETIMEDOUT: "The host did not answer in time.",
      ER_ACCESS_DENIED_ERROR: "The user name or password was not accepted.", ER_DBACCESS_DENIED_ERROR: "That user may not use this database.", ER_BAD_DB_ERROR: "That database does not exist. Create it first.",
      HANDSHAKE_NO_SSL_SUPPORT: "Databases outside your network need TLS, and this server does not offer it. Set DB_SSL=false to connect anyway.",
      HANDSHAKE_SSL_ERROR: "The server's TLS certificate was not accepted. Set DB_SSL_CA to its certificate file.",
    };
    return fail(`Could not use the database. ${reasons[err?.code] ?? err?.message ?? ""}`.trim());
  }

  try {
    resetStorage();
    const storage = await getStorage();
    const [name, content] = [`rxshare-check-${nanoid(8)}`, Buffer.from("RXShare can write here")];
    await storage.save(name, content);
    const same = content.equals(await storage.read(name));
    await storage.delete(name);
    if (!same) throw new Error("A test file came back different.");
  } catch (err: any) {
    restore();
    resetStorage();
    await resetDatabase();
    const reasons: Record<string, string> = {
      NoSuchBucket: "That bucket does not exist. Create it first.", InvalidAccessKeyId: "The access key was not accepted.", SignatureDoesNotMatch: "The secret key was not accepted.",
      AccessDenied: "That key may not read, write and delete in this bucket.", ENOTFOUND: "That endpoint does not exist.", ECONNREFUSED: "Nothing answers at that endpoint.",
      EACCES: "The data folder is not writable.",
    };
    return fail(`Could not use the storage. ${reasons[err?.name] ?? reasons[err?.code] ?? err?.message ?? ""}`.trim());
  }

  try {
    restore();
    saveConfig(values);
    resetStorage();
    return Response.json({ success: true });
  } catch (err: any) {
    return fail(`Could not save the settings: ${err?.message}`, 500);
  }
}
