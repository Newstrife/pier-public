import { describe, expect, it } from "vitest";

import { listedAnswers, listedAnswersRefusal } from "./listedAnswers.ts";

describe("a question that lists the answers to pick from (T-697)", () => {
  // Questions agents asked the owner from 2026-12-06 to 12-14 with the answers in their text, cut to what shows it.
  it.each([
    "侧栏里的 DM 选哪一种收法？截图和说明在 T-693:5。回 A、B 或 C（也可以说要改哪里），我照它细做。",
    "请在 A / B / C 里挑一个合成后的版式；回答 A、B 或 C 就行，有想改的直接写。",
    "A1 关系怎么归一，请 owner 选一个，回 a、b、c 或 d：a 做三件小的（我推荐）；b 只共用解析。",
    "请回复 1、2 或 3 选下一项 Doc 协作改进，我会按你的选择继续做。",
    "magpie 自动切账号：选 R0（先不做）还是 R1（mini 上装 magpie 试一周）？",
    "#1672 item 1: should the promotion gate now block a leftover position? Pick A, B or C (details in T-307).",
    "以下三项候选已过评审，请回复要做的编号（建议先选 1、3）：",
    "请回要做的编号（D1/D2/E1/E2；D3 默认不做），最好划掉至少一项。",
    "请勾选要做的项（A1/A2/A3/B1/B2），回编号即可",
    "请在 T-677:7 的两版里挑一版：回 'A'（卡片）或 'B'（不加框），也可以直接写要改的地方",
    "网页搜索入口另开 Task 单独做、本 Task 只做服务端+CLI，可以吗？回『另开』或『一起做』",
    "请合并 PR #4471；合并后回复「merged」，或回复「merge it」由我来合",
    "May I merge PR #4467? Answer 'merge' and I merge it, or merge it yourself and answer 'merged'.",
    "要继续做 Pi 运行时方案时回「继续」；不做了回「取消」",
    "收到测试告警了吗？请回复「已收到」「已配置但未收到」或「还没配置」。",
    "Reply yes/no.",
    "选 1/2/3 里的一个。",
    "选哪种？\nA（推荐）：只列有未读的 DM。\nB：DM 缩成一块头像格。",
  ])("finds the answers in %j", (text) => {
    expect(listedAnswers(text)).toBeDefined();
  });

  it("says where it found them", () => {
    expect(listedAnswers("侧栏里的 DM 选哪一种收法？回 A、B 或 C（也可以说要改哪里）")).toBe("回 A、B 或 C（也可以说要改哪里）");
    expect(listedAnswers("回『另开』或『一起做』")).toBe('"另开" / "一起做"');
  });

  it.each([
    "请把定稿发到工单后回复工单号",
    "合并后回 'merged'",
    "请合并 PR #81 (https://example.test/pull/81); Answer 'merged' once it is in",
    "合并后回「merged」，我再更新「变更日志」。",
    "请发两台机器的日志。\nA：缺启动日志\nB：缺退出日志",
    "请回复 1/3 那天的工单号",
    "改回 1/3：owner 在 T-406:11 说现在可以改回",
    "Please confirm the verdicts I proposed: answer 'as proposed' (or list the ids to change).",
    "请配好 Sentry 令牌，回复「已配」加组织 slug 和项目 slug。",
    "请看 D-45 第 8 节，定留谁、并谁；直接回你的决定。",
    "Which machine has Xcode installed? Reply with its name or the Xcode path.",
    "",
  ])("leaves the open question %j alone", (text) => {
    expect(listedAnswers(text)).toBeUndefined();
  });

  it("tells the agent how to ask with buttons", () => {
    const refusal = listedAnswersRefusal("T-693", "回 A、B 或 C");
    expect(refusal).toContain('"回 A、B 或 C"');
    expect(refusal).toContain('pier task block T-693 --on answer --reason "Which layout for the DM list? Sketches in T-693:5." --option "A: list unread DMs only"');
    expect(refusal).toContain("--question");
  });
});
