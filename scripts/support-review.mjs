import {readFile} from 'node:fs/promises';
import {reviewSupportQuestion} from '../src/support-review.mjs';

const model = process.env.MAGARR_SUPPORT_MODEL || '';
const seats = {
  a: process.env.MAGARR_SUPPORT_A_URL || '',
  b: process.env.MAGARR_SUPPORT_B_URL || ''
};

if (!model || !seats.a || !seats.b) {
  console.error('Set MAGARR_SUPPORT_MODEL, MAGARR_SUPPORT_A_URL, and MAGARR_SUPPORT_B_URL. Each URL is one vLLM server (two GPUs each). This command only prints a proposal. It does not post to Discord, GitHub, or IRC.');
  process.exit(2);
}

const question = process.argv.slice(2).join(' ').trim();
const contextFile = process.env.MAGARR_SUPPORT_CONTEXT || '';
const context = contextFile ? await readFile(contextFile, 'utf8') : '';
if (question.length < 2) {
  console.error('Pass the support question as arguments.');
  process.exit(2);
}

async function ask(seat, prompt) {
  const base = seats[seat].replace(/\/$/, '');
  const endpoint = base.endsWith('/v1') ? `${base}/chat/completions` : `${base}/v1/chat/completions`;
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {'content-type': 'application/json'},
    body: JSON.stringify({
      model,
      temperature: 0,
      messages: [{role: 'user', content: prompt}]
    })
  });
  if (!response.ok) throw new Error(`${seat} returned ${response.status}`);
  const body = await response.json();
  const content = body.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) throw new Error(`${seat} returned an empty reply`);
  return content;
}

const result = await reviewSupportQuestion({ask, question, context});
console.log(JSON.stringify({...result, posted: false}, null, 2));
process.exit(result.status === 'proposal' ? 0 : 3);
