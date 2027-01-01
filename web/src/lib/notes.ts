// What people ask about Quorum itself. The small model was trained years before there was a Quorum and makes things up, an
// address for the token among them. Handed our own answer first, it still puts it in words of its own and makes up the rest.
// So these questions never go to it: the page answers with what stands here, and says that we wrote it. Every line is one the
// site stands behind (docs/MECHANISM.md).
import { TODAY } from './today.ts';
import launch from './launch.json';

export type Note = { says: string; /** Where to go on from here. */ to: [label: string, href: string][]; /** To be copied. */ copy?: string };

const SIT: [string, string] = ['Sit now, no wallet', '/sit/'], CLAIM: [string, string] = ['Claim a seat with $QRM', '/seat/'], HOW: [string, string] = ['How it works', '/docs/'];
const US = String.raw`(?:quorum|the project|this project|this site|this website|this|it|here)`, TOKEN = String.raw`(?:\$?qrm|the token|your token|the coin|your coin|quorum(?:'s)?(?: token| coin)?)`, DO = String.raw`(?:how (?:do|can|would|could) (?:i|we|you|someone|anyone|people)|how to|where (?:do|can) i|can i|i want to)`;
const re = (...any: string[]) => new RegExp(`^(?:${any.join('|')})$`);

export const NOTES: [RegExp, Note][] = [
  [re(String.raw`(?:(?:what(?:'s| is)|whats|give me|send me|show me|where is) )?(?:the |your |its )?(?:(?:${TOKEN}|quorum) )?(?:ca|contract|contract address|token address|mint|mint address|address of (?:the )?(?:token|contract|\$?qrm)|contract address (?:of|for) ${TOKEN})`, String.raw`${DO} (?:buy|get) (?:some )?${TOKEN}`, String.raw`(?:what(?:'s| is) )?the address (?:of|for) ${TOKEN}`),
    { says: 'This is the address of the $QRM token on Solana. Copy it from here, and compare all of it before you use it anywhere.', to: [], copy: launch.mint }],
  [re(String.raw`(?:is|are) (?:my|our|the|this|these) (?:question|questions|messages?|chats?|data|text|conversation|prompts?)(?: kept)? (?:private|safe|secret|confidential|encrypted|stored|logged)`, String.raw`is (?:${US}) (?:private|confidential|encrypted)`, String.raw`who can (?:see|read) (?:my|the) (?:questions?|messages?|chats?|prompts?)`, String.raw`can (?:you|anyone|others|people|holders) (?:see|read) (?:my|the) (?:questions?|messages?|chats?|prompts?)`),
    { says: 'No. This is our public floor. Our machines read what you type, and holders who check the work get numbers from inside the model that can give parts of it away. Leave out anything private.', to: [] }],
  [re(String.raw`(?:do|does|will|would) (?:i|one|you|we) need (?:a |any )?(?:wallet|tokens?|\$?qrm|crypto)(?: to (?:sit|join|start|try(?: it)?|take a seat|use (?:it|this|quorum)|ask))?`, String.raw`can i (?:sit|join|try it|start) without (?:a |any )?(?:wallet|tokens?|\$?qrm)`),
    { says: 'No. You can sit at quorumchamber.com/sit without a wallet and without tokens. You only need a wallet, with 1,000 $QRM for each seat, to claim a seat and be paid for it.', to: [SIT, CLAIM] }],
  [re(String.raw`(?:what|how much) (?:can|do|does|would|will) (?:i|we|you|one seat|a seat|holders|seats) (?:earn|make|get|pay|get paid)(?: (?:with|from|for|per) (?:one |a |my |1 |each )?(?:seats?|quorum|it|this|call|calls|day))?(?: here)?`, String.raw`${DO} (?:earn|make|get)(?: some)? (?:money|paid|usdc|rewards?)(?: (?:here|with quorum|with this|with it|from quorum|from this|with a seat|on quorum))?`, String.raw`${DO} (?:earn|get paid)(?: here| with quorum| on quorum)?`, String.raw`how (?:are|do) (?:seats|holders|we) (?:get )?paid`, String.raw`how much (?:is|does) (?:a|one) (?:seat|call) (?:earn|pay|paid|make)`),
    { says: `A claimed seat is owed USDC on Solana for the calls it answers. On today’s small model that is little: 5,000 of them make one cent. ${TODAY}`, to: [CLAIM, SIT] }],
  [re(String.raw`${DO} (?:take|get|claim|hold|have|open|run|serve|buy|keep) (?:a |my |one |some |the )?(?:seats?|nodes?|experts?)(?: here| in quorum| in it)?`, String.raw`${DO} (?:join|participate|start|get started|sit|sit down|help|take part|contribute|use ${US}|try ${US})(?: here| in quorum| quorum)?`, String.raw`how does (?:sitting|taking a seat|claiming)(?: a seat)? work`, 'what do i (?:do|need to do|have to do)(?: here| now| first)?'),
    { says: 'There are two ways. Without a wallet, press one button at quorumchamber.com/sit and one expert, 13 MB, runs in your browser tab. To keep a seat and be paid for it, hold 1,000 $QRM for each seat and claim it at quorumchamber.com/seat.', to: [SIT, CLAIM] }],
  [re(String.raw`(?:do|will) (?:my )?tokens (?:leave|move|stay)(?: in)?(?: my)?(?: wallet)?`, String.raw`(?:is it|is this|is quorum) (?:safe|a scam|legit|real)`, String.raw`(?:is it safe|what happens) (?:to|when i|if i) (?:claim|sign|connect)(?: a seat| my wallet)?`, 'do i (?:lock|stake|send|spend|lose) (?:my |any |the )?(?:tokens|\\$?qrm)(?: to claim)?'),
    { says: 'Claiming a seat does not move your tokens. They stay in your wallet. What you sign registers your seats and costs a little under 0.01 SOL, once. You can try a seat first without any wallet.', to: [SIT, HOW] }],
  [re(String.raw`what(?:'s| is)(?: the)? (?:price|market cap|mcap|value) (?:of |for )?${TOKEN}`, String.raw`(?:what(?:'s| is) )?(?:the |your )?(?:token |\$?qrm |quorum )(?:price|market cap|mcap)`, String.raw`how much is ${TOKEN}(?: worth)?`),
    { says: 'There are no live prices here, so this page can’t tell you what $QRM costs.', to: [] }],
  [re(String.raw`what(?:'s| is) (?:\$?qrm|the token|your token|the coin|your coin|the quorum token)(?: for| used for| about)?`, String.raw`what (?:does|do) (?:\$?qrm|the token|holding \$?qrm|holders) (?:do|get)`, 'why (?:is there|do you have) a (?:token|coin)'),
    { says: '$QRM is Quorum’s token on Solana. Holding 1,000 $QRM backs one seat. The tokens stay in your wallet, and the seat is paid in USDC for the calls it answers.', to: [CLAIM, HOW] }],
  [re(String.raw`(?:is|are) (?:you )?(?:glm|glm[- ]?5(?:\.\d)?)(?: model)? (?:running|live|here|available|open|online)(?: here| now| yet| already)*`, String.raw`(?:are you|is this) glm(?:[- ]?5(?:\.\d)?)?`, String.raw`(?:when|wen)(?: is| will| can i (?:claim|use|try))?(?: the)? glm(?:[- ]?5(?:\.\d)?)?(?: seats?)?(?: be)?(?: live| open| running| ready| coming| launch)*`),
    { says: 'No, GLM-5.2 is not running here yet. The model answering is OLMoE, a smaller open model with 1,024 experts. All 19,200 seats of GLM-5.2 are packed, listed on Solana and open to claim: a holder’s machine reads its seat from the model’s own files, checks it against the root on Solana and keeps it ready. Nothing calls those seats until the floor for GLM-5.2 runs.', to: [['What GLM-5.2 needs', '/run-glm-5-2/'], SIT] }],
  [re(String.raw`how many (?:seats|experts)(?: are there| are here| do you have| does (?:it|quorum|the model|olmoe|this model) have| in total)?`),
    { says: 'The live model, OLMoE, has 1,024 seats, one for each of its experts. GLM-5.2 will have 19,200.', to: [SIT] }],
  [re(String.raw`what(?:'s| is| happens)(?: when| if)? (?:a|my) seat (?:is |goes )?(?:empty|offline|away|closed)`, 'what (?:happens )?if i (?:close|leave) (?:my |the )?(?:tab|laptop|computer|browser)'),
    { says: 'Nothing breaks. Today six machines of our own hold every expert and answer first, so no word waits for an empty seat. You can come back to yours later.', to: [HOW] }],
  [re(String.raw`(?:can|does|will) (?:my|a|an|the) (?:phone|iphone|android|tablet|ipad|mobile)(?: be able to)? (?:hold|run|take|serve|have|do|work|join|sit)(?: (?:a seat|one|seats|it|this|an expert))?`, String.raw`${DO} (?:sit|join|take a seat|do (?:it|this)) (?:on|with|from) (?:my|a) (?:phone|iphone|android|tablet|mobile)`),
    { says: 'Yes. A phone can take a seat in its browser at quorumchamber.com/sit, without a wallet. With $QRM in a wallet it can claim up to 32 seats.', to: [SIT, CLAIM] }],
  [re(String.raw`what(?:'s| is| are)(?: a| an| the)? (?:seats?|experts?)(?: in quorum| here| in (?:the|a|this) model)?`),
    { says: 'A seat is one expert of the model, a small network inside the big one. The live model has 1,024 of them, 13 MB each, and every word calls 128. Whoever holds a seat runs that expert on their own computer.', to: [SIT, HOW] }],
  [re(String.raw`how does ${US} work`, String.raw`(?:explain|describe) (?:how )?${US}(?: works?)?`),
    { says: 'The model is cut into experts, and each expert sits on some computer. For every word the model calls 128 of them, their computers do the math and send it back, and the word comes together. Payments for the calls settle on Solana.', to: [HOW, SIT] }],
  [re(String.raw`what(?:'s| is) (?:quorum|the quorum project|this project|this site|this website|this place|this about|this)(?: about| for)?`, 'what does quorum do', 'tell me about (?:quorum|this project|this)', 'quorum'),
    { says: 'Quorum splits a big open AI model into seats, one expert each, so that many computers can hold together what no single one of them can. Holders of $QRM claim the seats, and a claimed seat is paid in USDC on Solana for the calls it answers. The live chamber runs on a smaller model, OLMoE.', to: [HOW, SIT] }],
  [re(String.raw`(?:do you have|is there|where is|what is) (?:an|the|your) api(?: here)?`, String.raw`${DO} (?:use|call|get) (?:the|your|an) api(?: key)?`),
    { says: 'Yes, there is an API. https://quorumchamber.com/v1 works like OpenAI’s chat API and needs no key.', to: [['Use it in an app', '/agents/']] }],
  [re(String.raw`is (?:${US}|quorum|asking|the demo) (?:free|open source)(?: to use)?`, 'is it free to (?:use|ask|sit)', 'does it cost (?:anything|money)'),
    { says: 'Asking and sitting are free. The models have open weights, and the npm package is under Apache 2.0. The rest of Quorum’s code is not published yet.', to: [SIT] }],
  [re(String.raw`who (?:made|makes|built|created|runs|owns|is behind) (?:quorum|this project|this site|this)`, String.raw`who(?:'s| is| are) (?:the )?(?:quorum )?(?:team|dev|devs|developers?|founders?)(?: of quorum| behind (?:quorum|this|it))?`),
    { says: 'The team behind Quorum posts as @quorumchamber on X, with every step of the work. The model answering here, OLMoE, comes from the Allen Institute for AI.', to: [HOW] }],
];

/** Words that only make sense here. In the middle of a talk about cats, "how does it work?" is about the cats. */
const OURS = /\b(?:quorum|qrm|seats?|nodes?|glm|wallet|tokens?|contract|mint|private|messages?|chats?|api|experts?)\b|^ca$/;

/** Our own answer to a question about Quorum, or null. `within`: the talk is about something else already. */
export function noteOn(typed: string, within = false): Note | null {
  const t = typed.trim().replace(/[\s?!.]+$/, '').replace(/[‘’]/g, "'").replace(/\s+/g, ' ').toLowerCase().replace(/^(?:hey|hi|hello|gm|so|ok|okay|and|sir|ser|please|pls)[, ]+(?=.{2})/, '');
  if (!t || t.length > 120 || (within && !OURS.test(t))) return null;
  return NOTES.find(([asks]) => asks.test(t))?.[1] ?? null;
}
