// Uploaded files (the document vault and profile photos) in Neon Object Storage,
// reached through its S3-style API. Configure with the branch's storage values
// from the Neon Console (Connect > Storage):
//   AWS_ENDPOINT_URL_S3, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, AWS_REGION
// and STORAGE_BUCKET (defaults to "uploads", the bucket on the The_yard project).
// Without them, files stay in the database as before.
import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";

export type FileStorage = {
  bucket: string;
  put(key: string, body: Buffer, contentType?: string): Promise<void>;
  get(key: string): Promise<Buffer>;
  remove(key: string): Promise<void>;
};

export function createStorage(env: NodeJS.ProcessEnv): FileStorage | null {
  const endpoint = (env.AWS_ENDPOINT_URL_S3 || "").trim();
  const accessKeyId = (env.AWS_ACCESS_KEY_ID || "").trim();
  const secretAccessKey = (env.AWS_SECRET_ACCESS_KEY || "").trim();
  if (!endpoint || !accessKeyId || !secretAccessKey) return null;
  const bucket = (env.STORAGE_BUCKET || "uploads").trim();
  const client = new S3Client({
    region: env.AWS_REGION || "us-east-2",
    endpoint,
    credentials: { accessKeyId, secretAccessKey },
    forcePathStyle: true,
  });
  return {
    bucket,
    async put(key, body, contentType) {
      await client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType || "application/octet-stream" }));
    },
    async get(key) {
      const out = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
      return Buffer.from(await out.Body!.transformToByteArray());
    },
    async remove(key) {
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    },
  };
}

/** Splits a data URL ("data:image/png;base64,AAAA") into its header and bytes. Plain base64 has an empty header. */
export function splitDataUrl(value: string): { header: string; bytes: Buffer } {
  const marker = ";base64,";
  const at = value.startsWith("data:") ? value.indexOf(marker) : -1;
  if (at === -1) return { header: "", bytes: Buffer.from(value, "base64") };
  return { header: value.slice(0, at + marker.length), bytes: Buffer.from(value.slice(at + marker.length), "base64") };
}
