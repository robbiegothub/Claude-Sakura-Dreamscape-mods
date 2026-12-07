import type { EngineInterface } from 'claude-code'

import { randomToken } from './spotify'

// The refresh token at rest, in the operating system's own secret store:
//
// - Windows: sealed with DPAPI (CurrentUser) by PowerShell, so the blob in the
//   mod's store opens only for your Windows account on this machine.
// - macOS: a generic password in the login Keychain, written by `security`.
// - Linux: an item in the Secret Service keyring (GNOME Keyring, KWallet),
//   written by libsecret's `secret-tool`.
//
// The token always goes to the tool on standard input, never on the command
// line, where other processes could read it. On macOS and Linux the mod's store
// keeps only a marker naming where the token is, plus a random stamp that
// changes with each new token, so another session can tell it was turned over.
// Where no tool works, nothing is written and the token lives in memory for the
// session alone.

export type Scheme = 'dpapi' | 'keychain' | 'secret-service'

export type Sealed =
  | { scheme: 'dpapi'; blob: string }
  | { scheme: 'keychain'; stamp: string }
  | { scheme: 'secret-service'; stamp: string }

/** Where the Keychain item and the keyring item are filed. */
export const SERVICE = 'claude-sakura-spotify'
export const ACCOUNT = 'refresh-token'

/**
 * Whether a token is safe to put in a line of `security -i` input: OAuth
 * tokens use URL-safe characters only, so a token with anything else (a
 * space, a quote, a newline) is refused rather than quoted.
 */
export function isTokenSafe(token: string): boolean {
  return /^[A-Za-z0-9._~-]{1,2048}$/.test(token)
}

/** The one line `security -i` reads to file the token. Validated first: never quoting. */
export function keychainAddLine(token: string): string | null {
  return isTokenSafe(token) ? `add-generic-password -U -s ${SERVICE} -a ${ACCOUNT} -w ${token}\n` : null
}

// Argument vectors: none of them holds the token.
export const KEYCHAIN_ADD = ['security', '-i'] as const
export const KEYCHAIN_FIND = ['security', 'find-generic-password', '-s', SERVICE, '-a', ACCOUNT, '-w'] as const
export const KEYCHAIN_DELETE = ['security', 'delete-generic-password', '-s', SERVICE, '-a', ACCOUNT] as const
export const SECRET_STORE = [
  'secret-tool',
  'store',
  '--label=Claude sakura-spotify sign-in',
  'service',
  SERVICE,
  'account',
  ACCOUNT,
] as const
export const SECRET_LOOKUP = ['secret-tool', 'lookup', 'service', SERVICE, 'account', ACCOUNT] as const
export const SECRET_CLEAR = ['secret-tool', 'clear', 'service', SERVICE, 'account', ACCOUNT] as const

const SEAL =
  '$t=[Console]::In.ReadToEnd(); ConvertTo-SecureString -String $t.Trim() -AsPlainText -Force | ConvertFrom-SecureString'
const UNSEAL =
  '$b=[Console]::In.ReadToEnd().Trim(); $s=ConvertTo-SecureString -String $b; ' +
  '[Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s))'

/** Runs a tool; its trimmed output on success, else null (missing tool, refusal, timeout). */
async function run($: EngineInterface, argv: readonly string[], stdin?: string): Promise<string | null> {
  try {
    const done = await $.process.run(argv, { ...(stdin === undefined ? {} : { stdin }), timeoutMs: 20_000 })

    return done.exitCode === 0 ? done.stdout.trim() : null
  } catch {
    return null
  }
}

/** Which secret store this machine has, from the engine's own `uname`; null when it can't say. */
export function schemeFor(sysname: string): Scheme | null {
  if (/^windows/i.test(sysname)) {
    return 'dpapi'
  }

  if (sysname === 'Darwin') {
    return 'keychain'
  }

  // Linux, and the BSDs, where libsecret may be installed too.
  return sysname === '' ? null : 'secret-service'
}

/** Read each time: the engine answers it from memory, with no program run. */
async function platformScheme($: EngineInterface): Promise<Scheme | null> {
  try {
    const { sysname } = await $.session.machine()

    return typeof sysname === 'string' ? schemeFor(sysname) : null
  } catch {
    return null
  }
}

async function store($: EngineInterface, scheme: Scheme, secret: string): Promise<Sealed | null> {
  if (scheme === 'dpapi') {
    const blob = await run($, ['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', SEAL], secret)

    return blob === null || !/^[0-9a-f]+$/i.test(blob) ? null : { scheme: 'dpapi', blob }
  }

  if (!isTokenSafe(secret)) {
    return null
  }

  if (scheme === 'keychain') {
    const line = keychainAddLine(secret)

    // `security -i` reads commands from standard input; its exit code there is
    // not a reliable verdict, so the read-back below is.
    if (line === null || (await run($, KEYCHAIN_ADD, line)) === null) {
      return null
    }
  } else if ((await run($, SECRET_STORE, secret)) === null) {
    return null
  }

  const sealed: Sealed = { scheme, stamp: randomToken(12) }

  // Kept only if it reads back as written.
  return (await unseal($, sealed)) === secret ? sealed : null
}

/**
 * Keeps the secret in this machine's secret store, and answers what the mod's
 * store keeps to find it again: null where no store works here.
 */
export async function seal($: EngineInterface, secret: string): Promise<Sealed | null> {
  const known = await platformScheme($)

  for (const scheme of known === null ? (['dpapi', 'keychain', 'secret-service'] as const) : [known]) {
    const sealed = await store($, scheme, secret)

    if (sealed !== null) {
      return sealed
    }
  }

  return null
}

export async function unseal($: EngineInterface, sealed: Sealed): Promise<string | null> {
  if (sealed.scheme === 'dpapi') {
    const token = await run($, ['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', UNSEAL], sealed.blob)

    return token === '' ? null : token
  }

  const token = await run($, sealed.scheme === 'keychain' ? KEYCHAIN_FIND : SECRET_LOOKUP)

  return token !== null && isTokenSafe(token) ? token : null
}

/**
 * Deletes the Keychain or keyring item: the one a marker names, or, with no
 * marker, this machine's own, so a sign-out leaves nothing behind. DPAPI keeps
 * nothing outside the mod's store, so there is nothing more to delete there.
 */
export async function wipe($: EngineInterface, sealed?: Sealed): Promise<void> {
  const scheme = sealed?.scheme ?? (await platformScheme($))

  if (scheme === 'keychain') {
    await run($, KEYCHAIN_DELETE)
  } else if (scheme === 'secret-service') {
    await run($, SECRET_CLEAR)
  }
}

/** The value that changes with each new token: the blob, or the marker's stamp. */
export function keyOf(sealed: Sealed): string {
  return sealed.scheme === 'dpapi' ? sealed.blob : `${sealed.scheme}:${sealed.stamp}`
}

/** How the band and `/spotify` describe where the token is kept. */
export function whereKept(sealed: Sealed): string {
  switch (sealed.scheme) {
    case 'dpapi':
      return 'encrypted with Windows DPAPI'
    case 'keychain':
      return 'encrypted in the macOS login Keychain'
    case 'secret-service':
      return 'encrypted in the system keyring (libsecret)'
  }
}

export function isSealed(value: unknown): value is Sealed {
  if (typeof value !== 'object' || value === null) {
    return false
  }

  const { scheme, blob, stamp } = value as { scheme?: unknown; blob?: unknown; stamp?: unknown }

  return scheme === 'dpapi'
    ? typeof blob === 'string'
    : (scheme === 'keychain' || scheme === 'secret-service') && typeof stamp === 'string'
}
