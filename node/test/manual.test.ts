import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { closest, manualAsk, manualOf, manualSays, pickedIn, taskIn } from '../src/real/manual.ts';
import { randomChamber } from './random-moe.ts';

/** A manual of our own, laid out the way BSD's are: options in one column, a heading further out. */
const crate = `CRATE(1)                    General Commands Manual                   CRATE(1)

NAME
     crate - pack folders into a crate and take them out again

SYNOPSIS
     crate [-lvx] [-C directory] [-f crate] [path ...]

DESCRIPTION
     The crate utility packs what it is given. It never deletes anything
     that it has packed.

     -C directory, --cd directory
             Go to this directory before packing, or before taking things
             out of the crate.

     -f crate, --file crate
             The crate to work on.

     -l      List what is in a crate without taking it out.

     -v, --verbose
             Name every path as it is packed.

   Taking out
     -x      Take everything out of the crate. Paths that exist already are
             left alone.

     --limit-rate speed
             Pack no faster than this many bytes a second.

ENVIRONMENT
     CRATE   The crate to use where -f is left out.

EXAMPLES
     Take a crate apart in another place:

           crate -x -f old.crate -C /tmp

SEE ALSO
     box(1)
`;
/** The same as other systems print it: deeper columns, and letters typed twice for bold. */
const bold = (s: string) => [...s].map((c) => `${c}\x08${c}`).join('');
const parcel = `GIT-PARCEL(1)                     Git Manual                     GIT-PARCEL(1)

${bold('NAME')}
       git-parcel - Keep changes in a parcel

SYNOPSIS
       git parcel list

COMMANDS
       list [<options>]
           List the parcels that you have.

       drop [<parcel>]
           Remove a single parcel from the list.

       ${bold('-u')}, --include-untracked
           Files that are not tracked go into the parcel as well.

CONFIGURATION
       parcel.showAll
           If this is true, list shows all of them.

GIT
       Part of the git(1) suite
`;
const m = manualOf(crate)!, g = manualOf(parcel)!, heads = (e: { head: string }[]) => e.map((x) => x.head);

test('a manual page is known by its first line and taken apart into its options', () => {
  assert.equal(`${m.name}(${m.part})`, 'crate(1)'); assert.equal(g.name, 'git-parcel');
  const by = (h: string) => m.entries.find((e) => e.head.startsWith(h));
  assert.equal(by('-C')!.head, '-C directory, --cd directory');
  assert.equal(by('-C')!.text, 'Go to this directory before packing, or before taking things out of the crate.');
  assert.equal(by('-l')!.text, 'List what is in a crate without taking it out.');
  assert.equal(by('-x')!.text, 'Take everything out of the crate. Paths that exist already are left alone.');
  assert.ok(g.entries.some((e) => e.head === '-u, --include-untracked'), 'letters typed twice are one');
  const linux = manualOf(crate.replace('-C directory, --cd', '\u2212C directory, \u2010\u2010cd').replace('or before taking things\n             out', 'or before tak\u2010\n             ing things out'))!;
  assert.deepEqual(linux.entries.map((e) => e.text), m.entries.map((e) => e.text)); assert.deepEqual(heads(linux.entries), heads(m.entries));
  for (const not of ['', 'hello', 'Notes(1) from Tuesday\n\nWe met.', '<!doctype html><title>tar(1)</title>', crate.replace(/^CRATE.*\n/, '')]) assert.equal(manualOf(not), null, not.slice(0, 30));
});

test('the options with the words of the question come first, and only options', () => {
  assert.equal(closest(m, 'take things out into another folder')[0].head, '-C directory, --cd directory');
  assert.equal(closest(m, 'how fast may it be, a limit')[0].head, '--limit-rate speed');
  assert.deepEqual(heads(closest(m, 'zzz')).sort(), heads(closest(m, 'list')).sort(), 'a short manual is given whole');
  assert.ok(closest(m, 'crate').every((e) => e.head.startsWith('-')));
  assert.deepEqual(heads(closest(g, 'show my parcels')).sort(), ['-u, --include-untracked', 'drop [<parcel>]', 'list [<options>]']);
  assert.equal(closest(m, 'list', 2).length, 2);
});

test('the question is what stands behind the name', () => {
  for (const q of ['crate take it out', 'how crate take it out', 'how do I take it out?', 'how to take it out', 'take it out']) assert.equal(taskIn(m, q), 'take it out', q);
  assert.equal(taskIn(g, 'git-parcel list them'), 'list them'); assert.equal(taskIn(g, 'git parcel list them'), 'list them');
  assert.equal(taskIn(m, 'how'), 'how');
});

test('the model can only name an option, and what is shown is the manual', () => {
  const near = closest(m, 'see what is in it'), { content, form } = manualAsk(m, 'see what is in it', near), names = form.properties.option.enum;
  assert.ok(names.includes('-l') && names.includes('-C') && names.every((n) => content.includes(`\n${n}: `)));
  assert.equal(pickedIn(near, '{"option":"-l"}')!.head, '-l');
  for (const bad of ['', '{"option":"--delete-everything"}', '{"option":', 'null']) assert.equal(pickedIn(near, bad), null, bad);
  const pick = near.find((e) => e.head === '-l')!, said = manualSays(m, near, pick, 2345), flat = said.replace(/\s+/g, ' ');
  assert.match(said, /^\n {2}crate -l\n/); assert.ok(flat.includes('List what is in a crate without taking it out.')); assert.match(flat, /Those are your manual’s own words\..* in crate\(1\)\. 2\.3 s/);
  assert.match(manualSays(g, closest(g, 'list'), closest(g, 'list')[0], 1), /^\n {2}git parcel list/);
  assert.ok(said.split('\n').every((l) => l.length <= 78));
});

let room: Awaited<ReturnType<typeof randomChamber>>;
before(async () => { room = await randomChamber(); });
after(async () => { await room.close(); });
const send = async (path: string, body: string) => { const r = await fetch(`${room.url}/ask${path}`, { method: 'PUT', body }); return [r.status, await r.text()] as const; };

test('a manual sent to /ask/ with a question gives one of its options back', async () => {
  const [status, said] = await send('/crate+take+things+out+into+another+folder?test', crate), command = /^\n {2}crate (-\S+)/.exec(said);
  assert.equal(status, 200, said); assert.ok(command, said); assert.ok(m.entries.some((e) => e.head.startsWith(command[1]))); assert.match(said, /your manual’s own/);
  // Without a question, or where it isn't a manual, it is a text like any other.
  for (const [path, body] of [['/?test', crate], ['/who+signed+it?test', 'Paula Reyes signed the lease for the harbour on Tuesday.']]) { const [ok, text] = await send(path, body); assert.equal(ok, 200); assert.match(text, /A small open model wrote the answer/); }
});

test('where most options only have a long name, all of them are picked by it', () => {
  const page = (options: string[]) => manualOf(`POD(help)\n\nNAME\n       pod\n\nOPTIONS\n${options.map((o) => `       ${o}\n              Something about the pod\n`).join('\n')}`)!;
  const enumOf = (m: ReturnType<typeof page>) => { const near = closest(m, 'x'); return { near, names: (manualAsk(m, 'x', near).form.properties.option as { enum: string[] }).enum }; };
  const most = enumOf(page(['-a, --attach list', '--cidfile string', '--rm', '-t'])), few = enumOf(page(['-a, --attach list', '-c, --cid string', '--rm', '-t']));
  assert.deepEqual(most.names, ['-a', '--cidfile', '--rm', '-t'], 'half is not most');
  const long = enumOf(page(['-a, --attach list', '--cidfile string', '--rm', '--name string', '-t']));
  assert.deepEqual(long.names, ['--attach', '--cidfile', '--rm', '--name', '-t']); assert.deepEqual(few.names, ['-a', '-c', '--rm', '-t']);
  assert.equal(pickedIn(long.near, '{"option":"--attach"}')?.head, '-a, --attach list'); assert.equal(pickedIn(few.near, '{"option":"-a"}')?.head, '-a, --attach list');
});
