import compression from "compression";
import express from "express";
import morgan from "morgan";
import path from "node:path";
import { createRequestHandler } from "@react-router/express";

// The production server. It differs from react-router-serve in three ways: uploads may take as long as they need,
// backup apps can speak WebDAV, and visitors without a proxy in front have an address of their own for rate limits.
process.env.NODE_ENV ??= "production";
const build = await import("./build/server/index.js");
const client = path.resolve("build/client");
const port = Number(process.env.PORT) || 3000;

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", true); // links say https:// when the proxy in front of this does
app.use(compression());
app.use("/assets", express.static(path.join(client, "assets"), { immutable: true, maxAge: "1y" }));
app.use(express.static(client));
app.use(express.static("public", { maxAge: "1h" }));
app.use(morgan("tiny"));

// React Router only knows the usual HTTP methods, so the WebDAV ones travel in a header. Browsers cannot send that
// header to another site without asking first, which also keeps other pages from using a saved WebDAV login.
app.use((req, _res, next) => {
  delete req.headers["x-dav-method"];
  if (/^\/dav(\/|$)/.test(req.path)) {
    req.headers["x-dav-method"] = req.method;
    if (req.method !== "GET" && req.method !== "HEAD") req.method = req.method === "PUT" ? "PUT" : "POST";
  }
  if (!req.headers["x-forwarded-for"] && !req.headers["x-real-ip"]) req.headers["x-real-ip"] = req.socket.remoteAddress;
  next();
});
app.all("/{*splat}", createRequestHandler({ build, mode: process.env.NODE_ENV }));

const server = app.listen(port, process.env.HOST, (err) => {
  if (err) throw err;
  console.log(`[rxshare] Running on http://${process.env.HOST || "localhost"}:${port}`);
});
// Node cuts off any request that takes longer than 5 minutes to arrive, which is what a long video on a slow line does.
// Instead, only connections with nothing going on are closed.
server.requestTimeout = 0;
server.timeout = 15 * 60 * 1000;

for (const signal of ["SIGTERM", "SIGINT"]) {
  process.once(signal, () => {
    server.close(() => process.exit(0));
    server.closeIdleConnections();
    setTimeout(() => process.exit(0), 8000).unref(); // Docker kills after 10 seconds; do not wait for open videos
  });
}
