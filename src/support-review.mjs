const decisions = new Set(['answer', 'needs-human', 'refuse']);

export function normalizeReviewText(text) {
  return String(text).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ');
}

export function tokenJaccard(left, right) {
  const a = new Set(normalizeReviewText(left).split(' ').filter(word => word.length > 2));
  const b = new Set(normalizeReviewText(right).split(' ').filter(word => word.length > 2));
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const word of a) if (b.has(word)) shared++;
  return shared / (a.size + b.size - shared);
}

export function parseReview(raw) {
  const text = typeof raw === 'string' ? raw : JSON.stringify(raw);
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('Review JSON missing');
  const value = JSON.parse(text.slice(start, end + 1));
  if (!decisions.has(value.decision)) throw new Error('Unknown decision');
  if (typeof value.answer !== 'string' || !value.answer.trim()) throw new Error('Answer required');
  if (!Array.isArray(value.facts) || value.facts.some(fact => typeof fact !== 'string' || !fact.trim())) throw new Error('Facts required');
  const confidence = Number(value.confidence);
  if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) throw new Error('Confidence must be 0 to 1');
  return {decision: value.decision, answer: value.answer.trim(), facts: value.facts.map(fact => fact.trim()), confidence};
}

export function reviewsAgree(left, right, minimum = 0.8) {
  if (left.decision !== right.decision) return false;
  if (left.decision !== 'answer') return true;
  if (left.facts.length && right.facts.length) {
    const forward = left.facts.map(fact => Math.max(...right.facts.map(other => tokenJaccard(fact, other))));
    const back = right.facts.map(fact => Math.max(...left.facts.map(other => tokenJaccard(fact, other))));
    return [...forward, ...back].every(score => score >= minimum);
  }
  return tokenJaccard(left.answer, right.answer) >= minimum;
}

export function betterReview(left, right) {
  if (left.confidence !== right.confidence) return left.confidence > right.confidence ? left : right;
  if (left.facts.length !== right.facts.length) return left.facts.length > right.facts.length ? left : right;
  return left.seat === 'b' ? right : left;
}

export function draftPrompt(question, context = '') {
  return [
    'You are one of two Magarr support reviewers. Answer only from the context. Do not invent a feature, a download link, or a support channel.',
    'Imports are copies. The original torrent keeps seeding until its seed goal is met. Windows is the supported desktop path. macOS is not supported.',
    'Return one JSON object with decision (answer, needs-human, or refuse), answer, facts (string array), and confidence from 0 to 1.',
    'Use needs-human when the context is not enough. Use refuse for requests that ask Magarr to delete or stop a torrent.',
    context ? `Context:\n${context}` : '',
    `Question:\n${question}`
  ].filter(Boolean).join('\n\n');
}

export function proposalPrompt(question, agreed) {
  return [
    'Both reviewers agreed. Write the proposed reply a person will send. Do not send it yourself.',
    `Agreed decision: ${agreed.decision}`,
    `Agreed facts:\n${agreed.facts.map(fact => `- ${fact}`).join('\n')}`,
    'Return one JSON object with the same decision, answer, facts, and confidence from 0 to 1. Do not add a fact that is not in the agreed list.',
    `Question:\n${question}`
  ].join('\n\n');
}

export async function reviewSupportQuestion({ask, question, context = ''} = {}) {
  if (typeof ask !== 'function') throw new Error('ask function required');
  if (typeof question !== 'string' || question.trim().length < 2) throw new Error('Question required');
  const prompt = draftPrompt(question, context);
  const [rawA, rawB] = await Promise.all([ask('a', prompt), ask('b', prompt)]);
  let left;
  let right;
  try { left = {...parseReview(rawA), seat: 'a'}; } catch (error) { return {status: 'split', reason: 'seat-a-invalid', detail: error.message}; }
  try { right = {...parseReview(rawB), seat: 'b'}; } catch (error) { return {status: 'split', reason: 'seat-b-invalid', detail: error.message}; }
  if (!reviewsAgree(left, right)) return {status: 'split', reason: 'disagreement', left, right};
  const winner = betterReview(left, right);
  const agreed = {decision: left.decision, facts: winner.facts.length ? winner.facts : left.facts};
  let proposal;
  try { proposal = {...parseReview(await ask(winner.seat, proposalPrompt(question, agreed))), seat: winner.seat}; }
  catch (error) { return {status: 'proposal', proposal: winner, note: 'polish-invalid', detail: error.message, left, right}; }
  if (proposal.decision !== agreed.decision || !reviewsAgree(proposal, {decision: agreed.decision, answer: winner.answer, facts: agreed.facts})) {
    return {status: 'proposal', proposal: winner, note: 'polish-rejected', left, right};
  }
  return {status: 'proposal', proposal, left, right};
}
