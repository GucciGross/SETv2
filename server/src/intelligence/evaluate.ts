import { z } from 'zod';

// Ground truth comes from human-reviewed cases, never the model grading itself.
export const evaluationCase = z
  .object({
    relevant: z.array(z.string()).min(1),
    retrieved: z.array(z.string()),
    citations: z.array(z.object({ source: z.string(), supportsClaim: z.boolean() })),
    claims: z.array(z.enum(['supported', 'unsupported', 'unreviewed'])),
    latencyMs: z.number().finite().nonnegative(),
    costUsd: z.number().finite().nonnegative().optional(),
  })
  .strict();
export function evaluate(raw: unknown) {
  const cases = z.array(evaluationCase).min(1).parse(raw);
  const ratio = (a: number, b: number) => (b ? a / b : null);
  const citations = cases.flatMap((c) => c.citations);
  const claims = cases.flatMap((c) => c.claims).filter((c) => c !== 'unreviewed');
  const ranked = cases.map((c) => c.retrieved.findIndex((id) => c.relevant.includes(id)));
  const latency = cases.map((c) => c.latencyMs).sort((a, b) => a - b);
  const priced = cases.filter((c) => c.costUsd != null);
  return {
    cases: cases.length,
    hitRate: ratio(ranked.filter((i) => i >= 0).length, cases.length),
    meanReciprocalRank: ranked.reduce((sum, i) => sum + (i < 0 ? 0 : 1 / (i + 1)), 0) / cases.length,
    sourceRecall:
      cases.reduce(
        (s, c) => s + c.relevant.filter((id) => c.retrieved.includes(id)).length / c.relevant.length,
        0,
      ) / cases.length,
    citationAccuracy: ratio(
      cases.reduce(
        (n, c) => n + c.citations.filter((v) => v.supportsClaim && c.retrieved.includes(v.source)).length,
        0,
      ),
      citations.length,
    ),
    reviewedClaims: claims.length,
    groundedness: ratio(claims.filter((c) => c === 'supported').length, claims.length),
    unsupportedClaimRate: ratio(claims.filter((c) => c === 'unsupported').length, claims.length),
    p95LatencyMs: latency[Math.ceil(0.95 * latency.length) - 1],
    pricedCases: priced.length,
    meanCostUsd: ratio(
      priced.reduce((s, c) => s + c.costUsd!, 0),
      priced.length,
    ),
  };
}
