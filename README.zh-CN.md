# splash · 水花打卡

[English](README.md)

一个像在纸上盖印章一样有手感的自托管习惯打卡应用。轻点一个习惯，印章就落在卡片上；养成好习惯、戒掉坏习惯，看着连续记录不断增长。

一个可执行文件装下了整个应用——网页界面嵌入其中，SQLite 在进程内运行，除了文件本身不需要安装任何东西。界面为中文；在手机、平板和桌面上都能舒适运行。

[![Release](https://github.com/JerryBian/splash/actions/workflows/release.yml/badge.svg)](https://github.com/JerryBian/splash/actions/workflows/release.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

## 功能亮点

- **好习惯与坏习惯。** 把一个项目设为要养成的好习惯，或者要戒掉的坏习惯（比如熬夜）。「今日」用两个标签页把二者分开。对坏习惯而言，每次打卡记录一次失守；连续记录统计的是你保持清净的天数，失守单独计数，不与成就混在一起。
- **贴合真实生活的频率。** 每天、指定星期几、每周、每月、每 N 天或每 N 小时——既可简单打勾，也可设定量化目标（8 杯水、30 分钟、5 公里）。可以从习惯模板开始，也可以自己调整每一项。
- **是补充说明，不是计时字段。** 每次打卡都可以带一段自由文本备注、心情和凭证照片；项目还能定义自己的备注提示语——比如“什么时候睡的？睡了多久？”——它会成为记录面板里的备注标题，并随每条记录保存。
- **成就。** 针对连续记录、完成的周期、打卡次数、间隔打卡的准时情况和兑现的后续承诺颁发里程碑徽章。
- **置顶与凭证照片。** 把习惯置顶到「今日」顶部，让最重要的少数几项触手可及；给任何一次打卡附上凭证照片，并在记录历史中查看。
- **宽容的历史记录。** 补记忘记的一天、请假一天而不打断连续记录、撤销一条记录。日历能翻看多年的历史，不只是最近几周。
- **一键重置。** 在「我的」→「危险操作」里再次输入管理员密码，即可删除 SQLite 文件重新开始；开启演示数据时，演示数据会被恢复。
- **同日关联。** 要求先满足某个习惯（前置），或承诺完成某个习惯之后再做另一件（后置）——“今天跑了步，就必须按时睡觉。” 关联可以串联，但不可成环；在前置未满足时打卡会记一次顺序违规，而后置承诺未兑现会记一次未兑现承诺。补记缺失的那一天后，两者都会清除。
- **有意义的统计。** 连续记录、完成率与守戒率、盖章日历、趋势、活动热力图、分类分布和排行榜。每周回顾会把最新一周与上一周对比，每个项目的页面还会画出心情轨迹。
- **只属于你。** 整个应用都在单个管理员登录之后。没有匿名访问、没有遥测、没有第三方请求——数据留在本地 SQLite 文件里。
- **有个性的外观。** 十六种墨色、分组图标选择器、浅色／深色／跟随系统主题，以及从手机到大屏自适应的布局。可以直接从浏览器安装为网页应用：manifest 和 service worker 都由二进制文件自带。

## 快速开始

从 [Releases 页面](https://github.com/JerryBian/splash/releases) 下载对应系统的压缩包，解压后运行里面的单个可执行文件：

```bash
./splash -seed          # Linux / macOS（Windows 用 .\splash.exe -seed）
```

打开 <http://localhost:8080> 并登录。`-seed` 会载入少量演示数据，让第一次打开不至于空空如也；不加则从空白开始。

> **默认登录账号为 `admin` / `splash123`。** 在把服务暴露给其他人之前，请设置 `SPLASH_ADMIN_PASSWORD` 和 `SPLASH_AUTH_SECRET`。

Linux/macOS/Windows 常见架构的二进制文件都会发布；完整列表见 Releases 页面。

### Docker

```bash
docker run -d --name splash \
  -p 8080:8080 \
  -v splash-data:/data \
  -e SPLASH_ADMIN_PASSWORD='a-real-password' \
  -e SPLASH_AUTH_SECRET="$(openssl rand -hex 32)" \
  ghcr.io/jerrybian/splash:latest
```

数据库位于 `/data` 卷——替换容器时请保留它。镜像同时提供 `latest` 和一个精确版本号标签（生产环境请固定版本）。另有单独的 `splash-windows` 镜像，供 Windows 容器主机使用。

## 数据保管

- 数据库是单个 SQLite 文件（默认 `data/splash.db`，Docker 中为 `/data`）。服务停止时复制这个文件，就是一份完整的备份。
- **我的 → 数据 → 导出** 会下载一份完整的 JSON 备份；**导入** 可以恢复它。
- 升级只需替换可执行文件——数据库会原地迁移，绝不会被丢弃。

## 配置

所有配置都有可用的默认值。大多数人会碰到的设置：

| 变量                    | 默认值           | 用途                                 |
| ----------------------- | ---------------- | ------------------------------------ |
| `SPLASH_ADMIN_PASSWORD` | `splash123`      | 管理员密码——**请务必修改**            |
| `SPLASH_AUTH_SECRET`    | 开发用密钥        | 会话签名密钥——**请务必修改**          |
| `SPLASH_HTTP_ADDR`      | `:8080`          | 监听地址                             |
| `SPLASH_DB_PATH`        | `data/splash.db` | 数据库文件位置                        |
| `SPLASH_ENV`            | `development`    | 在 HTTPS 之后部署时设为 `production`  |

完整的配置列表（超时、CORS、日志、会话等）见 [docs/CONFIGURATION.md](docs/CONFIGURATION.md) 和 [.env.example](.env.example)。

## 了解更多

- [docs/API.md](docs/API.md) —— `/api/v1` 下的 JSON API。
- [docs/DESIGN.md](docs/DESIGN.md) —— 调度引擎与界面如何协同工作。
- [SECURITY.md](SECURITY.md) —— 安全模型以及如何报告漏洞。
- [AGENTS.md](AGENTS.md) —— 面向贡献者（和 AI 智能体）的架构与不变量。

## 许可证

MIT——见 [LICENSE](LICENSE)。

---

本 README 有中英文两个版本；修改其中一份时，请同步更新另一份。
