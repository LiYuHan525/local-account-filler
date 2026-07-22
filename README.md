# 本地账号填充器

一个可直接加载到 Chrome 的 Manifest V3 扩展。它使用 `chrome.storage.local` 在当前 Chrome 配置中保存网站账号密码或 Token，并在用户明确点击后读取或填充登录输入框。

## 安全边界

- 密码以明文保存在本机扩展存储中，导出的 JSON 也包含明文密码。
- 扩展不使用服务器、同步、加密、第三方依赖、远程代码或远程资源。
- 扩展不会发送网络请求，不会点击登录按钮，也不会提交表单。
- 账号列表不会显示密码，错误信息和日志也不会输出密码。
- 任何能访问当前 Chrome 用户配置或导出文件的人都可能读取这些密码，请只在可信设备上使用并妥善保管导出文件。

## 安装

1. 打开 Chrome，在地址栏输入 `chrome://extensions`。
2. 打开页面右上角的“开发者模式”。
3. 点击“加载已解压的扩展程序”。
4. 选择本项目的 `local-account-filler` 目录。
5. 将“本地账号填充器”固定到工具栏，方便在登录页面使用。

本项目不需要安装依赖，也没有构建步骤。修改文件后，在 `chrome://extensions` 中点击扩展卡片上的“重新加载”即可。

## 使用方法

### 保存和填充当前网站

1. 打开普通的 HTTP 或 HTTPS 登录页面。
2. 点击扩展图标。弹窗会显示页面标题、`location.origin` 和当前网站的账号数量。
3. 点击“添加账号”，选择“账号密码”或“Token”。网站名称和网站页面地址为非必填项；弹窗会尝试读取当前页面标题和地址。页面地址保留路径与 Hash 路由，并自动去除普通查询参数和 Hash 内的查询参数。读取账号结果只会进入表单，不会自动保存。
4. 确认信息后点击“保存”。同一 origin 下相同用户名或相同 Token 不能重复；发生重复时必须确认是否更新现有账号。
5. 在账号卡片上点击“填充”。扩展只填写识别到的字段并触发输入事件，不会提交登录表单。

网站名称、网站页面地址和账号名称都可以留空。账号名称为空时列表显示用户名；网站名称为空时管理页显示“未命名网站”。编辑账号时可以修改网站名称、网站页面地址、origin 和认证信息。页面地址必须与 origin 一致。

### 管理全部账号

点击弹窗底部的“管理全部账号”，可执行以下操作：

- 查看网站总数、账号总数和按 origin 分组的账号列表。
- 按网站名称、origin、账号名称或用户名搜索。
- 添加、编辑、复制、删除账号；复制会直接将账号名称及明文密码或 Token 写入剪贴板。
- 导入、导出 JSON。
- 经插件内弹层两次确认后清空全部账号数据。

## 输入框识别规则

Token 输入框优先识别可见、可编辑且 `name`、`id`、`data-placeholder`、`placeholder` 或 `aria-label` 包含 `token` 的原生输入框，例如 Kubernetes Dashboard 的 `input#token[name="token"]`。Token 填充只会填写该字段，不会提交表单。

普通密码框优先选择可见、可编辑的 `input[autocomplete="current-password"]`，其次选择第一个普通密码框。名称、ID、自动完成属性或提示文字明显表示确认、重复、新密码的输入框会被排除。

用户名输入框按以下顺序识别：

1. `input[autocomplete="username"]`
2. `input[autocomplete="email"]`
3. `input[type="email"]`
4. name 包含 `username`
5. name 包含 `user`
6. name 包含 `account`
7. name 包含 `login`
8. id 包含 `username`
9. id 包含 `user`
10. 可见的 `input[type="text"]`

存在多个候选项时优先选择与密码框同属一个 form 的输入框，再考虑上述选择器优先级和与密码框的距离。disabled、readonly、hidden、不可见、零尺寸或位于隐藏容器中的输入框会被过滤。

填充使用 `HTMLInputElement.prototype.value` 的原生 setter，并触发冒泡的 `input`、`change` 和必要的 focus/blur，适配常见的 React、Vue 等受控输入框。

## 数据格式

`chrome.storage.local` 使用键 `accountData` 保存以下结构：

```json
{
  "accountData": {
    "version": 1,
    "sites": {
      "https://example.com": {
        "name": "示例网站",
        "url": "https://example.com/login",
        "accounts": [
          {
            "authType": "password",
            "name": "账号一",
            "username": "user1@example.com",
            "password": "password1"
          }
        ]
      }
    }
  }
}
```

导入和导出文件只包含内层的 `version`、`sites` 结构，可参考 `examples/accounts.example.json`。每个网站包含可为空的 `name`、`url` 和 `accounts` 数组；旧数据会自动补充空 `url`。页面地址必须是同一 origin 下的 HTTP/HTTPS 地址，且不能包含查询参数。密码账号使用 `origin + username`、Token 账号使用 `origin + token` 唯一定位。

### 导入验证

导入会先完整解析并验证文件，显示网站数和账号数，用户确认后才整体覆盖现有数据。以下情况会拒绝导入，且不会修改原数据：

- JSON 语法错误或 `version` 不等于 1。
- `sites` 不是普通对象，origin 不是规范的 HTTP/HTTPS origin。
- 网站值不是包含 `name`、`url`、`accounts` 的普通对象，页面地址与 origin 不一致或包含查询参数，账号数组为空，或账号字段不正确。
- password 类型的 username 或 password 为空，Token 类型的 token 为空，或同一 origin 下相同认证信息重复。
- 任意位置出现 `__proto__`、`prototype`、`constructor` 等危险键。

### 导出

导出前会提示文件含明文密码。扩展在确认后重新读取最新的 `chrome.storage.local` 数据，以 UTF-8、两个空格缩进下载：

```text
local-accounts-YYYY-MM-DD.json
```

## 权限说明

| 权限 | 用途 |
| --- | --- |
| `storage` | 将账号数据持久化到 `chrome.storage.local` |
| `activeTab` | 用户点击扩展时读取当前标签页标题和 URL，并临时访问当前页面 |
| `scripting` | 按需注入本地 `content.js`，识别、读取和填充输入框 |
| `downloads` | 将最新账号数据保存为本地 JSON 文件 |

扩展不申请 `<all_urls>`、`tabs` 或主机权限，也不包含 service worker。Chrome 内部页面等受保护页面不能注入脚本。

## 手动验收步骤

1. 按“安装”章节加载扩展，确认扩展卡片没有 Manifest 错误。
2. 打开一个 HTTP/HTTPS 登录页面，确认弹窗显示正确标题、origin 和 0 个账号提示。
3. 添加两个不同用户名，关闭并重新打开弹窗，确认两个账号仍存在；重启 Chrome 后再次确认数据保留。
4. 尝试添加相同用户名，确认不会静默覆盖；分别测试确认更新和取消更新。
5. 编辑网站名称、页面地址、账号信息和 origin，确认列表立即刷新；删除账号并确认空网站分组被移除。
6. 在页面填写用户名和密码或 Token，使用“从当前页面读取”，确认表单被填入但数据尚未保存。
7. 清空页面字段后点击“填充”，确认字段值和页面框架状态更新，登录表单没有自动提交。
8. 分别在只有用户名、只有密码、存在确认密码、无登录输入框、只有 `input#token[name="token"]` 的页面测试提示和排除逻辑。
9. 打开管理页，验证统计、分组、搜索和全部 CRUD 操作。
10. 导入 `examples/accounts.example.json`，确认覆盖提示、统计和导入结果；再测试语法错误、错误版本、重复用户名和危险键文件，确认旧数据不变。
11. 新增或修改账号后立即导出，检查文件名、UTF-8 中文、两空格缩进和最新数据。
12. 点击“清空全部”，确认必须连续两次确认才会删除数据。

## 已知限制

- 无法在 `chrome://`、Chrome 网上应用店等浏览器受保护页面注入或填充。
- 只识别当前页面主文档中的原生 `<input>`；跨域 iframe、封闭 Shadow DOM、canvas 或完全自定义输入控件不受支持。
- 极特殊或刻意混淆的登录表单可能需要手动输入；扩展不会要求额外站点权限来绕过页面边界。
- 新密码/确认密码字段会被保守排除，本扩展面向已有账号的登录填充，不用于注册或修改密码流程。
- 对于自签名 HTTPS 的 Kubernetes 页面，需先由用户在 Chrome 中完成证书访问；扩展不会绕过浏览器安全提示。
