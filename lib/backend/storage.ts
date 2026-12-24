import {
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { createPresignedPost } from "@aws-sdk/s3-presigned-post";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type { BackendError } from "./types";

type Result<T> = { data: T; error: null } | { data: null; error: BackendError };

let cached: { key: string; client: S3Client } | undefined;

function s3(): { client: S3Client; bucket: string } {
  // Amplify's S3 integration provides BUCKET_NAME and BUCKET_REGION.
  const bucket = process.env.BUCKET_NAME?.trim();
  if (!bucket) throw new Error("BUCKET_NAME is required for file storage.");
  const region = process.env.BUCKET_REGION?.trim() || "us-east-1";
  const endpoint = process.env.HELP_DESK_S3_ENDPOINT?.trim() || undefined;
  const key = `${region}|${endpoint ?? ""}`;
  if (cached?.key !== key) {
    cached = {
      key,
      client: new S3Client({
        region,
        ...(endpoint ? { endpoint, forcePathStyle: true } : {}),
      }),
    };
  }
  return { client: cached.client, bucket };
}

function objectKey(area: string, path: string): string {
  if (
    !/^[a-z-]+$/.test(area) ||
    !path ||
    path.split("/").some((part) => !part || part === "." || part === "..")
  ) {
    throw new Error("Invalid storage path.");
  }
  return `${area}/${path}`;
}

async function attempt<T>(run: () => Promise<T>): Promise<Result<T>> {
  try {
    return { data: await run(), error: null };
  } catch (error) {
    return {
      data: null,
      error: {
        message: error instanceof Error ? error.message : "Storage error",
      },
    };
  }
}

/** One area is what used to be one bucket: a prefix in the private S3 bucket. */
function area(name: string) {
  return {
    upload: (
      path: string,
      body: Uint8Array | Blob,
      options: { contentType?: string; upsert?: boolean } = {}
    ) =>
      attempt(async () => {
        const { client, bucket } = s3();
        const bytes =
          body instanceof Blob
            ? new Uint8Array(await body.arrayBuffer())
            : body;
        await client.send(
          new PutObjectCommand({
            Bucket: bucket,
            Key: objectKey(name, path),
            Body: bytes,
            ContentType: options.contentType,
            ...(options.upsert ? {} : { IfNoneMatch: "*" }),
          })
        );
        return { path };
      }),
    download: (path: string) =>
      attempt(async () => {
        const { client, bucket } = s3();
        const object = await client.send(
          new GetObjectCommand({ Bucket: bucket, Key: objectKey(name, path) })
        );
        if (!object.Body) throw new Error("Empty object");
        const bytes = await object.Body.transformToByteArray();
        return new Blob([new Uint8Array(bytes)], { type: object.ContentType });
      }),
    remove: (paths: string[]) =>
      attempt(async () => {
        if (!paths.length) return [];
        const { client, bucket } = s3();
        const result = await client.send(
          new DeleteObjectsCommand({
            Bucket: bucket,
            Delete: {
              Objects: paths.map((path) => ({ Key: objectKey(name, path) })),
              Quiet: true,
            },
          })
        );
        if (result.Errors?.length) {
          throw new Error(result.Errors[0].Message ?? "Delete failed");
        }
        return paths.map((path) => ({ name: path }));
      }),
    createSignedUrl: (path: string, expiresIn: number) =>
      attempt(async () => {
        const { client, bucket } = s3();
        const signedUrl = await getSignedUrl(
          client,
          new GetObjectCommand({ Bucket: bucket, Key: objectKey(name, path) }),
          { expiresIn }
        );
        return { signedUrl };
      }),
    /** Lets a browser upload one file; S3 enforces the type and size itself. */
    createUpload: (path: string, contentType: string, maxBytes: number) =>
      attempt(async () => {
        const { client, bucket } = s3();
        return createPresignedPost(client, {
          Bucket: bucket,
          Key: objectKey(name, path),
          Expires: 300,
          Fields: { "Content-Type": contentType },
          Conditions: [
            ["content-length-range", 1, maxBytes],
            ["eq", "$Content-Type", contentType],
          ],
        });
      }),
  };
}

export const storage = { from: area };

export async function storageReachable(): Promise<boolean> {
  try {
    const { client, bucket } = s3();
    await client.send(new HeadBucketCommand({ Bucket: bucket }), {
      abortSignal: AbortSignal.timeout(3_000),
    });
    return true;
  } catch {
    return false;
  }
}
