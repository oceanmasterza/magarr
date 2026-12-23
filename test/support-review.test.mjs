import test from 'node:test';
import assert from 'node:assert/strict';
import {betterReview, parseReview, reviewSupportQuestion, reviewsAgree} from '../src/support-review.mjs';

const review = (confidence, answer = 'Open http://127.0.0.1:8786 and create a local login. There is no website account.') => JSON.stringify({
  decision: 'answer',
  answer,
  facts: ['First login is a local username and password.', 'There is no magarr.media account.'],
  confidence
});

test('the higher-confidence seat writes the proposal only after both agree', async () => {
  const seats = [];
  const result = await reviewSupportQuestion({
    question: 'Where do I sign in?',
    context: 'First login is local. There is no magarr.media account.',
    ask: async (seat, prompt) => {
      seats.push(seat);
      if (prompt.includes('Both reviewers agreed')) return review(seat === 'b' ? 0.95 : 0.4);
      return review(seat === 'b' ? 0.91 : 0.4);
    }
  });
  assert.equal(result.status, 'proposal');
  assert.equal(result.proposal.seat, 'b');
  assert.deepEqual(seats, ['a', 'b', 'b']);
});

test('disagreement produces no proposal', async () => {
  const result = await reviewSupportQuestion({
    question: 'Does import delete the torrent?',
    ask: async seat => seat === 'a'
      ? review(0.9, 'Imports are copies and the torrent keeps seeding.')
      : JSON.stringify({decision: 'answer', answer: 'Magarr removes the torrent after import.', facts: ['The torrent is deleted after import.'], confidence: 0.99})
  });
  assert.equal(result.status, 'split');
  assert.equal(result.reason, 'disagreement');
  assert.equal(result.proposal, undefined);
});

test('a polish that changes the decision is dropped', async () => {
  const result = await reviewSupportQuestion({
    question: 'Stop all seeding',
    ask: async (seat, prompt) => prompt.includes('Both reviewers agreed')
      ? JSON.stringify({decision: 'answer', answer: 'Seeding was stopped.', facts: ['Seeding was stopped.'], confidence: 1})
      : JSON.stringify({decision: 'refuse', answer: 'Magarr does not stop seeding.', facts: ['Magarr does not stop seeding.'], confidence: seat === 'a' ? 0.8 : 0.7})
  });
  assert.equal(result.status, 'proposal');
  assert.equal(result.note, 'polish-rejected');
  assert.equal(result.proposal.decision, 'refuse');
  assert.equal(result.proposal.seat, 'a');
});

test('invalid JSON from one seat is a split', async () => {
  const result = await reviewSupportQuestion({
    question: 'What port is the UI?',
    ask: async seat => seat === 'a' ? review(0.5) : 'not json'
  });
  assert.equal(result.status, 'split');
  assert.equal(result.reason, 'seat-b-invalid');
});

test('agreement requires the same decision and matching facts', () => {
  const left = parseReview(review(0.5));
  const right = parseReview(review(0.6));
  assert.equal(reviewsAgree(left, right), true);
  assert.equal(reviewsAgree(left, {...right, decision: 'refuse'}), false);
  assert.equal(betterReview({...left, seat: 'a'}, {...right, seat: 'b'}).seat, 'b');
});
