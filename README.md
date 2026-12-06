# YouTube Recommendation History

保存 YouTube **首页推荐**的快照，随时回溯。刷新、误点、手滑关掉标签页之后，
还能找回刚才那批想看的视频。

## 装

```bash
npm install
npm run build      # → dist/youtube-recommendation-history.user.js
```

把 `dist/youtube-recommendation-history.user.js` 拖进 Tampermonkey，或打开它点安装。

## 用

打开 YouTube 首页，右上角会出现一条细长的控制条：

- **Live** — 回到真实推荐流（其实你一直没离开过，快照只是一个覆盖层）
- **时间点** — 点任意一个，回溯到那一刻的推荐
- **相机图标** — 手动存一份当前推荐
- **齿轮** — 每个信息流保留几份、保留几天、每个快照抓多少张卡

键盘：`←` `→` 在快照之间切换，`Esc` 关闭。


## 开发

```bash
npm test           # 单元测试（夹具是从真实页面抓的标记）
npm run typecheck
npm run dev        # 监听构建
node tools/e2e.mjs # 用真实 Chrome 打真实 YouTube 页做端到端验证
```

`tools/e2e.mjs` 会注入构建产物并在真站上检查 12 项，包括
「关掉覆盖层之后 YouTube 自己的卡片数量没变」——这是 1.x 出问题的根因，
现在是一条会被自动发现的断言。

## 结构

```
src/
  types.ts              数据模型
  core/
    video.ts            视频 id、URL 归一化、相似度
    snapshot.ts         「这次该不该存」的决策 —— 核心逻辑
    store.ts            IndexedDB、设置、1.x 数据迁移
  content/
    extract.ts          所有 YouTube DOM 知识只在这一个文件
    surface.ts          路由 → 信息流标识
  ui/
    bar.ts              顶部控制条
    overlay.ts          快照覆盖层
    card.ts             卡片
    settingsPanel.ts    设置
    tokens.ts           从真实页面量取设计令牌
    styles.ts           样式（全部由令牌驱动）
  app.ts                控制器：抽取 → 决策 → 存储 → 渲染
```

## License

MIT
