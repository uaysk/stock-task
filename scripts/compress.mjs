import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
// The hashed paths are reused by Vite's manifest. Compression runs once at
// build time, so incoming users never contend for an on-demand compressor.
for (const name of readdirSync("dist/assets")) {
  if (!/\.(js|css)$/.test(name)) continue;
  const path = "dist/assets/" + name;
  const input = readFileSync(path);
  writeFileSync(path + ".gz", gzipSync(input, { level: 9 }));
  writeFileSync(
    path + ".br",
    brotliCompressSync(input, { params: { [constants.BROTLI_PARAM_QUALITY]: 9 } }),
  );
}
