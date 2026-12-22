import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { metroReady, portInUse } from '../lib/metro.mjs';

// A server that answers /status as Metro does.
async function withServer(host, work) {
  const server = http.createServer((request, response) => response.end('packager-status:running'));
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, host, resolve);
  });
  try {
    await work(server.address().port);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

test('a port with a server on it is in use, a free one is not', async () => {
  let port;
  await withServer('127.0.0.1', async (taken) => {
    port = taken;
    assert.equal(await portInUse(port), true);
  });
  assert.equal(await portInUse(port), false);
});

test('Metro is ready when it answers while its process runs', async () => {
  await withServer('127.0.0.1', async (port) => {
    assert.equal(await metroReady(port, { exited: new Promise(() => {}) }), null);
  });
});

test("another server's answer does not count once Metro has exited", async () => {
  await withServer('127.0.0.1', async (port) => {
    assert.equal(await metroReady(port, { exited: Promise.resolve(1) }), 'it exited');
    // It exits while the answer is on its way.
    let exit;
    const exited = new Promise((resolve) => {
      exit = resolve;
    });
    const slow = http.createServer((request, response) => {
      exit(1);
      setTimeout(() => response.end('packager-status:running'), 100);
    });
    await new Promise((resolve) => slow.listen(0, '127.0.0.1', resolve));
    try {
      assert.equal(await metroReady(slow.address().port, { exited }), 'it exited');
    } finally {
      slow.closeAllConnections();
      slow.close();
    }
  });
});
