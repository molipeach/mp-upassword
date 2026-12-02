// 发行包构建后闸口检查（方案 002 第 7 章 B1 的机械化）：
// 「构建 → 检查」在 package.json 中串联绑定，任何代码改动后的重建都必须过本闸口，
// 防止未验证的产物被提审；任一断言失败以非零码退出
const fs = require('fs')
const path = require('path')

const distDir = path.join(__dirname, '..', 'dist')
const failures = []

const check = (name, ok, detail) => {
  const suffix = ok ? '' : '：' + (detail || '不满足')
  console.log((ok ? '✓ ' : '✗ ') + name + suffix)
  if (!ok) failures.push(name + suffix)
}

// dist 必须存在，否则后续断言无从谈起
if (!fs.existsSync(distDir)) {
  console.error('dist 目录不存在，请先执行构建（npm run build）')
  process.exit(1)
}

// 递归收集发行包全部文件
const walk = (dir) => {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name)
    return entry.isDirectory() ? walk(full) : [full]
  })
}
const files = walk(distDir)

// 无原生二进制与调试残留（审核 2.1 / 2.2：.node 等不可核对二进制会被拒绝）
const binaryExts = ['.exe', '.dll', '.so', '.dylib', '.node', '.map']
const binaries = files.filter(f => binaryExts.includes(path.extname(f).toLowerCase()))
check('无原生二进制与 .map 残留', binaries.length === 0, binaries.join(', '))

// 无 bcrypt 产物（必须整改 1：二进制已随源码目录移除，产物不应再有残余）
const bcryptResidue = files.filter(f => f.toLowerCase().includes('bcrypt'))
check('发行包无 bcrypt 产物', bcryptResidue.length === 0, bcryptResidue.join(', '))

// preload 明文可读（审核 2.1：preload 不得打包/压缩/混淆——压缩产物特征是行数极少且单行超长）
const preloadPath = path.join(distDir, 'preload.js')
if (fs.existsSync(preloadPath)) {
  const preload = fs.readFileSync(preloadPath, 'utf8')
  const lines = preload.split('\n')
  const maxLineLength = Math.max(...lines.map(l => l.length))
  check('preload.js 无 bcrypt 引用', !/bcrypt/i.test(preload))
  check('preload.js 保持明文可读（未压缩）', lines.length >= 50 && maxLineLength <= 500,
    '行数 ' + lines.length + '、最大行长 ' + maxLineLength + '（阈值：≥50 行且 ≤500 字符）')
} else {
  check('preload.js 存在', false, '未找到 ' + preloadPath)
}

// plugin.json：无 development 调试字段（热更新入口只允许出现在 serve 产物）、版本与工程一致、logo 文件在包内
const pluginJsonPath = path.join(distDir, 'plugin.json')
const pkgJsonPath = path.join(__dirname, '..', 'package.json')
if (fs.existsSync(pluginJsonPath)) {
  const pluginJson = JSON.parse(fs.readFileSync(pluginJsonPath, 'utf8'))
  const pkgJson = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8'))
  check('plugin.json 无 development 调试字段', !('development' in pluginJson))
  check('版本号与 package.json 一致', pluginJson.version === pkgJson.version,
    pluginJson.version + ' vs ' + pkgJson.version)
  const logoInDist = pluginJson.logo && files.includes(path.join(distDir, pluginJson.logo))
  check('plugin.json 声明的 logo 在包内', Boolean(logoInDist), pluginJson.logo || '未声明')
} else {
  check('plugin.json 存在', false)
}

// 前端入口产物存在（main 指向 index.html，其加载 index.js）
check('前端入口 index.js 存在', fs.existsSync(path.join(distDir, 'index.js')))

// 汇总
if (failures.length > 0) {
  console.error('\n构建检查未通过（' + failures.length + ' 项）：提审前必须修复')
  process.exit(1)
}
console.log('\n构建检查全部通过，可进入提审自查流程')
