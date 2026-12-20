import { createHash, verify } from 'node:crypto';
import {
  constants,
  type FileHandle,
  open,
  readFile,
  rename,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { Readable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

import { Encrypter } from 'age-encryption';
import { UserRefreshClient } from 'google-auth-library';
import { z } from 'zod';

const id = z.string().regex(/^[A-Za-z0-9_-]+$/);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const manifest = z
  .object({
    name: z.string().regex(/^hytky-\d{4}-\d{2}-\d{2}\.dump\.age$/),
    size: z.number().int().positive(),
    sha256: digest,
    chunks: z.array(digest).nonempty(),
  })
  .strict();
type Archive = z.infer<typeof manifest>;
const block = 4 * 1024 * 1024;
const base = 'https://www.googleapis.com/drive/v3/files';
const fields = 'id,name,size,sha256Checksum,parents,trashed';

const chunk = async (file: FileHandle, archive: Archive, index: number) => {
  const start = index * block;
  const bytes = Buffer.alloc(Math.min(block, archive.size - start));
  const result = await file.read(bytes, 0, bytes.length, start);
  if (
    result.bytesRead !== bytes.length ||
    createHash('sha256').update(bytes).digest('hex') !== archive.chunks[index]
  )
    throw Error('Invalid chunk');
  return bytes;
};

const checkEnvelope = (bytes: Buffer) => {
  const prefix = bytes.subarray(0, 2048).toString('latin1');
  const header =
    /^age-encryption\.org\/v1\n-> (?:mlkem768x25519 [A-Za-z0-9+/]{1494}|X25519 [A-Za-z0-9+/]{43})\n[A-Za-z0-9+/]{43}\n--- [A-Za-z0-9+/]{43}\n/.exec(
      prefix
    );
  if (!header || bytes.length < header[0].length + 32)
    throw Error('Invalid age envelope');
};

const inspect = async (
  file: FileHandle,
  data: Buffer,
  signature: Buffer,
  key: Buffer
) => {
  if (!verify(null, data, key, signature)) throw Error('Invalid signature');
  const archive = manifest.parse(JSON.parse(data.toString()));
  const stat = await file.stat();
  if (
    !stat.isFile() ||
    stat.size !== archive.size ||
    archive.chunks.length !== Math.ceil(stat.size / block)
  )
    throw Error('Invalid archive');
  const hash = createHash('sha256');
  for (let i = 0; i < archive.chunks.length; i++) {
    const bytes = await chunk(file, archive, i);
    if (i === 0) checkEnvelope(bytes);
    hash.update(bytes);
  }
  if (hash.digest('hex') !== archive.sha256) throw Error('Invalid digest');
  return archive;
};

type Send = (url: string, options?: RequestInit) => Promise<Response>;
const json = async (response: Response) => {
  if (!response.ok) throw Error('Drive request failed');
  return response.json();
};

// Even a correctly signed fake envelope must pass through a second, independent
// age implementation. Only its output can reach the resumable upload code.
const wrap = async (
  input: FileHandle,
  archive: Archive,
  encrypter: Encrypter,
  output: FileHandle
) => {
  async function* verified() {
    for (let i = 0; i < archive.chunks.length; i++)
      yield await chunk(input, archive, i);
  }
  const encrypted = await encrypter.encrypt(
    Readable.toWeb(Readable.from(verified(), { objectMode: false }), {
      strategy: { highWaterMark: 1 },
    }) as ReadableStream<Uint8Array>
  );
  await output.writeFile(Readable.fromWeb(encrypted));
  const size = (await output.stat()).size;
  if (size <= archive.size) throw Error('Incomplete second envelope');
  const hash = createHash('sha256');
  const chunks: string[] = [];
  for (let offset = 0; offset < size; offset += block) {
    const bytes = Buffer.alloc(Math.min(block, size - offset));
    if (
      (await output.read(bytes, 0, bytes.length, offset)).bytesRead !==
      bytes.length
    )
      throw Error('Incomplete envelope');
    if (!offset) checkEnvelope(bytes);
    hash.update(bytes);
    chunks.push(createHash('sha256').update(bytes).digest('hex'));
  }
  return { name: archive.name, size, sha256: hash.digest('hex'), chunks };
};

const upload = async (
  send: Send,
  drive: string,
  fileId: string,
  file: FileHandle,
  archive: Archive,
  state: string
) => {
  const metadata =
    base + '/' + id.parse(fileId) + '?supportsAllDrives=true&fields=' + fields;
  let result = await send(metadata);
  if (result.status === 404) {
    await writeFile(
      state + '.tmp',
      JSON.stringify({ size: archive.size, sha256: archive.sha256 }),
      { mode: 0o600, flush: true }
    );
    await rename(state + '.tmp', state);
    const init = await send(
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Upload-Content-Type': 'application/octet-stream',
          'X-Upload-Content-Length': String(archive.size),
        },
        body: JSON.stringify({
          id: fileId,
          name: archive.name,
          parents: [id.parse(drive)],
        }),
      }
    );
    const location = init.headers.get('location');
    if (
      !init.ok ||
      !location ||
      new URL(location).origin !== 'https://www.googleapis.com'
    )
      throw Error('Invalid session');
    let offset = 0;
    let failures = 0;
    let probe = false;
    while (offset < archive.size) {
      const index = Math.floor(offset / block);
      const body = probe
        ? undefined
        : (await chunk(file, archive, index)).subarray(offset % block);
      const range = body ? offset + '-' + (offset + body.length - 1) : '*';
      const response = await send(location, {
        method: 'PUT',
        body,
        headers: {
          'Content-Range': 'bytes ' + range + '/' + archive.size,
          'Content-Type': 'application/octet-stream',
        },
      }).catch(() => null);
      if (response?.ok) break;
      if (response?.status === 308) {
        const header = response.headers.get('range');
        const next =
          header === null ? 0 : Number(/^bytes=0-(\d+)$/.exec(header)?.[1]) + 1;
        if (!Number.isSafeInteger(next) || next < offset || next > archive.size)
          throw Error('Invalid offset');
        if (next > offset) failures = 0;
        else if (++failures > 5) throw Error('Upload stalled');
        offset = next;
        probe = false;
      } else {
        if (
          (response && response.status < 500 && response.status !== 429) ||
          ++failures > 5
        )
          throw Error('Upload failed');
        await delay(500 * 2 ** failures);
        probe = true;
      }
    }
    result = await send(metadata);
  } else if (result.ok) {
    // A previous attempt may have completed before its response was lost.
    const expected = z
      .object({ size: z.number(), sha256: digest })
      .parse(JSON.parse(await readFile(state, 'utf8')));
    archive = { ...archive, ...expected };
  }
  const remote = z
    .object({
      id,
      name: z.string(),
      size: z.string(),
      parents: z.array(id),
      trashed: z.boolean(),
      sha256Checksum: digest,
    })
    .parse(await json(result));
  if (
    remote.id !== fileId ||
    remote.name !== archive.name ||
    remote.trashed !== false ||
    !remote.parents.includes(drive) ||
    remote.size !== String(archive.size) ||
    remote.sha256Checksum !== archive.sha256
  )
    throw Error('Drive verification failed');
  return archive.sha256;
};

const main = async () => {
  const drive = id.parse(process.argv[3]);
  const credentials = z
    .record(z.string(), z.unknown())
    .parse(JSON.parse(await readFile('/credentials.json', 'utf8')));
  const auth = UserRefreshClient.fromJSON(credentials);
  const send: Send = async (url, options) => {
    const headers = new Headers(options?.headers);
    const { token } = await auth.getAccessToken();
    if (!token) throw Error('Missing token');
    headers.set('Authorization', 'Bearer ' + token);
    return fetch(url, {
      ...options,
      headers,
      redirect: 'manual',
      signal: AbortSignal.timeout(90000),
    });
  };
  if (process.argv[2] === 'list') {
    const params = new URLSearchParams({
      driveId: drive,
      corpora: 'drive',
      includeItemsFromAllDrives: 'true',
      supportsAllDrives: 'true',
      q: "trashed=false and '" + drive + "' in parents",
      fields: 'nextPageToken,files(' + fields + ')',
    });
    for (;;) {
      const page = z
        .object({
          nextPageToken: z.string().optional(),
          files: z.array(
            z.object({
              name: z.string(),
              id,
              sha256Checksum: digest.optional(),
            })
          ),
        })
        .parse(await json(await send(base + '?' + params)));
      for (const row of page.files) {
        if (manifest.shape.name.safeParse(row.name).success)
          console.log(
            row.name,
            id.parse(row.id),
            digest.parse(row.sha256Checksum)
          );
      }
      if (!page.nextPageToken) break;
      params.set('pageToken', page.nextPageToken);
    }
    return;
  }
  if (process.argv[2] !== 'upload') throw Error('Unexpected operation');
  console.log(
    await processArchive(send, drive, process.argv[4], process.argv[5])
  );
};

export const processArchive = async (
  send: Send,
  drive: string,
  recipient: string,
  fileId?: string,
  queue = '/queue',
  scratch = '/scratch',
  key = '/verify.pem'
) => {
  const file = await open(
    queue + '/archive',
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
  );
  try {
    const archive = await inspect(
      file,
      await readFile(queue + '/manifest'),
      await readFile(queue + '/signature'),
      await readFile(key)
    );
    const encrypter = new Encrypter();
    encrypter.addRecipient(recipient);
    if (!fileId) {
      const ids = z
        .object({ ids: z.array(id) })
        .parse(
          await json(await send(base + '/generateIds?count=1&space=drive'))
        );
      return id.parse(ids.ids[0]);
    }
    const output = await open(scratch + '/outer', 'wx+', 0o600);
    try {
      await unlink(scratch + '/outer');
      const encrypted = await wrap(file, archive, encrypter, output);
      return await upload(
        send,
        drive,
        id.parse(fileId),
        output,
        encrypted,
        scratch + '/' + id.parse(fileId) + '-' + archive.sha256
      );
    } finally {
      await output.close();
    }
  } finally {
    await file.close();
  }
};

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main().catch(() => {
    console.error(
      'Drive backup failed validation, authorization, transfer or verification'
    );
    process.exitCode = 1;
  });
}
