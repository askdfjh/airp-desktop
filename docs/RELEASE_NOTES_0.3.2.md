## 灵叙 Narra v0.3.2

### 新增

- **自绘右键菜单**：桌面端在光标处弹出气泡菜单，移动端改为底部 sheet；触屏 500 ms 长按触发，滑动 10 px 取消
- **原生菜单全部接管**：右键 / 长按一律不再出现网页菜单；输入框与文本域改为「剪切 / 复制 / 粘贴 / 全选」
- **新应用图标**：青瓷徽章，Windows（ico / Square / Store）、iOS、Android mipmap 全套替换

### 改进

- 书架、会话列表改为行式排版，去掉卡片套卡片
- 聊天输入区收成一张卡，加号菜单改为「图标 + 两行说明」
- 消息菜单贴着「⋯」按钮左边缘展开，说明文字移到动作名下方
- 连接页与设置各页收口，去掉残留多层卡片；高级设置顶部收为标题栏与标签栏
- 四个一级页面进场动画统一为同一条曲线

### 修复

- 侧栏首项被标题栏遮挡、设置层被压成 0 高、侧栏无法离开设置
- 书架重复标题与错位
- 最近会话点击静默失效
- 自由聊天正文与用户消息未按 Markdown 渲染
- 开场白长度硬校验导致角色卡整批作废，改为透传解析错误并加幂等

### 底层

- `webdav_request` 增加 http / https 协议白名单，拒绝其它协议
- `db.ts` 移除对 UI store 的反向依赖，改为 `initDb({ onMigrationError })` 注入
- 15 条 exhaustive-deps 告警清零

### 安装包

| 平台 | 文件 | 说明 |
|---|---|---|
| Windows x64 | `Narra_0.3.2_x64-setup.exe` | NSIS 安装包，6.7 MB |
| Windows x64 | `Narra_0.3.2_x64_zh-CN.msi` | MSI 安装包，8.9 MB |
| Android arm64 | `Narra_0.3.2_android-arm64-release.apk` | 正式签名，25.3 MB |

镜像下载：https://pan.quark.cn/s/b80fc187b0eb

### SHA-256

```
D0AF417DB351E8A9794ECDBCB562931974BB961B9F923239BECF7D224FB0F1CA  Narra_0.3.2_x64-setup.exe
AAFB3901CF9600EA4BF7212D70CFD96A74EED873F12DD11ADDDF073EFCE6D1515  Narra_0.3.2_x64_zh-CN.msi
81800E5D806B7764A86522FA4C349A4E9B7B40C49EBC71E2D016B8F86F1D385A  Narra_0.3.2_android-arm64-release.apk
```

### 升级提示

- Windows：直接覆盖安装，数据保留
- Android：本包为**正式签名**，此前装过正式签名版本的可直接覆盖升级；若手机上装的是 debug 包（签名不同），需先卸载再装，卸载会清数据，请先在应用内导出备份
