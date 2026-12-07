---
description: "Pisces 侧栏品牌与空白首页的俯视 ASCII 潟湖。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-brand-official

[English](README.md) | 中文

## 概述

Pisces 的 Web 和桌面空白首页展示冷灰蓝色的锤头鲨、棕色条纹虎鲨和深灰色鲨鱼。装饰画布位于会话控件下方，不产生模型请求。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

产品的 Web 和桌面 profile 默认加载本插件。本地和官方构建 profile 均显示 Pisces 侧栏标记与字标。

### 选择 profile

画面跟随空白首页的生命周期。进入会话后卸载场景。

### 首页反馈

首页打开时即显示水面，三种动物沿各自路线按独立节奏游动。系统偏好减少动态效果时显示静帧。标签页隐藏或画布离开可视区域时暂停刷新。

脊椎约束、身体轮廓和鱼鳍采样改编自 [ascii-sharks](https://github.com/stackedlol/ascii-sharks)，包内附有其 [MIT 许可证](LICENSE.ascii-sharks)。尾部摆动产生的零星字符随时间消散，四周露出海盐白的渐变底色。

### 替换品牌

自有身份的部署不组合本包，而是组合另一个占据侧栏 slot 和 `conversation.hero.frame` 层——以及本包留给回退的首屏标志 slot——的包。占据 slot 是唯一的组合路径；品牌图形身份不可配置。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

每条鲨鱼由 20 个关节跟随头部转向，脊椎上的行波越接近尾部摆幅越大。渲染器每秒最多 30 帧，在方形网格上采样当下的身体轮廓，逐格叠加半透明底色与居中字符。浏览器入口见 [src/client/index.ts](src/client/index.ts)。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

当品牌面不够用时阅读以下页面。它们从本包占据的 slot 进入渲染这些 slot 的外壳。

- [ui-sidebar](../ui-sidebar/README.zh.md)——声明 `sidebar.brand.mark` 与 `sidebar.brand.name` 并渲染其回退。
- [ui-conversation](../ui-conversation/README.zh.md)——在首屏声明 `conversation.hero.brand.mark`，以及本包占用的 `conversation.hero.frame` 层。
- [Web 客户端架构](../../../docs/subsystems/web-client.zh.md)——浏览器插件行如何加载并注册 slot。

-----

<a id="model-experience"></a>
## 模型体验

无，因为本包只贡献浏览器呈现；这里没有任何内容进入模型请求。

#### KV Cache 影响

无；本包既不组装也不发送提供方请求。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>


这些限制界定了品牌呈现的供给方式。它们是当前包约束，不是品牌设计对比或任务积压。

- **只有一组填充**——替代呈现属于占据相同 slot 的另一个 Cordis 包。
- **装饰绘制需要 Canvas 2D**，画布不可用时仍可操作工作台。
- **浏览器标题独立**——`DSH_CLIENT_TITLE` 在构建时选择标题文本，而非通过 UI slot。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

无。

</details>
