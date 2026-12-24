import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { stayAwake } from '../src/seat/awake.ts';

test('only a Mac is asked to stay awake', () => {
  assert.equal(stayAwake(process.pid, 'linux'), false);
  assert.equal(stayAwake(process.pid, 'win32'), false);
});

test('a Mac stays awake while the node runs, and may sleep again once it ends', { skip: process.platform !== 'darwin' }, async () => {
  const held = () => execFileSync('/usr/bin/pmset', ['-g', 'assertions'], { encoding: 'utf8' });
  const node = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
  assert.equal(stayAwake(node.pid), true);
  const mine = new RegExp(`caffeinate asserting on behalf of Process ID ${node.pid}\\b`);
  const until = async (want: boolean) => { for (let i = 0; i < 40 && mine.test(held()) !== want; i++) await sleep(100); return mine.test(held()); };
  assert.equal(await until(true), true);
  node.kill();
  await once(node, 'exit');
  assert.equal(await until(false), false);
});
