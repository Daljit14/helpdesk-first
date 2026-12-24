export type SignedUpload = { url: string; fields: Record<string, string> };

/** Sends one file straight to S3 with a server-signed form. */
export async function sendUpload(
  upload: SignedUpload,
  file: File
): Promise<boolean> {
  const form = new FormData();
  for (const [name, value] of Object.entries(upload.fields)) {
    form.append(name, value);
  }
  form.append("file", file); // S3 ignores every field after the file.
  try {
    return (await fetch(upload.url, { method: "POST", body: form })).ok;
  } catch {
    return false;
  }
}
