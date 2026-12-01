# HelloSecretary · 个人事务秘书

HelloSecretary 是基于 HelloAgents 的单机个人事务助手：在对话中查资料、安排任务、记录用时，并通过操作卡确认或撤销修改。前端复用了个人项目 Secretary Agent 的组件与主题。

![任务首页](evidence/SA任务首页.png)
![记忆页示例](evidence/记忆页示例.png)
![手机任务页](evidence/SA手机任务.png)

## 运行

需要 Windows、Python 3.13、Node.js 22 和 npm。在项目目录打开 PowerShell：

```powershell
powershell -ExecutionPolicy Bypass -File .\start.ps1 -Demo
```

首次启动会安装 Python 依赖并构建前端，打开 http://127.0.0.1:8765/ 。在工作台打开「设置 → 模型连接」，填写自己的 OpenAI API Key，保存后即可聊天。演示数据使用独立的 `.local/demo`。去掉 `-Demo` 可使用个人数据库。关闭终端或按 Ctrl+C 停止服务。真实模型、向量和联网搜索会使用 OpenAI API 并产生费用，演示模式也需要有效 Key 和模型权限。

Windows 保存的 Key 使用当前用户的 DPAPI 加密，路径为 `%LOCALAPPDATA%\HelloSecretary\openai.key`，迁移到其他 Windows 用户后需要重新填写。也可手动设置环境变量：

```powershell
$env:HELLOSECRETARY_OPENAI_API_KEY = '填写自己的 Key'
powershell -ExecutionPolicy Bypass -File .\start.ps1 -Demo
```

若设置中已保存 Key，它优先于环境变量；删除已保存的 Key 后才会使用环境变量。也可复制 `.env.example` 为 `.env` 并填写 Key；不要公开 `.env` 或个人 Key。应用默认模型为 `gpt-6.1-terra`，代码还支持 `gpt-6.1-sol`；实际可用性取决于 API 账户权限，可通过 `HELLOSECRETARY_MODEL` 指定。向量使用 `text-embedding-3-small`。

## 使用示例

在「记忆」中的资料库导入 `examples/结课通知.md`，然后让助手查原文并规划任务；检查操作卡后确认。也可以告诉助手记录一段用时，再查询汇总。记忆页展示长期记忆、认识与偏好及临时和历史记忆；资料库与个人记忆分开。桌面及手机页面均连接同一台电脑上的本地服务。

在「设置 → 调用记录」选择一次调用，可查看完整输入、模型返回和工具参数。聊天中的确认、撤销与执行结果跟随对应回复。应用可能把当前问题、所选历史、资料片段及工具结果发送至模型服务以完成请求；本机数据、记忆和执行记录并不等于每次都会完整发送给模型。长对话会选择近期历史并结合摘要和检索，不能保证每条历史均进入每次请求。请仅导入愿意用于模型处理的资料。

## 项目结构

- `hs/`：助手、工具、记忆、资料检索、存储与服务。
- `web/`：React 界面及构建配置。
- `main.py`、`main.ipynb`：命令行入口和课程演示。
- `tests/`、`evaluation.py`：测试及评估入口。
- `examples/`：公开示例资料。

## 作者

GitHub：@ruienOvO

感谢 Datawhale 和 Hello-Agents 社区。
