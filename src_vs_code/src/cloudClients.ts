import type { CloudClient } from './cloudClient';
import type { CloudEngine } from './cloudStore';
import { S3_CLIENT } from './s3Client';

/** The cloud storages that this version can ask (issue #519, step 4). A type is offered in the form only when its client stands here. */
export const CLOUD_CLIENTS: Partial<Readonly<Record<CloudEngine, CloudClient>>> = { s3: S3_CLIENT as CloudClient };
