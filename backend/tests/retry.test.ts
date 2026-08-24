function calculateBackoffMs(attempt: number, baseDelayMs: number, strategy: string): number {
  if (strategy === "FIXED") return baseDelayMs;
  if (strategy === "LINEAR") return baseDelayMs * attempt;
  return baseDelayMs * Math.pow(2, attempt - 1);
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
});

describe("Job lifecycle rules", () => {
  function shouldDeadLetter(attemptCount: number, maxAttempts: number): boolean {
    return attemptCount >= maxAttempts;
  }

  test("job is dead-lettered once attempts reach max", () => {
    expect(shouldDeadLetter(5, 5)).toBe(true);
    expect(shouldDeadLetter(6, 5)).toBe(true);
  });

  test("job is NOT dead-lettered while attempts remain", () => {
    expect(shouldDeadLetter(1, 5)).toBe(false);
    expect(shouldDeadLetter(4, 5)).toBe(false);
  });
});