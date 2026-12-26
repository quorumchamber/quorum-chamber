// What the live model is told before an answer depends on what it was asked. The same file is in node/src/real and web/src/lib:
// the floor picks the opening line with it, and a link that makes the model write an answer again has to pick the same one.

/** Told before most chats, and nothing else: about Quorum in front of every question, it got fewer of them right. */
export const HELPFUL = 'You are a helpful assistant.';

/** Does somebody ask about us, or about who is answering? */
const OF_US = new RegExp([
  String.raw`\b(quorum|qrm|olmoe|glm|usdc|token ?holders?|holders?)\b`,
  String.raw`\b(this|your) (project|chamber|demo|website|site|page|token|coin|network|swarm|company|team)\b|\bthe (chamber|swarm|live model)\b`,
  String.raw`\b(my|your|take|claim|run|hold|holding|what is|what's|what are) (a |the |my )?seats?\b`,
  String.raw`\b(who|what|where|which (ai|model|llm)) (exactly |really )?(are|r|is) (you|u|this)\b|\bwhat'?s this\b|\babout (you|yourself)\b|\bintroduce yourself\b`,
  String.raw`\byour (name|model|maker|makers|creators?|developers?|owners?|weights|experts?|machines?|computers?|servers?)\b`,
  String.raw`\bwho (made|makes|built|created|trained|owns|runs|pays) (you|this|it)\b|\bare you (an? |the |really |chat|gpt|claude|gemini|grok|llama|human|real|open)`,
  String.raw`\b(what|which) (ai |language |open )?(model|llm|ai) (is|are|am|do|does)\b`,
  '\ucffc\ub7fc|\ub204\uad6c(\uc138\uc694|\uc57c|\ub2c8|\ub0d0|\uc2e0\uac00\uc694|\uc778\uac00\uc694)|\uc774\ub984\uc774 \ubb50|quién eres|qui es-tu|wer bist du|quem é você|あなたは誰|你是谁|你是誰',
].join('|'), 'iu');
export const ofUs = (text: string) => OF_US.test(text);
