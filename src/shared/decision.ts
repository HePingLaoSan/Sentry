import type { EventClassification, RecognitionResult } from './types';

export interface RecognitionDecision {
  shouldTrigger: boolean;
  classification?: EventClassification;
}

/**
 * Only suppress when every detected person has an unambiguous owner face.
 */
export function decideRecognition(result: RecognitionResult): RecognitionDecision {
  const counts = [result.faceCount, result.ownerFaceCount, result.unknownFaceCount, result.personCount, result.unverifiedPersonCount];
  if (counts.some(count => !Number.isInteger(count) || count < 0)
    || result.ownerFaceCount + result.unknownFaceCount !== result.faceCount
    || result.unverifiedPersonCount > result.personCount) return { shouldTrigger: true, classification: 'unknown-person' };
  if (result.faceCount > 0 && result.unknownFaceCount === 0 && result.ownerFaceCount === result.faceCount
    && result.personCount === result.faceCount && result.unverifiedPersonCount === 0) {
    return { shouldTrigger: false };
  }
  if (result.faceCount === 0 && result.personCount === 0) {
    return { shouldTrigger: true, classification: 'motion-without-person' };
  }
  if (result.ownerFaceCount > 0 && (result.unknownFaceCount > 0 || result.unverifiedPersonCount > 0)) {
    return { shouldTrigger: true, classification: 'mixed-people' };
  }
  return { shouldTrigger: true, classification: 'unknown-person' };
}
