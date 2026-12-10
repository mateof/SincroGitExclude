import { spawn } from 'child_process'

const REOPEN_SCRIPT = [
  'pid="$1"; app="$2"; opener="$3"; i=0',
  'while kill -0 "$pid" 2>/dev/null && [ "$i" -lt 300 ]; do sleep 0.1; i=$((i + 1)); done',
  'exec "$opener" -n "$app"'
].join('\n')

export function reopenArguments(pid: number, bundle: string, opener = '/usr/bin/open'): string[] {
  return ['-c', REOPEN_SCRIPT, 'sge-relaunch', String(pid), bundle, opener]
}

export function reopenThroughLaunchServices(pid: number, bundle: string): void {
  const child = spawn('/bin/sh', reopenArguments(pid, bundle), {
    cwd: '/',
    detached: true,
    stdio: 'ignore',
    env: { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', HOME: process.env.HOME ?? '' }
  })
  child.unref()
}
