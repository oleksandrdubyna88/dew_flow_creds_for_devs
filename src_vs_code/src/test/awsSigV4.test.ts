import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { type S3Ask, signedForS3 } from '../awsSigV4';

/**
 * The examples that AWS prints in "Signature Calculations for the Authorization Header: Transferring Payload in a Single Chunk", with the key it prints
 * there (docs.aws.amazon.com/AmazonS3/latest/developerguide/sig-v4-header-based-auth.html). The key opens nothing.
 */

const SIGNER = { host: 'examplebucket.s3.amazonaws.com', region: 'us-east-1', keyId: 'AKIAIOSFODNN7EXAMPLE', secret: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY' };
const AT = new Date('2013-05-24T00:00:00Z');
const PLACE = 'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request';

const EXAMPLES: readonly (readonly [string, S3Ask, string, string])[] = [
  [
    'GET Object, with a range', { method: 'GET', path: '/test.txt', headers: { range: 'bytes=0-9' } }, '/test.txt',
    'SignedHeaders=host;range;x-amz-content-sha256;x-amz-date,Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41',
  ],
  [
    'GET Bucket (List Objects)', { method: 'GET', path: '/', query: { prefix: 'J', 'max-keys': '2' } }, '/?max-keys=2&prefix=J',
    'SignedHeaders=host;x-amz-content-sha256;x-amz-date,Signature=34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7',
  ],
  [
    'GET Bucket Lifecycle', { method: 'GET', path: '/', query: { lifecycle: '' } }, '/?lifecycle=',
    'SignedHeaders=host;x-amz-content-sha256;x-amz-date,Signature=fea454ca298b7da1c68078a5d1bdbfbbe0d65c699e0f91ac7a200a0136783543',
  ],
];

test('the signatures that AWS publishes', () => {
  for (const [name, asked, target, signed] of EXAMPLES) {
    const request = signedForS3(asked, SIGNER, AT);
    assert.equal(request.target, target, name);
    assert.equal(request.headers?.authorization, `${PLACE},${signed}`, name);
  }
});
