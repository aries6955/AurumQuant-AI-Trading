# ADR 0002:沿用现有技术栈与目录边界

- 状态:已接受
- 日期:本轮架构核对时

## 决定

老项目,栈不动:

- 前端:React 19 + TypeScript + Tailwind CSS 4 + Vite 8(`src/`,`src/components/`)。
- 网关:Node + Express + vite middleware(`server.ts`),TypeScript,只做反代与 Gemini 桥。
- 引擎:Python 3 标准库(asyncio、`http.server`、`sqlite3`、`urllib`、`ssl`),`backend/` 下六个模块,**不引入第二套后端**,不引入 FastAPI/aiohttp/ccxt。
- 数据:SQLite 单文件,单人单机足够;**不引入 PostgreSQL、Redis、ORM**。
- 部署:一个 Node 进程 + 一个 Python 子进程,生产由 systemd 托管、nginx 反代;**不上容器、不上 K8s**。

## 目录职责

| 目录 | 职责 | 不做什么 |
|---|---|---|
| `src/` | 浏览器端应用与类型契约(`types.ts`) | 不直接访问 SQLite,不调交易所 |
| `src/components/` | 视图层,只消费 `SnapshotData` | 不发业务判断,不写死业务数值 |
| `backend/` | Python 引擎:HTTP 路由、交易循环、WS、LLM、数据库 | 不渲染页面,不服务静态资源 |
| `docs/` | 规格、越界清单、ADR、部署手册 | 不放代码 |

`src/` 与 `backend/` 之间只经 `/api/*` 的 JSON 与 SSE 通信;两边本来就互不 import,不需要再加边界规则。

## 接口类型

- 前后端契约的唯一来源是 `src/types.ts` 的 `SnapshotData` 及各实体接口,`tsc --noEmit` 负责让前端侧契约错误变成编译错误。
- Python 侧对同一契约只做运行时校验(schema 与 `_read_json_body` 的输入约束),不为它引入类型检查器——老项目不新装 Lint,也不为通过检查搬动业务代码。

## 后果

- 只能在 Python 可用、Node 可用的机器上跑;WS 与签名逻辑由自己维护,交易所协议变更需手工跟进。
- SQLite 单写入连接 + 锁,并发上限就是 `gateway_max_concurrency`;真要横向扩展需重开架构决策。
- 已删除 `package.json` 里未被任何代码引用的 `esbuild` devDependency:它把根依赖锁在 0.25,与 Vite 8 的 `^0.27 || ^0.28` peer 要求冲突,导致 `npm install` 直接失败。
