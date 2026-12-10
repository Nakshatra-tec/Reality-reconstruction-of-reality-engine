import test from "node:test";
import assert from "node:assert/strict";
import {
  chamferDistance,
  euclideanDistance,
  hausdorffDistance,
  measurementErrors,
  reconstructionQuality,
  standardDeviation,
  estimateUncertainty
} from "./scientific.js";

test("calculates measurement error statistics", () => {
  const result = measurementErrors([11, 9, 10], [10, 10, 10]);
  assert.equal(result.bias, 0);
  assert.equal(result.mae, 2 / 3);
  assert.ok(Math.abs(result.rmse - Math.sqrt(2 / 3)) < 1e-12);
  assert.equal(result.maxAbsError, 1);
});

test("rejects mismatched measurement arrays", () => {
  assert.throws(() => measurementErrors([1], [1, 2]), /equal length/);
});

test("calculates uncertainty with instrument error", () => {
  const result = estimateUncertainty([10, 10.2, 9.8], 0.1, 0.95);
  assert.equal(result.mean, 10);
  assert.ok(result.expanded > 0);
  assert.ok(result.combined >= 0.1);
});

test("calculates geometric distances", () => {
  assert.equal(euclideanDistance([0, 0], [3, 4]), 5);
  assert.equal(chamferDistance([[0, 0]], [[0, 0]]), 0);
  assert.equal(hausdorffDistance([[0, 0]], [[3, 4]]), 5);
});

test("builds reconstruction quality result", () => {
  const result = reconstructionQuality([99.99, 100, 100.01], [100, 100, 100]);
  assert.ok(result.accuracy >= 95);
  assert.equal(result.grade, "Excellent");
  assert.ok(Math.abs(result.maxAbsError - 0.01) < 1e-12);
  assert.ok(standardDeviation([1, 2, 3]) > 0);
});
