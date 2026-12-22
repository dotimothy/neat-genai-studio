// What is said decides how it is acted. Run: node --test tests/js
import assert from 'node:assert/strict';
import test from 'node:test';
import { GESTURES, MOODS, POSES, gestureFor, moodOf } from '../../src/python/ui/static/persona/gestures.js';

test('every gesture uses poses that exist, and every pose is complete', () => {
  for (const [name, p] of Object.entries(POSES)) assert.ok(p.length === 15 && p.every(Number.isFinite), name);
  for (const [name, g] of Object.entries(GESTURES)) {
    assert.ok(g.left || g.right, name);
    for (const side of ['left', 'right']) if (g[side]) assert.ok(POSES[g[side]], `${name}: ${g[side]}`);
  }
  for (const m of Object.values(MOODS)) for (const h of m.hands) assert.ok(GESTURES[h], h);
});

test('the sentence sets the mood', () => {
  for (const s of ['How are you?', '¿Cómo estás', 'お元気ですか？', 'كيف حالك؟', 'Really?"']) assert.equal(moodOf(s), 'curious', s);
  for (const s of ['That is great!', '¡Hola', '太好了！']) assert.equal(moodOf(s), 'excited', s);
  for (const s of ['Paris is the capital.', 'and then', '']) assert.equal(moodOf(s), 'present', s);
});

test('words call for their own gesture, in the right mood', () => {
  assert.equal(gestureFor('Hello there!', '', 'excited'), 'hello');
  assert.equal(gestureFor('First, open the box', '', 'present'), 'one');
  assert.equal(gestureFor('never do that', '', 'present'), 'no');
  assert.equal(gestureFor('notable monuments', '', 'present', () => 0), MOODS.present.hands[0]);
  assert.ok(MOODS.excited.hands.includes(gestureFor('That is not bad', '', 'excited')));
});

test('a gesture is not repeated straight away', () => {
  for (const mood of Object.keys(MOODS)) for (const last of MOODS[mood].hands) {
    for (let r = 0; r < 1; r += .1) assert.notEqual(gestureFor('', last, mood, () => r), last);
  }
  assert.notEqual(gestureFor('never', 'no', 'present'), 'no');
});
