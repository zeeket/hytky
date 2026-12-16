// Local integration-test transport. Never forwards a request to the network.
import { createHash } from 'node:crypto';
import { appendFile, readFile } from 'node:fs/promises';
import { processArchive } from '../dist/backup.js';

const [queue, recipient, key, output] = process.argv.slice(2);
let file;
async function send(url, options = {}) {
  if (options.method === 'POST') {
    file = JSON.parse(options.body);
    return new Response(null, {
      headers: { location: 'https://www.googleapis.com/upload/test' },
    });
  }
  if (options.method === 'PUT') {
    await appendFile(output, options.body);
    const bytes = await readFile(output);
    if (!options.headers['Content-Range'].endsWith('/' + bytes.length))
      return new Response(null, {
        status: 308,
        headers: { Range: 'bytes=0-' + (bytes.length - 1) },
      });
    file = {
      ...file,
      trashed: false,
      size: String(bytes.length),
      sha256Checksum: createHash('sha256').update(bytes).digest('hex'),
    };
  }
  return file ? Response.json(file) : new Response(null, { status: 404 });
}
console.log(
  await processArchive(send, 'drive', recipient, 'file', queue, queue, key)
);
