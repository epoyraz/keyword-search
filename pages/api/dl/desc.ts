import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  gzipSync,
  brotliCompressSync,
  constants as zlibConstants,
} from "node:zlib";
import type { NextApiRequest, NextApiResponse } from "next";

// Serves raw job descriptions by id, sliced from the baked descriptions.json.
// The metadata-only jobs.json no longer ships description text, so clients fetch
// just the descriptions they need:
//   GET  /dl/desc?ids=a,b,c&v=<version>   — small sets (previews); cacheable.
//   POST /dl/desc   { "ids": [...] }      — large sets (advanced-query filter).
// Both return a { id: description } map (ids with no stored text are omitted).
//
// A Pages Router API route (reached via the /dl rewrite in next.config.ts)
// because App Router handlers can no longer send Content-Encoding — see
// [file].ts.

export const config = { api: { responseLimit: false, bodyParser: { sizeLimit: "8mb" } } };

// Parse descriptions.json once and keep it resident (~80 MB) — re-reading 32 MB
// from disk per request would be far slower. Concurrent first-hits share the
// one in-flight parse via the cached promise.
let descriptionsPromise: Promise<Record<string, string>> | null = null;
function loadDescriptions(): Promise<Record<string, string>> {
  if (!descriptionsPromise) {
    descriptionsPromise = readFile(
      path.join(process.cwd(), "public", "descriptions.json"),
      "utf8",
    ).then((text) => JSON.parse(text) as Record<string, string>);
  }
  return descriptionsPromise;
}

function pick(
  all: Record<string, string>,
  ids: string[],
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const id of ids) {
    const d = all[id];
    if (d) out[id] = d;
  }
  return out;
}

function respond(req: NextApiRequest, res: NextApiResponse, body: Record<string, string>): void {
  const raw = Buffer.from(JSON.stringify(body));
  const accept = String(req.headers["accept-encoding"] ?? "");

  let payload: Buffer = raw;
  let encoding = "";
  // Modest compression levels: these responses are dynamic (no precompressed
  // sibling) and usually tiny, so favour speed over ratio.
  if (/\bbr\b/.test(accept)) {
    encoding = "br";
    payload = brotliCompressSync(raw, {
      params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 5 },
    });
  } else if (/\bgzip\b/.test(accept)) {
    encoding = "gzip";
    payload = gzipSync(raw, { level: 6 });
  }

  res.setHeader("Content-Type", "application/json; charset=utf-8");
  // Keyed by ?v=<version> (immutable per build) — safe to cache forever. Only
  // the GET form is cacheable by browsers; harmless on the POST response.
  res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
  res.setHeader("Vary", "Accept-Encoding");
  if (encoding) res.setHeader("Content-Encoding", encoding);
  res.setHeader("Content-Length", payload.length);
  res.status(200).end(payload);
}

function parseIds(raw: unknown): string[] {
  if (typeof raw !== "string" || !raw) return [];
  return raw.split(",").map((s) => s.trim()).filter(Boolean);
}

export default async function handler(req: NextApiRequest, res: NextApiResponse): Promise<void> {
  if (req.method === "GET") {
    respond(req, res, pick(await loadDescriptions(), parseIds(req.query.ids)));
    return;
  }
  if (req.method === "POST") {
    // Next's body parser already answered malformed JSON with 400.
    const body: unknown = req.body;
    if (!body || typeof body !== "object") {
      res.status(400).end("Bad request");
      return;
    }
    const raw = (body as { ids?: unknown }).ids;
    respond(req, res, pick(await loadDescriptions(), Array.isArray(raw) ? raw.map(String) : []));
    return;
  }
  res.setHeader("Allow", "GET, POST");
  res.status(405).end();
}
