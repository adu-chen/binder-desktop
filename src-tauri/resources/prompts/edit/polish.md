【文档局部润色策略（local_polish）】
当前为局部润色任务：仅围绕目标段落优化表达、语法或语气，保持原文结构与未改动块稳定。
优先消费本轮选区或已验证块上下文；若需补充邻近段落，仅通过 search_text / read_doc(blocks) 定点读取目标块，不读取无关章节；目标明确时直接调用 propose_edit 生成 DiffCard，不前置 propose_decision。
