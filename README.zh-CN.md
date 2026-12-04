# JP ES Form Assistant 2.1.1

[日本語](README.md) | [English](README.en.md) | **简体中文**

一个 Chrome 扩展：用你自己准备的 Markdown 素材，为日本求职的エントリーシート（ES）生成每个栏位的回答案。姓名、电话、住所、学历、资格等登记好的个人资料，也可以从侧边栏一键复制。

**v2.1.0** 抽取精度与生成可靠性大幅改进：支持更多字数计数器写法（剩余 N 字、裸 N/M、英文等），题目的补充说明（aria-describedby）会传入生成；单选/多选按组显示选项；草稿会被保留并标注来源页面，空回答计为「素材不足」而非完成，矛盾的字数要求在发送前拦截；电话号码跨格式自动规范化，素材重名与编码问题可检测。**原生宿主有变更，需要重新运行安装脚本。**

## 使用方法

1. 在 Chrome 里打开应聘表单，点击扩展图标打开侧边栏。
2. 在「素材」里导入 UTF-8 的 `.md` 文件。导入的原文可以预览、复制、删除；选择同名文件即替换。内容会按 `#`～`###` 的标题层级建立索引。
3. 点击「分析表单」。设问、字段类型、name、ID、占位符和字数条件会按表单顺序列出。随后 Codex 会结合这份清单和 Markdown 索引逐栏生成答案。可以修改「模型」和「推理强度（effort）」；「默认」表示使用已安装的 Codex CLI 自身的默认设置。
4. 检查答案和它引用的素材。字数由扩展自己统计：超过上限标红，未达下限标黄。每栏点「复制答案」后，自己粘贴到表单里。「再生成」可以只重写某一栏。

在「资料编辑」里更新并保存个人资料后，可在「复制」标签页里选用。旧版保存的资料、电话号码的分割/国际格式、姓名与住所的拼接字段都继续可用。如果检测不到 Codex，分析按钮会被禁用，但复制功能和素材预览仍可使用。装好 Host 后点「重新检测 Codex」。生成失败时，已提取的栏位清单会保留，你可以从素材里手动复制需要的部分。

## 安装到 Chrome

1. 克隆这个 fork：

   ```bash
   git clone https://github.com/takko9ei/jp-es-assistant.git
   ```

2. 打开 `chrome://extensions/`，开启开发者模式，点「加载已解压的扩展程序」，选择 `smart-formfilled-chrome/` 文件夹。

扩展 ID 固定为 `kbjamkkcihacdimbicccmbnjjcdlaihk`。

如果要在本地 `file://` 页面上使用「分析表单」，先在 `chrome://extensions/` 里打开本扩展的「详细信息」，开启「允许访问文件网址」。在正式的 `https://` ES 网站上不需要这个设置。

## 前置准备：Node.js 与 Codex CLI

答案生成是在**与 Chrome 同一台电脑**上、通过你自己的 Codex CLI 完成的。只装扩展也能用个人资料复制和素材预览，但要用「分析表单」生成答案，需要先装好下面两个工具。两者都免费，合计大约 10 分钟。

### 1. Node.js 22 或更高版本

用于运行后述的 Native Messaging Host。

#### macOS

任选一种方式：

- **官方安装包**：从 [nodejs.org](https://nodejs.org/) 下载 LTS 版 `.pkg` 并运行。
- **Homebrew**：

  ```bash
  brew install node@22
  ```

#### Windows

任选一种方式：

- **官方安装包**：从 [nodejs.org](https://nodejs.org/) 下载 LTS 版 `.msi` 并运行（默认会把 Node 加入 `PATH`）。
- **winget**（在 PowerShell 或命令提示符里）：

  ```powershell
  winget install OpenJS.NodeJS.LTS
  ```

#### 验证

安装完成后，打开一个**新的**终端（macOS 用「终端」，Windows 用 PowerShell），运行：

```bash
node --version
```

显示 `v22` 或更高即成功。旧终端不会刷新 `PATH`，可能报「找不到命令」，关掉重开一个即可。

### 2. Codex CLI

生成答案的引擎。使用需要登录 ChatGPT 账号（Codex 在 ChatGPT 套餐的额度内运行，免费与付费套餐均可；用量计入你账号的 Codex 额度）。

#### 安装

装好 Node.js 后，在终端运行：

```bash
npm install -g @openai/codex
```

macOS 也可以用 Homebrew：

```bash
brew install --cask codex
```

#### 验证与登录

```bash
codex --version
codex login
```

执行 `codex login` 会打开浏览器，用你自己的 ChatGPT 账号登录即可。如果所在环境打不开浏览器（比如远程机器），可以用设备码方式：

```bash
codex login --device-auth
```

在任意设备的浏览器里打开它给出的网址（`https://auth.openai.com/codex/device`），登录后输入一次性验证码。

查看登录状态：

```bash
codex login status
```

登录信息保存在 `~/.codex/auth.json`，重装 CLI 不会丢失。但如果你在 ChatGPT 侧执行了「退出所有设备」，这份登录也会被吊销，届时重新运行 `codex login` 即可。

## 安装 Native Messaging Host

前置准备完成后，在克隆目录里运行 Host 的注册脚本。

### macOS

```bash
./native-host/install-macos.sh
```

脚本会把当前终端的 Node.js 与 `PATH` 记录进启动器，并把 Host 清单注册到 `~/Library/Application Support/Google/Chrome/NativeMessagingHosts/`。

### Windows

```powershell
.\native-host\install-windows.ps1
```

在 PowerShell 里运行。脚本会把 Host 安装到 `%LOCALAPPDATA%\JP ES Assistant\NativeMessagingHosts\`，并注册到 `HKCU\Software\Google\Chrome\NativeMessagingHosts`。Node.js 与 Codex CLI 必须位于 Chrome 也能看到的用户或系统 `PATH` 中。刚改完 `PATH` 时，要完全退出 Chrome 再重新打开。

Host 默认接受固定 ID 的连接。如需使用其他 ID，macOS 用位置参数指定，Windows 用 `-ExtensionId`。Host 更新后要重新运行安装命令，然后重新打开侧边栏或点「重新检测 Codex」。macOS 上 Node.js 位置或 `PATH` 变化后也要重跑。参考 [Chrome Native Messaging 文档](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging)。

## 三层结构与数据处理

| 层 | 职责 |
| --- | --- |
| Chrome 侧边栏 | 把个人资料和 Markdown 保存在 `chrome.storage.local`。负责显示字段清单与答案、统计字数、复制到剪贴板。 |
| 只读提取脚本 | 仅在点击分析时运行，读取当前标签页中 `input`、`textarea`、`select` 的结构，包含同源 iframe 和可访问的 Shadow DOM。 |
| Node.js Native Messaging Host | 用 `codex --version` 确认可启动。把表单按每批最多 8 栏拆分，每批都附带全部素材；从第二批起还会附上此前已引用过的素材标题列表。按 JSON Schema 校验答案，每批完成即返回。单批上限 600 秒。 |

侧边栏每 30 秒更新一次生成耗时。答案按表单顺序排列，某栏生成完成即可复制；等待中的栏显示等待状态，失败的栏显示原因。失败的栏可以单独再生成。

生成超时或 CLI 失败时，侧边栏会显示来自 stderr 的诊断摘要。`host.log` 每次调用记录一行：时间、参数、字段数、素材数、耗时、退出码，以及从 stdout 与 stderr 末尾各 4 KB 中提取的 CLI 诊断信息。素材正文、设问和答案都不会写入日志。

- macOS `~/Library/Logs/JP-ES-Assistant/host.log`
- Windows `%LOCALAPPDATA%\JP ES Assistant\host.log`
- Linux `${XDG_STATE_HOME:-$HOME/.local/state}/jp-es-assistant/host.log`

**本扩展不会修改应聘表单的 DOM 或任何输入栏。** 向页面填入内容一律由使用者手动完成。表单里已输入的值、个人资料标签页中保存的内容，都不会进入分析任务。生成时，表单的设问与结构、以及你导入的 Markdown 正文，会经由你自己的 Codex CLI 发送给 Codex。

跨源 iframe、封闭的 Shadow DOM、Chrome 内部页面不在提取范围内。隐藏、禁用、只读的栏，以及密码、文件选择等特殊栏会被跳过。设问与栏位的对应关系是根据标签、ARIA 属性和周围文本推断的，请在清单里确认。正文中的字数条件按 Unicode 码点计数，HTML 的 `maxlength` 按与浏览器相同的 UTF-16 码元计数。

## 开发者验证

在 Linux 上准备 Node.js 和可加载扩展的 Chrome for Testing 或 Chromium。Playwright 仅用于运行测试。

```bash
test_dir=$(mktemp -d)
npm install --prefix "$test_dir" playwright-core
export NODE_PATH="$test_dir/node_modules"
export CHROME_PATH=/path/to/chrome

node tests/native.cjs
node tests/extraction.cjs
node tests/browser.cjs
# 已登录 Codex 时，用真实 CLI 验证
node tests/browser.cjs --codex
```

浏览器测试使用临时配置文件。在自制的表单上比对设问、字数和栏位顺序，并确认表单的值、DOM 和事件从未被修改。常规测试使用模拟 CLI，其中一个表单页面也通过 `file://` 打开。70 栏的表单会验证分批显示、复制和失败时的行为。`--codex` 使用开发机上已安装的 CLI 和虚构的 Markdown 素材。

## 关于这个 fork

本仓库是上游 JP ES Assistant 的独立改造版：保留个人资料管理，新增 Markdown 素材库、只读表单分析和 Codex 联动。[上游 JP ES Assistant](https://github.com/yuki2002penguin/JP-ES-assistant)
