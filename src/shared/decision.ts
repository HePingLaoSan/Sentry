import type { EventClassification, RecognitionResult } from './types';

export interface RecognitionDecision {
  shouldTrigger: boolean;
  classification?: EventClassification;
}

/**
 * The safe default is to trigger unless every detected face is confidently the owner.
 */
export function decideRecognition(result: RecognitionResult): RecognitionDecision {
  if (result.faceCount > 0 && result.unknownFaceCount === 0 && result.ownerFaceCount === result.faceCount) {
    return { shouldTrigger: false };
  }
  if (result.faceCount === 0) {
    return { shouldTrigger: true, classification: 'motion-without-person' };
  }
  if (result.ownerFaceCount > 0 && result.unknownFaceCount > 0) {
    return { shouldTrigger: true, classification: 'mixed-people' };
  }
  return { shouldTrigger: true, classification: 'unknown-person' };
}
