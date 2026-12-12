import { describe, expect, it } from "vitest";

import type {
  ManagedAgentDto,
  UsageSummaryDto,
  UsageTokens,
  WorkspaceUsageResponse,
  WorkspaceUsageSeriesDto,
} from "@pier/shared/protocol";

import {
  agentUsageRows,
  buildActiveUsageScope,
  buildDailyUsageChart,
  EMPTY_SUMMARY,
  formatFullUsageDate,
  formatSharePercent,
  formatShortUsageDate,
  metricTokensOf,
  metricValue,
  tokenPartsForMetric,
  trendPoints,
  niceAxisScale,
  OTHER_SERIES_KEY,
  pickDateAxisTicks,
  splitTokenKinds,
} from "./workspaceUsage.ts";

function makeTokens(values: {
  input: number;
  inputNew?: number | null;
  cacheRead?: number | null;
  cacheWrite?: number | null;
  output: number;
}): UsageTokens {
  const cr = values.cacheRead === undefined ? 0 : values.cacheRead;
  const cw = values.cacheWrite === undefined ? 0 : values.cacheWrite;
  const inNew =
    values.inputNew !== undefined
      ? values.inputNew
      : cr === null || cw === null
        ? null
        : Math.max(0, values.input - cr - cw);
  return {
    input: { value: values.input, status: "complete" },
    input_new: { value: inNew, status: inNew === null ? "unknown" : "complete" },
    cache_read: { value: cr, status: cr === null ? "unknown" : "complete" },
    cache_write: { value: cw, status: cw === null ? "unknown" : "complete" },
    output: { value: values.output, status: "complete" },
  };
}

function makeSummary(
  runs: number,
  tokens: Parameters<typeof makeTokens>[0],
  usd: number | null = null,
): UsageSummaryDto {
  return {
    runs,
    tokens: makeTokens(tokens),
    cost: { usd, status: usd === null ? "unknown" : "complete" },
  };
}

function modelSeries(model: string | null, summary: UsageSummaryDto): WorkspaceUsageSeriesDto {
  return {
    key: model === null ? "no_model" : `model:${model}`,
    dimension: "model",
    model,
    agent_handle: null,
    agent_display_name: null,
    agent_avatar_seed: null,
    runtime: null,
    runner_name: null,
    summary,
  };
}

function runtimeSeries(runtime: string | null, summary: UsageSummaryDto): WorkspaceUsageSeriesDto {
  return {
    key: runtime === null ? "no_runtime" : `runtime:${runtime}`,
    dimension: "runtime",
    model: null,
    agent_handle: null,
    agent_display_name: null,
    agent_avatar_seed: null,
    runtime,
    runner_name: null,
    summary,
  };
}

describe("axis scale and date ticks", () => {
  it("picks clean human integer grid ticks across zero, small counts, and multi-million counts", () => {
    expect(niceAxisScale(0)).toEqual({ max: 1_000, ticks: [0, 500, 1_000] });
    expect(niceAxisScale(3)).toEqual({ max: 3, ticks: [0, 1, 2, 3] });
    const medium = niceAxisScale(62_500);
    expect(medium.max).toBeGreaterThanOrEqual(62_500);
    expect(medium.ticks[0]).toBe(0);
    expect(medium.ticks.at(-1)).toBe(medium.max);

    const large = niceAxisScale(18_400_000);
    expect(large).toEqual({
      max: 20_000_000,
      ticks: [0, 5_000_000, 10_000_000, 15_000_000, 20_000_000],
    });
  });

  it("spaces X-axis date ticks evenly while always keeping the first and last dates", () => {
    const seven = Array.from({ length: 7 }, (_, i) => `2026-12-0${i + 2}`);
    expect([...pickDateAxisTicks(seven, 7)]).toEqual([0, 1, 2, 3, 4, 5, 6]);

    const ninety = Array.from({ length: 90 }, (_, i) => `day-${i}`);
    const picked = [...pickDateAxisTicks(ninety, 5)].toSorted((a, b) => a - b);
    expect(picked).toHaveLength(5);
    expect(picked[0]).toBe(0);
    expect(picked.at(-1)).toBe(89);

    expect(formatShortUsageDate("2026-12-08")).toBe("Dec 8");
    expect(formatFullUsageDate("2026-12-08")).toBe("Tue, Dec 8, 2026");
  });
});

describe("token-kind splitting and metrics", () => {
  it("conserves 100% of input + output even when cache_write or cache_read was not reported", () => {
    const codexLike = makeTokens({ input: 50_000, cacheRead: 40_000, cacheWrite: null, output: 2_000 });
    const split = splitTokenKinds(codexLike);
    expect(split).toEqual({
      inputNewOrUnsplit: 10_000,
      inputNewComplete: false,
      cacheWrite: 0,
      cacheRead: 40_000,
      output: 2_000,
    });
    expect(split.inputNewOrUnsplit + split.cacheWrite + split.cacheRead + split.output).toBe(
      metricTokensOf(codexLike, "all"),
    );
    expect(metricTokensOf(codexLike, "all")).toBe(52_000);
    expect(metricTokensOf(codexLike, "uncached")).toBe(12_000);
    expect(metricTokensOf(codexLike, "output")).toBe(2_000);
  });
});

describe("stacked daily bar chart and active scope", () => {
  const m1 = modelSeries("model-a", makeSummary(2, { input: 60_000, cacheRead: 50_000, cacheWrite: 0, output: 5_000 }));
  const m2 = modelSeries("model-b", makeSummary(1, { input: 40_000, cacheRead: 10_000, cacheWrite: 5_000, output: 4_000 }));
  const m3 = modelSeries("model-c", makeSummary(1, { input: 30_000, output: 3_000 }));
  const m4 = modelSeries("model-d", makeSummary(1, { input: 20_000, output: 2_000 }));
  const m5 = modelSeries("model-e", makeSummary(1, { input: 10_000, output: 1_000 }));
  const m6 = modelSeries("model-f", makeSummary(1, { input: 5_000, output: 500 }));
  const mNo = modelSeries(null, makeSummary(1, { input: 2_000, output: 200 }));

  const sampleResponse: WorkspaceUsageResponse = {
    period: "7d",
    time_zone: "UTC",
    since: "2026-12-02T00:00:00.000Z",
    until: "2026-12-09T00:00:00.000Z",
    estimate: { basis: "api_list_price", current_price_version: "2026-12-07", cache_write_rate: "shortest" },
    total: makeSummary(8, { input: 167_000, cacheRead: 60_000, cacheWrite: 5_000, output: 15_700 }, 1.25),
    days: [
      {
        date: "2026-12-07",
        total: EMPTY_SUMMARY,
        by_model: [],
        by_agent: [],
        by_runtime: [],
        by_computer: [],
      },
      {
        date: "2026-12-08",
        total: makeSummary(8, { input: 167_000, cacheRead: 60_000, cacheWrite: 5_000, output: 15_700 }, 1.25),
        by_model: [m1, m2, m3, m4, m5, m6, mNo].map((s) => ({ key: s.key, summary: s.summary })),
        by_agent: [],
        by_runtime: [],
        by_computer: [],
      },
    ],
    by_model: [m1, m2, m3, m4, m5, m6, mNo],
    by_agent: [],
    by_runtime: [],
    by_computer: [],
  };

  it("joins current settings by handle without dropping usage or adding empty agents to the chart", () => {
    const agent: ManagedAgentDto = {
      handle: "one", runtime: "codex", runner_id: "r1", runner_name: "mini", model: null, effort: null, channels: [],
    };
    const series = ["one", "two"].map((handle, index): WorkspaceUsageSeriesDto => ({
      ...modelSeries(null, index === 0 ? m1.summary : m2.summary),
      key: `agent:${handle}`, dimension: "agent", agent_handle: handle,
    }));
    const { rows } = buildActiveUsageScope({ ...sampleResponse, by_agent: series }, {
      breakdown: "agent", metric: "output", selectedSeriesKey: null, selectedDate: null, swatchBySeriesKey: new Map(),
    });
    const entries = agentUsageRows(rows, [
      { ...agent, handle: "idle", archived_at: "2026-12-01T00:00:00Z", model: "explicit" },
      agent,
      { ...agent, handle: "elsewhere", runner_id: "r2" },
    ], [
      { id: "r1", runtimes: { codex: { status: "ok", models: [{ id: "usual", default: true }] } } },
    ]);
    expect(entries.map((entry) => entry.handle)).toEqual(["one", "two", "idle", "elsewhere"]);
    expect(entries[0]?.model).toBe("usual (default)");
    expect(entries[0]?.usage?.sharePercent).toBeCloseTo(5_000 / 9_000 * 100);
    expect(entries[1]?.settings).toBeUndefined();
    expect(entries[1]?.usage).toBe(rows[1]);
    expect(entries[2]).toMatchObject({ model: "explicit", usage: undefined });
    expect(entries[3]?.model).toBe("Default model");
    expect(rows).toHaveLength(2);
  });

  it("assigns distinct swatches to the top 5 named series and folds overflow + unreported shares into Other", () => {
    const chart = buildDailyUsageChart(sampleResponse, {
      breakdown: "model",
      metric: "all",
      selectedSeriesKey: null,
    });

    expect(chart.activeDayCount).toBe(1);
    expect(chart.peakDay?.date).toBe("2026-12-08");
    const dec8 = chart.bars[1]!;
    expect(dec8.segments.map((s) => s.key)).toEqual([
      "model:model-a",
      "model:model-b",
      "model:model-c",
      "model:model-d",
      "model:model-e",
      OTHER_SERIES_KEY,
    ]);
    // Sum of stacked segments equals the exact day total.
    expect(dec8.segments.reduce((acc, s) => acc + s.tokens, 0)).toBe(167_000 + 15_700);
    expect(chart.legend.at(-1)?.label).toBe("Other (2)");
  });

  it("decomposes a single isolated series into token-kind segments and scopes day breakdowns when a day is pinned", () => {
    const isolated = buildDailyUsageChart(sampleResponse, {
      breakdown: "model",
      metric: "all",
      selectedSeriesKey: "model:model-b",
    });

    const dec8 = isolated.bars[1]!;
    expect(dec8.totalTokens).toBe(44_000);
    expect(dec8.segments.map((s) => [s.key, s.tokens])).toEqual([
      ["token:input_new", 25_000],
      ["token:cache_write", 5_000],
      ["token:output", 4_000],
      ["token:cache_read", 10_000],
    ]);

    const scope = buildActiveUsageScope(sampleResponse, {
      breakdown: "model",
      metric: "uncached",
      selectedDate: "2026-12-08",
      selectedSeriesKey: null,
      swatchBySeriesKey: isolated.swatchBySeriesKey,
    });
    // Under `uncached`, model-b (34k) and model-c (33k) outrank model-a (15k, since 50k of model-a's 60k input was cache read)!
    expect(scope.rows[0]?.series.key).toBe("model:model-b");
    expect(scope.rows[1]?.series.key).toBe("model:model-c");
    expect(scope.rows.find((r) => r.series.key === "model:model-a")?.metricTokens).toBe(15_000);
    const sumShares = scope.rows.reduce((acc, row) => acc + row.sharePercent, 0);
    expect(sumShares).toBeCloseTo(100, 6);
    expect(formatSharePercent(0.04)).toBe("<0.1%");
    expect(formatSharePercent(4.26)).toBe("4.3%");
    expect(formatSharePercent(34.6)).toBe("35%");
  });

  it("keeps uncached bar totals equal to stacked segment sums on mixed-reporting multi-model days", () => {
    const knownModel = modelSeries("claude-opus-5-5", makeSummary(1, { input: 100, cacheRead: 80, cacheWrite: 0, output: 0 }));
    const unknownModel = modelSeries("gpt-6.2-astra", makeSummary(1, { input: 100, cacheRead: null, cacheWrite: null, output: 0 }));
    const mixedDayTotal: UsageSummaryDto = {
      runs: 1,
      tokens: {
        input: { value: 200, status: "complete" },
        input_new: { value: 20, status: "partial" },
        cache_read: { value: 80, status: "partial" },
        cache_write: { value: 0, status: "partial" },
        output: { value: 0, status: "complete" },
      },
      cost: { usd: 0.000096, status: "partial" },
    };
    const mixedResponse: WorkspaceUsageResponse = {
      ...sampleResponse,
      total: mixedDayTotal,
      days: [
        {
          date: "2026-12-08",
          total: mixedDayTotal,
          by_model: [
            { key: knownModel.key, summary: knownModel.summary },
            { key: unknownModel.key, summary: unknownModel.summary },
          ],
          by_agent: [],
          by_runtime: [],
          by_computer: [],
        },
      ],
      by_model: [unknownModel, knownModel],
    };

    const uncachedChart = buildDailyUsageChart(mixedResponse, {
      breakdown: "model",
      metric: "uncached",
      selectedSeriesKey: null,
    });
    const bar = uncachedChart.bars[0]!;
    expect(bar.segments.map((s) => [s.key, s.tokens])).toEqual([
      ["model:gpt-6.2-astra", 100],
      ["model:claude-opus-5-5", 20],
    ]);
    expect(bar.totalTokens).toBe(120);
    expect(bar.segments.reduce((acc, s) => acc + s.tokens, 0)).toBe(bar.totalTokens);
  });

  it("tags runtime breakdown legend entries with concrete runtime ids while keeping No runtime distinct", () => {
    const claudeSummary = makeSummary(2, { input: 12_000, cacheRead: 4_000, cacheWrite: 0, output: 1_000 });
    const codexSummary = makeSummary(1, { input: 8_000, cacheRead: 2_000, cacheWrite: null, output: 500 });
    const unknownSummary = makeSummary(1, { input: 4_000, cacheRead: 0, cacheWrite: 0, output: 300 });
    const noRuntimeSummary = makeSummary(1, { input: 1_000, cacheRead: 0, cacheWrite: 0, output: 100 });
    const byRuntime = [
      runtimeSeries("claude", claudeSummary),
      runtimeSeries("codex", codexSummary),
      runtimeSeries("scripted", unknownSummary),
      runtimeSeries(null, noRuntimeSummary),
    ];
    const response: WorkspaceUsageResponse = {
      ...sampleResponse,
      days: [
        {
          date: "2026-12-08",
          total: sampleResponse.total,
          by_model: [],
          by_agent: [],
          by_runtime: byRuntime.map((item) => ({ key: item.key, summary: item.summary })),
          by_computer: [],
        },
      ],
      by_runtime: byRuntime,
    };

    const chart = buildDailyUsageChart(response, {
      breakdown: "runtime",
      metric: "all",
      selectedSeriesKey: null,
    });
    expect(chart.legend.map((entry) => ({ key: entry.key, label: entry.label, runtime: entry.runtime }))).toEqual([
      { key: "runtime:claude", label: "Claude Code", runtime: "claude" },
      { key: "runtime:codex", label: "Codex", runtime: "codex" },
      { key: "runtime:scripted", label: "scripted", runtime: "scripted" },
      { key: "no_runtime", label: "No runtime", runtime: undefined },
    ]);
  });
});

describe("usage summaries and daily comparisons", () => {
  it("distinguishes missing counts, reported zeroes and incomplete totals", () => {
    const unknown = { value: null, status: "unknown" } as const;
    const tokens = { ...EMPTY_SUMMARY.tokens, input: unknown, input_new: unknown, output: unknown };
    expect(metricValue(tokens, "all")).toEqual(unknown);
    expect(metricValue({ ...tokens, input: { value: 20, status: "complete" } }, "all")).toEqual({ value: 20, status: "partial" });
    expect(metricValue(EMPTY_SUMMARY.tokens, "all")).toEqual({ value: 0, status: "complete" });
    expect(tokenPartsForMetric(tokens, "all")[0]?.item).toEqual(unknown);
    expect(metricValue(tokens, "output")).toEqual(unknown);
    expect(trendPoints([5, null, 10])).toBeNull();
    expect(trendPoints([0, 0])).toBeNull();
    expect(trendPoints([5, 0, 10])).toBe("0,16 50,30 100,2");
  });

  it("keeps the token breakdown and selected metric in step when cache reporting varies", () => {
    const tokens = makeTokens({ input: 100, cacheRead: 75, cacheWrite: null, output: 12 });
    const parts = tokenPartsForMetric(tokens, "uncached");
    expect(parts.map(({ key }) => key)).toEqual(["input_new", "cache_write", "output"]);
    expect(parts[0]?.item).toEqual({ value: 25, status: "partial" });
    expect(parts[1]?.item).toEqual({ value: null, status: "unknown" });
    expect(parts.reduce((sum, part) => sum + (part.item.value ?? 0), 0)).toBe(37);
    expect(tokenPartsForMetric(tokens, "output").map(({ item }) => item)).toEqual([tokens.output]);
    const missing = makeTokens({ input: 100, cacheRead: null, output: 12 });
    expect(metricValue(missing, "uncached")).toEqual({ value: 112, status: "partial" });
    expect(metricValue(missing, "all")).toEqual({ value: 112, status: "complete" });
    const overlap = makeTokens({ input: 100, cacheRead: 90, cacheWrite: 20, output: 12 });
    expect(tokenPartsForMetric(overlap, "all")[1]?.item).toEqual({ value: 10, status: "partial" });
  });
});
