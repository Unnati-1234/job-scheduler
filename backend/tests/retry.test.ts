function calculateBackoffMs(
  attempt: number,
  baseDelayMs: number,
  strategy: string
): number {
  if (strategy === "FIXED") {
    return baseDelayMs;
  }

  if (strategy === "LINEAR") {
    return baseDelayMs * attempt;
  }

  return baseDelayMs * Math.pow(2, attempt - 1);
}

function calculateRetryDelayMs(
  attempt: number,
  baseDelayMs: number,
  strategy: string,
  maxDelayMs?: number
): number {
  const calculatedDelay = calculateBackoffMs(
    attempt,
    baseDelayMs,
    strategy
  );

  if (maxDelayMs === undefined) {
    return calculatedDelay;
  }

  return Math.min(calculatedDelay, maxDelayMs);
}

function shouldRetry(
  attemptCount: number,
  maxAttempts: number
): boolean {
  return attemptCount < maxAttempts;
}

function shouldDeadLetter(
  attemptCount: number,
  maxAttempts: number
): boolean {
  return attemptCount >= maxAttempts;
}

describe("Retry backoff calculation", () => {
  test("FIXED strategy always returns the same delay", () => {
    expect(calculateBackoffMs(1, 1000, "FIXED")).toBe(1000);
    expect(calculateBackoffMs(3, 1000, "FIXED")).toBe(1000);
    expect(calculateBackoffMs(5, 1000, "FIXED")).toBe(1000);
  });

  test("LINEAR strategy scales delay by attempt number", () => {
    expect(calculateBackoffMs(1, 1000, "LINEAR")).toBe(1000);
    expect(calculateBackoffMs(2, 1000, "LINEAR")).toBe(2000);
    expect(calculateBackoffMs(3, 1000, "LINEAR")).toBe(3000);
  });

  test("EXPONENTIAL strategy doubles delay each attempt", () => {
    expect(calculateBackoffMs(1, 1000, "EXPONENTIAL")).toBe(1000);
    expect(calculateBackoffMs(2, 1000, "EXPONENTIAL")).toBe(2000);
    expect(calculateBackoffMs(3, 1000, "EXPONENTIAL")).toBe(4000);
    expect(calculateBackoffMs(4, 1000, "EXPONENTIAL")).toBe(8000);
  });

  test("retry delay is capped by maximum delay", () => {
    expect(
      calculateRetryDelayMs(
        4,
        1000,
        "EXPONENTIAL",
        5000
      )
    ).toBe(5000);

    expect(
      calculateRetryDelayMs(
        3,
        1000,
        "EXPONENTIAL",
        5000
      )
    ).toBe(4000);
  });

  test("retry delay is not capped when maximum delay is not provided", () => {
    expect(
      calculateRetryDelayMs(
        5,
        1000,
        "EXPONENTIAL"
      )
    ).toBe(16000);
  });
});

describe("Retry eligibility", () => {
  test("job should retry while attempts remain", () => {
    expect(shouldRetry(1, 5)).toBe(true);
    expect(shouldRetry(4, 5)).toBe(true);
  });

  test("job should NOT retry after reaching maximum attempts", () => {
    expect(shouldRetry(5, 5)).toBe(false);
    expect(shouldRetry(6, 5)).toBe(false);
  });
});

describe("Job lifecycle rules", () => {
  test("job is dead-lettered once attempts reach max", () => {
    expect(shouldDeadLetter(5, 5)).toBe(true);
    expect(shouldDeadLetter(6, 5)).toBe(true);
  });

  test("job is NOT dead-lettered while attempts remain", () => {
    expect(shouldDeadLetter(1, 5)).toBe(false);
    expect(shouldDeadLetter(4, 5)).toBe(false);
  });

  test("job is dead-lettered exactly on the final allowed attempt", () => {
    expect(shouldDeadLetter(3, 3)).toBe(true);
    expect(shouldRetry(3, 3)).toBe(false);
  });
});