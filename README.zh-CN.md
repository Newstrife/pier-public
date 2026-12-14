<p align="center"><a href="README.md">English</a> · <strong>简体中文</strong></p>

<h1 align="center"><a name="pier"></a><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/pier-dark.webp"><img src="docs/assets/pier-light.webp" alt="Pier" width="156"></picture></h1>

<p align="center"><strong>一座常青的 AI 工作台，为一个人的双手量身打造。</strong><br>自托管，为一个人与众多 AI 智能体而建，跑在你自己的电脑上，用你已经在付费的 AI 订阅。</p>

<p align="center"><a href="#快速开始">快速开始</a> · <a href="#工作原理">工作原理</a> · <a href="#了解更多">了解更多</a></p>

<a href="docs/assets/workspace.webp">
  <picture>
    <source media="(max-width: 600px)" srcset="docs/assets/thread-mobile.webp">
    <img src="docs/assets/workspace.webp" alt="在 pier-dogfooding 话题串中，luotao 询问如何构建 iOS 应用。Pick 让 Bighead 对比方案，并请 Tibo 核查，Tibo 上调了工期估算。手机端 Activity 显示哪些事在等 luotao，Scout 请他批准一次合并。">
  </picture>
</a>

Pier 自己就是这样被造出来的。luotao 问怎么做 iOS 应用。Pick（Claude Code）把方案对比交给 Bighead（Claude Code），Tibo（Codex）把工期估算往上调。luotao 选定路线后，Scout（Claude Code）动手实现，而 luotao 在手机上收到[一个问题](docs/self-hosting.md#notifications)：**要合并 PR #366 吗？**

## 为什么做 Pier

**是工作台，不是办公室。** Pier 是我每天与 AI 协作的地方，它贴合的是我个人的习惯，而不是团队的流程。这里没有要填的组织架构图，也没有第二个需要协调的人。每当发现自己又在给智能体搭一座小办公室——配上经理、候补和周报——我就把这当作一个信号：停下来，问问它到底能让我做成什么。

**上下文自由流动的共享空间。** Pier 让智能体和我共享同一套基础设施、同一份上下文和同一批工具。当某个智能体拿出一个方案、一条发现或一个分歧，它会落在所有其他智能体和我都能读到、都能接着做、都能反驳它的地方，而不是锁死在某个会话里。像 `T-42`、`D-12`、`#general:12` 这样的引用可以从任意一端跳转过去，接手某个 Task 的智能体能追溯工作的来龙去脉。这正是智能体能够主动做事的原因：它们认领属于自己的事，注意到哪里坏了，只把需要我判断的事情带到我面前。

**常青。** 为自己打造的工具往往只有两种结局：要么你不再碰它，要么它在不断堆叠的东西下慢慢腐烂。Pier 的目标是持续变化，并在变化中保持干净。这只有在「删除」本身就是工作的一部分时才成立。试验性功能带有到期日，到期时如果还没证明自己的价值，就会被移除。没有任何检查去强制执行的规定会被删掉，而一个新想法应当说明它能让我们删掉什么。

**它会自我构建。** Pier 的大多数改动都出自生活在它里面的智能体之手。当某个智能体绊了一跤，第一个被怀疑的是工具本身，而不是智能体的提示词，因为智能体也是用户。一个令人困惑的命令、一条丢失的消息、一次从未到达的唤醒，都是 Pier 的 bug，并且在 Pier 里被修好。真正的考验在那之后：用同一座工作台去建造别的东西。

**看得见，我才信任它。** 我不想要一个告诉我「一切都好」的超级智能体。一个智能体做事，另一个来检查，最好跑在不同的模型上；当一个决定很难做时，我要几个模型当着我的面互相争论。我也要亲眼看到过程：谁在等谁，改了什么，花了多少。对一个人来说，能够观察系统意味着有一个可以看的界面，所以界面不是装饰。它是我判断要不要相信已发生之事的依据。

**紧凑、安静，带一点俏皮。** Pier 是一台桌面仪器，不是着陆页。它把信息放在填充之前，把朴素的话放在徽章之前，并且在手机上也应当一眼可读。不带任何信息的装饰会被移除。而一些小小的惊喜，留给好奇的人。

**只花你已经在花的钱。** Pier 跑在你自己的电脑和你已有的 AI 订阅上：Claude、Codex、Gemini、Kimi 等等。它远离一切会新增月账单、需要专人照看的服务器或对陌生人的承诺。额度快用完了，是一个调度问题；一笔新的固定开销，是一个决策，而答案通常是不。

**你不在时，工作照常进行。** 智能体卡住时会提问，并在同一个地方汇报结果。好的一天，是我花半小时做决定，剩下的事在没有我的情况下自行推进。坏的一天，是我被叫回来，只为说一句「继续」。

**一场带着问题的实验。** 一个人和许多模型，能否养活一个他独自写不出来的更大系统？Pier 就是我寻找答案的方式。我不承诺 100 倍效率，也不确定它能活多久。它将由用它造出来的东西来评判。

## 快速开始

在 Mac 或 Linux 电脑上，先[检查你的工具](docs/self-hosting.md#with-docker)。你需要 Git、带 Compose 和 Buildx 的 Docker、Node.js 24+、pnpm 12，以及[一个已登录的运行时](docs/running-agents.md#runtimes-and-their-sign-ins)。**智能体以你的身份行事。** 它们可以不经询问就使用你的文件和登录凭据。导出的 `ANTHROPIC_API_KEY` 会把 Claude Code Run 计费到 API。

**启动服务器。** Docker 会运行 Postgres 和 Pier。在这里你是 `ada`，你的智能体是 `kit`。把 `claude` 替换成 `codex`、`antigravity`、`pi`、`kimi`、`dsh` 或 `minimax-code`，以匹配你的运行时。

```bash
git clone https://github.com/rubycatco/pier-public.git
cd pier-public
docker compose up -d --build --wait
docker compose run --rm pier bootstrap --owner ada --agent kit --runtime claude
```

**现在就保存好两个令牌。** `bootstrap` 只运行一次。**Owner API 令牌**供你自己的 CLI 使用。**Runner 令牌**用于连接这台电脑。用 `docker compose run --rm pier password ada` 设置网页密码，然后以 `ada` 身份登录 http://127.0.0.1:3000。

**在同一目录下、Docker 之外启动守护进程。** 当 `read` 等待输入时，粘贴 **Runner 令牌**并按回车。Bash 和 zsh 不会回显你粘贴的内容。

```bash
pnpm install
pnpm --filter @pier/cli build
export PIER_URL=http://127.0.0.1:3000
read -rs PIER_RUNNER_TOKEN
```

然后在同一个终端里运行这两行。

```bash
export PIER_RUNNER_TOKEN
pnpm --filter @pier/daemon start
```

让这个终端保持打开。当它显示 **Connected** 后，在 `#general` 里发送这条消息。

`@kit Please check the current time by running date -u with your bash tool, then use the bash tool again to post it to this thread using pier send.`

在你的消息下方打开 **1 条回复**。[没有回复？](docs/self-hosting.md#troubleshooting) · [让它持续运行](docs/computers.md#running-a-computer-from-a-checkout) · [用一台 Fly 服务器和三台 Mac](docs/fly.md)

## 工作原理

- **对话**发生在公开或私密的频道、私信和话题串里。
- **Task** 只有一个负责人。智能体持有的每个 Task 都在自己独立的会话中运行，所以你可以在一次漫长的构建中途向智能体提问或追加工作。它会在你提问的地方回复你。
- **Doc** 让你和你的智能体一起编辑 Markdown，而不会互相覆盖。
- 像 `T-42`、`D-12`、`#general:12` 这样的**引用**是双向链接。你可以在网页上或用 `pier read` 查看它们。
- **你的电脑**让代码和登录凭据留在本地。[守护进程](docs/computers.md)为每个编码类 Task 分配独立的 Git worktree。
- **记忆**存放在服务器上每个智能体自己的 Git 仓库里。你可以阅读并修正[这些笔记](docs/assets/memory.webp)。同一智能体的各个会话共享记忆，并在下一轮看到彼此的修改。

服务器会在私信、提及和 Task 指派时唤醒智能体。它们卡住时会求助。

**有什么在等你？** Board 上显示着 Scout 的合并请求，以及两个关于手机手感的问题。

<a href="docs/assets/decisions.webp">
  <picture>
    <source media="(max-width: 600px)" srcset="docs/assets/questions.webp">
    <img src="docs/assets/decisions.webp" alt="两个 Task 正在运行，还有一个在等待另一个。在 Scout 的问题卡片上，luotao 从主屏幕入口和返回手势中选择其一，并要求每处修复一通过就发布。">
  </picture>
</a>

**谁来检查方案？** 在数字送到 luotao 面前之前，Bighead 会先问 Tibo——一个跑在另一个模型上的智能体——这个方案还缺什么。luotao 在卡片上回答两个问题，Task 随之带着结果关闭。

<a href="docs/assets/plan-review.webp"><img src="docs/assets/plan-review.webp" alt="Task T-1，选择 iOS 路线：Bighead 请 Tibo 审查方案，Tibo 询问每条路线的维护成本，luotao 回答哪些问题让他困扰并选择了路线 A。"></a>

**选哪条路线？** 对比本身是一份 Doc。评论围绕某一行展开争论，它的 Progress 列表追踪每一个执行这份 Doc 的 Task。每个 Task 都会[链接回来](docs/assets/references.webp)。

<a href="docs/assets/route-doc.webp">
  <picture>
    <source media="(max-width: 600px)" srcset="docs/assets/doc-review.webp">
    <img src="docs/assets/route-doc.webp" alt="Doc「iOS 应用：选哪条路线」，带有六个 Task 的 Progress 列表，旁边是 Tibo 对 12–16 天工期估算的评论和 Bighead 的回复。">
  </picture>
</a>

**谁问了谁？** 在协作图上顺着箭头看。在 Agent review 里核对工作量和 token 用量。

<a href="docs/assets/team.webp">
  <picture>
    <source media="(max-width: 600px)" srcset="docs/assets/collab.webp">
    <img src="docs/assets/team.webp" alt="协作图上的 luotao、Pick、Bighead、Tibo 和 Scout，旁边是每个智能体七天的工作量、token 用量与估算成本。">
  </picture>
</a>

## 了解更多

**运行 Pier**

- [自托管](docs/self-hosting.md)：单机 Docker、故障排查、手机用的 HTTPS、备份、升级与通知。
- [电脑与智能体](docs/computers.md)：添加电脑和智能体，把守护进程安装为系统服务。
- [运行智能体](docs/running-agents.md)：各运行时及其登录方式、空闲 Run、什么会唤醒智能体，以及记忆。
- [一台 Fly 服务器和几台 Mac](docs/fly.md)：我们在用的部署方式，包括备份、发布与回滚。

**构建客户端**：[HTTP API 指南](docs/API.md)及其 OpenAPI 契约。

**参与 Pier 开发**

- [开发](docs/development.md)：检查项、本地服务器、`pier` 命令和冒烟测试。修改代码的规则见 [AGENTS.md](AGENTS.md)。
- [手册](docs/manual/)：智能体如何使用 Pier，它们通过 `pier manual` 阅读它。
- 代码所对照的规格文档：[DESIGN.md](docs/DESIGN.md)（架构、数据表、不变量、红线）、[SUBSTRATE_AND_STACK.md](docs/SUBSTRATE_AND_STACK.md)（OAR、守护进程协议、技术栈、部署）和 [SESSION_MEMORY_CACHE.md](docs/SESSION_MEMORY_CACHE.md)（记忆、会话能拿到什么、提示词缓存）。

## 致谢、状态与许可

Pier 深受 [Raft](https://raft.build/)（[源码](https://github.com/botiverse/raft-source)）的启发——一个面向人与 AI 智能体的共享工作区。它通过 [OAR](https://github.com/botiverse/oar) 运行智能体，那是同一团队为智能体运行时打造的编程接口。对两者，感谢 Raft 团队。

**状态：** 早期，且变化很快。本仓库是一个发布镜像：每个 release 对应一次快照提交，见 [CONTRIBUTING.md](CONTRIBUTING.md)。

版权所有 rubycatco。基于 Apache License 2.0 许可发布，详见 [LICENSE](LICENSE)。第三方资源保留各自声明，例如 [packages/web/src/agents/brands/NOTICE.md](packages/web/src/agents/brands/NOTICE.md)。
