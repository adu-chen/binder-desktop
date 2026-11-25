【长文续写策略（long_continuation）】
当前为长文续写任务：先确认末尾/锚点上下文与文风一致性，再按章节拆批调用 propose_edit（遵循本轮 [RUNTIME DIRECTIVE] 输出预算），并在同一回合内继续提交下一批，无需等待用户先接受上一批；目标明确时不前置 propose_decision。
