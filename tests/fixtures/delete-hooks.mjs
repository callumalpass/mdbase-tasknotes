// Loaded only in the child CLI. Keep the engine's actual revision check and unlink.
import { Collection } from '@callumalpass/mdbase';
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';

if (process.env.MTN_TEST_DELETE === 'lookup-error') {
  const read = Collection.prototype.read;
  Collection.prototype.read = async function (path) {
    if (path === 'reference.md') throw new Error('Failed to read reference.md');
    return read.call(this, path);
  };
}

if (process.env.MTN_TEST_DELETE === 'edit') {
  const remove = Collection.prototype.delete;
  Collection.prototype.delete = function (path, options) {
    appendFileSync(join(this.rootPath, path), 'Concurrent edit\n');
    return remove.call(this, path, options);
  };
}
