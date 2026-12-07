// The app lock asks the device to confirm its owner (Face ID, Touch ID, Windows Hello, a fingerprint or the device
// passcode) through a platform passkey. Nothing checks the answer but this app, so it keeps out someone holding the
// unlocked device, not someone who controls the browser.

const encode = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');

function decode(text) {
  const base64 = text.replaceAll('-', '+').replaceAll('_', '/');

  return Uint8Array.from(atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4)), character => character.charCodeAt(0));
}

const challenge = () => crypto.getRandomValues(new Uint8Array(32));

/** The authenticator data flag set when the device verified its owner, not just that someone tapped. */
const USER_VERIFIED = 0x04;

function refused(failure) {
  if (failure?.name === 'NotAllowedError' || failure?.name === 'AbortError') return new Error('The device did not confirm it is you. Try again.');
  if (failure?.name === 'InvalidStateError') return new Error('This device already has an After Bills lock. Turn it off first.');
  // Browsers refuse passkeys on bare IP addresses such as 127.0.0.1; localhost and real domains work.
  if (failure?.name === 'SecurityError') return new Error(`This address (${location.hostname}) cannot use the device lock. Open After Bills from its usual web address.`);

  return new Error(`The device could not confirm it is you. ${failure?.message ?? ''}`.trim());
}

/**
 * How this kind of device confirms its owner, by platform; browsers do not say which method it has.
 * @returns {string}
 */
export function unlockMethods() {
  const agent = navigator.userAgent;

  // iPads report themselves as Macs; touch tells them apart.
  if (/iPhone|iPad/.test(agent) || (/Macintosh/.test(agent) && navigator.maxTouchPoints > 1)) return 'Face ID, Touch ID or your passcode';
  if (/Macintosh/.test(agent)) return 'Touch ID or your Mac password';
  if (/Windows/.test(agent)) return 'Windows Hello';
  if (/Android/.test(agent)) return 'your fingerprint, face or screen lock';

  return "your device's screen lock";
}

/**
 * Whether this device can confirm its owner with Face ID, a fingerprint, Windows Hello or its passcode.
 * @returns {Promise<boolean>}
 */
export async function lockAvailable() {
  try {
    return Boolean(await globalThis.PublicKeyCredential?.isUserVerifyingPlatformAuthenticatorAvailable?.());
  } catch {
    return false;
  }
}

/**
 * Register this device's lock, which asks the owner to confirm once.
 * @returns {Promise<string>} The credential ID to unlock with.
 */
export async function createLock() {
  try {
    const credential = await navigator.credentials.create({
      publicKey: {
        challenge: challenge(),
        rp: { name: 'After Bills' },
        user: { id: crypto.getRandomValues(new Uint8Array(16)), name: 'After Bills lock', displayName: 'After Bills lock' },
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
        authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' },
        timeout: 60_000
      }
    });

    return encode(credential.rawId);
  } catch (failure) {
    throw refused(failure);
  }
}

/**
 * Ask the device to confirm its owner with the lock's credential.
 * @param {string} id The credential ID from createLock.
 * @param {AbortSignal} [signal] Cancels the request, e.g. when a newer one replaces it.
 * @returns {Promise<void>} Rejects when the owner was not confirmed.
 */
export async function verifyLock(id, signal) {
  let assertion;

  try {
    assertion = await navigator.credentials.get({
      publicKey: { challenge: challenge(), allowCredentials: [{ type: 'public-key', id: decode(id) }], userVerification: 'required', timeout: 60_000 },
      signal
    });
  } catch (failure) {
    throw refused(failure);
  }

  const flags = new Uint8Array(assertion.response.authenticatorData)[32];

  if (!(flags & USER_VERIFIED)) throw new Error('The device did not confirm it is you. Try again.');
}
