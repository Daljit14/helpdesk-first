// Copy every Supabase Storage file to S3 and prove each copy is identical.
//
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY   source (set in your own shell)
//   BUCKET_NAME, BUCKET_REGION, AWS credentials   target
// Usage: node scripts/aws/copy-files.mjs <export-folder>
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import {
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";

const need = (name) => {
  const value = process.env[name];
  if (!value) throw new Error(`set ${name}`);
  return value;
};
const folder = process.argv[2];
if (!folder) throw new Error("give the export folder");
const source = need("SUPABASE_URL").replace(/\/$/, "");
const key = need("SUPABASE_SERVICE_ROLE_KEY");
const bucket = need("BUCKET_NAME");
const endpoint = process.env.HELP_DESK_S3_ENDPOINT;
const s3 = new S3Client({
  region: process.env.BUCKET_REGION ?? "us-east-1",
  ...(endpoint ? { endpoint, forcePathStyle: true } : {}),
});
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");

// Storage names here are ids and simple file names, so plain CSV splitting is
// enough; anything quoted is refused rather than guessed at.
const files = readFileSync(`${folder}/files.csv`, "utf8")
  .split("\n")
  .filter(Boolean)
  .map((line) => {
    if (line.includes('"')) throw new Error(`unsupported file name: ${line}`);
    const [area, name, type, size] = line.split(",");
    return { area, name, type, size: Number(size) };
  });

const manifest = [];
for (const file of files) {
  const path = `${file.area}/${file.name.split("/").map(encodeURIComponent).join("/")}`;
  const response = await fetch(`${source}/storage/v1/object/${path}`, {
    headers: { authorization: `Bearer ${key}`, apikey: key },
  });
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (file.size && bytes.length !== file.size)
    throw new Error(`${path}: got ${bytes.length} of ${file.size} bytes`);
  const target = { Bucket: bucket, Key: `${file.area}/${file.name}` };
  await s3.send(
    new PutObjectCommand({ ...target, Body: bytes, ContentType: file.type })
  );
  const copy = await s3.send(new GetObjectCommand(target));
  const copied = Buffer.from(await copy.Body.transformToByteArray());
  if (sha(copied) !== sha(bytes)) throw new Error(`${path}: copy differs`);
  manifest.push({ key: target.Key, bytes: bytes.length, sha256: sha(bytes) });
}
writeFileSync(
  `${folder}/files.manifest.json`,
  `${JSON.stringify(manifest, null, 2)}\n`,
  { mode: 0o600 }
);
console.log(`verified: ${manifest.length} of ${files.length} files identical`);
