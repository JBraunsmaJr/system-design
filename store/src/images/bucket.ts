/**
 * Where image bytes go when the store is given a bucket: anything that
 * speaks the S3 API. Only the store uses it; browsers never do, and nothing
 * in it is public.
 */
import { awsEncode, signS3Request, type S3Credentials } from './s3Signature.ts';

export interface StoredObject {
  key: string;
  modifiedAt: Date;
}

export interface Bucket {
  put(key: string, bytes: Uint8Array, mimeType: string): Promise<void>;
  get(key: string): Promise<Uint8Array | null>;
  /** Removing what is not there is not an error. */
  delete(key: string): Promise<void>;
  /** Every object whose key starts with `prefix`, a page at a time. */
  list(prefix: string): AsyncGenerator<StoredObject[], void>;
}

export interface S3Config extends S3Credentials {
  /** http://seaweedfs:8333, https://s3.eu-west-1.amazonaws.com */
  endpoint: string;
  bucket: string;
}

/** Long enough for the largest image over a slow link; a bucket that has
 * stopped answering must not hold requests open for good. */
const TIMEOUT_MS = 30_000;

const unescapeXml = (text: string) =>
  text.replace(/&(?:#(\d+)|#x([0-9a-f]+)|(amp|lt|gt|quot|apos));/gi, (_, dec, hex, name) =>
    name
      ? { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[name.toLowerCase() as 'amp']
      : String.fromCodePoint(dec ? Number(dec) : parseInt(hex, 16)),
  );
const tag = (xml: string, name: string) => {
  const found = new RegExp(`<${name}>([^<]*)</${name}>`).exec(xml);
  return found ? unescapeXml(found[1]) : null;
};

export function createS3Bucket(config: S3Config): Bucket {
  const base = `${config.endpoint.replace(/\/+$/, '')}/${awsEncode(config.bucket)}`;

  async function send(method: string, path: string, body?: Uint8Array, mimeType?: string) {
    const url = new URL(`${base}${path}`);
    const headers = signS3Request(
      { method, url, body, headers: mimeType ? { 'content-type': mimeType } : {} },
      config,
    );
    return fetch(url, {
      method,
      headers,
      body: body as Uint8Array<ArrayBuffer> | undefined,
      // A signature is for one address; followed elsewhere it is refused
      // with a message that hides the real one.
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  }
  async function refused(what: string, response: Response): Promise<never> {
    const said = (await response.text().catch(() => '')).slice(0, 2000);
    throw new Error(
      `The image bucket refused to ${what}: ${response.status} ${tag(said, 'Code') ?? ''}`.trim(),
    );
  }
  const pathOf = (key: string) => `/${key.split('/').map(awsEncode).join('/')}`;

  return {
    async put(key, bytes, mimeType) {
      const response = await send('PUT', pathOf(key), bytes, mimeType);
      if (!response.ok) await refused('keep an image', response);
      await response.body?.cancel();
    },
    async get(key) {
      const response = await send('GET', pathOf(key));
      if (response.status === 404) {
        await response.body?.cancel();
        return null;
      }
      if (!response.ok) await refused('return an image', response);
      return new Uint8Array(await response.arrayBuffer());
    },
    async delete(key) {
      const response = await send('DELETE', pathOf(key));
      if (!response.ok && response.status !== 404) await refused('remove an image', response);
      await response.body?.cancel();
    },
    async *list(prefix) {
      let token: string | null = null;
      do {
        const query = [
          ...(token ? [`continuation-token=${awsEncode(token)}`] : []),
          'list-type=2',
          `prefix=${awsEncode(prefix)}`,
        ].join('&');
        const response = await send('GET', `/?${query}`);
        if (!response.ok) await refused('list its images', response);
        const xml = await response.text();
        yield [...xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)].flatMap(([, entry]) => {
          const key = tag(entry, 'Key');
          const modifiedAt = new Date(tag(entry, 'LastModified') ?? '');
          return key && !Number.isNaN(modifiedAt.getTime()) ? [{ key, modifiedAt }] : [];
        });
        token = tag(xml, 'IsTruncated') === 'true' ? tag(xml, 'NextContinuationToken') : null;
      } while (token);
    },
  };
}

/** For tests. */
export function createMemoryBucket(now: () => Date = () => new Date()): Bucket & {
  keys(): string[];
} {
  const objects = new Map<string, { bytes: Uint8Array; modifiedAt: Date }>();
  return {
    async put(key, bytes) {
      objects.set(key, { bytes: new Uint8Array(bytes), modifiedAt: now() });
    },
    async get(key) {
      return objects.get(key)?.bytes ?? null;
    },
    async delete(key) {
      objects.delete(key);
    },
    async *list(prefix) {
      yield [...objects]
        .filter(([key]) => key.startsWith(prefix))
        .map(([key, { modifiedAt }]) => ({ key, modifiedAt }));
    },
    keys: () => [...objects.keys()],
  };
}
