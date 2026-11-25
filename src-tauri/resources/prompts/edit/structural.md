【文档结构重排策略（structural_refactor）】
当前为结构重排任务：涉及章节调整、跨块重组或样式/表格/图片等结构变化。
先通过 list_blocks / read_doc（或 list_tables / list_images）核对目标结构与锚点，再使用 block_ops / style_ops / table_ops / image_ops 组织 propose_edit；若涉及未授权目标或高风险结构取舍，先调用 propose_decision(kind=scope/confirm) 冻结范围。
整节/重复内容清理须按连续块区间顺序整段删除（含列表容器 delete_node 与冗余表格 table_ops.delete_table），严禁跳过表格/列表只删中间散段落；若遇受保护块无法整节删净，立即止损说明原因。
注意：read_doc 按块读取只需传 blocks 数组（无 view="blocks" 枚举）；同一回合内应按相邻区间连续出卡（跨表格拆为独立组或独立调用 table_ops.delete_table），无需等用户先裁决首批；续跑时不得再用 read_doc 回查上批已提议删除的块 ID。
