import test from 'node:test';
import assert from 'node:assert/strict';
import { decodePeople, countUnverifiedPeople } from '../src/shared/person-detection.ts';

const person = (x = 0, width = 1) => ({ x, y: 0, width, height: 1, score: .9 });
const owner = (x = .1) => ({ x, y: .1, width: .1, height: .15, owner: true });

test('person-only decoding suppresses duplicate anchors, preserves additional bodies and excludes other objects', () => {
  const scores = [.9, .01, .8, .01, .85, .01, .6, .95, .2, .01];
  const boxes = [0, 0, 1, .4, .01, .01, .99, .41, 0, .6, 1, 1, 0, .42, 1, .58, 0, .45, 1, .55];
  const people = decodePeople(scores, boxes, 2);
  assert.equal(people.length, 2);
  assert.deepEqual(people.map(box => box.x), [0, .6]);
  assert.throws(() => decodePeople(scores, [0], 2), /输出无效/);
  assert.throws(() => decodePeople([NaN, 0], [0, 0, 1, 1], 2), /分数无效/);
});

test('a face cannot account for a faceless person, overlapping people or an unrelated body', () => {
  assert.equal(countUnverifiedPeople([person()], [owner()]), 0);
  assert.equal(countUnverifiedPeople([person(0, .4), person(.6, .4)], [owner()]), 1);
  assert.equal(countUnverifiedPeople([person(), person(.05, .9)], [owner()]), 2);
  assert.equal(countUnverifiedPeople([person(.6, .4)], [owner()]), 1);
  assert.equal(countUnverifiedPeople([person()], [{ ...owner(), owner: false }]), 1);
  assert.equal(countUnverifiedPeople([person(0, .4), person(.6, .4)], [owner(), owner(.7)]), 0);
});
