// 从 src/pages/HomePage.tsx 的 HomePage 拆分：音频播放暂停与来源切换处理
export function HandleAudioPlayClickLogic(deps: Record<string, any>, ) {
  const { toast, toggleAudioPlay } = deps;
const r = toggleAudioPlay();
    if (r === "stopped") {
      toast({
        title: "已停止播放音乐",
        description: "请先到 设置 → 音频 取消「停止播放音乐」",
        status: "warning",
        duration: 3000,
        isClosable: true,
      });
      return;
    }
    if (r === "no_music") {
      toast({
        title: "播放失败，没有音乐",
        status: "warning",
        duration: 2500,
        isClosable: true,
      });
      return;
    }
    if (r === "no_video") {
      toast({
        title: "播放失败，没有音乐",
        description: "当前背景不是视频，没有可播放的自带音乐",
        status: "warning",
        duration: 3000,
        isClosable: true,
      });
      return;
    }
    if (r === "error") {
      toast({
        title: "播放失败",
        description: "音频文件可能已损坏或被移除",
        status: "error",
        duration: 3200,
        isClosable: true,
      });
    }
  
}
