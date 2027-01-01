import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

// Read by its address: the file follows the site's rules for imports, which tsc here doesn't know.
type Note = { says: string; to: [string, string][]; copy?: string };
const { noteOn, NOTES }: { noteOn: (typed: string, within?: boolean) => Note | null; NOTES: [RegExp, Note][] } = await import(String(new URL('../../web/src/lib/notes.ts', import.meta.url)));

const about = (q: string, within = false) => noteOn(q, within)?.says ?? null;
const says = (part: RegExp, asked: string) => { for (const q of asked.split('|')) assert.match(about(q) ?? '(went to the model)', part, q); };

test('what people ask about Quorum gets our own answer', () => {
  says(/address of the \$QRM/, 'What is the contract address?|ca?|CA|contract address for QRM|what’s the CA|gm, ca?|how do i buy QRM|token address|What is the $QRM contract address?');
  says(/^No\. This is our public floor/, 'Is my question private?|can you see my messages|who can read my prompts?|is this private?|are my chats stored?');
  says(/without a wallet and without tokens/, 'Do I need a wallet to sit?|can I sit without a wallet|do i need QRM to join?|do i need a wallet');
  says(/5,000 of them make one cent/, 'How do I earn money here?|How much can I earn with one seat?|how do i get paid|how much does a seat earn');
  says(/^There are two ways/, 'How do I take a seat?|how to claim a seat|How do I run a node?|how can i join|I want to join|how do i get started|how do i start');
  says(/They stay in your wallet/, 'is this a scam|Is it safe to claim a seat?|do my tokens leave my wallet?');
  says(/no live prices/, 'What is the price of QRM?|qrm price?|how much is $QRM worth?');
  says(/^\$QRM is/, 'What is $QRM?|what’s the token for|what does the token do?');
  says(/^No, GLM-5\.2 is not running/, 'Is GLM-5.2 running here?|wen glm|When will GLM-5.2 be live?|are you GLM-5.2?');
  says(/1,024 seats, one for each/, 'How many seats are there?|how many experts does the model have');
  says(/^Nothing breaks/, 'What happens when a seat is empty?|what if i close my laptop');
  says(/^Yes\. A phone/, 'Can my phone hold a seat?|can I sit on my phone?|how do i sit on my iphone');
  says(/^A seat is one expert/, 'What is an expert?|what is a seat?');
  says(/^The model is cut/, 'how does it work?|How does Quorum work?|explain quorum');
  says(/^Quorum splits/, 'What is Quorum?|What’s this?|tell me about quorum');
  says(/^Yes, there is an API/, 'do you have an api|how do i use the api');
  says(/^Asking and sitting are free/, 'Is it free?|is quorum open source?');
  says(/@quorumchamber/, 'who made Quorum?|who is the team');
});

test('anything else goes to the model', () => {
  for (const q of 'Why do cats purr?|What is a contract?|What is the price of gold?|How many seats are in Congress?|What is a black hole?|How do I run a marathon?|How do I start a business?|What is it?|How do I get a job?|Is GPT-5 free?|Is my dog safe?|Can my phone get wet?|What is the CA of California?|How do I earn a degree?|How do I join the army?|Who made the Mona Lisa?|What is an expert system?|What is the seat of power?|how does it feel to be an AI?|Is this true?|what can you do|gm|What is a node?|How does a seat belt work?|What is the contract address of Uniswap?|Is Solana private?|How do I buy a house?|What is the price of Solana?|How much can I earn with a degree?|Is it safe to swim after eating?|What happens if I close my eyes?|What is a token?|How do I get started with Python?||   |?'.split('|')) assert.equal(about(q), null, q);
});

test('in the middle of a talk about something else, "it" is that', () => {
  for (const q of ['how does it work?', 'what is this about?', 'is it free?', 'explain it', 'how do i start', 'what is this?']) { assert.ok(about(q), q); assert.equal(about(q, true), null, q); }
  for (const q of ['How do I take a seat?', 'ca?', 'What is Quorum?', 'is my question private?', 'what is $QRM?', 'is GLM-5.2 live?']) assert.ok(about(q, true), q);
});

test('every answer is one we stand behind', () => {
  const pages = readFileSync('../web/src/lib/pages.ts', 'utf8'), launch = JSON.parse(readFileSync('../web/src/lib/launch.json', 'utf8')) as { mint: string };
  for (const [, { says, to, copy }] of NOTES) {
    assert.doesNotMatch(says, /decentrali|trustless|audited|encrypted|zero.knowledge|guarantee|profit|the first|the only|APY|passive/i);
    assert.doesNotMatch(says, /[1-9A-HJ-NP-Za-km-z]{32,}/, 'the address is only ever in the box');
    assert.ok(says.length < 420, says);
    for (const [label, href] of to) { assert.ok(label.length < 32); assert.ok(existsSync(`../web/src/app${href}page.tsx`), href); assert.ok(pages.includes(href.slice(1, -1)), href); }
    if (copy) assert.equal(copy, launch.mint);
  }
  assert.equal(NOTES.filter(([, n]) => n.copy).length, 1);
});

test('a long question is over in no time', () => {
  const began = performance.now();
  for (const start of ['how do i ', 'what is the ', 'can my phone ', 'is this ', 'when will glm-5.2 be ', 'what happens if my seat ', 'do i need ']) for (const part of ['a ', 'live ', 'here now ', 'the seat ', 'token ']) noteOn((start + part.repeat(60)).slice(0, 120));
  noteOn('how '.repeat(5_000));
  assert.ok(performance.now() - began < 100);
});
