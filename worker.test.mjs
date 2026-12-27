import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { handle, search } from './worker.mjs';

const endpoint = new URL('https://mcp.youthopps.org/mcp');
const listing = {
  title: 'Research', publisher: 'Institute', categories: ['internships'],
  destinations: ['DE'], expires: null, deadline: null, path: '/opportunity/example/',
};
const fixture = { generated: '2026-01-01', records: [listing] };

test('expiry boundary, unknown dates, filtering and limit', () => {
  const data = { records: [{ ...listing, expires: 10 }, listing] };
  assert.equal(search(data, {}, 10).results.length, 2);
  assert.equal(search(data, { limit: 1 }, 10).results.length, 1);
  assert.equal(search(data, { knownDeadlineOnly: true }, 11).results.length, 0);
  assert.equal(search(data, { destination: 'FR' }).results.length, 0);
  assert.equal(search(data, { query: 'INSTITUTE' }).results.length, 1);
});

test('rejects unexpected origins and methods', async () => {
  assert.equal((await handle(new Request(endpoint))).status, 405);
  const headers = { origin: 'https://other.invalid' };
  assert.equal((await handle(new Request(endpoint, { headers }))).status, 403);
});

test('SDK initialization, discovery, search, validation and outage', async () => {
  const data = process.env.TEST_INDEX ?
    JSON.parse(await readFile(process.env.TEST_INDEX, 'utf8')) : fixture;
  let unavailable = false;
  const client = new Client({ name: 'integration', version: '1' });
  const transport = new StreamableHTTPClientTransport(endpoint, {
    fetch: (url, init) => handle(new Request(url, init), async () => {
      if (unavailable) throw new Error('offline');
      return data;
    }),
  });
  await client.connect(transport);
  try {
    assert.equal((await client.listTools()).tools[0].name, 'search_opportunities');
    const call = args => client.callTool({ name: 'search_opportunities', arguments: args });
    const result = await call({ destination: 'de', category: 'internships' });
    assert.ok(result.structuredContent.results.length);
    for (const row of result.structuredContent.results) {
      assert.ok(row.url.startsWith('https://youthopps.org/opportunity/'));
      assert.ok(row.destinations.includes('DE'));
    }
    assert.ok((await call({ limit: 100 })).isError);
    unavailable = true;
    assert.ok((await call({})).isError);
  } finally {
    await client.close();
  }
});
