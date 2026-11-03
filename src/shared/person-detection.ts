/** Coordinates are normalized to the immutable observation frame. */
export interface PersonBox {
  x: number;
  y: number;
  width: number;
  height: number;
  score: number;
}
export interface FaceBox extends Omit<PersonBox, 'score'> { owner: boolean; }

function overlap(a: PersonBox, b: PersonBox): number {
  const width = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
  const height = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  const intersection = width * height;
  const union = a.width * a.height + b.width * b.height - intersection;
  return union > 0 ? intersection / union : 0;
}

/** COCO-SSD: class 0 is person; boxes are [top, left, bottom, right]. */
export function decodePeople(scores: ArrayLike<number>, boxes: ArrayLike<number>, classCount: number): PersonBox[] {
  if (!Number.isInteger(classCount) || classCount < 1 || scores.length % classCount !== 0
    || boxes.length !== scores.length / classCount * 4) throw new Error('本地人物检测输出无效');
  const candidates: PersonBox[] = [];
  const clamp = (value: number) => Math.max(0, Math.min(1, value));
  for (let index = 0; index < boxes.length / 4; index++) {
    const score = scores[index * classCount];
    if (!Number.isFinite(score)) throw new Error('本地人物检测分数无效');
    if (score < 0.45) continue;
    // Keep anchors whose strongest class is a person, avoiding object boxes
    // being counted as extra people solely because of a secondary score.
    let strongest = true;
    for (let label = 1; label < classCount; label++) {
      if (scores[index * classCount + label] > score) { strongest = false; break; }
    }
    if (!strongest) continue;
    const raw = Array.from({ length: 4 }, (_, coordinate) => boxes[index * 4 + coordinate]);
    if (!raw.every(Number.isFinite)) throw new Error('本地人物检测位置无效');
    const [top, left, bottom, right] = raw.map(clamp);
    if (right <= left || bottom <= top) continue;
    candidates.push({ x: left, y: top, width: right - left, height: bottom - top, score });
  }
  const selected: PersonBox[] = [];
  for (const box of candidates.sort((a, b) => b.score - a.score)) {
    if (selected.every(previous => overlap(previous, box) < 0.5)) selected.push(box);
  }
  return selected;
}

/** Ambiguous overlap cannot be used to claim that an extra person is known. */
export function countUnverifiedPeople(people: PersonBox[], faces: FaceBox[]): number {
  const matched = new Set<number>();
  for (const face of faces) {
    if (!face.owner || face.width <= 0 || face.height <= 0) continue;
    const centerX = face.x + face.width / 2;
    const centerY = face.y + face.height / 2;
    const matches = people.flatMap((person, index) => {
      const width = Math.max(0, Math.min(face.x + face.width, person.x + person.width) - Math.max(face.x, person.x));
      const height = Math.max(0, Math.min(face.y + face.height, person.y + person.height) - Math.max(face.y, person.y));
      return centerX >= person.x && centerX <= person.x + person.width && centerY >= person.y && centerY <= person.y + person.height
        && width * height >= face.width * face.height * 0.8 ? [index] : [];
    });
    if (matches.length === 1) matched.add(matches[0]);
  }
  return people.length - matched.size;
}
