# Vibe Learning

**中文** · [English](README.en.md)

想学什么，写一句话。AI 回答你的时候，会一边讲一边把背后的道理画成一张图：有哪几样东西、它们怎么连、背后是哪条规律。看懂了图，你就能自己往下推。

它在你自己的 Mac 上运行，支持用你自己的 **Claude Code** 或 **Antigravity CLI（`agy`）**。

![首页：写一句想学的](docs/images/home.png)

![一步步翻的图：每页出一个变化，讲它的话就画在旁边](docs/images/step.png)

![翻到最后，整张图连起来](docs/images/answer.png)

## 能做什么

- **每个回答一张 AI 自己画的图**。图上写真名字（术语），每个跟一句大白话。讲的是有先后的事，图会一页一页翻：每页出一个变化，讲它的那句话就画在旁边，像老师在白板上边讲边画。
- **哪段没看懂，选中它接着问**。问答挂在旁边的备注里，备注还能展开成一整页，里面再选中再问。
- **记着你一路是怎么问下来的**。左边的目录、顶上的地图，重点的页可以标颜色。
- **复述**：想看看自己是不是真懂了，用自己的话讲一遍。AI 把你讲的画出来，和正确的对比，改掉想错的地方。改好的图可以收进首页的「思维模型」。
- **支持 Claude Code 与 Antigravity，模型与思考强度可见可切**：顶栏直接显示当前使用的模型和思考强度，点开即可切换 Agent、模型和思考强度（Antigravity 自动读取 `agy models` 并按各模型实际支持的强度档位展示），下一次提问立刻生效。
- **按主题关联本地文件夹（只读）**：在首页提问框左下角或学习页顶栏点「关联文件夹」，可通过 macOS 访达直接选择、手动输入路径或一键复用最近文件夹，将本机其他代码仓库或资料目录挂到当前主题下（最多 8 个），AI 严格只读访问、不修改目录内文件，也无需打开全局 `readAnywhere`。
- **中英文一键切换**：点顶栏 `EN` / `中文` 立即切换界面与后续 AI 回答/开题语言（内置英文版 `answer-spec.en.md` 与 `topic-spec.en.md`），不影响历史问答。
- **都在你自己的电脑上**：学习记录存在本机，提问用的是你自己的 Claude Code 或 Antigravity 登录和额度。

## 安装

需要一台 Mac，装好并登录了 [Claude Code](https://claude.com/claude-code)（`claude`）或 [Antigravity CLI](https://antigravity.google/docs/getting-started)（`agy`）之一即可。

**方法一（推荐）**：打开 Claude Code，把这句话发给它：

```
帮我安装 Vibe Learning：https://github.com/Tasihi89/vibe-learning
```

一两分钟就装好。装好后浏览器会自己打开首页，桌面上多一个「Vibe Learning」图标，Claude 会告诉你怎么用。

**方法二**：打开「终端」，粘贴这一行，按回车：

```
curl -fsSL https://raw.githubusercontent.com/Tasihi89/vibe-learning/main/install.sh | bash
```

### 给 Claude 看：帮用户安装时照这个做

1. 在终端运行 `curl -fsSL https://raw.githubusercontent.com/Tasihi89/vibe-learning/main/install.sh | bash`。它会确认装了 Claude Code，把程序放到 `~/.claude/skills/vibe-learning/`（同时是一个 skill，以后用户打 `/vibe-learning` 就能用），没有 18 版以上的 Node 就下载一份只给它用的（放在 `~/.vibe-learning/_node/`），再在「应用程序」里做图标、桌面放快捷方式、打开首页。不需要管理员密码。
2. 中途出错，照报错的话处理。多半是网络：上 GitHub 或 nodejs.org 要开代理的，请用户打开代理再运行一次。
3. 跑完，把最后「装好了」那一段原样转告用户。

## 怎么用

- **打开**：点桌面上的「Vibe Learning」（「应用程序」里也有，可以拖到程序坞），或者在 Claude Code 里打 `/vibe-learning`。
- **学**：在首页写一句想学的东西，按回车。有先后的事，图会分几页，点「下一步」往下翻。
- **追问**：哪一段没看懂，用鼠标选中它，点「问 AI」。
- **复述**：鼠标移到回答上，点右上角的复述图标，用自己的话讲一遍。
- **切换 Agent / 模型 / 思考强度与中英文**：点首页右上角或学习页顶栏的模型胶囊即可切换 Agent、模型与思考强度；点旁边的 `EN` / `中文` 按钮即可切换中英文。
- **结合本机其他项目提问**：在首页提问前点左下角「关联文件夹」，或在学习页顶栏点文件夹图标，通过访达选择或粘贴路径，将需要参考的本地目录以只读方式关联到当前学习主题。

## 要知道的

- **花的是你本机 CLI 的额度**：默认保持 Claude Code（Opus · High，若未装 `claude` 但装了 `agy` 则自动选 Antigravity），也可随时在页面里切换模型与思考强度。
- **学习记录**存在 `~/.vibe-learning/`，只在你的电脑上。
- **AI 能碰什么**：能上网查资料；只读得到每个学习项目自己的文件夹；只能往项目的 `files/` 里存东西；不能运行命令。想让它讲你电脑上的代码、软件，在 Claude Code / Antigravity 里说「让 Vibe Learning 能读我电脑上的文件」（会先跟你说清楚风险）。
- 目前只支持 Mac，支持中文与英文切换。

## 更新和卸载

- **更新**：在 Claude Code 里说「更新 Vibe Learning」，或者再运行一次上面那行安装命令。学习记录不动。
- **卸载**：在 Claude Code 里说「卸载 Vibe Learning」。

## 想用 Codex 或别的 AI

目前已内置 Claude Code（`claude`）和 Antigravity CLI（`agy`），多后端统一收口在 `agents.mjs`。想继续接入 Codex 或别的命令行 AI，把这个仓库交给你的 AI，让它先读 `AGENTS.md` 的「换成别的 AI」，在 `agents.mjs` 里新增一个后端即可。

## 它是怎么运转的

```
浏览器里的页面  ⇄  serve.mjs（本机的小服务，127.0.0.1:4178）  ⇄  claude -p（你自己的 Claude Code）
                         │
                  ~/.vibe-learning/<项目>/：问答、资料
```

页面把问题和这一页的来龙去脉发给本机的小服务，小服务调用你电脑上的 Claude Code，回答边写边传回页面，页面边收边画。回答的格式和画图的规矩在 `answer-spec.md`，设计为什么是现在这样在 `docs/design.md`，改它之前先读 `AGENTS.md`。

## 协议

[MIT](LICENSE)。页面用到的开源库（marked、DOMPurify、KaTeX）和它们的协议见 [`vendor/`](vendor/README.md)。
