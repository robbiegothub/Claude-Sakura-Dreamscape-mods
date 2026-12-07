import type { EngineInterface } from 'claude-code'

// The refresh token at rest: sealed with Windows DPAPI (CurrentUser), so the
// blob in the mod's store opens only for your Windows account on this
// machine. The token goes to PowerShell on standard input, never on the
// command line. Where PowerShell or DPAPI is missing, nothing is written and
// the token lives in memory for the session alone.

export type Sealed = { scheme: 'dpapi'; blob: string }

const SEAL =
  '$t=[Console]::In.ReadToEnd(); ConvertTo-SecureString -String $t.Trim() -AsPlainText -Force | ConvertFrom-SecureString'
const UNSEAL =
  '$b=[Console]::In.ReadToEnd().Trim(); $s=ConvertTo-SecureString -String $b; ' +
  '[Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s))'

async function powershell($: EngineInterface, script: string, input: string): Promise<string | null> {
  try {
    const run = await $.process.run(['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', script], {
      stdin: input,
      timeoutMs: 20_000,
    })
    const out = run.stdout.trim()

    return run.exitCode === 0 && out !== '' ? out : null
  } catch {
    return null
  }
}

export async function seal($: EngineInterface, secret: string): Promise<Sealed | null> {
  const blob = await powershell($, SEAL, secret)

  return blob === null || !/^[0-9a-f]+$/i.test(blob) ? null : { scheme: 'dpapi', blob }
}

export async function unseal($: EngineInterface, sealed: Sealed): Promise<string | null> {
  return powershell($, UNSEAL, sealed.blob)
}

export function isSealed(value: unknown): value is Sealed {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as { scheme?: unknown }).scheme === 'dpapi' &&
    typeof (value as { blob?: unknown }).blob === 'string'
  )
}
