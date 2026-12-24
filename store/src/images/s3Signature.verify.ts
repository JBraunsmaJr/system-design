/** Request signing, against the examples AWS publishes:
 * https://docs.aws.amazon.com/AmazonS3/latest/API/sig-v4-header-based-auth.html */
import { signS3Request } from './s3Signature.ts';

let failures = 0;
function assert(condition: boolean, message: string) {
  if (condition) console.log(`ok: ${message}`);
  else {
    failures++;
    console.error(`FAIL: ${message}`);
  }
}

const example = {
  accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
  secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
  region: 'us-east-1',
};
const at = new Date('2013-05-24T00:00:00.000Z');
const host = 'https://examplebucket.s3.amazonaws.com';
const signature = (request: Parameters<typeof signS3Request>[0]) =>
  signS3Request(request, example, at).authorization.split('Signature=')[1];

assert(
  signature({
    method: 'GET',
    url: new URL(`${host}/test.txt`),
    headers: { Range: 'bytes=0-9' },
  }) === 'f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41',
  'getting an object',
);
assert(
  signature({
    method: 'PUT',
    url: new URL(`${host}/test%24file.text`),
    headers: {
      Date: 'Fri, 24 May 2013 00:00:00 GMT',
      'x-amz-storage-class': 'REDUCED_REDUNDANCY',
    },
    body: new TextEncoder().encode('Welcome to Amazon S3.'),
  }) === '98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd',
  'putting one, with a character in its name that is escaped',
);
assert(
  signature({ method: 'GET', url: new URL(`${host}/?max-keys=2&prefix=J`) }) ===
    '34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7',
  'listing a bucket',
);

if (failures > 0) process.exit(1);
