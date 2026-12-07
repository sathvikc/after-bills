import { GIST_FILE, gistId } from '../domain/backup.js';
import { requireValid } from '../domain/records.js';

const API = 'https://api.github.com/gists/';

function headers(token) {
  return { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28' };
}

async function request(url, init) {
  try {
    return await fetch(url, init);
  } catch {
    throw new Error('Could not reach GitHub. Check your connection and try again.');
  }
}

/** Turn a refused GitHub response into a message that says what to fix. */
async function refusal(response) {
  const detail = await response.json().then(body => typeof body?.message === 'string' ? ` GitHub said: ${body.message}` : '', () => '');

  if (response.status === 401) return new Error(`GitHub did not accept the token. Check it has not expired.${detail}`);
  if (response.status === 403) return new Error(`GitHub refused the request. The token needs the gist scope, or the rate limit was hit.${detail}`);
  if (response.status === 404) return new Error(`GitHub found no gist this token can open. Check the gist URL, and that the token belongs to the gist's owner.${detail}`);

  return new Error(`GitHub answered with error ${response.status}.${detail}`);
}

/** The gist's latest revision, which changes whenever any device writes to it. */
const latestVersion = gist => gist?.history?.[0]?.version ?? '';

/**
 * Write a backup to the gist as GIST_FILE. Each write adds a revision to the gist's history.
 * @param {{id: string, token: string, content: string}} options
 * @returns {Promise<string>} The revision written.
 */
export async function pushGist({ id, token, content }) {
  const response = await request(API + encodeURIComponent(id), {
    method: 'PATCH',
    headers: { ...headers(token), 'Content-Type': 'application/json' },
    body: JSON.stringify({ files: { [GIST_FILE]: { content } } })
  });

  if (!response.ok) throw await refusal(response);

  return latestVersion(await response.json().catch(() => null));
}

/**
 * Read the backup in the gist's GIST_FILE. The HTTP cache is skipped, so a restore right after a backup gets that
 * backup. GitHub leaves out the content of large files, which then come from the file's raw URL.
 * @param {{id: string, token: string}} options
 * @returns {Promise<{text: string|null, version: string}>} `text` is null when the gist has no GIST_FILE yet.
 */
export async function pullGist({ id, token }) {
  const response = await request(API + encodeURIComponent(id), { headers: headers(token), cache: 'no-store' });

  if (!response.ok) throw await refusal(response);

  const gist = await response.json();
  const version = latestVersion(gist);
  const file = gist.files?.[GIST_FILE];

  if (!file) return { text: null, version };
  if (!file.truncated && typeof file.content === 'string') return { text: file.content, version };

  // A secret gist's raw URL opens without the token, and sending it would add a CORS preflight.
  const raw = await request(file.raw_url, { cache: 'no-store' });

  if (!raw.ok) throw new Error(`Could not download ${GIST_FILE} from the gist (error ${raw.status}). Nothing was imported.`);

  return { text: await raw.text(), version };
}

/** GitHub Gist as a backup remote. Its settings are `{url, token}`. */
export const gistRemote = {
  label: 'gist',
  /**
   * Where the user can see and download older backups.
   * @param {{url?: string}} [settings]
   * @returns {string}
   */
  historyUrl: ({ url = '' } = {}) => gistId(url) ? `https://gist.github.com/${gistId(url)}/revisions` : '',
  /**
   * The gist ID and token from saved settings, or an error saying what is missing.
   * @param {{url?: string, token?: string}} [settings]
   * @returns {{id: string, token: string}}
   */
  check({ url = '', token = '' } = {}) {
    const id = gistId(url);

    requireValid(id, 'Enter a gist URL, such as https://gist.github.com/you/1a2b3c.');
    requireValid(token.trim(), 'Enter a GitHub token that can write gists.');

    return { id, token: token.trim() };
  },
  push: (credentials, content) => pushGist({ ...credentials, content }),
  pull: credentials => pullGist(credentials)
};
