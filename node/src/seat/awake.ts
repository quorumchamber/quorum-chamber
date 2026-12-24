import { spawn } from 'node:child_process';

/**
 * Keeps a Mac from falling asleep while it holds seats, for as long as this process lives and only while it is plugged in:
 * that is what -s means, so a laptop on its battery sleeps as it always did. A closed lid still puts it to sleep.
 */
export function stayAwake(pid = process.pid, platform: string = process.platform): boolean {
  if (platform !== 'darwin') return false;
  const c = spawn('/usr/bin/caffeinate', ['-s', '-w', String(pid)], { stdio: 'ignore' });
  c.on('error', () => undefined); // no caffeinate, no harm: the seats are served all the same
  c.unref();
  return c.pid !== undefined;
}
