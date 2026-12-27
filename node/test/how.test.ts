// `quorum how`: which text it finds on this computer for a tool, what becomes of a --help, and the whole way to a floor and back.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { asManual, npmManual, pageOf } from '../src/how.ts';
import { closest, manualOf, manualSays } from '../src/real/manual.ts';
import { randomChamber } from './random-moe.ts';

const heads = (text: string | null) => manualOf(text ?? '')!.entries.map((e) => [e.head, e.text]);

// The ways programs print it: two columns, a line of its own, a value behind an equals sign, a tab.
const STEAM = `Usage:  steam [OPTIONS] COMMAND

Boils water for you

Common Commands:
  run         Boil a kettle and tell when it is done
  ls, list    List kettles

Options:
      --[no-]whistle       Make a sound at the end
  -t, --temperature list   Stop at so many degrees, and hold it
                           there until somebody comes
  -v, --version            Print the version

Run 'steam COMMAND --help' for more information on a command.
`;
const RUN = `Boil a kettle

Usage: steam run [OPTIONS] <KETTLE>

OPTIONS:
    -q, --quiet
            Say nothing until it boils
    --lid=closed:
\tWhether the lid is 'open' or 'closed' while it heats

Examples:
    --lid=open is for milk
`;

test('a help text comes out the way manuals are written', () => {
  assert.deepEqual(heads(asManual('steam', STEAM)), [
    ['run', 'Boil a kettle and tell when it is done'], ['ls, list', 'List kettles'], ['--whistle, --no-whistle', 'Make a sound at the end'],
    ['-t, --temperature list', 'Stop at so many degrees, and hold it there until somebody comes'], ['-v, --version', 'Print the version'],
  ]);
  assert.deepEqual(heads(asManual('steam:run', RUN)), [['-q, --quiet', 'Say nothing until it boils'], ['--lid=closed', "Whether the lid is 'open' or 'closed' while it heats"]]);
  assert.equal(asManual('steam', 'steam: unknown option --help\n'), null);
  const m = manualOf(asManual('steam:run', RUN)!)!, near = closest(m, 'keep it silent, say nothing');
  assert.deepEqual([m.name, m.part, near[0].head], ['steam:run', 'help', '-q, --quiet']);
  const said = manualSays(m, near, near[0], 1200).replace(/\s+/g, ' ');
  assert.match(said, /^ steam run -q /); assert.match(said, /That is what steam run --help says on your computer\. A small open model picked it out of \d+ words\. 1\.2 s/);
});

test('settings in a manual of npm get the dashes they are typed with', () => {
  const page = `NPM-BREW(1)                       NPM-BREW(1)\n\nN\bNA\bAM\bME\bE\n       npm-brew - Make coffee\n\n   Description\n       It makes coffee.\n\n           •   -M, --save-milk: Milk will appear in\n               your cup.\n\n       After that it stops.\n\n   Configuration\n       Some settings.\n\n   cup-size\n\n       •   Default: 3, or\n           4\n\n       •   Type: Number\n\n\n       How many ounces to make.\n\n   See Also\n       •   npm help cup\n`;
  assert.deepEqual(heads(npmManual('brew', page)), [['-M, --save-milk', 'Milk will appear in your cup.'], ['--cup-size', 'How many ounces to make.']]);
  assert.equal(npmManual('brew', 'No manual'), null);
});

test('from the command line to a floor and back, for a tool that only has a --help', { skip: process.platform === 'win32' }, async () => {
  const bin = mkdtempSync(join(tmpdir(), 'quorum-how-')), tool = join(bin, 'steamkettle'), { url, close } = await randomChamber();
  // It would leave a mark if it were run with anything but a question about itself.
  writeFileSync(tool, `#!/bin/sh\ncase "$*" in\n  --help) cat <<'X'\n${STEAM}X\n;;\n  "run --help") cat <<'X'\n${RUN}X\n;;\n  *) echo ran > '${bin}/ran';;\nesac\n`); chmodSync(tool, 0o755);
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, QUORUM_FLOOR: url, QUORUM_CHECK: '1' }, cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url));
  const say = (...args: string[]) => new Promise<{ out: string; err: string; code: number }>((done) => execFile(process.execPath, ['--import', 'tsx', cli, ...args], { env, timeout: 60_000 }, (e, out, err) => done({ out, err, code: e ? Number(e.code) : 0 })));
  const before = process.env.PATH; process.env.PATH = env.PATH;
  try {
    const page = await pageOf(['steamkettle', 'run', 'say', 'nothing']);
    assert.deepEqual([page.name, page.task], ['steamkettle run', 'say nothing']); assert.match(page.text, /^STEAMKETTLE:RUN\(help\)/);
    // A word that is none of its commands belongs to the question.
    assert.deepEqual(await pageOf(['steamkettle', 'make', 'a', 'sound']).then((p) => [p.name, p.task]), ['steamkettle', 'make a sound']);
    // Random weights pick any of them, and always one that is there.
    const { out, err, code } = await say('how', 'steamkettle', 'run', 'what', 'does', '--quiet', 'do');
    assert.equal(code, 0, err); assert.match(out, /^\n {2}steamkettle run (?:-q|--lid=closed)\n/); assert.match(out.replace(/\s+/g, ' '), /That is what steamkettle run --help says on your computer/);
    assert.doesNotMatch(out, /\x1b/, 'nothing for a screen when it goes into a file');
    for (const [args, why] of [[['how', 'no-such-tool-here', 'do', 'it'], /no manual for no-such-tool-here, and no program of that name/], [['how', './steamkettle', 'do', 'it'], /not the name of a tool/]] as const) {
      const no = await say(...args); assert.equal(no.code, 1); assert.match(no.err, why);
    }
    assert.match((await say('how', 'tar')).out, /Name a tool and say what you want from it/);
    await assert.rejects(import('node:fs/promises').then((fs) => fs.access(`${bin}/ran`)), 'the tool itself never ran');
  } finally {
    process.env.PATH = before; await close();
  }
});
