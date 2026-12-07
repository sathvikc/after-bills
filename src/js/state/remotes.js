import { gistRemote } from './gist.js';

/**
 * @typedef {object} Remote A place off this device that backups go to.
 * @property {string} label Lowercase name used in button text, e.g. "gist".
 * @property {(settings: object|undefined) => object} check Credentials from the saved settings; throws when incomplete.
 * @property {(settings: object|undefined) => string} historyUrl Where older backups can be seen, or ''.
 * @property {(credentials: object, content: string) => Promise<string>} push Write a backup; returns the remote's new version.
 * @property {(credentials: object) => Promise<{text: string|null, version: string}>} pull Read the latest backup
 *   (null when there is none) and the remote's version, which changes whenever any device writes to it.
 */

/**
 * The backup remotes by name. Each one with saved settings is synced after every change; file export and import
 * work alongside them. A new remote needs its module here and its tab in Settings.
 * @type {Record<string, Remote>}
 */
export const remotes = { gist: gistRemote };
