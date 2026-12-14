import { Component, ErrorInfo, ReactNode } from "react";
import { Box, Text, Button, VStack, Code } from "@chakra-ui/react";
import { hasNative } from "@/lib/native-bridge";

interface Props {
  children: ReactNode;
  /** 出错时的降级区域名称，仅用于提示文案 */
  area?: string;
}

interface State {
  error: Error | null;
  /**
   * 重试计数，作为 children 外层容器的 key。
   *
   * ⚠️ 为什么需要它：React 的 error boundary 捕获后，`setState({error:null})`
   * 只是让本组件重新渲染同一批 children —— 子组件实例和引发错误的那份数据
   * 都还在，于是会**立刻二次抛出**，界面在「错误提示 ↔ 闪一下」之间抖动，
   * 用户点几次都一样。必须换 key 强制重挂载子树才有真正重试的效果。
   */
  retryKey: number;
}

/**
 * 全局错误边界：单个页面/组件崩溃时兜住，不让整个应用白屏。
 *
 * ⚠️ 注意文案：本项目**是有后端的**（main.py + pywebview.api），
 * 所以这里不能说「纯 UI 演示版」。早期文案是那么写的，结果真实桌面端
 * 某一页崩掉时，用户被告知「这是演示版」，反而掩盖了真正的 bug。
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, retryKey: 0 };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`[ErrorBoundary${this.props.area ? `:${this.props.area}` : ""}]`, error, info.componentStack);
  }

  private reset = () => {
    // 换 key 才会真正重新挂载子树；只清 error 会立刻重复抛出
    this.setState((s) => ({ error: null, retryKey: s.retryKey + 1 }));
  };

  render() {
    const { error, retryKey } = this.state;
    if (!error) {
      // key 变化 → 子树重建，这才是真正的「重试」
      return <div key={retryKey} style={{ display: "contents" }}>{this.props.children}</div>;
    }

    return (
      <Box p={6} borderRadius="2xl" borderWidth="1px" borderColor="whiteAlpha.300" bg="whiteAlpha.100">
        <VStack align="start" spacing={3}>
          <Text fontSize="md" fontWeight="bold">
            该区域渲染出错{this.props.area ? `（${this.props.area}）` : ""}
          </Text>
          <Text fontSize="sm" opacity={0.75}>
            {hasNative()
              ? "这个区域在渲染时出错了（已记录到控制台），其它页面仍可正常使用。可点击下方按钮重试；若反复出错，请重启程序。"
              : "当前是浏览器预览环境，没有桌面后端，因此部分数据读不到。可点击下方按钮重试，或切换到其它页面。"}
          </Text>
          <Code fontSize="xs" p={2} borderRadius="md" maxW="100%" overflowX="auto" whiteSpace="pre-wrap">
            {error.message}
          </Code>
          <Button
            size="sm"
            onClick={this.reset}
            variant="outline"
            borderColor="var(--z-accent-border)"
            color="var(--z-accent)"
          >
            重试
          </Button>
        </VStack>
      </Box>
    );
  }
}
