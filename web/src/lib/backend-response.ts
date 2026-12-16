import { brotliDecompressSync, gunzipSync, inflateSync } from "node:zlib";

/**
 * Edge proxies in front of the Render gateway may return brotli/gzip bodies
 * without a Content-Encoding header, which fetch will not auto-decompress.
 * Try plain JSON first, then common decompressors.
 */
function tryParseJson(buf: Buffer): unknown {
  try {
    return JSON.parse(buf.toString("utf8"));
  } catch {
    return undefined;
  }
}

function decompressVariants(buf: Buffer): Buffer[] {
  const out: Buffer[] = [];
  for (const decompress of [brotliDecompressSync, gunzipSync, inflateSync]) {
    try {
      out.push(decompress(buf));
    } catch {}
  }
  return out;
}

export async function readBackendJson(res: Response): Promise<Record<string, any>> {
  const buf = Buffer.from(await res.arrayBuffer());
  const direct = tryParseJson(buf);
  if (direct !== undefined) return direct as Record<string, any>;
  for (const decoded of decompressVariants(buf)) {
    const parsed = tryParseJson(decoded);
    if (parsed !== undefined) return parsed as Record<string, any>;
  }
  return {};
}

export async function readBackendText(res: Response): Promise<string> {
  const buf = Buffer.from(await res.arrayBuffer());
  const direct = tryParseJson(buf);
  if (direct !== undefined) return buf.toString("utf8");
  for (const decoded of decompressVariants(buf)) {
    if (tryParseJson(decoded) !== undefined) return decoded.toString("utf8");
  }
  return buf.toString("utf8");
}
