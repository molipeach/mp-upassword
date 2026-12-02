const crypto = require('crypto')
const fs = require('fs')
const path = require('path')

// 加密栈 v2（方案 4.2.1/4.2.2）：scrypt 派生密钥 + aes-256-gcm 认证加密；
// 参数随 passdoc 文档持久化，maxmem 显式放大为未来参数升级预留（Node 默认 32MiB 不足以支撑 N=65536）
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1, dkLen: 32 }
const SCRYPT_MAXMEM = 128 * 1024 * 1024
const SALT_LENGTH = 32
const KEY_LENGTH = 32
const IV_LENGTH = 12
const TAG_LENGTH = 16
// verifier 域分离标签：防止 masterKey 被跨协议复用（方案 4.2.1）
const VERIFIER_DOMAIN = 'upassword/verifier/v1'
// 密文格式 v2:<iv_b64>.<ct_b64>.<tag_b64>，分隔符在 base64 字母表外无转义歧义；前缀即版本分发点
const CIPHER_PREFIX = 'v2:'
const CIPHER_SEPARATOR = '.'
// 旧格式辨识（方案 4.2.2）：旧版 aes-256-cbc 密文为纯 hex；只留辨识与报错，不留解密路径
const LEGACY_HEX_PATTERN = /^[0-9a-f]{32,}$/
const EXPORT_ALLOWED_EXT = '.txt'

// 错误分类：调用方按 name 区分提示文案，禁止静默吞掉
class LegacyCipherError extends Error {
  constructor () {
    super('检测到未迁移的旧版本加密数据，无法解密')
    this.name = 'LegacyCipherError'
  }
}

class CipherFormatError extends Error {
  constructor (message) {
    super(message || '密文格式无法识别')
    this.name = 'CipherFormatError'
  }
}

// GCM 认证失败专用分类（方案 4.1.1）：密钥不符或密文被篡改/损坏
class AuthError extends Error {
  constructor () {
    super('数据解密失败：密钥不符或数据已损坏')
    this.name = 'AuthError'
  }
}

// masterKey 单次派生（方案 4.2.1）：scrypt 出 32 字节即 AES-256 密钥，verifier 由 HMAC 从 masterKey 域分离再派生
const deriveMasterKey = (password, salt, params) => {
  return crypto.scryptSync(password, salt, params.dkLen, {
    N: params.N,
    r: params.r,
    p: params.p,
    maxmem: SCRYPT_MAXMEM
  })
}

const deriveVerifier = (masterKey) => {
  return crypto.createHmac('sha256', masterKey).update(VERIFIER_DOMAIN).digest()
}

const assertMasterKey = (masterKey) => {
  if (!Buffer.isBuffer(masterKey) || masterKey.length !== KEY_LENGTH) {
    throw new CipherFormatError('非法数据密钥')
  }
}

window.services = {
  // 生成新开门密码哈希文档（方案 4.2.1）：随机盐 + 自描述参数；不写库，编排在前端
  hashPassword: (password) => {
    if (!password) throw new CipherFormatError('开门密码不能为空')
    const salt = crypto.randomBytes(SALT_LENGTH)
    const masterKey = deriveMasterKey(password, salt, SCRYPT_PARAMS)
    const verifier = deriveVerifier(masterKey)
    masterKey.fill(0)
    return {
      v: 1,
      kdf: 'scrypt',
      salt: salt.toString('base64'),
      N: SCRYPT_PARAMS.N,
      r: SCRYPT_PARAMS.r,
      p: SCRYPT_PARAMS.p,
      dkLen: SCRYPT_PARAMS.dkLen,
      verifier: verifier.toString('base64')
    }
  },

  // 校验开门密码并派生数据密钥（方案 4.1.1）：一次 scrypt 同时完成校验与出钥（D6 性能约束）；
  // passdoc 缺失/版本未知/格式非法/参数异常一律映射 passdoc-corrupt，绝不向调用方裸抛
  verifyPassword: (password, passdoc) => {
    try {
      if (!password) return { ok: false, reason: 'bad-password' }
      if (!passdoc || typeof passdoc !== 'object') return { ok: false, reason: 'passdoc-corrupt' }
      // 版本与算法分发（方案 4.2.6）：未知 v/kdf 一律按损坏处理，绝不猜测派生方式
      if (passdoc.v !== 1 || passdoc.kdf !== 'scrypt') return { ok: false, reason: 'passdoc-corrupt' }
      const salt = passdoc.salt
      const params = { N: passdoc.N, r: passdoc.r, p: passdoc.p, dkLen: passdoc.dkLen }
      const paramValid = [params.N, params.r, params.p, params.dkLen].every(x => Number.isInteger(x) && x > 0)
      if (!paramValid || params.dkLen !== KEY_LENGTH) return { ok: false, reason: 'passdoc-corrupt' }
      // 防 CPU 放大：r/p 设上限（内存放大由下方 maxmem 兜底，超限抛错归入 corrupt）
      if (params.r > 16 || params.p > 16) return { ok: false, reason: 'passdoc-corrupt' }
      // base64 严格校验：Buffer.from 会静默丢弃非法字符，必须先验字符集再解码
      const base64Pattern = /^[A-Za-z0-9+/]+={0,2}$/
      if (typeof salt !== 'string' || !base64Pattern.test(salt)) return { ok: false, reason: 'passdoc-corrupt' }
      if (typeof passdoc.verifier !== 'string' || !base64Pattern.test(passdoc.verifier)) {
        return { ok: false, reason: 'passdoc-corrupt' }
      }
      const saltBuf = Buffer.from(salt, 'base64')
      if (saltBuf.length !== SALT_LENGTH) return { ok: false, reason: 'passdoc-corrupt' }
      const masterKey = deriveMasterKey(password, saltBuf, params)
      const expected = Buffer.from(passdoc.verifier, 'base64')
      if (expected.length !== KEY_LENGTH) {
        masterKey.fill(0)
        return { ok: false, reason: 'passdoc-corrupt' }
      }
      if (!crypto.timingSafeEqual(expected, deriveVerifier(masterKey))) {
        masterKey.fill(0)
        return { ok: false, reason: 'bad-password' }
      }
      return { ok: true, masterKey }
    } catch (e) {
      console.error('[preload] verifyPassword 文档解析失败', e)
      return { ok: false, reason: 'passdoc-corrupt' }
    }
  },

  // 对称加密（方案 4.2.2）：aes-256-gcm + 每次随机 IV，输出 v2:<iv>.<ct>.<tag>；空值语义保留
  encryptValue: (masterKey, data) => {
    if (!data) return ''
    assertMasterKey(masterKey)
    const iv = crypto.randomBytes(IV_LENGTH)
    const cipher = crypto.createCipheriv('aes-256-gcm', masterKey, iv)
    const ct = Buffer.concat([cipher.update(String(data), 'utf8'), cipher.final()])
    const tag = cipher.getAuthTag()
    return CIPHER_PREFIX + [iv.toString('base64'), ct.toString('base64'), tag.toString('base64')].join(CIPHER_SEPARATOR)
  },

  // 对称解密（方案 4.2.2）：认证失败（密钥不符/数据损坏）抛错，绝不静默返回；
  // 旧格式 hex 密文抛 LegacyCipherError 引导迁移，其余解析失败抛 CipherFormatError
  decryptValue: (masterKey, data) => {
    if (!data) return ''
    assertMasterKey(masterKey)
    if (typeof data !== 'string' || !data.startsWith(CIPHER_PREFIX)) {
      if (typeof data === 'string' && LEGACY_HEX_PATTERN.test(data)) throw new LegacyCipherError()
      throw new CipherFormatError()
    }
    const parts = data.slice(CIPHER_PREFIX.length).split(CIPHER_SEPARATOR)
    if (parts.length !== 3) throw new CipherFormatError()
    const iv = Buffer.from(parts[0], 'base64')
    const ct = Buffer.from(parts[1], 'base64')
    const tag = Buffer.from(parts[2], 'base64')
    if (iv.length !== IV_LENGTH || tag.length !== TAG_LENGTH) throw new CipherFormatError()
    const decipher = crypto.createDecipheriv('aes-256-gcm', masterKey, iv)
    decipher.setAuthTag(tag)
    try {
      return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8')
    } catch (e) {
      // GCM 认证失败（密钥不符或密文被篡改/损坏）显式分类（方案 4.1.1）
      throw new AuthError()
    }
  },

  // masterKey 仅供 Session 会话镜像往返的显式编解码（方案 4.2.3）；Buffer 严禁直接 JSON 序列化
  encodeKey: (masterKey) => {
    assertMasterKey(masterKey)
    return masterKey.toString('base64')
  },

  // 非法输入返回 null 并告警（方案 4.2.3），由调用方按「凭证损坏」丢弃
  decodeKey: (encoded) => {
    try {
      if (typeof encoded !== 'string') return null
      const masterKey = Buffer.from(encoded, 'base64')
      if (masterKey.length !== KEY_LENGTH) return null
      return masterKey
    } catch (e) {
      console.warn('[preload] decodeKey 非法输入', e)
      return null
    }
  },

  // 导出落盘原语（方案 4.2.9）：白名单兜底校验、不信任前端传参；对话框与文件名编排在前端。
  // 只允许写「用户刚在系统保存对话框选定的 .txt」；不做 mkdir（静默建目录会扩大可写面）
  writeExportFile: (filePath, content) => {
    try {
      if (typeof filePath !== 'string' || !filePath || !path.isAbsolute(filePath)) {
        throw new Error('导出路径非法：必须为绝对路径')
      }
      if (path.extname(filePath).toLowerCase() !== EXPORT_ALLOWED_EXT) {
        throw new Error('导出仅支持 .txt 文件')
      }
      if (fs.existsSync(filePath)) {
        // 已存在路径必须是普通文件：拒绝目录（EISDIR）与符号链接（防绕过扩展名白名单写入任意目标）
        const stat = fs.lstatSync(filePath)
        if (stat.isDirectory() || stat.isSymbolicLink()) {
          throw new Error('导出目标已存在且不是普通文件')
        }
      } else if (!fs.existsSync(path.dirname(filePath))) {
        throw new Error('导出目录不存在')
      }
      if (typeof content !== 'string') {
        throw new Error('导出内容必须为文本')
      }
      fs.writeFileSync(filePath, content, 'utf-8')
      return filePath
    } catch (e) {
      // 前置校验与写盘失败统一在此留完整堆栈（用例 E5 的 preload 侧日志依据）
      console.error('[preload] writeExportFile 失败', e)
      throw e
    }
  }
}
