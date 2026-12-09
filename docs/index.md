# Focus Matrix 文档索引

## 现在怎么用

- [使用指南](usage.md)介绍安装、快捷操作、同步范围和本地数据恢复。
- [更新日志](../CHANGELOG.md)记录各个公开版本交付的功能。
- [离线安装说明](offline-install.txt)介绍离线下载集的校验和安装。

## 开发、验收和发布

- [开发与发布](development.md)是构建、测试和本机安装的操作入口。
- [持续维护](MAINTENANCE.md)说明分支、PR 和 Windows 发布的检查。
- [签名规则](code-signing.md)、[安全报告](../SECURITY.md)和[历次安全审计](security/)记录发布安全要求。
- [发布说明](releases/)按公开版本记录发布内容和验收结果。

## 版本与历史

- [版本历史与恢复](version-history.md)说明可恢复的版本、源码归档和恢复边界。
- [设计稿](superpowers/specs/)和[实施计划](superpowers/plans/)记录当时的方案。带日期的专题报告保留相应版本的实测记录，日常操作以使用指南和开发文档为准。
- [项目约定和实施记录](../AGENTS.md)记录数据保护规则和历次本机更新的验收结果。

## 本地空间维护

- `outputs` 还保存验收报告、发布文件、找回的版本和源码归档。清理时按子目录辨认用途。
- `outputs` 中由 `check-product-navigation.mjs`、`check-capture-planner.mjs`、`check-completed-tasks.mjs` 和 `check-subtasks.mjs` 创建的临时浏览器配置，在对应验收进程退出后可以清理。验收脚本会为下一次执行创建新配置。
- `src-tauri/target/debug/incremental` 是可重建的 Rust 增量编译缓存。`outputs/source-versions`、本机数据备份和现用安装包按项目约定保留。

