import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "path";
import { readFileSync } from "fs";

// 版本号只维护 package.json 一处，构建时注入前端（关于页「当前版本」用）
const pkg = JSON.parse(readFileSync(path.resolve(__dirname, "package.json"), "utf8")) as {
  version?: string;
};

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version ?? "0.0.0"),
  },
  // 相对基址：打包后可直接被 pywebview / file 协议加载
  base: "./",
  plugins: [
    react({
      jsxImportSource: "@emotion/react",
      babel: {
        plugins: ["@emotion/babel-plugin"],
      },
    }),
  ],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  clearScreen: false,
  server: {
    port: 5199,
    host: "127.0.0.1",
    strictPort: true,
    watch: {
      // Windows 上 Vite 的 fs watcher 很脆：只要碰到「正被其他进程占用」的文件
      // 就抛 EBUSY 并让整个 dev server 退出。实测崩过三次，原因分别是：
      //   1) 脚本在 _shots/ 下边写边读的临时文件
      //   2) 编辑器/写工具在 src/ 下生成的 .Xxx.tsx.NNN.tmpdir/xxx.tmp
      //   3) 测试脚本在 workspace/ 下建的目录联接（递归自引用，watch 无限递归）
      // 所以这里把所有「非源码交付物」和「临时产物」全部排除掉。
      ignored: [
        "**/dist/**",
        "**/node_modules/**",
        "**/.verify-build*/**",
        // 验证脚本与备份
        "**/_shots/**",
        "**/_清理备份_*/**",
        // 临时文件 / 临时目录（各种写工具与编辑器的原子写落点）
        "**/*.tmp",
        "**/*.tmpdir/**",
        "**/.*.tmpdir/**",
        "**/__pycache__/**",
        // Agent 的运行时工作区（测试脚本会在这里建目录联接，watch 会递归爆炸）
        "**/workspace/**",
      ],
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    // 阈值从 3000 降回 800：3000 是把警告直接压掉，等于掩盖「单 chunk 1.44 MB」
    // 这个真实性能问题（首屏要一次性下载 1.44 MB JS，慢机器上启动明显变慢）。
    // 800 不是「必须达到」的目标，只是让超标重新可见。
    chunkSizeWarningLimit: 800,
  },
});
