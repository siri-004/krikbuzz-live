import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  classifyRunsBucket,
  isOverLockedByState,
  scorePrediction,
} from '../../src/core/predictions';

describe('Prediction rules', () => {
  it('classifies run boundaries into exact buckets', () => {
    assert.equal(classifyRunsBucket(0), '0-5');
    assert.equal(classifyRunsBucket(5), '0-5');
    assert.equal(classifyRunsBucket(6), '6-10');
    assert.equal(classifyRunsBucket(10), '6-10');
    assert.equal(classifyRunsBucket(11), '11+');
    assert.equal(classifyRunsBucket(36), '11+');
  });

  it('scores all 9 (predicted, actual) bucket combinations accurately (10 / 3 / 0)', () => {
    // Actual in 0-5 (e.g., 4 runs)
    assert.deepEqual(scorePrediction('0-5', 4), { actualBucket: '0-5', points: 10 });
    assert.deepEqual(scorePrediction('6-10', 4), { actualBucket: '0-5', points: 3 });
    assert.deepEqual(scorePrediction('11+', 4), { actualBucket: '0-5', points: 0 });

    // Actual in 6-10 (e.g., 8 runs)
    assert.deepEqual(scorePrediction('0-5', 8), { actualBucket: '6-10', points: 3 });
    assert.deepEqual(scorePrediction('6-10', 8), { actualBucket: '6-10', points: 10 });
    assert.deepEqual(scorePrediction('11+', 8), { actualBucket: '6-10', points: 3 });

    // Actual in 11+ (e.g., 14 runs)
    assert.deepEqual(scorePrediction('0-5', 14), { actualBucket: '11+', points: 0 });
    assert.deepEqual(scorePrediction('6-10', 14), { actualBucket: '11+', points: 3 });
    assert.deepEqual(scorePrediction('11+', 14), { actualBucket: '11+', points: 10 });
  });

  it('locks past innings, past overs, and started overs', () => {
    assert.equal(
      isOverLockedByState({
        targetInnings: 1,
        targetOver: 5,
        currentInnings: 2,
        currentOver: 1,
        hasAnyBallInTargetOver: false,
      }),
      true
    );

    assert.equal(
      isOverLockedByState({
        targetInnings: 1,
        targetOver: 2,
        currentInnings: 1,
        currentOver: 3,
        hasAnyBallInTargetOver: false,
      }),
      true
    );

    assert.equal(
      isOverLockedByState({
        targetInnings: 1,
        targetOver: 3,
        currentInnings: 1,
        currentOver: 3,
        hasAnyBallInTargetOver: true,
      }),
      true
    );

    assert.equal(
      isOverLockedByState({
        targetInnings: 1,
        targetOver: 3,
        currentInnings: 1,
        currentOver: 3,
        hasAnyBallInTargetOver: false,
      }),
      false
    );

    assert.equal(
      isOverLockedByState({
        targetInnings: 1,
        targetOver: 5,
        currentInnings: 1,
        currentOver: 3,
        hasAnyBallInTargetOver: false,
      }),
      false
    );
  });
});
