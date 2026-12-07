import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { GIST_FILE, gistId } from '../src/js/domain/backup.js';
import { gistRemote, pullGist, pushGist } from '../src/js/state/gist.js';

const realFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = realFetch;
});

/** Replace fetch with answers in order, recording each call. */
function stubFetch(...answers) {
  const calls = [];

  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url, init });
    const answer = answers.shift();

    if (answer instanceof Error) throw answer;

    return new Response(typeof answer.body === 'string' ? answer.body : JSON.stringify(answer.body ?? {}), { status: answer.status ?? 200 });
  };

  return calls;
}

test('a gist ID is read from a gist link with or without the owner, a revision, a .git suffix or a file anchor', () => {
  assert.equal(gistId('https://gist.github.com/someone/aa5a315d61ae9438b18d'), 'aa5a315d61ae9438b18d');
  assert.equal(gistId('  https://gist.github.com/aa5a315d61ae9438b18d/ '), 'aa5a315d61ae9438b18d');
  assert.equal(gistId('https://gist.github.com/someone/aa5a315d61ae9438b18d/0123abcd#file-after-bills-backup-json'), 'aa5a315d61ae9438b18d');
  assert.equal(gistId('https://gist.github.com/aa5a315d61ae9438b18d.git'), 'aa5a315d61ae9438b18d');
  assert.equal(gistId('aa5a315d61ae9438b18d'), 'aa5a315d61ae9438b18d');
  assert.equal(gistId('1234567'), '1234567');
});

test('anything that is not a gist link or ID gives no ID', () => {
  for (const value of ['', 'not a gist', 'https://github.com/someone/aa5a315d61ae9438b18d', 'https://gist.github.com/someone',
    'https://gist.github.com/someone/not-hex', 'javascript:alert(1)', null, undefined]) {
    assert.equal(gistId(value), '', String(value));
  }
});

test('older backups are on the gist revisions page', () => {
  assert.equal(gistRemote.historyUrl({ url: 'https://gist.github.com/x/abc123' }), 'https://gist.github.com/abc123/revisions');
  assert.equal(gistRemote.historyUrl({ url: 'junk' }), '');
});

test('a gist remote needs both a gist link and a token, and trims the token', () => {
  assert.throws(() => gistRemote.check(), /gist URL/);
  assert.throws(() => gistRemote.check({ url: 'https://gist.github.com/x/abc123', token: '  ' }), /token/);
  assert.deepEqual(gistRemote.check({ url: 'https://gist.github.com/x/abc123', token: ' t0k ' }), { id: 'abc123', token: 't0k' });
});

test('a backup is written to the backup file of the gist with the token in the header only', async () => {
  const calls = stubFetch({ body: { history: [{ version: 'v2' }, { version: 'v1' }] } });

  assert.equal(await pushGist({ id: 'abc123', token: 'secret', content: '{"format":"after-bills"}' }), 'v2');

  assert.equal(calls[0].url, 'https://api.github.com/gists/abc123');
  assert.equal(calls[0].init.method, 'PATCH');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer secret');
  assert.deepEqual(JSON.parse(calls[0].init.body), { files: { [GIST_FILE]: { content: '{"format":"after-bills"}' } } });
});

test('a restore reads the backup file past the HTTP cache', async () => {
  const calls = stubFetch({ body: { history: [{ version: 'v7' }], files: { [GIST_FILE]: { content: 'backup text', truncated: false } } } });

  assert.deepEqual(await pullGist({ id: 'abc123', token: 'secret' }), { text: 'backup text', version: 'v7' });
  assert.equal(calls[0].init.cache, 'no-store');
});

test('a backup too large for the API comes from its raw link, without the token', async () => {
  const calls = stubFetch(
    { body: { files: { [GIST_FILE]: { content: 'cut', truncated: true, raw_url: 'https://gist.githubusercontent.com/x/abc123/raw/file' } } } },
    { body: 'whole backup' });

  assert.deepEqual(await pullGist({ id: 'abc123', token: 'secret' }), { text: 'whole backup', version: '' });
  assert.equal(calls[1].url, 'https://gist.githubusercontent.com/x/abc123/raw/file');
  assert.equal(calls[1].init.headers, undefined);
  assert.equal(calls[1].init.cache, 'no-store');
});

test('a gist without the backup file has no backup to restore', async () => {
  stubFetch({ body: { history: [{ version: 'v1' }], files: { 'notes.md': { content: 'hi' } } } });

  assert.deepEqual(await pullGist({ id: 'abc123', token: 'secret' }), { text: null, version: 'v1' });
});

test('GitHub refusals and lost connections say what to fix and never repeat the token', async () => {
  const cases = [
    [{ status: 401, body: { message: 'Bad credentials' } }, /did not accept the token.*Bad credentials/],
    [{ status: 403, body: { message: 'Forbidden' } }, /gist scope/],
    [{ status: 404, body: { message: 'Not Found' } }, /no gist this token can open/],
    [{ status: 500, body: 'oops' }, /error 500/],
    [new TypeError('Failed to fetch'), /Could not reach GitHub/]
  ];

  for (const [answer, message] of cases) {
    stubFetch(answer);
    const failure = await pushGist({ id: 'abc123', token: 'secret', content: '{}' }).catch(error => error);

    assert.match(failure.message, message);
    assert.doesNotMatch(failure.message, /secret/);
  }
});
