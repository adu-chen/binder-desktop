# 网关限流设计

#### 1. 背景介绍
高并发场景下需要保护核心写接口。

#### 2. 令牌桶实现
```rust
fn allow(tokens: &mut u64) -> bool {
    if *tokens > 0 { *tokens -= 1; true } else { false }
}

#### 3. 结论
待补充。
