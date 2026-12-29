/**
 * Secrets the store keeps for a workspace, encrypted.
 *
 * The key is made from SECRETS_KEY, which is in the server's settings and
 * never in the database: a copy of the database alone opens none of them.
 * Each is sealed for one place (a workspace), and opens nowhere else.
 */
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'crypto';

const VERSION = 'v1';

export interface SecretBox {
  seal(secret: string, place: string): string;
  /** Null when it was not sealed with this key, or not for this place. */
  open(sealed: string, place: string): string | null;
}

export function createSecretBox(secretsKey: string): SecretBox {
  const key = Buffer.from(
    hkdfSync('sha256', secretsKey, 'system-design-store', 'workspace secrets', 32),
  );
  return {
    seal(secret, place) {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      cipher.setAAD(Buffer.from(place));
      const text = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
      return [VERSION, iv, cipher.getAuthTag(), text]
        .map((part) => (typeof part === 'string' ? part : part.toString('base64url')))
        .join('.');
    },
    open(sealed, place) {
      const [version, iv, tag, text] = sealed.split('.');
      if (version !== VERSION || !iv || !tag || text === undefined) return null;
      try {
        const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'), {
          authTagLength: 16,
        });
        decipher.setAAD(Buffer.from(place));
        decipher.setAuthTag(Buffer.from(tag, 'base64url'));
        return Buffer.concat([
          decipher.update(Buffer.from(text, 'base64url')),
          decipher.final(),
        ]).toString('utf8');
      } catch {
        return null;
      }
    },
  };
}
