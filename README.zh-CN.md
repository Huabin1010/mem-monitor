<div align="center">

<img src="docs/banner-zh.png" alt="内存监控 — 常驻桌角的 Linux 内存压力监控" width="100%" />

<h1>内存监控 · Memory Monitor</h1>

<p><strong>悬浮球里，看清 Linux 桌面的内存压力。</strong><br />
实时占用、PSI 压力与占用最高的应用，一次点击展开完整面板。</p>

<p>
  <a href="https://github.com/Huabin1010/mem-monitor/releases/latest"><img src="https://img.shields.io/github/v/release/Huabin1010/mem-monitor?color=6366f1&amp;label=release" alt="最新版本" /></a>
  <img src="https://img.shields.io/github/license/Huabin1010/mem-monitor?color=blue" alt="MIT 许可证" />
  <img src="https://img.shields.io/badge/platform-Linux-0ea5e9.svg" alt="平台：Linux" />
  <img src="https://img.shields.io/badge/Electron-44-47848f.svg" alt="基于 Electron" />
  <img src="https://img.shields.io/badge/i18n-EN%20%7C%20%E7%AE%80%E4%B8%AD%20%7C%20%E7%B9%81%E4%B8%AD-8b5cf6.svg" alt="支持简体中文、繁體中文和 English" />
</p>

<p><a href="README.md">English</a> · 简体中文</p>

</div>

## 为什么选择 Memory Monitor？

- **看压力，而不只是百分比。** 读取 Linux PSI（`/proc/pressure/memory`），区分「缓存占满但系统很轻松」和「系统真的开始吃紧」，悬浮球相应显示绿 / 橙 / 红。
- **清理缓存，不关应用。** 快速清理直接回收当前用户会话的文件缓存，无需密码；深度清理通过 polkit 授权丢弃全系统页缓存。两者都只丢弃可再生成的缓存，不会关闭或结束任何应用。
- **不需要 root、守护进程或额外仪表盘。** 后台读取 `/proc`，以当前用户安装，没有需要启用的服务，也没有启动前必须完成的配置。
- **直接告诉你谁在占内存。** 按应用聚合所有子进程，一个开了 34 个渲染进程的浏览器只显示一行。
- **和桌面风格一致。** 支持浅色、深色与跟随系统；在「跟随系统」模式下，桌面切换配色时面板会实时变色，无需重启。
- **有新版本会告诉你。** 每天检查一次 GitHub Releases，发现新版本时显示带下载入口的提示；不会静默安装，自动检查也可以随时关闭。
- **认识你常用的应用。** 读取 `.desktop` 里的真实图标，并为 TypeScript、Next.js、Dart、Electron、GNOME、WebKit、Docker、containerd、systemd、Deno、Bun、Node.js、Python、PostgreSQL、Redis、Cursor、微信、Android、NVIDIA、Snapcraft、Wayland、[Vinext](https://vinext.dev) 以及基于 QEMU 的 Android 模拟器内置品牌图标；前缀与别名匹配还会覆盖各类辅助进程、远程工具和脚本启动的服务。
- **跟随你的语言。** 内置简体中文、繁體中文与 English，默认跟随系统语言。

## 截图

窗口始终置顶，下次启动会回到上次的位置：

![内存监控运行在 Linux 桌面](docs/desktop-zh.png)

<table>
  <tr>
    <td align="center" width="25%"><b>收起状态</b></td>
    <td align="center" width="37%"><b>清理释放</b></td>
    <td align="center" width="37%"><b>系统功能</b></td>
  </tr>
  <tr>
    <td align="center" valign="top"><img src="docs/preview-pill.png" alt="收起后的内存悬浮球" width="150" /></td>
    <td align="center" valign="top"><img src="docs/preview-clean.png" alt="清理释放页签与内存占用 TOP" width="270" /></td>
    <td align="center" valign="top"><img src="docs/preview-system.png" alt="系统功能页签、PSI 压力与趋势图" width="270" /></td>
  </tr>
  <tr>
    <td align="center" colspan="3"><b>深色模式</b><br />
      <img src="docs/preview-dark.png" alt="深色模式下的内存监控面板" width="270" /></td>
  </tr>
</table>

## 功能

![内存监控面板功能图解](docs/features-zh.png)

- **悬浮球**：常驻置顶，显示内存占用百分比与压力等级，颜色随压力变化（绿 / 橙 / 红）；可拖动到任意位置并记住位置
- **详情面板**
  - `清理释放`：可回收缓存大小、内存占用 TOP 列表。列表会填满面板剩余高度，并在列表内滚动查看更多；按应用聚合所有子进程 RSS，并显示应用真实图标。没有桌面图标的进程会使用内置品牌图标（TypeScript、Next.js、Dart、Electron、GNOME、WebKit、Docker、containerd、systemd、Deno、Bun、Node.js、Python、PostgreSQL、Redis、Cursor、微信、Android、NVIDIA、Snapcraft、Wayland、Vinext 与 QEMU 模拟器等）
  - `系统功能`：CPU 温度、已用内存、占用率、内存压力（PSI）、60 秒内存 / 缓存曲线、可用内存 / Swap / 缓存明细
- **交互**：点击悬浮球展开；拖动悬浮球或面板标题栏移动窗口；点击外部或按 `Esc` 收起；`Ctrl+Shift+M` 全局切换；托盘菜单也能打开 / 收起面板；在所有虚拟桌面 / 工作区保持可见；仅作为托盘常驻应用，不占用左侧 Dock / 任务栏
- **悬浮球尺寸**：默认比原始尺寸大 20%，可在「系统功能」里切换「小 / 中 / 大」，或按住 `Ctrl` 在悬浮球上滚动滚轮微调，尺寸保存在配置文件的 `pillScale`
- **多语言**：首次运行跟随系统语言，可在「系统功能 → 语言」中切换
- **浅色 / 深色 / 跟随系统**：默认跟随桌面配色，系统切换主题时实时更新；可在「系统功能 → 主题」中固定为浅色或深色，保存在配置文件的 `theme`
- **更新检查**：每天检查一次 GitHub 上的新版本，发现更新时在面板顶部显示下载入口；不会静默下载或安装，点击后打开 Release 页面。可在「系统功能 → 自动检查更新」中关闭（配置项 `checkUpdates`），面板或托盘菜单中的手动检查始终可用
- **过渡动画**：展开 / 收起时窗口逐帧平滑缩放；展开时内容在窗口接近成型时淡入上浮，收起时先淡出再缩回悬浮球，避免中途文字被挤压变形
- **托盘菜单**：打开 / 收起面板、检查更新、退出
- **安全的缓存回收**：点击「清理」会弹出确认层，提供两级选择
  - `快速清理`：写入当前会话的 cgroup v2 `memory.reclaim`，无需密码；按 64 MiB 分块，一旦发现匿名内存开始被换出就立即停止
  - `深度清理`：通过一个小型 polkit 授权助手写入 `drop_caches=1`，只清全系统页缓存；只有在检测到授权代理时才可用

  两级清理都只处理页缓存：不会关闭、重启或结束任何应用，并有 30 秒冷却防止连续点击

## 环境要求

- Linux（X11，或带 XWayland 的 Wayland 桌面）
- Node.js 18+ 与 npm
- GNOME 需要 AppIndicator 扩展才能显示托盘图标（Ubuntu 默认启用）；即使托盘不可用，悬浮球与快捷键仍可正常使用

> 在 GNOME/Wayland 下，Wayland 合成器会忽略窗口的绝对定位。请始终通过 `npm start` / `bin/mem-monitor`（或安装后的启动器）启动，它会设置 `ELECTRON_OZONE_PLATFORM_HINT=x11`，保证悬浮球固定在右上角。

> 在限制非特权 user namespace 的发行版（Ubuntu 23.10+）上，npm 无法创建 root 所有的 SUID sandbox 辅助程序。启动脚本会自动检测并添加 `--no-sandbox`；界面只加载本地文件，不加载远程内容。

## 安装

### 使用 deb 安装包（Debian / Ubuntu 推荐）

从 [最新 Release](https://github.com/Huabin1010/mem-monitor/releases/latest) 下载 `mem-monitor_<version>_amd64.deb`，然后：

```bash
sudo apt install ./mem-monitor_*_amd64.deb
```

`apt` 会自动补齐依赖；也可以先 `sudo dpkg -i ./mem-monitor_*_amd64.deb`，再用 `sudo apt -f install` 修复依赖。安装位置为 `/opt/mem-monitor`，同时提供 `/usr/bin/mem-monitor` 命令、桌面入口和图标。配置仍保存在 `~/.config/Memory Monitor/config.json`，`sudo apt remove mem-monitor` 卸载后不会被删除。

想自行打包可执行 `npm run release:deb`，产物位于 `dist/`。

### 使用 Release 压缩包

从 [最新 Release](https://github.com/Huabin1010/mem-monitor/releases/latest) 下载 `mem-monitor-<version>.tar.gz`，然后：

```bash
tar -xzf mem-monitor-*.tar.gz
cd mem-monitor-*/
./install.sh
```

安装脚本会把程序复制到 `~/.local/share/mem-monitor`，安装依赖，创建 `~/.local/bin/mem-monitor` 命令和桌面入口。无需 root 权限；可通过 `PREFIX=/your/prefix ./install.sh` 安装到其他位置。

### 从源码运行

```bash
git clone https://github.com/Huabin1010/mem-monitor.git
cd mem-monitor
npm install
npm start
```

## 使用

| 操作 | 方式 |
| --- | --- |
| 展开 / 收起 | 点击悬浮球，或按 `Ctrl+Shift+M` |
| 移动组件 | 拖动悬浮球或面板标题栏 |
| 回收缓存 | 「清理释放」→「清理」→「快速清理」/「深度清理」 |
| 调整悬浮球大小 | 「系统功能」→「悬浮球大小」，或按住 `Ctrl` 在悬浮球上滚动 |
| 切换主题 | 「系统功能」→「主题」→「跟随系统」/「浅色」/「深色」 |
| 检查更新 | 「系统功能」→「立即检查」，或托盘菜单 |
| 重置位置 | 面板底栏「重置位置」 |
| 开机自启 | 打开「开机自启」，或执行 `npm run autostart:enable` |
| 退出 | 右键托盘图标 →「退出内存监控」 |

开机自启会写入 `~/.config/autostart/mem-monitor.desktop`。位置保存在 `anchorRight` / `anchorTop`，默认在右上角。

## 配置

配置文件位于：

```
${XDG_CONFIG_HOME:-~/.config}/Memory Monitor/config.json
```

```jsonc
{
  "autoCollapse": true,
  "alertEnabled": true,
  "refreshSeconds": 1,
  "pillScale": 1.2,
  "anchorRight": 3030,
  "anchorTop": 1160,
  "language": "auto",
  "theme": "auto",
  "checkUpdates": true
}
```

## 多语言

首次运行跟随桌面语言，遇到不支持的语言时回退到英文。

| 语言 | 代码 |
| --- | --- |
| English | `en-US` |
| 简体中文 | `zh-CN` |
| 繁體中文 | `zh-TW` |

可在「系统功能 → 语言」中切换，也可以直接把 `language` 设为 `auto`、`en-US`、`zh-CN` 或 `zh-TW`。`auto` 会把 `zh-HK` / `zh-TW` 归为繁体，其余非 `zh` / `en` 语言回退英文。

新增语言：在 [`src/locales.js`](src/locales.js) 中复制一份字典，并在 [`src/renderer/index.html`](src/renderer/index.html) 的语言下拉框中加入对应语言代码。

## 主题与更新

`theme` 可设为 `auto`（默认）、`light` 或 `dark`。`auto` 跟随桌面配色，系统切换主题时会实时更新，白天浅色、晚上深色都不需要重启应用。

更新检查通过 GitHub Releases 公共接口读取 `Huabin1010/mem-monitor` 的最新版本。发现新版本时，面板顶部会显示提示：如果是 deb 安装版，「安装更新」按钮会下载安装包、用 Release 元数据里的 SHA-256 校验完整性、请求管理员授权并通过 `dpkg` 完成安装，随后按钮变为「重启应用」；其他安装方式仍是「下载」按钮，点击打开 Release 页面。检查会在启动后执行一次，之后每天一次；把 `checkUpdates` 设为 `false` 可关闭自动检查，面板中的「立即检查」和托盘菜单仍可手动检查。

## 数据来源

| 指标 | 来源 |
| --- | --- |
| 内存总量 / 可用 / 缓存 / Swap | `/proc/meminfo` |
| 内存压力（PSI 10s / 60s） | `/proc/pressure/memory` |
| CPU 温度 | `/sys/class/hwmon/*/temp*_input`，回退 `/sys/class/thermal/thermal_zone*/temp` |
| 应用内存占用 | 遍历 `/proc/<pid>/status` 的 `VmRSS`，按进程名 / 可执行程序聚合 |
| 应用图标 | 解析 `/usr/share/applications` 等目录下的 `.desktop`（Exec / StartupWMClass / Icon），再按当前 GTK 图标主题查找 PNG / SVG |

说明：

- 「已用内存」= `MemTotal - MemAvailable`，与 GNOME 系统监视器口径一致，不含可回收缓存
- TOP 列表的合计可以超过物理内存：多个进程共享的页会被各自统计，该列表用于相对排名，不是精确用量
- 压力等级：低（默认）/ 中（占用 ≥ 80%、PSI full ≥ 0.5 或 PSI some ≥ 10）/ 高（占用 ≥ 92%、PSI full ≥ 5 或 PSI some ≥ 40）
- 找不到对应桌面图标的进程（如脚本型服务）会回退为名称首字母头像；TypeScript、Next.js、Dart、Electron、GNOME、WebKit、Docker、containerd、systemd、Deno、Bun、Node.js、Python、PostgreSQL、Redis、Cursor、微信、Android、NVIDIA、Snapcraft、Wayland、Vinext 以及所有 `qemu-system-*` / `qemu-kvm` 进程使用内置品牌图标，因此 Android 模拟器即使可执行文件名与桌面图标名不一致也能显示 QEMU 图标。前缀匹配会把 GNOME 组件（`gnome-shell`、`gsd-*`、`gvfs*`、`mutter` 等）、WebKit 子进程、Python / Node 脚本、NVIDIA 工具、Snap 守护进程和 Android 工具归到同一图标；`next-server (v1`、`dart:analysis_s` 这类带版本号或被截断的进程名会先归一化再匹配

## 目录结构

```
mem-monitor/
├── bin/mem-monitor               # 启动包装脚本（注入 XWayland 环境变量）
├── bin/reclaim-cache             # 仅 root 运行的 drop_caches 助手
├── install.sh                    # Release 压缩包使用的当前用户安装脚本
├── src/
│   ├── main.js                   # 窗口定位、托盘、IPC、开机自启
│   ├── metrics.js                # /proc 指标采集与进程聚合
│   ├── reclaim.js                # cgroup 回收、Swap 守卫与 polkit 调用
│   ├── icons.js                  # .desktop / 图标主题解析与图标缓存
│   ├── locales.js                # en-US / zh-CN / zh-TW 文案字典
│   ├── updates.js                # GitHub Release 查询与版本比较
│   ├── preload.js                # contextBridge 安全桥
│   └── renderer/                 # 悬浮球 + 面板 UI（原生 HTML/CSS/JS）
├── scripts/
│   ├── build-deb.sh              # 生成 deb 安装包到 dist/
│   ├── generate-icon.js          # 无依赖生成托盘/应用 PNG 图标
│   └── generate-docs-images.js   # README 横幅与功能图解
├── docs/                         # 截图与展示图
└── assets/                       # 生成好的图标
```

## 已知限制

- 仅支持 Linux
- 位置与拖动范围当前限制在主显示器的工作区内，多显示器场景暂不支持拖到其他屏幕
- Wayland 桌面依赖 XWayland；纯 Wayland 且无 XWayland 的环境无法强制窗口位置
- 为规避部分 NVIDIA/Mesa 驱动导致的 GPU 进程崩溃，应用关闭了硬件加速，2D 界面使用软件渲染
- 托盘图标在 GNOME 上需要 AppIndicator 扩展（Ubuntu 默认启用）
- 深度清理需要系统里存在正在运行的 polkit 授权代理（GNOME Shell 与 KDE 自带）；没有代理时该选项会禁用
- 正在被读写的页面可能被内核保留，因此实际释放量与面板显示的可回收缓存可能相差较大

## 后续计划

- 应用级操作：查看进程详情、结束占用异常的进程（带二次确认）
- 趋势历史落盘与高占用通知

## 参与贡献

欢迎提交 Issue 和 Pull Request。请保持提交信息为英文，并在提交前运行：

```bash
node --check src/main.js
node --check src/metrics.js
node --check src/reclaim.js
node --check src/locales.js
node --check src/updates.js
node --check src/preload.js
node --check src/renderer/app.js
```

截图可用以下命令重新生成（不会影响正在运行的实例）：

```bash
MEM_MONITOR_MODE=collapsed MEM_MONITOR_SNAPSHOT=/tmp/pill.png MEM_MONITOR_SNAPSHOT_EXIT=1 ./bin/mem-monitor
MEM_MONITOR_SNAPSHOT=/tmp/panel.png MEM_MONITOR_SNAPSHOT_EXIT=1 ./bin/mem-monitor
MEM_MONITOR_TAB=system MEM_MONITOR_SNAPSHOT=/tmp/system.png MEM_MONITOR_SNAPSHOT_EXIT=1 ./bin/mem-monitor
MEM_MONITOR_SNAPSHOT_CLEAN=1 MEM_MONITOR_SNAPSHOT=/tmp/reclaim.png MEM_MONITOR_SNAPSHOT_EXIT=1 ./bin/mem-monitor
```

README 横幅与功能图解由应用截图自动排版生成：

```bash
npm run docs:images   # 需要 Chrome 或 Chromium，也可用 CHROME=/path/to/chrome 指定
```

## 许可证

[MIT](LICENSE) © 2026 Huabin1010
