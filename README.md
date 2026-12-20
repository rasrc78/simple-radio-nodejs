# simple-radio-nodejs

使用 Node.js 编写的简单网络电台服务器，支持ICY协议。

<font color="gray">\* 本项目仅供学习，请勿在生产环境使用。如果有需要，[Icecast](https://icecast.org)是更成熟的同类项目。</font>

## 环境要求

- Node.js v24 + pnpm
- ffmpeg + ffprobe
- A linux distribution (optianal)

## 快速开始

1. 复制一份 .env.example 到 .env，按需修改；
2. 安装依赖的 npm 包；
3. 使用`pnpm scan`扫描音乐库并创建数据库；
4. Start!

```sh
# 克隆仓库
git clone https://github.com/rasrc78/simple-radio-nodejs.git
cd simple-radio-nodejs
# 安装依赖
pnpm i
# 扫描音乐库
pnpm scan <音乐库地址> <数据库输出位置> [音乐文件后缀]
# 启动
pnpm start
```

## 性能

需要关注的性指标是内存占用，下表是典型情况：

| 进程    | 占用                  |
| ------- | --------------------- |
| node    | 130MB                 |
| ffmpeg  | 基础50MB + 每进程20MB |
| ffprobe | -                     |

单个服务器中，会启动一个`node`进程，和大约三个`ffmpeg`进程，共计240MB左右，建议最少分配512MB。
