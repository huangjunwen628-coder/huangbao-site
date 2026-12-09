# 黄俊文 · AIGC 影像作品集（huangbao）

星夜深空展厅风格的个人作品集站点，纯静态、无后端依赖。

## 结构

```
index.html      站点主页（样式与交互内联）
data.js         全部内容数据：meta / works / films / proc
assets/
  covers/       作品封面
  gallery/      资产库图片（角色 / 场景 / 道具）
  stills/       过程图
  video/        站内视频（H.264 / AAC，720p）
vercel.json     缓存与资源头配置
```

## 内容更新流程

1. 本地用「内容管理」编辑器改内容，改动写入 `data.js`
2. 运行 `python scripts\build_web.py` 重新构建到 `web\`（自动改写资源路径、替换视频文件名）
3. `git add -A && git commit -m "更新内容" && git push`
4. Vercel 检测到提交后自动重新部署，约 30 秒线上生效

## 视频规格

站内视频统一为 H.264 (libx264) + AAC 128k、竖版 720×1280 / 横版 1280×720、`+faststart`，
确保 Chrome / Safari / 微信内置浏览器都能直接播放。原始高质量素材保存在本地备份库，不进入仓库。