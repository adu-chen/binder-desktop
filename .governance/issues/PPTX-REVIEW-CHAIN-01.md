# PPTX 候选包与 Binder 真实裁决存储的集成验证

任务类型 TEST_ONLY，阶段 VALIDATION。接续 W2，覆盖 REQ-ED-028 / F9 的部分后台文件语义。范围为既有 core_chain 集成测试、会话协议和本记录。

测试使用仓库跟踪的《商务汇报》副本，由 W2 编辑第 14 页组合内环形图，再用实际 DE generate_diff、persist_proposal_batch 和 load_payload_for_diff 验证候选。后台接受通过 WS apply_diff 并复查磁盘基线；拒绝使用 discard_diff；关闭连接后在同一数据库上调用桌面启动使用的 sweep_all_workspaces_on_startup。卡片存在性取自 list_pending。仅在测试中拼接以上入口，产品接口与正式验收状态由原设计维护。

| 用例 | 校验内容 |
|---|---|
| 第一轮 5 → 8 | 产生一条 pending，数据库取回的候选字节等于会话导出；待裁决时磁盘仍为基线；后台接受后进入 accepted。 |
| 第二轮 8 → 11 | 读取已接受的文稿建立下一候选；拒绝后文件逐字节等于第一轮保存的包。 |
| 第三轮 8 → 12 | 留下 pending 并关闭数据库连接，重开并执行启动清算。原卡过期且原因是 abnormal_exit，文件仍为第一轮版本，时间轴共一个节点。 |

未验证项包括活动编辑器投影、代理协议调用、同轮多批聚合、接受后尚未保存、真实桌面进程退出与重开。测试为每轮生成完整候选字节以检查现有 DE 的二进制承载能力，生产逐批预览仍需采用增量路径。启动行为涉及 BR-SYS-STATE-005 及 DE 终态约束，设计取舍已回写会话协议。

接线差异：本测试向 WS apply_diff 提供了已读文件的基线；当前 DE 后台 IPC 路由调用 apply_diff_sm 时传入 None。接入产品前须将创建候选时记录的基线带到接受入口，并用“待审期间磁盘文件已变”的用例验证。该保护目前只在本用例直接调用的 WS 层生效。

本轮自检：新增 PPTX 集成用例 1/1 通过，rustfmt 与 git diff --check 通过。对三个实际变更文件执行 test:plan 通过，test:related 选择全量回归并在前端阶段退出：835 项通过，cloud/dev-gateway/web_research.test.mjs 使用 node:test，Vitest 收集时报告无测试套件。单独执行所选 Rust 全量命令后，在允许回环的环境复核，库测试 640 项通过、2 项失败，均为 AG 对 _binderTurn 提示文案的断言。单独执行所选 governance:audit 仍报告四条 XLSX 规则缺生产 owner 和覆盖注释（BR-DE-DATA-004、BR-DOC-DATA-004、BR-ED-DATA-011、BR-WS-DATA-004）。本轮未改动上述模块的实现，整体未进入 READY。
