export function mean(values) {
  if (!Array.isArray(values) || values.length === 0) return 0;
  return values.reduce((sum, value) => sum + Number(value), 0) / values.length;
}

export function standardDeviation(values) {
  if (!Array.isArray(values) || values.length === 0) return 0;
  const average = mean(values);
  return Math.sqrt(values.reduce((sum, value) => sum + (Number(value) - average) ** 2, 0) / values.length);
}

export function measurementErrors(measured, reference) {
  if (!Array.isArray(measured) || !Array.isArray(reference) || measured.length !== reference.length) {
    throw new Error("Measured and reference arrays must have equal length.");
  }
  if (measured.length === 0) return { errors: [], mae: 0, rmse: 0, maxAbsError: 0, bias: 0 };

  const errors = measured.map((value, index) => Number(value) - Number(reference[index]));
  const absoluteErrors = errors.map(Math.abs);
  return {
    errors,
    mae: mean(absoluteErrors),
    rmse: Math.sqrt(mean(errors.map((error) => error ** 2))),
    maxAbsError: Math.max(...absoluteErrors),
    bias: mean(errors)
  };
}

export function estimateUncertainty(values, instrumentError = 0, confidenceLevel = 0.95) {
  const standardError = values.length > 1
    ? standardDeviation(values) / Math.sqrt(values.length)
    : 0;
  const expandedFactor = confidenceLevel >= 0.99 ? 2.576 : confidenceLevel >= 0.95 ? 1.96 : 1.645;
  const combined = Math.sqrt(standardError ** 2 + Number(instrumentError) ** 2);
  return {
    mean: mean(values),
    standardDeviation: standardDeviation(values),
    standardError,
    combined,
    expanded: expandedFactor * combined,
    confidenceLevel
  };
}

export function euclideanDistance(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
    throw new Error("Points must be arrays with equal dimensions.");
  }
  return Math.sqrt(a.reduce((sum, value, index) => sum + (value - b[index]) ** 2, 0));
}

export function nearestDistance(point, points) {
  if (points.length === 0) return 0;
  return Math.min(...points.map((candidate) => euclideanDistance(point, candidate)));
}

export function chamferDistance(source, target) {
  if (source.length === 0 || target.length === 0) return 0;
  const sourceToTarget = mean(source.map((point) => nearestDistance(point, target)));
  const targetToSource = mean(target.map((point) => nearestDistance(point, source)));
  return (sourceToTarget + targetToSource) / 2;
}

export function hausdorffDistance(source, target) {
  if (source.length === 0 || target.length === 0) return 0;
  const forward = Math.max(...source.map((point) => nearestDistance(point, target)));
  const reverse = Math.max(...target.map((point) => nearestDistance(point, source)));
  return Math.max(forward, reverse);
}

export function reconstructionQuality(actual, reference) {
  const errors = measurementErrors(actual, reference);
  const normalizedRmse = reference.length
    ? errors.rmse / (Math.max(...reference.map(Number)) - Math.min(...reference.map(Number)) || 1)
    : 0;
  const accuracy = Math.max(0, 100 * (1 - normalizedRmse));
  return {
    ...errors,
    normalizedRmse,
    accuracy,
    grade: accuracy >= 95 ? "Excellent" : accuracy >= 85 ? "Good" : accuracy >= 70 ? "Review" : "Poor"
  };
}
